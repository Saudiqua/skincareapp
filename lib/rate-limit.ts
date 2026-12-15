import { createHash } from "node:crypto";

/** One fixed window counter. `resetAt` is a ms timestamp. */
export interface CounterRecord {
  count: number;
  resetAt: number;
}

export interface CounterStore {
  get(key: string): Promise<CounterRecord | null>;
  set(key: string, value: CounterRecord): Promise<void>;
}

/** Per instance store. Used in tests and local dev, and as the fallback if the shared store fails. */
export class MemoryStore implements CounterStore {
  private map = new Map<string, CounterRecord>();

  async get(key: string) {
    return this.map.get(key) ?? null;
  }

  async set(key: string, value: CounterRecord) {
    if (this.map.size > 10_000) {
      const now = Date.now();
      for (const [k, v] of this.map) if (v.resetAt <= now) this.map.delete(k);
    }
    this.map.set(key, value);
  }
}

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export interface LimitConfig {
  perIpPerHour: number;
  perDay: number;
  salt: string;
}

export const DEFAULT_CONFIG: LimitConfig = { perIpPerHour: 6, perDay: 300, salt: "" };

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Read limits from env. Bad or missing values fall back to the defaults. */
export function loadConfig(env: Record<string, string | undefined>): LimitConfig {
  return {
    perIpPerHour: positiveInt(env.RATE_LIMIT_PER_IP_HOUR, DEFAULT_CONFIG.perIpPerHour),
    perDay: positiveInt(env.RATE_LIMIT_PER_DAY, DEFAULT_CONFIG.perDay),
    salt: env.RATE_LIMIT_SALT ?? "",
  };
}

/**
 * The visitor's IP. Only headers Netlify sets itself are trusted. X-Forwarded-For is
 * client controlled, so it is ignored. Unknown visitors share one strict bucket.
 */
export function clientIp(headers: Headers): string {
  return headers.get("x-nf-client-connection-ip")?.trim() || headers.get("x-real-ip")?.trim() || "unknown";
}

/** Store a hash, not the raw IP, so counters hold no personal data. */
export function ipKey(ip: string, salt: string): string {
  return "ip:" + createHash("sha256").update(salt + ip).digest("hex").slice(0, 32);
}

export interface Decision {
  allowed: boolean;
  retryAfterSec: number;
}

/** Count one hit against a fixed window. */
export async function hit(
  store: CounterStore,
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): Promise<Decision> {
  const rec = await store.get(key);
  if (!rec || rec.resetAt <= now) {
    await store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (rec.count >= limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)) };
  }
  await store.set(key, { count: rec.count + 1, resetAt: rec.resetAt });
  return { allowed: true, retryAfterSec: 0 };
}

export type Verdict = { ok: true } | { ok: false; scope: "ip" | "global"; retryAfterSec: number };

async function run(store: CounterStore, ip: string, cfg: LimitConfig, now: number): Promise<Verdict> {
  const perIp = await hit(store, ipKey(ip, cfg.salt), cfg.perIpPerHour, HOUR_MS, now);
  if (!perIp.allowed) return { ok: false, scope: "ip", retryAfterSec: perIp.retryAfterSec };
  const global = await hit(store, "global", cfg.perDay, DAY_MS, now);
  if (!global.allowed) return { ok: false, scope: "global", retryAfterSec: global.retryAfterSec };
  return { ok: true };
}

/** Reject if the promise has not settled in `ms`, so a hung store cannot hold the request. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("rate limit store timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export const STORE_TIMEOUT_MS = 3000;

/**
 * Check a visitor against the per IP hourly limit, then the sitewide daily cap.
 * If the shared store fails, fall back to the per instance store, so the limit
 * gets weaker but never switches off.
 */
export async function enforce(
  makePrimary: () => CounterStore,
  fallback: CounterStore,
  ip: string,
  cfg: LimitConfig,
  now: number = Date.now(),
  timeoutMs: number = STORE_TIMEOUT_MS,
): Promise<Verdict> {
  try {
    return await withTimeout(run(makePrimary(), ip, cfg, now), timeoutMs);
  } catch {
    return run(fallback, ip, cfg, now);
  }
}

export function limitMessage(v: Extract<Verdict, { ok: false }>): string {
  if (v.scope === "global") {
    return "We are very busy today and have reached our daily limit. Please try again tomorrow.";
  }
  const minutes = Math.max(1, Math.ceil(v.retryAfterSec / 60));
  return `You have used all your analyses for now. Please try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
