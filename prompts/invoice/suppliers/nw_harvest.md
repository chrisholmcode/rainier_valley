Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- is_donation: Northwest Harvest is a hunger-relief food bank; these Posted Shipments are donation distributions. Set is_donation = true by default. Only set it false if the slip explicitly indicates a paid/priced purchase (e.g., line-item prices, an invoice total due, or payment terms).
- unit_cost: Northwest Harvest Posted Shipments do NOT include any price or cost column. Always set unit_cost to 0 (not blank/null). Only deviate if a priced variant with a dollar/cost column is actually present.
- If image shows only a pallet label (no line items), add warning to source_warnings.
