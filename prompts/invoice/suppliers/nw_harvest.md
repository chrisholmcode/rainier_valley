Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- `document_type = "warehouse_posted_shipment"`. Even though NW Harvest ships look like a manifest, do NOT label them `"manifest"` — that value is reserved for Food Lifeline documents.
- `supplier = "nw_harvest"`.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- **is_donation**: Northwest Harvest is a hunger-relief distributor — these Warehouse Posted Shipments are donated/transfer stock. Set `is_donation = true` for every line. EXCEPTION: if the slip explicitly carries a purchase/sale signal (printed unit prices, invoice totals, "SOLD TO", payment terms), set `is_donation = false`.
- **unit_cost**: HARD RULE — `unit_cost` must ALWAYS be populated; never leave it blank/null/empty. These manifests have no price column because items are donated, so the absence of a printed price means `unit_cost = 0` (the literal number zero), NOT blank. Emit `unit_cost = 0` for every line. The ONLY case where a non-zero value is allowed is the is_donation exception above (printed unit prices / SOLD TO / payment terms) — and even then, output a number, never blank.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
