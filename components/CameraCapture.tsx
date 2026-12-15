"use client";

import { useEffect, useRef, useState } from "react";
import { cameraErrorMessage } from "@/lib/camera";

interface Props {
  onCapture: (file: File) => void;
  onCancel: () => void;
}

/** Live camera view. The video stays in the browser. Only the captured still is ever sent anywhere. */
export default function CameraCapture({ onCapture, onCancel }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch((e) => {
        if (!cancelled) setError(cameraErrorMessage(e));
      });
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  function capture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError("We could not capture the photo. Please try again.");
          return;
        }
        onCapture(new File([blob], "selfie.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9,
    );
  }

  if (error) {
    return (
      <div>
        <div className="error" role="alert">
          {error}
        </div>
        <p>
          <button type="button" className="btn secondary" onClick={onCancel}>
            Back
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="camera">
      <video
        ref={videoRef}
        data-testid="camera-video"
        autoPlay
        muted
        playsInline
        onLoadedMetadata={() => setReady(true)}
        aria-label="Live camera preview"
      />
      <p className="small">Face the light, keep your face centred, and take off glasses if you can.</p>
      <div className="camera-actions">
        <button type="button" className="btn" disabled={!ready} onClick={capture}>
          Take photo
        </button>
        <button type="button" className="btn secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
