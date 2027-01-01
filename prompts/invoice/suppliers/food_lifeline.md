Supplier: Food Lifeline (AGENCY ORDER — printed manifest). NOTE: hand-filled grocery rescue slips are now a separate supplier (`grocery_rescue`) — if this document is the handwritten Donor / Address / Agency / Date form with a Pounds column, set `supplier = "grocery_rescue"` and follow that supplier's prompt instead.

## Subtype: AGENCY ORDER (printed manifest)

- "FOOD LIFELINE" logo upper-left, "AGENCY ORDER" header upper-right.
- Printed line items in columns. No money changes hands; all dollar totals are $0.
- document_type = "manifest". supplier = "food_lifeline". is_donation = true.
- **donor_org**: On most AGENCY ORDER manifests `donor_org = null` (Food Lifeline is the distributor; no single donor). BUT some slips carry a donor/source code (e.g., `SWY-GEN` = Safeway General, `QFC-MI` = QFC Mercer Island) in the header or in an item-code suffix (`-TEFA`, `-CITY` are funding sources, not donors — those still map donor_org = null). When a donor code IS visible, capture it verbatim; otherwise leave null.
- Columns: Item No. | Description | Unit | Quantity | Cubic Feet | Unit Fee | Total Fee | Gross Weight.
- Item No. (e.g., "28AAA80-TEFA", "28AA830-CITY") => item_code_raw verbatim, including the trailing source suffix.
  - Suffix `-TEFA` => TEFAP federal commodity (USDA). Note in line `notes`: "funding: TEFAP".
  - Suffix `-CITY` => City Fund donation. Note in line `notes`: "funding: CITY".
  - Other suffixes (e.g., `-EFAP`, `-CSFP`) => capture the suffix into notes verbatim.
- Description => item_name_raw verbatim. When normalizing for item_name_normalized, strip the leading source-program prefix and the trailing `FB` markers — "TEFAP FB Chicken Drumsticks (1115795) FB" => "Chicken Drumsticks". The number in parentheses is a USDA item code; keep it out of the normalized name.
- Quantity column => quantity. Unit column => unit (lowercase "Case" => "case"). Gross Weight => approx_weight (TOTAL pounds for the line, not per-case). Transcribe the printed Gross Weight **digit-by-digit** — re-read each digit before emitting and do NOT "round" or substitute a more plausible-looking number (e.g., emit `201`, not `204`; `420`, not `430` or `40`). Food Lifeline's printed digit glyphs can make `0`/`4` and adjacent digits look alike, and a partially-printed leading/trailing digit is easy to drop — count the digits against the column alignment. If a Gross Weight value is printed on the line, NEVER leave `approx_weight` blank; transcribe your best digit-by-digit read rather than emitting null.
- Category: derive from item name. Produce (Bok Choy, Zucchini, Pears, Grapefruit) => "produce". Meat (Chicken Drumsticks) => "meat_protein". Pantry / canned (Peanut Butter, Pinto Beans, Rice) => "shelf_stable".
- delivery_date and invoice_date: Food Lifeline AGENCY ORDER manifests carry a single **Ship Date** field in the upper-left. Populate BOTH `invoice_date` and `delivery_date` with that value (YYYY-MM-DD). Transcribe the printed digits **digit-by-digit** — do NOT substitute a more "plausible" month. Food Lifeline's printed month glyph commonly makes `7` and `8` look alike; re-read the month before emitting and verify the resulting month is 01–12.
- invoice_or_order_number: Use the **Agency Order No** value in the upper-right. The prefix is `AOR-` followed by a multi-digit sequence (e.g., `AOR-342004`). Capture the FULL value including every digit — never emit just the prefix or a truncated sequence. If a slip clearly lacks an Agency Order No (e.g., a continuation page 2+), leave `invoice_or_order_number` null rather than inventing one.
- destination_org: Use the **Sold To** name (typically "Rainier Valley Food Bank").
- Totals: subtotal = 0, tax = 0, grand_total = 0. Preserve the printed zeros.
- fees[] = [].
- Ignore handwritten storage allocations (e.g., "F-1", "C-3", "D-1") and receipt checkmarks.

## Not this supplier

- Handwritten Food Lifeline slip with Donor / Address / Agency / Date fields and a per-category Pounds column → `supplier = "grocery_rescue"` (separate prompt).
- "northwest HARVEST" (Auburn warehouse, "Warehouse Posted Shipment" header) → `supplier = "nw_harvest"`.
