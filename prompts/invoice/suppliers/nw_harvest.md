Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- is_donation: Northwest Harvest is a food-bank distributor and these Warehouse Posted Shipments represent donated goods. Default is_donation => true for this supplier unless the slip explicitly shows a purchase price / amount due / payment terms (in which case set false).
- unit_cost: These shipment manifests do not include a price/cost column (donated goods). When no pricing column is present, set unit_cost to 0 rather than leaving it blank.
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- If image shows only a pallet label (no line items), add warning to source_warnings.
