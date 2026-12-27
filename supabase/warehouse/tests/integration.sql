-- Runs only after the reviewed migration exists. ALL fixture DML and test clock overrides roll back.
-- Synthetic sessions only; never reads, copies or changes a real employee token or physical balance.
BEGIN;
CREATE TEMP TABLE warehouse_test_results(name text PRIMARY KEY,passed boolean NOT NULL) ON COMMIT DROP;
CREATE FUNCTION pg_temp.wh_assert(p_name text,p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Warehouse assertion failed: %',p_name; END IF;
 INSERT INTO warehouse_test_results VALUES(p_name,true); END $$;
CREATE FUNCTION pg_temp.wh_expect(p_name text,p_sql text,p_state text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS got=RETURNED_SQLSTATE; END;
 PERFORM pg_temp.wh_assert(p_name,got=p_state);
END $$;
SELECT pg_temp.wh_assert('uppercase litre source unit matches frontend', warehouse_private.factor(' L ','مل',NULL,'')=1000);
SELECT pg_temp.wh_assert('uppercase kilogram source unit matches frontend', warehouse_private.factor('KG','جم',NULL,'')=1000);
INSERT INTO public.employees(id,name,pin,role,active) VALUES
 ('_wh_test_owner','Warehouse fixture owner','fixture-not-a-real-pin','owner',true),
 ('_wh_test_chef','Warehouse fixture chef','fixture-not-a-real-pin','chef',true),
 ('_wh_test_accountant','Warehouse fixture accountant','fixture-not-a-real-pin','accountant',true),
 ('_wh_test_employee','Warehouse fixture employee','fixture-not-a-real-pin','employee',true);
INSERT INTO public.sessions(token,employee_id,expires_at) VALUES
 ('_wh_fixture_owner','_wh_test_owner',now()+interval '1 day'),
 ('_wh_fixture_chef','_wh_test_chef',now()+interval '1 day'),
 ('_wh_fixture_accountant','_wh_test_accountant',now()+interval '1 day'),
 ('_wh_fixture_employee','_wh_test_employee',now()+interval '1 day');
INSERT INTO warehouse_private.locations(id,name) VALUES('_wh_test_location','Isolated test warehouse');
INSERT INTO warehouse_private.stock_items(id,name,category,base_unit,opening_countable) VALUES
 ('_wh_test_rice','Test rice','Test','جم',true),('_wh_test_cup','Test cup','Test','حبة',true),('_wh_test_fluid','Test fluid','Test','مل',true),
 ('_wh_test_group','Grouped undefined item','Test',NULL,false);
INSERT INTO public.purchase_invoices(id,kind,status,invoice_date,invoice_no,supplier,lines,total,vat)
 VALUES('_wh_test_invoice','invoice','pending',DATE '2026-11-01','_wh_fixture_invoice','Fixture supplier',
 '[{"name":"Test rice","qty":3,"unit":"كجم","total":20}]',20,0);
INSERT INTO public.purchase_invoices(id,kind,status,invoice_date,invoice_no,supplier,lines,total,vat)
 VALUES('_wh_test_unknown_invoice','invoice','pending',DATE '2026-11-01','_wh_fixture_unknown_invoice','Fixture supplier',
 '[{"name":"Test cups with unknown source quantity","qty":null,"unit":"حبة","total":7}]',7,0);

CREATE OR REPLACE FUNCTION warehouse_private.today() RETURNS date LANGUAGE sql STABLE
SET search_path=pg_catalog AS $$ SELECT DATE '2026-12-27' $$;

DO $test$
DECLARE p jsonb; p2 jsonb; r jsonb; r2 jsonb; o jsonb; ident uuid; rid uuid; rev integer;
 key1 uuid:=gen_random_uuid(); postkey uuid; lines jsonb; n int; invoice_count int;
BEGIN
 PERFORM pg_temp.wh_assert('no anonymous RPC execute',NOT has_function_privilege('anon','public.warehouse_overview(text,date)','EXECUTE'));
 PERFORM pg_temp.wh_assert('no authenticated RPC execute',NOT has_function_privilege('authenticated','public.warehouse_receipt_save(jsonb)','EXECUTE'));
 PERFORM pg_temp.wh_assert('no anonymous private schema access',NOT has_schema_privilege('anon','warehouse_private','USAGE'));
 PERFORM pg_temp.wh_assert('RLS enabled on every warehouse table',(SELECT bool_and(relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='warehouse_private' AND c.relkind='r'));
 PERFORM set_config('request.headers','{}',true);
 PERFORM pg_temp.wh_expect('missing session denied','SELECT public.warehouse_overview(''_wh_test_location'',NULL)','28000');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_employee"}',true);
 PERFORM pg_temp.wh_expect('employee role denied','SELECT public.warehouse_overview(''_wh_test_location'',NULL)','42501');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_accountant"}',true);
 r:=public.warehouse_overview('_wh_test_location',NULL);
 PERFORM pg_temp.wh_assert('accountant reads but cannot write',r->'permissions'->>'can_write'='false');
 PERFORM pg_temp.wh_expect('accountant save denied','SELECT public.warehouse_opening_save(''{}''::jsonb)','42501');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_owner"}',true);
 p:=jsonb_build_object('idempotency_key',key1,'location_id','_wh_test_location','effective_date','2027-01-01','lines','[]'::jsonb);
 r:=public.warehouse_opening_save(p); o:=r->'opening'; ident:=(o->>'id')::uuid;
 PERFORM pg_temp.wh_assert('opening begins draft and unknown quantities',(o->>'status')='draft' AND (o->>'missing_count')::integer>=2);
 PERFORM pg_temp.wh_assert('undefined grouped SKU excluded',NOT (o->'expected_material_ids' ? '_wh_test_group'));
 r2:=public.warehouse_opening_save(p);
 PERFORM pg_temp.wh_assert('draft retry idempotent',r2->>'idempotent_replay'='true' AND r2->'opening'->>'id'=ident::text);
 PERFORM pg_temp.wh_expect('reused key different payload denied',format('SELECT public.warehouse_opening_save(%L::jsonb)',(p||'{"lines":[{"material_id":"_wh_test_rice","qty_base":1}]}')::text),'40001');
 PERFORM pg_temp.wh_expect('approval before January denied',format('SELECT public.warehouse_opening_approve(%L::uuid,1,%L::uuid)',ident,gen_random_uuid()),'22023');
 -- Only this transaction sees the test-clock override.
 EXECUTE 'CREATE OR REPLACE FUNCTION warehouse_private.today() RETURNS date LANGUAGE sql STABLE SET search_path=pg_catalog AS ''SELECT DATE ''''2027-01-02''''''';
 PERFORM pg_temp.wh_expect('null is not zero during approval',format('SELECT public.warehouse_opening_approve(%L::uuid,1,%L::uuid)',ident,gen_random_uuid()),'22023');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_chef"}',true);
 PERFORM pg_temp.wh_expect('chef cannot approve opening',format('SELECT public.warehouse_opening_approve(%L::uuid,1,%L::uuid)',ident,gen_random_uuid()),'42501');
 SELECT jsonb_agg(jsonb_build_object('material_id',l->>'material_id','qty_base',0)) INTO lines FROM jsonb_array_elements(o->'lines')l;
 p:=jsonb_build_object('id',ident,'expected_revision',1,'idempotency_key',gen_random_uuid(),'location_id','_wh_test_location','effective_date','2027-01-01','lines',lines);
 r:=public.warehouse_opening_save(p); o:=r->'opening';
 PERFORM pg_temp.wh_assert('explicit zeros complete scope',(o->>'missing_count')::int=0);
 PERFORM pg_temp.wh_expect('stale draft revision denied',format('SELECT public.warehouse_opening_save(%L::jsonb)',(p||jsonb_build_object('idempotency_key',gen_random_uuid()))::text),'40001');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_owner"}',true);
 key1:=gen_random_uuid(); r:=public.warehouse_opening_approve(ident,2,key1);
 PERFORM pg_temp.wh_assert('owner approves opening',r->'opening'->>'status'='approved');
 r2:=public.warehouse_opening_approve(ident,2,key1);
 PERFORM pg_temp.wh_assert('approval retry creates no duplicate opening ledger',r2->>'idempotent_replay'='true' AND (SELECT count(*) FROM warehouse_private.ledger WHERE opening_id=ident)=jsonb_array_length(o->'lines'));
 PERFORM pg_temp.wh_expect('approved opening immutable',format('SELECT public.warehouse_opening_save(%L::jsonb)',(p||jsonb_build_object('idempotency_key',gen_random_uuid(),'expected_revision',3))::text),'55000');
 -- A single known partial receipt, linked to an old invoice without importing old stock.
 SELECT count(*) INTO invoice_count FROM public.purchase_invoices;
 p:=jsonb_build_object('idempotency_key',gen_random_uuid(),'location_id','_wh_test_location','received_date','2027-01-01','batch_ref','fixture-batch-1','supplier','Fixture supplier',
 'invoice_id','_wh_test_invoice','payment_method','غير محدد','lines',jsonb_build_array(jsonb_build_object('line_id',gen_random_uuid(),'material_id','_wh_test_rice','qty',NULL,'unit','كجم','invoice_line_no',1)));
 r:=public.warehouse_receipt_save(p); rid:=(r->'receipt'->>'id')::uuid;
 PERFORM pg_temp.wh_assert('receipt draft preserves null quantity',r->'receipt'->'lines'->0->>'qty_base' IS NULL);
 PERFORM pg_temp.wh_expect('unknown receipt quantity cannot post',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',rid,gen_random_uuid()),'22023');
 p:=p||jsonb_build_object('id',rid,'expected_revision',1,'idempotency_key',gen_random_uuid(),'lines',jsonb_build_array((p->'lines'->0)||'{"qty":1}'));
 r:=public.warehouse_receipt_save(p); postkey:=gen_random_uuid();
 r:=public.warehouse_receipt_post(rid,2,postkey);
 PERFORM pg_temp.wh_assert('exact metric conversion and partial cap',r->'receipt'->'lines'->0->>'qty_base'='1000' AND r->'receipt'->'lines'->0->>'invoice_qty_base'='3000');
 r2:=public.warehouse_receipt_post(rid,2,postkey);
 PERFORM pg_temp.wh_assert('post retry creates one movement',r2->>'idempotent_replay'='true' AND (SELECT count(*) FROM warehouse_private.ledger WHERE receipt_id=rid AND kind='receipt')=1);
 PERFORM pg_temp.wh_assert('receipt does not create a purchase invoice',(SELECT count(*) FROM public.purchase_invoices)=invoice_count);
 PERFORM pg_temp.wh_assert('receipt has zero new purchase expense',(SELECT sum(purchase_expense_effect) FROM warehouse_private.ledger WHERE receipt_id=rid)=0);
 p2:=(p-'id'-'expected_revision')||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-wrong-item','lines',jsonb_build_array((p->'lines'->0)||jsonb_build_object('line_id',gen_random_uuid(),'material_id','_wh_test_cup','qty',1,'unit','حبة')));
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('invoice line cannot switch stock item',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-wrong-base-unit','lines',jsonb_build_array((p->'lines'->0)||jsonb_build_object('line_id',gen_random_uuid(),'material_id','_wh_test_fluid','qty',100,'unit','مل')));
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('invoice line cannot mix grams and milliliters',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-mixed-one-batch','lines',jsonb_build_array((p->'lines'->0)||jsonb_build_object('line_id',gen_random_uuid(),'qty',0.1),(p2->'lines'->0)));
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('same batch invoice line has one item and base unit',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 PERFORM pg_temp.wh_expect('base unit of counted SKU cannot change','UPDATE warehouse_private.stock_items SET base_unit=''مل'' WHERE id=''_wh_test_rice''','55000');
 PERFORM pg_temp.wh_expect('duplicate batch with new key denied',format('SELECT public.warehouse_receipt_save(%L::jsonb)',(p-'id'-'expected_revision'||jsonb_build_object('idempotency_key',gen_random_uuid()))::text),'23505');
 -- Over-receipt of the same invoice line is rejected under the invoice row lock.
 p2:=(p-'id'-'expected_revision')||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-batch-over','lines',jsonb_build_array((p->'lines'->0)||jsonb_build_object('line_id',gen_random_uuid(),'qty',2.5)));
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('cumulative partial over-receipt denied',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-valid-two-kg','lines',jsonb_build_array((p->'lines'->0)||jsonb_build_object('line_id',gen_random_uuid(),'qty',2)));
 r2:=public.warehouse_receipt_save(p2);
 r2:=public.warehouse_receipt_post((r2->'receipt'->>'id')::uuid,1,gen_random_uuid());
 PERFORM pg_temp.wh_assert('two kilograms received as a documented partial invoice delivery',r2->'receipt'->'lines'->0->>'qty_base'='2000' AND (SELECT sum(qty_base) FROM warehouse_private.ledger WHERE invoice_id='_wh_test_invoice')=3000);
 -- An invoice-linked receipt cannot bypass the cumulative check with a missing line binding.
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-linked-without-line','lines',jsonb_build_array((p->'lines'->0)||jsonb_build_object('line_id',gen_random_uuid(),'qty',0.1,'invoice_line_no',NULL)));
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('linked receipt without invoice line cannot post',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 -- An unknown source invoice quantity is explicitly flagged, without inventing a zero/cap.
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-unknown-source-qty','invoice_id','_wh_test_unknown_invoice','lines',jsonb_build_array(jsonb_build_object('line_id',gen_random_uuid(),'material_id','_wh_test_cup','qty',2,'unit','حبة','invoice_line_no',1)));
 r2:=public.warehouse_receipt_save(p2);
 r2:=public.warehouse_receipt_post((r2->'receipt'->>'id')::uuid,1,gen_random_uuid());
 PERFORM pg_temp.wh_assert('unknown invoice quantity allowed with explicit warning',r2->'receipt'->'lines'->0->>'invoice_quantity_unknown'='true' AND r2->'receipt'->'lines'->0->>'invoice_qty_base' IS NULL);
 -- An unconverted carton remains unknown; no historical alias is consulted.
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-carton','invoice_id',NULL,'lines',jsonb_build_array(jsonb_build_object('line_id',gen_random_uuid(),'material_id','_wh_test_cup','qty',1,'unit','كرتون')));
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('carton without declared conversion denied',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 -- Future/backdated receipt dates are blocked, independently of invoice date.
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-future','received_date','2027-01-03');
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('future physical receipt denied',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 p2:=p2||jsonb_build_object('idempotency_key',gen_random_uuid(),'batch_ref','fixture-old','received_date','2026-12-31');
 r2:=public.warehouse_receipt_save(p2);
 PERFORM pg_temp.wh_expect('pre-cutover physical receipt denied',format('SELECT public.warehouse_receipt_post(%L::uuid,1,%L::uuid)',r2->'receipt'->>'id',gen_random_uuid()),'22023');
 PERFORM pg_temp.wh_expect('ledger rows cannot be deleted',format('DELETE FROM warehouse_private.ledger WHERE receipt_id=%L::uuid',rid),'55000');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_chef"}',true);
 PERFORM pg_temp.wh_expect('chef cannot reverse posted receipt',format('SELECT public.warehouse_receipt_reverse(%L::uuid,3,%L::uuid,''correction'')',rid,gen_random_uuid()),'42501');
 PERFORM set_config('request.headers','{"x-session-token":"_wh_fixture_owner"}',true);
 postkey:=gen_random_uuid(); r:=public.warehouse_receipt_reverse(rid,3,postkey,'تصحيح اختبار فقط');
 PERFORM pg_temp.wh_assert('reversal keeps original and links reversing movement',r->'receipt'->>'status'='reversed' AND (SELECT count(*) FROM warehouse_private.ledger WHERE receipt_id=rid)=2 AND (SELECT sum(qty_base) FROM warehouse_private.ledger WHERE receipt_id=rid)=0);
 r2:=public.warehouse_receipt_reverse(rid,3,postkey,'تصحيح اختبار فقط');
 PERFORM pg_temp.wh_assert('reversal retry idempotent',r2->>'idempotent_replay'='true');
 r:=public.warehouse_overview('_wh_test_location',DATE '2027-01-02');
 PERFORM pg_temp.wh_assert('overview explicitly incomplete physical balance',r->>'balance_scope'='opening_and_receipts_only' AND r->>'is_complete_stock_balance'='false');
 PERFORM pg_temp.wh_assert('overview stock catalog hides private provenance',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'materials')m,jsonb_object_keys(m)k WHERE k NOT IN('id','name','category','base_unit','active','opening_countable')));
 PERFORM pg_temp.wh_assert('old invoice is not an automatic stock receipt',(SELECT (x->>'qty_base')::numeric FROM jsonb_array_elements(r->'balances')x WHERE x->>'material_id'='_wh_test_rice')=2000);
 PERFORM pg_temp.wh_assert('invoice line projection hides all prices',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'invoices')i,jsonb_array_elements(i->'lines')l,jsonb_object_keys(l)k WHERE k NOT IN('line_no','name','qty','unit')));
 PERFORM pg_temp.wh_assert('invoice line numbering remains one based',(SELECT l->>'line_no' FROM jsonb_array_elements(r->'invoices')i,jsonb_array_elements(i->'lines')l WHERE i->>'id'='_wh_test_invoice' LIMIT 1)='1');
 INSERT INTO public.purchase_invoices(id,kind,status,invoice_date,invoice_no,supplier,lines,total,vat)
  SELECT '_wh_test_recent_'||i,'invoice','pending',DATE '2026-12-20','fixture-recent-'||i,'Fixture supplier','[]',0,0 FROM generate_series(1,101)i;
 r:=public.warehouse_overview('_wh_test_location',DATE '2027-01-02');
 PERFORM pg_temp.wh_assert('old invoice linked by a recent receipt remains selectable',EXISTS(SELECT 1 FROM jsonb_array_elements(r->'invoices')i WHERE i->>'id'='_wh_test_invoice'));
END
$test$;
SELECT * FROM warehouse_test_results ORDER BY name;
ROLLBACK;
