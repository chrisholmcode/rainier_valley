// One-off: resolve the pending Prompt Suggestions rows addressed by PR #125
// (prompt feedback batch). Writes status, resolved_at, resolved_by,
// resolution_notes to each row.
import { updatePromptSuggestionStatus } from "../src/sheets.js";

const PR_URL = "https://github.com/chrisholmcode/rainier_valley/pull/125";

interface Resolution {
  row: number;
  status: "approved" | "rejected";
  note: string;
}

const RESOLUTIONS: Resolution[] = [
  // Weigelt
  { row: 63, status: "approved", note: `Applied in ${PR_URL} — Weigelt supplier output pinned.` },
  // Caruso's invoice# hyphen
  { row: 57, status: "approved", note: `Applied in ${PR_URL} — Caruso's invoice_or_order_number hyphen strip.` },
  // NW Harvest cluster
  { row: 59, status: "approved", note: `Applied in ${PR_URL} — nw_harvest.md now pins document_type = "warehouse_posted_shipment" and unknown.md adds a document_type picker.` },
  { row: 72, status: "approved", note: `Applied in ${PR_URL} — nw_harvest.md defaults is_donation = true.` },
  { row: 74, status: "approved", note: `Applied in ${PR_URL} — nw_harvest.md defaults is_donation = true (with priced-slip exception).` },
  { row: 75, status: "approved", note: `Applied in ${PR_URL} — nw_harvest.md defaults unit_cost = 0.` },
  { row: 81, status: "approved", note: `Applied in ${PR_URL} — nw_harvest.md is_donation + unit_cost bundle.` },
  // Food Lifeline cluster
  { row: 17, status: "approved", note: `Applied in ${PR_URL} — Ship Date month transcription caution added to food_lifeline.md.` },
  { row: 21, status: "approved", note: `Applied in ${PR_URL} — Ship Date month transcription caution covers delivery_date path.` },
  { row: 22, status: "approved", note: `Applied in ${PR_URL} — food_lifeline donor_org rule now "capture when visible" (SWY-GEN / QFC-MI examples).` },
  { row: 26, status: "approved", note: `Applied in ${PR_URL} — donor/store-reference code fallback folded into the donor_org rule.` },
  { row: 71, status: "approved", note: `Applied in ${PR_URL} — Agency Order No prefix corrected to AOR- (was ACR-), full-digit capture required.` },
  { row: 73, status: "approved", note: `Applied in ${PR_URL} — Agency Order No prefix corrected to AOR-, full-digit capture required.` },
  // Terrebonne cluster (prompt edits — row 68 is separate policy, tracked elsewhere)
  { row: 61, status: "approved", note: `Applied in ${PR_URL} — approx_weight weight-unit exception + no negative sentinel.` },
  { row: 64, status: "approved", note: `Applied in ${PR_URL} — unit_cost strictly from PRICE cell, no inference from Amount/Quantity.` },
  { row: 89, status: "approved", note: `Applied in ${PR_URL} — qty × unit_cost ≈ line_total tie-breaker (ambiguous-only).` },
  { row: 90, status: "approved", note: `Applied in ${PR_URL} — bundle covers both price and amount discipline.` },
  // Unknown fallback
  { row: 55, status: "approved", note: `Applied in ${PR_URL} — unknown.md adds is_donation default + casing rule.` },
  // Grocery rescue (bundle targets)
  { row: 23, status: "approved", note: `Applied in ${PR_URL} — grocery_rescue.md pins supplier against the FOOD LIFELINE logo bleed.` },
  { row: 66, status: "approved", note: `Applied in ${PR_URL} — invoice_or_order_number construction now verbatim concat of resolved donor_org + delivery_date (self-check 4+2+2 digits).` },
  { row: 67, status: "approved", note: `Applied in ${PR_URL} — invoice_or_order_number verbatim concat (same fix).` },
  { row: 76, status: "approved", note: `Applied in ${PR_URL} — day-digit caution added; partial-year escape intentionally not added (see PR body).` },

  // Grocery rescue daily-rerun duplicates of the above bundles — rejecting rather than approving
  { row: 28, status: "rejected", note: `Superseded by PR #125 edits (day-digit caution + verbatim invoice-number concat). Duplicate of bundle rows 66/67/76.` },
  { row: 29, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 30, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 31, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 32, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 33, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 36, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 37, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 38, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 39, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 40, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 41, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 44, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 48, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 50, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 53, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 54, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 56, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },
  { row: 62, status: "rejected", note: `Superseded by PR #125 edits. Duplicate of bundle rows 66/67/76.` },

  // Food Lifeline handwritten-Pounds fallback cluster — deliberately NOT applied (routing fix, not extraction fix)
  { row: 18, status: "rejected", note: `Rejected — food_lifeline already redirects hand-filled slips to grocery_rescue at the top of the prompt. Adding a Pounds-column fallback inside food_lifeline would mask routing bugs rather than fix them. Address upstream if misroute persists.` },
  { row: 19, status: "rejected", note: `Rejected — same reasoning as row 18 (routing concern, not an extraction fix).` },
  { row: 20, status: "rejected", note: `Rejected — same reasoning as row 18 (routing concern, not an extraction fix).` },
  { row: 24, status: "rejected", note: `Rejected — same reasoning (approx_weight digit-transcription diagnosis on a mis-routed handwritten slip; routing fix is the right lever).` },
  { row: 25, status: "rejected", note: `Rejected — the img_5969 slip is actually a grocery_rescue handwritten form. Fixing food_lifeline to handle category headers would mask the routing bug.` },

  // Grocery rescue partial-year bundle — deliberately NOT applied
  { row: 99, status: "rejected", note: `Rejected — the proposed "partial year" escape complicates year-resolution for an edge case that hasn't materialized at volume. Current rule (bare M/D inherits current year) already handles the realistic cases. Revisit if smudged-year corrections climb.` }
];

async function main(): Promise<void> {
  console.log(`Resolving ${RESOLUTIONS.length} Prompt Suggestions rows against PR #125…`);
  let ok = 0, fail = 0;
  for (const r of RESOLUTIONS) {
    try {
      await updatePromptSuggestionStatus({
        rowIndex: r.row,
        status: r.status,
        resolvedBy: "chrischolm@gmail.com",
        notes: r.note
      });
      console.log(`  row ${r.row} → ${r.status}`);
      ok++;
    } catch (err) {
      console.error(`  row ${r.row} FAILED: ${(err as Error).message}`);
      fail++;
    }
  }
  console.log(`\nDone. approved+rejected=${ok}, failed=${fail}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
