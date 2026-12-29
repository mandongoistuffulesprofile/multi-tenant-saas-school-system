import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cookieParser from "cookie-parser";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMockApiRouter } from "./server/mockApi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "frontend");
const distDir = path.join(frontendDir, "dist");

// Preview server, not a deployment.
//
// Production is the Compose stack in infrastructure/docker: Caddy terminates
// TLS, the `web` service serves the built SPA, and `api` answers /api,
// /webhooks and /health. This file exists so a laptop or a preview host can
// serve the whole app from one process: `npm run dev` (Vite + demo API) or
// `npm start` (frontend/dist + the API on :8080). It has no TLS, no database
// container and no health-gated rollout, so it must not face the internet.
// PORT is overridable so the proxy tests can run several servers at once.
const PORT = Number(process.env.PORT ?? 3000);
const HOST = "0.0.0.0";
const isProd = process.env.NODE_ENV === "production";

// The real API is the Go service in backend/cmd/api. It owns the database, the
// password check and the health probes. This server only serves the SPA and
// forwards the API paths to it. There is no in-memory fallback: if the API is
// down, the app reports 502 instead of answering for it.
const API_ORIGIN = process.env.API_ORIGIN ?? "http://127.0.0.1:8080";
const apiTarget = new URL(API_ORIGIN);
const apiAgent =
  apiTarget.protocol === "https:"
    ? new https.Agent({ keepAlive: true, maxSockets: 32 })
    : new http.Agent({ keepAlive: true, maxSockets: 32 });

// Same paths Caddy forwards to the API in production.
const API_PATHS = ["/api", "/webhooks", "/health", "/health/ready", "/metrics"];

function proxyToApi(req: Request, res: Response, _next: NextFunction) {
  const target = new URL(req.originalUrl, apiTarget);
  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  headers.host = apiTarget.host;
  headers["x-forwarded-for"] = req.headers["x-forwarded-for"]
    ? `${req.headers["x-forwarded-for"]}, ${req.ip}`
    : (req.ip ?? "");
  headers["x-forwarded-proto"] = req.protocol;
  headers["x-forwarded-host"] = req.headers.host ?? "";

  const transport = apiTarget.protocol === "https:" ? https : http;
  const upstream = transport.request(
    {
      hostname: apiTarget.hostname,
      port:
        apiTarget.port ||
        (apiTarget.protocol === "https:" ? 443 : 80),
      method: req.method,
      path: `${target.pathname}${target.search}`,
      headers,
      agent: apiAgent,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );

  upstream.setTimeout(30_000, () => {
    upstream.destroy(new Error("API timed out after 30 seconds"));
  });

  upstream.on("error", (err) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(502).json({
      code: "API_UNAVAILABLE",
      message: `Cannot reach the API at ${API_ORIGIN}: ${err.message}`,
    });
  });

  // The body is streamed untouched, so this mount must stay before the JSON
  // parser: once express.json() reads it, there is nothing left to forward.
  req.pipe(upstream);
}

const READINESS_TIMEOUT_MS = 3000;

/**
 * Report the Go API's readiness, not a TCP guess. The API's /health/ready
 * pings Postgres with the real credentials and pings Redis, so a wrong
 * database, user or password comes back as 503 through this endpoint.
 */
async function apiReadiness(_req: Request, res: Response) {
  const source = `${API_ORIGIN}/health/ready`;
  try {
    const response = await fetch(source, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(READINESS_TIMEOUT_MS),
    });
    const text = await response.text();
    let readiness: unknown;
    try {
      readiness = JSON.parse(text);
    } catch {
      readiness = { raw: text.slice(0, 200) };
    }
    const ready = response.ok;
    return res.status(ready ? 200 : 503).json({
      status: ready ? "ok" : "unhealthy",
      ready,
      source,
      upstream_status: response.status,
      readiness,
    });
  } catch (err) {
    return res.status(503).json({
      status: "unhealthy",
      ready: false,
      source,
      upstream_status: null,
      error: `Cannot reach the API at ${API_ORIGIN}: ${(err as Error).message}`,
      readiness: null,
    });
  }
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);

  if (isProd) {
    // The body is streamed to the API untouched, so this mount must stay
    // before express.json().
    app.use(API_PATHS, proxyToApi);
  }

  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  if (!isProd) {
    // Development only: the in-memory demo API. It needs the parsed body, and
    // it refuses to start when NODE_ENV=production, so it can never answer for
    // the real API in a deployment. It also serves /healthz in this mode.
    app.use(createMockApiRouter());
  }

  // A health answer that only means "a port opened" is worse than none: a
  // wrong database or password would still look green. In production (or when
  // API_ORIGIN is explicitly configured), /healthz therefore reports what the
  // Go API's /health/ready says, because that endpoint logs into Postgres and
  // pings Redis. In local demo mode without API_ORIGIN, avoid calling the
  // default localhost:8080 origin (which proxies back to this server in
  // preview environments).
  const hasExplicitApiOrigin = Boolean(process.env.API_ORIGIN?.trim());
  const mockReadiness = (_req: Request, res: Response) =>
    res.status(200).json({
      status: "ok",
      ready: true,
      mode: "demo",
      source: "in-memory-mock",
      readiness: { status: "ready", mode: "in-memory-mock" },
    });

  app.get("/healthz", !isProd && !hasExplicitApiOrigin ? mockReadiness : apiReadiness);
  if (!isProd) {
    // In development the proxy is not mounted, so answer here as well.
    app.get("/health/ready", !hasExplicitApiOrigin ? mockReadiness : apiReadiness);
  }

  if (!isProd) {
    if (!hasExplicitApiOrigin) {
      // Stop unmocked API/webhook paths from falling through to Vite's
      // localhost:8080 dev proxy and recursing back into this server.
      app.use(["/api", "/webhooks"], (req, res) => {
        res.status(501).json({
          code: "NOT_MOCKED",
          message: `No mock handler for ${req.method} ${req.originalUrl}`,
        });
      });
    }
    // Resolve Vite from the frontend workspace so it works under both hoisted
    // npm workspaces and isolated layouts.
    const frontendRequire = createRequire(path.join(frontendDir, "package.json"));
    const viteEntry = frontendRequire.resolve("vite");
    const { createServer: createViteServer } = await import(
      pathToFileURL(viteEntry).href
    );
    const vite = await createViteServer({
      root: frontendDir,
      configFile: path.join(frontendDir, "vite.config.ts"),
      server: {
        middlewareMode: true,
        hmr: false,
        ...(hasExplicitApiOrigin ? {} : { proxy: undefined }),
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        return res.sendFile(indexFile);
      }
      return res.status(404).send("Frontend build not found. Run npm run build first.");
    });
  }

  app.listen(PORT, HOST, () => {
    const backend = isProd
      ? `built SPA, API at ${API_ORIGIN}`
      : "Vite + mock API (in-memory demo data)";
    console.log(`Termly preview on http://${HOST}:${PORT} (${backend})`);
    if (isProd) {
      console.warn(
        "Preview only: this single process is not the production stack. Production is Caddy + web + api in infrastructure/docker/docker-compose.prod.yml.",
      );
    }
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
