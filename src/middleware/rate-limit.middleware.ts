import type { Request, RequestHandler } from "express";
import rateLimit, { MemoryStore, type ClientRateLimitInfo, type Options, type Store } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { appConfig } from "../config/app.js";
import { env } from "../config/env.js";
import { getReadyRedis } from "../config/redis.js";
import { refreshTokenCookieName } from "../constants/auth.js";
import { AppError } from "../utils/app-error.js";

/**
 * The visitor's own address. `trust proxy` is off app-wide, so `req.ip` is the
 * reverse proxy in production and every caller would otherwise share one
 * rate-limit bucket.
 */
export function clientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const first = typeof forwarded === "string" && forwarded.length ? forwarded.split(",")[0]?.trim() : undefined;
  return first || req.ip || "unknown";
}

/**
 * Counts in Redis when it is reachable, so limits are shared by every backend
 * process and survive restarts; otherwise counts in memory. A Redis outage
 * therefore degrades to per-process limits instead of blocking requests.
 */
export class ResilientRateLimitStore implements Store {
  private readonly memory = new MemoryStore();
  private windowMs = 60_000;

  constructor(readonly prefix: string) {}

  init(options: Options) {
    this.windowMs = options.windowMs;
    this.memory.init(options);
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const redis = getReadyRedis();
    if (redis) {
      try {
        const redisKey = this.prefix + key;
        const results = await redis.multi().incr(redisKey).pexpire(redisKey, this.windowMs, "NX").pttl(redisKey).exec();
        const totalHits = Number(results?.[0]?.[1]);
        const ttl = Number(results?.[2]?.[1]);
        if (Number.isFinite(totalHits)) {
          return { totalHits, resetTime: new Date(Date.now() + (ttl > 0 ? ttl : this.windowMs)) };
        }
      } catch {
        // Fall through to the in-process counter.
      }
    }
    return this.memory.increment(key);
  }

  async decrement(key: string) {
    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.decr(this.prefix + key);
        return;
      } catch {
        // Fall through to the in-process counter.
      }
    }
    await this.memory.decrement(key);
  }

  async resetKey(key: string) {
    await getReadyRedis()?.del(this.prefix + key).catch(() => undefined);
    await this.memory.resetKey(key);
  }

  shutdown() {
    this.memory.shutdown();
  }
}

function bearerToken(req: Request): string | undefined {
  const authorization = req.headers.authorization;
  return typeof authorization === "string" && authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : undefined;
}

/**
 * Who a token belongs to, trusted only if this server signed it. Expiry is
 * ignored on purpose: an expired token still identifies its owner for
 * counting, and the auth middleware rejects it on its own.
 */
function signedSubject(token: string | undefined, secret: string): string | undefined {
  if (!token) return undefined;
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      ignoreExpiration: true,
    });
    return typeof payload === "object" && typeof payload.sub === "string" ? payload.sub : undefined;
  } catch {
    return undefined;
  }
}

function hasDeviceCredentials(req: Request): boolean {
  return ["x-device-id", "x-device-token", "x-device-key"].some((header) => {
    const value = req.headers[header];
    return typeof value === "string" && value.trim().length > 0;
  });
}

function loginEmail(req: Request): string {
  return typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim() : "";
}

type LimitScope = { kind: "user" | "network" | "anonymous"; key: string };

const scopes = new WeakMap<Request, LimitScope>();
const staticPathPrefixes = ["/uploads/", "/updates/"];

/**
 * Signed-in people are counted per user, device agents and static files per
 * IP in a large shared pool, and everything else per IP (+ login email) — so a
 * building full of PCs behind one address no longer starves its own users.
 */
export function rateLimitScope(req: Request): LimitScope {
  const cached = scopes.get(req);
  if (cached) return cached;

  const userId = signedSubject(bearerToken(req), env.JWT_ACCESS_SECRET);
  const isStaticRead = (req.method === "GET" || req.method === "HEAD") && staticPathPrefixes.some((prefix) => req.path.startsWith(prefix));
  const scope: LimitScope = userId
    ? { kind: "user", key: `user:${userId}` }
    : hasDeviceCredentials(req) || isStaticRead
      ? { kind: "network", key: `network:${clientIp(req)}` }
      : { kind: "anonymous", key: `${loginEmail(req)}:${clientIp(req)}` };

  scopes.set(req, scope);
  return scope;
}

function tooManyRequests(message: string): Pick<Options, "message" | "handler"> {
  return {
    message: { success: false, message },
    handler(_req, _res, next) {
      next(new AppError(message, 429));
    },
  };
}

function scopedLimiter(prefix: string, windowMs: number, limit: number) {
  return rateLimit({
    windowMs,
    limit,
    store: new ResilientRateLimitStore(prefix),
    passOnStoreError: true,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => rateLimitScope(req).key,
    ...tooManyRequests("Too many requests. Please try again later."),
  });
}

const limiters = {
  user: scopedLimiter("rl:user:", env.RATE_LIMIT_USER_WINDOW_MS, env.RATE_LIMIT_USER_MAX),
  network: scopedLimiter("rl:network:", env.RATE_LIMIT_NETWORK_WINDOW_MS, env.RATE_LIMIT_NETWORK_MAX),
  anonymous: scopedLimiter("rl:anon:", env.RATE_LIMIT_WINDOW_MS, env.RATE_LIMIT_MAX),
};

// Health probes and sign-in/session recovery must stay reachable even when a
// budget is spent; the auth endpoints carry their own stricter limiter.
const unthrottledPaths = new Set(["/health", `${appConfig.apiPrefix}/auth/login`, `${appConfig.apiPrefix}/auth/refresh-token`]);

export const apiRateLimiter: RequestHandler = (req, res, next) => {
  if (unthrottledPaths.has(req.path)) {
    next();
    return;
  }
  void limiters[rateLimitScope(req).kind](req, res, next);
};

/** Failed sign-ins per email+IP; failed token refreshes per user, so one stale client cannot lock out its whole office. */
function authAttemptKey(req: Request): string {
  const userId = signedSubject(bearerToken(req), env.JWT_ACCESS_SECRET);
  if (userId) return `user:${userId}`;

  const bodyToken = typeof req.body?.refreshToken === "string" ? req.body.refreshToken : undefined;
  const cookieToken = typeof req.cookies?.[refreshTokenCookieName] === "string" ? req.cookies[refreshTokenCookieName] : undefined;
  const refreshUserId = signedSubject(bodyToken ?? cookieToken, env.JWT_REFRESH_SECRET);
  if (refreshUserId) return `refresh:${refreshUserId}`;

  return `${loginEmail(req)}:${clientIp(req)}`;
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  store: new ResilientRateLimitStore("rl:auth:"),
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: authAttemptKey,
  message: {
    success: false,
    message: "Too many authentication attempts. Please try again later.",
  },
  handler(req, _res, next) {
    next(new AppError("Too many authentication attempts. Please try again later.", 429));
  },
});

/**
 * The public enquiry form is the one unauthenticated write in the app and it
 * sits on ad traffic, so it gets its own tight budget per IP rather than the
 * generous global API allowance.
 */
export const publicEnquiryRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator(req) {
    return `enquiry:${clientIp(req)}`;
  },
  message: {
    success: false,
    message: "Too many enquiries from this connection. Please try again later.",
  },
  handler(_req, _res, next) {
    next(new AppError("Too many enquiries from this connection. Please try again later.", 429));
  },
});

/** Reading a form page is harmless but still worth a ceiling against scraping. */
export const publicFormViewRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator(req) {
    return `form-view:${clientIp(req)}`;
  },
  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
  handler(_req, _res, next) {
    next(new AppError("Too many requests. Please try again later.", 429));
  },
});

export const securityDashboardRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator(req) {
    return typeof req.user?.id === "string" ? req.user.id : (req.ip ?? "unknown");
  },
  message: {
    success: false,
    message: "Too many security dashboard requests.",
  },
  handler(req, _res, next) {
    next(new AppError("Too many security dashboard requests.", 429));
  },
});
