/**
 * One-off: apply COMMUNI (Grand Central Community Loaf) weight fills to the
 * three November 2026 rows that are currently null.
 *
 * Deliberately scoped to date range to avoid touching the 3.14 lb/ea vs 1.5
 * lb/ea slips that are still flagged for Karey confirmation.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/backfill-nov-gc-communi.ts [--apply]
 */
import { google, sheets_v4 } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import { readDeliveryRows, SHEET_HEADERS, recomputeSummaryForSlip } from "../src/sheets.js";

const COMMUNI_LB_PER_EA = 1.5;
const FROM = "2026-11-01";
const TO = "2026-11-30";

const auth: GoogleAuth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets: sheets_v4.Sheets = google.sheets({ version: "v4", auth });

function indexToA1(col0: number): string {
  let n = col0;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  console.log(`# backfill-nov-gc-communi · mode=${apply ? "APPLY" : "DRY-RUN"} · window=${FROM}→${TO}`);

  const rows = await readDeliveryRows({ limit: 20000 });
  const target = rows.filter(r =>
    r.supplier === "grand_central" &&
    (r.item_code_raw ?? "").toUpperCase() === "COMMUNI" &&
    r.delivery_date && r.delivery_date >= FROM && r.delivery_date <= TO
  );
  console.log(`November COMMUNI rows: ${target.length}`);

  interface Edit {
    rowNumber: number; qty: number; prev: number | null; next: number;
    invoice: string; prevNotes: string; newNotes: string;
  }
  const edits: Edit[] = [];
  for (const r of target) {
    const qty = parseFloat(r.quantity ?? "0");
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const next = Number((qty * COMMUNI_LB_PER_EA).toFixed(2));
    const prevRaw = r.approx_weight;
    const prev = prevRaw == null || prevRaw === "" ? null : parseFloat(prevRaw);
    const prevPresent = prev != null && Number.isFinite(prev);
    // Only fill nulls. Skip any row that already has a weight (even a wrong one)
    // — those are the Karey-flagged 3.14 vs 1.5 cases.
    if (prevPresent) continue;
    const fragment = `[grand_central nov-backfill: weight ∅→${next} lb (${COMMUNI_LB_PER_EA}×${qty}); COMMUNI = Community Loaf, 24 oz standard]`;
    const prevNotes = r.notes ?? "";
    edits.push({
      rowNumber: r.rowIndex, qty, prev: null, next,
      invoice: r.invoice_or_order_number ?? "",
      prevNotes, newNotes: prevNotes ? `${prevNotes} ${fragment}` : fragment
    });
  }

  console.log(`Planned edits: ${edits.length}`);
  for (const e of edits) {
    console.log(`  row ${e.rowNumber}  inv=${e.invoice}  qty=${e.qty}  ∅ → ${e.next}`);
  }
  if (edits.length === 0) { console.log("Nothing to do."); return; }
  if (!apply) { console.log("(dry-run — no writes. Re-run with --apply.)"); return; }

  const wIdx = SHEET_HEADERS.indexOf("approx_weight");
  const nIdx = SHEET_HEADERS.indexOf("notes");
  if (wIdx < 0 || nIdx < 0) throw new Error("approx_weight/notes missing from SHEET_HEADERS");
  const wCol = indexToA1(wIdx);
  const nCol = indexToA1(nIdx);
  const updates: sheets_v4.Schema$ValueRange[] = [];
  for (const e of edits) {
    updates.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${wCol}${e.rowNumber}`, values: [[e.next]] });
    updates.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${nCol}${e.rowNumber}`, values: [[e.newNotes]] });
  }
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: { valueInputOption: "RAW", data: updates }
  });
  console.log(`Wrote ${updates.length} cell(s) across ${edits.length} rows.`);

  const uniqueInvoices = Array.from(new Set(edits.map(e => e.invoice).filter(Boolean)));
  console.log(`\nRecomputing Inventory Summary for ${uniqueInvoices.length} slip(s)…`);
  const freshRows = await readDeliveryRows({ limit: 20000 });
  for (const inv of uniqueInvoices) {
    const slipRows = freshRows.filter(r => r.supplier === "grand_central" && (r.invoice_or_order_number ?? "") === inv);
    try {
      await recomputeSummaryForSlip(slipRows);
      console.log(`  ${inv} — ${slipRows.length} rows · recomputed`);
    } catch (err) {
      console.warn(`  recompute failed for ${inv}: ${(err as Error).message}`);
    }
  }
}

main().catch(e => { console.error("backfill failed:", (e as Error).message); process.exit(1); });
