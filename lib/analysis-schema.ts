import { z } from "zod";

export const SKIN_TYPES = ["dry", "normal", "combination", "oily", "unclear"] as const;

export const CONCERNS = [
  "dryness",
  "oiliness",
  "redness",
  "breakouts",
  "uneven_tone",
  "fine_lines",
  "dullness",
  "sensitivity_signs",
] as const;

export type SkinType = (typeof SKIN_TYPES)[number];
export type Concern = (typeof CONCERNS)[number];

/** What the vision model must return. Cosmetic observations only, never diagnoses. */
export const analysisSchema = z.object({
  photoUsable: z.boolean(),
  photoNote: z.string().max(200),
  skinType: z.enum(SKIN_TYPES),
  concerns: z.array(z.enum(CONCERNS)).max(CONCERNS.length),
  observations: z.array(z.string().max(200)).max(5),
  suggestSeeProfessional: z.boolean(),
});

export type SkinAnalysis = z.infer<typeof analysisSchema>;

/** JSON schema handed to the model as a forced tool input schema. */
export const analysisJsonSchema = z.toJSONSchema(analysisSchema) as Record<string, unknown>;
