// scripts/resync-summary-drift.ts
//
// Walk every slip in Inbound Delivery Log, compute what its Inventory
// Summary row *should* look like (via the same rollup the review-UI
// recompute path uses), compare to what's actually in the Summary tab,
// and surface drift. With --apply, repair by calling
// recomputeSummaryForSlip (creates missing, overwrites drifted) and
// deleteSummaryRowForSlip (removes ghost rows for fully-rejected slips).
//
// Run after any batch of manual sheet edits / backfill scripts that
// didn't recompute on their own.
//
// Usage:
//   npx tsx --env-file=.env scripts/resync-summary-drift.ts            (dry-run)
//   npx tsx --env-file=.env scripts/resync-summary-drift.ts --apply
//   npx tsx --env-file=.env scripts/resync-summary-drift.ts --supplier charlies
//
// Idempotent: re-running after --apply should report 0 drift.
import { google } from "googleapis";
import { GoogleAuth } from "google-auth-library";
import { env } from "../src/config.js";
import {
  readDeliveryRows,
  recomputeSummaryForSlip,
  deleteSummaryRowForSlip,
  buildSyntheticExtractionFromRows,
  rollupExtractionForSummary,
  SUMMARY_SHEET_HEADERS
} from "../src/sheets.js";
import type { DeliverySheetRow } from "../src/types.js";

const auth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const sheets = google.sheets({ version: "v4", auth });

const WEIGHT_TOL = 0.1;
const COST_TOL = 0.01;

interface SummaryRowRead {
  rowIndex: number;
  supplier: string;
  invoice: string;
  photoUrl: string;
  weight_lb: number | null;
  cost: number | null;
  is_food: boolean | null;
  food_type: string | null;
  donation: boolean | null;
}

function parseBoolCell(v: string | undefined | null): boolean | null {
  if (v == null || v === "") return null;
  const s = String(v).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return null;
}

function parseNumCell(v: string | undefined | null): number | null {
  if (v == null || v === "") return null;
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

async function readSummaryRows(): Promise<SummaryRowRead[]> {
  const lastCol = String.fromCharCode(65 + SUMMARY_SHEET_HEADERS.length - 1);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastCol}`
  });
  const rows = res.data.values ?? [];
  const h = (name: string) => SUMMARY_SHEET_HEADERS.indexOf(name);
  const idx = {
    supplier: h("supplier"),
    invoice: h("invoice_or_order_number"),
    photoUrl: h("photo_url"),
    weight: h("weight_lb"),
    cost: h("cost"),
    isFood: h("is_food"),
    foodType: h("food_type"),
    donation: h("donation")
  };
  const out: SummaryRowRead[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    out.push({
      rowIndex: i + 1,
      supplier: (r[idx.supplier] ?? "").toString(),
      invoice: (r[idx.invoice] ?? "").toString(),
      photoUrl: (r[idx.photoUrl] ?? "").toString(),
      weight_lb: parseNumCell(r[idx.weight]),
      cost: parseNumCell(r[idx.cost]),
      is_food: parseBoolCell(r[idx.isFood]),
      food_type: (r[idx.foodType] ?? null) || null,
      donation: parseBoolCell(r[idx.donation])
    });
  }
  return out;
}

interface Diff {
  kind: "missing" | "drift" | "orphan-rejected" | "suspicious-cost-regress";
  slipKey: string;
  supplier: string;
  invoice: string;
  reasons: string[];
  slipRows?: DeliverySheetRow[];
}

function closeEnough(a: number | null, b: number | null, tol: number): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= tol;
}

// Cost often toggles between 0 and null for donation suppliers (the
// extraction stores grand_total = 0 for Food Lifeline manifests but the
// row-level line_totals are blank, so recompute yields null). Both encodings
// mean "no cost info"; don't flag as drift. Non-zero vs null IS drift (and
// gets classified as suspicious-cost-regress below).
function costDrift(a: number | null, b: number | null): boolean {
  if (closeEnough(a, b, COST_TOL)) return false;
  if (a === 0 && b == null) return false;
  if (b === 0 && a == null) return false;
  return true;
}

// Treat null, undefined, and empty string as the same "no value" signal for
// comparison. Avoids spurious drift when Summary cells are blank strings but
// the rollup produces null (or vice versa).
function normalizeBlank<T>(v: T): T | null {
  if (v == null) return null;
  if (typeof v === "string" && v === "") return null;
  return v;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const applySuspicious = process.argv.includes("--apply-suspicious");
  const supplierArgIdx = process.argv.indexOf("--supplier");
  const supplierFilter = supplierArgIdx !== -1 ? (process.argv[supplierArgIdx + 1] ?? "") : "";
  console.log(`# resync-summary-drift · mode=${apply ? "APPLY" : "DRY-RUN"}${applySuspicious ? " +SUSPICIOUS" : ""}${supplierFilter ? ` · supplier=${supplierFilter}` : ""}`);

  const inboundRows = await readDeliveryRows({ limit: 30000 });
  const summaryRows = await readSummaryRows();
  console.log(`inbound rows: ${inboundRows.length}, summary rows: ${summaryRows.length}`);

  // Group inbound by photo_url (slip key).
  const slips = new Map<string, DeliverySheetRow[]>();
  for (const r of inboundRows) {
    const key = r.photo_url ?? "";
    if (!key) continue;
    if (supplierFilter && r.supplier !== supplierFilter) continue;
    const arr = slips.get(key) ?? [];
    arr.push(r);
    slips.set(key, arr);
  }
  console.log(`unique slips: ${slips.size}`);

  // Index summary by photo_url (primary) and by supplier+invoice (fallback).
  const summaryByPhoto = new Map<string, SummaryRowRead>();
  const summaryByInv = new Map<string, SummaryRowRead>();
  for (const s of summaryRows) {
    if (s.photoUrl) summaryByPhoto.set(s.photoUrl, s);
    const invKey = `${s.supplier}::${s.invoice}`;
    if (s.invoice) summaryByInv.set(invKey, s);
  }

  const diffs: Diff[] = [];

  for (const [slipKey, slipRows] of slips) {
    const first = slipRows[0];
    const supplier = first.supplier;
    const invoice = first.invoice_or_order_number ?? "";

    // Rejected slips: every row is_fee=TRUE AND approved_by starts with reviewer-rejected.
    const allFee = slipRows.every((r) => (r.is_fee ?? "").toString().trim().toLowerCase() === "true");
    const anyRejected = slipRows.some((r) => (r.approved_by ?? "").startsWith("reviewer-rejected"));
    const isRejected = allFee && anyRejected;

    const existing = summaryByPhoto.get(slipKey) ?? summaryByInv.get(`${supplier}::${invoice}`);

    if (isRejected) {
      if (existing) {
        diffs.push({
          kind: "orphan-rejected",
          slipKey,
          supplier,
          invoice,
          reasons: [`slip was rejected but has Summary row ${existing.rowIndex}`],
          slipRows
        });
      }
      continue;
    }

    const extraction = buildSyntheticExtractionFromRows(slipRows);
    const rollup = rollupExtractionForSummary(extraction);
    const expected = {
      weight_lb: rollup.weight_lb ?? null,
      cost: rollup.cost ?? null,
      is_food: rollup.is_food ?? null,
      food_type: rollup.food_type ?? null,
      donation: rollup.donation ?? null
    };

    if (!existing) {
      diffs.push({
        kind: "missing",
        slipKey,
        supplier,
        invoice,
        reasons: [`no Summary row (expected weight=${expected.weight_lb} cost=${expected.cost})`],
        slipRows
      });
      continue;
    }

    const reasons: string[] = [];
    if (!closeEnough(existing.weight_lb, expected.weight_lb, WEIGHT_TOL)) {
      reasons.push(`weight_lb ${existing.weight_lb} → ${expected.weight_lb}`);
    }
    if (costDrift(existing.cost, expected.cost)) {
      reasons.push(`cost ${existing.cost} → ${expected.cost}`);
    }
    if (normalizeBlank(existing.is_food) !== normalizeBlank(expected.is_food)) {
      reasons.push(`is_food ${existing.is_food} → ${expected.is_food}`);
    }
    if (normalizeBlank(existing.food_type) !== normalizeBlank(expected.food_type)) {
      reasons.push(`food_type ${existing.food_type} → ${expected.food_type}`);
    }
    if (normalizeBlank(existing.donation) !== normalizeBlank(expected.donation)) {
      reasons.push(`donation ${existing.donation} → ${expected.donation}`);
    }
    if (reasons.length > 0) {
      // Suspicious: Summary currently has a real cost (> 0) but the
      // recompute-from-rows would drop it to null. That means grand_total
      // was captured at ingest but line_totals aren't on the rows, so
      // applying would destroy info. Classify separately; skip in --apply
      // unless --apply-suspicious is passed. (Latent bug in the recompute
      // path — needs a persisted grand_total to fix properly.)
      const costRegress =
        existing.cost != null && existing.cost > 0 && expected.cost == null;
      diffs.push({
        kind: costRegress ? "suspicious-cost-regress" : "drift",
        slipKey, supplier, invoice, reasons, slipRows
      });
    }
  }

  const byKind = { missing: 0, drift: 0, "orphan-rejected": 0, "suspicious-cost-regress": 0 };
  for (const d of diffs) byKind[d.kind]++;
  console.log(`\nDiffs: missing=${byKind.missing} drift=${byKind.drift} orphan-rejected=${byKind["orphan-rejected"]} suspicious=${byKind["suspicious-cost-regress"]}`);
  for (const d of diffs) {
    console.log(`  [${d.kind}] ${d.supplier}#${d.invoice} · ${d.slipKey.slice(0, 80)}`);
    for (const r of d.reasons) console.log(`      ${r}`);
  }

  if (byKind["suspicious-cost-regress"] > 0) {
    console.log(`\nNOTE: ${byKind["suspicious-cost-regress"]} slip(s) would lose cost data if recomputed. Likely the original grand_total was captured at ingest but line_totals are blank on the rows, so recompute can't reconstitute it. Skipped by default; pass --apply-suspicious to override.`);
  }

  if (!apply || diffs.length === 0) {
    if (apply && diffs.length === 0) console.log("\nNothing to do.");
    else console.log("\n(dry-run — re-run with --apply to repair)");
    return;
  }

  const toApply = diffs.filter((d) => d.kind !== "suspicious-cost-regress" || applySuspicious);
  console.log(`\nApplying repairs to ${toApply.length}/${diffs.length} slip(s)…`);
  let ok = 0, fail = 0, skipped = 0;
  for (const d of diffs) {
    if (d.kind === "suspicious-cost-regress" && !applySuspicious) { skipped++; continue; }
    try {
      if (d.kind === "orphan-rejected") {
        const first = d.slipRows![0];
        const deleted = await deleteSummaryRowForSlip({
          supplier: first.supplier,
          invoice: first.invoice_or_order_number ?? "",
          photoUrl: first.photo_url ?? ""
        });
        console.log(`  deleted=${deleted}  ${d.supplier}#${d.invoice}`);
      } else {
        await recomputeSummaryForSlip(d.slipRows!);
        console.log(`  recomputed  ${d.supplier}#${d.invoice}`);
      }
      ok++;
    } catch (err) {
      console.error(`  FAIL  ${d.supplier}#${d.invoice}: ${(err as Error).message}`);
      fail++;
    }
  }
  console.log(`\nRepairs: ok=${ok} fail=${fail} skipped-suspicious=${skipped}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
