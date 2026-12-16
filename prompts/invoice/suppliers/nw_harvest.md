Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- unit_cost: Northwest Harvest Posted Shipments carry NO price column. Always set unit_cost to 0 (not null/blank) for every line item on this supplier.
- is_donation: Northwest Harvest is a hunger-relief distributor; its Warehouse Posted Shipments represent donated product. Set is_donation = true for all line items unless the slip explicitly indicates a purchase/paid order (e.g., a nonzero price/invoice total or a 'PURCHASE'/'SALE' marking), in which case set is_donation = false (and use the actual unit_cost).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
