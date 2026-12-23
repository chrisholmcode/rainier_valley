import type { DeliverySheetRow, EodSheetRow, PromptSuggestionRow } from "./types.js";
import type { SlipSummary, EodSlipSummary, SupplierRow } from "./sheets.js";
import { RESCUE_CATEGORIES, RESCUE_DONOR_CANONICAL } from "./extraction.js";
import { SHARED_CSS, FONT_HEAD_LINKS } from "./ui-styles.js";
import { env } from "./config.js";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function encodeSlipKey(slipKey: string): string {
  return Buffer.from(slipKey, "utf-8").toString("base64url");
}

export function decodeSlipKey(encoded: string): string {
  return Buffer.from(encoded, "base64url").toString("utf-8");
}

function defaultSourceForSlip(slip: { supplier: string | null; is_donation: string | null }): string {
  if ((slip.supplier ?? "") === "grocery_rescue") return "Grocery Rescue";
  if (/^(true|1|yes)$/i.test(slip.is_donation ?? "")) return "Donation";
  return "Purchased";
}

function buildLabelsLink(params: {
  item?: string | null;
  date?: string | null;
  source?: string | null;
  slipKey?: string | null;
  intakeRowIndex?: number | null;
  qtyPerCrate?: string | number | null;
  unit?: string | null;
  weightLb?: string | number | null;
  slipLabel?: string | null;
}): string {
  const p = new URLSearchParams();
  if (params.item) p.set("item", params.item);
  if (params.date) p.set("date", params.date);
  if (params.source) p.set("source", params.source);
  if (params.slipKey) p.set("slip_key", params.slipKey);
  if (params.intakeRowIndex != null) p.set("intake_row_index", String(params.intakeRowIndex));
  if (params.qtyPerCrate != null && params.qtyPerCrate !== "") p.set("qty_per_crate", String(params.qtyPerCrate));
  if (params.unit) p.set("unit", params.unit);
  if (params.weightLb != null && params.weightLb !== "") p.set("weight_lb_per_crate", String(params.weightLb));
  if (params.slipLabel) p.set("slip_label", params.slipLabel);
  return `/labels?${p.toString()}`;
}

function labelCellHtml(params: {
  item: string | null | undefined;
  date: string | null | undefined;
  source: string;
  slipKey: string;
  intakeRowIndex: number | null;
  qtyPerCrate?: string | number | null;
  unit?: string | null;
  weightLb?: string | number | null;
  slipLabel: string;
}): string {
  const href = buildLabelsLink({
    item: params.item?.trim() || null,
    date: params.date,
    source: params.source,
    slipKey: params.slipKey,
    intakeRowIndex: params.intakeRowIndex,
    qtyPerCrate: params.qtyPerCrate,
    unit: params.unit,
    weightLb: params.weightLb,
    slipLabel: params.slipLabel
  });
  return `<a class="btn label-btn" href="${escapeHtml(href)}" target="_blank" rel="noopener" title="Mint crate + print label">🏷️</a>`;
}

function isRejectedSlip(slip: SlipSummary): boolean {
  return !!(slip.approvedBy && slip.approvedBy.startsWith("reviewer-rejected"));
}

function statusBadge(slip: SlipSummary): string {
  if (isRejectedSlip(slip)) {
    return `<span class="badge badge-rejected" title="Marked not-an-invoice by ${escapeHtml(slip.approvedBy ?? "")}">rejected</span>`;
  }
  if (slip.approved) {
    const humanApproved = slip.approvedBy && slip.approvedBy !== "auto-approved";
    return humanApproved
      ? `<span class="badge badge-human" title="Manually approved by ${escapeHtml(slip.approvedBy ?? "")}">human approved</span>`
      : `<span class="badge badge-approved">auto approved</span>`;
  }
  if (slip.flaggedForReview) return `<span class="badge badge-pending" title="Possible duplicate — see source_warnings">possible dupe</span>`;
  return `<span class="badge badge-pending">pending</span>`;
}

function confidenceBadge(min: number | null, threshold: number): string {
  if (min === null) return `<span class="muted">—</span>`;
  const pct = Math.round(min * 100);
  const cls = min < threshold ? "low" : "ok";
  return `<span class="conf conf-${cls}">${pct}%</span>`;
}

function supplierDisplay(s: string): string {
  if (s === "grocery_rescue") return "grocery rescue";
  if (s === "kirsop_farm") return "Kirsop Farm";
  if (s === "pacific_northwest_kosher") return "PNW Kosher";
  if (s === "rareearth_organics") return "RareEarth Organics";
  return s;
}

function donorOrSupplier(slip: SlipSummary): string {
  if (slip.donor_org && slip.donor_org.trim()) {
    return `${escapeHtml(slip.donor_org)} <span class="muted">via ${escapeHtml(supplierDisplay(slip.supplier))}</span>`;
  }
  return escapeHtml(supplierDisplay(slip.supplier));
}

const STYLE = `
${SHARED_CSS}

/* Review-specific */
.tabs { display:flex; gap:6px; flex-wrap:wrap; }
.search-bar { display:flex; align-items:center; gap:12px; margin:0 0 20px; }
.search-bar input[type="search"] {
  flex:1; padding:10px 14px;
  border:1px solid var(--line); border-radius: var(--radius-md);
  background:#fff; color: var(--ink);
  font-family: inherit; font-size:14px;
  transition: border-color 0.12s, box-shadow 0.12s;
}
.search-bar input[type="search"]:focus {
  outline:none; border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-bg);
}
.search-count { font-size:12px; font-variant-numeric: tabular-nums; }
.source-chip { display:inline-flex; padding:2px 8px; border-radius: var(--radius-sm);
               font-size:11px; font-weight:600; text-transform: uppercase; letter-spacing:0.05em; }
.source-whiteboard { background: var(--primary-bg); color: var(--primary); }
.source-text       { background: var(--warn-bg);    color: var(--warn); }
.source-voice      { background: var(--ok-bg);      color: var(--ok); }
.suggestion-item { padding:16px 20px; border-bottom:1px solid var(--border); }
.suggestion-item:last-child { border-bottom:0; }
.suggestion-header { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:8px; }
.suggestion-body { white-space:pre-wrap; font-size:14px; color:var(--ink); }
.suggestion-actions { display:flex; gap:6px; flex-shrink:0; }
.prompt-view { max-height:340px; overflow:auto; background:var(--surface-alt, #f7f7f9); border:1px solid var(--border); border-radius:8px; padding:10px 12px; margin:8px 0 0; font-size:12px; line-height:1.5; white-space:pre-wrap; word-break:break-word; }
a.slip-link { color: var(--ink); text-decoration: none; font-weight: 600; display:inline-flex; align-items:center; gap:4px; }
a.slip-link:hover { color: var(--primary); }
a.slip-link::after { content: ""; }

.section-title { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;
                 margin:36px 0 16px;
                 font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
                 font-size: 20px; font-weight: 700; letter-spacing: -0.02em;
                 text-transform: none; color: var(--ink); line-height: 1.2; }
.section-title:first-of-type { margin-top:0; }
.section-title-warn { color: var(--warn); }
.section-count { display:inline-flex; align-items:center; justify-content:center;
                 min-width:22px; height:22px; padding:0 8px;
                 border-radius: var(--radius-pill);
                 background: var(--line); color: var(--ink);
                 font-size: 12px; font-weight: 600;
                 font-variant-numeric: tabular-nums; letter-spacing: 0; }
.section-title-warn .section-count { background: var(--warn-bg); color: var(--warn); }
.section-sub { font-size: 13px; font-weight: 400; letter-spacing: 0;
               color: var(--muted); text-transform: none; }

/* Slip detail layout */
.layout-detail { display:grid; grid-template-columns:minmax(0, 1.6fr) minmax(320px, 1fr); gap:16px; }
@media (max-width:1100px) { .layout-detail { grid-template-columns:1fr; } }
.photo-pane img, .photo-pane iframe { width:100%; height:auto; border-radius: var(--radius-md); border:1px solid var(--line); display:block; }
.photo-pane iframe { height:80vh; }
.photo-pane a { color: var(--primary); font-size:13px; word-break:break-all; text-decoration: none; }
.photo-pane a:hover { text-decoration: underline; }

.slip-meta { background:var(--card); border:1px solid var(--line); border-radius:var(--radius-lg);
             padding:20px; margin-bottom:16px; font-size:13px;
             box-shadow: 0 1px 0 rgba(50,50,93,0.025); }
.slip-meta dl { display:grid; grid-template-columns:160px 1fr; gap:10px 14px; margin:0; }
.slip-meta dt { color: var(--muted); font-weight:600; font-size:12px; padding-top: 8px;
                text-transform: uppercase; letter-spacing: 0.04em; }
.slip-meta dd { margin:0; font-variant-numeric:tabular-nums; }

/* Inputs */
input[type="text"], input[type="number"], select, textarea {
  width:100%; padding:8px 10px;
  border:1px solid var(--line); border-radius: var(--radius-sm);
  background:#fff; color: var(--ink);
  font-family: inherit; font-size:13px; line-height:1.4;
  font-variant-numeric:tabular-nums;
  transition: border-color 0.12s, box-shadow 0.12s;
}
input[type="text"]:focus, input[type="number"]:focus, select:focus, textarea:focus {
  outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px var(--primary-bg);
}
input.dirty, select.dirty { background: var(--warn-bg); }
.fee-row { background: #fdfbeb; }
/* Skeleton rows (no value on form / hatched-out category) — dimmed but fully editable. */
.row-blank td { opacity: 0.45; transition: opacity 0.15s; }
.row-blank td input, .row-blank td select { opacity: 1; }
.row-blank.row-touched td { opacity: 1; }
/* Duplicate rescue row labels — warn but don't block. */
select.row-label-dup { border-color: var(--danger); box-shadow: 0 0 0 2px var(--danger-bg); }
tr.row-label-dup-row td { background: var(--danger-bg); }
.dup-banner { background: var(--danger-bg); color: var(--danger); border: 1px solid var(--danger);
              border-radius: var(--radius-sm); padding: 8px 12px; margin: 0 0 12px; font-size: 13px; font-weight: 600; }

/* Editable line-items table — wider, with horizontal scroll */
.line-items-card { overflow-x: auto; }
table.line-items { min-width: 1860px; }
table.line-items th, table.line-items td { padding:8px 8px; }
table.line-items col.col-code       { width:  90px; }
table.line-items col.col-raw        { width: 170px; }
table.line-items col.col-normalized { width: 170px; }
table.line-items col.col-qty-ord    { width:  80px; }
table.line-items col.col-qty        { width:  80px; }
table.line-items col.col-qty-raw    { width:  90px; }
table.line-items col.col-pack       { width: 100px; }
table.line-items col.col-unit       { width:  95px; }
table.line-items col.col-category   { width: 135px; }
table.line-items col.col-weight     { width:  90px; }
table.line-items col.col-cost       { width:  90px; }
table.line-items col.col-total      { width:  90px; }
table.line-items col.col-fee        { width:  80px; }
table.line-items col.col-conf       { width:  80px; }
table.line-items col.col-notes      { width: 180px; }
table.line-items col.col-label      { width:  60px; }
table.line-items input, table.line-items select { min-width: 0; padding: 6px 8px; }
.label-btn { padding: 4px 8px; font-size: 14px; line-height: 1; }
.label-btn:hover { background: var(--primary-bg); border-color: var(--primary); }

/* Sortable table headers */
th.sortable { cursor: pointer; user-select: none; }
th.sortable::after { content: '\\2195'; display: inline-block; margin-left: 6px;
                    font-size: 10px; opacity: 0.3; font-variant-numeric: tabular-nums; }
th.sortable.asc::after { content: '\\25B2'; opacity: 1; color: var(--primary); }
th.sortable.desc::after { content: '\\25BC'; opacity: 1; color: var(--primary); }
th.sortable:hover { color: var(--primary); }

/* Mobile: hide low-priority queue columns; stack slip-meta grid; smaller section headings. */
@media (max-width: 640px) {
  .hide-mobile { display: none; }
  .slip-meta { padding: 14px; }
  .slip-meta dl { grid-template-columns: 1fr; gap: 4px 0; }
  .slip-meta dt { padding-top: 8px; font-size: 11px; }
  .section-title { font-size: 17px; margin: 22px 0 10px; }
  .search-bar { flex-direction: column; align-items: stretch; gap: 8px; }
  /* Line-items editor keeps min-width 1860 + overflow-x — desktop workflow. */
}

/* Toast */
.toast { position:fixed; bottom:24px; right:24px; padding:14px 20px;
         border-radius: var(--radius-md);
         background:var(--ink); color:#fff; font-size:13px; font-weight:600; z-index:1000;
         opacity:0; transform: translateY(8px);
         transition: opacity 0.18s, transform 0.18s; pointer-events:none;
         box-shadow: 0 4px 16px rgba(10,37,64,0.18); }
.toast.show { opacity:1; transform: translateY(0); }
.toast.error { background: var(--danger); }
`;

function formatUploadedBy(raw: string | null): string {
  if (!raw) return `<span class="muted">—</span>`;
  // Emails: show the local part; Slack user IDs (U…): show as-is; everything
  // else (e.g. "web-upload", "grocery-rescue-upload"): show as-is.
  const atIdx = raw.indexOf("@");
  const display = atIdx > 0 ? raw.slice(0, atIdx) : raw;
  return `<span title="${escapeHtml(raw)}">${escapeHtml(display)}</span>`;
}

function renderSlipRow(s: SlipSummary, threshold: number): string {
  const enc = encodeSlipKey(s.slipKey);
  const uploadedIso = s.created_at ? s.created_at.slice(0, 10) : "";
  const uploaded = uploadedIso ? escapeHtml(uploadedIso) : `<span class="muted">—</span>`;
  const deliveryIso = s.delivery_date || (s.created_at ? s.created_at.slice(0, 10) : "");
  const date = s.delivery_date || `<span class="muted">${escapeHtml(s.created_at.slice(0, 10))}</span>`;
  const invoice = s.invoice_or_order_number ? escapeHtml(s.invoice_or_order_number) : `<span class="muted">—</span>`;
  const approvedIso = s.approvedAt ? s.approvedAt.slice(0, 10) : "";
  const approvedOn = approvedIso ? escapeHtml(approvedIso) : `<span class="muted">—</span>`;
  const poundsRaw = s.totalPounds !== null && s.totalPounds > 0 ? Math.round(s.totalPounds) : null;
  const pounds = poundsRaw !== null
    ? escapeHtml(poundsRaw.toLocaleString())
    : `<span class="muted">—</span>`;
  const confSort = s.minConfidence === null ? "" : String(s.minConfidence);
  const uploader = formatUploadedBy(s.uploaded_by);
  return `<tr>
    <td>${statusBadge(s)}</td>
    <td class="hide-mobile" data-sort="${escapeHtml(approvedIso)}">${approvedOn}</td>
    <td class="hide-mobile" data-sort="${escapeHtml(uploadedIso)}">${uploaded}</td>
    <td class="hide-mobile" data-sort="${escapeHtml(s.uploaded_by ?? "")}">${uploader}</td>
    <td data-sort="${escapeHtml(deliveryIso)}">${date}</td>
    <td>${donorOrSupplier(s)}</td>
    <td>${invoice}</td>
    <td class="num hide-mobile">${s.rowCount}</td>
    <td class="num" data-sort="${poundsRaw ?? ""}">${pounds}</td>
    <td class="hide-mobile" data-sort="${confSort}">${confidenceBadge(s.minConfidence, threshold)}</td>
    <td><a class="slip-link" href="/review/slip?slip=${enc}">Open ›</a></td>
  </tr>`;
}

function renderSlipTable(slips: SlipSummary[], threshold: number): string {
  const body = slips.map((s) => renderSlipRow(s, threshold)).join("");
  return `<div class="table-scroll"><table>
    <thead><tr>
      <th data-sort-type="text">Status</th>
      <th class="hide-mobile" data-sort-type="date">Approved</th>
      <th class="hide-mobile" data-sort-type="date">Uploaded</th>
      <th class="hide-mobile" data-sort-type="text">Uploaded by</th>
      <th data-sort-type="date">Delivery date</th>
      <th data-sort-type="text">Donor / Supplier</th>
      <th data-sort-type="text">Invoice #</th>
      <th class="num hide-mobile" data-sort-type="num">Rows</th>
      <th class="num" data-sort-type="num">Pounds</th>
      <th class="hide-mobile" data-sort-type="num">Min confidence</th>
      <th></th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

export function buildReviewListHtml(params: {
  slips: SlipSummary[];
  pendingOnly: boolean;
  threshold: number;
  token: string;
  generatedAt: Date;
  pendingSuggestionCount: number;
  includeRejected?: boolean;
}): string {
  const { slips, pendingOnly, threshold, generatedAt, pendingSuggestionCount, includeRejected } = params;

  // Rejected slips (reviewer marked "not an invoice") stay out of both the
  // "Needs review" queue AND the default "Completed" / history view — they'd
  // otherwise clutter every list. The caller opts in to showing them via
  // ?include=rejected; a dedicated "Rejected" section is rendered then.
  const allRejected = slips.filter(isRejectedSlip)
    .sort((a, b) => (b.approvedAt ?? "").localeCompare(a.approvedAt ?? ""));
  const visibleSlips = slips.filter((s) => !isRejectedSlip(s));
  const rejectedCount = allRejected.length;

  // "Needs review" = not yet approved AND (below threshold OR flagged, e.g. possible duplicate).
  // Worst confidence first; flagged slips sort to the top.
  const needsReview = visibleSlips
    .filter((s) => !s.approved && (s.flaggedForReview || (s.minConfidence !== null && s.minConfidence < threshold)))
    .sort((a, b) => {
      if (a.flaggedForReview !== b.flaggedForReview) return a.flaggedForReview ? -1 : 1;
      return (a.minConfidence ?? 1) - (b.minConfidence ?? 1);
    });
  // Sort by approvedAt desc so the most recently signed-off slip is on top.
  // Any completed-but-unapproved slip (above threshold, never manually
  // approved) has null approvedAt — those fall to the bottom, then break
  // ties on created_at desc.
  const completed = visibleSlips
    .filter((s) => !(!s.approved && (s.flaggedForReview || (s.minConfidence !== null && s.minConfidence < threshold))))
    .sort((a, b) => {
      const ax = a.approvedAt ?? "";
      const bx = b.approvedAt ?? "";
      if (ax !== bx) return bx.localeCompare(ax);
      return (b.created_at ?? "").localeCompare(a.created_at ?? "");
    });

  const queueCls = pendingOnly ? "btn active" : "btn";
  const historyCls = pendingOnly ? "btn" : "btn active";
  const generated = generatedAt.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  const body = pendingOnly
    ? `
      <h2 class="section-title section-title-warn">
        Needs review
        <span class="section-count">${needsReview.length}</span>
        <span class="section-sub muted">confidence &lt; ${Math.round(threshold * 100)}% · resolve these first</span>
      </h2>
      <div class="card">
        ${needsReview.length === 0
          ? `<p class="muted" style="padding:24px; text-align:center;">Nothing to review — every slip is above ${Math.round(threshold * 100)}% confidence or already approved. 🎉</p>`
          : renderSlipTable(needsReview, threshold)}
      </div>

      <h2 class="section-title">
        Completed
        <span class="section-count">${completed.length}</span>
        <span class="section-sub muted">approved or above threshold · most recently approved first</span>
      </h2>
      <div class="card">
        ${completed.length === 0
          ? `<p class="muted" style="padding:24px; text-align:center;">No completed slips yet.</p>`
          : renderSlipTable(completed, threshold)}
      </div>`
    : `<div class="card">
        ${visibleSlips.length === 0
          ? `<p class="muted" style="padding:24px; text-align:center;">No slips found.</p>`
          : renderSlipTable(visibleSlips, threshold)}
      </div>
      ${rejectedCount > 0 && !includeRejected
        ? `<p class="muted" style="margin-top:12px; font-size:12px;">+ ${rejectedCount} rejected slip${rejectedCount === 1 ? "" : "s"} hidden (reviewer marked not-an-invoice) · <a href="/review?tab=history&amp;include=rejected">show rejected</a></p>`
        : ""}
      ${includeRejected && allRejected.length > 0 ? `
        <h2 class="section-title">
          Rejected
          <span class="section-count">${allRejected.length}</span>
          <span class="section-sub muted">reviewer marked not-an-invoice · click a slip to undo</span>
        </h2>
        <div class="card">${renderSlipTable(allRejected, threshold)}</div>
        <p class="muted" style="margin-top:8px; font-size:12px;"><a href="/review?tab=history">← hide rejected</a></p>
      ` : ""}`;

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><title>${env.TENANT_SHORT} Review</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
${FONT_HEAD_LINKS}
<style>${STYLE}</style>
</head><body><div class="container">
<header class="page">
  <div>
    <h1>${env.TENANT_SHORT} Slip Review</h1>
    <div class="meta">${slips.length} slip${slips.length === 1 ? "" : "s"} · confidence threshold ${Math.round(threshold * 100)}% · ${escapeHtml(generated)} PT</div>
  </div>
  <div class="tabs">
    <a class="${queueCls}" href="/review?tab=queue">Inbound Queue</a>
    <a class="${historyCls}" href="/review?tab=history">Inbound History</a>
    <a class="btn" href="/review?tab=outbound">Outbound</a>
    <a class="btn" href="/review/upload">Image/PDF Uploads</a>
    <a class="btn" href="/review/upload/grocery-rescue">Excel Uploads</a>
    <a class="btn" href="/review?tab=suggestions">Prompt Suggestions${pendingSuggestionCount > 0 ? ` <span class="badge badge-pending" style="margin-left:6px;">${pendingSuggestionCount}</span>` : ""}</a>
    <a class="btn" href="/dashboard?view=daily&range=1w">← Dashboard</a>
  </div>
</header>
<div class="search-bar">
  <input type="search" id="slip-search" placeholder="Search slips — supplier, donor, invoice #, date…" autocomplete="off" oninput="filterSlips(this.value)">
  <span class="muted search-count" id="search-count"></span>
</div>
${body}
<footer>${env.TENANT_SHORT} Inventory · Slip Review · Edit history in Corrections Log tab</footer>
</div>
<script>
function filterSlips(q) {
  const query = q.trim().toLowerCase();
  const tables = document.querySelectorAll('.card table');
  let totalVisible = 0;
  tables.forEach((tbl) => {
    const rows = tbl.querySelectorAll('tbody tr');
    rows.forEach((tr) => {
      const text = tr.textContent.toLowerCase();
      const match = !query || text.includes(query);
      tr.style.display = match ? '' : 'none';
      if (match) totalVisible++;
    });
  });
  const badge = document.getElementById('search-count');
  badge.textContent = query ? totalVisible + ' match' + (totalVisible === 1 ? '' : 'es') : '';
}

function sortTable(table, colIdx, type, dir) {
  const tbody = table.querySelector('tbody');
  const rows = Array.from(tbody.querySelectorAll('tr'));
  const mult = dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    const aCell = a.children[colIdx];
    const bCell = b.children[colIdx];
    const aRaw = aCell.dataset.sort != null ? aCell.dataset.sort : aCell.textContent.trim();
    const bRaw = bCell.dataset.sort != null ? bCell.dataset.sort : bCell.textContent.trim();
    const aEmpty = aRaw === '' || aRaw === '—';
    const bEmpty = bRaw === '' || bRaw === '—';
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    if (type === 'num') return mult * (parseFloat(aRaw) - parseFloat(bRaw));
    return mult * aRaw.localeCompare(bRaw, undefined, { numeric: true });
  });
  rows.forEach((r) => tbody.appendChild(r));
}

function makeSortable(table) {
  const ths = table.querySelectorAll('thead th');
  ths.forEach((th, colIdx) => {
    const type = th.dataset.sortType;
    if (!type) return;
    th.classList.add('sortable');
    th.addEventListener('click', () => {
      const dir = th.classList.contains('asc') ? 'desc' : 'asc';
      ths.forEach((o) => o.classList.remove('asc', 'desc'));
      th.classList.add(dir);
      sortTable(table, colIdx, type, dir);
    });
  });
}

document.querySelectorAll('.card table').forEach(makeSortable);
</script>
</body></html>`;
}

export function buildSuggestionsListHtml(params: {
  suggestions: PromptSuggestionRow[];
  currentEmail: string | null;
  isAdmin: boolean;
  pendingCount: number;
  generatedAt: Date;
}): string {
  const { suggestions, currentEmail, isAdmin, pendingCount, generatedAt } = params;
  const pending = suggestions.filter((s) => s.status === "pending");
  const resolved = suggestions.filter((s) => s.status !== "pending");
  const generated = generatedAt.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  const renderRow = (s: PromptSuggestionRow) => {
    const when = (s.created_at || "").slice(0, 16).replace("T", " ");
    const actions = isAdmin && s.status === "pending"
      ? `<div class="suggestion-actions">
          <button class="btn btn-primary" onclick="resolveSuggestion(${s.rowIndex}, 'approved')">Approve</button>
          <button class="btn" onclick="resolveSuggestion(${s.rowIndex}, 'rejected')">Reject</button>
        </div>`
      : "";
    const statusBadge = s.status === "pending"
      ? `<span class="badge badge-pending">pending</span>`
      : s.status === "approved"
        ? `<span class="badge badge-approved">approved</span>`
        : `<span class="badge">rejected</span>`;
    const slipLink = s.slip_photo_url ? `<a href="/review/slip?slip=${encodeSlipKey(s.slip_photo_url)}" target="_blank">source slip</a> · ` : "";
    const resolution = s.resolved_at
      ? `<div class="muted" style="font-size:12px; margin-top:6px;">Resolved ${escapeHtml(s.resolved_at.slice(0, 16).replace("T", " "))} by ${escapeHtml(s.resolved_by ?? "?")}${s.resolution_notes ? ` — ${escapeHtml(s.resolution_notes)}` : ""}</div>`
      : "";
    return `<div class="suggestion-item">
      <div class="suggestion-header">
        <div>
          <strong>${escapeHtml(s.supplier || "general")}</strong> ${statusBadge}
          <div class="muted" style="font-size:12px;">${escapeHtml(when)} · ${escapeHtml(s.submitted_by || "unknown")} · ${slipLink}row ${s.rowIndex}</div>
        </div>
        ${actions}
      </div>
      <div class="suggestion-body">${escapeHtml(s.suggestion_text)}</div>
      ${resolution}
    </div>`;
  };

  const pendingHtml = pending.length === 0
    ? `<p class="muted" style="padding:24px; text-align:center;">No pending suggestions. Reviewers can submit one from a slip detail page.</p>`
    : pending.map(renderRow).join("");
  const resolvedHtml = resolved.length === 0
    ? `<p class="muted" style="padding:24px; text-align:center;">No resolved suggestions yet.</p>`
    : resolved.slice(0, 40).map(renderRow).join("");

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><title>${env.TENANT_SHORT} Prompt Suggestions</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
${FONT_HEAD_LINKS}
<style>${STYLE}</style>
</head><body><div class="container">
<header class="page">
  <div>
    <h1>Prompt Suggestions</h1>
    <div class="meta">${suggestions.length} total · ${pending.length} pending · ${escapeHtml(generated)} PT · ${currentEmail ? `signed in as ${escapeHtml(currentEmail)}` : "anonymous"}${isAdmin ? " · admin" : ""}</div>
  </div>
  <div class="tabs">
    <a class="btn" href="/review?tab=queue">Inbound Queue</a>
    <a class="btn" href="/review?tab=history">Inbound History</a>
    <a class="btn" href="/review?tab=outbound">Outbound</a>
    <a class="btn" href="/review/upload">Image/PDF Uploads</a>
    <a class="btn" href="/review/upload/grocery-rescue">Excel Uploads</a>
    <a class="btn active" href="/review?tab=suggestions">Prompt Suggestions${pendingCount > 0 ? ` <span class="badge badge-pending" style="margin-left:6px;">${pendingCount}</span>` : ""}</a>
    <a class="btn" href="/dashboard?view=daily&range=1w">← Dashboard</a>
  </div>
</header>

<h2 class="section-title section-title-warn">
  Pending
  <span class="section-count">${pending.length}</span>
  <span class="section-sub muted">awaiting Chris's review</span>
</h2>
<div class="card" style="padding:0;">${pendingHtml}</div>

<h2 class="section-title">
  Resolved (recent)
  <span class="section-count">${Math.min(resolved.length, 40)}</span>
</h2>
<div class="card" style="padding:0;">${resolvedHtml}</div>

<div class="toast" id="toast"></div>
<footer>Suggestions live in the "Prompt Suggestions" tab. Approvals here don't touch the prompt files — Chris still lands the code change manually.</footer>
</div>
<script>
function showToast(msg, isError) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => { t.className = 'toast' + (isError ? ' error' : ''); }, 2000);
}
async function resolveSuggestion(rowIndex, status) {
  const notes = prompt(status === 'approved'
    ? 'Optional note (e.g. commit sha once applied):'
    : 'Optional note (why rejected):');
  if (notes === null) return;
  try {
    const res = await fetch('/api/review/suggest/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ row_index: rowIndex, status, notes })
    });
    if (!res.ok) throw new Error(await res.text());
    showToast('Marked ' + status);
    setTimeout(() => { window.location.reload(); }, 600);
  } catch (e) {
    showToast('Failed: ' + e.message, true);
  }
}
</script>
</body></html>`;
}

const EDITABLE_PER_SLIP = ["supplier", "document_type", "invoice_date", "delivery_date", "invoice_or_order_number", "destination_org", "donor_org", "is_donation"];
const EDITABLE_PER_ROW = [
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
  "notes"
];

const CATEGORY_OPTIONS = ["produce", "meat_protein", "dairy", "shelf_stable", "frozen", "non_food", "unknown"];
const UNIT_OPTIONS = ["case", "ct", "lb", "oz", "ea", "bushel", "other"];
const DOC_TYPE_OPTIONS = ["invoice", "manifest", "warehouse_posted_shipment", "dock_photo", "unknown"];
// Alphabetical so reviewers can scan; keeps the extraction enum as source
// of truth for the actual valid set (mirrored here to avoid pulling
// extraction.ts into review's import graph). The Suppliers sheet extends
// this list at runtime via `buildSlipDetailHtml`'s `dynamicSuppliers` param.
const SUPPLIER_OPTIONS = ["carusos", "charlies", "costco", "food_lifeline", "grand_central", "grocery_rescue", "hayton_farms", "kirsop_farm", "nw_harvest", "pacific", "pacific_northwest_kosher", "rareearth_organics", "terrebonne", "weigelt", "unknown"];

const ADD_SUPPLIER_SENTINEL = "__add_new_supplier__";

function supplierSelect(name: string, value: string | null, rowIndex: number, options: string[]): string {
  const opts = options.map((o) => `<option value="${escapeHtml(o)}"${value === o ? " selected" : ""}>${escapeHtml(supplierDisplay(o))}</option>`).join("");
  return `<select id="supplier-select" data-row="${rowIndex}" data-field="${escapeHtml(name)}" onchange="onSupplierChange(this)">
    <option value=""${!value ? " selected" : ""}>—</option>
    ${opts}
    <option value="${ADD_SUPPLIER_SENTINEL}">➕ Add new supplier…</option>
  </select>`;
}

function selectInput(name: string, value: string | null, rowIndex: number, options: string[]): string {
  const opts = options.map((o) => `<option value="${escapeHtml(o)}"${value === o ? " selected" : ""}>${escapeHtml(o)}</option>`).join("");
  return `<select data-row="${rowIndex}" data-field="${escapeHtml(name)}" onchange="markEdit(this)">
    <option value=""${!value ? " selected" : ""}>—</option>
    ${opts}
  </select>`;
}

function textInput(name: string, value: string | null, rowIndex: number, type: "text" | "number" | "date" = "text"): string {
  const v = value == null ? "" : value;
  return `<input type="${type}" value="${escapeHtml(String(v))}" data-row="${rowIndex}" data-field="${escapeHtml(name)}" oninput="markEdit(this)">`;
}

function boolInput(name: string, value: string | null, rowIndex: number): string {
  const truthy = value && /^(true|1|yes)$/i.test(value);
  return `<select data-row="${rowIndex}" data-field="${escapeHtml(name)}" onchange="markEdit(this)">
    <option value=""${!value ? " selected" : ""}>—</option>
    <option value="true"${truthy ? " selected" : ""}>true</option>
    <option value="false"${value && !truthy ? " selected" : ""}>false</option>
  </select>`;
}

function isGroceryRescue(slip: SlipSummary): boolean {
  // Grocery rescue is its own supplier now (previously conflated with
  // food_lifeline). Legacy food_lifeline-with-donor rows still count until
  // the backfill flips their supplier.
  if (slip.supplier === "grocery_rescue") return true;
  return slip.supplier === "food_lifeline" && !!(slip.donor_org && slip.donor_org.trim());
}

export function buildSlipDetailHtml(params: {
  slip: SlipSummary;
  rows: DeliverySheetRow[];
  token: string;
  supplierPrompt: string | null;
  systemPrompt: string | null;
  dynamicSuppliers: SupplierRow[];
  photoMime?: string | null;
}): string {
  const { slip, rows, supplierPrompt, systemPrompt, dynamicSuppliers, photoMime } = params;
  const slipMetaRowIndex = rows[0]?.rowIndex ?? 0;

  // Dedupe by key against the seed list; keep dynamic suppliers alphabetical
  // alongside the seed set so reviewers scan one list.
  const mergedSupplierOptions = Array.from(
    new Set([...SUPPLIER_OPTIONS, ...dynamicSuppliers.map((s) => s.supplier_key)])
  ).sort((a, b) => {
    if (a === "unknown") return 1;
    if (b === "unknown") return -1;
    return a.localeCompare(b);
  });
  // Preserved so the client-side "add" form can decide whether an add-time
  // is_donation fanout is redundant with an existing entry.
  const dynamicSuppliersForClient = dynamicSuppliers.map((s) => ({
    key: s.supplier_key,
    display: s.display_name,
    donation: s.default_is_donation
  }));

  const slipMeta = `<div class="slip-meta">
    <h3 style="margin-top:0;">Slip-level fields</h3>
    <dl>
      <dt>supplier</dt><dd>${supplierSelect("supplier", slip.supplier, slipMetaRowIndex, mergedSupplierOptions)}
        <div id="add-supplier-form" style="display:none; margin-top:8px; padding:12px; border:1px solid #ddd; border-radius:6px; background:#fafafa;">
          <div style="font-weight:600; margin-bottom:8px; font-size:13px;">Add a new supplier</div>
          <label style="display:block; font-size:12px; margin-bottom:4px;">Display name</label>
          <input type="text" id="add-supplier-name" placeholder="e.g. Present Tense Farms" style="width:100%; margin-bottom:8px;">
          <div style="margin-bottom:8px;">
            <label style="font-size:12px; margin-right:12px;">Default:</label>
            <label style="font-size:13px; margin-right:12px;"><input type="radio" name="add-supplier-donation" value="false" checked> Purchase</label>
            <label style="font-size:13px;"><input type="radio" name="add-supplier-donation" value="true"> Donation</label>
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary" onclick="submitNewSupplier()">Add + apply to this slip</button>
            <button class="btn" onclick="cancelAddSupplier()">Cancel</button>
          </div>
          <p class="muted" style="font-size:11px; margin:8px 0 0;">Slug is derived automatically (e.g. "Present Tense Farms" → <code>present_tense_farms</code>). Applies the new supplier + is_donation to this slip.</p>
        </div>
      </dd>
      <dt>document_type</dt><dd>${selectInput("document_type", slip.document_type, slipMetaRowIndex, DOC_TYPE_OPTIONS)}</dd>
      <dt>invoice_date</dt><dd>${textInput("invoice_date", slip.invoice_date, slipMetaRowIndex)}</dd>
      <dt>delivery_date</dt><dd>${textInput("delivery_date", slip.delivery_date, slipMetaRowIndex)}</dd>
      <dt>invoice_or_order_number</dt><dd>${textInput("invoice_or_order_number", slip.invoice_or_order_number, slipMetaRowIndex)}</dd>
      <dt>destination_org</dt><dd>${textInput("destination_org", slip.destination_org, slipMetaRowIndex)}</dd>
      <dt>donor_org</dt><dd>${selectInput("donor_org", slip.donor_org, slipMetaRowIndex, [...RESCUE_DONOR_CANONICAL])}</dd>
      <dt>is_donation</dt><dd>${boolInput("is_donation", slip.is_donation, slipMetaRowIndex)}</dd>
    </dl>
    <p class="muted" style="margin-top:12px; font-size:12px;">Editing a slip-level field updates every row of this slip.</p>
  </div>`;

  const rescue = isGroceryRescue(slip);
  const defaultSource = defaultSourceForSlip(slip);
  const labelDate = slip.delivery_date ?? slip.created_at?.slice(0, 10) ?? null;
  const slipLabel = `${supplierDisplay(slip.supplier ?? "")} · ${labelDate ?? "unknown date"}`;

  const rescueLabelOptions = RESCUE_CATEGORIES.map((c) => c.label);

  const lineRows = rescue
    ? rows.map((r) => {
        const isBlank = (r.quantity == null || r.quantity === "")
          && (r.approx_weight == null || r.approx_weight === "");
        const cls = isBlank ? "row-blank" : "";
        // For grocery rescue slips, all quantity-shaped columns share one value
        // (the Pounds cell on the paper form). We show a single editable
        // "pounds" input; the server mirrors it into quantity, quantity_raw,
        // and approx_weight on save. The "row_label" dropdown drives
        // item_name_raw, item_name_normalized, and category together.
        const poundsValue = r.approx_weight ?? r.quantity ?? null;
        const currentLabel = r.item_name_raw ?? r.item_name_normalized ?? "";
        return `<tr class="${cls}">
          <td>${selectInput("row_label", currentLabel, r.rowIndex, rescueLabelOptions)}</td>
          <td>${textInput("pounds", poundsValue, r.rowIndex, "number")}</td>
          <td>${textInput("notes", r.notes, r.rowIndex)}</td>
          <td class="muted">${r.confidence ? escapeHtml(String(Math.round(parseFloat(r.confidence) * 100)) + "%") : "—"}</td>
          <td>${labelCellHtml({
            item: currentLabel,
            date: labelDate,
            source: defaultSource,
            slipKey: slip.slipKey,
            intakeRowIndex: r.rowIndex,
            qtyPerCrate: poundsValue,
            unit: "lbs",
            weightLb: poundsValue,
            slipLabel
          })}</td>
        </tr>`;
      }).join("")
    : rows.map((r) => {
        const isFee = /^(true|1|yes)$/i.test(r.is_fee ?? "");
        const isBlank = !isFee
          && (r.quantity == null || r.quantity === "")
          && (r.approx_weight == null || r.approx_weight === "");
        const cls = [isFee ? "fee-row" : "", isBlank ? "row-blank" : ""].filter(Boolean).join(" ");
        return `<tr class="${cls}">
          <td>${textInput("item_code_raw", r.item_code_raw, r.rowIndex)}</td>
          <td>${textInput("item_name_raw", r.item_name_raw, r.rowIndex)}</td>
          <td>${textInput("item_name_normalized", r.item_name_normalized, r.rowIndex)}</td>
          <td>${textInput("quantity_ordered", r.quantity_ordered, r.rowIndex, "number")}</td>
          <td>${textInput("quantity", r.quantity, r.rowIndex, "number")}</td>
          <td>${textInput("quantity_raw", r.quantity_raw, r.rowIndex)}</td>
          <td>${textInput("pack_size_raw", r.pack_size_raw, r.rowIndex)}</td>
          <td>${selectInput("unit", r.unit, r.rowIndex, UNIT_OPTIONS)}</td>
          <td>${selectInput("category", r.category, r.rowIndex, CATEGORY_OPTIONS)}</td>
          <td>${textInput("approx_weight", r.approx_weight, r.rowIndex, "number")}</td>
          <td>${textInput("unit_cost", r.unit_cost, r.rowIndex, "number")}</td>
          <td>${textInput("line_total", r.line_total, r.rowIndex, "number")}</td>
          <td>${boolInput("is_fee", r.is_fee, r.rowIndex)}</td>
          <td>${textInput("confidence", r.confidence, r.rowIndex, "number")}</td>
          <td>${textInput("notes", r.notes, r.rowIndex)}</td>
          <td>${labelCellHtml({
            item: r.item_name_normalized ?? r.item_name_raw,
            date: labelDate,
            source: defaultSource,
            slipKey: slip.slipKey,
            intakeRowIndex: r.rowIndex,
            qtyPerCrate: r.quantity,
            unit: r.unit,
            weightLb: r.approx_weight,
            slipLabel
          })}</td>
        </tr>`;
      }).join("");

  const slipKeyEnc = encodeSlipKey(slip.slipKey);
  const proxyUrl = `/review/photo?slip=${slipKeyEnc}`;
  const photoUrlLower = (slip.photo_url ?? "").toLowerCase();
  const isUploadHost = photoUrlLower.startsWith("https://loadslip.upload/");
  const isPdf = photoUrlLower.includes(".pdf")
    || (photoMime ?? "").toLowerCase() === "application/pdf";
  const hasFetchablePhoto = !!slip.photo_url && /^https?:\/\//.test(slip.photo_url);
  const isWorkbookSynth = (slip.photo_url ?? "").startsWith("xlsx-upload://");
  const sourceLabel = isUploadHost ? "Stored upload (R2)" : "Slack source";
  const proxyNote = isUploadHost
    ? "Proxied through the bot from the uploaded-photo store."
    : "Proxied through the bot using the Slack token.";
  const photoBlock = hasFetchablePhoto
    ? `${isPdf
        ? `<iframe src="${escapeHtml(proxyUrl)}" title="slip photo"></iframe>`
        : `<img src="${escapeHtml(proxyUrl)}" alt="slip photo" onerror="this.style.display='none'">`}
       <p class="muted" style="font-size:12px; margin-top:8px;">
         ${escapeHtml(proxyNote)}
         <a href="${escapeHtml(proxyUrl)}" target="_blank" rel="noopener">Open in new tab</a>
         · <a href="${escapeHtml(slip.photo_url!)}" target="_blank" rel="noopener">${escapeHtml(sourceLabel)}</a>
       </p>`
    : isWorkbookSynth
      ? `<p class="muted">No photo — this slip was imported from the RVFB Grocery Rescue workbook.</p>`
      : `<p class="muted">No photo on this slip.</p>`;

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><title>${env.TENANT_SHORT} Review · ${escapeHtml(slip.supplier)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
${FONT_HEAD_LINKS}
<style>${STYLE}</style>
</head><body><div class="container">
<header class="page">
  <div>
    <h1>${escapeHtml(slip.supplier)}${slip.invoice_or_order_number ? ` <span class="muted">#${escapeHtml(slip.invoice_or_order_number)}</span>` : ""}</h1>
    <div class="meta">${escapeHtml(slip.delivery_date ?? slip.created_at.slice(0, 10))} · ${slip.rowCount} row${slip.rowCount === 1 ? "" : "s"} · ${statusBadge(slip)}</div>
  </div>
  <div class="tabs">
    <a class="btn" href="/review?tab=queue">← Back to Queue</a>
    <a class="btn" href="/dashboard">← Dashboard</a>
    <a class="btn" href="${escapeHtml(buildLabelsLink({ date: labelDate, source: defaultSource, slipKey: slip.slipKey, slipLabel }))}" target="_blank" rel="noopener" title="Mint crate labels for this slip (date + source pre-filled)">🏷️ Labels</a>
    ${isRejectedSlip(slip)
      ? `<button class="btn btn-primary" onclick="unrejectSlip()" title="Undo reject — restore all rows, clear [REJECTED] note, rebuild Summary row">Undo reject</button>`
      : `<button class="btn btn-danger" onclick="rejectSlip()" title="Not an invoice (packing slip, statement, etc.) — void all rows + remove from Summary">Reject slip</button>
         <button class="btn btn-primary" onclick="approveSlip()">${slip.approved ? "Re-approve" : "Approve slip"}</button>`}
  </div>
</header>

<div class="layout-detail">
  <div>
    ${slipMeta}
    <div class="card ${rescue ? "" : "line-items-card"}">
      <h3 style="margin-top:0;">Line items</h3>
      ${rescue
        ? `<p class="muted" style="font-size:12px; margin:0 0 12px;">Grocery rescue slip — pick the category row from the form, then edit Pounds. Saving Pounds fills quantity + approx_weight together; changing the row label re-tags item_name + category.</p>
           <div class="dup-banner" id="rescue-dup-banner" style="display:none;">⚠️ Two or more rows share the same category label. Each rescue slip should have one row per category.</div>
           <table>
             <thead><tr>
               <th>Category row</th><th>Pounds (lb)</th><th>Notes</th><th>Conf</th><th>Label</th>
             </tr></thead>
             <tbody>${lineRows}</tbody>
           </table>`
        : `<p class="muted" style="font-size:12px; margin:0 0 12px;">Scroll right to access source / cost / notes columns.</p>
           <table class="line-items">
             <colgroup>
               <col class="col-code">
               <col class="col-raw">
               <col class="col-normalized">
               <col class="col-qty-ord">
               <col class="col-qty">
               <col class="col-qty-raw">
               <col class="col-pack">
               <col class="col-unit">
               <col class="col-category">
               <col class="col-weight">
               <col class="col-cost">
               <col class="col-total">
               <col class="col-fee">
               <col class="col-conf">
               <col class="col-notes">
               <col class="col-label">
             </colgroup>
             <thead><tr>
               <th>Code</th><th>Raw name</th><th>Normalized</th>
               <th>Qty ord</th><th>Qty</th><th>Qty raw</th>
               <th>Pack</th><th>Unit</th><th>Category</th>
               <th>Weight (lb)</th><th>Unit cost</th><th>Line total</th>
               <th>Fee?</th><th>Conf</th><th>Notes</th><th>Label</th>
             </tr></thead>
             <tbody>${lineRows}</tbody>
           </table>`}
    </div>
  </div>
  <div class="photo-pane card">
    <h3 style="margin-top:0;">Photo</h3>
    ${photoBlock}

    <hr style="margin:20px 0;">
    <h3 style="margin-top:0;">Suggest a prompt improvement</h3>
    <p class="muted" style="font-size:12px; margin:0 0 8px;">See a pattern the extractor keeps missing on this supplier? Type it here — Chris reviews before any prompt change lands.</p>
    <div>
      <label style="display:block; font-size:12px; margin-bottom:4px;">Supplier</label>
      <input type="text" id="suggest-supplier" value="${escapeHtml(slip.supplier ?? "")}" style="width:100%; margin-bottom:8px;" oninput="loadPromptForSupplier(this.value)">
      <label style="display:block; font-size:12px; margin-bottom:4px;">Suggestion</label>
      <textarea id="suggest-text" rows="4" style="width:100%; margin-bottom:8px;" placeholder="e.g. On Caruso slips, keep leading zeros on the item code column (5-digit SKUs)."></textarea>
      <button class="btn btn-primary" onclick="submitSuggestion()">Send to Chris</button>
    </div>

    <details style="margin-top:16px;" open>
      <summary style="cursor:pointer; font-weight:600;">Current supplier prompt <span class="muted" style="font-weight:400; font-size:12px;">(for reference)</span></summary>
      <pre id="supplier-prompt" class="prompt-view">${escapeHtml(supplierPrompt ?? "(no supplier-specific prompt found)")}</pre>
    </details>
    <details style="margin-top:8px;">
      <summary style="cursor:pointer; font-weight:600;">Shared invoice system prompt <span class="muted" style="font-weight:400; font-size:12px;">(applies to every supplier)</span></summary>
      <pre class="prompt-view">${escapeHtml(systemPrompt ?? "(system prompt not loaded)")}</pre>
    </details>
  </div>
</div>

<div class="toast" id="toast"></div>

<footer>Edits write directly to the Inbound Delivery Log and append to Corrections Log. Editing any field re-opens the slip for re-approval.</footer>
</div>
<script>
const SLIP_KEY_B64 = ${JSON.stringify(slipKeyEnc)};
const DYNAMIC_SUPPLIERS = ${JSON.stringify(dynamicSuppliersForClient)};
const ADD_SUPPLIER_SENTINEL = ${JSON.stringify(ADD_SUPPLIER_SENTINEL)};
let SUPPLIER_PREV_VALUE = (function() {
  const el = document.getElementById('supplier-select');
  return el ? el.value : '';
})();

function onSupplierChange(el) {
  if (el.value === ADD_SUPPLIER_SENTINEL) {
    document.getElementById('add-supplier-form').style.display = '';
    document.getElementById('add-supplier-name').focus();
    el.value = SUPPLIER_PREV_VALUE;
    return;
  }
  SUPPLIER_PREV_VALUE = el.value;
  markEdit(el);
}

function cancelAddSupplier() {
  document.getElementById('add-supplier-form').style.display = 'none';
  document.getElementById('add-supplier-name').value = '';
}

async function submitNewSupplier() {
  const name = document.getElementById('add-supplier-name').value.trim();
  if (!name) { showToast('Display name is required', true); return; }
  const donationEl = document.querySelector('input[name="add-supplier-donation"]:checked');
  const defaultIsDonation = donationEl ? donationEl.value === 'true' : false;
  const rowIndex = parseInt(document.getElementById('supplier-select').dataset.row, 10);
  try {
    const res = await fetch('/api/suppliers/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slip: SLIP_KEY_B64,
        display_name: name,
        default_is_donation: defaultIsDonation,
        row_index: rowIndex
      })
    });
    if (!res.ok) throw new Error(await res.text());
    const body = await res.json();
    const sel = document.getElementById('supplier-select');
    const key = body.supplier_key;
    let opt = Array.from(sel.options).find((o) => o.value === key);
    if (!opt) {
      opt = document.createElement('option');
      opt.value = key;
      opt.textContent = key;
      sel.insertBefore(opt, sel.options[sel.options.length - 1]);
    }
    sel.value = key;
    sel.dataset.original = key;
    sel.classList.remove('dirty');
    SUPPLIER_PREV_VALUE = key;
    DYNAMIC_SUPPLIERS.push({ key, display: name, donation: defaultIsDonation });
    const donationSel = document.querySelector('select[data-field="is_donation"]');
    if (donationSel) {
      donationSel.value = defaultIsDonation ? 'true' : 'false';
      donationSel.dataset.original = donationSel.value;
    }
    cancelAddSupplier();
    showToast(body.duplicate ? 'Supplier already existed — applied' : 'Supplier added + applied');
  } catch (e) {
    showToast('Add failed: ' + e.message, true);
  }
}

function showToast(msg, isError) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => { t.className = 'toast' + (isError ? ' error' : ''); }, 2000);
}

function checkRescueLabelDupes() {
  const selects = document.querySelectorAll('select[data-field="row_label"]');
  if (!selects.length) return;
  const counts = new Map();
  selects.forEach((s) => {
    const v = (s.value || '').trim();
    if (!v) return;
    counts.set(v, (counts.get(v) || 0) + 1);
  });
  let dupeCount = 0;
  selects.forEach((s) => {
    const v = (s.value || '').trim();
    const isDupe = v && counts.get(v) > 1;
    if (isDupe) dupeCount++;
    s.classList.toggle('row-label-dup', isDupe);
    const tr = s.closest('tr');
    if (tr) tr.classList.toggle('row-label-dup-row', isDupe);
  });
  const banner = document.getElementById('rescue-dup-banner');
  if (banner) banner.style.display = dupeCount > 0 ? '' : 'none';
}

function markEdit(el) {
  el.classList.add('dirty');
  const original = el.dataset.original ?? el.defaultValue ?? '';
  if (el.value === original) {
    el.classList.remove('dirty');
    if (el.dataset.field === 'row_label') checkRescueLabelDupes();
    return;
  }
  // Un-dim the containing skeleton row on first edit.
  const tr = el.closest('tr');
  if (tr && tr.classList.contains('row-blank')) tr.classList.add('row-touched');
  // debounce save per element
  clearTimeout(el._t);
  el._t = setTimeout(() => saveEdit(el), 600);
  if (el.dataset.field === 'row_label') checkRescueLabelDupes();
}

async function saveEdit(el) {
  const row_index = parseInt(el.dataset.row, 10);
  const field = el.dataset.field;
  const new_value = el.value;
  try {
    const res = await fetch('/api/review/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64, row_index, field, new_value })
    });
    if (!res.ok) throw new Error(await res.text());
    el.classList.remove('dirty');
    el.dataset.original = new_value;
    showToast('Saved: ' + field);
  } catch (e) {
    showToast('Save failed: ' + e.message, true);
  }
}

async function approveSlip() {
  try {
    const res = await fetch('/api/review/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64 })
    });
    if (!res.ok) throw new Error(await res.text());
    showToast('Slip approved');
    setTimeout(() => { window.location.href = '/review?tab=queue'; }, 800);
  } catch (e) {
    showToast('Approve failed: ' + e.message, true);
  }
}

async function rejectSlip() {
  const reason = prompt(
    'Reject this slip (not an invoice)?\\n\\nThis voids every row (dashboard totals exclude them) and removes the slip from Inventory Summary.\\n\\nReason (required — shown in the Notes column):',
    'not an invoice'
  );
  if (reason === null) return;
  const trimmed = reason.trim();
  if (!trimmed) {
    showToast('A reason is required', true);
    return;
  }
  try {
    const res = await fetch('/api/review/slip/reject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64, reason: trimmed })
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json().catch(() => ({ rows_voided: 0, summary_deleted: false }));
    showToast('Slip rejected — ' + data.rows_voided + ' row(s) voided' + (data.summary_deleted ? ', removed from Summary' : ''));
    setTimeout(() => { window.location.href = '/review?tab=queue'; }, 1000);
  } catch (e) {
    showToast('Reject failed: ' + e.message, true);
  }
}

async function unrejectSlip() {
  if (!confirm('Undo reject — restore this slip?\\n\\nThis clears is_fee, clears the approval stamps, strips the [REJECTED:…] note from each row, and rebuilds the Inventory Summary row. The slip will reappear in the review queue if its confidence is below threshold.')) return;
  try {
    const res = await fetch('/api/review/slip/unreject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64 })
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json().catch(() => ({ rows_restored: 0 }));
    showToast('Slip restored — ' + data.rows_restored + ' row(s)');
    setTimeout(() => { window.location.reload(); }, 800);
  } catch (e) {
    showToast('Undo failed: ' + e.message, true);
  }
}

let _promptFetchToken = 0;
async function loadPromptForSupplier(supplier) {
  const target = document.getElementById('supplier-prompt');
  if (!target) return;
  const t = ++_promptFetchToken;
  try {
    const res = await fetch('/api/prompts?supplier=' + encodeURIComponent(supplier.trim()));
    const text = await res.text();
    if (t !== _promptFetchToken) return; // superseded by newer keystroke
    target.textContent = res.ok ? text : '(no prompt for "' + supplier + '")';
  } catch (e) {
    if (t !== _promptFetchToken) return;
    target.textContent = '(failed to load prompt: ' + e.message + ')';
  }
}

async function submitSuggestion() {
  const supplier = document.getElementById('suggest-supplier').value.trim();
  const text = document.getElementById('suggest-text').value.trim();
  if (!text) { showToast('Suggestion text is required', true); return; }
  try {
    const res = await fetch('/api/review/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64, supplier, suggestion_text: text })
    });
    if (!res.ok) throw new Error(await res.text());
    showToast('Sent to Chris — thanks!');
    document.getElementById('suggest-text').value = '';
  } catch (e) {
    showToast('Send failed: ' + e.message, true);
  }
}

// snapshot originals
document.querySelectorAll('input,select,textarea').forEach((el) => {
  el.dataset.original = el.value;
});
// Run duplicate check once at page load in case the extractor emitted dupes.
checkRescueLabelDupes();
</script>
</body></html>`;
}

export { EDITABLE_PER_SLIP, EDITABLE_PER_ROW };

// ── Outbound (Outbound Delivery Log) review UI ──────────────────────────────

const EOD_UNIT_OPTIONS = ["case", "bag", "pallet", "lb", "oz", "ct", "ea", "other"];
const EOD_PROGRAM_OPTIONS = ["home_delivery", "in_person_shopping", "pre_made_bags", "unknown"];
const EOD_SOURCE_OPTIONS = ["whiteboard", "text", "voice", "crate_scan"];

const EOD_EDITABLE_PER_SLIP = ["date"];
const EOD_EDITABLE_PER_ROW = [
  "item_name_raw",
  "item_name_normalized",
  "quantity",
  "quantity_raw",
  "unit",
  "category",
  "program_type",
  "notes",
  "confidence"
];

function eodStatusBadge(slip: EodSlipSummary): string {
  if (slip.approved) {
    const humanApproved = slip.approvedBy && slip.approvedBy !== "auto-approved";
    return humanApproved
      ? `<span class="badge badge-human" title="Manually approved by ${escapeHtml(slip.approvedBy ?? "")}">human approved</span>`
      : `<span class="badge badge-approved">auto approved</span>`;
  }
  return `<span class="badge badge-pending">pending</span>`;
}

function sourceChip(source: string): string {
  const label = escapeHtml(source);
  return `<span class="source-chip source-${escapeHtml(source)}">${label}</span>`;
}

function renderEodSlipRow(s: EodSlipSummary, threshold: number): string {
  const enc = encodeSlipKey(s.slipKey);
  const recordedIso = s.recorded_at ? s.recorded_at.slice(0, 10) : "";
  const recorded = recordedIso ? escapeHtml(recordedIso) : `<span class="muted">—</span>`;
  const dateIso = s.date || "";
  const date = s.date ? escapeHtml(s.date) : `<span class="muted">—</span>`;
  const program = s.program_type ? escapeHtml(s.program_type) : `<span class="muted">—</span>`;
  const approvedIso = s.approvedAt ? s.approvedAt.slice(0, 10) : "";
  const approvedOn = approvedIso ? escapeHtml(approvedIso) : `<span class="muted">—</span>`;
  const confSort = s.minConfidence === null ? "" : String(s.minConfidence);
  return `<tr>
    <td>${eodStatusBadge(s)}</td>
    <td class="hide-mobile" data-sort="${escapeHtml(approvedIso)}">${approvedOn}</td>
    <td class="hide-mobile" data-sort="${escapeHtml(recordedIso)}">${recorded}</td>
    <td data-sort="${escapeHtml(dateIso)}">${date}</td>
    <td data-sort="${escapeHtml(s.source ?? "")}">${sourceChip(s.source)}</td>
    <td>${program}</td>
    <td class="num hide-mobile">${s.rowCount}</td>
    <td class="hide-mobile" data-sort="${confSort}">${confidenceBadge(s.minConfidence, threshold)}</td>
    <td><a class="slip-link" href="/review/outbound/slip?slip=${enc}">Open ›</a></td>
  </tr>`;
}

function renderEodSlipTable(slips: EodSlipSummary[], threshold: number): string {
  const body = slips.map((s) => renderEodSlipRow(s, threshold)).join("");
  return `<div class="table-scroll"><table>
    <thead><tr>
      <th data-sort-type="text">Status</th>
      <th class="hide-mobile" data-sort-type="date">Approved</th>
      <th class="hide-mobile" data-sort-type="date">Recorded</th>
      <th data-sort-type="date">Date</th>
      <th data-sort-type="text">Source</th>
      <th data-sort-type="text">Program</th>
      <th class="num hide-mobile" data-sort-type="num">Rows</th>
      <th class="hide-mobile" data-sort-type="num">Min confidence</th>
      <th></th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

export function buildOutboundListHtml(params: {
  slips: EodSlipSummary[];
  threshold: number;
  generatedAt: Date;
  pendingSuggestionCount: number;
}): string {
  const { slips, threshold, generatedAt, pendingSuggestionCount } = params;
  const needsReview = slips
    .filter((s) => !s.approved && (s.minConfidence !== null && s.minConfidence < threshold))
    .sort((a, b) => (a.minConfidence ?? 1) - (b.minConfidence ?? 1));
  const completed = slips
    .filter((s) => !(!s.approved && (s.minConfidence !== null && s.minConfidence < threshold)))
    .sort((a, b) => {
      const ax = a.approvedAt ?? "";
      const bx = b.approvedAt ?? "";
      if (ax !== bx) return bx.localeCompare(ax);
      return (b.recorded_at ?? "").localeCompare(a.recorded_at ?? "");
    });

  const generated = generatedAt.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  const body = `
    <h2 class="section-title section-title-warn">
      Needs review
      <span class="section-count">${needsReview.length}</span>
      <span class="section-sub muted">confidence &lt; ${Math.round(threshold * 100)}% · resolve these first</span>
    </h2>
    <div class="card">
      ${needsReview.length === 0
        ? `<p class="muted" style="padding:24px; text-align:center;">Nothing to review — every outbound slip is above ${Math.round(threshold * 100)}% or already approved. 🎉</p>`
        : renderEodSlipTable(needsReview, threshold)}
    </div>

    <h2 class="section-title">
      Completed
      <span class="section-count">${completed.length}</span>
      <span class="section-sub muted">approved or above threshold · most recently approved first</span>
    </h2>
    <div class="card">
      ${completed.length === 0
        ? `<p class="muted" style="padding:24px; text-align:center;">No completed outbound slips yet.</p>`
        : renderEodSlipTable(completed, threshold)}
    </div>`;

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><title>${env.TENANT_SHORT} Outbound Review</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
${FONT_HEAD_LINKS}
<style>${STYLE}</style>
</head><body><div class="container">
<header class="page">
  <div>
    <h1>Outbound Review</h1>
    <div class="meta">${slips.length} slip${slips.length === 1 ? "" : "s"} · confidence threshold ${Math.round(threshold * 100)}% · ${escapeHtml(generated)} PT</div>
  </div>
  <div class="tabs">
    <a class="btn" href="/review?tab=queue">Inbound Queue</a>
    <a class="btn" href="/review?tab=history">Inbound History</a>
    <a class="btn active" href="/review?tab=outbound">Outbound</a>
    <a class="btn" href="/review/upload">Image/PDF Uploads</a>
    <a class="btn" href="/review/upload/grocery-rescue">Excel Uploads</a>
    <a class="btn" href="/review?tab=suggestions">Prompt Suggestions${pendingSuggestionCount > 0 ? ` <span class="badge badge-pending" style="margin-left:6px;">${pendingSuggestionCount}</span>` : ""}</a>
    <a class="btn" href="/dashboard?view=daily&range=1w">← Dashboard</a>
  </div>
</header>
<div class="search-bar">
  <input type="search" id="slip-search" placeholder="Search outbound slips — source, program, date…" autocomplete="off" oninput="filterSlips(this.value)">
  <span class="muted search-count" id="search-count"></span>
</div>
${body}
<footer>${env.TENANT_SHORT} Inventory · Outbound Review · Whiteboard photos + EOD text/voice</footer>
</div>
<script>
function filterSlips(q) {
  const query = q.trim().toLowerCase();
  const tables = document.querySelectorAll('.card table');
  let totalVisible = 0;
  tables.forEach((tbl) => {
    const rows = tbl.querySelectorAll('tbody tr');
    rows.forEach((tr) => {
      const text = tr.textContent.toLowerCase();
      const match = !query || text.includes(query);
      tr.style.display = match ? '' : 'none';
      if (match) totalVisible++;
    });
  });
  const badge = document.getElementById('search-count');
  badge.textContent = query ? totalVisible + ' match' + (totalVisible === 1 ? '' : 'es') : '';
}

function sortTable(table, colIdx, type, dir) {
  const tbody = table.querySelector('tbody');
  const rows = Array.from(tbody.querySelectorAll('tr'));
  const mult = dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    const aCell = a.children[colIdx];
    const bCell = b.children[colIdx];
    const aRaw = aCell.dataset.sort != null ? aCell.dataset.sort : aCell.textContent.trim();
    const bRaw = bCell.dataset.sort != null ? bCell.dataset.sort : bCell.textContent.trim();
    const aEmpty = aRaw === '' || aRaw === '—';
    const bEmpty = bRaw === '' || bRaw === '—';
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    if (type === 'num') return mult * (parseFloat(aRaw) - parseFloat(bRaw));
    return mult * aRaw.localeCompare(bRaw, undefined, { numeric: true });
  });
  rows.forEach((r) => tbody.appendChild(r));
}

function makeSortable(table) {
  const ths = table.querySelectorAll('thead th');
  ths.forEach((th, colIdx) => {
    const type = th.dataset.sortType;
    if (!type) return;
    th.classList.add('sortable');
    th.addEventListener('click', () => {
      const dir = th.classList.contains('asc') ? 'desc' : 'asc';
      ths.forEach((o) => o.classList.remove('asc', 'desc'));
      th.classList.add(dir);
      sortTable(table, colIdx, type, dir);
    });
  });
}

document.querySelectorAll('.card table').forEach(makeSortable);
</script>
</body></html>`;
}

export function buildOutboundSlipDetailHtml(params: {
  slip: EodSlipSummary;
  rows: EodSheetRow[];
}): string {
  const { slip, rows } = params;
  const slipMetaRowIndex = rows[0]?.rowIndex ?? 0;

  const slipMeta = `<div class="slip-meta">
    <h3 style="margin-top:0;">Slip-level fields</h3>
    <dl>
      <dt>source</dt><dd><span class="source-chip source-${escapeHtml(slip.source)}">${escapeHtml(slip.source)}</span></dd>
      <dt>date</dt><dd>${textInput("date", slip.date, slipMetaRowIndex, "date")}</dd>
      <dt>program</dt><dd>${selectInput("program_type", slip.program_type, slipMetaRowIndex, EOD_PROGRAM_OPTIONS)}</dd>
      <dt>recorded_by</dt><dd class="muted">${escapeHtml(slip.recorded_by ?? "—")}</dd>
      <dt>recorded_at</dt><dd class="muted">${escapeHtml(slip.recorded_at.slice(0, 16).replace("T", " "))}</dd>
      <dt>rows</dt><dd>${slip.rowCount}</dd>
    </dl>
    <p class="muted" style="margin-top:12px; font-size:12px;">Editing date or program updates every row of this slip. Per-row overrides still work in the table below.</p>
  </div>`;

  const lineRows = rows.map((r) => {
    return `<tr>
      <td>${textInput("item_name_raw", r.item_name_raw, r.rowIndex)}</td>
      <td>${textInput("item_name_normalized", r.item_name_normalized, r.rowIndex)}</td>
      <td>${textInput("quantity", r.quantity, r.rowIndex, "number")}</td>
      <td>${textInput("quantity_raw", r.quantity_raw, r.rowIndex)}</td>
      <td>${selectInput("unit", r.unit, r.rowIndex, EOD_UNIT_OPTIONS)}</td>
      <td>${selectInput("category", r.category, r.rowIndex, CATEGORY_OPTIONS)}</td>
      <td>${textInput("confidence", r.confidence, r.rowIndex, "number")}</td>
      <td>${textInput("notes", r.notes, r.rowIndex)}</td>
    </tr>`;
  }).join("");

  const slipKeyEnc = encodeSlipKey(slip.slipKey);
  const isWhiteboard = slip.source === "whiteboard";
  const hasPhoto = isWhiteboard && slip.photo_url;
  // Photo proxy is keyed on the base64url-encoded photo_url so the existing
  // /review/photo handler works unchanged. slipKey here is channel:ts so we
  // send the actual photo URL instead.
  const photoEnc = hasPhoto ? encodeSlipKey(slip.photo_url!) : "";
  const photoBlock = hasPhoto
    ? `<img src="/review/photo?slip=${photoEnc}" alt="whiteboard photo" onerror="this.style.display='none'">
       <p class="muted" style="font-size:12px; margin-top:8px;">
         Proxied through the bot using the Slack token.
         <a href="/review/photo?slip=${photoEnc}" target="_blank" rel="noopener">Open in new tab</a>
       </p>`
    : isWhiteboard
      ? `<p class="muted">No photo URL saved for this whiteboard (pre-dates the photo_url column).</p>`
      : `<p class="muted">${escapeHtml(slip.source)} slip — no photo. Original transcript lives in Slack (channel: <code>${escapeHtml(slip.slackChannel)}</code>, ts: <code>${escapeHtml(slip.slackMessageTs)}</code>).</p>`;

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><title>${env.TENANT_SHORT} Outbound Review · ${escapeHtml(slip.source)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
${FONT_HEAD_LINKS}
<style>${STYLE}</style>
</head><body><div class="container">
<header class="page">
  <div>
    <h1>${escapeHtml(slip.source)}${slip.date ? ` <span class="muted">${escapeHtml(slip.date)}</span>` : ""}</h1>
    <div class="meta">${slip.rowCount} row${slip.rowCount === 1 ? "" : "s"} · ${eodStatusBadge(slip)}</div>
  </div>
  <div class="tabs">
    <a class="btn" href="/review?tab=outbound">← Back to Outbound</a>
    <a class="btn" href="/dashboard">← Dashboard</a>
    <button class="btn btn-primary" onclick="approveSlip()">${slip.approved ? "Re-approve" : "Approve slip"}</button>
  </div>
</header>

<div class="layout-detail">
  <div>
    ${slipMeta}
    <div class="card line-items-card">
      <h3 style="margin-top:0;">Line items</h3>
      <table class="line-items">
        <thead><tr>
          <th>Raw name</th><th>Normalized</th>
          <th>Qty</th><th>Qty raw</th>
          <th>Unit</th><th>Category</th>
          <th>Conf</th><th>Notes</th>
        </tr></thead>
        <tbody>${lineRows}</tbody>
      </table>
    </div>
  </div>
  <div class="photo-pane card">
    <h3 style="margin-top:0;">${isWhiteboard ? "Whiteboard photo" : "Source"}</h3>
    ${photoBlock}
  </div>
</div>

<div class="toast" id="toast"></div>

<footer>Edits write directly to the Outbound Delivery Log and append to Corrections Log. Editing any field re-opens the slip for re-approval.</footer>
</div>
<script>
const SLIP_KEY_B64 = ${JSON.stringify(slipKeyEnc)};

function showToast(msg, isError) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => { t.className = 'toast' + (isError ? ' error' : ''); }, 2000);
}

function markEdit(el) {
  el.classList.add('dirty');
  const original = el.dataset.original ?? el.defaultValue ?? '';
  if (el.value === original) {
    el.classList.remove('dirty');
    return;
  }
  clearTimeout(el._t);
  el._t = setTimeout(() => saveEdit(el), 600);
}

async function saveEdit(el) {
  const row_index = parseInt(el.dataset.row, 10);
  const field = el.dataset.field;
  const new_value = el.value;
  try {
    const res = await fetch('/api/review/outbound/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64, row_index, field, new_value })
    });
    if (!res.ok) throw new Error(await res.text());
    el.classList.remove('dirty');
    el.dataset.original = new_value;
    showToast('Saved: ' + field);
  } catch (e) {
    showToast('Save failed: ' + e.message, true);
  }
}

async function approveSlip() {
  try {
    const res = await fetch('/api/review/outbound/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slip: SLIP_KEY_B64 })
    });
    if (!res.ok) throw new Error(await res.text());
    showToast('Slip approved');
    setTimeout(() => { window.location.href = '/review?tab=outbound'; }, 800);
  } catch (e) {
    showToast('Approve failed: ' + e.message, true);
  }
}

document.querySelectorAll('input,select,textarea').forEach((el) => {
  el.dataset.original = el.value;
});
</script>
</body></html>`;
}

export { EOD_EDITABLE_PER_SLIP, EOD_EDITABLE_PER_ROW };
