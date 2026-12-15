# Aloe & Ember skin check

Upload a selfie, get a simple morning and evening routine that features
[Aloe & Ember Glow Face Oil](https://aloeandemberbeauty.co.za/).

## How it works
1. The browser downsizes the photo to a JPEG (max 1024px) and asks for consent.
2. `POST /api/analyze` sends it to Claude vision, which must answer through a forced tool call
   (`lib/analysis-schema.ts`). The reply is validated with zod.
3. `lib/recommend.ts` turns that into a routine with plain rules. The model never writes product advice.
4. The photo is processed in memory only. It is not stored or logged.

## Product fit rules (`oilFit`)
| Skin | Glow Face Oil |
|---|---|
| Oily, or breakouts | Not ideal. Left out of the routine |
| Redness or sensitivity | Optional, with patch test |
| Dry, dryness or dullness | Recommended, morning and evening |
| Anything else | Optional, evening only |

Only the face oil is used, because it is the only face product on the site. Product data lives in `lib/products.ts`.

## Run it
```bash
npm install
cp .env.example .env.local   # add ANTHROPIC_API_KEY
npm run dev
```
`npm test` runs the unit tests. `npm run typecheck` checks types.

## Before going live
- Add rate limiting on `/api/analyze` (each call costs money).
- Add a privacy notice page (POPIA) that names the AI provider.
- Have the brand owner check the wording against cosmetic claim rules.
- Known: `npm audit` flags PostCSS inside Next 15. It is a build time dependency and the app
  does not process user supplied CSS. Upgrade Next when a patched release is available.
