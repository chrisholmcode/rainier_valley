Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- These Warehouse Posted Shipment manifests contain NO pricing columns. There is never a unit price on an nw_harvest slip — set unit_cost to 0 (not blank/null) for every line item, unless the document actually shows a cost/price column (then use the real value).
- Northwest Harvest is a food-bank distribution partner: these Posted Shipment manifests are donated goods. Set is_donation => true for all slips from this supplier unless the document explicitly indicates a paid/invoiced sale.
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
