Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- is_donation: Northwest Harvest is a hunger-relief distributor and these Warehouse Posted Shipments are donation shipments. Default is_donation => true for this supplier unless the slip explicitly indicates a paid/purchased order (e.g., a price/charge column or 'INVOICE'/'SALE' marking), in which case set is_donation => false.
- unit_cost: these manifests have no price column and the goods are donated/no-charge, so set unit_cost => 0 (not null) whenever no price column is present. If a price/charge column IS present, use the printed price instead.
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
