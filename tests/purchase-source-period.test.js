"use strict";

// Run: node tests/purchase-source-period.test.js [private-snapshot.json]
// Real business rows stay outside the repository and are never written by this test.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, "js", name), "utf8");
const start = "2026-12-01", end = "2026-12-31";
const money = rows => Math.round(rows.reduce((s, r) => s + Number(r.total || 0), 0) * 100) / 100;
const tax = rows => Math.round(rows.reduce((s, r) => s + Number(r.vat || 0), 0) * 100) / 100;

function makeContext(invoices, closings, canonical = []) {
  const view = { innerHTML: "" };
  const calls = [];
  const context = vm.createContext({
    console, window: {},
    document: { getElementById: id => id === "acctReportView" ? view : null },
    SupaEngine: {
      getPurchases: async (from, to) => { calls.push(["invoices", from, to]); return invoices; },
      getCustodyExpenseSources: async () => { calls.push(["expense-sources"]); return closings; },
      getPurchasesBySourceRefs: async refs => {
        calls.push(["canonical-refs", ...refs]);
        return canonical.filter(inv => refs.includes(inv.source_ref));
      },
      getPurchaseSuppliers: async () => [], getSalesRange: async () => []
    }
  });
  vm.runInContext(read("purchases.js") + "\n" + read("acct-report.js"), context);
  return { context, calls, run: code => vm.runInContext(code, context) };
}

async function checkSynthetic() {
  const saved = Array.from({ length: 10 }, (_, i) => ({
    id: `saved-${i}`, invoice_date: "2026-12-05", source: "site", status: "pending",
    kind: "invoice", total: 10, subtotal: 9, vat: 1, lines: []
  }));
  const expenses = Array.from({ length: 101 }, (_, i) => ({
    id: `expense-${i}`, amount: i === 0 ? 500 : 1, vat: null,
    invoice_date: i >= 93 ? "2026-11-30" : "2026-12-03",
    note: i === 0 ? "Owner-confirmed actual expense" : "fixture"
  }));
  const closings = [{ date: "2026-12-03", branch: "fixture branch", expenses }];
  const untouched = JSON.stringify({ saved, closings });
  const env = makeContext(saved, closings);
  const rows = await env.run(`getPurchaseInvoicesForPeriod(${JSON.stringify(start)}, ${JSON.stringify(end)})`);
  assert.equal(rows.length, 103, "10 saved + 101 expenses - 8 other-period invoices");
  assert.equal(rows.filter(r => r._virtual).length, 93);
  assert.equal(rows.find(r => r.source_ref?.endsWith("|expense-0")).total, 500,
    "Owner-confirmed expense remains an expense");
  assert.equal(JSON.stringify({ saved, closings }), untouched, "Cash amounts, dates and approvals stay untouched");

  // Both screens must use the same source population and date rule.
  env.run(`acctStart = ${JSON.stringify(start)}; acctEnd = ${JSON.stringify(end)}; renderAcctReport = () => {};`);
  await env.run("loadAcctReport()");
  const report = env.run("acctData");
  assert.equal(report.purchases.length, rows.length);
  assert.equal(money(report.purchases), money(rows));
  assert.equal(tax(report.purchases), tax(rows));

  // The saved date wins over a stale expense date, even outside the requested period.
  const ref = "2026-12-03|fixture branch|expense-1";
  const corrected = { id: "corrected", source_ref: ref, invoice_date: "2026-11-29",
    total: 17, vat: 2, status: "approved", lines: [] };
  const correctedBefore = JSON.stringify(corrected);
  const other = makeContext(saved, closings, [corrected]);
  const withoutStaleCopy = await other.run(`getPurchaseInvoicesForPeriod(${JSON.stringify(start)}, ${JSON.stringify(end)})`);
  assert.equal(withoutStaleCopy.length, 102);
  assert.equal(withoutStaleCopy.filter(r => r.source_ref === ref).length, 0,
    "A saved prior-period invoice cannot reappear as a pending virtual invoice");
  assert.equal(JSON.stringify(corrected), correctedBefore, "Approved source is not changed");

  // A December invoice paid in January still belongs to the December invoice view.
  const nextPeriodCash = { date: "2027-01-02", branch: "fixture branch",
    expenses: [{ id: "paid-later", amount: 7, invoice_date: "2026-12-30" }] };
  const later = makeContext(saved, [...closings, nextPeriodCash]);
  const withLaterPayment = await later.run(`getPurchaseInvoicesForPeriod(${JSON.stringify(start)}, ${JSON.stringify(end)})`);
  assert.equal(withLaterPayment.length, 104);
  assert.equal(withLaterPayment.find(r => r.source_ref?.endsWith("|paid-later")).total, 7);
  assert.equal(closings[0].expenses.length, 101, "Payment-date cash source is not rewritten");

  // Archived closings keep their embedded invoice dates but must not reappear.
  const archived = makeContext(saved, [...closings, { date: "old-2026-12-04", branch: "fixture branch",
    expenses: [{ id: "archived", amount: 7, invoice_date: "2026-12-04" }] }]);
  const withoutArchived = await archived.run(`getPurchaseInvoicesForPeriod(${JSON.stringify(start)}, ${JSON.stringify(end)})`);
  assert.equal(withoutArchived.length, 103);
  assert(!withoutArchived.some(r => r.source_ref?.endsWith("|archived")));

  // A failed canonical lookup must fail the report instead of showing unverified duplicates.
  const failure = makeContext(saved, closings);
  failure.context.SupaEngine.getPurchasesBySourceRefs = async () => { throw new Error("fixture read failed"); };
  await assert.rejects(failure.run(`getPurchaseInvoicesForPeriod(${JSON.stringify(start)}, ${JSON.stringify(end)})`), /fixture read failed/);
  return { checks: ["shared screen population", "invoice date after merge", "cross-period canonical reference",
    "later payment date", "archived closings excluded", "confirmed expense retained", "source immutability", "read failure propagation"] };
}

async function checkEngineReads() {
  const urls = [];
  const context = vm.createContext({
    SUPABASE_URL: "https://example.invalid", SUPABASE_ANON_KEY: "test-placeholder",
    Auth: { getToken: () => "test-placeholder" }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      assert.equal(String(options.method || "GET").toUpperCase(), "GET", "Source gathering is read-only");
      urls.push(url);
      return { ok: true, text: async () => "[]" };
    }
  });
  vm.runInContext(read("supabase-engine.js"), context);
  const refs = Array.from({ length: 85 }, (_, i) => `2026-12-03|فرع اختبار|${i}`);
  refs.push(refs[0]);
  context.testRefs = refs;
  await vm.runInContext("SupaEngine.getPurchasesBySourceRefs(testRefs)", context);
  assert.equal(urls.length, 3, "Canonical reference reads are deduplicated and batched");
  const decoded = urls.map(u => decodeURIComponent(u));
  assert(decoded.every(u => u.includes("source_ref=in.(") && !u.includes("invoice_date=gte.")),
    "Canonical lookups must not be constrained to the invoice period");
  for (const ref of new Set(refs)) assert(decoded.some(u => u.includes(JSON.stringify(ref))));
  urls.length = 0;
  await vm.runInContext("SupaEngine.getCustodyExpenseSources()", context);
  assert(urls[0].includes("select=date,branch,expenses") && !urls[0].includes("date=gte."));
  urls.length = 0;
  await vm.runInContext(`SupaEngine.getCustodyExpensesRange(${JSON.stringify(start)}, ${JSON.stringify(end)})`, context);
  assert(urls[0].includes(`date=gte.${start}&date=lte.${end}`), "Cash-period query remains bounded by payment date");
  return { checks: ["GET-only reads", "reference batching", "unbounded canonical dates", "unchanged cash-period query"] };
}

async function checkPrivateSnapshot(filename) {
  if (!filename) return null;
  const snapshot = JSON.parse(fs.readFileSync(filename, "utf8"));
  const before = JSON.stringify(snapshot);
  const env = makeContext(snapshot.invoices, snapshot.closings);
  const virtual = env.run("custodyPurchaseInvoices([])");
  assert.equal(virtual.length, 0);
  const rows = await env.run(`getPurchaseInvoicesForPeriod(${JSON.stringify(start)}, ${JSON.stringify(end)})`);
  env.run(`acctStart = ${JSON.stringify(start)}; acctEnd = ${JSON.stringify(end)}; renderAcctReport = () => {};`);
  await env.run("loadAcctReport()");
  const report = env.run("acctData");
  const expenses = snapshot.closings.flatMap(c => (c.expenses || []).filter(e => Number(e.amount) > 0)
    .map(e => ({ ...e, source_ref: `${c.date}|${c.branch}|${e.id || e.at || e.amount}`, invoice_date: e.invoice_date || c.date })));
  const outOfPeriod = expenses.filter(e => e.invoice_date < start || e.invoice_date > end);
  const originalExpenseTotal = Math.round(expenses.reduce((s, e) => s + Number(e.amount), 0) * 100) / 100;
  const validSaved = snapshot.invoices.filter(i => i.status !== "rejected");
  const validRows = rows.filter(i => i.status !== "rejected");
  assert.equal(rows.length, snapshot.invoices.length + expenses.length - outOfPeriod.length);
  assert.equal(report.purchases.length, validRows.filter(i => i.kind !== "return").length);
  assert.equal(money(report.purchases), money(validRows.filter(i => i.kind !== "return")));
  assert.equal(tax(report.purchases), tax(validRows.filter(i => i.kind !== "return")));
  const confirmedRef = "2026-12-02|الروضة|mx6dtt0nmrm7";
  const confirmed = expenses.find(e => e.source_ref === confirmedRef);
  if (confirmed) assert.equal(rows.find(i => i.source_ref === confirmedRef)?.total, confirmed.amount);
  assert.equal(JSON.stringify(snapshot), before, "Original private snapshot stays byte-for-byte unchanged in memory");
  return { saved_count: snapshot.invoices.length, virtual_before: expenses.length,
    excluded_from_invoice_view_only: outOfPeriod.length, invoice_rows_after: rows.length,
    invoice_gross_after: money(validRows), invoice_vat_after: tax(validRows),
    saved_vat: tax(validSaved), virtual_vat_before: Math.round(expenses.reduce((s, e) => s + Number(e.vat || 0), 0) * 100) / 100,
    raw_cash_expenses_unchanged: originalExpenseTotal, confirmed_expense_retained: !!confirmed };
}

(async () => {
  const result = { synthetic: await checkSynthetic(), engine: await checkEngineReads(),
    private_snapshot: await checkPrivateSnapshot(process.argv[2]) };
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
