import type { NextFunction, Request, Response } from "express";
import { appConfig } from "../config/app.js";
import { getIO } from "../realtime/socket-server.js";

const mutatingMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type DataChangedPayload = {
  at: string;
  method: string;
  path: string;
  resource: string;
};

type CoalescerTimings = {
  /** Quiet period after a person's edit before clients are told, so a burst becomes one refresh. */
  debounceMs: number;
  /** Upper bound on how long an edit can wait while more edits keep arriving. */
  maxWaitMs: number;
  /** How often machine/session traffic may trigger a refresh at most. */
  backgroundIntervalMs: number;
};

const defaultTimings: CoalescerTimings = { debounceMs: 1_000, maxWaitMs: 3_000, backgroundIntervalMs: 30_000 };

/**
 * Every client refetches all of its open screens on each `data:changed`, so
 * one event per mutation multiplies into a request storm (device telemetry
 * and presence pings alone arrive every few seconds). Clients ignore the
 * payload, so delivering the latest one per window keeps their behaviour
 * identical while bounding how often they refetch.
 */
export class DataChangeCoalescer {
  private pending: DataChangedPayload | null = null;
  private urgentSince = 0;
  private timer: NodeJS.Timeout | null = null;
  private timerIsUrgent = false;

  constructor(
    private readonly emit: (payload: DataChangedPayload) => void,
    private readonly timings: CoalescerTimings = defaultTimings,
  ) {}

  push(payload: DataChangedPayload, background: boolean) {
    this.pending = payload;

    if (background) {
      if (!this.timer) this.schedule(this.timings.backgroundIntervalMs, false);
      return;
    }

    const now = Date.now();
    if (!this.urgentSince) this.urgentSince = now;
    const remainingMaxWait = this.timings.maxWaitMs - (now - this.urgentSince);
    this.schedule(Math.max(0, Math.min(this.timings.debounceMs, remainingMaxWait)), true);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerIsUrgent = false;
    this.urgentSince = 0;
    const payload = this.pending;
    this.pending = null;
    if (payload) this.emit(payload);
  }

  private schedule(delayMs: number, urgent: boolean) {
    if (this.timer && !urgent && this.timerIsUrgent) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerIsUrgent = urgent;
    this.timer = setTimeout(() => this.flush(), delayMs);
    this.timer.unref?.();
  }
}

const backgroundPathPatterns = [
  /^\/auth\//,
  /^\/attendance\/heartbeat\/?$/,
  /^\/collaboration\/rooms\/[^/]+\/read\/?$/,
  /^\/notifications\/(?:[^/]+\/read|read-all)\/?$/,
];

function apiPath(originalUrl: string): string {
  const path = originalUrl.split("?")[0] ?? originalUrl;
  return path.startsWith(appConfig.apiPrefix) ? path.slice(appConfig.apiPrefix.length) || "/" : path;
}

/** Device telemetry, presence pings, read receipts and session plumbing — nothing another screen needs instantly. */
export function isBackgroundChange(req: Request): boolean {
  const fromDeviceAgent = ["x-device-id", "x-device-token", "x-device-key"].some((header) => Boolean(req.headers[header]));
  return fromDeviceAgent || backgroundPathPatterns.some((pattern) => pattern.test(apiPath(req.originalUrl)));
}

function resourceFromPath(path: string) {
  const [firstSegment = "unknown"] = path
    .replace(/^\/api\/v\d+\//, "")
    .split("?")[0]
    .split("/")
    .filter(Boolean);
  return firstSegment;
}

const coalescer = new DataChangeCoalescer((payload) => {
  getIO()?.emit("data:changed", payload);
});

export function dataChangeBroadcastMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!mutatingMethods.has(req.method)) {
    next();
    return;
  }

  const background = isBackgroundChange(req);
  res.on("finish", () => {
    if (res.statusCode >= 400) return;

    coalescer.push(
      {
        at: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl,
        resource: resourceFromPath(req.originalUrl),
      },
      background,
    );
  });

  next();
}
