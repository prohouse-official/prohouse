// ==================== نموذج طلب المشتريات ====================
// بدل نماذج قوقل الأربعة: لكل صنف الكمية الموجودة والمطلوبة والوحدة. الأصناف من جدول purchase_items
// (ملف نقل النماذج — 272 صنف)، والطلب بينحفظ بدالة submit_purchase_request اللي بتبعت تنبيه للمالكين.
// مين بيعبّي: الشيف وفريق المطبخ (الخضار، المواد الخام، القهوة) · أبو يونس (البلاستيك والمنظفات والقهوة) · المالك كل الأقسام.
// بتتغير من إعداد purchase_request_access: {"veg":["chef","kitchen"],"plastic":["emp_4"],...} (دور أو رقم موظف).

const PO_SECTIONS = [
  { k: "veg", ar: "الخضروات والفواكه", bn: "শাকসবজি ও ফল", icon: "🥦" },
  { k: "raw", ar: "المواد الخام والجافة والأجبان", bn: "কাঁচামাল, শুকনো জিনিস ও চিজ", icon: "🧂" },
  { k: "plastic", ar: "البلاستيك والمنظفات", bn: "প্লাস্টিক ও পরিষ্কারের জিনিস", icon: "🧴" },
  { k: "coffee", ar: "القهوة ومستلزماتها", bn: "কফি ও সরঞ্জাম", icon: "☕" }
];
// مين بيستلم: المالك والشيف وفريق المطبخ + كريم (إعداد purchase_receivers = أرقام موظفين بفاصلة)
const PO_DEFAULT_RECEIVERS = "emp_7";
const PO_DEFAULT_ACCESS = { veg: ["chef", "kitchen"], raw: ["chef", "kitchen"], coffee: ["chef", "kitchen", "emp_4"], plastic: ["emp_4"] };
const PO_BRANCHES = [
  { v: "الروضة", ar: "الروضة (المطبخ المركزي)" },
  { v: "الشاطئ", ar: "الشاطئ" },
  { v: "عبداللطيف جميل", ar: "عبداللطيف جميل" },
  { v: "المستودع المركزي", ar: "المستودع المركزي" }
];
const PO_PRIORITIES = ["عادي", "عاجل", "ضروري اليوم"];
const PO_STATUS = { open: "بانتظار الشراء", done: "انشرى — بالطريق", partial: "استلام جزئي", received: "انستلم كامل", archived: "مؤرشف" };
const PO_STATUS_BN = { open: "কেনার অপেক্ষায়", done: "কেনা হয়েছে — আসছে", partial: "আংশিক বুঝে পাওয়া", received: "পুরোটা বুঝে পাওয়া", archived: "আর্কাইভ" };
// نص بنقالي صغير جنب العربي (فريق المطبخ)
// اللغة حسب اختيار الموظف: بنقالي لمين مختار বাংলা، وعربي للباقي
const PO_IS_BN = typeof PhLang !== "undefined" && PhLang === "bn";
function poL(ar, bn) { return PO_IS_BN && bn ? bn : ar; }
// كلمات ثابتة (الوحدات، الأولوية، مجموعات الشراء) — القيمة المحفوظة بتضل عربي
const PO_WORD_BN = {
  "كجم": "কেজি", "شوال": "বস্তা", "كرتون": "কার্টন", "علبة": "কৌটা", "عبوة": "প্যাক", "ربطة": "আঁটি", "حبة": "পিস", "جالون": "গ্যালন",
  "كيس": "ব্যাগ", "شبك": "জাল ব্যাগ", "قالب": "ব্লক", "باكيت": "প্যাকেট", "رول": "রোল", "زجاجة": "বোতল", "بخاخ": "স্প্রে", "زوج": "জোড়া",
  "عادي": "সাধারণ", "عاجل": "জরুরি", "ضروري اليوم": "আজই লাগবে",
  "الحلقة": "হালাকা (সবজি বাজার)", "مطحنة الوفاء": "আল ওয়াফা মিল", "اقتصاد الأولى": "ইকতিসাদ আল উলা", "مستلزمات الحلويات": "মিষ্টির সরঞ্জাম",
  "تمر معجون": "খেজুর পেস্ট", "البلاستيك والتغليف": "প্লাস্টিক ও প্যাকেজিং", "المنظفات": "পরিষ্কারক", "المنظفات وأدوات النظافة": "পরিষ্কারক ও সরঞ্জাম",
  "مواد القهوة والمشروبات": "কফি ও পানীয়", "مستهلكات القهوة": "কফির সরঞ্জাম", "أصناف أخرى": "অন্য জিনিস"
};
function poW(ar) { return poL(ar, PO_WORD_BN[ar]); }
function poItemBn(code) { return (typeof PO_BN !== "undefined" && PO_BN[code]) || ""; }
function poCanReceive() {
  const emp = Auth.getEmployee && Auth.getEmployee();
  if (!emp || Auth.isReadOnly()) return false;
  if (["owner", "chef", "kitchen"].includes(emp.role)) return true;
  const raw = (typeof currentSettings !== "undefined" && currentSettings.purchase_receivers) || PO_DEFAULT_RECEIVERS;
  return String(raw).split(",").map(x => x.trim()).includes(emp.id);
}

let poMode = "new";        // new | list
let poSection = "";
let poItems = [];          // من purchase_items
let poRows = {};           // code → {have, need, unit, note}
let poCustom = [];         // أصناف أخرى: [{name, pack, unit, have, need, note}]
let poHead = { branch: "", needed_by: "", priority: "عادي", notes: "" };
let poSearch = "";
let poRequests = [];
let poHist = [];           // آخر الطلبات (لعرض «آخر طلب» وزر «كرّر آخر طلب»)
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
  return Auth.isOwner() || Auth.isReadOnly() || poAllowedSections().length > 0 || poCanReceive();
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

// آخر مرة انطلب فيها كل صنف (من آخر طلبات القسم): code → {need, unit, at}
function poLastMap(section) {
  const m = {};
  (poHist || []).filter(r => r.section === section).forEach(r => {   // الأحدث أول
    (Array.isArray(r.items) ? r.items : []).forEach(x => { if (x.code && Number(x.need) > 0 && !m[x.code]) m[x.code] = { need: Number(x.need), unit: x.unit, at: r.created_at }; });
  });
  return m;
}
function poAgo(iso) {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return d <= 0 ? poL("اليوم", "আজ") : d === 1 ? poL("أمس", "গতকাল") : poL(`قبل ${d} يوم`, `${d} দিন আগে`);
}
function poRepeatLast() {
  const last = (poHist || []).find(r => r.section === poSection);
  if (!last) { showToast(poL("ما في طلب سابق لهالقسم", "এই বিভাগে আগের কোনো অর্ডার নেই")); return; }
  let n = 0;
  (Array.isArray(last.items) ? last.items : []).forEach(x => {
    if (x.code && Number(x.need) > 0) { const r = poRows[x.code] = poRows[x.code] || {}; r.need = String(x.need); r.unit = x.unit; n++; }
  });
  poSaveDraft(); renderPurchaseRequestsView();
  showToast(poL(`✅ انعبّى ${n} صنف من آخر طلب — عدّل «الموجود» والكميات`, `✅ আগের অর্ডার থেকে ${n}টা জিনিস বসানো হলো — «আছে» আর পরিমাণ ঠিক করুন`));
}

function poDefaultBranch() {
  const mine = (Auth.branches && Auth.branches()) || [];
  const hit = PO_BRANCHES.find(b => mine.includes(b.v));
  return hit ? hit.v : "الروضة";
}

async function loadPurchaseRequestsView() {
  const view = document.getElementById("purorderView");
  if (!view) return;
  if (!document.getElementById("ktBnFont")) { const l = document.createElement("link"); l.id = "ktBnFont"; l.rel = "stylesheet"; l.href = "https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;700&display=swap"; document.head.appendChild(l); }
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
      try { poHist = await SupaEngine.getPurchaseRequests(); } catch (e) { poHist = []; }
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
    <h2 class="juice-page-title">${poL("🛒 نموذج طلب المشتريات", "🛒 কেনাকাটার অর্ডার")}</h2>
    <div class="po-modes">
      ${allowed.length ? `<button type="button" class="po-mode ${poMode === "new" ? "on" : ""}" data-pomode="new">${poL("➕ طلب جديد", "➕ নতুন অর্ডার")}</button>` : ""}
      <button type="button" class="po-mode ${poMode === "list" ? "on" : ""}" data-pomode="list">${poL("📋 الطلبات والاستلام", "📋 অর্ডার ও বুঝে নেওয়া")}</button>
    </div>
    ${poMode === "new" ? poNewHtml(allowed) : poListHtml()}`;
  bindPurchaseRequestsView();
}

// ---------- طلب جديد ----------
function poNewHtml(allowed) {
  const items = poItems.filter(i => i.section === poSection);
  const q = poSearch.trim();
  const shown = q ? items.filter(i => (i.name + " " + (i.pack || "") + " " + poItemBn(i.code)).toLowerCase().includes(q.toLowerCase())) : items;
  const groups = [];
  shown.forEach(i => { let g = groups.find(x => x.name === (i.supplier || i.grp || "")); if (!g) groups.push(g = { name: i.supplier || i.grp || "", items: [] }); g.items.push(i); });
  const nNeed = poCountNeed();
  const lastMap = poLastMap(poSection);
  const hasLast = (poHist || []).some(r => r.section === poSection);
  return `
    <div class="item-card">
      <div class="po-secs">${PO_SECTIONS.filter(s => allowed.includes(s.k)).map(s =>
        `<button type="button" class="po-sec ${s.k === poSection ? "on" : ""}" data-posec="${s.k}">${s.icon} ${escHtml(poL(s.ar, s.bn))}</button>`).join("")}</div>
      <div class="inputs-row po-head">
        <div class="field"><label>${poL("الفرع", "শাখা")}</label><select id="poBranch">${PO_BRANCHES.map(b => `<option value="${escHtml(b.v)}" ${b.v === poHead.branch ? "selected" : ""}>${escHtml(b.ar)}</option>`).join("")}</select></div>
        <div class="field"><label>${poL("مطلوب قبل", "কবে লাগবে")}</label><input type="date" id="poNeededBy" value="${escHtml(poHead.needed_by)}"></div>
        <div class="field"><label>${poL("الأولوية", "জরুরি কিনা")}</label><select id="poPriority">${PO_PRIORITIES.map(p => `<option value="${p}" ${p === poHead.priority ? "selected" : ""}>${poW(p)}</option>`).join("")}</select></div>
      </div>
      <div class="cust-hint">${poL("اكتب الموجود عندك والمطلوب لكل صنف (بتقبل كسور متل 0.5 و 0.25). الصنف اللي ما بدك منه اتركه فاضي.", "প্রতিটা জিনিসের জন্য লিখুন: কতটা আছে আর কতটা লাগবে (০.৫ বা ০.২৫ লেখা যায়)। যেটা লাগবে না সেটা খালি রাখুন।")}</div>
      ${hasLast ? `<button type="button" class="btn" id="poRepeat">${poL("🔁 كرّر آخر طلب", "🔁 আগের অর্ডার আবার")}</button>` : ""}
      <input type="search" id="poSearch" class="po-search" placeholder="${poL("🔍 دوّر على صنف…", "🔍 খুঁজুন…")}" value="${escHtml(poSearch)}">
    </div>
    ${groups.map(g => `<div class="item-card po-group">
      <div class="po-gname">${escHtml(poW(g.name))}</div>
      <div class="po-thead"><span>${poL("الصنف", "জিনিস")}</span><span>${poL("الموجود", "আছে")}</span><span>${poL("المطلوب", "লাগবে")}</span><span>${poL("الوحدة", "একক")}</span></div>
      ${g.items.map(i => poRowHtml(i, lastMap)).join("")}
    </div>`).join("") || `<div class="item-card"><div class="cust-hint">ما في أصناف بهالبحث.</div></div>`}
    <div class="item-card po-group">
      <div class="po-gname">${poL("أصناف أخرى", "অন্য জিনিস")}</div>
      ${poCustom.map(poCustomHtml).join("")}
      <button type="button" class="btn" id="poAddCustom">${poL("➕ إضافة صنف مش بالقائمة", "➕ তালিকায় নেই এমন জিনিস")}</button>
    </div>
    <div class="item-card">
      <div class="field"><label>${poL("ملاحظات عامة", "মন্তব্য")}</label><textarea id="poNotes" rows="2" placeholder="${poL("اختياري", "ঐচ্ছিক")}">${escHtml(poHead.notes || "")}</textarea></div>
    </div>
    <div class="po-submitbar">
      <span id="poCount">${nNeed} ${poL("صنف مطلوب", "টা জিনিস লাগবে")}</span>
      <button type="button" class="btn gold" id="poSubmit" ${poBusy ? "disabled" : ""}>${poBusy ? poL("⏳ جاري الإرسال…", "⏳ পাঠানো হচ্ছে…") : `${poL("📤 إرسال الطلب", "📤 পাঠান")}`}</button>
    </div>`;
}

function poRowHtml(i, lastMap) {
  lastMap = lastMap || {};
  const r = poRows[i.code] || {};
  const units = (i.units && i.units.length ? i.units : ["حبة"]);
  const unit = r.unit && units.includes(r.unit) ? r.unit : units[0];
  return `<div class="po-row ${poNum(r.need) > 0 ? "need" : ""}" data-pocode="${escHtml(i.code)}">
    <div class="po-name">${escHtml(poL(i.name, poItemBn(i.code)))}${i.pack ? `<small>${escHtml(i.pack)}</small>` : ""}${lastMap[i.code] ? `<small class="po-last">${poL("آخر طلب", "শেষ অর্ডার")}: ${escHtml(poFmt(lastMap[i.code].need))} ${escHtml(poW(lastMap[i.code].unit || ""))} · ${poAgo(lastMap[i.code].at)}</small>` : ""}</div>
    <input type="text" inputmode="decimal" class="po-in" data-pof="have" value="${escHtml(r.have ?? "")}" aria-label="الموجود">
    <input type="text" inputmode="decimal" class="po-in" data-pof="need" value="${escHtml(r.need ?? "")}" aria-label="المطلوب">
    <select class="po-unit" data-pof="unit">${units.map(u => `<option value="${escHtml(u)}" ${u === unit ? "selected" : ""}>${escHtml(poW(u))}</option>`).join("")}</select>
    <input type="text" class="po-note" data-pof="note" value="${escHtml(r.note || "")}" placeholder="${poL("ملاحظة (لون، مقاس، شركة…)", "মন্তব্য (রং, সাইজ, কোম্পানি…)")}">
  </div>`;
}
function poCustomHtml(c, idx) {
  return `<div class="po-row po-custom ${poNum(c.need) > 0 ? "need" : ""}" data-pocustom="${idx}">
    <div class="po-name"><input type="text" class="po-cname" data-pof="name" value="${escHtml(c.name || "")}" placeholder="اسم الصنف">
      <input type="text" class="po-cname" data-pof="pack" value="${escHtml(c.pack || "")}" placeholder="المقاس أو العبوة"></div>
    <input type="text" inputmode="decimal" class="po-in" data-pof="have" value="${escHtml(c.have ?? "")}" aria-label="الموجود">
    <input type="text" inputmode="decimal" class="po-in" data-pof="need" value="${escHtml(c.need ?? "")}" aria-label="المطلوب">
    <select class="po-unit" data-pof="unit">${["كجم", "حبة", "كرتون", "علبة", "عبوة", "كيس", "ربطة", "جالون", "باكيت", "رول", "شوال", "قالب", "زجاجة"].map(u => `<option value="${u}" ${u === (c.unit || "حبة") ? "selected" : ""}>${poW(u)}</option>`).join("")}</select>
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
  const all = Auth.isOwner() || Auth.isReadOnly() || poCanReceive();
  const list = poRequests.filter(r => all || allowed.includes(r.section));
  const open = poOpenId != null ? list.find(r => r.id === poOpenId) : null;
  if (open) return poDetailHtml(open);
  if (!list.length) return `<div class="item-card"><div class="cust-hint">${poL("ما في طلبات لسا.", "এখনো কোনো অর্ডার নেই।")}</div></div>`;
  const nOpen = list.filter(r => r.status === "open").length;
  return `${nOpen && (Auth.isOwner() || Auth.isReadOnly() || poCanReceive()) ? `<div class="item-card"><button type="button" class="btn gold" id="poAllPdf">📄 PDF كل الطلبات المفتوحة (${nOpen})</button></div>` : ""}<div class="po-list">${list.map(r => {
    const items = Array.isArray(r.items) ? r.items : [];
    const n = items.filter(x => Number(x.need) > 0).length;
    return `<button type="button" class="item-card po-card st-${escHtml(r.status)}" data-poopen="${r.id}">
      <div class="po-card-top"><b>#${r.id} ${escHtml(poSecName(r.section))}</b><span class="po-st">${escHtml(poL(PO_STATUS[r.status] || r.status, PO_STATUS_BN[r.status]))}</span></div>
      <div>${escHtml(r.branch || "")} · ${n} ${poL("صنف", "টা জিনিস")}${r.priority && r.priority !== "عادي" ? ` · <b class="po-pri">${escHtml(r.priority)}</b>` : ""}</div>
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
  const canRec = poCanReceive() && ["open", "done", "partial"].includes(r.status);
  const idxOf = (x) => items.indexOf(x);
  const receipts = Array.isArray(r.receipts) ? r.receipts : [];
  return `<div class="item-card">
      <button type="button" class="btn" id="poBack">${poL("→ رجوع للطلبات", "→ ফিরে যান")}</button>
      <h3 class="po-dtitle">#${r.id} ${escHtml(poSecName(r.section))} — ${escHtml(r.branch || "")}</h3>
      <div class="cust-hint">${escHtml(r.employee_name || "")} · ${escHtml(poRiyadhTime(r.created_at))}${r.needed_by ? ` · مطلوب قبل ${escHtml(r.needed_by)}` : ""} · الأولوية: ${escHtml(r.priority || "عادي")}</div>
      <div class="po-stline">الحالة: <b>${escHtml(poL(PO_STATUS[r.status] || r.status, PO_STATUS_BN[r.status]))}</b>${r.bought_by ? ` · انشرى: ${escHtml(r.bought_by)} ${escHtml(poRiyadhTime(r.bought_at))}` : ""}</div>
      ${r.notes ? `<div class="po-notes">📝 ${escHtml(r.notes)}</div>` : ""}
      <div class="po-actions">
        <button type="button" class="btn gold" data-popdf="all">📄 PDF الطلب كامل</button>
        ${Auth.isOwner() && r.status === "open" ? `<button type="button" class="btn" data-postatus="done">🚚 انشرى — بالطريق</button>` : ""}
        ${Auth.isOwner() && r.status !== "archived" ? `<button type="button" class="btn" data-postatus="archived">🗄 أرشفة</button>` : ""}
        ${Auth.isOwner() && r.status !== "open" ? `<button type="button" class="btn" data-postatus="open">↩ رجّعه بانتظار الشراء</button>` : ""}
      </div>
    </div>
    ${canRec ? `<div class="item-card po-rechint">📦 ${poL("<b>الاستلام:</b> لما توصل البضاعة اكتب بخانة «وصل» شو وصل فعلاً من كل صنف، واضغط «تسجيل الاستلام» تحت. اللي ما وصل اتركه فاضي — الطلب بيضل مفتوح لحتى يكمل.", "মাল এলে «এসেছে» ঘরে লিখুন আসলে কতটা এসেছে, তারপর নিচে «বুঝে নেওয়া সেভ» চাপুন। যা আসেনি সেটা খালি রাখুন।")}</div>` : ""}
    ${sups.map((s, si) => `<div class="item-card po-group">
      <div class="po-gname">${escHtml(poW(s.name))} <button type="button" class="btn po-pdfbtn" data-popdf="${si}">📄 PDF للمورد</button></div>
      <table class="po-table"><thead><tr><th>${poL("الصنف", "জিনিস")}</th><th>${poL("الموجود", "ছিল")}</th><th>${poL("المطلوب", "লাগবে")}</th><th>${poL("وصل", "এসেছে")}</th></tr></thead><tbody>
      ${s.items.map(x => {
        const got = Number(x.received) || 0, need = Number(x.need) || 0, rest = Math.max(0, need - got);
        return `<tr class="${got >= need ? "po-full" : got > 0 ? "po-part" : ""}"><td>${escHtml(poL(x.name, poItemBn(x.code)))}${x.pack ? `<small> · ${escHtml(x.pack)}</small>` : ""}${x.note ? `<div class="po-xnote">${escHtml(x.note)}</div>` : ""}</td>
        <td>${x.have == null ? '<span class="po-miss">—</span>' : escHtml(poFmt(x.have))}</td><td><b>${escHtml(poFmt(x.need))}</b> <small>${escHtml(poW(x.unit || ""))}</small></td>
        <td>${got ? `<div class="po-got">${escHtml(poFmt(got))}${rest ? ` <small>${poL("باقي", "বাকি")} ${escHtml(poFmt(rest))}</small>` : " ✓"}</div>` : ""}${canRec && rest ? `<input type="text" inputmode="decimal" class="po-in po-recin" data-poridx="${idxOf(x)}" placeholder="${escHtml(poFmt(rest))}">` : ""}</td></tr>`;
      }).join("")}
      </tbody></table></div>`).join("")}
    ${canRec ? `<div class="item-card"><div class="field"><label>${poL("ملاحظة الاستلام", "মন্তব্য")}</label><input type="text" id="poRecNote" placeholder="${poL("اختياري: نقص، تالف، بديل…", "ঐচ্ছিক: কম, নষ্ট, বদলি…")}"></div>
      <button type="button" class="btn gold" id="poReceive">${poL("📦 تسجيل الاستلام", "📦 বুঝে নেওয়া সেভ")}</button></div>` : ""}
    ${receipts.length ? `<div class="item-card po-group"><div class="po-gname">${poL("سجل الاستلام", "বুঝে নেওয়ার হিসাব")}</div>
      ${receipts.map(rc => `<div class="po-rc">📦 ${escHtml(rc.by || "")} · ${escHtml(poRiyadhTime(rc.at))} · ${Object.keys(rc.items || {}).length} صنف${rc.note ? ` · ${escHtml(rc.note)}` : ""}</div>`).join("")}</div>` : ""}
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
          const c = document.getElementById("poCount"); if (c) c.textContent = `${poCountNeed()} ${poL("صنف مطلوب", "টা জিনিস লাগবে")}`;
          poSaveDraft();
        });
      });
    });
    view.querySelectorAll("[data-podel]").forEach(b => b.addEventListener("click", () => { poCustom.splice(Number(b.dataset.podel), 1); poSaveDraft(); renderPurchaseRequestsView(); }));
    document.getElementById("poAddCustom").addEventListener("click", () => { poCustom.push({ unit: "حبة" }); poSaveDraft(); renderPurchaseRequestsView(); });
    document.getElementById("poSubmit").addEventListener("click", submitPurchaseRequest);
    const rep = document.getElementById("poRepeat"); if (rep) rep.addEventListener("click", poRepeatLast);
  } else {
    view.querySelectorAll("[data-poopen]").forEach(b => b.addEventListener("click", () => { poOpenId = Number(b.dataset.poopen); renderPurchaseRequestsView(); window.scrollTo(0, 0); }));
    const back = document.getElementById("poBack");
    if (back) back.addEventListener("click", () => { poOpenId = null; renderPurchaseRequestsView(); });
    const allPdf = document.getElementById("poAllPdf");
    if (allPdf) allPdf.addEventListener("click", () => shareOpenPurchaseRequestsPdf(allPdf));
    view.querySelectorAll("[data-popdf]").forEach(b => b.addEventListener("click", () => sharePurchaseRequestPdf(b.dataset.popdf, b)));
    const recBtn = document.getElementById("poReceive");
    if (recBtn) recBtn.addEventListener("click", async () => {
      const r = poRequests.find(x => x.id === poOpenId); if (!r) return;
      const arr = (r.items || []).map(() => null); let n = 0, bad = false;
      view.querySelectorAll(".po-recin").forEach(inp => {
        const v = poNum(inp.value);
        if (Number.isNaN(v)) { bad = true; inp.classList.add("bad"); return; }
        if (v > 0) { arr[Number(inp.dataset.poridx)] = v; n++; }
      });
      if (bad) { showToast("⚠ في رقم مش مفهوم"); return; }
      if (!n) { showToast(poL("⚠ اكتب شو وصل لصنف واحد عالأقل", "⚠ অন্তত একটা জিনিসে «এসেছে» লিখুন")); return; }
      recBtn.disabled = true; recBtn.textContent = "⏳ جاري الحفظ…";
      try {
        const st = await SupaEngine.rpc("receive_purchase_request", { p_id: r.id, p_received: arr, p_note: (document.getElementById("poRecNote") || {}).value || "" });
        showToast(st === "received" ? poL("✅ انستلم الطلب كامل", "✅ পুরো অর্ডার বুঝে নেওয়া হয়েছে") : poL("✅ انحفظ الاستلام — في أصناف لسا ما وصلت", "✅ সেভ হয়েছে — কিছু জিনিস এখনো আসেনি"));
        poRequests = await SupaEngine.getPurchaseRequests();
        renderPurchaseRequestsView();
      } catch (e) { recBtn.disabled = false; recBtn.textContent = "📦 تسجيل الاستلام"; showToast("⚠ " + (e.message || e)); }
    });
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
  if (!needed.length) { showToast(poL("⚠ اكتب المطلوب لصنف واحد عالأقل", "⚠ অন্তত একটা জিনিসে «লাগবে» লিখুন")); return; }
  const haveOnly = items.filter(x => x.custom && !(x.need > 0) && x.have > 0);
  if (haveOnly.length && !confirm(`في ${haveOnly.length} صنف إضافي مكتوب بخانة «الموجود» بس، بدون «المطلوب» (${haveOnly.slice(0, 3).map(x => x.name).join("، ")}${haveOnly.length > 3 ? "…" : ""}).\nهدول ما رح ينطلبوا. إذا بدك تطلبهم اضغط «إلغاء» واكتب الكمية بخانة «المطلوب».`)) return;
  const noHave = needed.filter(x => x.have == null);
  if (noHave.length && !confirm(`في ${noHave.length} صنف مطلوب بدون الكمية الموجودة (${noHave.slice(0, 3).map(x => x.name).join("، ")}${noHave.length > 3 ? "…" : ""}).\nتبعت الطلب هيك؟`)) return;
  poBusy = true; renderPurchaseRequestsView();
  try {
    await SupaEngine.rpc("submit_purchase_request", { p: { section: poSection, branch: poHead.branch, needed_by: poHead.needed_by, priority: poHead.priority, notes: poHead.notes, items } });
    poClearDraft(); poRows = {}; poCustom = []; poHead.notes = "";
    showToast(poL(`✅ انبعت الطلب (${needed.length} صنف) — وصل تنبيه للمالك`, `✅ অর্ডার পাঠানো হয়েছে (${needed.length}টা জিনিস)`));
    poBusy = false; poMode = "list"; poOpenId = null;
    loadPurchaseRequestsView();
  } catch (e) {
    poBusy = false; renderPurchaseRequestsView();
    showToast("⚠ ما انبعت — " + (e.message || e) + " (المسودة محفوظة)");
  }
}

// ---------- PDF ----------
// شكل ورقة الشراء: صفحة A4 لكل مورد (حبر خفيف)، الأعمدة: م، الصنف، المطلوب، الوحدة، الموجود، تم، السعر
const PO_PDF_ROWS = 28; // أكتر من هيك بالصفحة بينقسم على صفحتين
function poArNum(s) { return String(s == null ? "" : s).replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[d]); }
function poPdfDate(r) {
  const d = r.needed_by ? new Date(r.needed_by + "T12:00:00+03:00") : new Date(r.created_at);
  try { return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-arab", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Riyadh" }).format(d).replace("،", ""); }
  catch (e) { return poArNum(r.needed_by || ""); }
}
function poPdfDay(r) { return r.needed_by || new Date(new Date(r.created_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10); }
// الصفحات: كل مورد بجدول، والموردين الصغار من نفس الطلب بيتجمّعوا بصفحة وحدة؛ المورد الطويل بينقسم
function poPdfPages(reqs, onlySup) {
  const pages = [];
  reqs.forEach(r => {
    const sec = poSecName(r.section);
    let cur = null;
    poSuppliersOf(r).forEach(s => {
      if (onlySup && s.name !== onlySup) return;
      for (let i = 0; i < s.items.length; i += PO_PDF_ROWS) {
        const t = { name: s.name || sec, rows: s.items.slice(i, i + PO_PDF_ROWS), start: i, total: s.items.length, cont: i > 0 };
        const used = cur ? cur.tables.reduce((a, x) => a + x.rows.length + 3, 0) : 0;
        if (!cur || used + t.rows.length + 3 > PO_PDF_ROWS + 2) { cur = { r, sec, tables: [] }; pages.push(cur); }
        cur.tables.push(t);
      }
    });
  });
  pages.forEach(pg => {
    const names = [...new Set(pg.tables.map(t => t.name))];
    pg.title = `${pg.sec}${names.length === 1 && names[0] === pg.sec ? "" : " - " + names.join(" و")}`;
    pg.count = pg.tables.reduce((a, t) => a + t.rows.length, 0);
    pg.cont = pg.tables[0].cont;
  });
  return pages;
}
function poPdfPageHtml(pg, n, of, allCount) {
  const r = pg.r, td = "border:1px solid #d5e3dc;padding:5px 8px";
  const th = `${td};background:#e6efea;color:#1f5a45;font-weight:700;font-size:12px`;
  const c = "text-align:center";
  const table = (t) => `<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px">
      <thead><tr><th style="${th};width:22px;${c}">م</th><th style="${th};text-align:right">الصنف</th><th style="${th};width:58px;${c}">المطلوب</th><th style="${th};width:58px;${c}">الوحدة</th><th style="${th};width:58px;${c}">الموجود</th><th style="${th};width:26px;${c}">تم</th><th style="${th};width:70px;${c}">السعر</th></tr></thead>
      <tbody><tr><td colspan="7" style="${td};background:#f1f6f3;font-weight:700;color:#1f5a45;font-size:14px">${escHtml(t.name)}${t.cont ? " (تكملة)" : ""}</td></tr>
      ${t.rows.map((x, i) => `<tr>
        <td style="${td};${c};color:#666">${poArNum(t.start + i + 1)}</td>
        <td style="${td}">${escHtml(poArNum(x.name))}${x.note ? `<div style="font-size:11px;color:#777">${escHtml(poArNum(x.note))}</div>` : ""}</td>
        <td style="${td};${c};font-weight:700;font-size:14.5px">${poArNum(poFmt(x.need))}</td>
        <td style="${td};${c}">${escHtml(x.unit || "")}</td>
        <td style="${td};${c};color:#888">${x.have == null ? "—" : poArNum(poFmt(x.have))}</td>
        <td style="${td};${c}"><span style="display:inline-block;width:12px;height:12px;border:1.2px solid #9ab;border-radius:2px"></span></td>
        <td style="${td}"></td></tr>`).join("")}</tbody>
    </table>`;
  return `<div dir="rtl" style="width:794px;height:1123px;box-sizing:border-box;padding:48px 36px 40px;position:relative;background:#fff;color:#2b2b2b;font-family:Tajawal,'Noto Sans Arabic',sans-serif">
    <div style="font-size:26px;font-weight:700;color:#1f5a45;margin-bottom:6px">طلبية المشتريات <span style="color:#9bb;font-weight:400">|</span> برو هاوس</div>
    <div style="font-size:13px;color:#555;margin-bottom:6px">${escHtml(poPdfDate(r))} | ${escHtml(pg.title)} | ${poArNum(pg.count)} ${pg.count > 10 ? "بندا" : "بنود"}${pg.cont ? " (تكملة)" : ""}</div>
    <div style="font-size:11.5px;color:#666;margin-bottom:16px">عدد الأصناف ${poArNum(allCount)} | الكميات حسب الطلب المرسل | طلب: ${escHtml(r.employee_name || "")} - ${escHtml(r.branch || "")} | رقم ${poArNum(r.id)}${r.priority && r.priority !== "عادي" ? ` | <b>${escHtml(r.priority)}</b>` : ""}</div>
    ${pg.tables.map(table).join("")}
    ${r.notes && !pg.cont ? `<div style="font-size:11.5px;color:#555;margin-bottom:10px">ملاحظات: ${escHtml(r.notes)}</div>` : ""}
    <div style="font-size:11.5px;color:#555">إجمالي القسم: ........................ &nbsp; المشتري: ........................ &nbsp; المستلم: ........................</div>
    <div style="position:absolute;bottom:34px;right:36px;left:36px;border-top:1px solid #d5e3dc;padding-top:7px;font-size:11px;color:#666">برو هاوس | ${poArNum(poPdfDay(r))} | صفحة ${poArNum(n)} من ${poArNum(of)}</div>
  </div>`;
}
async function poBuildPdf(reqs, onlySup, name, btn) {
  const pages = poPdfPages(reqs, onlySup);
  if (!pages.length) { showToast("⚠ ما في أصناف مطلوبة"); return; }
  const allCount = reqs.reduce((a, r) => a + poSuppliersOf(r).filter(s => !onlySup || s.name === onlySup).reduce((b, s) => b + s.items.length, 0), 0);
  const label = btn.textContent; btn.disabled = true; btn.textContent = "⏳ جاري التجهيز…";
  const stage = document.createElement("div");
  stage.style.cssText = "position:fixed;left:-99999px;top:0;background:#fff;";
  document.body.appendChild(stage);
  try {
    await loadPdfLibs();
    if (!window.html2canvas || !window.jspdf) throw new Error("مكتبة PDF ما تحمّلت — تأكد من النت");
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    for (let p = 0; p < pages.length; p++) {
      stage.innerHTML = poPdfPageHtml(pages[p], p + 1, pages.length, allCount);
      const canvas = await html2canvas(stage.firstElementChild, { scale: 2, backgroundColor: "#ffffff", logging: false });
      if (p) pdf.addPage();
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, 210, 297);
    }
    const blob = pdf.output("blob");
    name = name.replace(/\s+/g, "_");
    const file = new File([blob], name, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "طلبية المشتريات" }); return; } catch (e) { if (e && e.name === "AbortError") return; }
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
function sharePurchaseRequestPdf(which, btn) {
  const r = poRequests.find(x => x.id === poOpenId); if (!r) return;
  const sup = which === "all" ? null : poSuppliersOf(r)[Number(which)];
  return poBuildPdf([r], sup ? sup.name : null, `طلبية_المشتريات_${r.id}_${sup ? sup.name : poSecName(r.section)}.pdf`, btn);
}
// كل الطلبات اللي بانتظار الشراء بملف واحد (كل مورد صفحة)
function shareOpenPurchaseRequestsPdf(btn) {
  const order = PO_SECTIONS.map(s => s.k);
  const reqs = poRequests.filter(r => r.status === "open").sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || a.id - b.id);
  if (!reqs.length) { showToast("⚠ ما في طلبات بانتظار الشراء"); return; }
  return poBuildPdf(reqs, null, `طلبية_المشتريات_${poPdfDay(reqs[0])}.pdf`, btn);
}
