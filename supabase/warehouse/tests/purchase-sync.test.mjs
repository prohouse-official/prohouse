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
  // Amounts in return payloads have two supported conventions. Select one sign for
  // the complete line array; normalizing each line with abs() loses offsets.
  const base = { date: '2027-01-03', supplier: 'Synthetic supplier', cost_center: 'غير محدد',
    subtotal: 20, vat: 3, total: 23, paid: null, remaining: null };
  const put = async (suffix, changes) => {
    const row = { ...base, ref: `PUR-SIGNED-${suffix}`, ...changes };
    await sync([row]);
    return (await db.query('select * from public.purchase_invoices where source_ref=$1', [row.ref])).rows[0];
  };
  const offset = { name: 'Synthetic adjustment', qty: null, unit_price: null, total: -0.3 };
  const purchaseLines = [{ name: 'Synthetic item', qty: 2, unit_price: 11.65, total: 23.3 }, offset];
  const purchase = await put('INVOICE', { lines: purchaseLines });
  assert.deepEqual(purchase.lines.map(l => l.total), [23.3, -0.3], 'invoice discount remains negative');
  assert.equal(purchase.lines.reduce((n, l) => n + l.total, 0), 23, 'discounted line sum equals header');
  assert.equal(purchase.lines[0].qty, 2);
  assert.equal(purchase.lines[0].unit_price, 11.65);
  assert.ok(!('qty' in purchase.lines[1]) && !('unit_price' in purchase.lines[1]), 'nonphysical unknowns stay absent');
  const mixedInvoice = await put('MIXED-INVOICE', { total: 95, lines: [
    { name: 'Synthetic supply', qty: 1, total: 100 },
    { name: 'Synthetic credit', qty: -1, unit_price: 5, total: -5 }
  ] });
  assert.deepEqual(mixedInvoice.lines.map(l => l.total), [100, -5]);
  assert.equal(mixedInvoice.lines[1].qty, -1, 'positive invoice retains source quantity signs');
  const economicLines = [{ name: 'Synthetic item', qty: -2, unit_price: -11.65, total: -23.3 },
    { ...offset, total: 0.3 }];
  const economic = await put('RETURN-ECONOMIC', { subtotal: -20, vat: -3, total: -23, lines: economicLines });
  const relative = await put('RETURN-RELATIVE', { subtotal: -20, vat: -3, total: -23, lines: purchaseLines });
  assert.equal(economic.kind, 'return');
  assert.equal(economic.total, '23');
  assert.equal(economic.subtotal, '20');
  assert.equal(economic.vat, '3');
  assert.deepEqual(economic.lines.map(l => l.total), [23.3, -0.3], 'economic return reverses the whole array');
  assert.deepEqual(relative.lines.map(l => l.total), [23.3, -0.3], 'relative return keeps its offsets');
  assert.deepEqual(economic.lines, relative.lines, 'both input conventions give identical relative lines');
  assert.equal(economic.lines[0].qty, 2);
  assert.equal(economic.lines[0].unit_price, 11.65);
  const originalReturn = await put('RETURN-ORIGINAL', { total: -23, lines: [
    { name: 'Synthetic returned item', qty: 2, unit_price: 11.5, total: 23 }
  ] });
  assert.equal(originalReturn.lines[0].total, 23, 'already positive original return is not flipped');
  const emptyQuantity = await put('ZERO-NULL', { total: -1, lines: [
    { name: 'Synthetic zero quantity', qty: 0, unit_price: 0, total: -1 },
    { name: 'Synthetic missing quantity', qty: null, unit_price: null, total: 0 }
  ] });
  assert.equal(emptyQuantity.lines[0].qty, 0);
  assert.equal(emptyQuantity.lines[0].unit_price, 0);
  assert.ok(!('qty' in emptyQuantity.lines[1]) && !('unit_price' in emptyQuantity.lines[1]));
  const zeroSum = await put('RETURN-ZERO-SUM', { total: -1, lines: [
    { name: 'Synthetic charge', qty: 1, total: 1 }, { name: 'Synthetic offset', qty: null, total: -1 }
  ] });
  assert.deepEqual(zeroSum.lines.map(l => l.total), [1, -1], 'zero sum leaves direction unchanged; caller validates footer');
  assert.deepEqual(await sync([{ ...base, ref: 'PUR-SIGNED-RETURN-ECONOMIC', total: -23,
    subtotal: -20, vat: -3, lines: purchaseLines }]), { inserted: 0, updated: 1, skipped_reviewed: 0 });
  const replay = (await db.query("select * from public.purchase_invoices where source_ref='PUR-SIGNED-RETURN-ECONOMIC'")).rows[0];
  assert.deepEqual(replay.lines, economic.lines, 'replay from the other convention is stable');
  assert.equal(replay.branch, 'غير محدد');
  assert.ok(!('paid' in replay.extra) && !('remaining' in replay.extra));
  await db.exec("update public.purchase_invoices set status='rejected',reviewed_by='Synthetic reviewer' where source_ref='PUR-SIGNED-RETURN-ECONOMIC'");
  assert.deepEqual(await sync([{ ...base, ref: 'PUR-SIGNED-RETURN-ECONOMIC', total: -99,
    lines: [{ name: 'Changed', qty: -1, total: 'not numeric' }] }]), { inserted: 0, updated: 0, skipped_reviewed: 1 });
  const protectedReplay = (await db.query("select * from public.purchase_invoices where source_ref='PUR-SIGNED-RETURN-ECONOMIC'")).rows[0];
  assert.equal(protectedReplay.total, '23');
  assert.deepEqual(protectedReplay.lines, economic.lines, 'reviewed financial lines remain unchanged');
  console.log(`✓ purchase sync: ${mapping.length} mappings, signed discounts, both return conventions, mixed offsets, replay, review guard and null/zero quantities/payments verified in PostgreSQL`);
} finally {
  await db.close();
}
