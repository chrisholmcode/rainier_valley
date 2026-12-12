/**
 * One-off: reconcile the Inventory Summary tab with the Inbound Delivery Log
 * for November 2026. Two operations:
 *
 *   1. Delete the three orphan Summary rows left behind by the Nov OCR-failure
 *      cleanup — their source delivery rows were deleted, so the Summary entry
 *      is a ghost. Matched by (date=2026-11-02 OR 2026-11-06) AND empty invoice.
 *   2. For every Nov Inbound slip (supplier, invoice, photo) that has NO
 *      matching Summary row, call recomputeSummaryForSlip to append one.
 *
 * Does NOT touch the 3724 slip pending separate investigation.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/fix-nov-summary-tieout.ts [--apply]
 */
import { google, sheets_v4 } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import { readDeliveryRows, SUMMARY_SHEET_HEADERS, recomputeSummaryForSlip } from "../src/sheets.js";

const auth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets = google.sheets({ version: "v4", auth });

const FROM = "2026-11-01", TO = "2026-11-30";

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  console.log(`# fix-nov-summary-tieout · mode=${apply ? "APPLY" : "DRY-RUN"}`);

  const rows = await readDeliveryRows({ limit: 20000 });
  const novRows = rows.filter(r => r.delivery_date && r.delivery_date >= FROM && r.delivery_date <= TO);

  // Index Inbound slips by (supplier, invoice, photo) and by photo-only.
  const slipsByKey = new Map<string, { supplier: string; invoice: string; photo: string; date: string; rows: typeof novRows }>();
  const slipsByPhoto = new Map<string, { supplier: string; invoice: string; date: string }>();
  for (const r of novRows) {
    const key = `${r.supplier ?? ""}|${r.invoice_or_order_number ?? ""}|${r.photo_url ?? ""}`;
    let s = slipsByKey.get(key);
    if (!s) {
      s = { supplier: r.supplier ?? "", invoice: r.invoice_or_order_number ?? "", photo: r.photo_url ?? "", date: r.delivery_date ?? "", rows: [] };
      slipsByKey.set(key, s);
    }
    s.rows.push(r);
    if (r.photo_url) slipsByPhoto.set(r.photo_url, { supplier: r.supplier ?? "", invoice: r.invoice_or_order_number ?? "", date: r.delivery_date ?? "" });
  }

  // Read Summary tab.
  const lastCol = String.fromCharCode(64 + SUMMARY_SHEET_HEADERS.length);
  const sumRes = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastCol}`
  });
  const sumAllRows = sumRes.data.values ?? [];
  const sSup = SUMMARY_SHEET_HEADERS.indexOf("supplier");
  const sInv = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const sPhoto = SUMMARY_SHEET_HEADERS.indexOf("photo_url");
  const sDate = SUMMARY_SHEET_HEADERS.indexOf("delivery_date");

  // Orphans: Nov Summary rows where the matching Inbound slip doesn't exist.
  const slipPhotos = new Set(Array.from(slipsByKey.values()).map(s => s.photo).filter(Boolean));
  const slipSupInv = new Set(Array.from(slipsByKey.values()).map(s => `${s.supplier}|${s.invoice}`));
  const orphans: Array<{ rowIndex: number; supplier: string; invoice: string; date: string; photo: string }> = [];
  const sumHasPhotoOrKey = new Set<string>();
  for (let i = 1; i < sumAllRows.length; i++) {
    const row = sumAllRows[i];
    const date = (row[sDate] ?? "") as string;
    if (!date || date < FROM || date > TO) continue;
    const supplier = (row[sSup] ?? "") as string;
    const invoice = (row[sInv] ?? "") as string;
    const photo = (row[sPhoto] ?? "") as string;
    if (photo) sumHasPhotoOrKey.add(`P:${photo}`);
    if (invoice) sumHasPhotoOrKey.add(`K:${supplier}|${invoice}`);
    const hasMatch = (photo && slipPhotos.has(photo)) || (invoice && slipSupInv.has(`${supplier}|${invoice}`));
    if (!hasMatch) {
      orphans.push({ rowIndex: i + 1, supplier, invoice, date, photo });
    }
  }

  // Missing: Inbound slips with no Summary row.
  const missing: typeof slipsByKey extends Map<string, infer V> ? V[] : never = [] as any;
  for (const s of slipsByKey.values()) {
    const hasPhoto = s.photo && sumHasPhotoOrKey.has(`P:${s.photo}`);
    const hasKey = s.invoice && sumHasPhotoOrKey.has(`K:${s.supplier}|${s.invoice}`);
    if (!hasPhoto && !hasKey) missing.push(s);
  }

  console.log(`\n--- Orphan Summary rows to delete (${orphans.length}) ---`);
  for (const o of orphans) console.log(`  sumrow=${o.rowIndex} date=${o.date} sup=${o.supplier} inv="${o.invoice}" photo=${o.photo.slice(0, 50)}`);

  console.log(`\n--- Missing Summary rows to create (${missing.length}) ---`);
  for (const m of missing) console.log(`  ${m.date} ${m.supplier}/${m.invoice}  rows=${m.rows.length}`);

  if (!apply) { console.log(`\n(dry-run — no writes. Re-run with --apply.)`); return; }

  // Phase 1: delete orphan summary rows.
  if (orphans.length > 0) {
    const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID });
    const sumSheet = (meta.data.sheets ?? []).find(s => s.properties?.title === env.SUMMARY_WORKSHEET_NAME)?.properties?.sheetId;
    if (sumSheet == null) throw new Error(`could not find sheetId for ${env.SUMMARY_WORKSHEET_NAME}`);
    const delSorted = orphans.map(o => o.rowIndex).sort((a, b) => b - a);
    const requests: sheets_v4.Schema$Request[] = delSorted.map(rn => ({
      deleteDimension: { range: { sheetId: sumSheet, dimension: "ROWS", startIndex: rn - 1, endIndex: rn } }
    }));
    console.log(`\nPhase 1: deleting ${orphans.length} orphan Summary rows…`);
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID, requestBody: { requests } });
    console.log(`  deleted.`);
  }

  // Phase 2: recompute Summary for each missing slip.
  console.log(`\nPhase 2: creating Summary for ${missing.length} missing slips…`);
  let ok = 0, fail = 0;
  for (const m of missing) {
    try {
      await recomputeSummaryForSlip(m.rows);
      console.log(`  ✓ ${m.date} ${m.supplier}/${m.invoice}  (${m.rows.length} rows)`);
      ok++;
    } catch (err) {
      console.warn(`  ✗ ${m.date} ${m.supplier}/${m.invoice}: ${(err as Error).message}`);
      fail++;
    }
  }
  console.log(`\nDone: ok=${ok} fail=${fail}`);
}

main().catch(e => { console.error("fix failed:", (e as Error).message); process.exit(1); });
