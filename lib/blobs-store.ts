import { getStore } from "@netlify/blobs";
import type { CounterRecord, CounterStore } from "./rate-limit";

/**
 * Counters shared by every serverless instance, kept in Netlify Blobs.
 * Throws when Blobs is not configured (for example on a laptop), which makes
 * `enforce` fall back to the per instance store.
 * Reads and writes are not atomic, so a burst of simultaneous requests can slip a few
 * extra through. That is fine for cost control.
 */
export function blobsStore(): CounterStore {
  const store = getStore("rate-limits");
  return {
    async get(key) {
      return (await store.get(key, { type: "json" })) as CounterRecord | null;
    },
    async set(key, value) {
      await store.setJSON(key, value);
    },
  };
}
