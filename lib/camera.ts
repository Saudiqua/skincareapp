/** Plain language messages for the ways opening a camera can fail. */
export function cameraErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was blocked. Allow the camera for this site in your browser settings, or upload a photo instead.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "We could not find a camera on this device. You can upload a photo instead.";
    case "NotReadableError":
    case "AbortError":
      return "Your camera is being used by another app. Close it and try again, or upload a photo instead.";
    default:
      return "We could not start your camera. You can upload a photo instead.";
  }
}

/** True when this browser can open a camera (needs https or localhost). */
export function cameraSupported(nav: Pick<Navigator, "mediaDevices"> | undefined): boolean {
  return typeof nav?.mediaDevices?.getUserMedia === "function";
}
