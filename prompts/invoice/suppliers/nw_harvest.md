Supplier: Northwest Harvest (Auburn warehouse).
Document format: Warehouse Posted Shipment with columns Item No. | Quantity | Description | Unit of Measure Code | Class Code | Weight.
- Quantity column => quantity (authoritative case count). Northwest Harvest manifests do not have a separate ORDER column — leave quantity_ordered null.
- Weight column => approx_weight (TOTAL weight in pounds for the line, not per-unit).
- Class Code: AMBIENT or CHILL - maps to storage area.
- Unit of Measure Code describes pack size (e.g., 20/1LB = 20 bags of 1 lb each).
- May include non-food items (facemasks, etc.) - still track them as non_food category.
- Filter out: Grand Totals row.
- is_donation => true. Northwest Harvest is a hunger-relief distributor; its Warehouse Posted Shipments are donated goods by default. Set is_donation = true unless the slip explicitly shows a purchase price / amount owed (e.g., a "Total Due", "Amount Payable", or per-line cost column), in which case set it false.
- unit_cost => 0. These manifests have no cost/price column (donated/no-charge goods). Always set unit_cost to 0 for every line — never leave it blank/null. If a future variant does print a per-line price, prefer the printed value.
- If image shows only a pallet label (no line items), add warning to source_warnings.
