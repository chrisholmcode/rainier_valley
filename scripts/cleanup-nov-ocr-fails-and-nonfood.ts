/**
 * One-off: remove November OCR-failure placeholder rows (no item, no sku, no
 * quantity — the extractor returned nothing but the ingest path still appended
 * a stub) and flip is_food=false on legit non-food Costco rows so they stop
 * showing in weight coverage.
 *
 * Looks up targets by photo_url + sku rather than rowIndex so earlier
 * deletions in the same session don't desync the identifiers.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/cleanup-nov-ocr-fails-and-nonfood.ts [--apply]
 */
import { google, sheets_v4 } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import { readDeliveryRows, SHEET_HEADERS } from "../src/sheets.js";

const auth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets = google.sheets({ version: "v4", auth });

// Target OCR-failure photos: each one is an ingest that produced a row with no
// item/sku/quantity. Verified at the time of audit on 2026-12-12.
const OCR_FAIL_PHOTO_HASHES = [
  "e0c55169c08c4f2c9d92fccd949ea352402f4a2b4e798377a1e31db089c2b878",  // unknown 2026-11-02
  "1897c8131793cb7b401b0e8a58b724f18e38b274d891bd86b953ab0fc58211a6",  // unknown 2026-11-02
  "aa5ec5a7f047e7c90d0c154c1a048518693f8e71d780a1d4a57e5ff07995099e",  // carusos 2026-11-06
  "66ea4f7fb48da6f6f9ba8e446ccb61485ed4b8ac3510f3de622adc0def49aee8"   // carusos 2026-11-20
];

// Target non-food Costco rows: identify by (invoice, sku) pair which is
// stable across row-index shifts.
const NONFOOD_TARGETS: Array<{ invoice: string; sku: string; expectName: string }> = [
  { invoice: "1327972695", sku: "650972",  expectName: "Mustard" },     // row 7347
  { invoice: "1327972695", sku: "1040649", expectName: "Mayonnaise" },  // row 7348
  { invoice: "1327972695", sku: "208733",  expectName: "Plastic" },     // row 7354 (already FALSE, idempotent)
  { invoice: "1332340674", sku: "650972",  expectName: "Mustard" }      // originally row 7673
];

function indexToA1(col0: number): string {
  let n = col0, s = "";
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  console.log(`# cleanup-nov-ocr-fails-and-nonfood · mode=${apply ? "APPLY" : "DRY-RUN"}`);

  const rows = await readDeliveryRows({ limit: 20000 });

  // Find OCR-failure rows by photo hash. Safety: skip any that have item/qty.
  const ocrDeletes: Array<{ rowIndex: number; hash: string; supplier: string }> = [];
  for (const hash of OCR_FAIL_PHOTO_HASHES) {
    const matches = rows.filter(r => (r.photo_url ?? "").includes(hash));
    if (matches.length === 0) { console.warn(`  hash ${hash.slice(0, 12)}… not found — skip`); continue; }
    for (const r of matches) {
      const hasItem = (r.item_name_normalized || r.item_name_raw || "").trim();
      const hasQty = r.quantity && r.quantity !== "0" && r.quantity !== "";
      if (hasItem || hasQty) {
        console.warn(`  row ${r.rowIndex} (hash ${hash.slice(0, 12)}…) has data — SKIPPING for safety: item="${hasItem}" qty=${r.quantity}`);
        continue;
      }
      ocrDeletes.push({ rowIndex: r.rowIndex, hash: hash.slice(0, 12), supplier: r.supplier ?? "" });
    }
  }
  console.log(`\n--- OCR-failure rows to delete (${ocrDeletes.length}) ---`);
  for (const d of ocrDeletes) console.log(`  row=${d.rowIndex} sup=${d.supplier} hash=${d.hash}…`);

  // Find non-food Costco rows by (invoice, sku). Safety: name check.
  const nonFoodEdits: Array<{ rowIndex: number; name: string; prevIsFood: string }> = [];
  for (const t of NONFOOD_TARGETS) {
    const match = rows.find(r =>
      r.supplier === "costco" &&
      (r.invoice_or_order_number ?? "") === t.invoice &&
      (r.item_code_raw ?? "") === t.sku
    );
    if (!match) { console.warn(`  non-food target not found: inv=${t.invoice} sku=${t.sku}`); continue; }
    const name = (match.item_name_normalized || match.item_name_raw || "").trim();
    if (!name.toLowerCase().includes(t.expectName.toLowerCase())) {
      console.warn(`  row ${match.rowIndex} name="${name}" does NOT contain "${t.expectName}" — SKIPPING for safety`);
      continue;
    }
    nonFoodEdits.push({ rowIndex: match.rowIndex, name, prevIsFood: (match.is_food ?? "").toString() });
  }
  console.log(`\n--- Non-food rows to flip is_food=FALSE (${nonFoodEdits.length}) ---`);
  for (const e of nonFoodEdits) console.log(`  row=${e.rowIndex} name="${e.name}" is_food=${e.prevIsFood} → FALSE`);

  if (!apply) { console.log(`\n(dry-run — no writes. Re-run with --apply.)`); return; }

  // Phase 1: flip is_food BEFORE deleting, so row numbers stay valid.
  console.log(`\nPhase 1: flipping is_food on ${nonFoodEdits.length} rows…`);
  const fIdx = SHEET_HEADERS.indexOf("is_food");
  const nIdx = SHEET_HEADERS.indexOf("notes");
  const fCol = indexToA1(fIdx);
  const nCol = indexToA1(nIdx);
  const foodUpdates: sheets_v4.Schema$ValueRange[] = [];
  const byRow = new Map(rows.map(r => [r.rowIndex, r]));
  for (const e of nonFoodEdits) {
    const r = byRow.get(e.rowIndex)!;
    const note = `[nov-cleanup: is_food→false (non-food: ${e.name})]`;
    const newNotes = r.notes ? `${r.notes} ${note}` : note;
    foodUpdates.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${fCol}${e.rowIndex}`, values: [["FALSE"]] });
    foodUpdates.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${nCol}${e.rowIndex}`, values: [[newNotes]] });
  }
  if (foodUpdates.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
      requestBody: { valueInputOption: "RAW", data: foodUpdates }
    });
  }
  console.log(`  wrote ${foodUpdates.length} cells.`);

  // Phase 2: delete OCR-failure rows (descending to preserve indices).
  console.log(`\nPhase 2: deleting ${ocrDeletes.length} OCR-failure rows…`);
  const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID });
  const inboundSheet = (meta.data.sheets ?? []).find(s => s.properties?.title === env.GOOGLE_WORKSHEET_NAME)?.properties?.sheetId;
  if (inboundSheet == null) throw new Error(`could not find sheetId for ${env.GOOGLE_WORKSHEET_NAME}`);
  const delSorted = ocrDeletes.map(d => d.rowIndex).sort((a, b) => b - a);
  const requests: sheets_v4.Schema$Request[] = delSorted.map(rn => ({
    deleteDimension: { range: { sheetId: inboundSheet, dimension: "ROWS", startIndex: rn - 1, endIndex: rn } }
  }));
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: { requests }
  });
  console.log(`  deleted ${delSorted.length} rows.`);
}

main().catch(e => { console.error("cleanup failed:", (e as Error).message); process.exit(1); });
