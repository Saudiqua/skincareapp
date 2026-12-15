import { analysisJsonSchema, analysisSchema, type SkinAnalysis } from "./analysis-schema";

export const ALLOWED_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type MediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

/** About 3 MB of base64. The browser downsizes photos well below this. */
export const MAX_BASE64_CHARS = 4_000_000;

/** Override with GEMINI_MODEL. Check https://ai.google.dev/gemini-api/docs/models for current names. */
export const DEFAULT_MODEL = "gemini-2.5-flash";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

const SYSTEM_PROMPT = `You describe the visible condition of facial skin in a selfie for a cosmetic skincare app.
Rules:
- Describe only what is visible: dryness, shine or oiliness, redness, visible breakouts, uneven tone, fine lines, dullness.
- This is cosmetic guidance only. Never diagnose a medical condition and never name a disease.
- Do not infer or mention age, gender, ethnicity, identity or attractiveness.
- If there is no clear, well lit, front facing face, or the image is too blurry or dark, set photoUsable to false, explain briefly in photoNote, and use skinType "unclear" with empty arrays.
- Set suggestSeeProfessional to true only for visibly severe, widespread or unusual skin changes.
- Keep each observation short, kind and plain.
Reply with JSON only, matching the schema.`;

export class AnalysisError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

/** Netlify cuts a function off at 30s, so give up on Google well before that. */
export const GEMINI_TIMEOUT_MS = 22_000;

export interface GeminiDeps {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  /** Append Google's error text to the message. For private debugging only. */
  debug?: boolean;
  /** Injected so tests do not touch the network. */
  fetchFn?: typeof fetch;
}

/** Gemini rejects some JSON Schema keywords, so drop the ones zod adds that it does not need. */
function cleanSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = schema;
  return rest;
}

/** Gemini 2.5 Flash "thinks" before answering by default, which is slow and not needed here. */
export function thinkingConfig(model: string): { thinkingConfig: { thinkingBudget: number } } | Record<string, never> {
  return /^gemini-2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {};
}

/** Pull Google's `error.status: error.message` out of an error body, or fall back to the raw text. */
export function errorText(body: string): string {
  try {
    const e = (JSON.parse(body) as { error?: { status?: string; message?: string } }).error;
    if (e?.message) return `${e.status ?? ""} ${e.message}`.trim().slice(0, 300);
  } catch {
    // not JSON
  }
  return body.slice(0, 300);
}

export async function analyzePhoto(
  deps: GeminiDeps,
  image: { base64: string; mediaType: MediaType },
): Promise<SkinAnalysis> {
  const fetchFn = deps.fetchFn ?? fetch;
  const model = deps.model || DEFAULT_MODEL;

  let res: Response;
  try {
    res = await fetchFn(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(deps.timeoutMs ?? GEMINI_TIMEOUT_MS),
      // The key goes in a header, not the URL, so it never lands in request logs.
      headers: { "Content-Type": "application/json", "x-goog-api-key": deps.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: image.mediaType, data: image.base64 } },
              { text: "Please analyse the skin in this selfie." },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: cleanSchema(analysisJsonSchema),
          maxOutputTokens: 1500,
          temperature: 0.2,
          ...thinkingConfig(model),
        },
      }),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new AnalysisError("The analysis took too long. Please try again.", 504);
    }
    throw new AnalysisError("We could not reach the analysis service. Please try again.", 502);
  }

  if (res.status === 429) {
    throw new AnalysisError("The analysis service is busy right now. Please try again in a minute.", 429);
  }
  if (!res.ok) {
    // Log Google's reason (status and error text only, never the photo) so failures can be diagnosed.
    const detail = await res.text().catch(() => "");
    console.error(`gemini error model=${model} status=${res.status} body=${detail.slice(0, 400)}`);
    throw new AnalysisError(
      "The analysis service returned an error. Please try again." + (deps.debug ? ` [debug: ${res.status} ${errorText(detail)}]` : ""),
      502,
    );
  }

  let data: GeminiResponse;
  try {
    data = (await res.json()) as GeminiResponse;
  } catch {
    throw new AnalysisError("The analysis service returned an unexpected result. Please try again.", 502);
  }

  if (data.promptFeedback?.blockReason) {
    throw new AnalysisError("We could not analyse that photo. Try a different, clearer one.", 422);
  }
  const text = data.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === "string")?.text;
  if (!text) {
    throw new AnalysisError("The analysis service returned no result. Please try again.", 502);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AnalysisError("The analysis service returned an unexpected result. Please try again.", 502);
  }
  const parsed = analysisSchema.safeParse(json);
  if (!parsed.success) {
    throw new AnalysisError("The analysis service returned an unexpected result. Please try again.", 502);
  }
  return parsed.data;
}

interface GeminiResponse {
  promptFeedback?: { blockReason?: string };
  candidates?: { content?: { parts?: { text?: string }[] } }[];
}

export interface ParsedRequest {
  base64: string;
  mediaType: MediaType;
}

/** Validate the JSON body of POST /api/analyze. Returns an error message string on failure. */
export function parseRequestBody(body: unknown): ParsedRequest | string {
  if (typeof body !== "object" || body === null) return "Send a JSON body.";
  const { image, mediaType, consent } = body as Record<string, unknown>;
  if (consent !== true) return "Please confirm you consent to the photo being analysed.";
  if (typeof image !== "string" || image.length === 0) return "No photo received.";
  if (image.length > MAX_BASE64_CHARS) return "That photo is too large. Try a smaller one.";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return "The photo data is not valid.";
  if (!ALLOWED_MEDIA_TYPES.includes(mediaType as MediaType)) return "Use a JPEG, PNG or WebP photo.";
  return { base64: image, mediaType: mediaType as MediaType };
}
