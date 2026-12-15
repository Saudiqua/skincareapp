import { describe, expect, it } from "vitest";
import {
  clientIp,
  DAY_MS,
  DEFAULT_CONFIG,
  enforce,
  hit,
  HOUR_MS,
  ipKey,
  limitMessage,
  loadConfig,
  MemoryStore,
  type CounterStore,
} from "./rate-limit";

const cfg = { perIpPerHour: 2, perDay: 3, salt: "s" };
const broken: () => CounterStore = () => {
  throw new Error("blobs not configured");
};

describe("hit", () => {
  it("allows up to the limit then blocks with a retry time", async () => {
    const s = new MemoryStore();
    expect((await hit(s, "k", 2, HOUR_MS, 0)).allowed).toBe(true);
    expect((await hit(s, "k", 2, HOUR_MS, 1000)).allowed).toBe(true);
    const blocked = await hit(s, "k", 2, HOUR_MS, 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(3598);
  });
  it("starts a new window once the old one has expired", async () => {
    const s = new MemoryStore();
    await hit(s, "k", 1, 1000, 0);
    expect((await hit(s, "k", 1, 1000, 500)).allowed).toBe(false);
    expect((await hit(s, "k", 1, 1000, 1000)).allowed).toBe(true);
  });
  it("keeps keys separate", async () => {
    const s = new MemoryStore();
    await hit(s, "a", 1, HOUR_MS, 0);
    expect((await hit(s, "b", 1, HOUR_MS, 0)).allowed).toBe(true);
  });
  it("never reports a retry time under one second", async () => {
    const s = new MemoryStore();
    await hit(s, "k", 1, 1000, 0);
    expect((await hit(s, "k", 1, 1000, 999)).retryAfterSec).toBe(1);
  });
});

describe("enforce", () => {
  it("blocks one visitor after the per IP limit but not another", async () => {
    const s = new MemoryStore();
    const run = (ip: string, now = 0) => enforce(() => s, new MemoryStore(), ip, { ...cfg, perDay: 99 }, now);
    expect((await run("1.1.1.1")).ok).toBe(true);
    expect((await run("1.1.1.1")).ok).toBe(true);
    const v = await run("1.1.1.1");
    expect(v).toMatchObject({ ok: false, scope: "ip" });
    expect((await run("2.2.2.2")).ok).toBe(true);
  });
  it("blocks everyone after the sitewide daily cap", async () => {
    const s = new MemoryStore();
    const run = (ip: string) => enforce(() => s, new MemoryStore(), ip, cfg, 0);
    await run("1.1.1.1");
    await run("2.2.2.2");
    await run("3.3.3.3");
    const v = await run("4.4.4.4");
    expect(v).toMatchObject({ ok: false, scope: "global" });
    expect(v.ok === false && v.retryAfterSec).toBe(DAY_MS / 1000);
  });
  it("does not count a request that the per IP limit already blocked against the daily cap", async () => {
    const s = new MemoryStore();
    const run = (ip: string) => enforce(() => s, new MemoryStore(), ip, cfg, 0);
    await run("1.1.1.1");
    await run("1.1.1.1");
    await run("1.1.1.1");
    await run("1.1.1.1");
    expect((await s.get("global"))?.count).toBe(2);
  });
  it("falls back to the per instance store when the shared store fails, and still limits", async () => {
    const fallback = new MemoryStore();
    const run = () => enforce(broken, fallback, "1.1.1.1", cfg, 0);
    expect((await run()).ok).toBe(true);
    expect((await run()).ok).toBe(true);
    expect((await run()).ok).toBe(false);
  });
  it("falls back when the shared store hangs", async () => {
    const hanging: CounterStore = { get: () => new Promise(() => {}), set: async () => {} };
    const v = await enforce(() => hanging, new MemoryStore(), "1.1.1.1", cfg, 0, 20);
    expect(v.ok).toBe(true);
  });
  it("falls back when the shared store throws on read or write", async () => {
    const failing: CounterStore = {
      get: async () => {
        throw new Error("boom");
      },
      set: async () => {},
    };
    expect((await enforce(() => failing, new MemoryStore(), "1.1.1.1", cfg, 0)).ok).toBe(true);
  });
});

describe("clientIp", () => {
  it("prefers the Netlify header", () => {
    const h = new Headers({ "x-nf-client-connection-ip": " 9.9.9.9 ", "x-real-ip": "8.8.8.8" });
    expect(clientIp(h)).toBe("9.9.9.9");
  });
  it("falls back to x-real-ip then unknown, and ignores x-forwarded-for", () => {
    expect(clientIp(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6" }))).toBe("unknown");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("ipKey", () => {
  it("is stable, salted, and does not contain the IP", () => {
    expect(ipKey("1.2.3.4", "a")).toBe(ipKey("1.2.3.4", "a"));
    expect(ipKey("1.2.3.4", "a")).not.toBe(ipKey("1.2.3.4", "b"));
    expect(ipKey("1.2.3.4", "a")).not.toContain("1.2.3.4");
  });
});

describe("loadConfig", () => {
  it("reads valid values", () => {
    expect(loadConfig({ RATE_LIMIT_PER_IP_HOUR: "3", RATE_LIMIT_PER_DAY: "50", RATE_LIMIT_SALT: "x" })).toEqual({
      perIpPerHour: 3,
      perDay: 50,
      salt: "x",
    });
  });
  it("uses defaults for missing, zero, negative, fractional or non numeric values", () => {
    expect(loadConfig({})).toEqual(DEFAULT_CONFIG);
    for (const bad of ["0", "-2", "1.5", "abc", ""]) {
      expect(loadConfig({ RATE_LIMIT_PER_IP_HOUR: bad, RATE_LIMIT_PER_DAY: bad })).toEqual(DEFAULT_CONFIG);
    }
  });
});

describe("limitMessage", () => {
  it("rounds up to whole minutes and pluralises", () => {
    expect(limitMessage({ ok: false, scope: "ip", retryAfterSec: 61 })).toContain("2 minutes");
    expect(limitMessage({ ok: false, scope: "ip", retryAfterSec: 30 })).toContain("1 minute.");
  });
  it("has a separate message for the daily cap", () => {
    expect(limitMessage({ ok: false, scope: "global", retryAfterSec: 5 })).toContain("tomorrow");
  });
});
