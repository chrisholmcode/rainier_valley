Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- is_donation: Northwest Harvest is a hunger-relief distributor, so these Warehouse Posted Shipments are donated goods by default. Set is_donation => true unless the slip explicitly indicates a purchase/sale (e.g., a price/amount-due column, an invoice/PO total, or "SOLD TO"/payment terms), in which case set is_donation => false.
- unit_cost => 0 for these donation/distribution manifests (no price column). Never leave unit_cost blank — emit 0. Only populate a real value if the slip actually carries a price/cost column.
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
