// Resolve the 7 remaining pending Prompt Suggestions — the one-off
// Karey/Chris suggestions that didn't fall into the batch categories
// handled by PR #125 (prompt feedback) and PR #126 (reject-slip UI).
import { updatePromptSuggestionStatus } from "../src/sheets.js";

interface Resolution {
  row: number;
  status: "approved" | "rejected";
  note: string;
}

const RESOLUTIONS: Resolution[] = [
  // Terrebonne no-weight → no auto-approve (policy change in ingest code, not prompt).
  {
    row: 68,
    status: "approved",
    note: "Applied in https://github.com/chrisholmcode/rainier_valley/pull/127 — appendExtractionRows now suppresses auto-approve on Terrebonne slips when any non-fee line has approx_weight == null, regardless of confidence."
  },

  // Caruso "Donation Canby" rule — verified already in prompts/invoice/suppliers/carusos.md (shipped earlier, see project_rvfb_carusos_donation_convention memory). Closing.
  {
    row: 51,
    status: "approved",
    note: "Already live in prompts/invoice/suppliers/carusos.md (is_donation = true when printed To / Ship To / Sold To block contains \"Donation Canby\"). No further prompt change needed."
  },

  // Grocery_rescue cross-outs / edits — the current grocery_rescue.md has the extensive running-tally rule covering this exact case (patterns 1–5, plus the digit-boundary caution). Closing.
  {
    row: 34,
    status: "approved",
    note: "Already addressed in prompts/invoice/suppliers/grocery_rescue.md via the Running-tally rule (patterns 2/3/4/5 cover crossouts, boxed finals, stacked weighings, descending tallies) plus the digit-boundary caution added later. No further prompt change needed."
  },

  // Charlies specific-slip total should be 3460 — individual data correction, not a prompt rule. Reviewer should edit the slip's rows directly in /review/slip; no code change applicable.
  {
    row: 69,
    status: "rejected",
    note: "Individual-slip data correction, not a prompt-rule candidate. Please open the slip in /review/slip and edit the approx_weight on the relevant line(s) directly — the Inventory Summary will recompute to match. If it's unclear which row is wrong, ping Chris."
  },

  // Kirsop Farm NFM Growing for Good credit — Kirsop is not yet an onboarded supplier; the credit-deduction rule is a real feature request but needs supplier scaffolding first. Logging as follow-up.
  {
    row: 70,
    status: "rejected",
    note: "Deferred. Kirsop Farm is not yet an onboarded supplier in prompts/invoice/suppliers/, and \"NFM Growing for Good credit → deduct from amount due\" is a general credit/discount feature that will take a bigger lift than a single-prompt edit. Tracked for the next supplier-onboarding sprint; nudge Chris if a Kirsop slip arrives before then."
  },

  // RareEarth Organics donates product, NOT Weigelt — Classifier/routing fix: need to either add RareEarth as a supplier or teach the unknown-fallback classifier to recognize it. Logging as follow-up.
  {
    row: 82,
    status: "rejected",
    note: "Deferred. RareEarth Organics is currently getting mis-routed to the Weigelt supplier prompt because the two carry similar visual cues. Fix needs supplier-onboarding (add prompts/invoice/suppliers/rareearth_organics.md + routing in the classifier) rather than a one-line prompt change. Tracked for the next supplier-onboarding sprint."
  },

  // Pacific Northwest Kosher = Jewish Family Service donation — Similar: new supplier + donor-attribution model. Logging as follow-up.
  {
    row: 101,
    status: "rejected",
    note: "Deferred. PNW Kosher is a delivery vector for Jewish Family Service donations, not a supplier. Resolving this cleanly needs a donor-attribution model (supplier vs donor_org split) rather than a prompt tweak. Tracked for the next supplier-onboarding sprint; Chris noted the JFS linkage so we remember."
  }
];

async function main(): Promise<void> {
  console.log(`Resolving ${RESOLUTIONS.length} one-off suggestions…`);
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
  console.log(`\nDone. ok=${ok} fail=${fail}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
