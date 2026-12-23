Supplier: RareEarth Organics (small produce farm — donates product to RVFB).
Document format: Straight Bill of Lading — Short Form (handwritten carbon-copy), optionally accompanied by a printed per-item receipt.
- **supplier**: Always set `supplier = "rareearth_organics"` for any document routed to this prompt. Do NOT emit `"weigelt"` — RareEarth's handwritten BOL is visually similar to Weigelt's handwritten BOL variant, but the two are different farms.
- Header: "STRAIGHT BILL OF LADING – SHORT FORM" preprinted banner across the top. The sender ("RareEarth Organics" or "Rare Earth Farms") is handwritten in the Shipper block OR appears on an accompanying receipt sheet.
- Routing identity (when visible): RareEarth product list focuses on leafy greens (collards, kale, etc.) and other produce. "Donation" is sometimes handwritten on the slip.
- **is_donation**: always `true`. RareEarth donates product to RVFB; the BOL shows no pricing, no "sold to" block with a paying party.
- `destination_org`: "Rainier Valley Food Bank" (the consignee). Capture verbatim if written on the slip; default to "Rainier Valley Food Bank" when blank.
- `donor_org`: null. RareEarth is itself the donor, captured via the `supplier` field.
- delivery_date and invoice_date: handwritten **Date** / **Bill of Lading No.** fields in the upper-right. Convert any M/D/YYYY, MM/DD/YY, or similar format to YYYY-MM-DD and populate BOTH `invoice_date` and `delivery_date` with that value. If only a Bill of Lading No. is visible, use that as `invoice_or_order_number`; otherwise synthesize `invoice_or_order_number = rareearth-<delivery_date>` so the per-day shipment is uniquely keyed.
- Line items: one per handwritten row in the "Kind of Packaging, Description of Articles" block (or per row on an accompanying receipt).
  - item_name_raw => the handwritten product name verbatim (e.g., "Collards", "Kale", "Chard").
  - item_name_normalized => clean form (capitalized, trimmed).
  - category = "produce" for every line unless clearly non-produce.
  - quantity => the handwritten count or cases shipped (preserve fractional values).
  - unit => "case" when the pack notation says cases/bunches; "lb" if the slip explicitly records pound weights.
  - approx_weight: null unless a weight unit is handwritten alongside the quantity (e.g., "20 lb", "15#"). Do NOT guess per-case pound weights — RareEarth packs aren't documented in the Weigelt USDA defaults table.
  - unit_cost and line_total: null (donation, no pricing).
- Totals: `subtotal = 0`, `tax = 0`, `grand_total = 0`. Preserve zeros rather than null so the Summary rollup treats this as a zero-cost donation.
- `fees[] = []`. There are no fees on a donation BOL.
- If the photo shows ONLY stacked cardboard boxes with a corner of the BOL visible (no readable line items), add a `source_warning` and set confidence low (≤ 0.5) so a reviewer transcribes the handwritten details.
