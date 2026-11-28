import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { ExtractionResult } from "./types.js";

export type CarusoCatalogItem = {
  sku: string;
  name: string | null;
  packSize: string | null;
  weightLb: number | null;
  weightSource: "derived_from_pack" | "scraped_detail" | "usda_default" | null;
  kind: "lb_direct" | "multi_lb" | "multi_oz" | "single_oz" | "ct_only" | "volume" | "other" | "unknown";
};

type CatalogFile = {
  scrapedAt: string;
  enrichedAt: string;
  totalItems: number;
  items: CarusoCatalogItem[];
};

type OverrideItem = {
  sku: string;
  name: string | null;
  pack: string | null;
  weightLb: number;
  source: string;
};

type OverrideFile = {
  items: OverrideItem[];
};

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
const CATALOG_PATH = path.join(DATA_DIR, "caruso-catalog.json");
const OVERRIDES_PATH = path.join(DATA_DIR, "caruso-pack-weight-overrides.json");

let cache: Map<string, CarusoCatalogItem> | null = null;

function loadOverrides(): Map<string, OverrideItem> {
  const m = new Map<string, OverrideItem>();
  try {
    const raw = JSON.parse(readFileSync(OVERRIDES_PATH, "utf8")) as OverrideFile;
    for (const it of raw.items ?? []) m.set(normalizeSku(it.sku), it);
  } catch {
    // overrides file is optional
  }
  return m;
}

function load(): Map<string, CarusoCatalogItem> {
  if (cache) return cache;
  const raw = JSON.parse(readFileSync(CATALOG_PATH, "utf8")) as CatalogFile;
  const m = new Map<string, CarusoCatalogItem>();
  for (const it of raw.items) m.set(normalizeSku(it.sku), it);
  // Layer in hand-entered USDA defaults: fill null weights on existing entries,
  // and synthesize entries for SKUs the Caruso scrape didn't surface at all.
  const overrides = loadOverrides();
  for (const [key, ov] of overrides) {
    const existing = m.get(key);
    if (existing) {
      if (existing.weightLb == null) {
        m.set(key, { ...existing, weightLb: ov.weightLb, weightSource: "usda_default" });
      }
    } else {
      m.set(key, {
        sku: ov.sku,
        name: ov.name,
        packSize: ov.pack,
        weightLb: ov.weightLb,
        weightSource: "usda_default",
        kind: "unknown"
      });
    }
  }
  cache = m;
  return cache;
}

// SKUs on slips may be OCR'd without leading zeros ("683" vs "00683") or with an
// apostrophe prefix from Sheets ("'00683"). Normalize to a leading-zero 5-digit form.
export function normalizeSku(v: string | null | undefined): string {
  if (v == null) return "";
  const s = String(v).trim().replace(/^'/, "");
  if (!s) return "";
  const digits = s.replace(/[^0-9]/g, "");
  if (!digits) return s;
  return digits.padStart(5, "0");
}

export function lookupCarusoBySku(sku: string | null | undefined): CarusoCatalogItem | null {
  const key = normalizeSku(sku);
  if (!key) return null;
  return load().get(key) ?? null;
}

// Post-extraction reconciliation: when the supplier is Caruso and a line item's
// SKU hits the catalog, overwrite approx_weight with `catalog_per_case *
// quantity` (approx_weight is line-total pounds by definition; catalog carries
// per-case weight). Extracted weight is preserved in the notes column so
// reviewers can see what changed. No-op for non-Caruso extractions.
export function reconcileWithCarusoCatalog(extraction: ExtractionResult): {
  hits: number;
  overwrites: number;
} {
  if (extraction.supplier !== "carusos") return { hits: 0, overwrites: 0 };
  let hits = 0;
  let overwrites = 0;
  for (const item of extraction.line_items) {
    const cat = lookupCarusoBySku(item.item_code_raw);
    if (!cat) continue;
    hits++;
    if (cat.weightLb == null) continue;
    // Explicit 0 means nothing shipped (short-shipment); write 0 lb, not a
    // phantom case weight. Missing/invalid quantity falls back to 1 (count-only
    // pack with assumed 1 case).
    const rawQty = typeof item.quantity === "number" && Number.isFinite(item.quantity) ? item.quantity : null;
    const qty = rawQty === 0 ? 0 : rawQty != null && rawQty > 0 ? rawQty : 1;
    const lineWeight = Number((cat.weightLb * qty).toFixed(2));
    if (item.approx_weight !== lineWeight) {
      const prevNote = item.notes ? `${item.notes} ` : "";
      const prevWeight = item.approx_weight != null ? `${item.approx_weight}` : "null";
      item.notes = `${prevNote}[catalog: weight ${prevWeight}→${lineWeight} lb (${cat.weightLb}×${qty}); sku ${cat.sku} ${cat.name}]`;
      item.approx_weight = lineWeight;
      overwrites++;
    }
  }
  if (hits > 0) {
    extraction.source_warnings.push(
      `Reconciled ${hits} line item(s) against Caruso catalog (${overwrites} weight overwrite${overwrites === 1 ? "" : "s"}).`
    );
  }
  return { hits, overwrites };
}

export function catalogStats(): { total: number; withWeight: number; ctOnly: number } {
  const m = load();
  let withWeight = 0;
  let ctOnly = 0;
  for (const it of m.values()) {
    if (it.weightLb != null) withWeight++;
    if (it.kind === "ct_only") ctOnly++;
  }
  return { total: m.size, withWeight, ctOnly };
}
