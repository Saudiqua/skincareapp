import type { SkinAnalysis } from "./analysis-schema";
import { GLOW_FACE_OIL, type Product } from "./products";

export type OilFit = "recommended" | "optional" | "not_ideal";

export interface RoutineStep {
  title: string;
  detail: string;
  /** True for the step that uses the Aloe & Ember product. */
  featured?: boolean;
}

export interface Recommendation {
  fit: OilFit;
  fitReason: string;
  product: Product;
  morning: RoutineStep[];
  evening: RoutineStep[];
  tips: string[];
  seeProfessional: boolean;
}

/**
 * Decide how well Glow Face Oil (jojoba + rosehip, no water, no fragrance) suits the skin.
 * Rule order matters: oily or breakout-prone skin wins over everything else, then
 * sensitivity or redness, then dryness, otherwise the oil is a neutral optional extra.
 */
export function oilFit(a: SkinAnalysis): { fit: OilFit; reason: string } {
  if (a.skinType === "oily" || a.concerns.includes("breakouts")) {
    return {
      fit: "not_ideal",
      reason:
        "Your skin looks oily or breakout prone, and a face oil adds more oil. We would skip it, or only try it sparingly after a patch test.",
    };
  }
  if (a.concerns.includes("sensitivity_signs") || a.concerns.includes("redness")) {
    return {
      fit: "optional",
      reason:
        "Your skin shows some redness or sensitivity. The oil has only two ingredients and no fragrance, but patch test it first and stop if it irritates.",
    };
  }
  if (a.skinType === "dry" || a.concerns.includes("dryness") || a.concerns.includes("dullness")) {
    return {
      fit: "recommended",
      reason:
        "Your skin looks dry or dull. Jojoba and rosehip oils condition the skin and can help it feel softer and look more dewy.",
    };
  }
  return {
    fit: "optional",
    reason:
      "Your skin looks fairly balanced. The oil is a nice extra at night if you like a dewy finish, but you do not need it.",
  };
}

const CONCERN_TIPS: Partial<Record<string, string>> = {
  redness: "Keep your routine short and avoid hot water on your face.",
  uneven_tone: "A daily SPF 30 or higher helps stop uneven tone getting more noticeable.",
  fine_lines: "Daily sunscreen and steady moisture are the simplest habits for smoother-looking skin.",
  oiliness: "Wash gently twice a day. Over-washing can make skin produce more oil.",
  dryness: "Apply moisturiser while your skin is still slightly damp.",
};

export function buildRecommendation(a: SkinAnalysis): Recommendation {
  const { fit, reason } = oilFit(a);

  const oilStep = (detail: string): RoutineStep => ({
    title: "Glow Face Oil",
    detail,
    featured: true,
  });

  const morning: RoutineStep[] = [
    { title: "Cleanse", detail: "A gentle cleanser, or just a splash of lukewarm water if your skin feels tight." },
  ];
  if (fit === "recommended") {
    morning.push(oilStep(`${GLOW_FACE_OIL.howToUse} Follow with moisturiser.`));
  }
  morning.push(
    { title: "Moisturise", detail: "A simple moisturiser suited to your skin type." },
    { title: "Sunscreen", detail: "SPF 30 or higher, every morning, even on cloudy days." },
  );

  const evening: RoutineStep[] = [
    { title: "Cleanse", detail: "Remove sunscreen and the day's build-up with a gentle cleanser." },
  ];
  if (fit === "recommended") {
    evening.push(oilStep(`${GLOW_FACE_OIL.howToUse} Follow with moisturiser.`));
  } else if (fit === "optional") {
    evening.push(
      oilStep(
        "Optional. Start with 2 drops on clean skin every second night, after a patch test. Avoid eyes.",
      ),
    );
  } else {
    evening.push({
      title: "Skip the face oil for now",
      detail:
        "If you still want to try it, patch test first and use 1 to 2 drops once or twice a week at night.",
    });
  }
  evening.push({ title: "Moisturise", detail: "A simple moisturiser suited to your skin type." });

  const tips: string[] = [];
  for (const c of a.concerns) {
    const tip = CONCERN_TIPS[c];
    if (tip) tips.push(tip);
  }

  const seeProfessional =
    a.suggestSeeProfessional || a.concerns.includes("breakouts") || a.concerns.includes("sensitivity_signs");

  return { fit, fitReason: reason, product: GLOW_FACE_OIL, morning, evening, tips, seeProfessional };
}
