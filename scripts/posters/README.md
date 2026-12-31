# Print posters

The unlisted `/posters` page renders Termly marketing posters for print. It is
not linked from the public cover and is blocked on school hosts. The page sets
`noindex, nofollow`.

## Sheets

| Poster | Persona | Main promise |
| --- | --- | --- |
| `platform` | Head teacher / owner | The whole school on one calm platform |
| `fees` | Bursar / owner | Stop chasing fee balances on paper |
| `cbc` | Teachers / head teacher | CBC reports and term work without late nights |
| `parents` | Parents / guardians | See your child's term from your phone |

Each poster has English and Kiswahili copy, a real QR code to
`https://termly.co.ke`, and the contact line `+254 704 416 897` /
`info@termly.co.ke`. Learner rows use illustrated avatars, not stock or
AI-generated faces.

## Page options

Open `http://localhost:5173/posters` (or `/posters` on the live site).

| Query | Values | Default |
| --- | --- | --- |
| `poster` | `platform`, `fees`, `cbc`, `parents` | all |
| `size` | `a4`, `a3`, `a2` | `a3` |
| `lang` | `en`, `sw` | stored language, then `en` |

The toolbar also switches language, paper size, poster and print. The poster
page is print-ready: navy/emerald artwork, 3 mm bleed on every side, and text
kept inside a 15 mm safe margin.

## Export with the script

1. Start the frontend dev server or preview build on port 5173/4173.
2. Install `puppeteer-core` where the script can see it:

   ```bash
   npm install --prefix /tmp/kilo/shots puppeteer-core@24 --no-audit --no-fund
   ```

3. Check the plan, then export:

   ```bash
   node scripts/posters/capture.mjs --dry-run
   node scripts/posters/capture.mjs --base-url http://localhost:5173
   ```

Files go to `posters-out/` (git-ignored). The default run exports all four
posters in English and Kiswahili at A3, as both PDF and 300 dpi PNG.

Useful flags:

```bash
# One poster, A2, English only, PDF for the print shop
node scripts/posters/capture.mjs --poster platform --size a2 --lang en --format pdf

# All sizes, PNG only, against the live site
node scripts/posters/capture.mjs --base-url https://termly.co.ke --size all --format png
```

`--chrome` sets the browser path if it is not `/usr/bin/google-chrome`.

### QR verification

The script decodes the rendered QR and fails if it is not
`https://termly.co.ke`. To turn this check on, install `jsqr` and `pngjs` in
the repo or point `--verify-root` at a directory that has them:

```bash
npm install --prefix /tmp/qr-verify jsqr pngjs --no-audit --no-fund
node scripts/posters/capture.mjs --verify-root /tmp/qr-verify
```

If the modules are missing, the export still runs and prints a warning.

## Manual export

Open `/posters`, choose the poster and size, click **Print / Save PDF**, select
**Save as PDF**, set margins to none, and turn on background graphics. The PDF
page includes the bleed, so trim to the chosen size.

## Print notes

- Default file is A3 portrait with 3 mm bleed: PDF page is 303 × 426 mm; trim
  to 297 × 420 mm. A2 is 426 × 600 mm; trim to 420 × 594 mm. A4 is 216 × 303
  mm; trim to 210 × 297 mm.
- Use the PDF for glossy print. Text and the QR stay vector-sharp.
- Use the PNG for WhatsApp, previews and approval. The default scale gives
  about 300 dpi.
- Print one A4 draft first to check colour and QR scanning.
- The page uses system fonts so exports do not depend on a network request.
