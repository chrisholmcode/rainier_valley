Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- unit_cost: These manifests have NO price/cost column. Always set unit_cost to 0 (not blank/null) for every line item.
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Northwest Harvest is a hunger-relief distributor; its Warehouse Posted Shipments are donated goods. Set is_donation => true unless the slip explicitly indicates a purchase/sale (e.g., a price, invoice total, or PO terms).
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
