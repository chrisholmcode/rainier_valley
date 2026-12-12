/**
 * One-off: the 11/04 Kirsop Farm slip (invoice 3724) was ingested twice —
 * once as supplier=unknown via web upload and once as supplier=kirsop_farm
 * via Slack. The Slack copy is correct; drop the unknown copy and its
 * orphan Summary row (which carries a stale weight of 884 = 2 × 442 lb).
 *
 * Match by (supplier=unknown, invoice=3724) on the delivery log and by
 * the loadslip.upload photo URL on the Summary tab.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/cleanup-kirsop-3724-dup.ts [--apply]
 */
import { google, sheets_v4 } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import { readDeliveryRows, SUMMARY_SHEET_HEADERS } from "../src/sheets.js";

const auth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets = google.sheets({ version: "v4", auth });

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  console.log(`# cleanup-kirsop-3724-dup · mode=${apply ? "APPLY" : "DRY-RUN"}`);

  const rows = await readDeliveryRows({ limit: 20000 });
  const killInbound = rows.filter(r =>
    r.supplier === "unknown" &&
    r.invoice_or_order_number === "3724" &&
    r.delivery_date === "2026-11-04"
  ).sort((a, b) => a.rowIndex - b.rowIndex);
  console.log(`\n--- Inbound rows to delete (${killInbound.length}) ---`);
  for (const r of killInbound) {
    console.log(`  row=${r.rowIndex} item="${(r.item_name_normalized || r.item_name_raw || "").slice(0, 40)}" qty=${r.quantity} aw=${r.approx_weight}`);
  }
  if (killInbound.length !== 12) {
    console.warn(`expected 12 inbound rows to delete; got ${killInbound.length}. Aborting for safety.`);
    process.exit(1);
  }

  // Find orphan Summary row for the unknown/3724 slip.
  const lastCol = String.fromCharCode(64 + SUMMARY_SHEET_HEADERS.length);
  const sumRes = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastCol}`
  });
  const sumAll = sumRes.data.values ?? [];
  const sSup = SUMMARY_SHEET_HEADERS.indexOf("supplier");
  const sInv = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const sDate = SUMMARY_SHEET_HEADERS.indexOf("delivery_date");
  const killSummary: number[] = [];
  for (let i = 1; i < sumAll.length; i++) {
    const row = sumAll[i];
    if ((row[sSup] ?? "") === "unknown" && (row[sInv] ?? "") === "3724" && (row[sDate] ?? "") === "2026-11-04") {
      killSummary.push(i + 1);
    }
  }
  console.log(`\n--- Summary rows to delete (${killSummary.length}) ---`);
  for (const rn of killSummary) console.log(`  sumrow=${rn}`);

  if (!apply) { console.log(`\n(dry-run — no writes. Re-run with --apply.)`); return; }

  const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID });
  const inboundSheet = (meta.data.sheets ?? []).find(s => s.properties?.title === env.GOOGLE_WORKSHEET_NAME)?.properties?.sheetId;
  const summarySheet = (meta.data.sheets ?? []).find(s => s.properties?.title === env.SUMMARY_WORKSHEET_NAME)?.properties?.sheetId;
  if (inboundSheet == null || summarySheet == null) throw new Error(`sheetId lookup failed`);

  const requests: sheets_v4.Schema$Request[] = [];
  for (const rn of killInbound.map(r => r.rowIndex).sort((a, b) => b - a)) {
    requests.push({ deleteDimension: { range: { sheetId: inboundSheet, dimension: "ROWS", startIndex: rn - 1, endIndex: rn } } });
  }
  for (const rn of killSummary.slice().sort((a, b) => b - a)) {
    requests.push({ deleteDimension: { range: { sheetId: summarySheet, dimension: "ROWS", startIndex: rn - 1, endIndex: rn } } });
  }
  console.log(`\nDeleting ${killInbound.length} inbound + ${killSummary.length} summary rows…`);
  await sheets.spreadsheets.batchUpdate({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID, requestBody: { requests } });
  console.log(`  done.`);
}

main().catch(e => { console.error("cleanup failed:", (e as Error).message); process.exit(1); });
