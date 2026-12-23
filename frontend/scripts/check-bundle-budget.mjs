/**
 * Performance budget gate for the built SPA.
 *
 * Checks the bytes a real user downloads on first load:
 *  - entry JS (module script + modulepreload chunks from index.html) gzipped
 *  - entry CSS gzipped
 *  - everything the service worker precaches on install
 *  - the largest single lazy route chunk
 *
 * Run after `npm run build`:  npm run budget
 */
import { gzipSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve(process.argv[2] ?? "dist");
const KB = 1024;

const budgets = {
  // React 19 adds about 22 KB gzip to the entry bundle; the measured entry is
  // 191.5 KB gzip. Keep the gate close to that so new regressions still fail.
  entryJsGzip: 195 * KB,
  entryCssGzip: 20 * KB,
  precacheGzip: 250 * KB,
  largestChunkGzip: 80 * KB,
};

function gzipBytes(file) {
  return gzipSync(fs.readFileSync(file), { level: 9 }).length;
}

function fail(message) {
  console.error(`[budget] FAIL ${message}`);
  process.exitCode = 1;
}

const indexPath = path.join(dist, "index.html");
if (!fs.existsSync(indexPath)) {
  console.error(`[budget] ${indexPath} not found — run vite build first`);
  process.exit(1);
}
const html = fs.readFileSync(indexPath, "utf8");
const entryRefs = new Set(
  [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]),
);

let entryJs = 0;
let entryCss = 0;
for (const ref of entryRefs) {
  const file = path.join(dist, ref.slice(1));
  if (!fs.existsSync(file)) {
    fail(`entry asset named in index.html is missing: ${ref}`);
    continue;
  }
  const size = gzipBytes(file);
  if (ref.endsWith(".js")) entryJs += size;
  else if (ref.endsWith(".css")) entryCss += size;
}

// The worker embeds the precache list as a JSON array of /assets/... URLs.
const swPath = path.join(dist, "sw.js");
let precache = 0;
let precacheCount = 0;
let largest = { url: "", size: 0 };
if (fs.existsSync(swPath)) {
  const sw = fs.readFileSync(swPath, "utf8");
  const urls = new Set([...sw.matchAll(/"(\/assets\/[^"]+)"/g)].map((m) => m[1]));
  precacheCount = urls.size;
  for (const url of urls) {
    const file = path.join(dist, url.slice(1));
    if (!fs.existsSync(file)) continue;
    const size = gzipBytes(file);
    precache += size;
  }
}

const assetsDir = path.join(dist, "assets");
for (const name of fs.readdirSync(assetsDir)) {
  if (!/\.(js|css)$/.test(name)) continue;
  const size = gzipBytes(path.join(assetsDir, name));
  if (size > largest.size) largest = { url: `/assets/${name}`, size };
}

const fmt = (n) => `${(n / KB).toFixed(1)} KB gzip`;
console.log(`[budget] entry JS:        ${fmt(entryJs)} (budget ${fmt(budgets.entryJsGzip)})`);
console.log(`[budget] entry CSS:       ${fmt(entryCss)} (budget ${fmt(budgets.entryCssGzip)})`);
console.log(`[budget] precache (${precacheCount} files): ${fmt(precache)} (budget ${fmt(budgets.precacheGzip)})`);
console.log(`[budget] largest chunk:   ${fmt(largest.size)} ${largest.url} (budget ${fmt(budgets.largestChunkGzip)})`);

if (entryJs > budgets.entryJsGzip) fail(`entry JS ${fmt(entryJs)} exceeds ${fmt(budgets.entryJsGzip)}`);
if (entryCss > budgets.entryCssGzip) fail(`entry CSS ${fmt(entryCss)} exceeds ${fmt(budgets.entryCssGzip)}`);
if (precache > budgets.precacheGzip) fail(`precache ${fmt(precache)} exceeds ${fmt(budgets.precacheGzip)}`);
if (largest.size > budgets.largestChunkGzip) fail(`chunk ${largest.url} ${fmt(largest.size)} exceeds ${fmt(budgets.largestChunkGzip)}`);

if (!process.exitCode) {
  console.log("[budget] OK");
}
