"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const fixture = require("./warehouse.fixture.js"), source = fs.readFileSync(path.join(__dirname, "../js/warehouse.js"), "utf8");
const copy = value => JSON.parse(JSON.stringify(value));
function setup(role = "owner", language = "ar") {
  let now = "2026-12-27T09:00:00Z", activeRole = role, nextId = 0;
  const storage = new Map(), requests = [], view = { innerHTML: "", querySelectorAll: () => [], querySelector: () => null };
  const ctx = {
    console, Intl, invScreen: "opening", PhLang: language,
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return Date.parse(now); } },
    crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}` },
    escHtml: text => String(text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    Auth: { role: () => activeRole, isOwner: () => activeRole === "owner", isReadOnly: () => activeRole === "accountant", getEmployee: () => ({ id: "test-" + activeRole }) },
    document: { getElementById: id => id === "inventoryView" ? view : null },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    SupaEngine: { warehouse: async body => { requests.push(copy(body)); return { schema_version: 1 }; } },
    phConfirm: async () => true
  };
  vm.createContext(ctx); vm.runInContext(source, ctx);
  const api = vm.runInContext("WarehouseUI.test", ctx);
  api.state.data = copy(fixture); api.state.opening = api.openingDraft(api.state.data.opening); api.state.receipt = api.newReceipt();
  return { ctx, api, requests, storage, view, now: date => { now = date; }, role: value => { activeRole = value; } };
}
(async () => {
  const env = setup(), { api } = env;
  assert.equal(api.num(""), null); assert.equal(api.num("  "), null); assert.equal(api.num(null), null); assert.equal(api.num(0), 0);
  assert.equal(api.openingProgress(api.state.opening).counted, 0);
  api.state.opening.lines[0].qty_base = 0;
  assert.equal(api.openingProgress(api.state.opening).counted, 1, "Explicit zero is a count; blank is not");
  api.state.opening.lines.forEach(l => { l.qty_base = 0; }); api.state.approvalChecked = true;
  env.now("2026-12-31T20:59:00Z"); assert(!api.openingCanApprove(), "No approval before 1 January in Riyadh");
  await api.approveOpening(); assert.equal(env.requests.length, 0);
  env.now("2026-12-31T21:00:00Z"); assert(api.openingCanApprove(), "Calendar midnight, not the business-day 4am cutoff");
  env.role("accountant"); assert(!api.openingCanApprove()); await api.approveOpening(); await api.saveOpening(); assert.equal(env.requests.length, 0, "Accountant cannot write even when server flags are incorrectly permissive");
  env.role("chef"); assert(!api.openingCanApprove(), "Chef may count but cannot approve opening"); env.role("owner");
  api.state.openingDirty = true; assert(!api.openingCanApprove(), "Unsaved count cannot be approved"); api.state.openingDirty = false;
  api.state.opening.lines[1].qty_base = null; assert(!api.openingCanApprove()); api.state.opening.lines[1].qty_base = 0;
  api.state.data.materials[0].base_unit = "وحدة"; assert(!api.openingCanApprove(), "Unknown units block approval"); api.state.data.materials[0].base_unit = "جم";
  assert(!api.isCountable({ id: "herbs", base_unit: "حبة" }), "A known grouped legacy material is not an exact SKU");
  assert(!api.isCountable({ id: "x", base_unit: "حبة", opening_countable: false }));
  assert(!api.isCountable({ id: "misc", base_unit: "قيمة" }));
  for (const unit of ["ربطة", "زوج"]) {
    const item = { id: "explicit-" + unit, base_unit: unit, opening_countable: true };
    assert(api.isCountable(item), "Explicit bundle/pair units are countable without conversion");
    assert.equal(api.num("3"), 3); assert.equal(api.num(""), null);
    assert.equal(api.convertedQuantity({ qty: 3, unit }, item), 3);
    assert.equal(api.convertedQuantity({ qty: 3, unit: "حبة", units_per_pack: null }, item), null, "No inferred bundle or pair to pieces conversion");
  }
  api.render(); assert(env.view.innerHTML.includes("صنف اختبار مجمع مستبعد"), "Catalog exclusions are visible");
  assert.equal(api.quantity(1250, fixture.materials[0]), "1.25 كجم", "Display does not round away a counted quarter kilo");

  const line = { line_id: "00000000-0000-4000-8000-000000000099", material_id: "test-rice", qty: 2, unit: "كرتون", units_per_pack: null, conversion_note: "", note: "" };
  assert.equal(api.convertedQuantity(line, fixture.materials[0]), null, "No inferred carton-to-kg conversion");
  line.units_per_pack = 5000; assert.equal(api.convertedQuantity(line, fixture.materials[0]), null, "A pack conversion needs evidence");
  line.conversion_note = "Synthetic pack label states 5 kg"; assert.equal(api.convertedQuantity(line, fixture.materials[0]), 10000);
  const kg = { ...line, unit: "كجم", units_per_pack: null, conversion_note: "" }; assert.equal(api.convertedQuantity(kg, fixture.materials[0]), 2000);
  const receipt = { id: "test-receipt", status: "draft", revision: 1, received_date: "2027-01-01", batch_ref: "TEST-001", supplier: "Test supplier", location_id: "main_warehouse", payment_method: "آجل", lines: [kg] };
  const linked = { ...copy(receipt), invoice_id: "test-invoice-a" };
  linked.lines[0].invoice_line_no = null;
  assert(!api.receiptComplete(linked), "A linked invoice needs a selected source line before posting");
  linked.lines[0].invoice_line_no = 1; assert(api.receiptComplete(linked)); assert(!api.invoiceQuantityUnknown(linked, linked.lines[0]));
  linked.lines[0].invoice_line_no = 2; assert(api.receiptComplete(linked), "An explicitly unknown invoice quantity does not invent a cap");
  assert(api.invoiceQuantityUnknown(linked, linked.lines[0]));
  linked.lines[0].invoice_line_no = 99; assert(!api.receiptComplete(linked), "Binding must belong to the selected invoice");
  api.state.receipt = copy(receipt); assert(!api.receiptCanPost(), "Opening must be approved first");
  api.state.data.opening.status = "approved"; assert(api.receiptCanPost());
  api.state.receipt.lines[0].qty = null; assert(!api.receiptCanPost()); api.state.receipt.lines[0].qty = 0; assert(!api.receiptCanPost()); api.state.receipt.lines[0].qty = 2;
  api.state.receiptDirty = true; assert(!api.receiptCanPost()); api.state.receiptDirty = false;
  api.state.receipt.received_date = "2027-01-02"; assert(!api.receiptCanPost(), "Future goods cannot be posted"); api.state.receipt.received_date = "2027-01-01";
  env.role("accountant"); await api.saveReceipt(); await api.postReceipt(); assert.equal(env.requests.length, 0); env.role("owner");
  api.state.data.permissions.can_write = false; assert(!api.receiptCanPost()); api.state.data.permissions.can_write = true;

  // An uncertain save retains its idempotency key across retry and local draft persistence.
  let attempts = 0;
  env.ctx.SupaEngine.warehouse = async body => {
    env.requests.push(copy(body)); attempts++;
    if (attempts === 1) throw new Error("Synthetic connection failure after send");
    return { schema_version: 1, receipt: { ...copy(body.p_row), id: "saved-test", revision: 2, status: "draft" } };
  };
  api.state.receiptDirty = true;
  await api.saveReceipt(); assert(api.state.receiptDirty); assert.equal(env.requests[0].action, "receipt_save");
  assert(!Object.hasOwn(env.requests[0].p_row.lines[0], "qty_base"), "Server derives base quantity");
  assert(!Object.hasOwn(env.requests[0].p_row.lines[0], "factor"));
  const persisted = [...env.storage.values()].map(JSON.parse)[0]; assert.equal(persisted.keys.length, 1);
  await api.saveReceipt(); assert.equal(env.requests[0].p_row.idempotency_key, env.requests[1].p_row.idempotency_key);
  assert.equal(api.state.receipt.status, "draft"); assert(!api.state.receiptDirty);
  assert.equal(env.requests.filter(r => /purchase|expense|opening_approve/.test(r.action)).length, 0, "Receiving does not create a purchase expense");
  const saveBinding = setup(); saveBinding.api.state.receipt = { ...copy(receipt), invoice_id: "test-invoice-a" };
  saveBinding.api.state.receipt.lines[0].invoice_line_no = null;
  saveBinding.ctx.SupaEngine.warehouse = async body => { saveBinding.requests.push(copy(body)); return { schema_version: 1, receipt: { ...copy(body.p_row), id: "saved-linked", revision: 2, status: "draft" } }; };
  await saveBinding.api.saveReceipt(); assert.equal(saveBinding.requests[0].p_row.lines[0].invoice_line_no, null, "Draft may save before binding selection");
  saveBinding.api.state.receipt.lines[0].invoice_line_no = 1;
  await saveBinding.api.saveReceipt(); assert.equal(saveBinding.requests[1].p_row.lines[0].invoice_line_no, 1, "Draft persists the selected source ordinal");
  assert.equal(setup("owner", "en").api.text("receive"), "Receive goods");
  assert.equal(setup("owner", "bn").api.text("receive"), "পণ্য গ্রহণ");
  assert.equal(setup("owner", "am").api.text("receive"), "Receive goods", "Amharic uses the existing English fallback");

  // Filtering the displayed count never narrows its approval or save scope.
  const filtered = setup();
  filtered.api.state.opening.lines[0].qty_base = 1000;
  filtered.api.state.opening.lines[1].qty_base = 0;
  filtered.api.state.openingQuery = "أرز"; filtered.api.state.openingGroup = "نشويات";
  filtered.api.render();
  assert.equal((filtered.view.innerHTML.match(/data-wh-count=/g) || []).length, 1);
  assert(filtered.view.innerHTML.includes("2 / 3"), "Progress covers every expected material, not only the visible match");
  filtered.ctx.SupaEngine.warehouse = async body => { filtered.requests.push(copy(body)); return { schema_version: 1, opening: { ...copy(body.p_row), id: "filtered-count", status: "draft", revision: 2 } }; };
  await filtered.api.saveOpening();
  assert.equal(filtered.requests[0].p_row.lines.length, 3, "All expected count rows are saved while one is visible");
  assert.deepEqual(filtered.requests[0].p_row.lines.map(l => l.qty_base), [1000, 0, null], "Hidden zero and uncounted null remain intact");
  // The kitchen can record a physical issue without an incoming document.
  // Reconciliation is for the owner/accountant. A posted receipt offsets the same net issue once.
  const pending = setup();
  pending.now("2027-01-02T10:00:00Z");
  pending.ctx.invScreen="stock";
  let approved=false, balance=null;
  pending.ctx.SupaEngine.warehouse=async()=>{
    const data=copy(fixture);
    if (approved) data.opening.status="approved";
    return data;
  };
  pending.ctx.SupaEngine.rpc=async name=>{
    assert.equal(name,"ph_kitchen_day");
    return {opened:approved, items:[{id:"test-rice",name:"أرز",unit:"جم",net:3500,balance}]};
  };
  const reload=()=>vm.runInContext("WarehouseUI.load()",pending.ctx);
  await reload();
  assert.match(pending.view.innerHTML,/صافي الصرف بانتظار اعتماد الافتتاح/);
  assert.match(pending.view.innerHTML,/3.5 كجم/);
  approved=true;
  await reload();
  assert.match(pending.view.innerHTML,/صرف يحتاج مطابقة/);
  balance=-500;
  await reload();
  assert.match(pending.view.innerHTML,/0.5 كجم/);
  balance=1500;
  await reload();
  assert.doesNotMatch(pending.view.innerHTML,/whPendingIssues/);
  assert.match(pending.view.innerHTML,/1.5 كجم/);
  pending.role("chef");
  await reload();
  assert.equal(pending.ctx.invScreen,"receive");
  assert.doesNotMatch(pending.view.innerHTML,/whPendingIssues|data-wh-screen="stock"|1.5 كجم/);
  assert.match(pending.view.innerHTML,/data-wh-screen="opening"/);
  console.log("warehouse frontend checks passed; no network or production writes");
})().catch(error => { console.error(error); process.exitCode = 1; });
