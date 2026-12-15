Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- unit_cost: These manifests have NO pricing/cost columns. Always set unit_cost = 0 (not blank/null) for this supplier. (If a future variant actually prints a cost/price, use the printed value instead.)
- is_donation: Northwest Harvest is a hunger-relief distributor; its Warehouse Posted Shipments represent donated goods. Set is_donation = true by default for every line unless the slip explicitly marks the shipment as a purchase/sale (e.g., a non-zero price or "INVOICE"/"SALE" label).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
