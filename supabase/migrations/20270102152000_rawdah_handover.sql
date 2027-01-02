-- Business date = the closing shift's date (Riyadh), not the time of approval.
-- Release only the new workflow; keep archived days as recorded.
create schema if not exists ph_handover;
revoke all on schema ph_handover from public, anon, authenticated;
create table ph_handover.approvers (employee_id text primary key references public.employees(id));
create table ph_handover.releases (
  day text primary key, revision integer not null, approved_at timestamptz not null,
  approved_by text not null, invalidated_at timestamptz
);
revoke all on all tables in schema ph_handover from public, anon, authenticated;
alter table ph_handover.releases enable row level security;
alter table ph_handover.approvers enable row level security;

create function ph_handover.actor() returns text language sql stable security definer set search_path='' as $$
  select coalesce((select e.id from public.employees e where e.active and e.auth_uid=auth.uid() limit 1),
    public.session_employee_id())
$$;
create function ph_handover.kitchen() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.employees where id=ph_handover.actor() and active and role in ('chef','kitchen'))
$$;
create function ph_handover.can_approve() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from ph_handover.approvers a join public.employees e on e.id=a.employee_id
    where e.active and e.id=ph_handover.actor() and e.role='manager' and e.branches='الروضة')
$$;
create function ph_handover.released(d text) returns boolean language sql stable security definer set search_path='' as $$
  select d<'2027-01-02' or exists(select from ph_handover.releases r where r.day=d and r.invalidated_at is null)
$$;
create function public.ph_rawdah_status(p_day text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r ph_handover.releases;
begin
  if ph_handover.actor() is null then raise exception 'يلزم تسجيل الدخول'; end if;
  select * into r from ph_handover.releases where day=p_day and invalidated_at is null;
  return jsonb_build_object('approved',p_day<'2027-01-02' or r.day is not null,
    'revision',coalesce(r.revision,0),'approvedAt',r.approved_at,'canApprove',ph_handover.can_approve(),
    'latest',(select jsonb_build_object('day',h.day,'revision',h.revision)
        from ph_handover.releases h where h.invalidated_at is null
        and h.approved_at >= now()-interval '24 hours' order by h.approved_at desc limit 1));
end $$;

-- Prevent direct table reads of drafts. The kitchen still needs the receipt side of
-- these same rows; the read-only projection below explicitly authorizes the caller.
create policy ph_hide_draft_counts on public.daily_entries as restrictive for select to anon,authenticated
  using (not (select ph_handover.kitchen()) or ph_handover.released(date));
create policy ph_hide_draft_checks on public.leftover_checks as restrictive for select to anon,authenticated
  using (not (select ph_handover.kitchen()) or ph_handover.released(date));
create policy ph_block_draft_check_insert on public.leftover_checks as restrictive for insert to anon,authenticated
  with check (not (select ph_handover.kitchen()) or ph_handover.released(date));
create policy ph_block_draft_check_update on public.leftover_checks as restrictive for update to anon,authenticated
  using (not (select ph_handover.kitchen()) or ph_handover.released(date))
  with check (not (select ph_handover.kitchen()) or ph_handover.released(date));

create view public.ph_kitchen_entries with (security_barrier=true) as
 select d.id,d.date,d.branch,d.item_id,d.item_name,d.unit,d.confirmed,d.received,d.returned,
   d.cook_name,d.notes,d.saved_at,
   case when a.visible then d.remaining end remaining,
   case when a.visible then d.remaining_weight end remaining_weight,
   case when a.visible then d.remaining_sauce end remaining_sauce,
   case when a.visible then d.is_sauce end is_sauce,
   case when a.visible then d.remaining_notes end remaining_notes
 from public.daily_entries d
 left join ph_handover.releases r on r.day=d.date and r.invalidated_at is null
 cross join lateral (select d.date<'2027-01-02' or r.day is not null as visible) a
 where (select ph_handover.kitchen()) and
   (a.visible or d.received is not null or d.returned is not null or d.confirmed is true or nullif(d.cook_name,'') is not null);
revoke all on public.ph_kitchen_entries from public, anon, authenticated;
grant select on public.ph_kitchen_entries to anon, authenticated;

-- A changed count, changed receipt or new counted line must be approved again.
-- Repeated upserts of the same numbers and unrelated timestamp edits do nothing.
create function ph_handover.invalidate() returns trigger language plpgsql security definer set search_path='' as $$
declare d text;
begin
 if tg_op='UPDATE' and
  (old.date,old.branch,old.item_id,old.item_name,old.unit,old.cook_name,old.received,old.remaining,old.remaining_weight,old.remaining_sauce,old.is_sauce)
  is not distinct from
  (new.date,new.branch,new.item_id,new.item_name,new.unit,new.cook_name,new.received,new.remaining,new.remaining_weight,new.remaining_sauce,new.is_sauce)
 then return null; end if;
 for d in select distinct dt from (values
   (old.date,old.branch,old.received,coalesce(old.remaining_weight,old.remaining_sauce,old.remaining)),
   (new.date,new.branch,new.received,coalesce(new.remaining_weight,new.remaining_sauce,new.remaining))
 ) t(dt,branch,recv,qty) where branch='الروضة' and dt>='2027-01-02' and (recv>0 or qty is not null) order by dt
 loop
   perform pg_advisory_xact_lock(16491,hashtext(d));
   update ph_handover.releases set invalidated_at=clock_timestamp() where day=d and invalidated_at is null;
   if found then
     update public.push_outbox set sent_at=clock_timestamp(),result='superseded'
       where sent_at is null and url='./?tab=leftovers&leftDate='||d;
   end if;
 end loop;
 return null;
end $$;
create trigger ph_rawdah_revision after insert or update or delete on public.daily_entries
 for each row execute function ph_handover.invalidate();

-- p_counts is the exact saved UI snapshot. Compare both directions including zero;
-- neither an offline save nor a stale or incomplete list can publish an approval.
create function public.ph_approve_rawdah(p_day text,p_counts jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare rev integer; queued integer; bad text;
begin
 if not ph_handover.can_approve() then raise exception 'اعتماد جرد الروضة متاح لمسؤول الإقفال فقط'; end if;
 if p_day is null or p_day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or p_day<'2027-01-02'
    or p_day::date>(now() at time zone 'Asia/Riyadh')::date or jsonb_typeof(p_counts) is distinct from 'array'
    or jsonb_array_length(p_counts)=0 then raise exception 'راجع تاريخ الجرد والكميات'; end if;
 perform pg_advisory_xact_lock(16491,hashtext(p_day));
 with actual as (
   select item_id id,item_name,received,remaining_weight w,remaining_sauce s,remaining q from public.daily_entries
   where date=p_day and branch='الروضة' and (received>0 or coalesce(remaining_weight,remaining_sauce,remaining) is not null)
 ), expected as (
   select * from jsonb_to_recordset(p_counts) as x(id text,w numeric,s numeric,q numeric)
 )
 select coalesce(a.item_name,a.id,b.id,'صنف') into bad
 from actual a full join expected b using(id)
 where a.id is null or b.id is null or coalesce(a.w,a.s,a.q) is null
    or least(a.w,a.s,a.q)<0 or greatest(a.w,a.s,a.q)>='Infinity'::numeric
    or (a.w,a.s,a.q) is distinct from (b.w,b.s,b.q)
 limit 1;
 if bad is not null then raise exception 'لم يُعتمد الجرد. راجع اكتمال ومزامنة الصنف %',bad; end if;
 if ph_handover.released(p_day) then return jsonb_build_object('approved',true,'fresh',false); end if;
 insert into ph_handover.releases as r(day,revision,approved_by,approved_at)
 values(p_day,1,ph_handover.actor(),clock_timestamp())
 on conflict(day) do update set revision=r.revision+1,approved_by=excluded.approved_by,
    approved_at=excluded.approved_at,invalidated_at=null returning revision into rev;
 insert into public.push_outbox(employee_id,title,body,url)
 select e.id,'تم اعتماد جرد الروضة','جرد '||p_day||' جاهز. افتح المستلم المتبقي للمطابقة.',
       './?tab=leftovers&leftDate='||p_day
 from public.employees e where e.active and e.role='chef';
 get diagnostics queued=row_count;
 return jsonb_build_object('approved',true,'fresh',true,'revision',rev,'queued',queued);
end $$;
revoke execute on all functions in schema ph_handover from public, anon, authenticated;
grant execute on function ph_handover.kitchen(),ph_handover.released(text) to anon,authenticated;
revoke execute on function public.ph_rawdah_status(text),public.ph_approve_rawdah(text,jsonb) from public;
grant execute on function public.ph_rawdah_status(text),public.ph_approve_rawdah(text,jsonb) to anon,authenticated;
