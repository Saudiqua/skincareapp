import { describe, expect, it, vi } from "vitest";
import { AnalysisError, analyzePhoto, MAX_BASE64_CHARS, parseRequestBody, type MessagesClient } from "./analyze";

const good = {
  photoUsable: true,
  photoNote: "",
  skinType: "dry",
  concerns: ["dryness"],
  observations: ["Some dry patches on the cheeks."],
  suggestSeeProfessional: false,
};

const fake = (content: unknown[]): MessagesClient => ({
  messages: { create: vi.fn().mockResolvedValue({ content }) },
});
const img = { base64: "AAAA", mediaType: "image/jpeg" as const };

describe("analyzePhoto", () => {
  it("returns the validated tool result", async () => {
    const client = fake([{ type: "tool_use", id: "t", name: "report_skin_analysis", input: good }]);
    await expect(analyzePhoto(client, img)).resolves.toMatchObject({ skinType: "dry" });
  });
  it("forces the tool and sends the image", async () => {
    const client = fake([{ type: "tool_use", id: "t", name: "report_skin_analysis", input: good }]);
    await analyzePhoto(client, img, "some-model");
    const arg = (client.messages.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(arg.model).toBe("some-model");
    expect(arg.tool_choice).toEqual({ type: "tool", name: "report_skin_analysis" });
    expect(arg.messages[0].content[0].type).toBe("image");
  });
  it("throws a 502 when there is no tool result", async () => {
    const client = fake([{ type: "text", text: "hi" }]);
    await expect(analyzePhoto(client, img)).rejects.toMatchObject({ status: 502 });
    await expect(analyzePhoto(client, img)).rejects.toBeInstanceOf(AnalysisError);
  });
  it("throws a 502 when the result fails validation", async () => {
    const client = fake([{ type: "tool_use", id: "t", name: "x", input: { ...good, skinType: "purple" } }]);
    await expect(analyzePhoto(client, img)).rejects.toMatchObject({ status: 502 });
  });
});

describe("parseRequestBody", () => {
  const ok = { image: "AAAA", mediaType: "image/jpeg", consent: true };
  it("accepts a valid body", () => {
    expect(parseRequestBody(ok)).toEqual({ base64: "AAAA", mediaType: "image/jpeg" });
  });
  it("rejects non objects", () => {
    expect(typeof parseRequestBody(null)).toBe("string");
    expect(typeof parseRequestBody("x")).toBe("string");
  });
  it("requires consent", () => {
    expect(parseRequestBody({ ...ok, consent: false })).toMatch(/consent/);
  });
  it("rejects missing, oversized and malformed images", () => {
    expect(parseRequestBody({ ...ok, image: "" })).toMatch(/No photo/);
    expect(parseRequestBody({ ...ok, image: "A".repeat(MAX_BASE64_CHARS + 1) })).toMatch(/too large/);
    expect(parseRequestBody({ ...ok, image: "not base64!" })).toMatch(/not valid/);
  });
  it("rejects unsupported media types", () => {
    expect(parseRequestBody({ ...ok, mediaType: "image/gif" })).toMatch(/JPEG/);
  });
});
