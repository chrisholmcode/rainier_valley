Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Northwest Harvest Posted Shipments have NO price/cost column — they are manifests, not priced invoices. Set unit_cost to 0 for every line item (do not leave it blank).
- is_donation: Northwest Harvest is a hunger-relief nonprofit and these Warehouse Posted Shipments are donated goods by default. Set is_donation = true unless the slip explicitly shows a purchase/payment indicator (e.g., a PO number tied to a paid order, unit prices, or an invoice total due); if such an indicator is present, set is_donation = false.
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
