import { Redis } from "@upstash/redis";

// Server-side Upstash Redis client for the Node/TypeScript side of the repo.
// Do not import this from frontend/src: Vite would bundle the REST token into
// the browser, and that token can read and write every key (refresh tokens,
// rate-limit counters, tenant status cache). The Go API uses REDIS_URL instead.
//
// Reads UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN from the process
// environment. Falls back to an in-memory Map when unconfigured so preview
// environments without Upstash credentials do not crash on import.
const hasUpstashEnv =
  Boolean(process.env.UPSTASH_REDIS_REST_URL) &&
  Boolean(process.env.UPSTASH_REDIS_REST_TOKEN);

const memoryStore = new Map<string, unknown>();

const mockRedis = {
  get: async <T = unknown>(key: string): Promise<T | null> =>
    (memoryStore.get(key) as T | undefined) ?? null,
  set: async (key: string, value: unknown): Promise<"OK"> => {
    memoryStore.set(key, value);
    return "OK";
  },
  del: async (...keys: string[]): Promise<number> => {
    let deleted = 0;
    for (const key of keys) {
      if (memoryStore.delete(key)) deleted += 1;
    }
    return deleted;
  },
  incr: async (key: string): Promise<number> => {
    const next = Number(memoryStore.get(key) ?? 0) + 1;
    memoryStore.set(key, next);
    return next;
  },
};

export const redis = hasUpstashEnv
  ? Redis.fromEnv()
  : (mockRedis as unknown as Redis);
