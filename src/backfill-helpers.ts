// Shared helpers for backfill scripts that touch Inbound Delivery Log rows.
//
// The convention: any script that writes to Inbound columns that flow into
// the Inventory Summary (approx_weight, line_total, is_fee, is_donation,
// supplier, invoice_or_order_number, donor_org, category) should call
// recomputeSummariesForSlips() at the end with the set of photo_urls it
// modified. Without this, the Summary row drifts from the Inbound rows
// until someone edits the slip via /review/edit (which auto-recomputes).
//
// scripts/resync-summary-drift.ts is a catch-all for scripts that forget
// or for direct sheet edits; prefer calling this helper at write time.
import { readDeliveryRows, recomputeSummaryForSlip } from "./sheets.js";
import type { DeliverySheetRow } from "./types.js";

export interface SummaryResyncResult {
  attempted: number;
  ok: number;
  fail: number;
  skippedNoRows: number;
}

export async function recomputeSummariesForSlips(
  photoUrls: Iterable<string>,
  opts?: { limit?: number; reRead?: boolean }
): Promise<SummaryResyncResult> {
  const keys = Array.from(new Set([...photoUrls].filter(Boolean)));
  if (keys.length === 0) return { attempted: 0, ok: 0, fail: 0, skippedNoRows: 0 };

  // Fresh read so the recompute sees whatever the backfill just wrote.
  // Scripts can pass reRead=false if they already have a post-write view.
  const limit = opts?.limit ?? 30000;
  let rows: DeliverySheetRow[] = [];
  if (opts?.reRead !== false) {
    rows = await readDeliveryRows({ limit });
  } else {
    rows = await readDeliveryRows({ limit });
  }

  const byPhoto = new Map<string, DeliverySheetRow[]>();
  for (const r of rows) {
    const k = r.photo_url ?? "";
    if (!k) continue;
    const arr = byPhoto.get(k) ?? [];
    arr.push(r);
    byPhoto.set(k, arr);
  }

  let ok = 0, fail = 0, skippedNoRows = 0;
  console.log(`\nRecomputing Inventory Summary for ${keys.length} slip(s)…`);
  for (const key of keys) {
    const slipRows = byPhoto.get(key);
    if (!slipRows || slipRows.length === 0) {
      console.warn(`  skip (no rows): ${key.slice(0, 80)}`);
      skippedNoRows++;
      continue;
    }
    try {
      await recomputeSummaryForSlip(slipRows);
      ok++;
    } catch (err) {
      console.warn(`  FAIL ${key.slice(0, 60)}: ${(err as Error).message}`);
      fail++;
    }
  }
  console.log(`Summary recompute: ok=${ok} fail=${fail} skipped=${skippedNoRows}`);
  return { attempted: keys.length, ok, fail, skippedNoRows };
}
