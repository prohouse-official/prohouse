-- Preserve source cost centers, signed invoice discounts and both return input conventions.
-- CREATE OR REPLACE keeps the existing signature, grants and review/payment rules.
CREATE OR REPLACE FUNCTION public.pur_sync_rows(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r jsonb; v_sup text; v_id text; ins int := 0; upd int := 0; skip int := 0; st text; rv text; line_sign numeric;
begin
  for r in select * from jsonb_array_elements(coalesce(p, '[]'::jsonb)) loop
    if coalesce(r->>'ref','') !~ '^PUR-' then continue; end if;
    v_id := 'gf_' || (r->>'ref');
    v_sup := null; st := null; rv := null;
    select s.name into v_sup from purchase_suppliers s
      where s.name = trim(r->>'supplier') or trim(r->>'supplier') = any(s.aliases) limit 1;
    select status, reviewed_by into st, rv from purchase_invoices where id = v_id;
    if st is not null and (st <> 'pending' or coalesce(rv,'') <> '') then skip := skip + 1; continue; end if;
    -- Sheets returns use economic negatives; older callers already send relative lines.
    -- Choose one direction for the whole array so offset lines keep their relationship.
    line_sign := case when coalesce(nullif(r->>'total','')::numeric, 0) < 0
      and coalesce((select sum(nullif(l->>'total','')::numeric) from jsonb_array_elements(r->'lines') l), 0) < 0
      then -1 else 1 end;
    insert into purchase_invoices as t (id, source, source_ref, kind, invoice_date, invoice_no, supplier, branch, subtotal, vat, total, lines, status, created_by, extra, updated_at)
    values (v_id, 'google_form', r->>'ref',
      case when coalesce(nullif(r->>'total','')::numeric, 0) < 0 then 'return' else 'invoice' end,
      case when r->>'date' ~ '^\d{4}-\d{2}-\d{2}' then left(r->>'date', 10)::date end,
      case when r->>'invoice_no' in ('رقم الفاتورة غير مذكور','غير محدد') then '' else coalesce(r->>'invoice_no','') end,
      coalesce(v_sup, case when r->>'supplier' in ('غير محدد','المورد غير واضح') then '' else coalesce(r->>'supplier','') end),
      case trim(coalesce(r->>'cost_center', ''))
        when 'مستودع/مطبخ الروضة' then 'الروضة'
        when 'فرع الروضة' then 'الروضة'
        when 'الروضة' then 'الروضة'
        when 'فرع الشاطئ' then 'الشاطئ'
        when 'الشاطئ' then 'الشاطئ'
        when 'عبداللطيف جميل' then 'عبداللطيف جميل'
        when 'مشترك بين الفروع' then 'مشترك بين الفروع'
        when 'مشتريات مباشرة' then 'مشتريات مباشرة'
        else 'غير محدد' end,
      abs(nullif(r->>'subtotal','')::numeric), abs(nullif(r->>'vat','')::numeric), abs(nullif(r->>'total','')::numeric),
      coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'name', nullif(l->>'name',''), 'qty', case when coalesce(nullif(r->>'total','')::numeric, 0) < 0
            then abs(nullif(l->>'qty','')::numeric) else nullif(l->>'qty','')::numeric end,
          'unit', nullif(case when l->>'unit' in ('غير محدد','الوحدة غير مذكورة') then '' else l->>'unit' end, ''),
          'unit_price', case when coalesce(nullif(r->>'total','')::numeric, 0) < 0
            then abs(nullif(l->>'unit_price','')::numeric) else nullif(l->>'unit_price','')::numeric end,
          'total', line_sign * nullif(l->>'total','')::numeric,
          'category', public.pur_map_category(l->>'name', l->>'category'), 'form_category', nullif(l->>'category','')))
        order by o) from jsonb_array_elements(r->'lines') with ordinality x(l, o)), '[]'::jsonb),
      'pending', case when r->>'uploader' = 'غير محدد' then '' else coalesce(r->>'uploader','') end,
      jsonb_strip_nulls(jsonb_build_object('doc_type', nullif(r->>'doc_type',''), 'category', nullif(r->>'category',''),
        'payment_method', nullif(nullif(r->>'payment_method',''),'غير محدد'), 'paid', nullif(r->>'paid','')::numeric,
        'remaining', nullif(r->>'remaining','')::numeric, 'pay_status', nullif(r->>'pay_status',''),
        'form_review', nullif(r->>'form_review',''), 'cost_center', nullif(r->>'cost_center',''),
        'doc_link', case when r->>'doc_link' like 'http%' then r->>'doc_link' end,
        'supplier_original', case when v_sup is not null and v_sup <> r->>'supplier' then r->>'supplier' end)),
      now())
    on conflict (id) do update set kind = excluded.kind, invoice_date = excluded.invoice_date, invoice_no = excluded.invoice_no,
      supplier = excluded.supplier, branch = excluded.branch, subtotal = excluded.subtotal, vat = excluded.vat, total = excluded.total,
      lines = excluded.lines, created_by = excluded.created_by, extra = t.extra || excluded.extra, updated_at = now()
      where t.status = 'pending' and coalesce(t.reviewed_by,'') = '';
    if st is null then ins := ins + 1; else upd := upd + 1; end if;
  end loop;
  return jsonb_build_object('inserted', ins, 'updated', upd, 'skipped_reviewed', skip);
end $function$;
