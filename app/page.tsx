"use client";

import { useEffect, useState } from "react";
import CameraCapture from "@/components/CameraCapture";
import { cameraSupported } from "@/lib/camera";
import { fileToResizedBase64 } from "@/lib/image";
import type { SkinAnalysis } from "@/lib/analysis-schema";
import type { Recommendation, RoutineStep } from "@/lib/recommend";

interface Result {
  analysis: SkinAnalysis;
  recommendation: Recommendation;
}

const FIT_LABEL = {
  recommended: "A good fit for you",
  optional: "An optional extra",
  not_ideal: "Probably not the best fit",
} as const;

function Steps({ steps }: { steps: RoutineStep[] }) {
  return (
    <ol className="steps">
      {steps.map((s, i) => (
        <li key={i} className={s.featured ? "featured" : undefined}>
          <strong>{s.title}.</strong> {s.detail}
        </li>
      ))}
    </ol>
  );
}

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [canUseCamera, setCanUseCamera] = useState(false);

  // Checked after mount, because the server render has no navigator.
  useEffect(() => setCanUseCamera(cameraSupported(navigator)), []);

  function onPick(f: File | null) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(f);
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
    setResult(null);
    setError(null);
  }

  async function onAnalyse() {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const image = await fileToResizedBase64(file);
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, mediaType: "image/jpeg", consent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
      setResult(data as Result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const rec = result?.recommendation;

  return (
    <main>
      <h1>Find your everyday routine</h1>
      <p className="lede">
        Take or upload a clear selfie in natural light. We describe what we can see and suggest a simple routine featuring Aloe &amp;
        Ember Glow Face Oil.
      </p>

      <section className="card">
        <label htmlFor="photo">
          <strong>Your photo</strong>
        </label>
        <p className="small">Take a selfie with your camera, or upload one.</p>
        {cameraOpen ? (
          <CameraCapture
            onCapture={(f) => {
              onPick(f);
              setCameraOpen(false);
            }}
            onCancel={() => setCameraOpen(false)}
          />
        ) : (
          <div className="actions">
            {canUseCamera && (
              <button type="button" className="btn secondary" onClick={() => setCameraOpen(true)}>
                {file ? "Retake with camera" : "Use camera"}
              </button>
            )}
            <input id="photo" type="file" accept="image/*" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
          </div>
        )}
        {previewUrl && !cameraOpen && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="preview" src={previewUrl} alt="Your selfie preview" />
        )}
        <label className="consent">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            I agree to my photo being sent to an AI service to analyse my skin. The photo is not saved and is deleted
            from this page when you close it.
          </span>
        </label>
        <button className="btn" disabled={!file || !consent || loading} onClick={onAnalyse}>
          {loading ? "Analysing..." : "Analyse my skin"}
        </button>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
      </section>

      {result && rec && (
        <>
          <section className="card">
            <h2>What we can see</h2>
            <p>
              <span className="pill">Skin type: {result.analysis.skinType}</span>
              {result.analysis.concerns.map((c) => (
                <span className="pill" key={c}>
                  {c.replace(/_/g, " ")}
                </span>
              ))}
            </p>
            <ul>
              {result.analysis.observations.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
            {rec.seeProfessional && (
              <p className="small">
                Some of what we noticed may be worth showing a pharmacist or dermatologist, especially if it is
                persistent or uncomfortable.
              </p>
            )}
          </section>

          <section className="card">
            <h2>Your routine</h2>
            <h3>Morning</h3>
            <Steps steps={rec.morning} />
            <h3 style={{ marginTop: "1rem" }}>Evening</h3>
            <Steps steps={rec.evening} />
            {rec.tips.length > 0 && (
              <>
                <h3 style={{ marginTop: "1rem" }}>Tips</h3>
                <ul>
                  {rec.tips.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="card">
            <div className="product">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={rec.product.imageUrl} alt={rec.product.name} />
              <div>
                <h2>{rec.product.name}</h2>
                <p>
                  <span className={`fit ${rec.fit}`}>{FIT_LABEL[rec.fit]}.</span> {rec.fitReason}
                </p>
                <p className="small">
                  {rec.product.size} | R{rec.product.priceZar} on Takealot
                  <br />
                  Ingredients: {rec.product.ingredients.join(", ")}.
                  <br />
                  {rec.product.cautions}
                </p>
                <a className="btn" href={rec.product.buyUrl} target="_blank" rel="noopener noreferrer">
                  Buy on Takealot
                </a>
              </div>
            </div>
          </section>
        </>
      )}

      <p className="small">
        This tool gives cosmetic guidance only. It is not medical advice and cannot diagnose any skin condition.
        Results vary from person to person. Always patch test before first use.
      </p>
    </main>
  );
}
