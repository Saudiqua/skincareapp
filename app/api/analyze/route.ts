import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { AnalysisError, analyzePhoto, DEFAULT_MODEL, parseRequestBody } from "@/lib/analyze";
import { buildRecommendation } from "@/lib/recommend";

export const runtime = "nodejs";
export const maxDuration = 30;

// The photo is held in memory for this request only. It is never written to disk or logged.
export async function POST(req: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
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

  try {
    const client = new Anthropic({ apiKey });
    const analysis = await analyzePhoto(client, parsed, process.env.ANTHROPIC_MODEL || DEFAULT_MODEL);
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
