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
  const t0 = Date.now();
  const verdict = await enforce(blobsStore, fallbackStore, clientIp(req.headers), loadConfig(process.env));
  const limitMs = Date.now() - t0;
  if (!verdict.ok) {
    console.log(`analyze: rate limited scope=${verdict.scope} limit_ms=${limitMs}`);
    return NextResponse.json(
      { error: limitMessage(verdict) },
      { status: 429, headers: { "Retry-After": String(verdict.retryAfterSec) } },
    );
  }

  try {
    const t1 = Date.now();
    const analysis = await analyzePhoto(
      { apiKey, model: process.env.GEMINI_MODEL, debug: process.env.DEBUG_ERRORS === "1" },
      parsed,
    );
    console.log(`analyze: ok limit_ms=${limitMs} gemini_ms=${Date.now() - t1}`);
    if (!analysis.photoUsable) {
      return NextResponse.json(
        { error: analysis.photoNote || "We could not see your face clearly. Try a brighter, front facing photo." },
        { status: 422 },
      );
    }
    return NextResponse.json({ analysis, recommendation: buildRecommendation(analysis) });
  } catch (err) {
    // Timings and error kind only. Never the photo or the visitor's IP.
    console.log(`analyze: failed limit_ms=${limitMs} kind=${err instanceof Error ? err.name : "unknown"}`);
    if (err instanceof AnalysisError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Something went wrong analysing the photo. Please try again." }, { status: 502 });
  }
}
