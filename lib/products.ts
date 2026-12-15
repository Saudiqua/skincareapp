/**
 * Product data copied from https://aloeandemberbeauty.co.za/ (checked 2026-12-15).
 * Only the face product is used for recommendations. Prices are Takealot prices
 * and can change, so the UI links to the live listing.
 */
export const GLOW_FACE_OIL = {
  id: "glow-face-oil",
  name: "Glow Face Oil with Rosehip & Jojoba",
  size: "15 ml",
  priceZar: 190,
  ingredients: [
    "Simmondsia Chinensis (Jojoba) Seed Oil",
    "Rosa Canina (Rosehip) Fruit Oil",
  ],
  howToUse: "2 to 3 drops on clean skin. Avoid eyes. External use only.",
  cautions:
    "Patch test first. Keep out of reach of children. Cosmetic product, not intended to diagnose, treat or cure any condition.",
  buyUrl:
    "https://www.takealot.com/aloe-ember-glow-face-oil-rosehip-and-jojoba-15ml/PLID104882227",
  imageUrl: "https://aloeandemberbeauty.co.za/p-glow-face-oil.jpg",
} as const;

export type Product = typeof GLOW_FACE_OIL;
