// ==================== المستلم المتبقي (فريق الشيف) ====================
// تأكيد الراجع من الشاطئ وعبداللطيف يدخل في وارد الروضة لليوم نفسه.
// الشاشة بتعرض المتبقي اللي سجّله كل فرع بآخر اليوم، وفريق الشيف بيكبس ✓ أو بيكتب الكمية اللي وصلته فعلاً.
// من يناير 2027 للروضة يُخصم فقط ما خُصص للتشغيل في اليوم التالي، ولا يُخصم الصوص.
// صف لكل يوم بجدول leftover_checks: items = { "فرع|item_id": { ok: true } | { qty: رقم } }

const RETURN_HUB = "الروضة"; // الفرع اللي بيرجعله المتبقي
const HUB_REUSE_FROM = "2027-01-01"; // تاريخ جرد الإغلاق، بتوقيت الفرع

// موظف الروضة (مو الشيف/المالك) بيشوف بس اللي راجع لفرعه
function leftHubStaffView() {
  return typeof LEFT_STAFF_ROLES !== "undefined" && LEFT_STAFF_ROLES.includes(Auth.role());
}

// المتبقي الراجع للروضة ليوم معيّن (بدون الصوص): لكل فرع وقسم — المسجَّل والمأكَّد من الروضة
// { byCat: { cat: كمية مأكدة }, byBranch: { فرع: { recorded, confirmed, pending } }, pending }
async function leftoverReturnsToHub(date) {
  const others = branchList().filter(b => b !== RETURN_HUB);
  const [days, saved] = await Promise.all([
    Promise.all(others.map(b => SupaEngine.getDay(date, b).catch(() => null))),
    SupaEngine.getLeftoverCheck(date).catch(() => null)
  ]);
  const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));
  const out = { byCat: {}, byBranch: {}, pending: 0 };
  days.forEach((day, i) => ((day && day.items) || []).forEach(d => {
    const w = num(d.remainingWeight), plain = num(d.remaining);
    if (date >= HUB_REUSE_FROM && w === null && num(d.remainingSauce) > 0) return;
    const qty = w !== null ? w : plain;
    if (!(qty > 0)) return; // الصوص لحاله ما بيرجع
    const it = Items.byId(d.itemId) || { category: "" };
    const b = others[i];
    const v = saved && saved.items && saved.items[`${b}|${d.itemId}`];
    const conf = v ? (v.ok ? qty : Number(v.qty) || 0) : null;
    const r = out.byBranch[b] || (out.byBranch[b] = { recorded: 0, confirmed: 0, pending: 0, byCat: {} });
    r.recorded += qty;
    if (conf === null) { r.pending++; out.pending++; return; }
    r.confirmed += conf;
    r.byCat[it.category] = (r.byCat[it.category] || 0) + conf;
    out.byCat[it.category] = (out.byCat[it.category] || 0) + conf;
  }));
  return out;
}

let leftDate = Handover.closeDay();
let leftPending=false, leftRevision=0;
let leftLoadSeq = 0;
let leftLines = [];  // [{ key, branch, itemId, name, category, unit, qty, sauce }]
let leftSaved = null;
let leftSaving = false;
const leftNewHub = (l,date) => date >= HUB_REUSE_FROM && l.branch === RETURN_HUB;
const leftReuseLine = (l,date) => leftNewHub(l,date) && !l.sauce && !l.sauceOnly;
const leftCanChoose = () => ["owner","chef"].includes(Auth.role());
const leftStale = (l,v) => v && ((v.reportedQty != null && v.reportedQty !== l.qty) ||
  (l.revision && v.releaseRevision !== l.revision));
function leftPlanned(l, v, day) {
  if (l.pending || !v || leftStale(l,v) || v.reuseDate !== day || v.reportedQty !== l.qty ||
      v.receivedQty !== (v.ok ? l.qty : v.qty) || !Number.isFinite(v.receivedQty) ||
      !Number.isFinite(v.reuseQty) || v.reuseQty < 0 || v.reuseQty > v.receivedQty) return 0;
  return v.reuseQty;
}

// متبقي كل الفروع ليوم معيّن (من شاشة جرد المتبقي)
async function leftoverLines(date) {
  const release = (Handover.kitchen() || Auth.isOwner()) && Handover.applies(date)
    ? await Handover.status(date) : null;
  if (release && !release.approved && Handover.kitchen())
    return Object.assign([], {awaitingApproval:true});
  await Items.load();
  const branches = branchList();
  const days = await Promise.all(branches.map(b => SupaEngine.getDay(date, b).catch(e => { if(b===RETURN_HUB && date>=HUB_REUSE_FROM) throw e; return null; })));
  const order = new Map(Items.current.map((it, i) => [it.id, i]));
  const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));
  const lines = [];
  days.forEach((day, i) => ((day && day.items) || []).forEach(d => {
    const w = num(d.remainingWeight), sauce = num(d.remainingSauce), plain = num(d.remaining);
    const qty = w !== null ? w : sauce !== null ? sauce : plain;
    if (!(qty > 0)) return;
    const it = Items.byId(d.itemId) || { id: d.itemId, name: d.itemName, category: "-", unit: d.unit };
    lines.push({ key: `${branches[i]}|${d.itemId}`, branch: branches[i], itemId: d.itemId,
      name: typeof chefReportName === "function" ? chefReportName(it, d.cookName) : (d.itemName || it.name),
      rawName: it.name || d.itemName, cookName: d.cookName || "",
      category: it.category || "-", unit: d.unit || it.unit || "", qty, sauce: w === null && sauce !== null && sauce > 0,
      sauceOnly: !!d.isSauce || !!it.isSauce || /صوص/.test(it.category || ""),
      sort: order.has(d.itemId) ? order.get(d.itemId) : 9999 });
  }));
  if (release) {
    lines.revision=release.revision;
    for (const line of lines) if (line.branch===RETURN_HUB) {
      line.revision=release.revision;
      line.pending=!release.approved;
    }
  }
  return lines.sort((a, b) => branches.indexOf(a.branch) - branches.indexOf(b.branch) || a.sort - b.sort);
}

// الكمية المأكَّدة لسطر: ✓ = نفس المسجّل، أو الرقم اللي كتبه الشيف
function leftConfirmed(saved, l) {
  const v = saved && saved.items && saved.items[l.key];
  if (!v || leftStale(l,v)) return null;
  return v.ok ? l.qty : Number(v.qty);
}

// للرئيسية: كم سطر انأكّد من كم
async function leftoverStatus(date) {
  const [lines, saved] = await Promise.all([leftoverLines(date), SupaEngine.getLeftoverCheck(date)]);
  const rawdah = lines.filter(l=>leftReuseLine(l,date)).map(l=>({
    name:l.name,qty:l.qty,unit:isWeightUnit(l.unit)?"جم":l.unit,
    confirmed:leftConfirmed(saved,l),reuse:leftPlanned(l,saved?.items?.[l.key],addDaysStr(date,1))
  }));
  return { date, rawdah, pending: !!lines.awaitingApproval, total: lines.length, done: lines.filter(l => leftConfirmed(saved, l) !== null).length };
}

// يُخصم فقط ما اعتمده الشيف للتشغيل من جرد الروضة، مع إبقاء حساب الأيام السابقة كما كان.
async function leftoverForProduction(orderDate) {
  const date = addDaysStr(orderDate, -1);
  const [lines, saved] = await Promise.all([leftoverLines(date), SupaEngine.getLeftoverCheck(date)]);
  if (lines.awaitingApproval) return lines;
  const hubOnly = date >= HUB_REUSE_FROM;
  return lines.filter(l => hubOnly ? leftReuseLine(l,date) : !l.sauce).map(l => {
    const confirmed = hubOnly
      ? leftPlanned(l,saved?.items?.[l.key],orderDate)
      : leftConfirmed(saved,l);
    return { ...l, confirmed };
  }).filter(l => l.confirmed > 0);
}

let leftDatePicked = false;
async function loadLeftoversView() {
  const view = document.getElementById("leftoversView");
  if (!view) return;
  if (!leftDatePicked) leftDate = leftHubStaffView() ? todayStr() : Handover.closeDay();
  const seq = ++leftLoadSeq;
  view.innerHTML = '<div class="loader">جاري التحميل…</div>';
  try {
    const [lines, saved] = await Promise.all([leftoverLines(leftDate), SupaEngine.getLeftoverCheck(leftDate)]);
    if (seq !== leftLoadSeq) return;
    // موظف الروضة: بس المتبقي الراجع من الفروع (بدون متبقي الروضة نفسها)
    leftPending=!!lines.awaitingApproval;
    leftRevision=lines.revision || 0;
    leftLines = leftHubStaffView() ? lines.filter(l => l.branch !== RETURN_HUB && !l.sauce) : lines;
    leftSaved = leftPending ? null : saved;
  } catch (e) {
    if (seq !== leftLoadSeq) return;
    view.innerHTML = `<div class="empty-state">⚠ تعذّر التحميل — ${escHtml(e.message || String(e))}</div>`;
    return;
  }
  renderLeftoversView();
}

function leftStateHtml(l, v) {
  if (!v) return `<span class="prod-diff todo">—</span>`;
  if (v.ok) return `<span class="prod-diff ok">✓ مطابق</span>`;
  const d = Number(v.qty) - l.qty;
  if (Math.abs(d) < 0.01) return `<span class="prod-diff ok">✓ مطابق</span>`;
  return d < 0 ? `<span class="prod-diff short">ناقص ${prodFmt(-d)}</span>` : `<span class="prod-diff over">زيادة ${prodFmt(d)}</span>`;
}

function leftReuseHtml(l,v,unit,ro) {
  const stale = leftStale(l,v), day = addDaysStr(leftDate,1);
  const saved = stale ? null : v;
  const reuse = leftPlanned(l,saved,day);
  const mode = !saved ? "" : !reuse ? "none" : reuse === saved.receivedQty ? "all" : "part";
  const difference = saved && !saved.ok ? saved.qty : "";
  const disabled = ro || l.pending || !leftCanChoose() ? "disabled" : "";
  const option = (key,label) => `<button type="button" data-reuse="${key}" class="left-ok${key===mode?" on":""}" aria-pressed="${key===mode}" ${disabled}>${label}</button>`;
  return `<div class="left-row" style="margin-top:8px">
    ${option("all",difference!==""?"تشغيل كل المستلم":"✓ مطابق وتشغيل الكل")}
    ${option("none","استلام فقط")}${option("part","تشغيل جزء")}
    <label class="left-part-wrap" ${mode!=="part"?"hidden":""} style="width:100%">كمية التشغيل يوم <bdi>${day}</bdi> (${unit})
      <input class="left-part" inputmode="decimal" value="${mode==="part"?reuse:""}" ${disabled}></label>
    <label style="width:100%">المستلم الفعلي عند الاختلاف (${unit})
      <input class="left-qty" inputmode="decimal" placeholder="اتركه فارغًا إذا طابق" value="${escHtml(String(difference))}" ${disabled}></label>
    <span class="left-state">${stale ? "تغيّرت كمية الفرع، راجع الوزن واختر من جديد." : leftStateHtml(l,saved)}</span>
  </div>`;
}
function leftReadReuse(card,l,date) {
  const read = raw => {
    const n = raw.trim().replace(/[٠-٩]/g, c=>"٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/[٫,]/g,".");
    if (!/^(?:[0-9]+|[0-9]*[.][0-9]{1,3})$/.test(n) || Number(n)>1e9 ||
        (!isWeightUnit(l.unit) && !Number.isInteger(Number(n)))) throw Error("راجع الكمية ووحدة القياس");
    return Number(n);
  };
  const mode = card.querySelector("[data-reuse].on")?.dataset.reuse;
  if (!mode) throw Error("اختر كيفية الاستلام والتشغيل");
  const raw = card.querySelector(".left-qty").value.trim();
  const receivedQty = raw ? read(raw) : l.qty;
  const reuseQty = mode==="part" ? read(card.querySelector(".left-part").value) : mode==="all" ? receivedQty : 0;
  if (mode!=="none" && (reuseQty<=0 || reuseQty>receivedQty)) throw Error("كمية التشغيل يجب أن تكون موجبة ولا تتجاوز المستلم");
  return { ...(receivedQty===l.qty ? {ok:true} : {qty:receivedQty}), receivedQty, reportedQty:l.qty, reuseQty, reuseDate:addDaysStr(date,1) };
}
function leftWireReuse(card,l) {
  const inp = card.querySelector(".left-qty");
  const buttons = card.querySelectorAll("[data-reuse]");
  const update = () => {
    card.dataset.changed="1";
    card.querySelector("[data-reuse=all]").textContent=inp.value.trim()?"تشغيل كل المستلم":"✓ مطابق وتشغيل الكل";
    const st = card.querySelector(".left-state");
    try { st.innerHTML=leftStateHtml(l,leftReadReuse(card,l,leftDate)); }
    catch(e) { st.textContent=e.message; }
  };
  buttons.forEach(btn=>btn.onclick=()=>{
    buttons.forEach(b=>{ b.classList.toggle("on",btn===b); b.setAttribute("aria-pressed",String(btn===b)); });
    const part=btn.dataset.reuse==="part";
    card.querySelector(".left-part-wrap").hidden=!part;
    if(part)card.querySelector(".left-part").focus();
    update();
  });
  inp.oninput=update;
  card.querySelector(".left-part").oninput=update;
}

function renderLeftoversView() {
  const view = document.getElementById("leftoversView");
  if (leftPending) {
    view.innerHTML = '<label>متبقي يوم<input type="date" id="leftDateInput"></label>'+Handover.pendingHTML(leftDate);
    const picker=document.getElementById("leftDateInput");
    picker.value=leftDate;
    picker.onchange=()=>Handover.open(picker.value);
    return;
  }
  const items = (leftSaved && leftSaved.items) || {};
  const ro = Auth.isReadOnly();
  const done = leftLines.filter(l => leftConfirmed(leftSaved,l)!==null).length;
  const branches = [...new Set(leftLines.map(l => l.branch))];
  const unitTxt = (l) => (isWeightUnit(l.unit) ? "جم" : l.unit);
  view.innerHTML = `
    <h2 class="juice-page-title">♻️ المستلم المتبقي</h2>
    <div class="item-card">
      <div class="inputs-row">
        <div class="field"><label>متبقي يوم</label><input type="date" id="leftDateInput" value="${leftDate}"></div>
        <div class="field"><label>الملخص</label><div class="readonly-field">${done}/${leftLines.length} صنف</div></div>
      </div>
      <div class="att-now">${leftHubStaffView()
        ? "هاد المتبقي اللي سجّله الشاطئ وعبداللطيف وراجع لعندك. وزن اللي وصلك: كبّس ✓ إذا مطابق، أو اكتب اللي وصل فعلاً. اللي بتأكده بينحسب على الروضة بالتقرير."
        : leftDate >= "2027-01-01" ? "للروضة، اختر ما قرّرت تشغيله يوم "+addDaysStr(leftDate,1)+" بعد التحقق من الصلاحية. استلام فقط لا يخصم من الطلبية ولا يسجّل هدرًا. اضغط حفظ الاستلام بعد مراجعة الأصناف."
        : "الشاطئ وعبداللطيف بيرجّعوا للروضة، والروضة بترجّع للمطبخ. كبّس ✓ إذا الكمية مطابقة، أو اكتب اللي وصلك. المتبقي المأكَّد بينقص من إنتاج بكرا وبينحسب على الروضة بالتقرير."}</div>
    </div>
    ${!leftLines.length ? `<div class="empty-state">${leftRevision ? "تم اعتماد الجرد ولا توجد كميات متبقية" : "ما في متبقي مسجّل لهاليوم"}</div>` : branches.map(b => {
      const lines = leftLines.filter(l => l.branch === b);
      return `<details class="prod-cat" open><summary class="prod-cat-head"><span>🏪 ${escHtml(b)}</span>
        <span class="prod-cat-count">${lines.filter(l => leftConfirmed(leftSaved,l)!==null).length}/${lines.length}</span></summary>
        ${lines.map(l => {
          const v = items[l.key];
          return `<div class="item-card left-item" data-left-key="${escHtml(l.key)}">
            <div class="prod-item-head"><b>${escHtml(l.name)}</b>${l.sauce ? ` <small class="prod-size">(صوص بس)</small>` : ""}
              <span class="prod-total">سجّل الفرع: <b>${prodFmt(l.qty)} ${escHtml(unitTxt(l))}</b></span></div>
            ${leftReuseLine(l,leftDate) ? leftReuseHtml(l,v,escHtml(unitTxt(l)),ro) : `<div class="left-row">
              <button type="button" class="left-ok${v && v.ok ? " on" : ""}" ${ro ? "disabled" : ""}>✓ مطابق</button>
              <input type="number" inputmode="decimal" min="0" step="any" class="left-qty" placeholder="أو اكتب اللي وصل" value="${v && !v.ok ? escHtml(v.qty) : ""}" ${ro ? "disabled" : ""}>
              <span class="left-state">${leftStateHtml(l, v)}</span>
            </div>`}
          </div>`;
        }).join("")}
      </details>`;
    }).join("")}
    ${leftLines.length && !ro ? `<div class="att-actions prod-save-bar"><button class="btn" id="leftSaveBtn">💾 حفظ الاستلام</button></div>` : ""}
    ${leftSaved && leftSaved.checked_by ? `<div class="att-now">آخر حفظ: ${escHtml(leftSaved.checked_by)} · ${new Date(leftSaved.checked_at).toLocaleTimeString(phLocale(), { hour: "2-digit", minute: "2-digit" })}</div>` : ""}`;
  const d = document.getElementById("leftDateInput");
  if (d) d.addEventListener("change", () => { leftDate = d.value || todayStr(); leftDatePicked = true; loadLeftoversView(); });
  view.querySelectorAll(".left-item").forEach(card => {
    const l = leftLines.find(x => x.key === card.dataset.leftKey);
    if (leftReuseLine(l,leftDate)) { leftWireReuse(card,l); return; }
    const ok = card.querySelector(".left-ok"), inp = card.querySelector(".left-qty"), st = card.querySelector(".left-state");
    const cur = () => (ok.classList.contains("on") ? { ok: true } : inp.value !== "" ? { qty: Number(inp.value) } : null);
    ok.addEventListener("click", () => { card.dataset.changed="1"; ok.classList.toggle("on"); if (ok.classList.contains("on")) inp.value = ""; st.innerHTML = leftStateHtml(l, cur()); });
    inp.addEventListener("input", () => { card.dataset.changed="1"; if (inp.value !== "") ok.classList.remove("on"); st.innerHTML = leftStateHtml(l, cur()); });
  });
  const sb = document.getElementById("leftSaveBtn");
  if (sb) sb.addEventListener("click", saveLeftovers);
}

async function saveLeftovers() {
  const btn = document.getElementById("leftSaveBtn");
  if (!btn || leftSaving || Auth.isReadOnly()) return;
  const date=leftDate, seq=leftLoadSeq, before=leftSaved?.items || {};
  const controls=document.querySelectorAll("#leftoversView input:not(:disabled),#leftoversView button:not(:disabled)");
  const patches=[];
  leftSaving=true;
  controls.forEach(e=>e.disabled=true);
  btn.textContent="جاري الحفظ…";
  try {
    for(const card of document.querySelectorAll("#leftoversView .left-item[data-changed]")) {
      const k=card.dataset.leftKey, l=leftLines.find(x=>x.key===k);
      if(!l) throw Error("حدّث الصفحة");
      let v=null;
      if (leftReuseLine(l,date)) {
        if(!leftCanChoose()) throw Error("تخصيص التشغيل للشيف أو المالك فقط");
        try { v=leftReadReuse(card,l,date); }
        catch(e) { throw Error(l.name+" — "+e.message); }
      } else {
        const inp=card.querySelector(".left-qty");
        if(!inp.validity.valid || Number(inp.value)<0 || !Number.isFinite(Number(inp.value))) throw Error("راجع كمية "+l.name);
        v=card.querySelector(".left-ok").classList.contains("on") ? {ok:true} : inp.value!=="" ? {qty:Number(inp.value)} : null;
      }
      if (v && l.revision) v.releaseRevision=l.revision;
      const prior=before[k] || null;
      if(v===null ? !prior : prior && Object.keys(v).every(key=>prior[key]===v[key]) && !!prior.ok===!!v.ok) continue;
      patches.push({k,l,v});
    }
    if(!patches.length) { showToast("لا توجد تغييرات جديدة"); return; }
    if(patches.some(p=>leftReuseLine(p.l,date))) {
      const fresh=await leftoverLines(date);
      for(const {k,l} of patches) if(leftReuseLine(l,date) && !fresh.some(x=>x.key===k && leftReuseLine(x,date) && x.qty===l.qty && x.unit===l.unit && !x.pending && x.revision===l.revision))
        throw Error("تغيّر جرد الفرع، حدّث الصفحة وراجع الوزن");
    }
    const latest=await SupaEngine.getLeftoverCheck(date);
    const items={...(latest?.items || {})};
    if(seq!==leftLoadSeq || date!==leftDate) throw Error("تغيّر يوم الاستلام، أعد المحاولة");
    for(const {k,v} of patches) {
      if(JSON.stringify(items[k]||null)!==JSON.stringify(before[k]||null)) throw Error("تغيّر الاستلام، حدّث الصفحة قبل الحفظ");
      if(v) items[k]=v; else delete items[k];
    }
    const emp=Auth.getEmployee() || {};
    const row={date,items,checked_by:emp.name||"",checked_at:new Date().toISOString()};
    await SupaEngine.saveLeftoverCheck(row);
    if(seq===leftLoadSeq && date===leftDate){leftSaved=row;renderLeftoversView();}
    showToast("✅ انحفظ استلام المتبقي");
  } catch (e) {
    showToast("⚠ ما انحفظ: " + (e.message || e));
  } finally {
    controls.forEach(e=>e.disabled=false);
    btn.textContent="💾 حفظ الاستلام";
    leftSaving=false;
  }
}
