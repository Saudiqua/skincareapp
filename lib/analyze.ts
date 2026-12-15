import Anthropic from "@anthropic-ai/sdk";
import { analysisJsonSchema, analysisSchema, type SkinAnalysis } from "./analysis-schema";

export const ALLOWED_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type MediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

/** About 3 MB of base64. The browser downsizes photos well below this. */
export const MAX_BASE64_CHARS = 4_000_000;

export const DEFAULT_MODEL = "claude-sonnet-5-5";

const SYSTEM_PROMPT = `You describe the visible condition of facial skin in a selfie for a cosmetic skincare app.
Rules:
- Describe only what is visible: dryness, shine or oiliness, redness, visible breakouts, uneven tone, fine lines, dullness.
- This is cosmetic guidance only. Never diagnose a medical condition and never name a disease.
- Do not infer or mention age, gender, ethnicity, identity or attractiveness.
- If there is no clear, well lit, front facing face, or the image is too blurry or dark, set photoUsable to false, explain briefly in photoNote, and use skinType "unclear" with empty arrays.
- Set suggestSeeProfessional to true only for visibly severe, widespread or unusual skin changes.
- Keep each observation short, kind and plain.
Return your answer by calling the report_skin_analysis tool.`;

/** The slice of the Anthropic client we use, so tests can pass a fake. */
export interface MessagesClient {
  messages: {
    create: (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
  };
}

export class AnalysisError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export async function analyzePhoto(
  client: MessagesClient,
  image: { base64: string; mediaType: MediaType },
  model: string = DEFAULT_MODEL,
): Promise<SkinAnalysis> {
  const response = await client.messages.create({
    model,
    max_tokens: 800,
    system: SYSTEM_PROMPT,
    tools: [
      {
        name: "report_skin_analysis",
        description: "Report the cosmetic skin analysis for the photo.",
        input_schema: analysisJsonSchema as Anthropic.Tool.InputSchema,
      },
    ],
    tool_choice: { type: "tool", name: "report_skin_analysis" },
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: image.mediaType, data: image.base64 },
          },
          { type: "text", text: "Please analyse the skin in this selfie." },
        ],
      },
    ],
  });

  const toolUse = response.content.find((b) => b.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new AnalysisError("The analysis service returned no result. Please try again.", 502);
  }
  const parsed = analysisSchema.safeParse(toolUse.input);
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
