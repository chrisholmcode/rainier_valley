import { GoogleAuth } from "google-auth-library";
import { google } from "googleapis";
import { env } from "./config.js";
import { ExtractionResult, EodExtractionResult, EodSheetRow, DeliverySheetRow, ProgramType, ExtractionTrace, PromptSuggestionRow, PromptSuggestionStatus } from "./types.js";
import { ensureRescueSkeleton, normalizeRescueSlip } from "./extraction.js";

const auth: GoogleAuth = env.GOOGLE_SERVICE_ACCOUNT_JSON
  ? new GoogleAuth({ credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), scopes: ["https://www.googleapis.com/auth/spreadsheets"] })
  : new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });

const headersInitialized = new Set<string>();
const tabsKnownToExist = new Set<string>();

function indexToColumnLetter(col0: number): string {
  let n = col0;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

async function ensureTabExists(worksheetName: string): Promise<void> {
  if (tabsKnownToExist.has(worksheetName)) return;
  const sheets = google.sheets({ version: "v4", auth });
  const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID });
  const tabs = (meta.data.sheets ?? []).map((s) => s.properties?.title).filter((t): t is string => Boolean(t));
  for (const t of tabs) tabsKnownToExist.add(t);
  if (tabsKnownToExist.has(worksheetName)) return;
  // Loud on purpose. Silent auto-create hid a `.env` drift (GOOGLE_WORKSHEET_NAME
  // set to "Delivery Log" instead of "Inbound Delivery Log") for weeks — dev
  // runs kept spawning a shadow tab and nobody noticed. If a legitimate new
  // tab is being added (e.g. a new tenant, a new schema tab like Processed
  // Emails), this line still fires — once — and that's fine.
  console.warn(`[sheets] creating new tab "${worksheetName}" in spreadsheet ${env.GOOGLE_SPREADSHEET_ID} — if this was unexpected, check your GOOGLE_WORKSHEET_NAME / EOD_WORKSHEET_NAME / *_WORKSHEET_NAME env vars.`);
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: worksheetName } } }] }
  });
  tabsKnownToExist.add(worksheetName);
}

// Sheets grids have a fixed columnCount that does NOT auto-grow when you write
// past the last column; you have to appendDimension. Without this, writing to
// AC298 on an Inbound Delivery Log that was sized at 28 columns fails with
// "exceeds grid limits".
async function ensureColumnCount(worksheetName: string, requiredCols: number): Promise<void> {
  const sheets = google.sheets({ version: "v4", auth });
  const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID });
  const sheet = meta.data.sheets?.find((s) => s.properties?.title === worksheetName);
  const sheetId = sheet?.properties?.sheetId;
  if (sheetId == null) return;
  const currentCols = sheet?.properties?.gridProperties?.columnCount ?? 26;
  if (currentCols >= requiredCols) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      requests: [{
        appendDimension: {
          sheetId,
          dimension: "COLUMNS",
          length: requiredCols - currentCols
        }
      }]
    }
  });
}

async function ensureHeader(worksheetName: string, headers: string[]): Promise<void> {
  if (headersInitialized.has(worksheetName)) return;
  await ensureTabExists(worksheetName);
  await ensureColumnCount(worksheetName, headers.length);
  const sheets = google.sheets({ version: "v4", auth });
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID, range: `${worksheetName}!1:1` });
  const existingRow = existing.data.values?.[0] ?? [];
  const missingColumns = headers.some((h) => !existingRow.includes(h));
  if (!existingRow.length || missingColumns) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
      range: `${worksheetName}!1:1`,
      valueInputOption: "RAW",
      requestBody: { values: [headers] }
    });
  }
  headersInitialized.add(worksheetName);
}

export const SHEET_HEADERS = [
  "created_at",
  "supplier",
  "document_type",
  "invoice_date",
  "delivery_date",
  "invoice_or_order_number",
  "destination_org",
  "item_code_raw",
  "item_name_raw",
  "item_name_normalized",
  "quantity_ordered",
  "quantity",
  "quantity_raw",
  "unit",
  "pack_size_raw",
  "approx_weight",
  "category",
  "unit_cost",
  "line_total",
  "confidence",
  "is_fee",
  "notes",
  "photo_url",
  "slack_channel",
  "slack_message_ts",
  "uploaded_by",
  "warnings_json",
  "donor_org",
  "is_donation",
  "approved_at",
  "approved_by",
  "donor_name",
  "donor_email",
  "donor_anonymous",
  "send_receipt",
  "is_food_drive",
  "is_food"
];

export async function ensureSheetHeader(): Promise<void> {
  await ensureHeader(env.GOOGLE_WORKSHEET_NAME, SHEET_HEADERS);
}

export const TRACE_SHEET_HEADERS = [
  "created_at",
  "filename",
  "supplier",
  "supplier_hint",
  "delivery_date",
  "invoice_or_order_number",
  "destination_org",
  "photo_url",
  "line_item_count",
  "confidence_avg",
  "model",
  "input_tokens",
  "output_tokens",
  "cache_creation_tokens",
  "cache_read_tokens",
  "caruso_reconcile_hits",
  "caruso_reconcile_overwrites",
  "source_warnings",
  "extracted_json",
  "thinking_1",
  "thinking_2",
  "thinking_3",
  "thinking_truncated"
];

// Sheets caps at 50k chars per cell; leave headroom for JSON escaping.
const TRACE_CELL_LIMIT = 45_000;

function chunkForCells(text: string, chunkSize: number, maxChunks: number): { chunks: string[]; truncated: boolean } {
  const chunks: string[] = [];
  let i = 0;
  while (i < text.length && chunks.length < maxChunks) {
    chunks.push(text.slice(i, i + chunkSize));
    i += chunkSize;
  }
  return { chunks, truncated: i < text.length };
}

export async function appendExtractionTrace(params: {
  trace: ExtractionTrace;
  extraction: ExtractionResult;
  photoUrl: string;
  carusoReconcileHits: number;
  carusoReconcileOverwrites: number;
}): Promise<void> {
  const { trace, extraction, photoUrl, carusoReconcileHits, carusoReconcileOverwrites } = params;
  await ensureHeader(env.EXTRACTION_TRACES_WORKSHEET_NAME, TRACE_SHEET_HEADERS);

  const { chunks: thinkingChunks, truncated: thinkingTruncated } = chunkForCells(trace.thinking, TRACE_CELL_LIMIT, 3);
  const confidences = extraction.line_items.map((li) => li.confidence).filter((c) => typeof c === "number");
  const confidenceAvg = confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : null;

  const extractedJsonRaw = JSON.stringify(extraction);
  const extractedJson = extractedJsonRaw.length > TRACE_CELL_LIMIT
    ? extractedJsonRaw.slice(0, TRACE_CELL_LIMIT) + "…[truncated]"
    : extractedJsonRaw;

  const row = [
    new Date().toISOString(),
    trace.filename,
    extraction.supplier,
    trace.supplierHint,
    extraction.delivery_date,
    extraction.invoice_or_order_number,
    extraction.destination_org,
    photoUrl,
    extraction.line_items.length,
    confidenceAvg,
    trace.model,
    trace.inputTokens,
    trace.outputTokens,
    trace.cacheCreationTokens,
    trace.cacheReadTokens,
    carusoReconcileHits,
    carusoReconcileOverwrites,
    JSON.stringify(extraction.source_warnings),
    extractedJson,
    thinkingChunks[0] ?? "",
    thinkingChunks[1] ?? "",
    thinkingChunks[2] ?? "",
    thinkingTruncated
  ];

  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.EXTRACTION_TRACES_WORKSHEET_NAME}!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
}

// True for food subcategories, false for non_food, null for unknown/other.
// Fees are always non-food (see appendExtractionRows fee path).
function categoryIsFood(category: string | null | undefined): boolean | null {
  switch (category) {
    case "produce":
    case "meat_protein":
    case "dairy":
    case "shelf_stable":
    case "frozen":
      return true;
    case "non_food":
      return false;
    default:
      return null;
  }
}

// All Sheets writes go out with valueInputOption: "RAW" — JS types round-trip
// verbatim (numbers stay numbers, booleans stay booleans, strings stay
// strings). This eliminates the class of bug where Sheets' USER_ENTERED
// coerces numeric-looking identifiers (Slack ts, item codes, invoice #s)
// into floats and display-truncates them.
//
// Bot-append paths pass JS-typed values directly, so no coercion needed.
// The Review-UI edit path (updateSheetCells) receives JSON strings from
// the browser, so we coerce here based on column name.
const NUMERIC_COLUMNS = new Set([
  "quantity_ordered", "quantity", "approx_weight", "unit_cost", "line_total", "confidence"
]);
const BOOLEAN_COLUMNS = new Set([
  "is_fee", "is_donation", "donor_anonymous", "send_receipt", "is_food_drive", "is_food"
]);
export function coerceForColumn(
  columnName: string,
  value: string | number | boolean | null
): string | number | boolean | null {
  if (value == null) return null;
  if (typeof value !== "string") return value;
  const s = value.trim();
  if (s === "") return null;
  if (NUMERIC_COLUMNS.has(columnName)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : s;
  }
  if (BOOLEAN_COLUMNS.has(columnName)) {
    const lower = s.toLowerCase();
    if (lower === "true" || lower === "1" || lower === "yes") return true;
    if (lower === "false" || lower === "0" || lower === "no") return false;
    return s;
  }
  return s;
}

export async function appendExtractionRows(params: {
  extraction: ExtractionResult;
  photoUrl: string;
  slackChannel: string;
  slackMessageTs: string;
  uploadedBy: string;
  skipAutoApprove?: boolean;
}): Promise<number> {
  const { extraction, photoUrl, slackChannel, slackMessageTs, uploadedBy, skipAutoApprove } = params;

  // Defense-in-depth invariant enforcement. index.ts runs both of these
  // in the Slack file-upload path, but reextract-one.ts and any future
  // caller could bypass them. Both helpers are idempotent — calling here
  // even after index.ts ran is a no-op. Guarantees every grocery_rescue
  // slip landing in the sheet has: (a) canonical donor_org + synthesized
  // shipment ID, (b) all 10 category skeleton rows.
  normalizeRescueSlip(extraction);
  ensureRescueSkeleton(extraction);

  // Auto-approve on write if the slip's min line-item confidence meets the
  // review threshold. Reviewers can still un-approve via the /review UI (any
  // edit clears approval). "auto-approved" tags the source so we can tell
  // human vs machine approvals apart in the sheet. Callers can force
  // human review by passing skipAutoApprove (e.g., possible duplicate).
  const lineConfidences = extraction.line_items
    .map((li) => li.confidence)
    .filter((c): c is number => typeof c === "number" && Number.isFinite(c));
  const minConfidence = lineConfidences.length ? Math.min(...lineConfidences) : null;
  // Per-supplier auto-approve policy. Terrebonne: Karey asks us to never
  // auto-approve a slip with any missing approx_weight — the reviewer has
  // to fill them in by hand, and auto-approving hides that work.
  const nonFeeLines = extraction.line_items.filter((li) => !li.is_fee);
  const suppressForSupplierPolicy =
    extraction.supplier === "terrebonne" &&
    nonFeeLines.length > 0 &&
    nonFeeLines.some((li) => li.approx_weight == null);
  const autoApprove =
    !skipAutoApprove &&
    !suppressForSupplierPolicy &&
    minConfidence !== null &&
    minConfidence >= env.REVIEW_CONFIDENCE_THRESHOLD;
  const approvedAt = autoApprove ? new Date().toISOString() : null;
  const approvedBy = autoApprove ? "auto-approved" : null;

  const rows = extraction.line_items.map((item) => [
    new Date().toISOString(),
    extraction.supplier,
    extraction.document_type,
    extraction.invoice_date,
    extraction.delivery_date,
    extraction.invoice_or_order_number,
    extraction.destination_org,
    item.item_code_raw,
    item.item_name_raw,
    item.item_name_normalized,
    item.quantity_ordered,
    item.quantity,
    item.quantity_raw,
    item.unit,
    item.pack_size_raw,
    item.approx_weight,
    item.category,
    item.unit_cost,
    item.line_total,
    item.confidence,
    item.is_fee,
    item.notes,
    photoUrl,
    slackChannel,
    slackMessageTs,
    uploadedBy,
    JSON.stringify(extraction.source_warnings),
    extraction.donor_org,
    extraction.is_donation,
    approvedAt,
    approvedBy,
    null,
    null,
    null,
    null,
    null,
    categoryIsFood(item.category)
  ]);

  const feeRows = extraction.fees.map((fee) => [
    new Date().toISOString(),
    extraction.supplier,
    extraction.document_type,
    extraction.invoice_date,
    extraction.delivery_date,
    extraction.invoice_or_order_number,
    extraction.destination_org,
    null,
    fee.description,
    fee.description,
    null,
    null,
    null,
    "ea",
    null,
    null,
    "unknown",
    null,
    fee.amount,
    1,
    true,
    "fee",
    photoUrl,
    slackChannel,
    slackMessageTs,
    uploadedBy,
    JSON.stringify(extraction.source_warnings),
    extraction.donor_org,
    extraction.is_donation,
    approvedAt,
    approvedBy,
    null,
    null,
    null,
    null,
    null,
    false
  ]);

  const allRows = [...rows, ...feeRows];
  if (!allRows.length) {
    allRows.push([
      new Date().toISOString(),
      extraction.supplier,
      extraction.document_type,
      extraction.invoice_date,
      extraction.delivery_date,
      extraction.invoice_or_order_number,
      extraction.destination_org,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "No line items extracted",
      photoUrl,
      slackChannel,
      slackMessageTs,
      uploadedBy,
      JSON.stringify(extraction.source_warnings),
      extraction.donor_org,
      extraction.is_donation,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null
    ]);
  }

  const sheets = google.sheets({ version: "v4", auth });

  // Dedupe: skip if the Inbound Delivery Log already has rows for this
  // photo_url OR (supplier, invoice_or_order_number). Re-uploads after a
  // Railway restart bypass the in-memory dedupes in index.ts, so this is
  // the durable guard. Update-in-place is not the right move here because a
  // reviewer may have already corrected fields on the existing rows.
  const supIdx = SHEET_HEADERS.indexOf("supplier");
  const invIdx = SHEET_HEADERS.indexOf("invoice_or_order_number");
  const photoIdx = SHEET_HEADERS.indexOf("photo_url");
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.GOOGLE_WORKSHEET_NAME}!A:${indexToColumnLetter(SHEET_HEADERS.length - 1)}`
  });
  const existingRows = existing.data.values ?? [];
  for (let i = 1; i < existingRows.length; i++) {
    const r = existingRows[i];
    const rPhoto = r[photoIdx] ?? "";
    const rSupplier = r[supIdx] ?? "";
    const rInvoice = r[invIdx] ?? "";
    if (rPhoto && photoUrl && rPhoto === photoUrl) {
      console.log(`appendExtractionRows: skipping — photo_url already logged (${photoUrl})`);
      return 0;
    }
    if (
      extraction.supplier !== "unknown" &&
      extraction.invoice_or_order_number &&
      rSupplier === extraction.supplier &&
      rInvoice === extraction.invoice_or_order_number
    ) {
      console.log(`appendExtractionRows: skipping — ${extraction.supplier}/${extraction.invoice_or_order_number} already logged`);
      return 0;
    }
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.GOOGLE_WORKSHEET_NAME}!A:${indexToColumnLetter(SHEET_HEADERS.length - 1)}`,
    valueInputOption: "RAW",
    requestBody: {
      values: allRows
    }
  });

  return allRows.length;
}

// ── In-kind donation intake (web form → one delivery row + one summary row) ──

export interface InKindDonationSubmission {
  submissionId: string;
  donorName: string;
  donorEmail: string;
  donorAnonymous: boolean;
  sendReceipt: boolean;
  isFoodDrive: boolean;
  foodDriveOrg: string | null;
  category: "food" | "non_food";
  approxWeightLb: number | null;
  quantity: number | null;
  unit: string | null;
  notes: string | null;
  submittedBy: string;
}

export async function appendInKindDonationRow(sub: InKindDonationSubmission): Promise<void> {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const displayName = sub.donorAnonymous ? "Anonymous" : sub.donorName;
  const rowCategory = sub.category === "food" ? "unknown" : "non_food";
  const itemName = sub.category === "food" ? "In-kind food donation" : "In-kind non-food donation";
  const row = [
    now,
    "in_kind",
    "in_kind_donation",
    today,
    today,
    sub.submissionId,
    env.TENANT_NAME,
    null,
    itemName,
    itemName,
    null,
    sub.quantity,
    sub.quantity !== null ? String(sub.quantity) : null,
    sub.unit,
    null,
    sub.approxWeightLb,
    rowCategory,
    null,
    null,
    1,
    false,
    sub.notes,
    `donate://${sub.submissionId}`,
    "web-donate",
    sub.submissionId,
    sub.submittedBy,
    JSON.stringify([]),
    sub.foodDriveOrg,
    true,
    now,
    "auto-approved",
    displayName,
    sub.donorEmail,
    sub.donorAnonymous,
    sub.sendReceipt,
    sub.isFoodDrive,
    sub.category === "food"
  ];
  if (row.length !== SHEET_HEADERS.length) {
    throw new Error(`appendInKindDonationRow: row width ${row.length} != SHEET_HEADERS ${SHEET_HEADERS.length}`);
  }
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.GOOGLE_WORKSHEET_NAME}!A:${indexToColumnLetter(SHEET_HEADERS.length - 1)}`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
}

export async function appendInKindSummaryRow(sub: InKindDonationSubmission): Promise<void> {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const row = [
    now,
    today,
    today,
    "in_kind",
    sub.approxWeightLb ?? null,
    "lb",
    sub.submissionId,
    sub.category,
    sub.category === "food",
    0,
    true,
    `donate://${sub.submissionId}`
  ];
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${indexToColumnLetter(SUMMARY_SHEET_HEADERS.length - 1)}`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
}

// ── Inventory Summary sheet (one row per shipment, for Salesforce) ───────────

export const SUMMARY_SHEET_HEADERS = [
  "created_at",
  "invoice_date",
  "delivery_date",
  "supplier",
  "weight_lb",
  "unit",
  "invoice_or_order_number",
  "food_type",
  "is_food",
  "cost",
  "donation",
  "photo_url"
];

const DONATION_SUPPLIERS = new Set<string>(["nw_harvest", "food_lifeline", "grocery_rescue", "hayton_farms", "grand_central", "pacific_northwest_kosher", "rareearth_organics"]);
// kirsop_farm is NOT in the default donation set — Kirsop invoices show real
// prices on every line. They effectively zero out only when an "NFM Growing
// for Good Credit" line fully offsets the total. The Kirsop prompt handles
// that case by setting is_donation=true when the credit line brings
// grand_total to $0, so the per-slip rule drives it.

interface SummaryRollup {
  weight_lb: number | null;
  food_type: string | null;
  is_food: boolean;
  cost: number | null;
  donation: boolean;
}

// Same rule as inboundPoundsFor in src/dashboard.ts — keep in sync.
// Prefer approx_weight (line-total pounds); fall back to quantity when the row
// is priced by weight (unit=lb, grocery-rescue + Weigelt + occasional carusos
// weigh-priced items). Returns null when neither signal exists.
function itemPounds(item: ExtractionResult["line_items"][number]): number | null {
  const aw = typeof item.approx_weight === "number" && Number.isFinite(item.approx_weight) ? item.approx_weight : 0;
  if (aw > 0) return aw;
  if (item.unit === "lb" && typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    return item.quantity;
  }
  return null;
}

// Exported so batched writers (e.g. grocery-rescue-upload) can build the
// same summary row shape that appendSummaryRow produces without going
// through the per-slip append path.
export function rollupExtractionForSummary(extraction: ExtractionResult): SummaryRollup {
  return rollupExtraction(extraction);
}

// Exported for batched writers so they don't have to re-create the auth
// client. Do NOT export `auth` directly — google.sheets(...) binds it once
// and the caller shouldn't need to know that.
export function getSheetsClient(): ReturnType<typeof google.sheets> {
  return google.sheets({ version: "v4", auth });
}

function rollupExtraction(extraction: ExtractionResult): SummaryRollup {
  const nonFeeItems = extraction.line_items.filter((item) => !item.is_fee);

  let totalWeight = 0;
  let hasWeight = false;
  const weightByCategory = new Map<string, number>();
  const categoryOrder: string[] = [];

  for (const item of nonFeeItems) {
    const w = itemPounds(item);
    if (w != null) {
      totalWeight += w;
      hasWeight = true;
      if (item.category) {
        const prev = weightByCategory.get(item.category) ?? 0;
        if (prev === 0) categoryOrder.push(item.category);
        weightByCategory.set(item.category, prev + w);
      }
    }
  }

  let foodType: string | null = null;
  if (weightByCategory.size > 0) {
    let best: string | null = null;
    let bestWeight = -1;
    for (const cat of categoryOrder) {
      const w = weightByCategory.get(cat) ?? 0;
      if (w > bestWeight) {
        best = cat;
        bestWeight = w;
      }
    }
    foodType = best;
  } else if (nonFeeItems.length > 0) {
    foodType = nonFeeItems[0].category ?? null;
  }

  const isFood = nonFeeItems.some((item) => item.category && item.category !== "non_food");

  let cost: number | null = extraction.totals.grand_total ?? null;
  if (cost == null) {
    let summed = 0;
    let any = false;
    for (const item of extraction.line_items) {
      if (typeof item.line_total === "number" && Number.isFinite(item.line_total)) {
        summed += item.line_total;
        any = true;
      }
    }
    for (const fee of extraction.fees) {
      if (typeof fee.amount === "number" && Number.isFinite(fee.amount)) {
        summed += fee.amount;
        any = true;
      }
    }
    if (any) cost = summed;
  }

  return {
    weight_lb: hasWeight ? Number(totalWeight.toFixed(2)) : null,
    food_type: foodType,
    is_food: isFood,
    cost,
    donation: DONATION_SUPPLIERS.has(extraction.supplier) || (extraction.is_donation ?? false)
  };
}

export async function ensureSummarySheetHeader(): Promise<void> {
  await ensureHeader(env.SUMMARY_WORKSHEET_NAME, SUMMARY_SHEET_HEADERS);
}

export async function appendSummaryRow(params: {
  extraction: ExtractionResult;
  photoUrl: string;
}): Promise<void> {
  const { extraction, photoUrl } = params;
  const rollup = rollupExtraction(extraction);

  const row = [
    new Date().toISOString(),
    extraction.invoice_date,
    extraction.delivery_date,
    extraction.supplier,
    rollup.weight_lb,
    "lb",
    extraction.invoice_or_order_number,
    rollup.food_type,
    rollup.is_food,
    rollup.cost,
    rollup.donation,
    photoUrl
  ];

  const sheets = google.sheets({ version: "v4", auth });

  // Dedupe: if a Summary row already exists for this photo_url OR
  // (supplier, invoice_or_order_number), update in place instead of appending.
  // Re-uploads of the same slip after a Railway restart bypass the in-memory
  // dedupes in index.ts, so this is the durable guard.
  const sSupIdx = SUMMARY_SHEET_HEADERS.indexOf("supplier");
  const sInvIdx = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const sPhotoIdx = SUMMARY_SHEET_HEADERS.indexOf("photo_url");
  const supplier = extraction.supplier;
  const invoice = extraction.invoice_or_order_number ?? "";
  const summaryRange = `${env.SUMMARY_WORKSHEET_NAME}!A:${indexToColumnLetter(SUMMARY_SHEET_HEADERS.length - 1)}`;
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: summaryRange
  });
  const allRows = existing.data.values ?? [];
  let matchRowIndex = -1;
  for (let i = 1; i < allRows.length; i++) {
    const r = allRows[i];
    const rSupplier = r[sSupIdx] ?? "";
    const rInvoice = r[sInvIdx] ?? "";
    const rPhoto = r[sPhotoIdx] ?? "";
    if (rPhoto && photoUrl && rPhoto === photoUrl) { matchRowIndex = i + 1; break; }
    if (rSupplier === supplier && rInvoice && invoice && rInvoice === invoice) { matchRowIndex = i + 1; break; }
  }

  const lastCol = indexToColumnLetter(SUMMARY_SHEET_HEADERS.length - 1);
  if (matchRowIndex !== -1) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
      range: `${env.SUMMARY_WORKSHEET_NAME}!A${matchRowIndex}:${lastCol}${matchRowIndex}`,
      valueInputOption: "RAW",
      requestBody: { values: [row] }
    });
    return;
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: summaryRange,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
}

// ── EOD Inventory sheet ───────────────────────────────────────────────────────

export const EOD_SHEET_HEADERS = [
  "recorded_at",
  "date",
  "item_name_raw",
  "item_name_normalized",
  "quantity",
  "quantity_raw",
  "unit",
  "category",
  "notes",
  "confidence",
  "source",
  "slack_channel",
  "slack_message_ts",
  "recorded_by",
  "warnings_json",
  "program_type",
  "approved_at",
  "approved_by",
  "photo_url"
];

const EOD_LAST_COL = String.fromCharCode(64 + EOD_SHEET_HEADERS.length); // A..Z single-letter only; safe up to 26 cols

export async function ensureEodSheetHeader(): Promise<void> {
  await ensureHeader(env.EOD_WORKSHEET_NAME, EOD_SHEET_HEADERS);
}

export async function appendEodRows(params: {
  extraction: EodExtractionResult;
  source: "text" | "voice" | "whiteboard" | "crate_scan";
  slackChannel: string;
  slackMessageTs: string;
  recordedBy: string;
  photoUrl?: string | null;
  autoApprove?: boolean;
}): Promise<number> {
  const { extraction, source, slackChannel, slackMessageTs, recordedBy, photoUrl, autoApprove } = params;
  const now = new Date().toISOString();
  const date = extraction.date ?? new Date().toISOString().slice(0, 10);
  const warningsJson = JSON.stringify(extraction.source_warnings);
  const approvedAt = autoApprove ? now : "";
  const approvedBy = autoApprove ? "auto-approved" : "";
  const photo = photoUrl ?? "";

  const rows = extraction.line_items.map((item) => [
    now,
    date,
    item.item_name_raw,
    item.item_name_normalized,
    item.quantity,
    item.quantity_raw,
    item.unit,
    item.category,
    item.notes,
    item.confidence,
    source,
    slackChannel,
    slackMessageTs,
    recordedBy,
    warningsJson,
    item.program_type ?? "",
    approvedAt,
    approvedBy,
    photo
  ]);

  if (!rows.length) {
    rows.push([now, date, null, null, null, null, null, null, "No items extracted", null, source, slackChannel, slackMessageTs, recordedBy, warningsJson, "", approvedAt, approvedBy, photo]);
  }

  const sheets = google.sheets({ version: "v4", auth });

  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.EOD_WORKSHEET_NAME}!A:${EOD_LAST_COL}`,
    valueInputOption: "RAW",
    requestBody: { values: rows }
  });

  return rows.length;
}

// ── Assistant read/update functions ──────────────────────────────────────────

function indexToColumn(index: number): string {
  let col = "";
  let n = index;
  do {
    col = String.fromCharCode(65 + (n % 26)) + col;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return col;
}

function normalizeProgramType(v: unknown): ProgramType | null {
  if (v == null || v === "") return null;
  const s = String(v).trim().toLowerCase();
  if (s === "home_delivery" || s === "in_person_shopping" || s === "pre_made_bags" || s === "unknown") {
    return s as ProgramType;
  }
  return null;
}

export async function readEodRows(params: { date?: string; limit?: number }): Promise<EodSheetRow[]> {
  const { date, limit = 50 } = params;
  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID, range: `${env.EOD_WORKSHEET_NAME}!A:${EOD_LAST_COL}` });
  const rows = (res.data.values ?? []).slice(1);
  const mapped: EodSheetRow[] = rows.map((r, i) => ({
    rowIndex: i + 2,
    recorded_at: r[0] ?? "",
    date: r[1] ?? "",
    item_name_raw: r[2] ?? null,
    item_name_normalized: r[3] ?? null,
    quantity: r[4] ?? null,
    quantity_raw: r[5] ?? null,
    unit: r[6] ?? null,
    category: r[7] ?? null,
    notes: r[8] ?? null,
    confidence: r[9] ?? null,
    source: r[10] ?? null,
    slack_channel: r[11] ?? null,
    slack_message_ts: r[12] ?? null,
    recorded_by: r[13] ?? null,
    warnings_json: r[14] ?? null,
    program_type: normalizeProgramType(r[15]),
    approved_at: r[16] || null,
    approved_by: r[17] || null,
    photo_url: r[18] || null
  }));
  const filtered = date ? mapped.filter((r) => r.date === date) : mapped;
  return filtered.slice(-limit);
}

export async function readDeliveryRows(params: { date?: string; supplier?: string; limit?: number }): Promise<DeliverySheetRow[]> {
  const { date, supplier, limit = 50 } = params;
  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID, range: `${env.GOOGLE_WORKSHEET_NAME}!A:${indexToColumnLetter(SHEET_HEADERS.length - 1)}` });
  const rows = (res.data.values ?? []).slice(1);
  const h = (name: string) => SHEET_HEADERS.indexOf(name);
  const idxCreated = h("created_at");
  const idxSupplier = h("supplier");
  const idxDocType = h("document_type");
  const idxInvoiceDate = h("invoice_date");
  const idxDelivery = h("delivery_date");
  const idxInv = h("invoice_or_order_number");
  const idxDest = h("destination_org");
  const idxItemCode = h("item_code_raw");
  const idxItemName = h("item_name_raw");
  const idxItemNorm = h("item_name_normalized");
  const idxQtyOrd = h("quantity_ordered");
  const idxQty = h("quantity");
  const idxQtyRaw = h("quantity_raw");
  const idxUnit = h("unit");
  const idxPack = h("pack_size_raw");
  const idxWeight = h("approx_weight");
  const idxCat = h("category");
  const idxCost = h("unit_cost");
  const idxTotal = h("line_total");
  const idxConf = h("confidence");
  const idxFee = h("is_fee");
  const idxNotes = h("notes");
  const idxPhoto = h("photo_url");
  const idxChannel = h("slack_channel");
  const idxTs = h("slack_message_ts");
  const idxUploader = h("uploaded_by");
  const idxWarn = h("warnings_json");
  const idxDonor = h("donor_org");
  const idxDonation = h("is_donation");
  const idxAppAt = h("approved_at");
  const idxAppBy = h("approved_by");
  const idxDonorName = h("donor_name");
  const idxDonorEmail = h("donor_email");
  const idxDonorAnon = h("donor_anonymous");
  const idxSendReceipt = h("send_receipt");
  const idxFoodDrive = h("is_food_drive");
  const idxIsFood = h("is_food");
  const mapped: DeliverySheetRow[] = rows.map((r, i) => ({
    rowIndex: i + 2,
    created_at: r[idxCreated] ?? "",
    supplier: r[idxSupplier] ?? "",
    document_type: r[idxDocType] ?? "",
    invoice_date: r[idxInvoiceDate] ?? null,
    delivery_date: r[idxDelivery] ?? null,
    invoice_or_order_number: r[idxInv] ?? null,
    destination_org: r[idxDest] ?? null,
    item_code_raw: r[idxItemCode] ?? null,
    item_name_raw: r[idxItemName] ?? null,
    item_name_normalized: r[idxItemNorm] ?? null,
    quantity_ordered: r[idxQtyOrd] ?? null,
    quantity: r[idxQty] ?? null,
    quantity_raw: r[idxQtyRaw] ?? null,
    unit: r[idxUnit] ?? null,
    pack_size_raw: r[idxPack] ?? null,
    approx_weight: r[idxWeight] ?? null,
    category: r[idxCat] ?? null,
    unit_cost: r[idxCost] ?? null,
    line_total: r[idxTotal] ?? null,
    confidence: r[idxConf] ?? null,
    is_fee: r[idxFee] ?? null,
    notes: r[idxNotes] ?? null,
    photo_url: r[idxPhoto] ?? null,
    slack_channel: r[idxChannel] ?? null,
    slack_message_ts: r[idxTs] ?? null,
    uploaded_by: r[idxUploader] ?? null,
    warnings_json: r[idxWarn] ?? null,
    donor_org: r[idxDonor] ?? null,
    is_donation: r[idxDonation] ?? null,
    approved_at: r[idxAppAt] ?? null,
    approved_by: r[idxAppBy] ?? null,
    donor_name: r[idxDonorName] ?? null,
    donor_email: r[idxDonorEmail] ?? null,
    donor_anonymous: r[idxDonorAnon] ?? null,
    send_receipt: r[idxSendReceipt] ?? null,
    is_food_drive: r[idxFoodDrive] ?? null,
    is_food: r[idxIsFood] ?? null
  }));
  const filtered = mapped.filter((r) => {
    if (date && r.delivery_date !== date) return false;
    if (supplier && r.supplier !== supplier) return false;
    return true;
  });
  return filtered.slice(-limit);
}

// ── Corrections Log (every human edit appends one row) ──────────────────────

export const CORRECTIONS_LOG_HEADERS = [
  "timestamp",
  "user",
  "slip_key",
  "sheet",
  "row_index",
  "field",
  "old_value",
  "new_value",
  "reason"
];

export async function ensureCorrectionsLogHeader(): Promise<void> {
  await ensureHeader(env.CORRECTIONS_LOG_WORKSHEET_NAME, CORRECTIONS_LOG_HEADERS);
}

export async function ensureExtractionTracesHeader(): Promise<void> {
  await ensureHeader(env.EXTRACTION_TRACES_WORKSHEET_NAME, TRACE_SHEET_HEADERS);
}

// ── Processed Emails (inbound email intake audit + dedup) ───────────────────
//
// One row per attachment processed by POST /api/inbound-email. Doubles as the
// persistent dedup key: findProcessedEmailByMessageId scans this tab so a
// re-delivered email (Cloudflare/Postmark retry, forwarding loop) short-circuits
// before it hits the extraction pipeline again. The `result` column encodes
// terminal state so a reviewer can grep the tab for failures without joining
// to the delivery log.

export const PROCESSED_EMAILS_HEADERS = [
  "received_at",
  "message_id",
  "from",
  "subject",
  "attachment_filename",
  "attachment_sha256",
  "result",
  "supplier",
  "invoice_or_order_number",
  "rows_added",
  "photo_url",
  "error"
];

export type ProcessedEmailResult =
  | "processed"
  | "dedup_message_id"
  | "dedup_content_hash"
  | "dedup_sheet"
  | "extraction_failed"
  | "unsupported_mime";

export interface ProcessedEmailLogEntry {
  receivedAt: string;
  messageId: string;
  from: string;
  subject: string;
  attachmentFilename: string;
  attachmentSha256: string;
  result: ProcessedEmailResult;
  supplier: string | null;
  invoiceOrOrderNumber: string | null;
  rowsAdded: number;
  photoUrl: string | null;
  error: string | null;
}

export async function ensureProcessedEmailsHeader(): Promise<void> {
  await ensureHeader(env.PROCESSED_EMAILS_WORKSHEET_NAME, PROCESSED_EMAILS_HEADERS);
}

export async function appendProcessedEmailRow(entry: ProcessedEmailLogEntry): Promise<void> {
  await ensureProcessedEmailsHeader();
  const row = [
    entry.receivedAt,
    entry.messageId,
    entry.from,
    entry.subject,
    entry.attachmentFilename,
    entry.attachmentSha256,
    entry.result,
    entry.supplier ?? "",
    entry.invoiceOrOrderNumber ?? "",
    entry.rowsAdded,
    entry.photoUrl ?? "",
    entry.error ?? ""
  ];
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.PROCESSED_EMAILS_WORKSHEET_NAME}!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
}

// Full-tab read for the heartbeat cron. The tab is small (dozens of rows/day)
// so a full scan once a day is cheap; if it ever gets huge, switch to a
// bounded range read.
export async function readProcessedEmails(): Promise<ProcessedEmailLogEntry[]> {
  await ensureProcessedEmailsHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.PROCESSED_EMAILS_WORKSHEET_NAME}!A:L`
  });
  const rows = resp.data.values ?? [];
  const out: ProcessedEmailLogEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    out.push({
      receivedAt: String(r[0] ?? ""),
      messageId: String(r[1] ?? ""),
      from: String(r[2] ?? ""),
      subject: String(r[3] ?? ""),
      attachmentFilename: String(r[4] ?? ""),
      attachmentSha256: String(r[5] ?? ""),
      result: (String(r[6] ?? "processed")) as ProcessedEmailResult,
      supplier: r[7] ? String(r[7]) : null,
      invoiceOrOrderNumber: r[8] ? String(r[8]) : null,
      rowsAdded: Number(r[9] ?? 0),
      photoUrl: r[10] ? String(r[10]) : null,
      error: r[11] ? String(r[11]) : null
    });
  }
  return out;
}

// Scans the tab bottom-up so the most recent processed row wins if a message
// was ever logged more than once (should not happen, but the tab is our only
// source of truth). Returns null if unseen.
export async function findProcessedEmailByMessageId(messageId: string): Promise<ProcessedEmailLogEntry | null> {
  if (!messageId) return null;
  await ensureProcessedEmailsHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.PROCESSED_EMAILS_WORKSHEET_NAME}!A:L`
  });
  const rows = resp.data.values ?? [];
  for (let i = rows.length - 1; i >= 1; i--) {
    const r = rows[i];
    if (r?.[1] === messageId) {
      return {
        receivedAt: String(r[0] ?? ""),
        messageId: String(r[1] ?? ""),
        from: String(r[2] ?? ""),
        subject: String(r[3] ?? ""),
        attachmentFilename: String(r[4] ?? ""),
        attachmentSha256: String(r[5] ?? ""),
        result: (String(r[6] ?? "processed")) as ProcessedEmailResult,
        supplier: r[7] ? String(r[7]) : null,
        invoiceOrOrderNumber: r[8] ? String(r[8]) : null,
        rowsAdded: Number(r[9] ?? 0),
        photoUrl: r[10] ? String(r[10]) : null,
        error: r[11] ? String(r[11]) : null
      };
    }
  }
  return null;
}

// ── Suppliers (reviewer-added) ───────────────────────────────────────────────
//
// The static `SUPPLIER_OPTIONS` list in `review.ts` is the seed set — the
// canonical set of suppliers we've written extraction prompts for. This tab
// is the *extension* mechanism reviewers reach for when a slip shows up from
// a supplier not in the seed set (e.g. a new farm). Rows land here, the
// review dropdown unions them with the seed set, and `is_donation` on the
// current slip is written at add-time.
//
// We intentionally do NOT plumb dynamic suppliers into `extraction.ts`'s zod
// enum — new-supplier slips still come out of extraction as `unknown` and a
// reviewer flips them via the dropdown. That's the trigger that
// backpopulates `is_donation` from `default_is_donation`.

export const SUPPLIERS_HEADERS = [
  "created_at",
  "supplier_key",
  "display_name",
  "default_is_donation",
  "created_by"
];

export interface SupplierRow {
  supplier_key: string;
  display_name: string;
  default_is_donation: boolean;
  created_by: string;
  created_at: string;
}

export async function ensureSuppliersHeader(): Promise<void> {
  await ensureHeader(env.SUPPLIERS_WORKSHEET_NAME, SUPPLIERS_HEADERS);
}

// "Present Tense Farms" -> "present_tense_farms". Matches the shape of the
// hardcoded seed keys (all lowercase snake_case).
export function slugifySupplierName(displayName: string): string {
  return displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export async function readSuppliers(): Promise<SupplierRow[]> {
  await ensureSuppliersHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUPPLIERS_WORKSHEET_NAME}!A2:E`
  });
  const rows = resp.data.values ?? [];
  const out: SupplierRow[] = [];
  for (const r of rows) {
    if (!r || !r[1]) continue;
    out.push({
      created_at: String(r[0] ?? ""),
      supplier_key: String(r[1] ?? ""),
      display_name: String(r[2] ?? ""),
      default_is_donation: /^(true|1|yes)$/i.test(String(r[3] ?? "")),
      created_by: String(r[4] ?? "")
    });
  }
  return out;
}

export async function appendSupplier(params: {
  displayName: string;
  defaultIsDonation: boolean;
  createdBy: string;
}): Promise<{ supplier: SupplierRow; duplicate: boolean }> {
  await ensureSuppliersHeader();
  const displayName = params.displayName.trim();
  if (!displayName) throw new Error("display name required");
  const key = slugifySupplierName(displayName);
  if (!key) throw new Error("display name has no alphanumeric characters");

  const existing = await readSuppliers();
  const dup = existing.find((s) => s.supplier_key === key);
  if (dup) return { supplier: dup, duplicate: true };

  const createdAt = new Date().toISOString();
  const row = [
    createdAt,
    key,
    displayName,
    params.defaultIsDonation ? "true" : "false",
    params.createdBy
  ];
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUPPLIERS_WORKSHEET_NAME}!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
  return {
    supplier: {
      created_at: createdAt,
      supplier_key: key,
      display_name: displayName,
      default_is_donation: params.defaultIsDonation,
      created_by: params.createdBy
    },
    duplicate: false
  };
}

// ── Prompt Suggestions ──────────────────────────────────────────────────────

export const PROMPT_SUGGESTIONS_HEADERS = [
  "created_at",
  "submitted_by",
  "supplier",
  "slip_photo_url",
  "suggestion_text",
  "status",
  "resolved_at",
  "resolved_by",
  "resolution_notes"
];

export async function ensurePromptSuggestionsHeader(): Promise<void> {
  await ensureHeader(env.PROMPT_SUGGESTIONS_WORKSHEET_NAME, PROMPT_SUGGESTIONS_HEADERS);
}

export async function appendPromptSuggestion(params: {
  submittedBy: string;
  supplier: string;
  slipPhotoUrl: string | null;
  suggestionText: string;
}): Promise<{ rowIndex: number; createdAt: string }> {
  await ensurePromptSuggestionsHeader();
  const createdAt = new Date().toISOString();
  const row = [
    createdAt,
    params.submittedBy,
    params.supplier,
    params.slipPhotoUrl ?? "",
    params.suggestionText,
    "pending",
    "",
    "",
    ""
  ];
  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.PROMPT_SUGGESTIONS_WORKSHEET_NAME}!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
  // updatedRange looks like `'Prompt Suggestions'!A17:I17` — pull the row number.
  const updatedRange = res.data.updates?.updatedRange ?? "";
  const rowMatch = updatedRange.match(/!\D+(\d+):/);
  const rowIndex = rowMatch ? parseInt(rowMatch[1], 10) : -1;
  return { rowIndex, createdAt };
}

export async function readPromptSuggestions(params?: {
  status?: PromptSuggestionStatus;
  limit?: number;
}): Promise<PromptSuggestionRow[]> {
  await ensurePromptSuggestionsHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.PROMPT_SUGGESTIONS_WORKSHEET_NAME}!A2:I`
  });
  const rows = res.data.values ?? [];
  const parsed: PromptSuggestionRow[] = rows.map((r, i) => ({
    rowIndex: i + 2,
    created_at: r[0] ?? "",
    submitted_by: r[1] ?? "",
    supplier: r[2] ?? "",
    slip_photo_url: r[3] || null,
    suggestion_text: r[4] ?? "",
    status: (r[5] as PromptSuggestionStatus) || "pending",
    resolved_at: r[6] || null,
    resolved_by: r[7] || null,
    resolution_notes: r[8] || null
  }));
  const filtered = params?.status ? parsed.filter((s) => s.status === params.status) : parsed;
  const sorted = filtered.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  return params?.limit ? sorted.slice(0, params.limit) : sorted;
}

export async function updatePromptSuggestionStatus(params: {
  rowIndex: number;
  status: PromptSuggestionStatus;
  resolvedBy: string;
  notes: string | null;
}): Promise<void> {
  const { rowIndex, status, resolvedBy, notes } = params;
  const statusCol = indexToColumn(PROMPT_SUGGESTIONS_HEADERS.indexOf("status"));
  const resolvedAtCol = indexToColumn(PROMPT_SUGGESTIONS_HEADERS.indexOf("resolved_at"));
  const resolvedByCol = indexToColumn(PROMPT_SUGGESTIONS_HEADERS.indexOf("resolved_by"));
  const notesCol = indexToColumn(PROMPT_SUGGESTIONS_HEADERS.indexOf("resolution_notes"));
  const now = new Date().toISOString();
  const sheets = google.sheets({ version: "v4", auth });
  const tab = env.PROMPT_SUGGESTIONS_WORKSHEET_NAME;
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "RAW",
      data: [
        { range: `${tab}!${statusCol}${rowIndex}`, values: [[status]] },
        { range: `${tab}!${resolvedAtCol}${rowIndex}`, values: [[now]] },
        { range: `${tab}!${resolvedByCol}${rowIndex}`, values: [[resolvedBy]] },
        { range: `${tab}!${notesCol}${rowIndex}`, values: [[notes ?? ""]] }
      ]
    }
  });
}

export interface CorrectionEntry {
  user: string;
  slipKey: string;
  sheet: string;
  rowIndex: number;
  field: string;
  oldValue: string | number | boolean | null;
  newValue: string | number | boolean | null;
  reason: string | null;
}

export async function appendCorrectionRow(entry: CorrectionEntry): Promise<void> {
  await appendCorrectionRows([entry]);
}

// Batched corrections append — one Sheets API write for N entries. Keeps
// slip-level edits under the write-per-minute quota.
export async function appendCorrectionRows(entries: CorrectionEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await ensureCorrectionsLogHeader();
  const now = new Date().toISOString();
  const values = entries.map((e) => [
    now,
    e.user,
    e.slipKey,
    e.sheet,
    e.rowIndex,
    e.field,
    e.oldValue == null ? "" : String(e.oldValue),
    e.newValue == null ? "" : String(e.newValue),
    e.reason ?? ""
  ]);
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.CORRECTIONS_LOG_WORKSHEET_NAME}!A:I`,
    valueInputOption: "RAW",
    requestBody: { values }
  });
}

// ── Slip-level helpers (a "slip" = all inbound rows sharing one photo_url) ───

export interface SlipSummary {
  slipKey: string; // photo_url
  supplier: string;
  document_type: string;
  invoice_date: string | null;
  delivery_date: string | null;
  invoice_or_order_number: string | null;
  destination_org: string | null;
  donor_org: string | null;
  is_donation: string | null;
  created_at: string;
  photo_url: string;
  rowCount: number;
  rowIndexes: number[];
  minConfidence: number | null;
  totalPounds: number | null;
  approved: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  uploaded_by: string | null;
  flaggedForReview: boolean;
}

export function rescueDedupeKey(supplier: string | null, donorOrg: string | null, deliveryDate: string | null): string | null {
  if (!supplier || !donorOrg || !deliveryDate) return null;
  // Accept both the new supplier slug and the legacy value so historical rows
  // still contribute to the in-memory dedupe set until the backfill lands.
  if (supplier !== "grocery_rescue" && supplier !== "food_lifeline") return null;
  const donor = donorOrg.trim().toLowerCase().replace(/\s+/g, " ");
  if (!donor) return null;
  return `grocery_rescue:${donor}:${deliveryDate}`;
}

export async function readRescueDedupeKeys(): Promise<Set<string>> {
  const rows = await readDeliveryRows({ limit: 100000 });
  const keys = new Set<string>();
  for (const r of rows) {
    const k = rescueDedupeKey(r.supplier, r.donor_org, r.delivery_date);
    if (k) keys.add(k);
  }
  return keys;
}

export function groupSlips(rows: DeliverySheetRow[]): SlipSummary[] {
  const byKey = new Map<string, DeliverySheetRow[]>();
  for (const r of rows) {
    const key = r.photo_url ?? "";
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(r);
  }
  const summaries: SlipSummary[] = [];
  for (const [key, group] of byKey) {
    const first = group[0];
    let minConf: number | null = null;
    let allApproved = true;
    let approvedAt: string | null = null;
    let approvedBy: string | null = null;
    let flaggedForReview = false;
    let totalPounds: number | null = null;
    for (const r of group) {
      const c = r.confidence ? parseFloat(r.confidence) : NaN;
      if (Number.isFinite(c)) {
        if (minConf === null || c < minConf) minConf = c;
      }
      const w = r.approx_weight ? parseFloat(r.approx_weight) : NaN;
      if (Number.isFinite(w)) totalPounds = (totalPounds ?? 0) + w;
      if (!r.approved_at) {
        allApproved = false;
      } else {
        approvedAt = r.approved_at;
        approvedBy = r.approved_by;
      }
      if (r.warnings_json && r.warnings_json.includes("possible duplicate")) {
        flaggedForReview = true;
      }
    }
    summaries.push({
      slipKey: key,
      supplier: first.supplier,
      document_type: first.document_type,
      invoice_date: first.invoice_date,
      delivery_date: first.delivery_date,
      invoice_or_order_number: first.invoice_or_order_number,
      destination_org: first.destination_org,
      donor_org: first.donor_org,
      is_donation: first.is_donation,
      created_at: first.created_at,
      photo_url: key,
      rowCount: group.length,
      rowIndexes: group.map((r) => r.rowIndex),
      minConfidence: minConf,
      totalPounds,
      approved: allApproved && group.length > 0,
      approvedAt,
      approvedBy,
      uploaded_by: first.uploaded_by,
      flaggedForReview
    });
  }
  summaries.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  return summaries;
}

export function slipNeedsReview(slip: SlipSummary, threshold: number): boolean {
  if (slip.approved) return false;
  if (slip.minConfidence !== null && slip.minConfidence < threshold) return true;
  return !slip.approved;
}

export async function stampSlipApproval(params: {
  slipKey: string;
  rowIndexes: number[];
  approvedBy: string;
}): Promise<void> {
  const { slipKey, rowIndexes, approvedBy } = params;
  void slipKey;
  const approvedAtCol = indexToColumn(SHEET_HEADERS.indexOf("approved_at"));
  const approvedByCol = indexToColumn(SHEET_HEADERS.indexOf("approved_by"));
  const now = new Date().toISOString();
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "RAW",
      data: rowIndexes.flatMap((rowIndex) => [
        { range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedAtCol}${rowIndex}`, values: [[now]] },
        { range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedByCol}${rowIndex}`, values: [[approvedBy]] }
      ])
    }
  });
}

// "Not an invoice" rejection. Marks every row on the slip as is_fee=TRUE
// (current void marker — the aggregate/dashboard filter already excludes
// those), stamps approved_at/approved_by so the slip leaves the review
// queue, prepends a `[REJECTED: <reason>]` fragment to notes so the
// provenance is readable in the sheet, and removes the slip's Inventory
// Summary row entirely (not just recomputed — a rejected slip should not
// appear in Summary at all). Returns whether a Summary row was deleted.
export const REJECTED_APPROVED_BY = "reviewer-rejected-not-invoice";

export async function rejectSlip(params: {
  slipKey: string;
  rows: DeliverySheetRow[];
  reason: string;
  rejectedBy: string;
}): Promise<{ summaryDeleted: boolean }> {
  const { slipKey, rows, reason, rejectedBy } = params;
  void slipKey;
  if (rows.length === 0) throw new Error("rejectSlip: no rows");
  const trimmedReason = reason.trim() || "not an invoice";
  const fragment = `[REJECTED: ${trimmedReason.replace(/\s+/g, " ")}]`;
  const now = new Date().toISOString();
  const approvedAtCol = indexToColumn(SHEET_HEADERS.indexOf("approved_at"));
  const approvedByCol = indexToColumn(SHEET_HEADERS.indexOf("approved_by"));
  const isFeeCol = indexToColumn(SHEET_HEADERS.indexOf("is_fee"));
  const notesCol = indexToColumn(SHEET_HEADERS.indexOf("notes"));
  const sheets = google.sheets({ version: "v4", auth });

  const data: { range: string; values: string[][] }[] = [];
  for (const r of rows) {
    const prevNotes = (r.notes ?? "").trim();
    const nextNotes = prevNotes.startsWith(fragment) ? prevNotes : (prevNotes ? `${fragment} ${prevNotes}` : fragment);
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedAtCol}${r.rowIndex}`, values: [[now]] });
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedByCol}${r.rowIndex}`, values: [[`${REJECTED_APPROVED_BY} · ${rejectedBy}`]] });
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${isFeeCol}${r.rowIndex}`, values: [["TRUE"]] });
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${notesCol}${r.rowIndex}`, values: [[nextNotes]] });
  }
  const CHUNK = 100;
  for (let i = 0; i < data.length; i += CHUNK) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
      requestBody: { valueInputOption: "RAW", data: data.slice(i, i + CHUNK) }
    });
  }

  const summaryDeleted = await deleteSummaryRowForSlip({
    supplier: rows[0].supplier,
    invoice: rows[0].invoice_or_order_number ?? "",
    photoUrl: rows[0].photo_url ?? ""
  });
  return { summaryDeleted };
}

// Undo a previous rejectSlip(): clears is_fee back to blank, clears
// approved_at/approved_by (so the slip lands back in the review queue if
// its confidence was low), and strips the "[REJECTED: <reason>]" fragment
// from the head of each row's notes. The caller is expected to run
// recomputeSummaryForSlip() afterwards so Inventory Summary comes back.
export async function unrejectSlip(params: {
  slipKey: string;
  rows: DeliverySheetRow[];
}): Promise<{ rowsAffected: number }> {
  const { slipKey, rows } = params;
  void slipKey;
  if (rows.length === 0) throw new Error("unrejectSlip: no rows");
  const approvedAtCol = indexToColumn(SHEET_HEADERS.indexOf("approved_at"));
  const approvedByCol = indexToColumn(SHEET_HEADERS.indexOf("approved_by"));
  const isFeeCol = indexToColumn(SHEET_HEADERS.indexOf("is_fee"));
  const notesCol = indexToColumn(SHEET_HEADERS.indexOf("notes"));
  const sheets = google.sheets({ version: "v4", auth });

  const data: { range: string; values: string[][] }[] = [];
  for (const r of rows) {
    const prevNotes = r.notes ?? "";
    // Drop a leading `[REJECTED: ...] ` fragment if present. Conservative
    // regex so it only strips fragments we wrote — matches the exact
    // `[REJECTED: <free text up to the next ]>] ` shape, no multiline.
    const nextNotes = prevNotes.replace(/^\[REJECTED:[^\]]*\]\s*/, "");
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedAtCol}${r.rowIndex}`, values: [[""]] });
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedByCol}${r.rowIndex}`, values: [[""]] });
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${isFeeCol}${r.rowIndex}`, values: [[""]] });
    data.push({ range: `${env.GOOGLE_WORKSHEET_NAME}!${notesCol}${r.rowIndex}`, values: [[nextNotes]] });
  }
  const CHUNK = 100;
  for (let i = 0; i < data.length; i += CHUNK) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
      requestBody: { valueInputOption: "RAW", data: data.slice(i, i + CHUNK) }
    });
  }
  return { rowsAffected: rows.length };
}

// Remove the Inventory Summary row that matches a slip, if present. Finds
// it by photo_url first, then (supplier, invoice_or_order_number). Returns
// true if a row was deleted.
export async function deleteSummaryRowForSlip(params: {
  supplier: string;
  invoice: string;
  photoUrl: string;
}): Promise<boolean> {
  const { supplier, invoice, photoUrl } = params;
  const sheets = google.sheets({ version: "v4", auth });
  const lastSumCol = indexToColumnLetter(SUMMARY_SHEET_HEADERS.length - 1);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastSumCol}`
  });
  const allRows = res.data.values ?? [];
  const sSupIdx = SUMMARY_SHEET_HEADERS.indexOf("supplier");
  const sInvIdx = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const sPhotoIdx = SUMMARY_SHEET_HEADERS.indexOf("photo_url");
  let matchRowIndex = -1;
  for (let i = 1; i < allRows.length; i++) {
    const row = allRows[i];
    const rSupplier = row[sSupIdx] ?? "";
    const rInvoice = row[sInvIdx] ?? "";
    const rPhoto = row[sPhotoIdx] ?? "";
    if (rPhoto && photoUrl && rPhoto === photoUrl) { matchRowIndex = i + 1; break; }
    if (rSupplier === supplier && rInvoice && invoice && rInvoice === invoice) { matchRowIndex = i + 1; break; }
  }
  if (matchRowIndex === -1) return false;

  // Need the sheet gid for deleteDimension. Look up by title.
  const meta = await sheets.spreadsheets.get({ spreadsheetId: env.GOOGLE_SPREADSHEET_ID, fields: "sheets(properties(sheetId,title))" });
  const sheetMeta = (meta.data.sheets ?? []).find((s) => s.properties?.title === env.SUMMARY_WORKSHEET_NAME);
  const sheetId = sheetMeta?.properties?.sheetId;
  if (sheetId === undefined || sheetId === null) {
    throw new Error(`deleteSummaryRowForSlip: no sheetId for tab ${env.SUMMARY_WORKSHEET_NAME}`);
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      requests: [{
        deleteDimension: {
          range: { sheetId, dimension: "ROWS", startIndex: matchRowIndex - 1, endIndex: matchRowIndex }
        }
      }]
    }
  });
  return true;
}

export interface EodSlipSummary {
  slipKey: string; // "<channel>:<messageTs>"
  slackChannel: string;
  slackMessageTs: string;
  source: string; // whiteboard | text | voice
  date: string | null;
  program_type: string | null;
  recorded_by: string | null;
  recorded_at: string;
  photo_url: string | null;
  rowCount: number;
  rowIndexes: number[];
  minConfidence: number | null;
  approved: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
}

export function eodSlipKey(row: EodSheetRow): string | null {
  if (!row.slack_channel || !row.slack_message_ts) return null;
  return `${row.slack_channel}:${row.slack_message_ts}`;
}

export function groupEodSlips(rows: EodSheetRow[]): EodSlipSummary[] {
  const byKey = new Map<string, EodSheetRow[]>();
  for (const r of rows) {
    const key = eodSlipKey(r);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(r);
  }
  const summaries: EodSlipSummary[] = [];
  for (const [key, group] of byKey) {
    const first = group[0];
    let minConf: number | null = null;
    let allApproved = true;
    let approvedAt: string | null = null;
    let approvedBy: string | null = null;
    let photoUrl: string | null = null;
    let programType: string | null = null;
    for (const r of group) {
      const c = r.confidence ? parseFloat(r.confidence) : NaN;
      if (Number.isFinite(c)) {
        if (minConf === null || c < minConf) minConf = c;
      }
      if (!r.approved_at) {
        allApproved = false;
      } else {
        approvedAt = r.approved_at;
        approvedBy = r.approved_by;
      }
      if (!photoUrl && r.photo_url) photoUrl = r.photo_url;
      if (!programType && r.program_type) programType = r.program_type;
    }
    summaries.push({
      slipKey: key,
      slackChannel: first.slack_channel ?? "",
      slackMessageTs: first.slack_message_ts ?? "",
      source: first.source ?? "unknown",
      date: first.date || null,
      program_type: programType,
      recorded_by: first.recorded_by,
      recorded_at: first.recorded_at,
      photo_url: photoUrl,
      rowCount: group.length,
      rowIndexes: group.map((r) => r.rowIndex),
      minConfidence: minConf,
      approved: allApproved && group.length > 0,
      approvedAt,
      approvedBy
    });
  }
  summaries.sort((a, b) => (b.recorded_at ?? "").localeCompare(a.recorded_at ?? ""));
  return summaries;
}

export async function stampEodApproval(params: {
  rowIndexes: number[];
  approvedBy: string;
}): Promise<void> {
  const { rowIndexes, approvedBy } = params;
  const approvedAtCol = indexToColumn(EOD_SHEET_HEADERS.indexOf("approved_at"));
  const approvedByCol = indexToColumn(EOD_SHEET_HEADERS.indexOf("approved_by"));
  const now = new Date().toISOString();
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "RAW",
      data: rowIndexes.flatMap((rowIndex) => [
        { range: `${env.EOD_WORKSHEET_NAME}!${approvedAtCol}${rowIndex}`, values: [[now]] },
        { range: `${env.EOD_WORKSHEET_NAME}!${approvedByCol}${rowIndex}`, values: [[approvedBy]] }
      ])
    }
  });
}

export async function clearEodApproval(rowIndexes: number[]): Promise<void> {
  const approvedAtCol = indexToColumn(EOD_SHEET_HEADERS.indexOf("approved_at"));
  const approvedByCol = indexToColumn(EOD_SHEET_HEADERS.indexOf("approved_by"));
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "RAW",
      data: rowIndexes.flatMap((rowIndex) => [
        { range: `${env.EOD_WORKSHEET_NAME}!${approvedAtCol}${rowIndex}`, values: [[""]] },
        { range: `${env.EOD_WORKSHEET_NAME}!${approvedByCol}${rowIndex}`, values: [[""]] }
      ])
    }
  });
}

export async function clearSlipApproval(rowIndexes: number[]): Promise<void> {
  const approvedAtCol = indexToColumn(SHEET_HEADERS.indexOf("approved_at"));
  const approvedByCol = indexToColumn(SHEET_HEADERS.indexOf("approved_by"));
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "RAW",
      data: rowIndexes.flatMap((rowIndex) => [
        { range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedAtCol}${rowIndex}`, values: [[""]] },
        { range: `${env.GOOGLE_WORKSHEET_NAME}!${approvedByCol}${rowIndex}`, values: [[""]] }
      ])
    }
  });
}

// ── Rerun Inventory Summary rollup for a single slip ────────────────────────

// Reconstruct the synthetic ExtractionResult that a Summary rebuild uses
// from the slip's Inbound rows. Factored out so the resync-drift script can
// mirror the exact shape that recomputeSummaryForSlip would write without
// actually writing.
export function buildSyntheticExtractionFromRows(slipRows: DeliverySheetRow[]): ExtractionResult {
  if (slipRows.length === 0) throw new Error("buildSyntheticExtractionFromRows: no rows");
  const first = slipRows[0];
  const lineItems = slipRows.filter((r) => !isFeeFlag(r.is_fee)).map(rowToLineItemForSummary);
  const fees = slipRows.filter((r) => isFeeFlag(r.is_fee)).map(rowToFeeItemForSummary);
  const totals: ExtractionResult["totals"] = { subtotal: null, tax: null, grand_total: null, total_weight_lb: null };
  return {
    document_type: (first.document_type as ExtractionResult["document_type"]) ?? "unknown",
    supplier: (first.supplier as ExtractionResult["supplier"]) ?? "unknown",
    invoice_date: first.invoice_date,
    delivery_date: first.delivery_date,
    invoice_or_order_number: first.invoice_or_order_number,
    destination_org: first.destination_org,
    donor_org: first.donor_org,
    is_donation: parseBoolNullable(first.is_donation),
    line_items: lineItems,
    fees,
    totals,
    source_warnings: []
  };
}

export async function recomputeSummaryForSlip(slipRows: DeliverySheetRow[]): Promise<void> {
  if (slipRows.length === 0) return;
  const first = slipRows[0];
  const supplier = first.supplier;
  const invoice = first.invoice_or_order_number ?? "";
  const photoUrl = first.photo_url ?? "";
  const extraction = buildSyntheticExtractionFromRows(slipRows);

  const sheets = google.sheets({ version: "v4", auth });
  const lastSumCol = indexToColumnLetter(SUMMARY_SHEET_HEADERS.length - 1);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A:${lastSumCol}`
  });
  const allRows = res.data.values ?? [];
  const sSupIdx = SUMMARY_SHEET_HEADERS.indexOf("supplier");
  const sInvIdx = SUMMARY_SHEET_HEADERS.indexOf("invoice_or_order_number");
  const sPhotoIdx = SUMMARY_SHEET_HEADERS.indexOf("photo_url");
  let matchRowIndex = -1;
  for (let i = 1; i < allRows.length; i++) {
    const row = allRows[i];
    const rSupplier = row[sSupIdx] ?? "";
    const rInvoice = row[sInvIdx] ?? "";
    const rPhoto = row[sPhotoIdx] ?? "";
    if (rPhoto && photoUrl && rPhoto === photoUrl) { matchRowIndex = i + 1; break; }
    if (rSupplier === supplier && rInvoice && invoice && rInvoice === invoice) { matchRowIndex = i + 1; break; }
  }

  if (matchRowIndex === -1) {
    await appendSummaryRow({ extraction, photoUrl });
    return;
  }

  const rollup = rollupExtraction(extraction);
  const row = [
    new Date().toISOString(),
    extraction.invoice_date,
    extraction.delivery_date,
    extraction.supplier,
    rollup.weight_lb,
    "lb",
    extraction.invoice_or_order_number,
    rollup.food_type,
    rollup.is_food,
    rollup.cost,
    rollup.donation,
    photoUrl
  ];
  await sheets.spreadsheets.values.update({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.SUMMARY_WORKSHEET_NAME}!A${matchRowIndex}:${lastSumCol}${matchRowIndex}`,
    valueInputOption: "RAW",
    requestBody: { values: [row] }
  });
}

function parseBoolNullable(v: string | null): boolean | null {
  if (v == null || v === "") return null;
  const s = String(v).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return null;
}

function isFeeFlag(v: string | null): boolean {
  if (!v) return false;
  const s = String(v).trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function rowToLineItemForSummary(r: DeliverySheetRow): ExtractionResult["line_items"][number] {
  return {
    item_code_raw: r.item_code_raw,
    item_name_raw: r.item_name_raw,
    item_name_normalized: r.item_name_normalized,
    quantity_ordered: r.quantity_ordered ? parseFloat(r.quantity_ordered) : null,
    quantity: r.quantity ? parseFloat(r.quantity) : null,
    quantity_raw: r.quantity_raw,
    unit: (r.unit as ExtractionResult["line_items"][number]["unit"]) ?? null,
    pack_size_raw: r.pack_size_raw,
    approx_weight: r.approx_weight ? parseFloat(r.approx_weight) : null,
    category: ((r.category as ExtractionResult["line_items"][number]["category"]) ?? "unknown"),
    unit_cost: r.unit_cost ? parseFloat(r.unit_cost) : null,
    line_total: r.line_total ? parseFloat(r.line_total) : null,
    is_fee: false,
    notes: r.notes,
    confidence: r.confidence ? parseFloat(r.confidence) : 0
  };
}

function rowToFeeItemForSummary(r: DeliverySheetRow): ExtractionResult["fees"][number] {
  return {
    description: r.item_name_raw ?? r.notes ?? "fee",
    amount: r.line_total ? parseFloat(r.line_total) : null
  };
}

export async function updateSheetCell(params: {
  worksheetName: string;
  rowIndex: number;
  columnName: string;
  newValue: string | number | boolean | null;
}): Promise<void> {
  await updateSheetCells({ worksheetName: params.worksheetName, updates: [{
    rowIndex: params.rowIndex,
    columnName: params.columnName,
    newValue: params.newValue
  }]});
}

// Batched single-cell update — one Sheets API write for N cells on the same
// worksheet. Prevents "Write requests per minute per user" quota errors when a
// slip-level edit fans out across many rows.
export async function updateSheetCells(params: {
  worksheetName: string;
  updates: Array<{ rowIndex: number; columnName: string; newValue: string | number | boolean | null }>;
}): Promise<void> {
  const { worksheetName, updates } = params;
  if (updates.length === 0) return;
  const headers = worksheetName === env.EOD_WORKSHEET_NAME ? EOD_SHEET_HEADERS : SHEET_HEADERS;
  const data = updates.map(({ rowIndex, columnName, newValue }) => {
    const colIndex = headers.indexOf(columnName);
    if (colIndex === -1) throw new Error(`Unknown column: ${columnName}`);
    const colLetter = indexToColumn(colIndex);
    return {
      range: `${worksheetName}!${colLetter}${rowIndex}`,
      values: [[coerceForColumn(columnName, newValue)]]
    };
  });
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: { valueInputOption: "RAW", data }
  });
}

// ── Crates ──────────────────────────────────────────────────────────────────
//
// One row per physical crate. Written by /labels/print (mint at print time),
// updated by /api/crate/:id/consume (mark empty/partial at scan time).
// The crate is the unit that closes the inbound→outbound loop: an intake row
// mints N crates, each crate empties into an outbound row.

export const CRATES_SHEET_HEADERS = [
  "crate_id",           // UUID, matches the QR payload
  "created_at",
  "printed_by",
  "slip_key",           // photo_url or empty (freeform crate)
  "intake_row_index",   // Inbound Delivery Log row this crate came from; empty for freeform
  "item_name",
  "qty_per_crate",
  "unit",
  "weight_lb_per_crate",
  "source_tag",         // TEFAP / Donation / Purchased / Grocery Rescue / Food Drive / ""
  "status",             // active | empty | partial
  "consumed_at",
  "consumed_by",
  "consumed_qty",       // how many units of the crate went out at consume time
  "notes"
];

export interface CrateRow {
  rowIndex: number;
  crate_id: string;
  created_at: string;
  printed_by: string;
  slip_key: string | null;
  intake_row_index: number | null;
  item_name: string;
  qty_per_crate: number | null;
  unit: string | null;
  weight_lb_per_crate: number | null;
  source_tag: string | null;
  status: "active" | "empty" | "partial";
  consumed_at: string | null;
  consumed_by: string | null;
  consumed_qty: number | null;
  notes: string | null;
}

export interface CrateMintInput {
  crate_id: string;
  printed_by: string;
  slip_key?: string | null;
  intake_row_index?: number | null;
  item_name: string;
  qty_per_crate?: number | null;
  unit?: string | null;
  weight_lb_per_crate?: number | null;
  source_tag?: string | null;
}

export async function ensureCratesSheetHeader(): Promise<void> {
  await ensureHeader(env.CRATES_WORKSHEET_NAME, CRATES_SHEET_HEADERS);
}

export async function appendCrateRows(inputs: CrateMintInput[]): Promise<void> {
  if (!inputs.length) return;
  await ensureCratesSheetHeader();
  const now = new Date().toISOString();
  const values = inputs.map((c) => [
    c.crate_id,
    now,
    c.printed_by,
    c.slip_key ?? "",
    c.intake_row_index == null ? "" : String(c.intake_row_index),
    c.item_name,
    c.qty_per_crate ?? "",
    c.unit ?? "",
    c.weight_lb_per_crate ?? "",
    c.source_tag ?? "",
    "active",
    "",
    "",
    "",
    ""
  ]);
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.CRATES_WORKSHEET_NAME}!A1`,
    valueInputOption: "RAW",
    requestBody: { values }
  });
}

function parseCrateRow(r: string[], rowIndex: number): CrateRow {
  const qty = r[6];
  const weight = r[8];
  const consumedQty = r[13];
  const intakeIdx = r[4];
  const status = (r[10] as CrateRow["status"]) || "active";
  return {
    rowIndex,
    crate_id: r[0] ?? "",
    created_at: r[1] ?? "",
    printed_by: r[2] ?? "",
    slip_key: r[3] || null,
    intake_row_index: intakeIdx && intakeIdx !== "" ? Number(intakeIdx) : null,
    item_name: r[5] ?? "",
    qty_per_crate: qty && qty !== "" ? Number(qty) : null,
    unit: r[7] || null,
    weight_lb_per_crate: weight && weight !== "" ? Number(weight) : null,
    source_tag: r[9] || null,
    status: status === "empty" || status === "partial" ? status : "active",
    consumed_at: r[11] || null,
    consumed_by: r[12] || null,
    consumed_qty: consumedQty && consumedQty !== "" ? Number(consumedQty) : null,
    notes: r[14] || null
  };
}

export async function readCrateById(crateId: string): Promise<CrateRow | null> {
  await ensureCratesSheetHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.CRATES_WORKSHEET_NAME}!A2:O`
  });
  const rows = res.data.values ?? [];
  const idx = rows.findIndex((r) => (r[0] ?? "") === crateId);
  if (idx < 0) return null;
  return parseCrateRow(rows[idx] as string[], idx + 2);
}

export async function readActiveCrates(): Promise<CrateRow[]> {
  await ensureCratesSheetHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.CRATES_WORKSHEET_NAME}!A2:O`
  });
  const rows = res.data.values ?? [];
  return rows
    .map((r, i) => parseCrateRow(r as string[], i + 2))
    .filter((c) => c.status === "active");
}

export async function markCrateConsumed(params: {
  rowIndex: number;
  status: "empty" | "partial";
  consumedQty: number;
  consumedBy: string;
  notes?: string | null;
}): Promise<void> {
  const { rowIndex, status, consumedQty, consumedBy, notes } = params;
  const statusCol = indexToColumn(CRATES_SHEET_HEADERS.indexOf("status"));
  const consumedAtCol = indexToColumn(CRATES_SHEET_HEADERS.indexOf("consumed_at"));
  const consumedByCol = indexToColumn(CRATES_SHEET_HEADERS.indexOf("consumed_by"));
  const consumedQtyCol = indexToColumn(CRATES_SHEET_HEADERS.indexOf("consumed_qty"));
  const notesCol = indexToColumn(CRATES_SHEET_HEADERS.indexOf("notes"));
  const now = new Date().toISOString();
  const tab = env.CRATES_WORKSHEET_NAME;
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "RAW",
      data: [
        { range: `${tab}!${statusCol}${rowIndex}`, values: [[status]] },
        { range: `${tab}!${consumedAtCol}${rowIndex}`, values: [[now]] },
        { range: `${tab}!${consumedByCol}${rowIndex}`, values: [[consumedBy]] },
        { range: `${tab}!${consumedQtyCol}${rowIndex}`, values: [[consumedQty]] },
        ...(notes != null ? [{ range: `${tab}!${notesCol}${rowIndex}`, values: [[notes]] }] : [])
      ]
    }
  });
}

// ── Chat persistence ──────────────────────────────────────────────────────
//
// One row per chat message in the Chats tab. Chats are shared across all
// authenticated users at the tenant — anyone can read anyone's chat history
// and resume a prior conversation. Session id is a client-generated opaque
// token; messages for a session share it. Reconstruct ordering by
// message_index within a session.

export const CHATS_SHEET_HEADERS = [
  "session_id",
  "message_index",
  "created_at",
  "user_email",
  "role",
  "content"
];

export interface ChatMessageRow {
  session_id: string;
  message_index: number;
  created_at: string;
  user_email: string;
  role: "user" | "assistant";
  content: string;
}

export interface ChatSessionSummary {
  session_id: string;
  started_at: string;
  last_active_at: string;
  user_email: string;
  first_user_message: string;
  message_count: number;
}

export async function ensureChatsSheetHeader(): Promise<void> {
  await ensureHeader(env.CHATS_WORKSHEET_NAME, CHATS_SHEET_HEADERS);
}

export async function appendChatMessages(messages: ChatMessageRow[]): Promise<void> {
  if (messages.length === 0) return;
  await ensureChatsSheetHeader();
  const values = messages.map((m) => [
    m.session_id,
    m.message_index,
    m.created_at,
    m.user_email,
    m.role,
    m.content
  ]);
  const sheets = google.sheets({ version: "v4", auth });
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.CHATS_WORKSHEET_NAME}!A1`,
    valueInputOption: "RAW",
    requestBody: { values }
  });
}

async function readAllChatRows(): Promise<ChatMessageRow[]> {
  await ensureChatsSheetHeader();
  const sheets = google.sheets({ version: "v4", auth });
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SPREADSHEET_ID,
    range: `${env.CHATS_WORKSHEET_NAME}!A:F`
  });
  const rows = resp.data.values ?? [];
  const out: ChatMessageRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r[0]) continue;
    const role = String(r[4] ?? "user");
    out.push({
      session_id: String(r[0]),
      message_index: Number(r[1] ?? 0),
      created_at: String(r[2] ?? ""),
      user_email: String(r[3] ?? ""),
      role: role === "assistant" ? "assistant" : "user",
      content: String(r[5] ?? "")
    });
  }
  return out;
}

export async function readChatMessagesForSession(sessionId: string): Promise<ChatMessageRow[]> {
  if (!sessionId) return [];
  const all = await readAllChatRows();
  return all
    .filter((r) => r.session_id === sessionId)
    .sort((a, b) => a.message_index - b.message_index);
}

export async function listRecentChatSessions(limit = 50): Promise<ChatSessionSummary[]> {
  const all = await readAllChatRows();
  const bySession = new Map<string, ChatMessageRow[]>();
  for (const r of all) {
    let bucket = bySession.get(r.session_id);
    if (!bucket) bySession.set(r.session_id, (bucket = []));
    bucket.push(r);
  }
  const summaries: ChatSessionSummary[] = [];
  for (const [sessionId, msgs] of bySession.entries()) {
    msgs.sort((a, b) => a.message_index - b.message_index);
    const first = msgs[0];
    const last = msgs[msgs.length - 1];
    const firstUser = msgs.find((m) => m.role === "user");
    summaries.push({
      session_id: sessionId,
      started_at: first.created_at,
      last_active_at: last.created_at,
      user_email: first.user_email,
      first_user_message: (firstUser?.content ?? "").slice(0, 160),
      message_count: msgs.length
    });
  }
  summaries.sort((a, b) => b.last_active_at.localeCompare(a.last_active_at));
  return summaries.slice(0, limit);
}
