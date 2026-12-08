import express from "express";
import cookieParser from "cookie-parser";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMockApiRouter } from "./server/mockApi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "frontend");
const distDir = path.join(frontendDir, "dist");

const PORT = 3000;
const HOST = "0.0.0.0";
const isProd = process.env.NODE_ENV === "production";

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  // Mount in-memory API routes before Vite / static fallback
  app.use(createMockApiRouter());

  if (!isProd) {
    const viteEntry = pathToFileURL(
      path.join(frontendDir, "node_modules", "vite", "dist", "node", "index.js"),
    ).href;
    const { createServer: createViteServer } = await import(viteEntry);
    const vite = await createViteServer({
      root: frontendDir,
      configFile: path.join(frontendDir, "vite.config.ts"),
      server: {
        middlewareMode: true,
        hmr: false,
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
    console.log(`Shule Yetu running on http://${HOST}:${PORT} (${isProd ? "production" : "development"})`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
