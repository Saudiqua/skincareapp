import { describe, expect, it, vi } from "vitest";
import { AnalysisError, analyzePhoto, DEFAULT_MODEL, errorText, extractJson, MAX_BASE64_CHARS, parseRequestBody } from "./analyze";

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
const withText = (text: unknown) => ({ choices: [{ message: { content: text } }] });
const img = { base64: "AAAA", mediaType: "image/jpeg" as const };
const run = (fetchFn: ReturnType<typeof vi.fn>, extra = {}) => analyzePhoto({ apiKey: "k", fetchFn: fetchFn as unknown as typeof fetch, ...extra }, img);

describe("analyzePhoto", () => {
  it("returns the validated JSON result", async () => {
    await expect(run(reply(withText(JSON.stringify(good))))).resolves.toMatchObject({ skinType: "dry" });
  });

  it("sends the key as a bearer token, the image as a data URL, and asks for JSON", async () => {
    const fetchFn = reply(withText(JSON.stringify(good)));
    await run(fetchFn, { apiKey: "secret-key", model: "some-model" });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer secret-key");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body);
    expect(body.model).toBe("some-model");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0].content).toContain("photoUsable");
    expect(body.messages[0].content).not.toContain("$schema");
    expect(body.messages[1].content[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,AAAA" },
    });
  });

  it("uses the default model when none is given", async () => {
    const fetchFn = reply(withText(JSON.stringify(good)));
    await run(fetchFn);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body).model).toBe(DEFAULT_MODEL);
  });

  it("maps a network failure to 502", async () => {
    await expect(run(vi.fn().mockRejectedValue(new Error("down")))).rejects.toMatchObject({ status: 502 });
  });

  it("maps a timeout or abort to 504", async () => {
    for (const name of ["TimeoutError", "AbortError"]) {
      const err = Object.assign(new Error("t"), { name });
      await expect(run(vi.fn().mockRejectedValue(err))).rejects.toMatchObject({ status: 504 });
    }
  });

  it("maps 429 to busy, 413 to too large, and other HTTP errors to 502", async () => {
    await expect(run(reply({}, 429))).rejects.toMatchObject({ status: 429 });
    await expect(run(reply({}, 413))).rejects.toMatchObject({ status: 413 });
    await expect(run(reply({}, 500))).rejects.toMatchObject({ status: 502 });
  });

  it("keeps the provider's error text out of the message unless debug is on", async () => {
    const body = { error: { type: "invalid_request_error", code: "model_not_found", message: "no such model" } };
    await expect(run(reply(body, 404))).rejects.toMatchObject({
      message: "This tool is temporarily unavailable. Please try again later.",
    });
    await expect(run(reply(body, 404), { debug: true })).rejects.toThrow(
      "[debug: 404 model_not_found no such model]",
    );
  });

  it("calls key, billing and model problems unavailable (503) and other errors a plain error (502)", async () => {
    for (const status of [401, 402, 403, 404]) {
      await expect(run(reply({}, status))).rejects.toMatchObject({ status: 503 });
    }
    await expect(run(reply({}, 400))).rejects.toMatchObject({
      status: 502,
      message: "The analysis service returned an error. Please try again.",
    });
  });

  it("extracts error text from JSON (code, type or neither) and plain text bodies", () => {
    expect(errorText(JSON.stringify({ error: { code: "c", type: "t", message: "bad" } }))).toBe("c bad");
    expect(errorText(JSON.stringify({ error: { type: "t", message: "bad" } }))).toBe("t bad");
    expect(errorText(JSON.stringify({ error: { message: "bad" } }))).toBe("bad");
    expect(errorText("plain text")).toBe("plain text");
    expect(errorText(JSON.stringify({ nope: 1 }))).toBe('{"nope":1}');
  });

  it("accepts JSON wrapped in think tags or code fences", async () => {
    const wrapped = `<think>hmm { not json }</think>\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``;
    await expect(run(reply(withText(wrapped)))).resolves.toMatchObject({ skinType: "dry" });
  });

  it("extractJson removes think blocks, including an unterminated one, and slices the object", () => {
    expect(extractJson('<think>a</think>{"a":1}')).toBe('{"a":1}');
    expect(extractJson('{"a":1}<think>never closed')).toBe('{"a":1}');
    expect(extractJson('text {"a":{"b":2}} more')).toBe('{"a":{"b":2}}');
    expect(extractJson("  no braces  ")).toBe("no braces");
  });

  it("throws 502 when there are no choices, empty or non string content, or bad JSON", async () => {
    await expect(run(reply({ choices: [] }))).rejects.toMatchObject({ status: 502 });
    await expect(run(reply(withText("")))).rejects.toMatchObject({ status: 502 });
    await expect(run(reply(withText(123)))).rejects.toMatchObject({ status: 502 });
    await expect(run(reply(withText("not json")))).rejects.toMatchObject({ status: 502 });
  });

  it("throws 502 when the result fails validation", async () => {
    const bad = reply(withText(JSON.stringify({ ...good, skinType: "purple" })));
    await expect(run(bad)).rejects.toBeInstanceOf(AnalysisError);
  });

  it("throws 502 when the response body is not JSON", async () => {
    await expect(run(vi.fn().mockResolvedValue(new Response("<html>", { status: 200 })))).rejects.toMatchObject({
      status: 502,
    });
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
