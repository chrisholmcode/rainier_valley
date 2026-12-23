// One-off: resolve a single Prompt Suggestions row.
//   npx tsx --env-file=.env scripts/resolve-suggestion.ts <rowIndex> <approved|rejected> "<notes>"
import { updatePromptSuggestionStatus } from "../src/sheets.js";

async function main(): Promise<void> {
  const [rowArg, statusArg, ...noteParts] = process.argv.slice(2);
  const rowIndex = Number(rowArg);
  if (!Number.isFinite(rowIndex) || rowIndex < 2) throw new Error(`bad rowIndex: ${rowArg}`);
  const status = statusArg === "approved" || statusArg === "rejected" ? statusArg : null;
  if (!status) throw new Error(`status must be "approved" or "rejected" (got ${statusArg})`);
  const notes = noteParts.join(" ");
  await updatePromptSuggestionStatus({
    rowIndex,
    status,
    resolvedBy: "chrischolm@gmail.com",
    notes: notes || null
  });
  console.log(`row ${rowIndex} → ${status}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
