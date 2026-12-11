import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import path from "node:path";
import { appConfig, isAllowedOrigin } from "./config/app.js";
import { redisStatus } from "./config/redis.js";
import { dataChangeBroadcastMiddleware } from "./middleware/data-change-broadcast.middleware.js";
import { errorMiddleware } from "./middleware/error.middleware.js";
import { notFoundMiddleware } from "./middleware/not-found.middleware.js";
import { apiRateLimiter } from "./middleware/rate-limit.middleware.js";
import { requestIdMiddleware } from "./middleware/request-id.middleware.js";
import { requestLoggerMiddleware } from "./middleware/request-logger.middleware.js";
import { publicFormPageRoutes, publicFormPrettyRoutes } from "./routes/public-enquiry.routes.js";
import { routes } from "./routes/index.js";
import { publicFormPathPrefix } from "./services/enquiry-form.service.js";

export function createApp() {
  const app = express();
  // Direct server/LAN deployment: do not trust forwarded proxy headers.
  app.set("trust proxy", false);

  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || isAllowedOrigin(origin)) {
          return callback(null, true);
        }
        return callback(new Error("Not allowed by CORS"));
      },
      credentials: true,
      exposedHeaders: ["Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: "5mb" }));
  app.use(express.urlencoded({ extended: true, limit: "5mb" }));
  app.use(apiRateLimiter);
  app.use(appConfig.apiPrefix, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });
  app.use(appConfig.apiPrefix, dataChangeBroadcastMiddleware);

  app.get("/health", (_req, res) => {
    res.status(200).json({
      success: true,
      message: "AI BOS API is healthy",
      service: appConfig.name,
      release: "1.0.17",
      redis: redisStatus(),
    });
  });

  app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));

  // Serves electron-updater's generic-provider feed (latest.yml + installer + .blockmap)
  // for the Employee desktop app. Populated by the deploy script, not by app code.
  app.use(
    "/updates/employee",
    express.static(
      path.isAbsolute(appConfig.employeeUpdateFeedDir)
        ? appConfig.employeeUpdateFeedDir
        : path.join(process.cwd(), appConfig.employeeUpdateFeedDir),
    ),
  );

  // The ads-facing enquiry form page. Lives outside the API prefix so a manager
  // can paste a short link into an ad, and outside `routes` because it is HTML,
  // not JSON, and runs with no session.
  app.use(publicFormPathPrefix, publicFormPageRoutes);

  app.use(appConfig.apiPrefix, routes);
  // Readable enquiry-form links (/<form name>/<slug>); last, so it never shadows a real route.
  app.use(publicFormPrettyRoutes);
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}
