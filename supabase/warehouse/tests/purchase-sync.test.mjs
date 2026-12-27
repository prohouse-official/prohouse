import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

// Synthetic, isolated database: never connects to the application's database.
const db = new PGlite();
try {
  await db.exec(`
    create table public.purchase_suppliers(name text primary key, aliases text[] default '{}');
    create table public.purchase_invoices(
      id text primary key, source text, source_ref text, kind text, invoice_date date,
      invoice_no text, supplier text, branch text, subtotal numeric, vat numeric, total numeric,
      lines jsonb, status text, created_by text, reviewed_by text, extra jsonb,
      updated_at timestamptz
    );
    create function public.pur_map_category(name text, category text) returns text
      language sql immutable as $$ select category $$;
  `);
  const sql = await fs.readFile(new URL('../../sql/purchase_sync_cost_centers.sql', import.meta.url), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // replacing the same signature remains safe
  const mapping = [
    ['مستودع/مطبخ الروضة', 'الروضة'], ['فرع الروضة', 'الروضة'], ['الروضة', 'الروضة'],
    ['فرع الشاطئ', 'الشاطئ'], ['الشاطئ', 'الشاطئ'], ['عبداللطيف جميل', 'عبداللطيف جميل'],
    ['مشترك بين الفروع', 'مشترك بين الفروع'], ['مشتريات مباشرة', 'مشتريات مباشرة'],
    ['غير محدد', 'غير محدد'], ['', 'غير محدد'], [null, 'غير محدد'],
    ['اسم غير معروف', 'غير محدد'], ['  فرع الشاطئ  ', 'الشاطئ']
  ];
  const rows = mapping.map(([center], i) => ({ ref: `PUR-TEST-${i}`, cost_center: center,
    date: '2027-01-02', supplier: 'Synthetic supplier', subtotal: 20, vat: 3, total: 23,
    paid: null, remaining: null, payment_method: 'غير محدد',
    pay_status: 'غير مؤكد', lines: [{ name: 'Synthetic item', qty: 1, unit: 'غير محدد', total: 23 }] }));
  const sync = async payload => (await db.query('select public.pur_sync_rows($1::jsonb) result', [JSON.stringify(payload)])).rows[0].result;
  assert.deepEqual(await sync(rows), { inserted: rows.length, updated: 0, skipped_reviewed: 0 });
  const records = (await db.query('select * from public.purchase_invoices order by id')).rows;
  for (let i = 0; i < rows.length; i++) {
    const row = records.find(r => r.source_ref === rows[i].ref);
    assert.equal(row.branch, mapping[i][1], `mapping ${JSON.stringify(mapping[i][0])}`);
    assert.ok(!('paid' in row.extra) && !('remaining' in row.extra), 'unknown payment stays absent');
    assert.equal(row.total, '23');
  }
  // Emulate the previous default, then replay source rows. No new invoice or payment is created.
  await db.exec("update public.purchase_invoices set branch='الروضة' where id in ('gf_PUR-TEST-6','gf_PUR-TEST-8')");
  assert.deepEqual(await sync(rows), { inserted: 0, updated: rows.length, skipped_reviewed: 0 });
  for (const [i, expected] of [[6, 'مشترك بين الفروع'], [8, 'غير محدد']]) {
    const row = (await db.query('select branch,extra from public.purchase_invoices where source_ref=$1', [rows[i].ref])).rows[0];
    assert.equal(row.branch, expected, 'replay preserves source center');
    assert.ok(!('paid' in row.extra) && !('remaining' in row.extra));
  }
  await db.exec("update public.purchase_invoices set status='approved',branch='الشاطئ',reviewed_by='Synthetic reviewer' where id='gf_PUR-TEST-8'");
  assert.deepEqual(await sync([rows[8]]), { inserted: 0, updated: 0, skipped_reviewed: 1 });
  assert.equal((await db.query("select branch from public.purchase_invoices where id='gf_PUR-TEST-8'")).rows[0].branch, 'الشاطئ');
  // A real zero payment differs from unknown and must remain a real zero.
  await sync([{ ...rows[9], paid: 0, remaining: 23 }]);
  const zero = (await db.query('select extra from public.purchase_invoices where source_ref=$1', [rows[9].ref])).rows[0].extra;
  assert.equal(zero.paid, 0);
  assert.equal(zero.remaining, 23);
  assert.equal((await db.query('select count(*)::int n from public.purchase_invoices')).rows[0].n, rows.length);
  console.log(`✓ purchase sync: ${mapping.length} mappings, replay, review guard and unknown/zero payment verified in PostgreSQL`);
} finally {
  await db.close();
}
