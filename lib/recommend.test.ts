import { describe, expect, it } from "vitest";
import type { SkinAnalysis } from "./analysis-schema";
import { buildRecommendation, oilFit } from "./recommend";

const base: SkinAnalysis = {
  photoUsable: true,
  photoNote: "",
  skinType: "normal",
  concerns: [],
  observations: [],
  suggestSeeProfessional: false,
};
const make = (o: Partial<SkinAnalysis>): SkinAnalysis => ({ ...base, ...o });

describe("oilFit", () => {
  it("is not ideal for oily skin", () => {
    expect(oilFit(make({ skinType: "oily" })).fit).toBe("not_ideal");
  });
  it("is not ideal when breakouts are present, even on dry skin", () => {
    expect(oilFit(make({ skinType: "dry", concerns: ["breakouts"] })).fit).toBe("not_ideal");
  });
  it("is optional with redness", () => {
    expect(oilFit(make({ skinType: "dry", concerns: ["redness"] })).fit).toBe("optional");
  });
  it("is optional with sensitivity signs", () => {
    expect(oilFit(make({ concerns: ["sensitivity_signs"] })).fit).toBe("optional");
  });
  it("is recommended for dry skin", () => {
    expect(oilFit(make({ skinType: "dry" })).fit).toBe("recommended");
  });
  it("is recommended for dryness or dullness concerns", () => {
    expect(oilFit(make({ concerns: ["dryness"] })).fit).toBe("recommended");
    expect(oilFit(make({ concerns: ["dullness"] })).fit).toBe("recommended");
  });
  it("is optional for balanced skin", () => {
    expect(oilFit(make({ skinType: "combination" })).fit).toBe("optional");
    expect(oilFit(make({ skinType: "unclear" })).fit).toBe("optional");
  });
});

describe("buildRecommendation", () => {
  const featured = (steps: { featured?: boolean }[]) => steps.filter((s) => s.featured).length;

  it("uses the oil morning and evening when recommended", () => {
    const r = buildRecommendation(make({ skinType: "dry" }));
    expect(featured(r.morning)).toBe(1);
    expect(featured(r.evening)).toBe(1);
  });
  it("uses the oil only in the evening when optional", () => {
    const r = buildRecommendation(make({}));
    expect(featured(r.morning)).toBe(0);
    expect(featured(r.evening)).toBe(1);
  });
  it("leaves the oil out of the routine when not ideal", () => {
    const r = buildRecommendation(make({ skinType: "oily" }));
    expect(featured(r.morning)).toBe(0);
    expect(featured(r.evening)).toBe(0);
    expect(r.evening.some((s) => s.title.startsWith("Skip"))).toBe(true);
  });
  it("adds tips only for concerns that have one", () => {
    const r = buildRecommendation(make({ concerns: ["redness", "breakouts"] }));
    expect(r.tips).toHaveLength(1);
  });
  it("suggests a professional for the model flag, breakouts or sensitivity", () => {
    expect(buildRecommendation(make({})).seeProfessional).toBe(false);
    expect(buildRecommendation(make({ suggestSeeProfessional: true })).seeProfessional).toBe(true);
    expect(buildRecommendation(make({ concerns: ["breakouts"] })).seeProfessional).toBe(true);
    expect(buildRecommendation(make({ concerns: ["sensitivity_signs"] })).seeProfessional).toBe(true);
  });
});
