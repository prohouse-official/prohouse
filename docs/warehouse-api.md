# Warehouse API v1

The physical warehouse ledger starts on 1 January 2027. Catalog records are private application data and are seeded separately; no historical business data belongs in this repository.

Gateway: `POST /functions/v1/warehouse`, the existing `x-session-token` login header. Responses are plain JSON; failures are `{error, code}`. All public warehouse RPCs are executable only by `service_role` behind the gateway. Database functions independently verify the same active employee session on each call. Reads: owner/accountant/chef; edits and receipt posting: owner/chef; opening approval and posted-receipt reversal: owner only.

Location: `{id: "main_warehouse", name: "مستودع الروضة"}`. Opening effective date is fixed at `2027-01-01`, independently of any historical inventory dates. Approval/posting use the database's Asia/Riyadh date, cannot happen before cutover, and reject future receipt dates.

Actions:

| action | body fields | response |
| --- | --- | --- |
| overview | p_location?, p_as_of? | overview below |
| opening_save | p_row | {schema_version:1, opening} |
| opening_approve | p_id, p_revision, idempotency_key | {schema_version:1, opening} |
| receipt_save | p_row | {schema_version:1, receipt} |
| receipt_post | p_id, p_revision, idempotency_key | {schema_version:1, receipt} |
| receipt_reverse | p_id, p_revision, idempotency_key, reason | {schema_version:1, receipt} |

Every write uses a new client UUID idempotency key; retry an identical request with the same key. Changing the payload under a used key is a conflict. `expected_revision` is mandatory when saving an existing draft. Posting/approval requires `p_revision`. Approved opening and posted receipt lines are immutable. Correction = reverse the original receipt with a reason, then create a new receipt with a new batch_ref; original and reversing ledger entries both remain.

`opening_save.p_row`: `{id?, expected_revision?, idempotency_key, location_id, effective_date:"2027-01-01", lines:[{material_id, qty_base:null|number, note?}]}`. On first save the server snapshots every active explicitly countable stock item and its base unit, with missing quantities NULL. Submitted lines patch that snapshot. A new catalog item later does not silently change the scope of an existing draft. Every included item needs an explicit zero or positive number before owner approval; omission/NULL is not zero. Grouped legacy materials and value-only placeholders are never eligible stock items.

`receipt_save.p_row`: `{id?,expected_revision?,idempotency_key,location_id,received_date:null|"YYYY-MM-DD",batch_ref,supplier,invoice_id:null|string,payment_method:"نقدي"|"آجل"|"جزئي"|"غير محدد",note?,lines:[{line_id:UUID,material_id,qty:null|number,unit,units_per_pack:null|number,conversion_note?,invoice_line_no:null|integer,note?}]}`. A draft may contain unknown quantity/date. Posted receipts require positive quantities for every line and a date from cutover through Riyadh today. Invoice linking is optional and never creates/duplicates an invoice, payment, VAT claim or purchase expense.

Conversions: base unit is server catalog data. Same unit = 1; kg/كجم to جم = 1000; l/لتر to مل = 1000. Any other unit requires a positive explicitly entered `units_per_pack` expressed in the item's base unit plus a nonempty `conversion_note`. No carton capacity or quantity is derived from old aliases or price. `qty_base` and `conversion_factor` in responses are calculated server-side. Catalog package declarations may be offered by the UI as suggestions only.

Partial receipts use different `batch_ref` values for the same invoice. A unique `(location_id,supplier,batch_ref)` prevents duplicate delivery entry even with a different retry key. Every line of a receipt linked to `invoice_id` must select a valid `invoice_line_no` before posting; a draft may leave the selection blank. Line numbers are the original JSON array ordinals starting at **1**, never a filtered/re-numbered list. The UI must clear every line binding when changing `invoice_id`. If invoice line quantity and its conversion are known, the server checks cumulative posted-minus-reversed receipt quantity against it under an invoice lock. Otherwise `invoice_quantity_unknown` is explicit and posting remains allowed with the warning; no invented cap or zero is used. One invoice line cannot switch stock item/base unit between batches or mix them within one batch.

`overview`: `{schema_version:1,cutover_date,as_of,location,permissions:{can_read,can_write,can_approve},materials:[{id,name,category,base_unit,active,opening_countable}],catalog_warnings:[],opening:null|{id,location_id,effective_date,status,revision,expected_material_ids,lines:[{material_id,qty_base,note,base_unit}],missing_count},balances:[{material_id,qty_base:null|number,base_unit}],receipts:[receipt],movements:[movement],invoices:[{id,invoice_no,invoice_date,supplier,lines:[{line_no,name,qty:null|number,unit:null|string}]}],warnings:[],balance_scope:"opening_and_receipts_only",is_complete_stock_balance:false}`. The invoice list contains the latest 100 eligible invoices **plus** every invoice linked by the latest 100 receipts of this warehouse, deduplicated by ID, even when an invoice is older. Line projections contain no price, total, VAT or internal provenance. `materials[].id` is a distinct stock-item ID, not a legacy grouped `inv_materials` bucket. Until an opening is approved, balances are NULL. After approval, only the opening and explicit new receipt/reversal ledger contribute. The old `inv_movements pur:*` invoice feed remains a historical purchases view and never contributes. Issuing, consumption, waste and warehouse transfers are not implemented in this feature; the displayed quantity is explicitly opening plus recorded receipts, not a continuously reconciled physical stock balance.
