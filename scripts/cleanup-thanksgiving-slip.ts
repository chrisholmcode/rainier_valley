/**
 * One-off: consolidate the 11/16/26 Thanksgiving pantry delivery from three
 * duplicate ingests down to the single Weigelt-invoice copy (066247), and fill
 * the missing case-weights.
 *
 * What exists today:
 *   • rows 7406-7412  supplier=unknown   inv=746059A  (6 unweighed, Corn Meal weighed)
 *   • rows 7442-7448  supplier=weigelt   inv=746059A  (6 unweighed, Corn Meal weighed)
 *   • rows 7463-7469  supplier=weigelt   inv=066247   (6 unweighed, Corn Meal weighed)
 *   • Summary row 780 — orphan 746059A entry
 *   • Summary row 788 — 066247 entry (weight=1600 reflects only Corn Meal)
 *
 * What we want:
 *   • Keep 066247 (rows 7463-7469), fill case-weights to total 4,214 lb
 *   • Delete 7406-7412 and 7442-7448 (14 delivery rows)
 *   • Delete Summary row 780
 *   • Recompute Summary for 066247
 *
 * Case-weight math uses 24 units/case convention for canned/boxed pantry.
 * Corn Meal pack is "8/5lb" (8 × 5 lb bags) from the loading sheet.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/cleanup-thanksgiving-slip.ts [--apply]
 */
import { google, sheets_v4 } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import { readDeliveryRows, SHEET_HEADERS, SUMMARY_SHEET_HEADERS, recomputeSummaryForSlip } from "../src/sheets.js";

const auth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets = google.sheets({ version: "v4", auth });

// 24 units per case for canned/boxed; Corn Meal is 8 × 5 lb bags per case.
const SKU_WEIGHT_LB_PER_CASE: Record<string, number> = {
  "17010060": 40,     // Corn Meal Yellow 5 lb — 8 × 5 lb = 40 lb/case
  "25010028": 15.75,  // Mushroom Soup 10.5 oz — 24 × 10.5 oz
  "12050197": 22.5,   // Pumpkin 15 oz — 24 × 15 oz
  "13300054": 12.75,  // Jiffy 8.5 oz — 24 × 8.5 oz
  "21200043": 9,      // Fried Onions 6 oz — 24 × 6 oz
  "26350013": 9,      // Stuffing 6 oz — 24 × 6 oz
  "22500043": 21      // Cranberry 14 oz — 24 × 14 oz
};

const WEIGHT_NOTE_FRAGMENT = "[thanksgiving-slip backfill: 24 units/case convention for pantry case packs]";
const KEEP_INVOICE = "066247";
const DEAD_INVOICE = "746059A";

function indexToA1(col0: number): string {
  let n = col0;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

async function getSheetIds(): Promise<{ inbound: number; summary: number }> {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID });
  const map = new Map<string, number>();
  for (const s of meta.data.sheets ?? []) {
    const p = s.properties;
    if (p?.title && p.sheetId != null) map.set(p.title, p.sheetId);
  }
  const inbound = map.get(env.GOOGLE_WORKSHEET_NAME);
  const summary = map.get(env.SUMMARY_WORKSHEET_NAME);
  if (inbound == null || summary == null) throw new Error(`sheet id lookup failed (inbound=${inbound}, summary=${summary})`);
  return { inbound, summary };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  console.log(`# cleanup-thanksgiving-slip · mode=${apply ? "APPLY" : "DRY-RUN"}`);

  const rows = await readDeliveryRows({ limit: 20000 });
  const keep = rows.filter(r => r.invoice_or_order_number === KEEP_INVOICE).sort((a, b) => a.rowIndex - b.rowIndex);
  const kill = rows.filter(r => r.invoice_or_order_number === DEAD_INVOICE).sort((a, b) => a.rowIndex - b.rowIndex);
  console.log(`Delivery rows: keep ${keep.length} (${KEEP_INVOICE}), delete ${kill.length} (${DEAD_INVOICE})`);

  if (keep.length !== 7 || kill.length !== 14) {
    console.warn(`Expected keep=7 and delete=14; got keep=${keep.length} delete=${kill.length}. Aborting for safety.`);
    process.exit(1);
  }

  // Dry-run plan: show what we'll do.
  console.log(`\n--- Delete these delivery rows ---`);
  for (const r of kill) console.log(`  row=${r.rowIndex} sup=${r.supplier} sku=${r.item_code_raw} qty=${r.quantity}`);

  console.log(`\n--- Keep these delivery rows (will fill weights) ---`);
  const edits: Array<{ rowIndex: number; sku: string; qty: number; prev: string | null; next: number; prevNotes: string; newNotes: string }> = [];
  for (const r of keep) {
    const sku = (r.item_code_raw ?? "").trim();
    const perCase = SKU_WEIGHT_LB_PER_CASE[sku];
    if (perCase == null) { console.warn(`  row=${r.rowIndex} sku=${sku} — NO WEIGHT MAPPING (skipping)`); continue; }
    const qty = parseFloat(r.quantity ?? "0");
    if (!Number.isFinite(qty) || qty <= 0) { console.warn(`  row=${r.rowIndex} sku=${sku} — invalid qty ${r.quantity} (skipping)`); continue; }
    const next = Number((qty * perCase).toFixed(2));
    const prev = r.approx_weight ?? "";
    const prevN = prev === "" ? null : parseFloat(prev);
    const prevPresent = prevN != null && Number.isFinite(prevN);
    const alreadyCorrect = prevPresent && Math.abs((prevN as number) - next) < 0.01;
    const marker = prevPresent ? (alreadyCorrect ? "KEEP" : "OVERWRITE") : "FILL";
    console.log(`  row=${r.rowIndex} sku=${sku} qty=${qty} × ${perCase} = ${next} lb  (${marker}; prev=${prev || "∅"})`);
    if (alreadyCorrect) continue;
    const fragment = `${WEIGHT_NOTE_FRAGMENT} ${qty}×${perCase}=${next} lb`;
    edits.push({
      rowIndex: r.rowIndex, sku, qty, prev: prevPresent ? String(prev) : null, next,
      prevNotes: r.notes ?? "",
      newNotes: r.notes ? `${r.notes} ${fragment}` : fragment
    });
  }

  // Summary rows to delete (orphan 746059A entries)
  const lastSumCol = indexToA1(SUMMARY_SHEET_HEADERS.length - 1);
  const sumRes = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastSumCol}`
  });
  const sumRows = sumRes.data.values ?? [];
  const sInv = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const orphanSumRows: number[] = [];
  for (let i = 1; i < sumRows.length; i++) {
    const inv = sumRows[i][sInv] ?? "";
    if (inv === DEAD_INVOICE) orphanSumRows.push(i + 1); // 1-based sheet row
  }
  console.log(`\n--- Delete these Summary rows (orphan ${DEAD_INVOICE}) ---`);
  for (const sr of orphanSumRows) console.log(`  sumrow=${sr}`);

  console.log(`\n--- Plan ---`);
  console.log(`  Delete ${kill.length} delivery rows + ${orphanSumRows.length} summary rows`);
  console.log(`  Fill approx_weight on ${edits.length} delivery rows`);
  console.log(`  Recompute Inventory Summary for ${KEEP_INVOICE}`);

  if (!apply) { console.log(`\n(dry-run — no writes. Re-run with --apply.)`); return; }

  const { inbound, summary } = await getSheetIds();

  // Phase 1: Delete delivery rows + orphan summary rows in a single batchUpdate.
  // Sort deleteDimension requests by startIndex DESCENDING so earlier deletes
  // don't shift later indices within the same batch.
  const deleteRequests: sheets_v4.Schema$Request[] = [];
  const killIndices = kill.map(r => r.rowIndex).sort((a, b) => b - a); // desc
  for (const rn of killIndices) {
    deleteRequests.push({
      deleteDimension: {
        range: { sheetId: inbound, dimension: "ROWS", startIndex: rn - 1, endIndex: rn }
      }
    });
  }
  for (const sr of orphanSumRows.slice().sort((a, b) => b - a)) {
    deleteRequests.push({
      deleteDimension: {
        range: { sheetId: summary, dimension: "ROWS", startIndex: sr - 1, endIndex: sr }
      }
    });
  }
  console.log(`\nPhase 1: deleting ${killIndices.length} delivery + ${orphanSumRows.length} summary rows…`);
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: { requests: deleteRequests }
  });
  console.log(`  deleted.`);

  // Phase 2: Re-read delivery rows to get new row indices for 066247, then fill weights.
  console.log(`\nPhase 2: re-reading sheet + filling case weights…`);
  const rows2 = await readDeliveryRows({ limit: 20000 });
  const keep2 = rows2.filter(r => r.invoice_or_order_number === KEEP_INVOICE).sort((a, b) => a.rowIndex - b.rowIndex);
  if (keep2.length !== 7) throw new Error(`unexpected keep2.length=${keep2.length} after delete`);
  const wIdx = SHEET_HEADERS.indexOf("approx_weight");
  const nIdx = SHEET_HEADERS.indexOf("notes");
  const wCol = indexToA1(wIdx);
  const nCol = indexToA1(nIdx);

  const updates: sheets_v4.Schema$ValueRange[] = [];
  for (const r of keep2) {
    const sku = (r.item_code_raw ?? "").trim();
    const perCase = SKU_WEIGHT_LB_PER_CASE[sku];
    if (perCase == null) continue;
    const qty = parseFloat(r.quantity ?? "0");
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const next = Number((qty * perCase).toFixed(2));
    const prev = r.approx_weight ?? "";
    const prevN = prev === "" ? null : parseFloat(prev);
    const prevPresent = prevN != null && Number.isFinite(prevN);
    if (prevPresent && Math.abs((prevN as number) - next) < 0.01) continue;
    const fragment = `${WEIGHT_NOTE_FRAGMENT} ${qty}×${perCase}=${next} lb`;
    const newNotes = r.notes ? `${r.notes} ${fragment}` : fragment;
    updates.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${wCol}${r.rowIndex}`, values: [[next]] });
    updates.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${nCol}${r.rowIndex}`, values: [[newNotes]] });
  }
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: { valueInputOption: "RAW", data: updates }
  });
  console.log(`  wrote ${updates.length} cells across ${updates.length / 2} rows.`);

  // Phase 3: recompute Inventory Summary for 066247.
  console.log(`\nPhase 3: recomputing Summary for ${KEEP_INVOICE}…`);
  const rows3 = await readDeliveryRows({ limit: 20000 });
  const slipRows = rows3.filter(r => r.invoice_or_order_number === KEEP_INVOICE);
  await recomputeSummaryForSlip(slipRows);
  const totalLb = slipRows.reduce((s, r) => s + (parseFloat(r.approx_weight ?? "0") || 0), 0);
  console.log(`  recomputed. Total weight for ${KEEP_INVOICE}: ${totalLb.toFixed(2)} lb across ${slipRows.length} rows.`);
}

main().catch(e => { console.error("cleanup failed:", (e as Error).message); process.exit(1); });
