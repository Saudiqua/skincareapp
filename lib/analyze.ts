import { analysisJsonSchema, analysisSchema, type SkinAnalysis } from "./analysis-schema";

export const ALLOWED_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type MediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

/** Groq limits base64 images to 4 MB per request. The browser downsizes photos far below this. */
export const MAX_BASE64_CHARS = 3_000_000;

/** Override with GROQ_MODEL. Check https://console.groq.com/docs/vision for current vision models. */
export const DEFAULT_MODEL = "qwen/qwen3.8-27b";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/** Netlify cuts a function off at 30s, so give up on Groq well before that. */
export const GROQ_TIMEOUT_MS = 22_000;

const { $schema: _ignored, ...SCHEMA } = analysisJsonSchema as Record<string, unknown>;

const SYSTEM_PROMPT = `You describe the visible condition of facial skin in a selfie for a cosmetic skincare app.
Rules:
- Describe only what is visible: dryness, shine or oiliness, redness, visible breakouts, uneven tone, fine lines, dullness.
- This is cosmetic guidance only. Never diagnose a medical condition and never name a disease.
- Do not infer or mention age, gender, ethnicity, identity or attractiveness.
- If there is no clear, well lit, front facing face, or the image is too blurry or dark, set photoUsable to false, explain briefly in photoNote, and use skinType "unclear" with empty arrays.
- Set suggestSeeProfessional to true only for visibly severe, widespread or unusual skin changes.
- Keep each observation short, kind and plain.
Reply with a single JSON object only, no other text, that matches this JSON Schema:
${JSON.stringify(SCHEMA)}`;

export class AnalysisError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export interface GroqDeps {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  /** Append Groq's error text to the message. For private debugging only. */
  debug?: boolean;
  /** Injected so tests do not touch the network. */
  fetchFn?: typeof fetch;
}

/** Pull `type: message` out of an OpenAI style error body, or fall back to the raw text. */
export function errorText(body: string): string {
  try {
    const e = (JSON.parse(body) as { error?: { type?: string; code?: string; message?: string } }).error;
    if (e?.message) return `${e.code ?? e.type ?? ""} ${e.message}`.trim().slice(0, 300);
  } catch {
    // not JSON
  }
  return body.slice(0, 300);
}

/**
 * Models with a reasoning phase can put <think>...</think> text before the answer. Drop that,
 * then take everything from the first { to the last } so stray words around the JSON do not matter.
 */
export function extractJson(text: string): string {
  const noThink = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/<think>[\s\S]*$/, "");
  const start = noThink.indexOf("{");
  const end = noThink.lastIndexOf("}");
  return start !== -1 && end > start ? noThink.slice(start, end + 1) : noThink.trim();
}

interface GroqResponse {
  choices?: { message?: { content?: unknown } }[];
}

export async function analyzePhoto(
  deps: GroqDeps,
  image: { base64: string; mediaType: MediaType },
): Promise<SkinAnalysis> {
  const fetchFn = deps.fetchFn ?? fetch;
  const model = deps.model || DEFAULT_MODEL;

  let res: Response;
  try {
    res = await fetchFn(ENDPOINT, {
      method: "POST",
      signal: AbortSignal.timeout(deps.timeoutMs ?? GROQ_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${deps.apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: "Please analyse the skin in this selfie. Reply with JSON only." },
              { type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.base64}` } },
            ],
          },
        ],
        response_format: { type: "json_object" },
        temperature: 0.2,
        max_completion_tokens: 3000,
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
  if (res.status === 413) {
    throw new AnalysisError("That photo is too large. Try a smaller one.", 413);
  }
  if (!res.ok) {
    // Log the provider's reason (status and error text only, never the photo) so failures can be diagnosed.
    const detail = await res.text().catch(() => "");
    console.error(`groq error model=${model} status=${res.status} body=${detail.slice(0, 400)}`);
    // Bad key, no credits, or a retired model are our problem, not the visitor's.
    const ours = [401, 402, 403, 404].includes(res.status);
    const message = ours
      ? "This tool is temporarily unavailable. Please try again later."
      : "The analysis service returned an error. Please try again.";
    throw new AnalysisError(message + (deps.debug ? ` [debug: ${res.status} ${errorText(detail)}]` : ""), ours ? 503 : 502);
  }

  let data: GroqResponse;
  try {
    data = (await res.json()) as GroqResponse;
  } catch {
    throw new AnalysisError("The analysis service returned an unexpected result. Please try again.", 502);
  }

  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== "string" || text.length === 0) {
    throw new AnalysisError("The analysis service returned no result. Please try again.", 502);
  }

  let json: unknown;
  try {
    json = JSON.parse(extractJson(text));
  } catch {
    throw new AnalysisError("The analysis service returned an unexpected result. Please try again.", 502);
  }
  const parsed = analysisSchema.safeParse(json);
  if (!parsed.success) {
    throw new AnalysisError("The analysis service returned an unexpected result. Please try again.", 502);
  }
  return parsed.data;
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
