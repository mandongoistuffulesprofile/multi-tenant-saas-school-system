import { Redis } from "@upstash/redis";

// Server-side Upstash Redis client for the Node/TypeScript side of the repo.
// Do not import this from frontend/src: Vite would bundle the REST token into
// the browser, and that token can read and write every key (refresh tokens,
// rate-limit counters, tenant status cache). The Go API uses REDIS_URL instead.
//
// Reads UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN from the process
// environment. Load the repo-root .env first, for example:
//   node --env-file=.env ...
export const redis = Redis.fromEnv();
