-- Restaurant raw marinated stock is counted by weight, not posted as another warehouse issue.
create table warehouse_private.marinade_log (
 id bigint generated always as identity primary key,
 revision integer not null unique,
 kind text not null check(kind in ('before','handoff')),
 "at" timestamp without time zone not null,
 weights jsonb not null, changes jsonb not null, note text,
 handoff_id bigint references warehouse_private.marinade_log(id),
 usage jsonb, recorded_by text not null, recorded_at timestamptz not null default now()
);
create table warehouse_private.marinade_revisions (
 revision integer primary key, snapshot jsonb not null
);
alter table warehouse_private.marinade_log enable row level security;
alter table warehouse_private.marinade_revisions enable row level security;
revoke all on warehouse_private.marinade_log, warehouse_private.marinade_revisions from public,anon,authenticated;

create function public.ph_marinade(p_event jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,warehouse_private,pg_temp as $body$
declare
 a jsonb:=warehouse_private.actor(p_event is not null,false);
 cur marinade_log; prior marinade_log; n marinade_log; first_day date;
 item text; keyname text; arr text[]:=array['salmon','steak','fish']; adj jsonb; x numeric;
 edit boolean; hist jsonb; sales jsonb:='[]'; counts jsonb;
begin
 if p_event is not null then
  perform pg_advisory_xact_lock(231249,44023);
 end if;
 select * into cur from marinade_log order by id desc limit 1;
 if p_event is not null then
  if (p_event->>'expected')::int is distinct from coalesce(cur.revision,0) then raise exception 'تغيّر آخر وزن، حدّث الصفحة قبل الحفظ'; end if;
  edit:=coalesce((p_event->>'edit')::boolean,false);
  n.kind:=p_event->>'kind';
  if n.kind is null or n.kind not in ('before','handoff') then raise exception 'اختر مرحلة الوزن'; end if;
  if edit then
   if cur.id is null or n.kind<>cur.kind then raise exception 'يمكن تعديل آخر وزن فقط'; end if;
   select * into prior from marinade_log where id<cur.id order by id desc limit 1;
  else
   prior:=cur;
  end if;
  if prior.kind=n.kind then raise exception 'هذه المرحلة مسجّلة، اختر تعديل آخر وزن'; end if;
  if (p_event->>'at') is null or (p_event->>'at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$' then raise exception 'راجع تاريخ ووقت الوزن'; end if;
  n."at":=(p_event->>'at')::timestamp;
  if n."at">(now() at time zone 'Asia/Riyadh') or not isfinite(n."at") or n."at"<=prior."at" then raise exception 'أدخل وقت الوزن الفعلي بعد آخر قراءة ودون تاريخ مستقبلي'; end if;
  n.weights:=p_event->'weights'; n.changes:=coalesce(p_event->'changes','{}'::jsonb);
  n.note:=nullif(btrim(p_event->>'note'),'');
  if length(n.note)>350 then raise exception 'الملاحظة لا تتجاوز 350 حرفًا'; end if;
  if jsonb_typeof(n.weights) is distinct from 'object' or jsonb_typeof(n.changes) is distinct from 'object' then raise exception 'راجع خانات الوزن'; end if;
  if n.weights-arr <> '{}'::jsonb or n.changes-arr <> '{}'::jsonb then raise exception 'صنف غير معرّف'; end if;
  if prior.kind='handoff' and n.kind='before' then n.handoff_id:=prior.id; counts:='{}'::jsonb;
  elsif n.changes<>'{}'::jsonb then raise exception 'حركات التشغيل تسجل عند العودة فقط'; end if;
  foreach item in array arr loop
   if jsonb_typeof(n.weights->item) is distinct from 'number' then raise exception 'اكتب وزن كل صنف أو صفرًا إذا نفد'; end if;
   x:=(n.weights->>item)::numeric;
   if x<0 or x>10000000 or x<>trunc(x) then raise exception 'راجع الوزن بالجرام'; end if;
   adj:=coalesce(n.changes->item,'{}'::jsonb);
   if jsonb_typeof(adj)<>'object' or adj-array['added','waste','moved']<>'{}'::jsonb then raise exception 'راجع الحركات'; end if;
   foreach keyname in array array['added','waste','moved'] loop
    if adj?keyname then
     if jsonb_typeof(adj->keyname)<>'number' then raise exception 'راجع حركات التشغيل'; end if;
     x:=(adj->>keyname)::numeric;
     if x<0 or x>10000000 or x<>trunc(x) then raise exception 'راجع كمية الحركة'; end if;
    end if;
   end loop;
   if n.handoff_id is not null then
    counts:=counts||jsonb_build_object(item,(prior.weights->>item)::numeric+coalesce((adj->>'added')::numeric,0)
       -coalesce((adj->>'moved')::numeric,0)-coalesce((adj->>'waste')::numeric,0)-(n.weights->>item)::numeric);
   end if;
  end loop;
  n.revision:=coalesce(cur.revision,0)+1;
  if edit then
    update marinade_log set revision=n.revision, "at"=n."at",weights=n.weights, changes=n.changes, note=n.note,usage=counts,recorded_by=a->>'id',recorded_at=now()
    where id=cur.id returning * into cur;
  else
    insert into marinade_log(revision,kind,"at",weights,changes,note,handoff_id,usage,recorded_by)
    values(n.revision,n.kind,n."at",n.weights,n.changes,n.note,n.handoff_id,counts,a->>'id') returning * into cur;
  end if;
  insert into marinade_revisions values(cur.revision,to_jsonb(cur));
 end if;
 select coalesce(jsonb_agg(to_jsonb(h)-'recorded_by' order by h.id desc),'[]'::jsonb),min(h."at")::date into hist,first_day
 from (select * from marinade_log order by id desc limit 32) h;
 if a->>'role' in ('owner','accountant') and first_day is not null then
  select coalesce(jsonb_agg(to_jsonb(t) order by t.day desc,t.product),'[]'::jsonb) into sales from (
   select s.date as day,s.product,sum(s.qty) as qty,max(s.imported_at) as loaded,
     case when s.product in ('سالمون مشوي','سالمون سبيشال') then 'salmon'
          when s.product in ('سمك فيليه مشوي','سمك فيليه سبيشال') then 'fish'
          when s.product='باربكيو ستيك' then 'steak' else 'review' end as item
   from public.tabsense_product_sales s where s.branch='الروضة' and s.date>=to_char(first_day-1,'YYYY-MM-DD')
   and s.date<=to_char(warehouse_private.today(),'YYYY-MM-DD') and s.product~'ستيك|سلمون|سالمون|سمك|فيليه'
   group by s.date,s.product
  ) t;
 end if;
 return jsonb_build_object('last',hist->0,'history',hist,'sales',sales,'view_sales',a->>'role' in ('owner','accountant'),'write',a->>'role' in ('owner','chef'));
end $body$;
revoke all on function public.ph_marinade(jsonb) from public;
grant execute on function public.ph_marinade(jsonb) to anon,authenticated;
notify pgrst,'reload schema';

ALTER TABLE warehouse_private.kitchen_day ADD COLUMN to_order numeric NOT NULL DEFAULT 0 CHECK (to_order>=0 AND to_order<=issued-returned+carried-held);
CREATE OR REPLACE FUNCTION public.ph_kitchen_day(p_day date, p_change jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'warehouse_private', 'pg_temp'
AS $function$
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
  r.to_order:=coalesce((p_change->>'to_order')::numeric,old.to_order,0);
  IF r.to_order>0 AND (m.base_unit<>'جم' OR (item NOT IN ('PROT-salmon','PROT-fish_fillet') AND item NOT IN ('PROT-beef_fillet','PROT-beef_striploin','PROT-beef_forequarter','PROT-beef_brisket'))) THEN RAISE EXCEPTION 'راجع صنف المتبل'; END IF;
  IF r.issued IS NULL OR EXISTS(SELECT 1 FROM unnest(array[r.issued,r.to_order,r.returned,r.held,r.ready,r.remaining,r.waste,r.sample_before,r.sample_after]) x
  WHERE x<0 OR x>1000000000 OR x<>trunc(x)) THEN RAISE EXCEPTION 'راجع الكميات ووحدة القياس'; END IF;
  measured:=r.issued+prev-r.returned-r.held-r.to_order;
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
  INSERT INTO kitchen_day(work_date,material_id,base_unit,issued,returned,carried,held,to_order,ready,remaining,waste,reason,target_pct,sample_before,sample_after,revision,changed_by)
  VALUES(p_day,item,m.base_unit,r.issued,r.returned,prev,r.held,r.to_order,r.ready,r.remaining,r.waste,r.reason,r.target_pct,r.sample_before,r.sample_after,r.revision,r.changed_by)
  ON CONFLICT(work_date,material_id) DO UPDATE SET issued=excluded.issued,returned=excluded.returned,carried=excluded.carried,held=excluded.held,to_order=excluded.to_order,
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
END $function$
;
NOTIFY pgrst,'reload schema';
