-- Additive warehouse receipt/opening schema, 1 January 2027 cutover.
-- Existing inv_* invoice history and purchase_invoices triggers remain unchanged.
BEGIN;

CREATE SCHEMA warehouse_private;
REVOKE ALL ON SCHEMA warehouse_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA warehouse_private TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA warehouse_private REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA warehouse_private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

CREATE TABLE warehouse_private.locations (
 id text PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true
);
INSERT INTO warehouse_private.locations(id,name) VALUES ('main_warehouse','مستودع الروضة');

-- Distinct physical SKU, never a grouped legacy material or estimated invoice alias.
CREATE TABLE warehouse_private.stock_items (
 id text PRIMARY KEY, name text NOT NULL, category text NOT NULL,
 base_unit text, active boolean NOT NULL DEFAULT true,
 opening_countable boolean NOT NULL DEFAULT false,
 source_code text, source_metadata jsonb NOT NULL DEFAULT '{}',
 catalog_note text NOT NULL DEFAULT '',
 CHECK (NOT opening_countable OR nullif(btrim(base_unit),'') IS NOT NULL),
 CHECK (base_unit IS NULL OR base_unit <> 'قيمة')
);

CREATE TABLE warehouse_private.openings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 location_id text NOT NULL REFERENCES warehouse_private.locations(id),
 effective_date date NOT NULL CHECK(effective_date=DATE '2027-01-01'),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','approved')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array'),
 created_by text NOT NULL, updated_by text NOT NULL,
 approved_by text, approved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(location_id,effective_date)
);

CREATE TABLE warehouse_private.receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 location_id text NOT NULL REFERENCES warehouse_private.locations(id),
 batch_ref text NOT NULL CHECK(length(btrim(batch_ref)) BETWEEN 1 AND 120),
 supplier text NOT NULL CHECK(length(btrim(supplier)) BETWEEN 1 AND 200),
 invoice_id text REFERENCES public.purchase_invoices(id) ON DELETE RESTRICT,
 received_date date, payment_method text NOT NULL DEFAULT 'غير محدد'
   CHECK(payment_method IN('نقدي','آجل','جزئي','غير محدد')),
 note text NOT NULL DEFAULT '', lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array'),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','posted','reversed')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_by text NOT NULL, updated_by text NOT NULL,
 posted_by text, posted_at timestamptz, reversed_by text, reversed_at timestamptz,
 reversal_reason text, created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(location_id,supplier,batch_ref)
);
CREATE INDEX warehouse_receipts_invoice_idx ON warehouse_private.receipts(invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX warehouse_receipts_location_date_idx ON warehouse_private.receipts(location_id,received_date DESC,id);

CREATE TABLE warehouse_private.ledger (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 location_id text NOT NULL REFERENCES warehouse_private.locations(id),
 material_id text NOT NULL REFERENCES warehouse_private.stock_items(id),
 movement_date date NOT NULL CHECK(movement_date>=DATE '2027-01-01'),
 kind text NOT NULL CHECK(kind IN('opening','receipt','reversal')),
 qty_base numeric NOT NULL,
 base_unit text NOT NULL,
 opening_id uuid REFERENCES warehouse_private.openings(id),
 receipt_id uuid REFERENCES warehouse_private.receipts(id),
 receipt_line_id uuid,
 invoice_id text REFERENCES public.purchase_invoices(id) ON DELETE RESTRICT,
 invoice_line_no integer,
 reverses_id uuid UNIQUE REFERENCES warehouse_private.ledger(id),
 purchase_expense_effect numeric NOT NULL DEFAULT 0 CHECK(purchase_expense_effect=0),
 actor_id text NOT NULL, note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='opening' AND qty_base>=0 AND opening_id IS NOT NULL AND receipt_id IS NULL AND reverses_id IS NULL)
    OR (kind='receipt' AND qty_base>0 AND receipt_id IS NOT NULL AND receipt_line_id IS NOT NULL AND reverses_id IS NULL)
    OR (kind='reversal' AND qty_base<0 AND receipt_id IS NOT NULL AND receipt_line_id IS NOT NULL AND reverses_id IS NOT NULL)),
 UNIQUE(opening_id,material_id), UNIQUE(receipt_id,receipt_line_id,kind)
);
CREATE INDEX warehouse_ledger_balance_idx ON warehouse_private.ledger(location_id,material_id,movement_date);
CREATE INDEX warehouse_ledger_invoice_idx ON warehouse_private.ledger(invoice_id,invoice_line_no) WHERE invoice_id IS NOT NULL;

CREATE TABLE warehouse_private.audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entity text NOT NULL,
 entity_id uuid NOT NULL, action text NOT NULL, actor_id text NOT NULL,
 before_data jsonb, after_data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX warehouse_audit_entity_idx ON warehouse_private.audit(entity,entity_id,created_at);
CREATE TABLE warehouse_private.requests (
 idempotency_key uuid PRIMARY KEY, actor_id text NOT NULL, action text NOT NULL,
 payload jsonb NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE warehouse_private.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.stock_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.openings ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.requests ENABLE ROW LEVEL SECURITY;
-- No policies/grants to anon/authenticated. Only the existing server role is a transport.
REVOKE ALL ON ALL TABLES IN SCHEMA warehouse_private FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE ON warehouse_private.openings,warehouse_private.receipts TO service_role;
GRANT SELECT,INSERT ON warehouse_private.ledger,warehouse_private.audit,warehouse_private.requests TO service_role;
GRANT SELECT ON warehouse_private.locations,warehouse_private.stock_items TO service_role;

CREATE FUNCTION warehouse_private.today() RETURNS date LANGUAGE sql STABLE
SET search_path=pg_catalog AS $$ SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date $$;

CREATE FUNCTION warehouse_private.actor(p_write boolean DEFAULT false,p_owner boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a record;
BEGIN
 SELECT e.id,e.name,e.role INTO a FROM public.sessions s JOIN public.employees e ON e.id=s.employee_id
 WHERE s.token=coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-session-token','')
 AND s.expires_at>now() AND e.active IS TRUE LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='28000',MESSAGE='لازم تسجل دخول بجلسة صالحة'; END IF;
 IF a.role NOT IN('owner','accountant','chef') OR (p_write AND a.role NOT IN('owner','chef')) OR (p_owner AND a.role<>'owner') THEN
   RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='ما عندك صلاحية لهذا الإجراء في المخزون';
 END IF;
 RETURN jsonb_build_object('id',a.id,'name',a.name,'role',a.role);
END $$;

CREATE FUNCTION warehouse_private.assert_location(p_location text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,warehouse_private AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM warehouse_private.locations WHERE id=p_location AND active) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='المستودع غير موجود أو غير نشط';
 END IF;
END $$;

CREATE FUNCTION warehouse_private.prior_request(p_key uuid,p_action text,p_payload jsonb,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,warehouse_private AS $$
DECLARE r warehouse_private.requests;
BEGIN
 IF p_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='معرف منع التكرار مطلوب'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('warehouse-request:'||p_key::text,0));
 SELECT * INTO r FROM warehouse_private.requests WHERE idempotency_key=p_key;
 IF FOUND THEN
  IF r.action<>p_action OR r.actor_id<>p_actor OR r.payload<>p_payload THEN
   RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='استخدم معرف طلب جديد؛ هذا المعرف استُخدم لطلب مختلف';
  END IF;
  RETURN r.response||jsonb_build_object('idempotent_replay',true);
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION warehouse_private.finish_request(p_key uuid,p_action text,p_payload jsonb,p_actor text,p_response jsonb)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,warehouse_private AS $$
 INSERT INTO warehouse_private.requests(idempotency_key,actor_id,action,payload,response)
 VALUES(p_key,p_actor,p_action,p_payload,p_response) RETURNING response
$$;

CREATE FUNCTION warehouse_private.opening_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,warehouse_private AS $$
 SELECT to_jsonb(o)||jsonb_build_object(
 'expected_material_ids',(SELECT jsonb_agg(l->>'material_id' ORDER BY l->>'material_id') FROM jsonb_array_elements(o.lines)l),
 'missing_count',(SELECT count(*) FROM jsonb_array_elements(o.lines)l WHERE l->>'qty_base' IS NULL))
 FROM warehouse_private.openings o WHERE o.id=p_id
$$;

CREATE FUNCTION warehouse_private.factor(p_unit text,p_base text,p_units_per_pack numeric,p_note text)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF p_unit=p_base THEN RETURN 1; END IF;
 IF p_base='جم' AND lower(btrim(p_unit)) IN('كجم','كغ','kg') THEN RETURN 1000; END IF;
 IF p_base='مل' AND lower(btrim(p_unit)) IN('لتر','l') THEN RETURN 1000; END IF;
 IF p_units_per_pack IS NOT NULL AND p_units_per_pack>0 AND nullif(btrim(p_note),'') IS NOT NULL THEN RETURN p_units_per_pack; END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION warehouse_private.normalize_lines(p_lines jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,warehouse_private AS $$
DECLARE l jsonb; m warehouse_private.stock_items; q numeric; pack numeric; f numeric; line_id uuid; out_lines jsonb:='[]';
BEGIN
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines)>300 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='أسطر الاستلام غير صالحة';
 END IF;
 FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
  SELECT * INTO m FROM warehouse_private.stock_items WHERE id=l->>'material_id' AND active AND opening_countable;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الصنف يحتاج اسمًا ووحدة عد محددة في الكتالوج'; END IF;
  line_id:=(l->>'line_id')::uuid;
  IF line_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='معرف سطر الاستلام مطلوب'; END IF;
  q:=nullif(l->>'qty','')::numeric; pack:=nullif(l->>'units_per_pack','')::numeric;
  IF q<0 OR q::text IN('NaN','Infinity','-Infinity') OR pack<=0 OR pack::text IN('NaN','Infinity','-Infinity') THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='أدخل كمية صحيحة وتحويل عبوة موجبًا';
  END IF;
  IF nullif(btrim(l->>'unit'),'') IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='وحدة الاستلام مطلوبة'; END IF;
  IF nullif(l->>'invoice_line_no','')::integer<=0 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='رقم سطر الفاتورة يبدأ من 1'; END IF;
  f:=warehouse_private.factor(l->>'unit',m.base_unit,pack,l->>'conversion_note');
  out_lines:=out_lines||jsonb_build_array(jsonb_build_object(
   'line_id',line_id,'material_id',m.id,'name',m.name,'base_unit',m.base_unit,'qty',q,'unit',btrim(l->>'unit'),
   'units_per_pack',pack,'conversion_note',coalesce(l->>'conversion_note',''),'conversion_factor',f,
   'qty_base',CASE WHEN q IS NOT NULL AND f IS NOT NULL THEN q*f END,
   'invoice_line_no',nullif(l->>'invoice_line_no','')::integer,'note',coalesce(l->>'note','')));
 END LOOP;
 IF (SELECT count(*) FROM jsonb_array_elements(out_lines))<>(SELECT count(DISTINCT elem->>'line_id') FROM jsonb_array_elements(out_lines)elem) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='معرف سطر استلام مكرر';
 END IF;
 RETURN out_lines;
END $$;

CREATE FUNCTION public.warehouse_opening_save(p_row jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a jsonb:=warehouse_private.actor(true,false); k uuid:=(p_row->>'idempotency_key')::uuid; old warehouse_private.openings;
 prior jsonb; out_row jsonb; snapshot jsonb; l jsonb; q numeric; loc text:=p_row->>'location_id'; ident uuid;
BEGIN
 prior:=warehouse_private.prior_request(k,'opening_save',p_row,a->>'id'); IF prior IS NOT NULL THEN RETURN prior; END IF;
 PERFORM warehouse_private.assert_location(loc);
 IF p_row->>'effective_date' IS DISTINCT FROM '2027-01-01' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الجرد الافتتاحي لهذا المسار بتاريخ 1 يناير 2027'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('warehouse-opening:'||loc,0));
 IF nullif(p_row->>'id','') IS NULL THEN
  IF EXISTS(SELECT 1 FROM warehouse_private.openings WHERE location_id=loc) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='يوجد جرد محفوظ؛ أعد تحميله قبل التعديل'; END IF;
  SELECT jsonb_agg(jsonb_build_object('material_id',id,'name',name,'base_unit',base_unit,'qty_base',NULL,'note','') ORDER BY id)
  INTO snapshot FROM warehouse_private.stock_items WHERE active AND opening_countable;
  IF snapshot IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='جهز كتالوج الأصناف ووحدات العد أولًا'; END IF;
  ident:=gen_random_uuid();
 ELSE
  ident:=(p_row->>'id')::uuid;
  SELECT * INTO old FROM warehouse_private.openings WHERE id=ident AND location_id=loc FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الجرد غير موجود'; END IF;
  IF old.status<>'draft' THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='الجرد المعتمد لا يقبل التعديل'; END IF;
  IF nullif(p_row->>'expected_revision','')::integer IS DISTINCT FROM old.revision THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='تغير الجرد؛ أعد تحميل أحدث نسخة'; END IF;
  snapshot:=old.lines;
 END IF;
 IF jsonb_typeof(p_row->'lines') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='أسطر الجرد مطلوبة'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(p_row->'lines'))<>(SELECT count(DISTINCT x->>'material_id') FROM jsonb_array_elements(p_row->'lines')x) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='صنف مكرر في الجرد'; END IF;
 FOR l IN SELECT * FROM jsonb_array_elements(p_row->'lines') LOOP
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot)s WHERE s->>'material_id'=l->>'material_id') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الصنف خارج نطاق مسودة الجرد'; END IF;
  q:=nullif(l->>'qty_base','')::numeric;
  IF q<0 OR q::text IN('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='كمية الجرد صفر صريح أو رقم موجب، والمجهول يترك فارغًا'; END IF;
  SELECT jsonb_agg(CASE WHEN s->>'material_id'=l->>'material_id' THEN s||jsonb_build_object('qty_base',q,'note',coalesce(l->>'note','')) ELSE s END ORDER BY ord)
  INTO snapshot FROM jsonb_array_elements(snapshot) WITH ORDINALITY x(s,ord);
 END LOOP;
 IF old.id IS NULL THEN
  INSERT INTO warehouse_private.openings(id,location_id,effective_date,lines,created_by,updated_by)
  VALUES(ident,loc,DATE '2027-01-01',snapshot,a->>'id',a->>'id');
 ELSE
  UPDATE warehouse_private.openings SET lines=snapshot,revision=revision+1,updated_by=a->>'id',updated_at=now() WHERE id=ident;
 END IF;
 out_row:=jsonb_build_object('schema_version',1,'opening',warehouse_private.opening_json(ident));
 INSERT INTO warehouse_private.audit(entity,entity_id,action,actor_id,before_data,after_data)
 VALUES('opening',ident,'save',a->>'id',CASE WHEN old.id IS NOT NULL THEN to_jsonb(old) END,out_row->'opening');
 RETURN warehouse_private.finish_request(k,'opening_save',p_row,a->>'id',out_row);
END $$;

CREATE FUNCTION public.warehouse_opening_approve(p_id uuid,p_revision integer,p_idempotency_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a jsonb:=warehouse_private.actor(true,true); old warehouse_private.openings; prior jsonb; out_row jsonb;
 payload jsonb:=jsonb_build_object('p_id',p_id,'p_revision',p_revision);
BEGIN
 prior:=warehouse_private.prior_request(p_idempotency_key,'opening_approve',payload,a->>'id'); IF prior IS NOT NULL THEN RETURN prior; END IF;
 SELECT * INTO old FROM warehouse_private.openings WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الجرد غير موجود'; END IF;
 IF warehouse_private.today()<DATE '2027-01-01' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='اعتماد الجرد يبدأ يوم 1 يناير 2027 بعد العد الفعلي'; END IF;
 IF old.status<>'draft' OR p_revision IS DISTINCT FROM old.revision THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='الجرد تغير أو سبق اعتماده'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(old.lines)l LEFT JOIN warehouse_private.stock_items s ON s.id=l->>'material_id'
  WHERE l->>'qty_base' IS NULL OR s.id IS NULL OR NOT s.opening_countable OR s.base_unit IS DISTINCT FROM l->>'base_unit') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='عدّ كل صنف مشمول بالجرد أو أدخل صفرًا صريحًا، وراجع وحدات الأصناف';
 END IF;
 INSERT INTO warehouse_private.ledger(location_id,material_id,movement_date,kind,qty_base,base_unit,opening_id,actor_id,note)
 SELECT old.location_id,l->>'material_id',old.effective_date,'opening',(l->>'qty_base')::numeric,l->>'base_unit',old.id,a->>'id',coalesce(l->>'note','') FROM jsonb_array_elements(old.lines)l;
 UPDATE warehouse_private.openings SET status='approved',revision=revision+1,approved_by=a->>'id',approved_at=now(),updated_by=a->>'id',updated_at=now() WHERE id=p_id;
 out_row:=jsonb_build_object('schema_version',1,'opening',warehouse_private.opening_json(p_id));
 INSERT INTO warehouse_private.audit(entity,entity_id,action,actor_id,before_data,after_data) VALUES('opening',p_id,'approve',a->>'id',to_jsonb(old),out_row->'opening');
 RETURN warehouse_private.finish_request(p_idempotency_key,'opening_approve',payload,a->>'id',out_row);
END $$;

CREATE FUNCTION public.warehouse_receipt_save(p_row jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a jsonb:=warehouse_private.actor(true,false); k uuid:=(p_row->>'idempotency_key')::uuid; old warehouse_private.receipts; new_row warehouse_private.receipts;
 prior jsonb; out_row jsonb; norm jsonb; loc text:=p_row->>'location_id'; ident uuid:=coalesce(nullif(p_row->>'id','')::uuid,gen_random_uuid());
BEGIN
 prior:=warehouse_private.prior_request(k,'receipt_save',p_row,a->>'id'); IF prior IS NOT NULL THEN RETURN prior; END IF;
 PERFORM warehouse_private.assert_location(loc);
 IF nullif(btrim(p_row->>'batch_ref'),'') IS NULL OR nullif(btrim(p_row->>'supplier'),'') IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='اسم المورد ومرجع دفعة الاستلام مطلوبان'; END IF;
 IF nullif(p_row->>'invoice_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.purchase_invoices WHERE id=p_row->>'invoice_id' AND status<>'rejected' AND kind='invoice') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الفاتورة المرتبطة غير موجودة أو ليست فاتورة شراء صالحة'; END IF;
 norm:=warehouse_private.normalize_lines(p_row->'lines');
 SELECT * INTO old FROM warehouse_private.receipts WHERE id=ident FOR UPDATE;
 IF FOUND THEN
  IF old.status<>'draft' THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='الاستلام المعتمد لا يعدل؛ اعكسه بحركة مرجعية ثم سجل التصحيح'; END IF;
  IF old.location_id<>loc OR nullif(p_row->>'expected_revision','')::integer IS DISTINCT FROM old.revision THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='تغيرت مسودة الاستلام؛ أعد تحميلها'; END IF;
  UPDATE warehouse_private.receipts SET batch_ref=btrim(p_row->>'batch_ref'),supplier=btrim(p_row->>'supplier'),invoice_id=nullif(p_row->>'invoice_id',''),
   received_date=nullif(p_row->>'received_date','')::date,payment_method=coalesce(nullif(p_row->>'payment_method',''),'غير محدد'),note=coalesce(p_row->>'note',''),lines=norm,
   revision=revision+1,updated_by=a->>'id',updated_at=now() WHERE id=ident RETURNING * INTO new_row;
 ELSE
  IF nullif(p_row->>'id','') IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='مسودة الاستلام غير موجودة'; END IF;
  INSERT INTO warehouse_private.receipts(id,location_id,batch_ref,supplier,invoice_id,received_date,payment_method,note,lines,created_by,updated_by)
  VALUES(ident,loc,btrim(p_row->>'batch_ref'),btrim(p_row->>'supplier'),nullif(p_row->>'invoice_id',''),nullif(p_row->>'received_date','')::date,
   coalesce(nullif(p_row->>'payment_method',''),'غير محدد'),coalesce(p_row->>'note',''),norm,a->>'id',a->>'id') RETURNING * INTO new_row;
 END IF;
 out_row:=jsonb_build_object('schema_version',1,'receipt',to_jsonb(new_row));
 INSERT INTO warehouse_private.audit(entity,entity_id,action,actor_id,before_data,after_data) VALUES('receipt',ident,'save',a->>'id',CASE WHEN old.id IS NOT NULL THEN to_jsonb(old) END,to_jsonb(new_row));
 RETURN warehouse_private.finish_request(k,'receipt_save',p_row,a->>'id',out_row);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='مرجع دفعة الاستلام مسجل لهذا المورد في المستودع؛ افتح الدفعة الموجودة';
END $$;

CREATE FUNCTION public.warehouse_receipt_post(p_id uuid,p_revision integer,p_idempotency_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a jsonb:=warehouse_private.actor(true,false); old warehouse_private.receipts; new_row warehouse_private.receipts; inv public.purchase_invoices;
 prior jsonb; out_row jsonb; norm jsonb; l jsonb; source_line jsonb; source_qty numeric; source_factor numeric; cap numeric; already numeric; this_batch numeric;
 checked jsonb:='[]'; payload jsonb:=jsonb_build_object('p_id',p_id,'p_revision',p_revision);
BEGIN
 prior:=warehouse_private.prior_request(p_idempotency_key,'receipt_post',payload,a->>'id'); IF prior IS NOT NULL THEN RETURN prior; END IF;
 SELECT * INTO old FROM warehouse_private.receipts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الاستلام غير موجود'; END IF;
 IF old.status<>'draft' OR p_revision IS DISTINCT FROM old.revision THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='تغير الاستلام أو سبق اعتماده'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('warehouse-location:'||old.location_id,0));
 IF warehouse_private.today()<DATE '2027-01-01' OR old.received_date IS NULL OR old.received_date<DATE '2027-01-01' OR old.received_date>warehouse_private.today() THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='اعتمد الاستلام الفعلي بتاريخ من 1 يناير 2027 إلى اليوم فقط';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM warehouse_private.openings WHERE location_id=old.location_id AND status='approved') THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='اعتمد الجرد الافتتاحي للمستودع أولًا'; END IF;
 norm:=warehouse_private.normalize_lines(old.lines);
 IF jsonb_array_length(norm)=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(norm)x WHERE nullif(x->>'qty_base','')::numeric IS NULL OR (x->>'qty_base')::numeric<=0) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='أدخل الكميات المستلمة فعلًا وتحويلات الوحدات المعلومة لكل سطر';
 END IF;
 IF old.invoice_id IS NOT NULL THEN
  SELECT * INTO inv FROM public.purchase_invoices WHERE id=old.invoice_id FOR UPDATE;
  IF NOT FOUND OR inv.status='rejected' OR inv.kind<>'invoice' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='الفاتورة المرتبطة غير صالحة'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(norm)x WHERE x->>'invoice_line_no' IS NULL) THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='اختر سطر الفاتورة لكل صنف قبل اعتماد الاستلام المرتبط';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(norm)x WHERE x->>'invoice_line_no' IS NOT NULL
    GROUP BY x->>'invoice_line_no' HAVING count(DISTINCT (x->>'material_id')||'|'||(x->>'base_unit'))>1) THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='كل سطر فاتورة يرتبط بصنف محدد ووحدة أساسية واحدة فقط';
  END IF;
 END IF;
 FOR l IN SELECT * FROM jsonb_array_elements(norm) LOOP
  cap:=NULL;
  IF old.invoice_id IS NOT NULL AND nullif(l->>'invoice_line_no','') IS NOT NULL THEN
   source_line:=inv.lines->((l->>'invoice_line_no')::integer-1);
   IF source_line IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='سطر الفاتورة المرتبط غير موجود'; END IF;
   IF EXISTS(SELECT 1 FROM warehouse_private.ledger mv WHERE mv.invoice_id=old.invoice_id
     AND mv.invoice_line_no=(l->>'invoice_line_no')::integer
     AND (mv.material_id<>l->>'material_id' OR mv.base_unit<>l->>'base_unit')) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='سطر الفاتورة مربوط بصنف أو وحدة أساسية مختلفة؛ راجع الاستلام السابق';
   END IF;
   source_qty:=nullif(source_line->>'qty','')::numeric;
   source_factor:=warehouse_private.factor(source_line->>'unit',l->>'base_unit',
      CASE WHEN source_line->>'unit'=l->>'unit' THEN nullif(l->>'units_per_pack','')::numeric END,l->>'conversion_note');
   IF source_qty>0 AND source_factor>0 THEN
    cap:=source_qty*source_factor;
    SELECT coalesce(sum(qty_base),0) INTO already FROM warehouse_private.ledger WHERE invoice_id=old.invoice_id AND invoice_line_no=(l->>'invoice_line_no')::integer;
    SELECT sum((x->>'qty_base')::numeric) INTO this_batch FROM jsonb_array_elements(norm)x WHERE x->>'invoice_line_no'=l->>'invoice_line_no';
    IF already+this_batch>cap THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='إجمالي الاستلام الجزئي يتجاوز كمية سطر الفاتورة المثبتة'; END IF;
   END IF;
  END IF;
  checked:=checked||jsonb_build_array(l||jsonb_build_object('invoice_qty_base',cap,'invoice_quantity_unknown',cap IS NULL));
 END LOOP;
 INSERT INTO warehouse_private.ledger(location_id,material_id,movement_date,kind,qty_base,base_unit,receipt_id,receipt_line_id,invoice_id,invoice_line_no,actor_id,note)
 SELECT old.location_id,posted_line->>'material_id',old.received_date,'receipt',(posted_line->>'qty_base')::numeric,posted_line->>'base_unit',old.id,(posted_line->>'line_id')::uuid,old.invoice_id,
   nullif(posted_line->>'invoice_line_no','')::integer,a->>'id',coalesce(posted_line->>'note','') FROM jsonb_array_elements(checked)posted_line;
 UPDATE warehouse_private.receipts SET status='posted',lines=checked,revision=revision+1,posted_by=a->>'id',posted_at=now(),updated_by=a->>'id',updated_at=now() WHERE id=p_id RETURNING * INTO new_row;
 out_row:=jsonb_build_object('schema_version',1,'receipt',to_jsonb(new_row));
 INSERT INTO warehouse_private.audit(entity,entity_id,action,actor_id,before_data,after_data) VALUES('receipt',p_id,'post',a->>'id',to_jsonb(old),to_jsonb(new_row));
 RETURN warehouse_private.finish_request(p_idempotency_key,'receipt_post',payload,a->>'id',out_row);
END $$;

CREATE FUNCTION public.warehouse_receipt_reverse(p_id uuid,p_revision integer,p_idempotency_key uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a jsonb:=warehouse_private.actor(true,true); old warehouse_private.receipts; new_row warehouse_private.receipts; prior jsonb; out_row jsonb;
 payload jsonb:=jsonb_build_object('p_id',p_id,'p_revision',p_revision,'reason',p_reason);
BEGIN
 prior:=warehouse_private.prior_request(p_idempotency_key,'receipt_reverse',payload,a->>'id'); IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='سبب عكس الاستلام مطلوب'; END IF;
 SELECT * INTO old FROM warehouse_private.receipts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR old.status<>'posted' OR p_revision IS DISTINCT FROM old.revision THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='الاستلام تغير أو سبق عكسه'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('warehouse-location:'||old.location_id,0));
 IF old.invoice_id IS NOT NULL THEN PERFORM 1 FROM public.purchase_invoices WHERE id=old.invoice_id FOR UPDATE; END IF;
 INSERT INTO warehouse_private.ledger(location_id,material_id,movement_date,kind,qty_base,base_unit,receipt_id,receipt_line_id,invoice_id,invoice_line_no,reverses_id,actor_id,note)
 SELECT location_id,material_id,warehouse_private.today(),'reversal',-qty_base,base_unit,receipt_id,receipt_line_id,invoice_id,invoice_line_no,id,a->>'id',p_reason
 FROM warehouse_private.ledger WHERE receipt_id=p_id AND kind='receipt';
 UPDATE warehouse_private.receipts SET status='reversed',revision=revision+1,reversed_by=a->>'id',reversed_at=now(),reversal_reason=p_reason,updated_by=a->>'id',updated_at=now() WHERE id=p_id RETURNING * INTO new_row;
 out_row:=jsonb_build_object('schema_version',1,'receipt',to_jsonb(new_row));
 INSERT INTO warehouse_private.audit(entity,entity_id,action,actor_id,before_data,after_data) VALUES('receipt',p_id,'reverse',a->>'id',to_jsonb(old),to_jsonb(new_row));
 RETURN warehouse_private.finish_request(p_idempotency_key,'receipt_reverse',payload,a->>'id',out_row);
END $$;

CREATE FUNCTION public.warehouse_overview(p_location text DEFAULT 'main_warehouse',p_as_of date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,warehouse_private AS $$
DECLARE a jsonb:=warehouse_private.actor(false,false); o warehouse_private.openings; d date:=coalesce(p_as_of,warehouse_private.today()); result jsonb;
BEGIN
 PERFORM warehouse_private.assert_location(p_location);
 IF d>warehouse_private.today() THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='لا تعرض رصيدًا مستقبليًا'; END IF;
 SELECT * INTO o FROM warehouse_private.openings WHERE location_id=p_location;
 SELECT jsonb_build_object(
  'schema_version',1,'cutover_date','2027-01-01','as_of',d,
  'location',(SELECT to_jsonb(x) FROM warehouse_private.locations x WHERE id=p_location),
  'permissions',jsonb_build_object('can_read',true,'can_write',a->>'role' IN('owner','chef'),'can_approve',a->>'role'='owner'),
  'materials',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'category',s.category,'base_unit',s.base_unit,'active',s.active,'opening_countable',s.opening_countable) ORDER BY s.category,s.name),'[]') FROM warehouse_private.stock_items s WHERE active AND opening_countable),
  'catalog_warnings',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'reason','يحتاج تعريف صنف ووحدة عد محددة قبل إدراجه بالجرد')),'[]') FROM warehouse_private.stock_items WHERE active AND NOT opening_countable),
  'opening',warehouse_private.opening_json(o.id),
  'balances',(SELECT coalesce(jsonb_agg(jsonb_build_object('material_id',s.id,'base_unit',s.base_unit,'qty_base',
      CASE WHEN o.status='approved' AND d>=o.effective_date AND EXISTS(SELECT 1 FROM jsonb_array_elements(o.lines)l WHERE l->>'material_id'=s.id)
      THEN (SELECT sum(qty_base) FROM warehouse_private.ledger WHERE location_id=p_location AND material_id=s.id AND movement_date<=d) END) ORDER BY s.id),'[]')
    FROM warehouse_private.stock_items s WHERE active AND opening_countable),
  'receipts',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id DESC),'[]') FROM (SELECT * FROM warehouse_private.receipts WHERE location_id=p_location ORDER BY created_at DESC,id DESC LIMIT 100)x),
  'movements',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]') FROM (SELECT * FROM warehouse_private.ledger WHERE location_id=p_location AND movement_date<=d ORDER BY created_at DESC LIMIT 200)x),
  'invoices',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',pi.id,'invoice_no',pi.invoice_no,'invoice_date',pi.invoice_date,'supplier',pi.supplier,
    'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('line_no',ord,'name',source_line->>'name','qty',source_line->'qty','unit',source_line->>'unit') ORDER BY ord),'[]')
       FROM jsonb_array_elements(pi.lines) WITH ORDINALITY x(source_line,ord))) ORDER BY pi.invoice_date DESC NULLS LAST,pi.id),'[]')
    FROM public.purchase_invoices pi WHERE pi.id IN(
     SELECT id FROM (SELECT id FROM public.purchase_invoices WHERE kind='invoice' AND status<>'rejected' ORDER BY invoice_date DESC NULLS LAST,id LIMIT 100) recent_invoices
     UNION
     SELECT invoice_id FROM (SELECT invoice_id FROM warehouse_private.receipts WHERE location_id=p_location ORDER BY created_at DESC,id DESC LIMIT 100) recent_receipts WHERE invoice_id IS NOT NULL)),
  'warnings',jsonb_build_array('الرصيد المعروض افتتاح معتمد + الاستلامات المسجلة وعكسها فقط؛ الصرف والاستهلاك والتحويلات غير مشمولة'),
  'balance_scope','opening_and_receipts_only','is_complete_stock_balance',false)
 INTO result;
 RETURN result;
END $$;

CREATE FUNCTION warehouse_private.prevent_history_edit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='سجل المخزون غير قابل للحذف أو التعديل؛ استخدم حركة عكس مرجعية'; END $$;
CREATE TRIGGER warehouse_ledger_immutable BEFORE UPDATE OR DELETE ON warehouse_private.ledger FOR EACH ROW EXECUTE FUNCTION warehouse_private.prevent_history_edit();
CREATE TRIGGER warehouse_audit_immutable BEFORE UPDATE OR DELETE ON warehouse_private.audit FOR EACH ROW EXECUTE FUNCTION warehouse_private.prevent_history_edit();
CREATE TRIGGER warehouse_requests_immutable BEFORE UPDATE OR DELETE ON warehouse_private.requests FOR EACH ROW EXECUTE FUNCTION warehouse_private.prevent_history_edit();

CREATE FUNCTION warehouse_private.protect_catalog_unit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,warehouse_private AS $$
BEGIN
 IF NEW.base_unit IS DISTINCT FROM OLD.base_unit AND
   (EXISTS(SELECT 1 FROM warehouse_private.ledger WHERE material_id=OLD.id)
    OR EXISTS(SELECT 1 FROM warehouse_private.openings o,jsonb_array_elements(o.lines)l WHERE l->>'material_id'=OLD.id)) THEN
  RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='وحدة صنف مستخدم في جرد أو حركة لا تعدل؛ أنشئ صنفًا محددًا جديدًا';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER warehouse_stock_item_unit_immutable BEFORE UPDATE ON warehouse_private.stock_items FOR EACH ROW EXECUTE FUNCTION warehouse_private.protect_catalog_unit();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA warehouse_private FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA warehouse_private TO service_role;
REVOKE ALL ON FUNCTION public.warehouse_opening_save(jsonb), public.warehouse_opening_approve(uuid,integer,uuid),
 public.warehouse_receipt_save(jsonb),public.warehouse_receipt_post(uuid,integer,uuid),
 public.warehouse_receipt_reverse(uuid,integer,uuid,text),public.warehouse_overview(text,date)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.warehouse_opening_save(jsonb), public.warehouse_opening_approve(uuid,integer,uuid),
 public.warehouse_receipt_save(jsonb),public.warehouse_receipt_post(uuid,integer,uuid),
 public.warehouse_receipt_reverse(uuid,integer,uuid,text),public.warehouse_overview(text,date)
 TO service_role;

COMMIT;
