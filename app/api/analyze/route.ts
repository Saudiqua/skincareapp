import { NextResponse } from "next/server";
import { AnalysisError, analyzePhoto, parseRequestBody } from "@/lib/analyze";
import { blobsStore } from "@/lib/blobs-store";
import { clientIp, enforce, limitMessage, loadConfig, MemoryStore } from "@/lib/rate-limit";
import { buildRecommendation } from "@/lib/recommend";

// Survives between requests on the same instance. Only used if the shared store fails.
const fallbackStore = new MemoryStore();

export const runtime = "nodejs";
export const maxDuration = 30;

// The photo is held in memory for this request only. It is never written to disk or logged.
export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "The analysis service is not set up yet." }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send a JSON body." }, { status: 400 });
  }

  const parsed = parseRequestBody(body);
  if (typeof parsed === "string") {
    return NextResponse.json({ error: parsed }, { status: 400 });
  }

  // Checked after validation, so only requests that would cost money are counted.
  const verdict = await enforce(blobsStore, fallbackStore, clientIp(req.headers), loadConfig(process.env));
  if (!verdict.ok) {
    return NextResponse.json(
      { error: limitMessage(verdict) },
      { status: 429, headers: { "Retry-After": String(verdict.retryAfterSec) } },
    );
  }

  try {
    const analysis = await analyzePhoto({ apiKey, model: process.env.GEMINI_MODEL }, parsed);
    if (!analysis.photoUsable) {
      return NextResponse.json(
        { error: analysis.photoNote || "We could not see your face clearly. Try a brighter, front facing photo." },
        { status: 422 },
      );
    }
    return NextResponse.json({ analysis, recommendation: buildRecommendation(analysis) });
  } catch (err) {
    if (err instanceof AnalysisError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Something went wrong analysing the photo. Please try again." }, { status: 502 });
  }
}
