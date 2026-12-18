Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- No price column: Northwest Harvest is a hunger-relief distributor and these Posted Shipments are donated goods with no cost/price column. Always set unit_cost => 0 (not blank/null) for every line item, and default is_donation => true. Set unit_cost to the actual price and is_donation => false ONLY when the slip explicitly shows a purchase price, invoice total, or "SOLD TO"/billing terms.
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
