import { describe, expect, it } from "vitest";
import { cameraErrorMessage, cameraSupported } from "./camera";

const err = (name: string) => Object.assign(new Error("x"), { name });

describe("cameraErrorMessage", () => {
  it("explains a blocked camera", () => {
    expect(cameraErrorMessage(err("NotAllowedError"))).toMatch(/blocked/);
    expect(cameraErrorMessage(err("SecurityError"))).toMatch(/blocked/);
  });
  it("explains a missing camera", () => {
    expect(cameraErrorMessage(err("NotFoundError"))).toMatch(/could not find/);
    expect(cameraErrorMessage(err("OverconstrainedError"))).toMatch(/could not find/);
  });
  it("explains a camera that is in use", () => {
    expect(cameraErrorMessage(err("NotReadableError"))).toMatch(/another app/);
    expect(cameraErrorMessage(err("AbortError"))).toMatch(/another app/);
  });
  it("has a generic message for anything else, including non errors", () => {
    expect(cameraErrorMessage(err("WeirdError"))).toMatch(/could not start/);
    expect(cameraErrorMessage("nope")).toMatch(/could not start/);
  });
});

describe("cameraSupported", () => {
  it("is true only when getUserMedia exists", () => {
    expect(cameraSupported({ mediaDevices: { getUserMedia: () => {} } } as unknown as Navigator)).toBe(true);
    expect(cameraSupported({ mediaDevices: {} } as unknown as Navigator)).toBe(false);
    expect(cameraSupported({} as unknown as Navigator)).toBe(false);
    expect(cameraSupported(undefined)).toBe(false);
  });
});
