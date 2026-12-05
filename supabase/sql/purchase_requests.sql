-- نموذج طلب المشتريات: أصناف الشراء (من ملف النقل) + الطلبات (الموجود والمطلوب لكل صنف)
-- الكتابة على الطلبات بتمر من دوال السيرفر بس (ممنوع DELETE — الطلب بيتأرشف بالحالة)
create table if not exists purchase_items (
  code text primary key,
  section text not null,            -- veg | raw | plastic | coffee
  grp text,                         -- مجموعة الشراء بالملف
  supplier text,                    -- المورد (لحين ما ينحدد = مجموعة الشراء)
  name text not null,
  pack text,
  units text[] not null default '{}',
  source_name text,
  note text,
  active boolean not null default true,
  sort int not null default 0
);
create table if not exists purchase_requests (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  employee_id text,
  employee_name text,
  branch text,
  section text not null,
  needed_by date,
  priority text not null default 'عادي',
  status text not null default 'open',   -- open | done | archived
  notes text,
  items jsonb not null default '[]'      -- [{code,name,pack,supplier,unit,have,need,note}]
);
create index if not exists purchase_requests_created_idx on purchase_requests (created_at desc);

alter table purchase_items enable row level security;
alter table purchase_requests enable row level security;
drop policy if exists ph_pitems_select on purchase_items;
create policy ph_pitems_select on purchase_items for select to anon using ((select public.is_valid_session()));
drop policy if exists ph_pitems_update on purchase_items;
create policy ph_pitems_update on purchase_items for update to anon using ((select public.is_owner_session())) with check ((select public.is_owner_session()));
drop policy if exists ph_preq_select on purchase_requests;
create policy ph_preq_select on purchase_requests for select to anon using ((select public.is_valid_session()));
grant select, update on purchase_items to anon;
grant select on purchase_requests to anon;

-- حفظ طلب جديد + تنبيه للمالكين
create or replace function submit_purchase_request(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare emp employees; new_id bigint; n int; sec_name text;
begin
  if public.is_readonly_session() then raise exception 'حساب قراءة فقط'; end if;
  select e.* into emp from employees e where e.id = public.session_employee_id();
  if emp.id is null then raise exception 'لازم تسجل دخول'; end if;
  if coalesce(p->>'section','') not in ('veg','raw','plastic','coffee') then raise exception 'القسم غلط'; end if;
  select count(*) into n from jsonb_array_elements(coalesce(p->'items','[]')) x where coalesce((x->>'need')::numeric, 0) > 0;
  if n = 0 then raise exception 'ما في ولا صنف مطلوب'; end if;
  insert into purchase_requests (employee_id, employee_name, branch, section, needed_by, priority, notes, items)
  values (emp.id, emp.name, nullif(p->>'branch',''), p->>'section', nullif(p->>'needed_by','')::date,
          coalesce(nullif(p->>'priority',''), 'عادي'), nullif(p->>'notes',''), coalesce(p->'items','[]'))
  returning id into new_id;
  sec_name := case p->>'section' when 'veg' then 'الخضروات والفواكه' when 'raw' then 'المواد الخام والجافة'
                when 'plastic' then 'البلاستيك والمنظفات' else 'القهوة ومستلزماتها' end;
  insert into push_outbox (employee_id, title, body, url)
  select o.id, '🛒 طلب مشتريات جديد',
         sec_name || ' — ' || n || ' صنف · ' || emp.name || case when coalesce(p->>'priority','عادي') <> 'عادي' then ' · ' || (p->>'priority') else '' end,
         './?tab=purorder'
  from employees o where o.role = 'owner' and o.active and o.id <> emp.id;
  return new_id;
end $$;

-- تغيير حالة الطلب (تم الشراء / أرشفة) — للمالك
create or replace function set_purchase_request_status(p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner_session() then raise exception 'للمالك بس'; end if;
  if p_status not in ('open','done','archived') then raise exception 'حالة غلط'; end if;
  update purchase_requests set status = p_status where id = p_id;
end $$;

revoke all on function submit_purchase_request(jsonb) from public;
revoke all on function set_purchase_request_status(bigint, text) from public;
grant execute on function submit_purchase_request(jsonb) to anon;
grant execute on function set_purchase_request_status(bigint, text) to anon;
