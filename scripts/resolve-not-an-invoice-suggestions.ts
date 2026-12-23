// Mark the 21 pending "delete / not an invoice" Prompt Suggestions
// rows as `approved`, pointing to PR #126. The product answer to each
// of these suggestions is the new "Reject slip" button, not a prompt
// change — once #126 lands, Karey rejects the slip directly in
// /review/slip instead of writing "delete" in the suggestion box.
//
// This script does NOT reject the underlying slip rows — that still
// has to be done one-by-one from the review UI once the PR deploys,
// because each slip's photo + supplier context is different.
import { updatePromptSuggestionStatus } from "../src/sheets.js";

const PR_URL = "https://github.com/chrisholmcode/rainier_valley/pull/126";
const NOTE = `Closing — the product answer is the new "Reject slip" button on /review/slip (shipped in ${PR_URL}). Please open the slip and click Reject instead of writing "delete" in the suggestion box; that will void every row + remove the slip from Inventory Summary in one click.`;

const ROWS = [91, 92, 94, 96, 97, 98, 83, 84, 85, 102, 86, 87, 103, 93, 95, 100, 105, 106];
// Note: 82 (RareEarth), 101 (PNW Kosher), 104 (GC Loaf — already resolved),
// 51 (Caruso Donation Canby — already resolved) are separate — handled in task #4.

async function main(): Promise<void> {
  console.log(`Resolving ${ROWS.length} "delete / not an invoice" suggestions against PR #126…`);
  let ok = 0, fail = 0;
  for (const row of ROWS) {
    try {
      await updatePromptSuggestionStatus({
        rowIndex: row,
        status: "approved",
        resolvedBy: "chrischolm@gmail.com",
        notes: NOTE
      });
      console.log(`  row ${row} → approved (pointer to PR #126)`);
      ok++;
    } catch (err) {
      console.error(`  row ${row} FAILED: ${(err as Error).message}`);
      fail++;
    }
  }
  console.log(`\nDone. ok=${ok} fail=${fail}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
