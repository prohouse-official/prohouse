-- One editable daily total per material. The signed warehouse effect is returned - issued.
-- All amounts use the stock item's base unit. The sample is part of the same input, never a movement.
CREATE TABLE warehouse_private.kitchen_day (
 work_date date NOT NULL CHECK(work_date>=date '2027-01-01'),
 material_id text NOT NULL REFERENCES warehouse_private.stock_items(id),
 base_unit text NOT NULL,
 issued numeric NOT NULL CHECK(issued>=0),
 returned numeric NOT NULL CHECK(returned>=0),
 carried numeric NOT NULL CHECK(carried>=0),
 held numeric NOT NULL CHECK(held>=0),
 raw_used numeric GENERATED ALWAYS AS (issued-returned+carried-held) STORED,
 ready numeric CHECK(ready>=0), remaining numeric CHECK(remaining>=0 AND remaining<=ready),
 waste numeric CHECK(waste>=0), reason text,
 target_pct numeric, sample_before numeric, sample_after numeric,
 week_start date GENERATED ALWAYS AS (work_date-((extract(dow from work_date)::int+1)%7)) STORED,
 revision int NOT NULL, changed_by text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(work_date,material_id),
 CHECK (issued-returned+carried-held>=0),
 CHECK (waste IS NULL OR waste=0 OR nullif(btrim(reason),'') IS NOT NULL),
 CHECK ((sample_before IS NULL AND sample_after IS NULL) OR
   (sample_before IS NOT NULL AND sample_after IS NOT NULL AND sample_before>0 AND sample_after BETWEEN 0 AND sample_before AND target_pct IS NOT NULL))
);
CREATE UNIQUE INDEX kitchen_single_sample ON warehouse_private.kitchen_day(week_start) WHERE sample_before IS NOT NULL;
CREATE INDEX kitchen_material_days ON warehouse_private.kitchen_day(material_id,work_date);
CREATE TABLE warehouse_private.kitchen_history (
 work_date date NOT NULL, material_id text NOT NULL, revision int NOT NULL,
 snapshot jsonb NOT NULL, PRIMARY KEY(work_date,material_id,revision)
);
ALTER TABLE warehouse_private.kitchen_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_private.kitchen_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON warehouse_private.kitchen_day,warehouse_private.kitchen_history FROM public,anon,authenticated;
CREATE FUNCTION warehouse_private.kitchen_target(m text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN m='PROT-chicken_breast' OR m IN ('PROT-beef_fillet','PROT-beef_forequarter','PROT-beef_striploin','PROT-beef_mince','PROT-beef_brisket') THEN 55
 WHEN m='PROT-shrimp' THEN 30 WHEN m='PROT-fish_fillet' THEN 40 WHEN m='PROT-salmon' THEN 75 END
$$;
REVOKE ALL ON FUNCTION warehouse_private.kitchen_target(text) FROM public,anon,authenticated;

CREATE FUNCTION public.ph_kitchen_day(p_day date,p_change jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,warehouse_private,pg_temp AS $$
DECLARE
 actor_info jsonb:=warehouse_private.actor(p_change IS NOT NULL,false);
 start_day date:=p_day-((extract(dow from p_day)::int+1)%7);
 opened boolean; m stock_items; old kitchen_day; r kitchen_day; prev numeric; stock numeric;
 vals jsonb; item text; sample jsonb; output jsonb; measured numeric;
BEGIN
 IF p_day IS NULL OR p_day>warehouse_private.today() THEN RAISE EXCEPTION 'اختر تاريخ الطبخ الفعلي'; END IF;
 SELECT EXISTS(SELECT 1 FROM openings WHERE location_id='main_warehouse' AND status='approved' AND effective_date<=p_day) INTO opened;
 IF p_change IS NOT NULL THEN
  IF NOT opened OR p_day<'2027-01-01' THEN RAISE EXCEPTION 'الصرف يبدأ بعد اعتماد الافتتاح'; END IF;
  item:=p_change->>'material_id';
  SELECT * INTO m FROM stock_items WHERE id=item AND active AND opening_countable AND id NOT IN ('herbs','veg_more','RAW-038','PROT-tuna') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير متاح للصرف'; END IF;
  SELECT * INTO old FROM kitchen_day WHERE work_date=p_day AND material_id=item;
  IF (p_change->>'revision')::int IS DISTINCT FROM coalesce(old.revision,0) THEN RAISE EXCEPTION 'تغيّر السجل، أعد تحميل اليوم قبل التعديل'; END IF;
  SELECT coalesce((SELECT held FROM kitchen_day WHERE material_id=item AND work_date<p_day ORDER BY work_date DESC LIMIT 1),0) INTO prev;
  IF (p_change->>'carried')::numeric IS DISTINCT FROM prev THEN RAISE EXCEPTION 'تغيّر رصيد الخام السابق، أعد تحميل اليوم'; END IF;
  IF NOT EXISTS(SELECT 1 FROM ledger WHERE location_id='main_warehouse' AND material_id=item AND movement_date<=p_day) THEN RAISE EXCEPTION 'لم يتم إثبات رصيد هذا الصنف'; END IF;
  SELECT coalesce(sum(qty_base),0) INTO stock FROM ledger WHERE location_id='main_warehouse' AND material_id=item AND movement_date<=p_day;
  stock:=stock-coalesce((SELECT sum(issued-returned) FROM kitchen_day WHERE material_id=item AND work_date<p_day),0);
  r.work_date:=p_day; r.material_id:=item; r.base_unit:=m.base_unit;
  r.issued:=(p_change->>'issued')::numeric; r.carried:=prev;
  r.returned:=coalesce((p_change->>'returned')::numeric,0); r.held:=coalesce((p_change->>'held')::numeric,0);
  r.ready:=(p_change->>'ready')::numeric; r.remaining:=(p_change->>'remaining')::numeric;
  r.waste:=(p_change->>'waste')::numeric; r.reason:=nullif(btrim(p_change->>'reason'),'');
  r.target_pct:=CASE WHEN m.base_unit='جم' THEN kitchen_target(item) END;
  r.sample_before:=(p_change->>'sample_before')::numeric; r.sample_after:=(p_change->>'sample_after')::numeric;
  IF r.issued IS NULL OR EXISTS(SELECT 1 FROM unnest(array[r.issued,r.returned,r.held,r.ready,r.remaining,r.waste,r.sample_before,r.sample_after]) x
  WHERE x<0 OR x>1000000000 OR x<>trunc(x)) THEN RAISE EXCEPTION 'راجع الكميات ووحدة القياس'; END IF;
  measured:=r.issued+prev-r.returned-r.held;
  IF r.issued>stock OR measured<0 THEN RAISE EXCEPTION 'الصرف يتجاوز رصيد المستودع أو أن المرتجع والخام المتبقي أكبر من المتاح'; END IF;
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
  INSERT INTO kitchen_day(work_date,material_id,base_unit,issued,returned,carried,held,ready,remaining,waste,reason,target_pct,sample_before,sample_after,revision,changed_by)
  VALUES(p_day,item,m.base_unit,r.issued,r.returned,prev,r.held,r.ready,r.remaining,r.waste,r.reason,r.target_pct,r.sample_before,r.sample_after,r.revision,r.changed_by)
  ON CONFLICT(work_date,material_id) DO UPDATE SET issued=excluded.issued,returned=excluded.returned,carried=excluded.carried,held=excluded.held,
  ready=excluded.ready,remaining=excluded.remaining,waste=excluded.waste,reason=excluded.reason,sample_before=excluded.sample_before,sample_after=excluded.sample_after,revision=excluded.revision,changed_by=excluded.changed_by,changed_at=now()
  RETURNING * INTO r;
  INSERT INTO kitchen_history VALUES(p_day,item,r.revision,to_jsonb(r));
 END IF;
 SELECT jsonb_build_object('id',material_id,'date',work_date,'name',s.name) INTO sample FROM kitchen_day k JOIN stock_items s ON s.id=k.material_id WHERE k.week_start=start_day AND k.sample_before IS NOT NULL;
 WITH incoming AS (SELECT material_id,sum(qty_base) qty FROM ledger WHERE location_id='main_warehouse' AND movement_date<=p_day GROUP BY material_id),
 deductions AS (SELECT material_id,sum(issued-returned) net FROM kitchen_day WHERE work_date<=p_day GROUP BY material_id),
 prior AS (SELECT DISTINCT ON(material_id) material_id,held FROM kitchen_day WHERE work_date<p_day ORDER BY material_id,work_date DESC)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'unit',s.base_unit,
 'balance',i.qty-coalesce(d.net,0),'net',coalesce(d.net,0),'carried',coalesce(p.held,0),
 'target',CASE WHEN s.base_unit='جم' THEN kitchen_target(s.id) END,'row',to_jsonb(k)-'changed_by')
 ORDER BY kitchen_target(s.id) NULLS LAST,s.name),'[]'::jsonb)
 INTO output FROM stock_items s JOIN incoming i ON i.material_id=s.id LEFT JOIN deductions d ON d.material_id=s.id
 LEFT JOIN prior p ON p.material_id=s.id LEFT JOIN kitchen_day k ON k.work_date=p_day AND k.material_id=s.id
 WHERE opened AND s.active AND s.opening_countable AND s.id NOT IN ('herbs','veg_more','RAW-038','PROT-tuna')
 AND (i.qty>0 OR d.net IS NOT NULL OR p.held>0 OR k.revision IS NOT NULL);
 RETURN jsonb_build_object('opened',opened,'day',p_day,'week',start_day,'sample',sample,'items',output,'write',actor_info->>'role' IN ('owner','chef'));
END $$;
REVOKE ALL ON FUNCTION public.ph_kitchen_day(date,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ph_kitchen_day(date,jsonb) TO authenticated,anon;
NOTIFY pgrst,'reload schema';
