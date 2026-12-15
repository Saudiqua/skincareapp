import { describe, expect, it, vi } from "vitest";
import { AnalysisError, analyzePhoto, DEFAULT_MODEL, MAX_BASE64_CHARS, errorText, parseRequestBody, thinkingConfig } from "./analyze";

const good = {
  photoUsable: true,
  photoNote: "",
  skinType: "dry",
  concerns: ["dryness"],
  observations: ["Some dry patches on the cheeks."],
  suggestSeeProfessional: false,
};

const reply = (body: unknown, status = 200) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
const withText = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const img = { base64: "AAAA", mediaType: "image/jpeg" as const };

describe("analyzePhoto", () => {
  it("returns the validated JSON result", async () => {
    const fetchFn = reply(withText(JSON.stringify(good)));
    await expect(analyzePhoto({ apiKey: "k", fetchFn }, img)).resolves.toMatchObject({ skinType: "dry" });
  });

  it("sends the key in a header, the image inline, and asks for JSON", async () => {
    const fetchFn = reply(withText(JSON.stringify(good)));
    await analyzePhoto({ apiKey: "secret-key", model: "some-model", fetchFn }, img);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toContain("/models/some-model:generateContent");
    expect(url).not.toContain("secret-key");
    expect(init.headers["x-goog-api-key"]).toBe("secret-key");
    const body = JSON.parse(init.body);
    expect(body.contents[0].parts[0].inlineData).toEqual({ mimeType: "image/jpeg", data: "AAAA" });
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseJsonSchema.$schema).toBeUndefined();
  });

  it("uses the default model when none is given", async () => {
    const fetchFn = reply(withText(JSON.stringify(good)));
    await analyzePhoto({ apiKey: "k", fetchFn }, img);
    expect(fetchFn.mock.calls[0][0]).toContain(DEFAULT_MODEL);
  });

  it("maps a network failure to 502", async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error("down"));
    await expect(analyzePhoto({ apiKey: "k", fetchFn }, img)).rejects.toMatchObject({ status: 502 });
  });

  it("keeps Google's error text out of the message unless debug is on", async () => {
    const body = { error: { status: "NOT_FOUND", message: "models/x is not found" } };
    await expect(analyzePhoto({ apiKey: "k", fetchFn: reply(body, 404) }, img)).rejects.toMatchObject({
      message: "The analysis service returned an error. Please try again.",
    });
    await expect(analyzePhoto({ apiKey: "k", debug: true, fetchFn: reply(body, 404) }, img)).rejects.toThrow(
      "[debug: 404 NOT_FOUND models/x is not found]",
    );
  });

  it("extracts error text from JSON, status only, or plain text bodies", () => {
    expect(errorText(JSON.stringify({ error: { message: "bad" } }))).toBe("bad");
    expect(errorText(JSON.stringify({ error: { status: "X", message: "bad" } }))).toBe("X bad");
    expect(errorText("plain text")).toBe("plain text");
    expect(errorText(JSON.stringify({ nope: 1 }))).toBe('{"nope":1}');
  });

  it("maps a timeout or abort to 504", async () => {
    for (const name of ["TimeoutError", "AbortError"]) {
      const err = Object.assign(new Error("t"), { name });
      const fetchFn = vi.fn().mockRejectedValue(err);
      await expect(analyzePhoto({ apiKey: "k", fetchFn }, img)).rejects.toMatchObject({ status: 504 });
    }
  });

  it("passes an abort signal and turns thinking off for 2.5 flash only", async () => {
    const fetchFn = reply(withText(JSON.stringify(good)));
    await analyzePhoto({ apiKey: "k", model: "gemini-2.5-flash", fetchFn }, img);
    expect(fetchFn.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body).generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfig("gemini-2.5-flash-lite")).toEqual({ thinkingConfig: { thinkingBudget: 0 } });
    expect(thinkingConfig("gemini-2.5-pro")).toEqual({});
    expect(thinkingConfig("something-else")).toEqual({});
  });

  it("maps 429 to a busy message and other HTTP errors to 502", async () => {
    await expect(analyzePhoto({ apiKey: "k", fetchFn: reply({}, 429) }, img)).rejects.toMatchObject({ status: 429 });
    await expect(analyzePhoto({ apiKey: "k", fetchFn: reply({}, 500) }, img)).rejects.toMatchObject({ status: 502 });
  });

  it("maps a blocked prompt to 422", async () => {
    const fetchFn = reply({ promptFeedback: { blockReason: "SAFETY" } });
    await expect(analyzePhoto({ apiKey: "k", fetchFn }, img)).rejects.toMatchObject({ status: 422 });
  });

  it("throws 502 when there is no text, bad JSON, or a result that fails validation", async () => {
    await expect(analyzePhoto({ apiKey: "k", fetchFn: reply({ candidates: [] }) }, img)).rejects.toMatchObject({ status: 502 });
    await expect(analyzePhoto({ apiKey: "k", fetchFn: reply(withText("not json")) }, img)).rejects.toMatchObject({ status: 502 });
    const bad = reply(withText(JSON.stringify({ ...good, skinType: "purple" })));
    await expect(analyzePhoto({ apiKey: "k", fetchFn: bad }, img)).rejects.toBeInstanceOf(AnalysisError);
  });

  it("throws 502 when the response body is not JSON", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("<html>", { status: 200 }));
    await expect(analyzePhoto({ apiKey: "k", fetchFn }, img)).rejects.toMatchObject({ status: 502 });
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
