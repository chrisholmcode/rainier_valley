Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- `document_type = "warehouse_posted_shipment"`. Even though NW Harvest ships look like a manifest, do NOT label them `"manifest"` — that value is reserved for Food Lifeline documents.
- `supplier = "nw_harvest"`.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- **is_donation**: Northwest Harvest is a hunger-relief distributor — these Warehouse Posted Shipments are donated/transfer stock. Set `is_donation = true` for every line. `is_donation` is REQUIRED on every line and must NEVER be left blank/null — always emit either `true` or `false`. EXCEPTION: if the slip explicitly carries a purchase/sale signal (printed unit prices, invoice totals, "SOLD TO", payment terms), set `is_donation = false`. If you are unsure whether the exception applies, default to `true` — the exception only fires when an explicit printed purchase/sale signal is present; absence of such a signal means `true`.
- **unit_cost**: these manifests have no price column — items are donated. Set `unit_cost = 0` (an explicit zero, not blank/null) for every line unless the exception above applies, in which case use the printed unit prices.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
