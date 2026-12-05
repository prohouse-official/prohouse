// ==================== نموذج طلب المشتريات ====================
// بدل نماذج قوقل الأربعة: لكل صنف الكمية الموجودة والمطلوبة والوحدة. الأصناف من جدول purchase_items
// (ملف نقل النماذج — 272 صنف)، والطلب بينحفظ بدالة submit_purchase_request اللي بتبعت تنبيه للمالكين.
// مين بيعبّي: الشيف وفريق المطبخ (الخضار، المواد الخام، القهوة) · أبو يونس (البلاستيك والمنظفات) · المالك كل الأقسام.
// بتتغير من إعداد purchase_request_access: {"veg":["chef","kitchen"],"plastic":["emp_4"],...} (دور أو رقم موظف).

const PO_SECTIONS = [
  { k: "veg", ar: "الخضروات والفواكه", icon: "🥦" },
  { k: "raw", ar: "المواد الخام والجافة والأجبان", icon: "🧂" },
  { k: "plastic", ar: "البلاستيك والمنظفات", icon: "🧴" },
  { k: "coffee", ar: "القهوة ومستلزماتها", icon: "☕" }
];
const PO_DEFAULT_ACCESS = { veg: ["chef", "kitchen"], raw: ["chef", "kitchen"], coffee: ["chef", "kitchen"], plastic: ["emp_4"] };
const PO_BRANCHES = [
  { v: "الروضة", ar: "الروضة (المطبخ المركزي)" },
  { v: "الشاطئ", ar: "الشاطئ" },
  { v: "عبداللطيف جميل", ar: "عبداللطيف جميل" },
  { v: "المستودع المركزي", ar: "المستودع المركزي" }
];
const PO_PRIORITIES = ["عادي", "عاجل", "ضروري اليوم"];
const PO_STATUS = { open: "مفتوح", done: "تم الشراء", archived: "مؤرشف" };

let poMode = "new";        // new | list
let poSection = "";
let poItems = [];          // من purchase_items
let poRows = {};           // code → {have, need, unit, note}
let poCustom = [];         // أصناف أخرى: [{name, pack, unit, have, need, note}]
let poHead = { branch: "", needed_by: "", priority: "عادي", notes: "" };
let poSearch = "";
let poRequests = [];
let poOpenId = null;
let poBusy = false;
let poLoadSeq = 0;

function poAccess() {
  let acc = PO_DEFAULT_ACCESS;
  try {
    const raw = typeof currentSettings !== "undefined" && currentSettings.purchase_request_access;
    if (raw) acc = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (e) { acc = PO_DEFAULT_ACCESS; }
  return acc;
}
// الأقسام اللي الموظف الحالي بيقدر يطلب منها
function poAllowedSections() {
  const emp = Auth.getEmployee && Auth.getEmployee();
  if (!emp) return [];
  if (emp.role === "owner") return PO_SECTIONS.map(s => s.k);
  if (Auth.isReadOnly()) return [];
  const acc = poAccess();
  return PO_SECTIONS.map(s => s.k).filter(k => (acc[k] || []).some(x => x === emp.role || x === emp.id));
}
// التاب بيطلع للمالك والمحاسب (قراءة)، ولكل حدا إله قسم يطلب منه
function purchaseRequestsTabAllowed() {
  return Auth.isOwner() || Auth.isReadOnly() || poAllowedSections().length > 0;
}

function poSecName(k) { const s = PO_SECTIONS.find(x => x.k === k); return s ? s.ar : k; }
function poNum(v) {
  const s = String(v == null ? "" : v).trim().replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٫,]/g, ".");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
function poFmt(n) { return n == null || n === "" ? "" : String(Math.round(Number(n) * 1000) / 1000); }
function poRiyadhTime(iso) {
  try {
    return new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", weekday: "short", day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  } catch (e) { return String(iso || "").slice(0, 16).replace("T", " "); }
}

// ---- مسودة لكل قسم على الجهاز (لو انقطع النت أو سكّر التطبيق) ----
function poDraftKey() { const e = Auth.getEmployee && Auth.getEmployee(); return `ph_po_draft:${e ? e.id : ""}:${poSection}`; }
function poSaveDraft() {
  try { localStorage.setItem(poDraftKey(), JSON.stringify({ rows: poRows, custom: poCustom, head: poHead, at: Date.now() })); } catch (e) { /* التخزين ممنوع */ }
}
function poLoadDraft() {
  poRows = {}; poCustom = [];
  try {
    const d = JSON.parse(localStorage.getItem(poDraftKey()) || "null");
    if (d && Date.now() - (d.at || 0) < 3 * 86400000) {
      poRows = d.rows || {}; poCustom = d.custom || [];
      if (d.head) poHead = { ...poHead, ...d.head };
    }
  } catch (e) { /* مسودة تالفة */ }
}
function poClearDraft() { try { localStorage.removeItem(poDraftKey()); } catch (e) { /* */ } }

function poDefaultBranch() {
  const mine = (Auth.branches && Auth.branches()) || [];
  const hit = PO_BRANCHES.find(b => mine.includes(b.v));
  return hit ? hit.v : "الروضة";
}

async function loadPurchaseRequestsView() {
  const view = document.getElementById("purorderView");
  if (!view) return;
  const allowed = poAllowedSections();
  if (!allowed.length) poMode = "list";
  if (poMode === "new" && !allowed.includes(poSection)) poSection = allowed[0] || "";
  if (!poHead.branch) poHead.branch = poDefaultBranch();
  if (!poHead.needed_by) poHead.needed_by = addDaysStr(todayStr(), 1);
  const seq = ++poLoadSeq;
  view.innerHTML = '<div class="loader">جاري التحميل…</div>';
  try {
    if (poMode === "new") {
      if (!poItems.length) poItems = await SupaEngine.getPurchaseItems();
    } else {
      poRequests = await SupaEngine.getPurchaseRequests();
    }
  } catch (e) {
    if (seq !== poLoadSeq) return;
    view.innerHTML = `<div class="empty-state">⚠ تعذّر التحميل — ${escHtml(e.message || String(e))}</div>`;
    return;
  }
  if (seq !== poLoadSeq) return;
  if (poMode === "new") poLoadDraft();
  renderPurchaseRequestsView();
}

function renderPurchaseRequestsView() {
  const view = document.getElementById("purorderView");
  if (!view) return;
  const allowed = poAllowedSections();
  view.innerHTML = `
    <h2 class="juice-page-title">🛒 نموذج طلب المشتريات</h2>
    <div class="po-modes">
      ${allowed.length ? `<button type="button" class="po-mode ${poMode === "new" ? "on" : ""}" data-pomode="new">➕ طلب جديد</button>` : ""}
      <button type="button" class="po-mode ${poMode === "list" ? "on" : ""}" data-pomode="list">📋 الطلبات</button>
    </div>
    ${poMode === "new" ? poNewHtml(allowed) : poListHtml()}`;
  bindPurchaseRequestsView();
}

// ---------- طلب جديد ----------
function poNewHtml(allowed) {
  const items = poItems.filter(i => i.section === poSection);
  const q = poSearch.trim();
  const shown = q ? items.filter(i => (i.name + " " + (i.pack || "")).includes(q)) : items;
  const groups = [];
  shown.forEach(i => { let g = groups.find(x => x.name === (i.supplier || i.grp || "")); if (!g) groups.push(g = { name: i.supplier || i.grp || "", items: [] }); g.items.push(i); });
  const nNeed = poCountNeed();
  return `
    <div class="item-card">
      <div class="po-secs">${PO_SECTIONS.filter(s => allowed.includes(s.k)).map(s =>
        `<button type="button" class="po-sec ${s.k === poSection ? "on" : ""}" data-posec="${s.k}">${s.icon} ${escHtml(s.ar)}</button>`).join("")}</div>
      <div class="inputs-row po-head">
        <div class="field"><label>الفرع</label><select id="poBranch">${PO_BRANCHES.map(b => `<option value="${escHtml(b.v)}" ${b.v === poHead.branch ? "selected" : ""}>${escHtml(b.ar)}</option>`).join("")}</select></div>
        <div class="field"><label>مطلوب قبل</label><input type="date" id="poNeededBy" value="${escHtml(poHead.needed_by)}"></div>
        <div class="field"><label>الأولوية</label><select id="poPriority">${PO_PRIORITIES.map(p => `<option ${p === poHead.priority ? "selected" : ""}>${p}</option>`).join("")}</select></div>
      </div>
      <div class="cust-hint">اكتب الموجود عندك والمطلوب لكل صنف (بتقبل كسور متل 0.5 و 0.25). الصنف اللي ما بدك منه اتركه فاضي.</div>
      <input type="search" id="poSearch" class="po-search" placeholder="🔍 دوّر على صنف…" value="${escHtml(poSearch)}">
    </div>
    ${groups.map(g => `<div class="item-card po-group">
      <div class="po-gname">${escHtml(g.name)}</div>
      <div class="po-thead"><span>الصنف</span><span>الموجود</span><span>المطلوب</span><span>الوحدة</span></div>
      ${g.items.map(poRowHtml).join("")}
    </div>`).join("") || `<div class="item-card"><div class="cust-hint">ما في أصناف بهالبحث.</div></div>`}
    <div class="item-card po-group">
      <div class="po-gname">أصناف أخرى</div>
      ${poCustom.map(poCustomHtml).join("")}
      <button type="button" class="btn" id="poAddCustom">➕ إضافة صنف مش بالقائمة</button>
    </div>
    <div class="item-card">
      <div class="field"><label>ملاحظات عامة</label><textarea id="poNotes" rows="2" placeholder="اختياري">${escHtml(poHead.notes || "")}</textarea></div>
    </div>
    <div class="po-submitbar">
      <span id="poCount">${nNeed} صنف مطلوب</span>
      <button type="button" class="btn gold" id="poSubmit" ${poBusy ? "disabled" : ""}>${poBusy ? "⏳ جاري الإرسال…" : "📤 إرسال الطلب"}</button>
    </div>`;
}

function poRowHtml(i) {
  const r = poRows[i.code] || {};
  const units = (i.units && i.units.length ? i.units : ["حبة"]);
  const unit = r.unit && units.includes(r.unit) ? r.unit : units[0];
  return `<div class="po-row ${poNum(r.need) > 0 ? "need" : ""}" data-pocode="${escHtml(i.code)}">
    <div class="po-name">${escHtml(i.name)}${i.pack ? `<small>${escHtml(i.pack)}</small>` : ""}</div>
    <input type="text" inputmode="decimal" class="po-in" data-pof="have" value="${escHtml(r.have ?? "")}" aria-label="الموجود">
    <input type="text" inputmode="decimal" class="po-in" data-pof="need" value="${escHtml(r.need ?? "")}" aria-label="المطلوب">
    <select class="po-unit" data-pof="unit">${units.map(u => `<option ${u === unit ? "selected" : ""}>${escHtml(u)}</option>`).join("")}</select>
    <input type="text" class="po-note" data-pof="note" value="${escHtml(r.note || "")}" placeholder="ملاحظة (لون، مقاس، شركة…)">
  </div>`;
}
function poCustomHtml(c, idx) {
  return `<div class="po-row po-custom ${poNum(c.need) > 0 ? "need" : ""}" data-pocustom="${idx}">
    <div class="po-name"><input type="text" class="po-cname" data-pof="name" value="${escHtml(c.name || "")}" placeholder="اسم الصنف">
      <input type="text" class="po-cname" data-pof="pack" value="${escHtml(c.pack || "")}" placeholder="المقاس أو العبوة"></div>
    <input type="text" inputmode="decimal" class="po-in" data-pof="have" value="${escHtml(c.have ?? "")}" aria-label="الموجود">
    <input type="text" inputmode="decimal" class="po-in" data-pof="need" value="${escHtml(c.need ?? "")}" aria-label="المطلوب">
    <select class="po-unit" data-pof="unit">${["كجم", "حبة", "كرتون", "علبة", "عبوة", "كيس", "ربطة", "جالون", "باكيت", "رول", "شوال", "قالب", "زجاجة"].map(u => `<option ${u === (c.unit || "حبة") ? "selected" : ""}>${u}</option>`).join("")}</select>
    <input type="text" class="po-note" data-pof="note" value="${escHtml(c.note || "")}" placeholder="ملاحظة">
    <button type="button" class="po-del" data-podel="${idx}" aria-label="شيل">✕</button>
  </div>`;
}
function poCountNeed() {
  return Object.values(poRows).filter(r => poNum(r.need) > 0).length + poCustom.filter(c => poNum(c.need) > 0 && String(c.name || "").trim()).length;
}

// ---------- قائمة الطلبات ----------
function poListHtml() {
  const allowed = poAllowedSections();
  const all = Auth.isOwner() || Auth.isReadOnly();
  const list = poRequests.filter(r => all || allowed.includes(r.section));
  const open = poOpenId != null ? list.find(r => r.id === poOpenId) : null;
  if (open) return poDetailHtml(open);
  if (!list.length) return `<div class="item-card"><div class="cust-hint">ما في طلبات لسا.</div></div>`;
  return `<div class="po-list">${list.map(r => {
    const items = Array.isArray(r.items) ? r.items : [];
    const n = items.filter(x => Number(x.need) > 0).length;
    return `<button type="button" class="item-card po-card st-${escHtml(r.status)}" data-poopen="${r.id}">
      <div class="po-card-top"><b>${escHtml(poSecName(r.section))}</b><span class="po-st">${escHtml(PO_STATUS[r.status] || r.status)}</span></div>
      <div>${escHtml(r.branch || "")} · ${n} صنف${r.priority && r.priority !== "عادي" ? ` · <b class="po-pri">${escHtml(r.priority)}</b>` : ""}</div>
      <small>${escHtml(r.employee_name || "")} · ${escHtml(poRiyadhTime(r.created_at))}${r.needed_by ? ` · مطلوب قبل ${escHtml(r.needed_by)}` : ""}</small>
    </button>`;
  }).join("")}</div>`;
}

function poSuppliersOf(r) {
  const items = (Array.isArray(r.items) ? r.items : []).filter(x => Number(x.need) > 0);
  const m = new Map();
  items.forEach(x => { const s = x.supplier || "أصناف أخرى"; if (!m.has(s)) m.set(s, []); m.get(s).push(x); });
  return [...m.entries()].map(([name, items]) => ({ name, items }));
}

function poDetailHtml(r) {
  const items = Array.isArray(r.items) ? r.items : [];
  const sups = poSuppliersOf(r);
  const zeroNeed = items.filter(x => !(Number(x.need) > 0));
  return `<div class="item-card">
      <button type="button" class="btn" id="poBack">→ رجوع للطلبات</button>
      <h3 class="po-dtitle">${escHtml(poSecName(r.section))} — ${escHtml(r.branch || "")}</h3>
      <div class="cust-hint">${escHtml(r.employee_name || "")} · ${escHtml(poRiyadhTime(r.created_at))}${r.needed_by ? ` · مطلوب قبل ${escHtml(r.needed_by)}` : ""} · الأولوية: ${escHtml(r.priority || "عادي")} · الحالة: ${escHtml(PO_STATUS[r.status] || r.status)}</div>
      ${r.notes ? `<div class="po-notes">📝 ${escHtml(r.notes)}</div>` : ""}
      <div class="po-actions">
        <button type="button" class="btn gold" data-popdf="all">📄 PDF الطلب كامل</button>
        ${Auth.isOwner() && r.status === "open" ? `<button type="button" class="btn" data-postatus="done">✅ تم الشراء</button>` : ""}
        ${Auth.isOwner() && r.status !== "archived" ? `<button type="button" class="btn" data-postatus="archived">🗄 أرشفة</button>` : ""}
        ${Auth.isOwner() && r.status !== "open" ? `<button type="button" class="btn" data-postatus="open">↩ رجّعه مفتوح</button>` : ""}
      </div>
    </div>
    ${sups.map((s, si) => `<div class="item-card po-group">
      <div class="po-gname">${escHtml(s.name)} <button type="button" class="btn po-pdfbtn" data-popdf="${si}">📄 PDF للمورد</button></div>
      <table class="po-table"><thead><tr><th>الصنف</th><th>الموجود</th><th>المطلوب</th><th>الوحدة</th></tr></thead><tbody>
      ${s.items.map(x => `<tr><td>${escHtml(x.name)}${x.pack ? `<small> · ${escHtml(x.pack)}</small>` : ""}${x.note ? `<div class="po-xnote">${escHtml(x.note)}</div>` : ""}</td>
        <td>${x.have == null ? '<span class="po-miss">—</span>' : escHtml(poFmt(x.have))}</td><td><b>${escHtml(poFmt(x.need))}</b></td><td>${escHtml(x.unit || "")}</td></tr>`).join("")}
      </tbody></table></div>`).join("")}
    ${zeroNeed.length ? `<div class="item-card po-group"><div class="po-gname">موجود بدون طلب (${zeroNeed.length})</div>
      <table class="po-table"><tbody>${zeroNeed.map(x => `<tr><td>${escHtml(x.name)}</td><td>${escHtml(poFmt(x.have))}</td><td>${escHtml(x.unit || "")}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
}

// ---------- الأحداث ----------
function bindPurchaseRequestsView() {
  const view = document.getElementById("purorderView");
  view.querySelectorAll("[data-pomode]").forEach(b => b.addEventListener("click", () => { poMode = b.dataset.pomode; poOpenId = null; loadPurchaseRequestsView(); }));
  if (poMode === "new") {
    view.querySelectorAll("[data-posec]").forEach(b => b.addEventListener("click", () => {
      poSaveDraft(); poSection = b.dataset.posec; poSearch = ""; poLoadDraft(); renderPurchaseRequestsView();
    }));
    const head = () => {
      poHead.branch = document.getElementById("poBranch").value;
      poHead.needed_by = document.getElementById("poNeededBy").value;
      poHead.priority = document.getElementById("poPriority").value;
      poHead.notes = document.getElementById("poNotes").value;
      poSaveDraft();
    };
    ["poBranch", "poNeededBy", "poPriority", "poNotes"].forEach(id => document.getElementById(id).addEventListener("change", head));
    const s = document.getElementById("poSearch");
    s.addEventListener("input", () => {
      poSearch = s.value; const pos = s.selectionStart;
      renderPurchaseRequestsView();
      const s2 = document.getElementById("poSearch"); s2.focus(); try { s2.setSelectionRange(pos, pos); } catch (e) { /* */ }
    });
    view.querySelectorAll(".po-row").forEach(row => {
      row.querySelectorAll("[data-pof]").forEach(inp => {
        const ev = inp.tagName === "SELECT" ? "change" : "input";
        inp.addEventListener(ev, () => {
          const f = inp.dataset.pof;
          let target;
          if (row.dataset.pocode) { target = poRows[row.dataset.pocode] = poRows[row.dataset.pocode] || {}; }
          else target = poCustom[Number(row.dataset.pocustom)];
          if (!target) return;
          target[f] = inp.value;
          if (row.dataset.pocode && f !== "unit" && !target.unit) target.unit = row.querySelector(".po-unit").value;
          if (f === "have" || f === "need") inp.classList.toggle("bad", Number.isNaN(poNum(inp.value)));
          row.classList.toggle("need", poNum(target.need) > 0);
          const c = document.getElementById("poCount"); if (c) c.textContent = `${poCountNeed()} صنف مطلوب`;
          poSaveDraft();
        });
      });
    });
    view.querySelectorAll("[data-podel]").forEach(b => b.addEventListener("click", () => { poCustom.splice(Number(b.dataset.podel), 1); poSaveDraft(); renderPurchaseRequestsView(); }));
    document.getElementById("poAddCustom").addEventListener("click", () => { poCustom.push({ unit: "حبة" }); poSaveDraft(); renderPurchaseRequestsView(); });
    document.getElementById("poSubmit").addEventListener("click", submitPurchaseRequest);
  } else {
    view.querySelectorAll("[data-poopen]").forEach(b => b.addEventListener("click", () => { poOpenId = Number(b.dataset.poopen); renderPurchaseRequestsView(); window.scrollTo(0, 0); }));
    const back = document.getElementById("poBack");
    if (back) back.addEventListener("click", () => { poOpenId = null; renderPurchaseRequestsView(); });
    view.querySelectorAll("[data-popdf]").forEach(b => b.addEventListener("click", () => sharePurchaseRequestPdf(b.dataset.popdf, b)));
    view.querySelectorAll("[data-postatus]").forEach(b => b.addEventListener("click", async () => {
      const r = poRequests.find(x => x.id === poOpenId); if (!r) return;
      b.disabled = true;
      try {
        await SupaEngine.rpc("set_purchase_request_status", { p_id: r.id, p_status: b.dataset.postatus });
        r.status = b.dataset.postatus;
        showToast("✅ انحفظ");
        if (r.status === "archived") poOpenId = null;
        renderPurchaseRequestsView();
      } catch (e) { b.disabled = false; showToast("⚠ " + (e.message || e)); }
    }));
  }
}

async function submitPurchaseRequest() {
  if (poBusy) return;
  const bad = [];
  const items = [];
  poItems.filter(i => i.section === poSection).forEach(i => {
    const r = poRows[i.code]; if (!r) return;
    const have = poNum(r.have), need = poNum(r.need);
    if (Number.isNaN(have) || Number.isNaN(need)) { bad.push(i.name); return; }
    if (have == null && need == null) return;
    const units = i.units && i.units.length ? i.units : ["حبة"];
    items.push({ code: i.code, name: i.name, pack: i.pack || "", supplier: i.supplier || i.grp || "", unit: r.unit && units.includes(r.unit) ? r.unit : units[0], have, need: need || 0, note: String(r.note || "").trim() });
  });
  poCustom.forEach(c => {
    const name = String(c.name || "").trim(); if (!name) return;
    const have = poNum(c.have), need = poNum(c.need);
    if (Number.isNaN(have) || Number.isNaN(need)) { bad.push(name); return; }
    if (have == null && need == null) return;
    items.push({ code: "", name, pack: String(c.pack || "").trim(), supplier: "أصناف أخرى", unit: c.unit || "حبة", have, need: need || 0, note: String(c.note || "").trim(), custom: true });
  });
  if (bad.length) { showToast("⚠ في رقم مش مفهوم عند: " + bad.slice(0, 3).join("، ")); return; }
  const needed = items.filter(x => x.need > 0);
  if (!needed.length) { showToast("⚠ اكتب المطلوب لصنف واحد عالأقل"); return; }
  const noHave = needed.filter(x => x.have == null);
  if (noHave.length && !confirm(`في ${noHave.length} صنف مطلوب بدون الكمية الموجودة (${noHave.slice(0, 3).map(x => x.name).join("، ")}${noHave.length > 3 ? "…" : ""}).\nتبعت الطلب هيك؟`)) return;
  poBusy = true; renderPurchaseRequestsView();
  try {
    await SupaEngine.rpc("submit_purchase_request", { p: { section: poSection, branch: poHead.branch, needed_by: poHead.needed_by, priority: poHead.priority, notes: poHead.notes, items } });
    poClearDraft(); poRows = {}; poCustom = []; poHead.notes = "";
    showToast(`✅ انبعت الطلب (${needed.length} صنف) — وصل تنبيه للمالك`);
    poBusy = false; poMode = "list"; poOpenId = null;
    loadPurchaseRequestsView();
  } catch (e) {
    poBusy = false; renderPurchaseRequestsView();
    showToast("⚠ ما انبعت — " + (e.message || e) + " (المسودة محفوظة)");
  }
}

// ---------- PDF ----------
function poSheetHtml(r, sup) {
  const forSupplier = sup && sup.name;
  const items = forSupplier ? sup.items : (Array.isArray(r.items) ? r.items : []).filter(x => Number(x.need) > 0);
  return `<div class="po-sheet" dir="rtl" style="width:760px;padding:24px;background:#fff;color:#333;font-family:Tajawal,'Noto Sans Arabic',sans-serif">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1px solid #bbb;padding-bottom:8px;margin-bottom:10px">
      <div><div style="font-size:22px;font-weight:700">طلب مشتريات${forSupplier ? " — " + escHtml(sup.name) : ""}</div>
        <div style="font-size:14px;color:#666">${escHtml(poSecName(r.section))} · ${escHtml(r.branch || "")}</div></div>
      <div style="font-size:13px;color:#555;text-align:left">رقم ${r.id}<br>${escHtml(poRiyadhTime(r.created_at))}${r.needed_by ? `<br>مطلوب قبل ${escHtml(r.needed_by)}` : ""}${r.priority && r.priority !== "عادي" ? `<br><b>${escHtml(r.priority)}</b>` : ""}</div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr style="background:#f4f4f4">${["#", "الصنف", ...(forSupplier ? [] : ["المورد", "الموجود"]), "الكمية المطلوبة", "الوحدة", "ملاحظات"].map(h => `<th style="border:1px solid #ccc;padding:5px 6px;text-align:right">${h}</th>`).join("")}</tr></thead>
      <tbody>${items.map((x, i) => `<tr>
        <td style="border:1px solid #ccc;padding:5px 6px;text-align:center">${i + 1}</td>
        <td style="border:1px solid #ccc;padding:5px 6px">${escHtml(x.name)}${x.pack ? `<span style="color:#777"> · ${escHtml(x.pack)}</span>` : ""}</td>
        ${forSupplier ? "" : `<td style="border:1px solid #ccc;padding:5px 6px">${escHtml(x.supplier || "")}</td><td style="border:1px solid #ccc;padding:5px 6px;text-align:center">${x.have == null ? "—" : escHtml(poFmt(x.have))}</td>`}
        <td style="border:1px solid #ccc;padding:5px 6px;text-align:center;font-weight:700">${escHtml(poFmt(x.need))}</td>
        <td style="border:1px solid #ccc;padding:5px 6px;text-align:center">${escHtml(x.unit || "")}</td>
        <td style="border:1px solid #ccc;padding:5px 6px;color:#555">${escHtml(x.note || "")}</td></tr>`).join("")}</tbody>
    </table>
    ${!forSupplier && r.notes ? `<div style="margin-top:10px;font-size:13px">ملاحظات: ${escHtml(r.notes)}</div>` : ""}
    <div style="margin-top:10px;font-size:12px;color:#888">برو هاوس · طلب ${escHtml(r.employee_name || "")}</div>
  </div>`;
}

async function sharePurchaseRequestPdf(which, btn) {
  const r = poRequests.find(x => x.id === poOpenId); if (!r) return;
  const sups = poSuppliersOf(r);
  const sup = which === "all" ? null : sups[Number(which)];
  const label = btn.textContent; btn.disabled = true; btn.textContent = "⏳ جاري التجهيز…";
  const stage = document.createElement("div");
  stage.style.cssText = "position:fixed;left:-99999px;top:0;background:#fff;";
  document.body.appendChild(stage);
  try {
    await loadPdfLibs();
    if (!window.html2canvas || !window.jspdf) throw new Error("مكتبة PDF ما تحمّلت — تأكد من النت");
    stage.innerHTML = poSheetHtml(r, sup);
    const canvas = await html2canvas(stage.firstElementChild, { scale: 1.6, backgroundColor: "#ffffff", logging: false });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    const m = 10, pw = 210 - 2 * m, ph = 297 - 2 * m;
    const pxPerMm = canvas.width / pw, pagePx = Math.floor(ph * pxPerMm);
    for (let y = 0, p = 0; y < canvas.height; y += pagePx, p++) {
      const h = Math.min(pagePx, canvas.height - y);
      const c = document.createElement("canvas"); c.width = canvas.width; c.height = h;
      c.getContext("2d").drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (p) pdf.addPage();
      pdf.addImage(c.toDataURL("image/jpeg", 0.92), "JPEG", m, m, pw, h / pxPerMm);
    }
    const blob = pdf.output("blob");
    const name = `طلب_مشتريات_${r.id}_${sup ? sup.name : poSecName(r.section)}.pdf`.replace(/\s+/g, "_");
    const file = new File([blob], name, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "طلب مشتريات" }); return; } catch (e) { if (e && e.name === "AbortError") return; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast("✅ نزل الـ PDF");
  } catch (e) {
    showToast("⚠ " + (e.message || e));
  } finally { stage.remove(); btn.disabled = false; btn.textContent = label; }
}
