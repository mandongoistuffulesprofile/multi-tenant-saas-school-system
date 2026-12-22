import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import { compression } from "vite-plugin-compression2";
import lightningcss from "vite-plugin-lightningcss";
import http from "node:http";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// Keep-alive agent so the dev proxy does not tear down connections to the
// backend mid-request (source of intermittent "ECONNRESET" in the browser).
const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });

// Vendor chunks: stable code stays cached across dep upgrades so a one-line
// change in a page does not invalidate the entire bundle for every user.
// Vite 8 bundles with Rolldown, which replaces the object form of manualChunks
// with advancedChunks.groups.
const vendorGroups = [
  { name: "react", test: /node_modules[\\/](react|react-dom|react-router|react-router-dom)[\\/]/ },
  { name: "i18n", test: /node_modules[\\/](i18next|react-i18next)[\\/]/ },
  { name: "state", test: /node_modules[\\/](zustand|axios)[\\/]/ },
  { name: "lucide", test: /node_modules[\\/]lucide-react[\\/]/ },
];

export default defineConfig(({ command }) => {
  const isBuild = command === "build";

  return {
    plugins: [
      react(),
      ...(isBuild
        ? [
            visualizer({
              filename: `${__dirname}/stats.html`,
              gzipSize: true,
              brotliSize: true,
              openOnBuild: false,
            }),
            lightningcss({
              browserslist: [">0.5%", "last 2 versions", "not dead"],
              minify: true,
            }),
            compression({ algorithm: "brotliCompress", filename: "[path][base].br", threshold: 0 }),
            compression({ algorithm: "gzip", filename: "[path][base].gz", threshold: 0 }),
          ]
        : []),
    ],
    build: {
      target: "es2018", // modern Android Chrome; less transpilation, smaller output
      chunkSizeWarningLimit: 800,
      rollupOptions: {
        output: {
          advancedChunks: { groups: vendorGroups },
        },
      },
    },
    server: {
      port: 3000,
      host: "0.0.0.0",
      allowedHosts: true,
      hmr: false,
      // Forward the API paths to the local Go API so the default relative
      // VITE_API_BASE=/api/v1 works during development on any OS.
      proxy: {
        "/api": {
          target: "http://localhost:8080",
          changeOrigin: true,
          ws: true,
          agent: keepAliveAgent,
        },
        "/webhooks": {
          target: "http://localhost:8080",
          changeOrigin: true,
          agent: keepAliveAgent,
        },
        "/health": {
          target: "http://localhost:8080",
          changeOrigin: true,
          agent: keepAliveAgent,
        },
      },
    },
    // The service worker only registers in a production build, so offline
    // testing needs `vite preview`. Preview does not inherit `server.proxy`;
    // without this the built app cannot reach /api on the preview origin.
    preview: {
      port: 4173,
      host: "127.0.0.1",
      proxy: {
        "/api": {
          target: "http://localhost:8080",
          changeOrigin: true,
          ws: true,
          agent: keepAliveAgent,
        },
      },
    },
  };
});