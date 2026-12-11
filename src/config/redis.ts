import { Redis } from "ioredis";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

export type RedisStatus = "disabled" | "connected" | "unavailable";

let client: Redis | null = null;
let lastErrorLogAt = 0;

/**
 * Redis is an accelerator, never a dependency: without REDIS_URL, or while the
 * server is unreachable, every caller falls back to in-process state. Commands
 * are never queued offline, so an outage fails fast instead of piling up memory.
 */
export function initRedis(): Redis | null {
  if (client || !env.REDIS_URL) return client;

  client = new Redis(env.REDIS_URL, {
    connectTimeout: 5_000,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
  });

  client.on("ready", () => logger.info("Redis connected"));
  client.on("error", (error) => {
    const now = Date.now();
    if (now - lastErrorLogAt < 60_000) return;
    lastErrorLogAt = now;
    logger.warn(`Redis unavailable, using in-process fallback: ${error.message}`);
  });

  return client;
}

export function getReadyRedis(): Redis | null {
  return client?.status === "ready" ? client : null;
}

export function redisStatus(): RedisStatus {
  if (!client) return "disabled";
  return client.status === "ready" ? "connected" : "unavailable";
}

export async function closeRedis() {
  if (!client) return;
  const closing = client;
  client = null;
  await closing.quit().catch(() => closing.disconnect());
}
