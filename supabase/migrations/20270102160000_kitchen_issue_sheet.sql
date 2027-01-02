-- A complete issue sheet, independent of invoice posting delays, with role-specific balances.
-- Replace the two existing functions in place to retain their ACLs. The session actor guards all reads and writes.
CREATE OR REPLACE FUNCTION public.ph_kitchen_day(p_day date, p_change jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'warehouse_private', 'pg_temp'
AS $function$
DECLARE
 actor_info jsonb:=warehouse_private.actor(p_change IS NOT NULL,false);
 start_day date:=p_day-((extract(dow from p_day)::int+1)%7);
 opened boolean; m stock_items; old kitchen_day; r kitchen_day; prev numeric;
 changes jsonb; entry jsonb; bulk boolean; item text; sample jsonb; output jsonb; measured numeric;
BEGIN
 IF p_day IS NULL OR p_day>warehouse_private.today() THEN RAISE EXCEPTION 'اختر تاريخ الطبخ الفعلي'; END IF;
 SELECT EXISTS(SELECT 1 FROM openings WHERE location_id='main_warehouse' AND status='approved' AND effective_date<=p_day) INTO opened;
 IF p_change IS NOT NULL THEN
  -- Issues are observations. Only approved openings and posted receipts create incoming stock.
  IF p_day<'2027-01-01' THEN RAISE EXCEPTION 'اختر تاريخ صرف من ١ يناير ٢٠٢٧'; END IF;
  bulk:=p_change ? 'issues';
  changes:=CASE WHEN bulk THEN p_change->'issues' ELSE jsonb_build_array(p_change) END;
  IF jsonb_typeof(changes) IS DISTINCT FROM 'array' OR jsonb_array_length(changes) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'راجع قائمة الصرف'; END IF;
  IF (SELECT count(DISTINCT j->>'material_id') FROM jsonb_array_elements(changes) j)<>jsonb_array_length(changes) THEN
    RAISE EXCEPTION 'اختر كل صنف مرة واحدة واكتب إجمالي اليوم'; END IF;
  -- Stable lock order, one transaction and a single returned snapshot for the entire review.
  FOR entry IN SELECT j FROM jsonb_array_elements(changes) j ORDER BY j->>'material_id' LOOP
   item:=entry->>'material_id';
   SELECT * INTO m FROM stock_items WHERE id=item AND active AND opening_countable AND id NOT IN ('herbs','veg_more','RAW-038','PROT-tuna') FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير متاح للصرف'; END IF;
   SELECT * INTO old FROM kitchen_day WHERE work_date=p_day AND material_id=item;
   IF (entry->>'revision')::int IS DISTINCT FROM coalesce(old.revision,0) THEN RAISE EXCEPTION 'تغيّر السجل، أعد تحميل اليوم قبل التعديل'; END IF;
   SELECT coalesce((SELECT held FROM kitchen_day WHERE material_id=item AND work_date<p_day ORDER BY work_date DESC LIMIT 1),0) INTO prev;
   IF (entry->>'carried')::numeric IS DISTINCT FROM prev THEN RAISE EXCEPTION 'تغيّر رصيد الخام السابق، أعد تحميل اليوم'; END IF;
   IF bulk THEN
     IF old.ready IS NOT NULL THEN RAISE EXCEPTION 'افتح سجل الإنتاج لتعديل %', m.name; END IF;
     -- Never accept a production edit in an issue batch. Preserve returns, samples and allocations.
     entry:=coalesce(to_jsonb(old),'{}'::jsonb)||jsonb_build_object('issued',entry->'issued');
   END IF;
   r.work_date:=p_day; r.material_id:=item; r.base_unit:=m.base_unit;
   r.issued:=(entry->>'issued')::numeric; r.carried:=prev;
   r.returned:=coalesce((entry->>'returned')::numeric,0); r.held:=coalesce((entry->>'held')::numeric,0);
   r.ready:=(entry->>'ready')::numeric; r.remaining:=(entry->>'remaining')::numeric;
   r.waste:=(entry->>'waste')::numeric; r.reason:=nullif(btrim(entry->>'reason'),'');
   r.target_pct:=CASE WHEN m.base_unit='جم' THEN kitchen_target(item) END;
   r.sample_before:=(entry->>'sample_before')::numeric; r.sample_after:=(entry->>'sample_after')::numeric;
   r.to_order:=coalesce((entry->>'to_order')::numeric,old.to_order,0);
   IF r.to_order>0 AND (m.base_unit<>'جم' OR (item NOT IN ('PROT-salmon','PROT-fish_fillet') AND item NOT IN ('PROT-beef_fillet','PROT-beef_striploin','PROT-beef_forequarter','PROT-beef_brisket'))) THEN RAISE EXCEPTION 'راجع صنف المتبل'; END IF;
   IF r.issued IS NULL OR EXISTS(SELECT 1 FROM unnest(array[r.issued,r.to_order,r.returned,r.held,r.ready,r.remaining,r.waste,r.sample_before,r.sample_after]) x
   WHERE x<0 OR x>1000000000 OR x<>trunc(x)) THEN RAISE EXCEPTION 'راجع الكميات ووحدة القياس'; END IF;
   measured:=r.issued+prev-r.returned-r.held-r.to_order;
   IF measured<0 THEN RAISE EXCEPTION 'راجع المرتجع والخام المتبقي والمخصص للطلبات في %', m.name; END IF;
   IF EXISTS(SELECT 1 FROM kitchen_day WHERE material_id=item AND work_date>p_day) AND
     (r.held<>coalesce(old.held,prev) OR r.issued-r.returned<>coalesce(old.issued-old.returned,0)) THEN
      RAISE EXCEPTION 'يوجد صرف لاحق مرتبط بهذا الرصيد، راجع المسؤول قبل تغيير الكميات'; END IF;
   IF old.ready IS NOT NULL AND r.ready IS NULL THEN RAISE EXCEPTION 'لا يمكن استبدال إنتاج محفوظ بصرف فقط'; END IF;
   IF (r.ready IS NULL)<>(r.remaining IS NULL) OR r.remaining>r.ready OR (r.ready IS NOT NULL AND r.waste IS NULL)
     OR (r.ready>0 AND measured=0) THEN RAISE EXCEPTION 'تحقق من الخام والجاهز والمتبقي والهدر'; END IF;
   IF (r.waste>0 AND r.reason IS NULL) OR length(r.reason)>250 THEN RAISE EXCEPTION 'أدخل سبب الهدر في حدود 250 حرفًا'; END IF;
   IF old.sample_before IS NOT NULL AND r.sample_before IS NULL THEN RAISE EXCEPTION 'العينة المسجلة لا تُحذف عند التعديل'; END IF;
   IF r.sample_before IS NOT NULL OR r.sample_after IS NOT NULL THEN
     IF r.target_pct IS NULL OR r.sample_before IS NULL OR r.sample_after IS NULL OR r.sample_before<=0 OR r.sample_after>r.sample_before OR r.sample_before>r.issued+prev-r.returned THEN RAISE EXCEPTION 'راجع وزني العينة من نفس كمية الخام'; END IF;
     IF EXISTS(SELECT 1 FROM kitchen_day WHERE week_start=start_day AND sample_before IS NOT NULL AND (work_date,material_id)<>(p_day,item)) THEN RAISE EXCEPTION 'تم تسجيل عينة هذا الأسبوع بالفعل'; END IF;
   END IF;
   r.revision:=coalesce(old.revision,0)+1; r.changed_by:=actor_info->>'id';
   INSERT INTO kitchen_day(work_date,material_id,base_unit,issued,returned,carried,held,to_order,ready,remaining,waste,reason,target_pct,sample_before,sample_after,revision,changed_by)
   VALUES(p_day,item,m.base_unit,r.issued,r.returned,prev,r.held,r.to_order,r.ready,r.remaining,r.waste,r.reason,r.target_pct,r.sample_before,r.sample_after,r.revision,r.changed_by)
   ON CONFLICT(work_date,material_id) DO UPDATE SET issued=excluded.issued,returned=excluded.returned,carried=excluded.carried,held=excluded.held,to_order=excluded.to_order,
   ready=excluded.ready,remaining=excluded.remaining,waste=excluded.waste,reason=excluded.reason,sample_before=excluded.sample_before,sample_after=excluded.sample_after,revision=excluded.revision,changed_by=excluded.changed_by,changed_at=now()
   RETURNING * INTO r;
   INSERT INTO kitchen_history VALUES(p_day,item,r.revision,to_jsonb(r));
  END LOOP;
 END IF;
 SELECT jsonb_build_object('id',material_id,'date',work_date,'name',s.name) INTO sample FROM kitchen_day k JOIN stock_items s ON s.id=k.material_id WHERE k.week_start=start_day AND k.sample_before IS NOT NULL;
 WITH incoming AS (SELECT material_id,sum(qty_base) qty FROM ledger WHERE location_id='main_warehouse' AND movement_date<=p_day GROUP BY material_id),
 deductions AS (SELECT material_id,sum(issued-returned) net, count(*) FILTER (WHERE work_date>p_day-30 AND issued>0) freq FROM kitchen_day WHERE work_date<=p_day GROUP BY material_id),
 prior AS (SELECT DISTINCT ON(material_id) material_id,held FROM kitchen_day WHERE work_date<p_day ORDER BY material_id,work_date DESC)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'unit',s.base_unit,
 'balance',CASE WHEN actor_info->>'role' IN ('owner','accountant') AND opened THEN i.qty-coalesce(d.net,0) END,
 'net',CASE WHEN actor_info->>'role' IN ('owner','accountant') THEN coalesce(d.net,0) END,
 'frequency',coalesce(d.freq,0),'carried',coalesce(p.held,0),
 'target',CASE WHEN s.base_unit='جم' THEN kitchen_target(s.id) END,'row',to_jsonb(k)-'changed_by')
 ORDER BY kitchen_target(s.id) NULLS LAST,s.name),'[]'::jsonb)
 INTO output FROM stock_items s LEFT JOIN incoming i ON i.material_id=s.id LEFT JOIN deductions d ON d.material_id=s.id
 LEFT JOIN prior p ON p.material_id=s.id LEFT JOIN kitchen_day k ON k.work_date=p_day AND k.material_id=s.id
 WHERE p_day>='2027-01-01' AND s.active AND s.opening_countable AND s.id NOT IN ('herbs','veg_more','RAW-038','PROT-tuna');
 RETURN jsonb_build_object('issue_sheet',true,'opened',opened,'day',p_day,'week',start_day,'sample',sample,'items',output,'write',p_day>='2027-01-01' AND actor_info->>'role' IN ('owner','chef'));
END $function$;

CREATE OR REPLACE FUNCTION public.warehouse_overview(p_location text DEFAULT 'main_warehouse'::text, p_as_of date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'warehouse_private'
AS $function$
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
 IF a->>'role'='chef' THEN
   result:=result||jsonb_build_object('balances','[]'::jsonb);
 END IF;
 RETURN result;
END $function$;
