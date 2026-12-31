#!/usr/bin/env node
/**
 * Export print-ready Termly marketing posters from /posters.
 *
 * Run a dev server (or point at the live site), then:
 *   node scripts/posters/capture.mjs --base-url http://localhost:5173
 *
 * Each sheet already includes 3 mm bleed on every side. The PDF page is trim
 * size + 6 mm, so the print shop only needs to trim to A3/A2/A4.
 *
 * Flags (all optional):
 *   --base-url       default http://localhost:5173 (use https://termly.co.ke for live)
 *   --out            default posters-out (git-ignored)
 *   --poster         all | platform | fees | cbc | parents (default all)
 *   --size           a4 | a3 | a2 | all (default a3)
 *   --lang           en | sw | both (default both)
 *   --format         pdf | png | both (default both)
 *   --dpr            device scale factor for PNG; default 300/96 (300 dpi)
 *   --chrome         default /usr/bin/google-chrome
 *   --puppeteer-root default /tmp/kilo/shots (module that provides puppeteer-core)
 *   --verify-root    directory with jsqr and pngjs for the QR decode check (optional)
 *   --dry-run        print the plan without launching a browser
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const argv = process.argv.slice(2);

function flag(name, fallback) {
  const withEquals = argv.find((a) => a.startsWith(`--${name}=`));
  if (withEquals) return withEquals.slice(name.length + 3);
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const next = argv[index + 1];
  return next && !next.startsWith("--") ? next : true;
}

const BASE_URL = String(flag("base-url", "http://localhost:5173")).replace(/\/$/, "");
const OUT_DIR = path.resolve(String(flag("out", "posters-out")));
const POSTER = String(flag("poster", "all"));
const SIZE = String(flag("size", "a3"));
const LANG = String(flag("lang", "both"));
const FORMAT = String(flag("format", "both"));
const DPR = Number(flag("dpr", 300 / 96));
const CHROME = String(flag("chrome", "/usr/bin/google-chrome"));
const PUPPETEER_ROOT = String(flag("puppeteer-root", "/tmp/kilo/shots"));
const VERIFY_ROOT = String(flag("verify-root", process.cwd()));
const DRY_RUN = Boolean(flag("dry-run", false));

const BLEED_MM = 3;
const SIZES = {
  a4: { label: "A4", trimW: 210, trimH: 297 },
  a3: { label: "A3", trimW: 297, trimH: 420 },
  a2: { label: "A2", trimW: 420, trimH: 594 },
};
const POSTER_IDS = ["platform", "fees", "cbc", "parents"];
const QR_TARGET = "https://termly.co.ke";

function pickList(value, allowed, name) {
  const raw = String(value).toLowerCase();
  const list = raw === "all" ? allowed : raw === "both" ? allowed : raw.split(",").map((v) => v.trim()).filter(Boolean);
  for (const item of list) {
    if (!allowed.includes(item)) {
      throw new Error(`Unknown --${name} value "${item}". Use one of: ${allowed.join(", ")}, all${name === "lang" ? " or both" : ""}.`);
    }
  }
  return list;
}

function pngSize(buffer) {
  if (buffer.length < 24) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function loadPuppeteer() {
  try {
    const mod = await import("puppeteer-core");
    return mod.default || mod;
  } catch {
    try {
      const requireFrom = createRequire(path.join(PUPPETEER_ROOT, "index.js"));
      return requireFrom("puppeteer-core");
    } catch {
      throw new Error(
        `puppeteer-core not found. Install it with: npm install --prefix ${PUPPETEER_ROOT} puppeteer-core@24 --no-audit --no-fund`,
      );
    }
  }
}

async function loadQrDecoders() {
  const load = async (name) => {
    try {
      const mod = await import(name);
      return mod.default || mod;
    } catch {
      try {
        const requireFrom = createRequire(path.join(VERIFY_ROOT, "index.js"));
        return requireFrom(name);
      } catch {
        return null;
      }
    }
  };
  const PNG = await load("pngjs");
  const jsQR = await load("jsqr");
  const PngClass = PNG?.PNG || PNG;
  if (!PngClass || !jsQR) return null;
  return { PngClass, jsQR };
}

function decodeQr(buffer, decoders) {
  if (!decoders) return null;
  const { PngClass, jsQR } = decoders;
  const png = PngClass.sync.read(buffer);
  const result = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return result?.data || null;
}

async function main() {
  if (!Number.isFinite(DPR) || DPR <= 0) throw new Error("--dpr must be a positive number.");
  if (!["pdf", "png", "both"].includes(FORMAT)) throw new Error("--format must be pdf, png or both.");

  const posters = pickList(POSTER, POSTER_IDS, "poster");
  const sizes = pickList(SIZE, Object.keys(SIZES), "size");
  const langs = pickList(LANG, ["en", "sw"], "lang");
  const jobs = [];
  for (const size of sizes) {
    for (const poster of posters) {
      for (const lang of langs) jobs.push({ size, poster, lang });
    }
  }

  console.log(`Base URL: ${BASE_URL}`);
  console.log(`Posters: ${posters.join(", ")}`);
  console.log(`Sizes: ${sizes.join(", ")} (each includes ${BLEED_MM} mm bleed)`);
  console.log(`Languages: ${langs.join(", ")}`);
  console.log(`Format: ${FORMAT} · PNG scale: ${DPR.toFixed(3)}x`);
  console.log(`Output: ${OUT_DIR}`);
  if (DRY_RUN) {
    for (const job of jobs) {
      const s = SIZES[job.size];
      const pageW = s.trimW + BLEED_MM * 2;
      const pageH = s.trimH + BLEED_MM * 2;
      console.log(`  would export termly-${job.poster}-${job.size}-${job.lang} · ${pageW} × ${pageH} mm · trim ${s.label}`);
    }
    return;
  }

  if (!fs.existsSync(CHROME)) {
    throw new Error(`Chrome not found at ${CHROME}. Pass --chrome /path/to/chrome.`);
  }
  const puppeteer = await loadPuppeteer();
  const decoders = await loadQrDecoders();
  if (!decoders) {
    console.warn(
      "QR decode check skipped. Install jsqr and pngjs (or pass --verify-root) to verify the rendered QR automatically.",
    );
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--font-render-hinting=none"],
  });

  let exported = 0;
  let qrChecked = false;
  const report = [];

  try {
    for (const job of jobs) {
      const s = SIZES[job.size];
      const pageW = s.trimW + BLEED_MM * 2;
      const pageH = s.trimH + BLEED_MM * 2;
      const cssW = Math.ceil((pageW / 25.4) * 96) + 2;
      const cssH = Math.ceil((pageH / 25.4) * 96) + 2;
      const baseName = `termly-${job.poster}-${job.size}-${job.lang}`;
      const url = `${BASE_URL}/posters?poster=${job.poster}&size=${job.size}&lang=${job.lang}`;

      const page = await browser.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") pageErrors.push(message.text());
      });

      try {
        await page.setViewport({ width: cssW, height: cssH, deviceScaleFactor: DPR });
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
        await page.waitForSelector(`[data-poster="${job.poster}"]`, { timeout: 20_000 });
        await page.emulateMediaType("print");
        await page.evaluate(async () => {
          if (document.fonts?.ready) await document.fonts.ready;
          await Promise.all(
            Array.from(document.images).map((img) =>
              img.complete
                ? Promise.resolve()
                : new Promise((resolve) => {
                    img.onload = resolve;
                    img.onerror = resolve;
                  }),
            ),
          );
        });
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (pageErrors.length) {
          throw new Error(`Page errors: ${pageErrors.join(" | ")}`);
        }

        if (!qrChecked) {
          const qr = await page.$('img[alt="QR code for termly.co.ke"]');
          if (!qr) throw new Error("QR image not found on the poster.");
          if (decoders) {
            const qrBuffer = await qr.screenshot({ type: "png" });
            const payload = decodeQr(qrBuffer, decoders);
            if (payload !== QR_TARGET) {
              throw new Error(`QR decode mismatch: expected ${QR_TARGET}, got ${payload || "no readable QR"}`);
            }
            console.log(`QR check: ${payload}`);
          }
          qrChecked = true;
        }

        const andPdf = FORMAT === "pdf" || FORMAT === "both";
        const andPng = FORMAT === "png" || FORMAT === "both";

        if (andPdf) {
          const pdfPath = path.join(OUT_DIR, `${baseName}.pdf`);
          await page.pdf({
            path: pdfPath,
            printBackground: true,
            preferCSSPageSize: true,
            margin: { top: 0, right: 0, bottom: 0, left: 0 },
          });
          const bytes = fs.statSync(pdfPath).size;
          if (bytes < 20_000) throw new Error(`PDF looks too small (${bytes} bytes): ${pdfPath}`);
          report.push({ file: path.basename(pdfPath), type: "pdf", bytes, pageW, pageH });
        }

        if (andPng) {
          const frame = await page.$(`[data-poster="${job.poster}"]`);
          if (!frame) throw new Error(`Poster frame not found for ${job.poster}.`);
          const pngBuffer = await frame.screenshot({ type: "png" });
          const size = pngSize(pngBuffer);
          const expectedW = Math.round((pageW / 25.4) * 96 * DPR);
          const expectedH = Math.round((pageH / 25.4) * 96 * DPR);
          if (!size) throw new Error("Screenshot did not return a PNG.");
          if (Math.abs(size.width - expectedW) > 2 || Math.abs(size.height - expectedH) > 2) {
            throw new Error(
              `PNG size ${size.width}×${size.height} does not match ${expectedW}×${expectedH} for ${job.size}.`,
            );
          }
          const pngPath = path.join(OUT_DIR, `${baseName}.png`);
          fs.writeFileSync(pngPath, pngBuffer);
          const dpi = Math.round((size.width / (pageW / 25.4)));
          report.push({ file: path.basename(pngPath), type: "png", bytes: pngBuffer.length, width: size.width, height: size.height, dpi });
        }

        exported += 1;
        console.log(`✓ ${baseName}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  if (report.length) {
    console.log("\nExported files:");
    for (const item of report) {
      if (item.type === "png") {
        console.log(`  ${item.file}  ${item.width}×${item.height} px  ~${item.dpi} dpi`);
      } else {
        console.log(`  ${item.file}  ${item.pageW}×${item.pageH} mm  (trim to ${item.pageW - BLEED_MM * 2}×${item.pageH - BLEED_MM * 2} mm)`);
      }
    }
  }
  console.log(`\nDone: ${exported} poster job(s). Files are in ${OUT_DIR}`);
}

main().catch((error) => {
  console.error(`\nPoster export failed: ${error.message}`);
  process.exit(1);
});
