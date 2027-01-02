// ==================== تسجيل الإنتاج (المطبخ المركزي) ====================
// فريق الشيف بيكتب الكمية اللي انتجها من كل صنف، والشاشة بتطابقها مع مجموع طلبية الفروع لنفس اليوم.
// صف واحد لكل يوم بجدول production_checks: items = { "الفئة|الصنف": { فرع: الكمية المنتجة } }.

let prodDate = Handover.orderDay();
let prodLoadSeq = 0;
let prodLines = [];   // [{ key, itemId, name, category, unit, ordered, perBranch: {فرع: كمية} }]
let prodSaved = null; // صف production_checks
let prodLeft = {};    // «فرع|اسم الصنف» → المتبقي المخصص للتشغيل (بينقص من المطلوب إنتاجه)

// المطلوب إنتاجه لفرع = طلبيته − المتبقي المعتمد للتشغيل (نفس الوحدة بس)
function prodReuseKey(l,b) {
  return b+"|"+(b==="الروضة" && prodDate>="2027-01-02" ? (l.category||"-")+"|" : "")+chefNormName(l.name);
}
function prodNeed(l, b) {
  const o = l.perBranch[b];
  if (!o || !o.num) return { need: null, left: 0 };
  // لا تطرح وزنًا من عدد سفنديشات أو حبات.
  const left = o.num.unit === "جم" ? prodLeft[prodReuseKey(l,b)] || 0 : 0;
  return { need: Math.max(0, o.num.qty - left), left };
}

// طلبية الفروع بس (بدون اشتراكات التوصيل) — سطر لكل صنف: الإجمالي وكم طالب كل فرع
const prodNum = (t) => {
  const m = /^([\d.]+)(?:\s*(جم))?(?:\s*\((.+)\))?$/.exec(String(t || "").trim());
  return m ? { qty: Number(m[1]), unit: m[2] || m[3] || "" } : null;
};
async function prodOrderLines(date) {
  await Items.load();
  const branches = branchList();
  const perBranch = await Promise.all(branches.map(b => SupaEngine.getTomorrowOrder(date, b).catch(() => [])));
  const order = new Map(Items.current.map((it, i) => [it.id, i]));
  const sheet = chefCombinedSheet(branches, perBranch, order, []);
  return sheet.rows.map(r => {
    const parts = {};
    sheet.branches.forEach((b, i) => { if (r.byBranch[i]) parts[b] = { text: r.byBranch[i], num: prodNum(r.byBranch[i]) }; });
    return { key: `${r.category}|${r.name}`, name: r.name, category: r.category, size: r.size || "", totalText: r.total, perBranch: parts };
  });
}
// الصنف خلص تسجيله لما ينكتب المنتج لكل فرع طالبه
const prodVal = (items, key, b) => { const v = items[key]; return v && typeof v === "object" ? v[b] : undefined; };
const prodLineDone = (items, l) => Object.keys(l.perBranch).every(b => { const v = prodVal(items, l.key, b); return v !== undefined && v !== ""; });

// يوم الطلبية الافتراضي: الشيف بيشتغل على طلبية بكرا (بعد نص الليل صارت طلبية اليوم)
const prodDefaultDate = Handover.orderDay;

// ملخص اليوم للرئيسية: كم صنف انسجّل إنتاجه من كم، والطباعة
async function productionStatus(date) {
  const [lines, saved] = await Promise.all([prodOrderLines(date), SupaEngine.getProduction(date)]);
  const items = (saved && saved.items) || {};
  const done = lines.filter(l => prodLineDone(items, l)).length;
  return { total: lines.length, done, printedAt: saved && saved.printed_at };
}

// تسجيل وقت طباعة طلبية الفروع (من تقرير الشيف)
async function markProductionPrinted(date) {
  try {
    await SupaEngine.saveProduction({ date, printed_at: new Date().toISOString() }); // بيحدّث وقت الطباعة بس
  } catch (e) { /* الطباعة أهم من التسجيل */ }
}

let prodAwaitingCount = false;
let prodDatePicked = false; // اختار يوم بإيده؟ وإلا منمشي مع الساعة (التطبيق ممكن يضل مفتوح ليوم تاني)
async function loadProductionView() {
  KitchenDay.mount();
  const view = document.getElementById("kd-orders");
  if (!view) return;
  if (!prodDatePicked) prodDate = prodDefaultDate();
  const seq = ++prodLoadSeq;
  view.innerHTML = '<div class="loader">جاري تحميل الطلبية…</div>';
  try {
    const [lines, saved, left] = await Promise.all([prodOrderLines(prodDate), SupaEngine.getProduction(prodDate),
      typeof leftoverForProduction === "function" ? leftoverForProduction(prodDate) : []]);
    if (seq !== prodLoadSeq) return;
    prodAwaitingCount = !!left.awaitingApproval;
    prodLeft = {};
    left.filter(x => isWeightUnit(x.unit)).forEach(x => {
      const k = prodReuseKey(x,x.branch);
      prodLeft[k] = (prodLeft[k] || 0) + x.confirmed;
    });
    prodLines = lines; prodSaved = saved;
  } catch (e) {
    if (seq !== prodLoadSeq) return;
    view.innerHTML = `<div class="empty-state">⚠ تعذّر التحميل — ${escHtml(e.message || String(e))}</div>`;
    return;
  }
  renderProductionView();
}

const prodFmt = (n) => (Math.round(n * 100) / 100).toLocaleString("en-US");
function prodDiffHtml(ordered, produced) {
  if (produced === undefined || produced === null || produced === "") return `<span class="prod-diff todo">—</span>`;
  if (ordered === null || isNaN(Number(produced))) return `<span class="prod-diff ok">✓ مسجّل</span>`;
  const d = Number(produced) - ordered;
  const tol = Math.max(ordered * 0.05, 0.01);
  if (Math.abs(d) <= tol) return `<span class="prod-diff ok">✓ مطابق</span>`;
  return d < 0 ? `<span class="prod-diff short">ناقص ${prodFmt(-d)}</span>` : `<span class="prod-diff over">زيادة ${prodFmt(d)}</span>`;
}

// إجمالي الصنف: المطلوب إنتاجه (كل الفروع، بعد خصم المتبقي) والمنتج (مجموع خانات الفروع)
function prodItemTotalsHtml(l, valOf) {
  const bs = Object.keys(l.perBranch);
  const numeric = bs.every(b => l.perBranch[b].num);
  const unit = numeric && bs.length ? l.perBranch[bs[0]].num.unit : "";
  const need = numeric ? bs.reduce((t, b) => t + prodNeed(l, b).need, 0) : null;
  const vals = bs.map(valOf).filter(v => v !== undefined && v !== null && v !== "");
  const made = vals.reduce((t, v) => t + (Number(v) || 0), 0);
  const cls = !vals.length ? "" : need === null ? "ok" : made >= need - Math.max(need * 0.05, 0.01) ? "ok" : "short";
  return `<span class="prod-total">📋 المطلوب: <b>${need === null ? escHtml(l.totalText) : `${prodFmt(need)} ${escHtml(unit)}`}</b></span>
    <span class="prod-total prod-made ${cls}">🏭 المنتج: <b>${vals.length ? `${prodFmt(made)} ${escHtml(unit)}` : "—"}</b></span>`;
}

function renderProductionView() {
  const view = document.getElementById("kd-orders");
  const items = (prodSaved && prodSaved.items) || {};
  const ro = Auth.isReadOnly();
  const done = prodLines.filter(l => prodLineDone(items, l)).length;
  const cats = [];
  prodLines.forEach(l => { if (!cats.includes(l.category)) cats.push(l.category); });
  view.innerHTML = `
    <h2 class="juice-page-title">🏭 تسجيل الإنتاج</h2>
    <div class="item-card">
      <div class="inputs-row">
        <div class="field"><label>طلبية يوم</label><input type="date" id="prodDateInput" value="${prodDate}"></div>
        <div class="field"><label>الملخص</label><div class="readonly-field" id="prodSummary">${done}/${prodLines.length} صنف</div></div>
      </div>
      ${prodAwaitingCount ? '<div class="att-now">بانتظار اعتماد جرد الروضة. المطلوب المعروض قبل خصم المتبقي.</div>' : prodDate>="2027-01-02"?'<div class="att-now">للروضة، احفظ استلام المتبقي أولًا. يُخصم من الطلب الموزون ما خصصته للتشغيل لنفس الصنف فقط. سجّل الإنتاج الجديد وحده.</div>':""}
      ${prodSaved && prodSaved.printed_at ? `<div class="att-now">🖨 انطبعت الطلبية ${new Date(prodSaved.printed_at).toLocaleTimeString(phLocale(), { hour: "2-digit", minute: "2-digit" })}</div>` : ""}
      ${tabAllowed("report") ? `<button type="button" class="btn btn-ghost att-small" id="prodPrintBtn">🖨 اطبع طلبية الفروع</button>` : ""}
    </div>
    ${!prodLines.length ? `<div class="empty-state">ما في طلبية فروع لهاليوم</div>` : cats.map(cat => {
      const lines = prodLines.filter(l => l.category === cat);
      return `<details class="prod-cat" open><summary class="prod-cat-head"><span>${escHtml(cat || "أصناف")}</span>
        <span class="prod-cat-count" data-prod-cat="${escHtml(cat)}">${lines.filter(l => prodLineDone(items, l)).length}/${lines.length}</span></summary>
        ${lines.map(l => `<div class="item-card prod-item" data-prod-line="${escHtml(l.key)}">
          <div class="prod-item-head"><b>${escHtml(l.name)}</b>${l.size ? ` <small class="prod-size">(${escHtml(l.size)})</small>` : ""}
            <span class="prod-totals" data-prod-totals="${escHtml(l.key)}">${prodItemTotalsHtml(l, b => prodVal(items, l.key, b))}</span></div>
          <div class="prod-branch-grid">${Object.entries(l.perBranch).map(([b, o]) => {
            const v = prodVal(items, l.key, b);
            return `<div class="prod-branch">
              <div class="prod-branch-name">${escHtml(b)}</div>
              <div class="prod-branch-need">طلب: ${escHtml(o.text)}${prodNeed(l, b).left ? `<br><span class="prod-left">♻️ ${b==="الروضة" && prodDate>="2027-01-02"?"للتشغيل":"متبقي"} ${prodFmt(prodNeed(l, b).left)} جم · أنتج <b>${prodFmt(prodNeed(l, b).need)} جم</b></span>` : ""}</div>
              <div class="prod-cell"><input type="${o.num ? "number" : "text"}" inputmode="decimal" min="0" step="any" class="prod-input" data-prod-key="${escHtml(l.key)}" data-prod-branch="${escHtml(b)}" value="${escHtml(v ?? "")}" placeholder="المنتج" ${ro ? "disabled" : ""}>
                ${ro ? "" : `<button type="button" class="prod-full" title="انعمل كامل">✓</button>`}</div>
              <div class="prod-diff-slot">${prodDiffHtml(prodNeed(l, b).need, v)}</div>
            </div>`;
          }).join("")}</div>
        </div>`).join("")}
      </details>`;
    }).join("")}
    ${prodLines.length && !ro ? `<div class="att-actions prod-save-bar"><button class="btn" id="prodSaveBtn">💾 حفظ الإنتاج</button></div>` : ""}
    ${prodSaved && prodSaved.saved_at && prodSaved.chef_name ? `<div class="att-now">آخر حفظ: ${escHtml(prodSaved.chef_name)} · ${new Date(prodSaved.saved_at).toLocaleTimeString(phLocale(), { hour: "2-digit", minute: "2-digit" })}</div>` : ""}`;
  const d = document.getElementById("prodDateInput");
  if (d) d.addEventListener("change", () => { prodDate = d.value || todayStr(); prodDatePicked = true; loadProductionView(); });
  const refresh = (inp) => {
    const l = prodLines.find(x => x.key === inp.dataset.prodKey);
    const o = l && l.perBranch[inp.dataset.prodBranch];
    const slot = inp.closest(".prod-branch").querySelector(".prod-diff-slot");
    if (o && slot) slot.innerHTML = prodDiffHtml(prodNeed(l, inp.dataset.prodBranch).need, inp.value);
    const card = inp.closest(".prod-item"), tot = card && card.querySelector(".prod-totals");
    if (l && tot) tot.innerHTML = prodItemTotalsHtml(l, b => { const x = card.querySelector(`.prod-input[data-prod-branch="${CSS.escape(b)}"]`); return x ? x.value : undefined; });
  };
  view.querySelectorAll(".prod-input").forEach(inp => inp.addEventListener("input", () => refresh(inp)));
  view.querySelectorAll(".prod-full").forEach(btn => btn.addEventListener("click", () => {
    const inp = btn.parentElement.querySelector(".prod-input");
    const l = prodLines.find(x => x.key === inp.dataset.prodKey);
    const o = l && l.perBranch[inp.dataset.prodBranch];
    if (!o) return;
    inp.value = o.num ? prodNeed(l, inp.dataset.prodBranch).need : o.text;
    refresh(inp);
  }));
  const pb = document.getElementById("prodPrintBtn");
  if (pb) pb.addEventListener("click", () => { if (typeof openChefReportFor === "function") openChefReportFor(prodDate, ""); });
  const sb = document.getElementById("prodSaveBtn");
  if (sb) sb.addEventListener("click", saveProductionView);
}

async function saveProductionView() {
  const btn = document.getElementById("prodSaveBtn");
  btn.disabled = true; btn.textContent = "جاري الحفظ…";
  try {
    // أكتر من موظف ممكن يسجّل بنفس الوقت: منبلّش من آخر نسخة بالسيرفر ومنغيّر بس الخانات اللي انتعدّلت هون
    const before = (prodSaved && prodSaved.items) || {};
    const latest = await SupaEngine.getProduction(prodDate);
    const items = JSON.parse(JSON.stringify((latest && latest.items) || {}));
    document.querySelectorAll("#productionView .prod-input").forEach(inp => {
      const k = inp.dataset.prodKey, b = inp.dataset.prodBranch;
      const raw = inp.value.trim();
      const val = raw === "" ? undefined : inp.type === "number" ? Math.max(0, Number(raw)) : raw;
      if (String(val ?? "") === String(prodVal(before, k, b) ?? "")) return; // ما انلمست
      if (!items[k] || typeof items[k] !== "object") items[k] = {};
      if (val === undefined) delete items[k][b]; else items[k][b] = val;
    });
    const emp = Auth.getEmployee() || {};
    const row = { date: prodDate, items, chef_name: emp.name || "", saved_at: new Date().toISOString() };
    await SupaEngine.saveProduction(row);
    prodSaved = { ...(prodSaved || {}), ...row };
    showToast("✅ انحفظ الإنتاج");
    renderProductionView();
  } catch (e) {
    showToast("⚠ ما انحفظ: " + (e.message || e));
    btn.disabled = false; btn.textContent = "💾 حفظ الإنتاج";
  }
}
