Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- is_donation: Northwest Harvest is a hunger-relief nonprofit and these Warehouse Posted Shipments are distributed as donated goods. Default is_donation => true for this supplier. Only set is_donation => false if the slip explicitly shows a sale/charge (e.g., non-zero unit price, invoice total due, "SALE" / "CHARGE" / payment terms). Do not leave is_donation blank.
- If image shows only a pallet label (no line items), add warning to source_warnings.
