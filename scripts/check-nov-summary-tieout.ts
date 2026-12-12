import { google } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import { readDeliveryRows, SUMMARY_SHEET_HEADERS } from "../src/sheets.js";

const auth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets = google.sheets({ version: "v4", auth });

const FROM = "2026-11-01", TO = "2026-11-30";
const toN = (v: string | number | null | undefined) => {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const isFee = (v: string | null | undefined) => {
  const s = (v ?? "").toString().toLowerCase().trim();
  return s === "true" || s === "1" || s === "yes";
};
const inboundPounds = (r: { approx_weight: string | null; unit: string | null; quantity: string | null }) => {
  const aw = toN(r.approx_weight);
  if (aw > 0) return aw;
  const u = (r.unit ?? "").toLowerCase().trim();
  if (["lb","lbs","pound","pounds"].includes(u) && toN(r.quantity) > 0) return toN(r.quantity);
  return 0;
};

async function main() {
  const rows = await readDeliveryRows({ limit: 20000 });
  const novRows = rows.filter(r =>
    r.delivery_date && r.delivery_date >= FROM && r.delivery_date <= TO
  );

  // Group delivery rows by (supplier, invoice_or_order_number, photo_url) — these are the slip identity keys used by recomputeSummaryForSlip.
  // Fees are part of slip cost (Summary.cost includes them) but not inventory pounds.
  const slips = new Map<string, {
    supplier: string; invoice: string; photo: string; date: string;
    rowCount: number; pounds: number; cost: number;
  }>();
  for (const r of novRows) {
    const supplier = r.supplier ?? "";
    const invoice = r.invoice_or_order_number ?? "";
    const photo = r.photo_url ?? "";
    const key = `${supplier}|${invoice}|${photo}`;
    let s = slips.get(key);
    if (!s) {
      s = { supplier, invoice, photo, date: r.delivery_date ?? "", rowCount: 0, pounds: 0, cost: 0 };
      slips.set(key, s);
    }
    s.rowCount += 1;
    if (!isFee(r.is_fee)) s.pounds += inboundPounds(r);
    // Cost: line_total if present, else qty × unit_cost. Fees count toward slip cost.
    const lt = toN(r.line_total);
    if (lt > 0) s.cost += lt;
    else s.cost += toN(r.quantity) * toN(r.unit_cost);
  }

  // Read Summary tab.
  const lastCol = String.fromCharCode(64 + SUMMARY_SHEET_HEADERS.length);
  const sumRes = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastCol}`
  });
  const sumRows = sumRes.data.values ?? [];
  const sSup = SUMMARY_SHEET_HEADERS.indexOf("supplier");
  const sInv = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const sPhoto = SUMMARY_SHEET_HEADERS.indexOf("photo_url");
  const sDate = SUMMARY_SHEET_HEADERS.indexOf("delivery_date");
  const sWeight = SUMMARY_SHEET_HEADERS.indexOf("weight_lb");
  const sCost = SUMMARY_SHEET_HEADERS.indexOf("cost");

  const summaryByPhoto = new Map<string, { rowIndex: number; supplier: string; invoice: string; date: string; weight: number; cost: number }>();
  const summaryByKey = new Map<string, { rowIndex: number; supplier: string; invoice: string; date: string; weight: number; cost: number }>();
  for (let i = 1; i < sumRows.length; i++) {
    const row = sumRows[i];
    const date = (row[sDate] ?? "") as string;
    if (!date || date < FROM || date > TO) continue;
    const entry = {
      rowIndex: i + 1,
      supplier: (row[sSup] ?? "") as string,
      invoice: (row[sInv] ?? "") as string,
      date,
      weight: toN(row[sWeight]),
      cost: toN(row[sCost])
    };
    const photo = (row[sPhoto] ?? "") as string;
    if (photo) summaryByPhoto.set(photo, entry);
    summaryByKey.set(`${entry.supplier}|${entry.invoice}`, entry);
  }

  console.log(`November window: ${slips.size} distinct slips in Inbound (${novRows.length} rows), ${summaryByPhoto.size + Array.from(summaryByKey.values()).filter(e => !Array.from(summaryByPhoto.values()).some(p => p.rowIndex === e.rowIndex)).length} Summary rows (unique).\n`);

  const issues: string[] = [];
  const perSlipLines: string[] = [];

  // Check each Inbound slip has a Summary row and that they tie out.
  for (const [key, s] of slips) {
    const slipLabel = `${s.date} ${s.supplier}/${s.invoice || "(no-invoice)"}`;
    // Match by photo first (recompute's preferred key), then by supplier+invoice.
    let sum = s.photo ? summaryByPhoto.get(s.photo) : undefined;
    if (!sum && s.invoice) sum = summaryByKey.get(`${s.supplier}|${s.invoice}`);
    if (!sum) {
      issues.push(`❌ NO SUMMARY  ${slipLabel}  (${s.rowCount} rows, ${s.pounds.toFixed(1)} lb)`);
      continue;
    }
    const wDiff = Math.abs(sum.weight - s.pounds);
    const cDiff = Math.abs(sum.cost - s.cost);
    const wOk = wDiff < 0.5;
    const cOk = cDiff < 0.5;
    const marker = wOk && cOk ? "✓" : (wOk ? "⚠️ cost" : "⚠️ weight");
    perSlipLines.push(`${marker} ${slipLabel.padEnd(50)} rows=${s.rowCount} inb_lb=${s.pounds.toFixed(1)} sum_lb=${sum.weight.toFixed(1)} inb_$=${s.cost.toFixed(2)} sum_$=${sum.cost.toFixed(2)}`);
    if (!wOk) issues.push(`⚠️ WEIGHT MISMATCH  ${slipLabel}  inbound=${s.pounds.toFixed(1)} summary=${sum.weight.toFixed(1)} diff=${wDiff.toFixed(1)}`);
    if (!cOk) issues.push(`⚠️ COST MISMATCH    ${slipLabel}  inbound=${s.cost.toFixed(2)} summary=${sum.cost.toFixed(2)} diff=${cDiff.toFixed(2)}`);
  }

  // Check for orphan Summary rows (summary entry with no Inbound slip).
  const slipKeysByPhoto = new Set(Array.from(slips.values()).map(s => s.photo).filter(Boolean));
  const slipKeysBySupInv = new Set(Array.from(slips.values()).map(s => `${s.supplier}|${s.invoice}`));
  for (const [photo, sum] of summaryByPhoto) {
    if (!slipKeysByPhoto.has(photo) && !slipKeysBySupInv.has(`${sum.supplier}|${sum.invoice}`)) {
      issues.push(`❌ ORPHAN SUMMARY  sumrow=${sum.rowIndex} ${sum.date} ${sum.supplier}/${sum.invoice}  weight=${sum.weight.toFixed(1)}`);
    }
  }

  // Per-slip detail (collapsed).
  console.log("=== Per-slip tie-out (Inbound vs Summary) ===");
  for (const line of perSlipLines.slice(0, 60)) console.log(line);
  if (perSlipLines.length > 60) console.log(`… ${perSlipLines.length - 60} more`);

  console.log("\n=== Issues ===");
  if (issues.length === 0) console.log("✓ No issues — all Nov slips tie out.");
  else for (const i of issues) console.log(i);

  // Totals.
  const inbTotalLb = Array.from(slips.values()).reduce((a, s) => a + s.pounds, 0);
  const inbTotalCost = Array.from(slips.values()).reduce((a, s) => a + s.cost, 0);
  const sumTotalLb = Array.from(summaryByPhoto.values()).reduce((a, s) => a + s.weight, 0);
  const sumTotalCost = Array.from(summaryByPhoto.values()).reduce((a, s) => a + s.cost, 0);
  console.log(`\n=== Totals ===`);
  console.log(`Inbound pounds (Nov, from rows): ${inbTotalLb.toFixed(1)}`);
  console.log(`Summary pounds (Nov, from tab): ${sumTotalLb.toFixed(1)}`);
  console.log(`Inbound cost   (Nov, from rows): $${inbTotalCost.toFixed(2)}`);
  console.log(`Summary cost   (Nov, from tab): $${sumTotalCost.toFixed(2)}`);
}
main().catch(e => { console.error(e); process.exit(1); });
