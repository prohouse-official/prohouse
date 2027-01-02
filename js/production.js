// ==================== تسجيل الإنتاج (المطبخ المركزي) ====================
// فريق الشيف بيكتب الكمية اللي انتجها من كل صنف، والشاشة بتطابقها مع مجموع طلبية الفروع لنفس اليوم.
// Keep each branch quantity in place. __cooked records independent daily totals by unit.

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
  const perBranch = await Promise.all(branches.map(b => SupaEngine.getTomorrowOrder(date, b)));
  const order = new Map(Items.current.map((it, i) => [it.id, i]));
  const sheet = chefCombinedSheet(branches, perBranch, order, []);
  return sheet.rows.map(r => {
    const parts = {};
    sheet.branches.forEach((b, i) => {
      if (!r.byBranch[i]) return;
      const num = prodNum(r.byBranch[i]);
      // The printed sheet omits labels for counts. Recover them without turning pans into grams.
      if (num && !num.unit) num.unit = r.parts[b][0].key.slice(2) || "عدد";
      parts[b] = { text: r.byBranch[i], num };
    });
    return { key: `${r.category}|${r.name}`, name: r.name, category: r.category, size: r.size || "", totalText: r.total, perBranch: parts };
  });
}

const prodVal = (items, key, b) => items?.[key]?.[b];
const prodHas = v => v != null && v !== "";
const prodParse = value => {
  const raw = String(value ?? "").trim().replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/٬/g, "").replace(/^(\d{1,3}(?:,\d{3})+)$/, s=>s.replace(/,/g,"")).replace(/[٫,،]/g, ".");
  if (!raw) return undefined;
  if (!/^(?:[0-9]+(?:\.[0-9]{0,3})?|\.[0-9]{1,3})$/.test(raw) || Number(raw)>1e9) return NaN;
  return Number(raw);
};
const prodRound = v => Math.round(v*1000)/1000;
const prodGroups = l => {
  const groups = new Map();
  if(l.extra) groups.set("جم",[]);
  for(const [branch,o] of Object.entries(l.perBranch)) {
    const unit=o.num?.unit || "";
    if(!groups.has(unit)) groups.set(unit,[]);
    groups.get(unit).push(branch);
  }
  return [...groups].map(([unit,branches])=>({unit,branches}));
};
function prodStats(line, item, group) {
  const {unit,branches}=group, raw=item?.__cooked?.[unit];
  const qty=prodParse(raw), parts=branches.map(b=>item?.[b]).filter(prodHas);
  const allocated=prodRound(parts.reduce((t,v)=>t+prodParse(v),0));
  const bad=Number.isNaN(qty)||!Number.isFinite(allocated);
  const left=prodHas(qty) && !bad ? prodRound(qty-allocated) : null;
  const done=!bad && left!==null && left>=0 && parts.length===branches.length;
  return {qty,allocated,left,bad,done,partial:parts.length!==branches.length};
}
function prodLineDone(items,l) {
  return prodGroups(l).every(g=>g.unit ? prodStats(l,items[l.key],g).done :
    g.branches.every(b=>prodHas(prodVal(items,l.key,b))));
}
// Extra weighed dishes have no branch order. Keep them until the same dish is ordered.
function prodWithExtras(lines,items) {
  const out=lines.slice();
  for(const [key,v] of Object.entries(items||{})) {
    const pos=key.indexOf("|");
    if(pos<1 || !prodHas(v?.__cooked?.["جم"]) || lines.some(l=>l.key===key)) continue;
    const perBranch={};
    for(const b of branchList()) if(prodHas(v[b])) perBranch[b]={text:"طلب سابق",num:{unit:"جم",qty:0}};
    out.push({key,category:key.slice(0,pos),name:key.slice(pos+1),perBranch,extra:true});
  }
  return out;
}
function prodCategory(lines,items,unit) {
  const rows=lines.flatMap(l=>prodGroups(l).filter(g=>g.unit===unit).map(g=>prodStats(l,items[l.key],g)));
  const measured=rows.filter(r=>Number.isFinite(r.qty));
  const total=prodRound(measured.reduce((sum,v)=>sum+v.qty,0));
  const full=rows.length>0 && rows.every(r=>r.done);
  return {count:rows.length, measured:measured.length, total, full,
    left:full?prodRound(rows.reduce((sum,v)=>sum+v.left,0)):null};
}
// يوم الطلبية الافتراضي: الشيف بيشتغل على طلبية بكرا (بعد نص الليل صارت طلبية اليوم)
const prodDefaultDate = Handover.orderDay;

// ملخص اليوم للرئيسية: كم صنف انسجّل إنتاجه من كم، والطباعة
async function productionStatus(date) {
  const [lines, saved] = await Promise.all([prodOrderLines(date), SupaEngine.getProduction(date)]);
  const items = (saved && saved.items) || {};
  const all = prodWithExtras(lines,items);
  const done = all.filter(l => prodLineDone(items, l)).length;
  return { total: all.length, done, printedAt: saved && saved.printed_at };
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
  prodSaved = null; prodLines = [];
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
    prodLines = prodWithExtras(lines,saved?.items); prodSaved = saved;
  } catch (e) {
    if (seq !== prodLoadSeq) return;
    view.innerHTML = `<div class="empty-state">⚠ تعذّر التحميل — ${escHtml(e.message || String(e))}</div>`;
    return;
  }
  renderProductionView();
}

const prodFmt = (n) => (prodRound(n)).toLocaleString("en-US");
function prodDiffHtml(ordered, produced) {
  if (produced === undefined || produced === null || produced === "") return `<span class="prod-diff todo">—</span>`;
  if (ordered === null || isNaN(Number(produced))) return `<span class="prod-diff ok">✓ مسجّل</span>`;
  const d = Number(produced) - ordered;
  const tol = 0.00001;
  if (Math.abs(d) <= tol) return `<span class="prod-diff ok">✓ مطابق</span>`;
  return d < 0 ? `<span class="prod-diff short">ناقص ${prodFmt(-d)}</span>` : `<span class="prod-diff over">زيادة ${prodFmt(d)}</span>`;
}

// Only add quantities with a common unit. Weight is always stored in grams.
function prodGroupHtml(l,g,item,ro) {
  const u=escHtml(g.unit), weighted=g.unit==="جم", name=escHtml(l.name);
  const need=g.branches.reduce((sum,b)=>sum+(prodNeed(l,b).need||0),0);
  const field=ro?"disabled":"";
  const value=escHtml(item?.__cooked?.[g.unit]??"");
  return `<div class="prod-group" data-unit="${u}">
    ${g.unit?`<div class="prod-target">${l.extra?"خارج الطلبية":"المطلوب "+prodFmt(need)+" "+u}</div>
    <label class="prod-measure"><span>${weighted?"وزن الطبخة":"إنتاج الصنف"} <b>(${u})</b></span>
      <input class="prod-cooked" type="text" inputmode="decimal" dir="ltr" autocomplete="off" aria-label="${name} · الإنتاج الجديد ${u}" placeholder="—" value="${value}" ${field}></label>`
      :'<div class="prod-note">وحدات مختلفة في الطلب. سجّل التوزيع بوحداته دون جمعها.</div>'}
    <div class="prod-branch-grid">${g.branches.map(b=>{
      const o=l.perBranch[b], plan=prodNeed(l,b), v=item?.[b], label=escHtml(b);
      return `<div class="prod-branch">
        <div><div class="prod-branch-name">${label}</div>
          <div class="prod-branch-need">${l.extra?"طلب سابق":plan.left?`<span class="prod-left">طلب ${prodFmt(o.num.qty)} − متبقي ${prodFmt(plan.left)}<br>المطلوب ${prodFmt(plan.need)} ${u}</span>`:o.num?`مطلوب ${prodFmt(plan.need)} ${u}`:escHtml(o.text)}</div>
        </div>
        <div class="prod-cell"><input type="text" inputmode="${o.num?"decimal":"text"}" dir="ltr" autocomplete="off" class="prod-input" data-prod-key="${escHtml(l.key)}" data-prod-branch="${label}" aria-label="${name} · حصة ${label} ${u}" placeholder="${u||"الحصة"}" value="${escHtml(v??"")}" ${field}>
        ${ro||l.extra?"":`<button type="button" class="prod-full" aria-label="كامل المطلوب لفرع ${label}" title="كامل المطلوب">✓</button>`}</div>
        <div class="prod-diff-slot"></div></div>`;
    }).join("")}</div>
    <div class="prod-totals" aria-live="polite"></div></div>`;
}
const prodChanged=()=>Array.from(document.querySelectorAll("#kd-orders .prod-cooked,#kd-orders .prod-input")).some(i=>i.value!==i.defaultValue);
function prodFields(card,line) {
  return Array.from(card.querySelectorAll("input")).map(input=>{
    const unit=input.closest(".prod-group").dataset.unit;
    const b=input.dataset.prodBranch;
    const v=unit?prodParse(input.value):input.value.trim()||undefined;
    return {input,unit,b,v,key:line.key,line};
  });
}
function prodSet(item,f) {
  const target=f.b ? item : (item.__cooked ||= {});
  const key=f.b||f.unit;
  if(f.v===undefined)delete target[key]; else target[key]=f.v;
}
function prodDraft(view) {
  const out={};
  view.querySelectorAll(".prod-item").forEach(card=>{
    const l=prodLines[Number(card.dataset.idx)];
    const row=out[l.key]={};
    for(const f of prodFields(card,l))prodSet(row,f);
  });
  return out;
}
function prodDisplay(q,unit) {
  return unit==="جم"?(q/1000).toLocaleString("en-US",{maximumFractionDigits:6})+" كجم":prodFmt(q)+" "+escHtml(unit);
}
function prodRefresh(view) {
  const draft=prodDraft(view);
  view.querySelectorAll(".prod-item").forEach(card=>{
    const l=prodLines[Number(card.dataset.idx)], item=draft[l.key];
    const groups=prodGroups(l);
    card.querySelectorAll(".prod-group").forEach((box,i)=>{
      const g=groups[i], u=escHtml(g.unit);
      box.querySelectorAll(".prod-input").forEach(inp=>{
        const b=inp.dataset.prodBranch, v=item[b], slot=inp.closest(".prod-branch").querySelector(".prod-diff-slot");
        slot.innerHTML=Number.isNaN(v)?'<span class="prod-diff short">راجع الرقم</span>':prodDiffHtml(l.extra?null:prodNeed(l,b).need,v);
      });
      if(!u)return;
      const s=prodStats(l,item,g), total=box.querySelector(".prod-totals");
      const warning=s.bad || s.left<0;
      total.classList.toggle("prod-warn",warning);
      total.innerHTML=s.bad?"راجع الأرقام والوحدة":s.left<0?`التوزيع يزيد عن الإنتاج بـ ${prodFmt(-s.left)} ${u}`:
        `<span>الموزّع <b>${prodFmt(s.allocated)} ${u}</b></span><span>${s.partial?"باقي للتوزيع":"المتبقي بالمطبخ"} <b>${s.left==null?"—":prodFmt(s.left)+" "+u}</b></span>`;
    });
  });
  view.querySelectorAll(".prod-cat").forEach(cat=>{
    const list=prodLines.filter(l=>l.category===cat.dataset.cat);
    const units=new Set(list.flatMap(l=>prodGroups(l).map(g=>g.unit)).filter(Boolean));
    cat.querySelector(".prod-cat-count").textContent=list.filter(l=>prodLineDone(draft,l)).length+"/"+list.length;
    const totals=[...units].map(u=>{
      const v=prodCategory(list,draft,u);
      if(!v.measured)return "";
      return `<span>إجمالي ${cat.dataset.cat==="دجاج"?"الدجاج":escHtml(cat.dataset.cat)} <strong>${prodDisplay(v.total,u)}</strong>${v.measured<v.count?" · جزئي":""}${v.full?" · المتبقي "+prodDisplay(v.left,u):""}</span>`;
    }).join("");
    cat.querySelector(".prod-sum").innerHTML=totals;
  });
  view.querySelector("#prodSummary").textContent=prodLines.filter(l=>prodLineDone(draft,l)).length+"/"+prodLines.length+" صنف";
}
function prodOptions() {
  const options=new Map();
  for (const it of Items.current) {
    if(!isWeightUnit(it.unit)||!it.category||/الشيف/.test(it.name)||!it.name)continue;
    const key=it.category+"|"+it.name;
    if(!prodLines.some(l=>l.category===it.category&&chefKeyName(l.name)===chefKeyName(it.name)))options.set(key,it);
  }
  return [...options].map(([k,m])=>`<option value="${escHtml(k)}">${escHtml(m.category+" · "+m.name)}</option>`).join("");
}
function renderProductionView(items=prodSaved?.items||{}) {
  const view=document.getElementById("kd-orders"),ro=Auth.isReadOnly();
  const cats=[...new Set(prodLines.map(l=>l.category))];
  view.innerHTML=`
    <h2 class="juice-page-title">تسجيل الإنتاج</h2>
    <div class="item-card">
      <div class="inputs-row">
        <div class="field"><label>طلبية يوم</label><input type="date" id="prodDateInput" value="${prodDate}"></div>
        <div class="field"><label>مكتمل</label><div class="readonly-field" id="prodSummary"></div></div>
      </div>
      ${prodAwaitingCount?'<div class="att-now">بانتظار اعتماد جرد الروضة. المطلوب المعروض قبل خصم المتبقي.</div>':'<div class="att-now">سجّل إنتاج اليوم فقط. المتبقي المخصص للتشغيل مخصوم من المطلوب.</div>'}
      ${prodSaved?.printed_at?`<div class="att-now">انطبعت الطلبية ${new Date(prodSaved.printed_at).toLocaleTimeString(phLocale(),{hour:"2-digit",minute:"2-digit"})}</div>`:""}
      ${tabAllowed("report")?'<button type="button" class="btn btn-ghost att-small" id="prodPrintBtn">🖨 اطبع طلبية الفروع</button>':""}
    </div>
    ${!prodLines.length?'<div class="empty-state">ما في طلبية فروع لهذا اليوم. تأكد من التاريخ.</div>':""}
    ${cats.map(cat=>`<details class="prod-cat" data-cat="${escHtml(cat)}" open>
      <summary class="prod-cat-head"><span>${escHtml(cat)}</span><span class="prod-sum"></span><span class="prod-cat-count"></span></summary>
      ${prodLines.map((l,i)=>l.category!==cat?"":`<div class="item-card prod-item" data-idx="${i}" data-prod-line="${escHtml(l.key)}">
        <div class="prod-item-head"><b>${escHtml(l.name)}</b></div>
        ${prodGroups(l).map(g=>prodGroupHtml(l,g,items[l.key],ro)).join("")}</div>`).join("")}
    </details>`).join("")}
    ${ro?"":`<details class="prod-more"><summary>إضافة طبخة خارج الطلبية</summary>
      <label>اختر الصنف الموزون<select id="prodMore"><option value="">اختر طبخة</option>${prodOptions()}</select></label>
      <small>يُحسب وزنها ضمن المتبقي بالمطبخ حتى تظهر لها طلبية.</small></details>`}
    ${prodLines.length&&!ro?'<div class="att-actions prod-save-bar"><button class="btn gold" id="prodSaveBtn">حفظ الإنتاج</button></div>':""}
    ${prodSaved?.saved_at?`<div class="att-now">آخر حفظ ${escHtml(prodSaved.chef_name||"")} · ${new Date(prodSaved.saved_at).toLocaleTimeString(phLocale(),{hour:"2-digit",minute:"2-digit"})}</div>`:""}`;
  const d=view.querySelector("#prodDateInput");
  d.onchange=()=>{
    if(prodChanged()&&!confirm("تغيير التاريخ يترك التعديلات غير المحفوظة. متابعة؟")){d.value=prodDate;return;}
    prodDate=d.value||prodDefaultDate(); prodDatePicked=true; loadProductionView();
  };
  const more=view.querySelector("#prodMore");
  if(more)more.onchange=()=>{
    const key=more.value;
    if(!key||prodLines.some(l=>l.key===key))return;
    const draft=prodDraft(view),pos=key.indexOf("|");
    if(view.querySelector(".prod-warn")){more.value="";showToast("راجع الكميات قبل إضافة طبخة");return;}
    prodLines.push({key,category:key.slice(0,pos),name:key.slice(pos+1),extra:true,perBranch:{}});
    renderProductionView(draft);
    view.querySelector(`[data-idx="${prodLines.length-1}"] .prod-cooked`).focus();
  };
  view.querySelectorAll(".prod-item").forEach(card=>{
    const l=prodLines[Number(card.dataset.idx)];
    prodFields(card,l).forEach(f=>{
      const v=prodSaved?.items?.[l.key];
      const original=f.b?v?.[f.b]:v?.__cooked?.[f.unit];
      if(f.input.defaultValue!==String(original??"")){
        const cur=f.input.value; f.input.defaultValue=original??"";f.input.value=cur;
      }
      f.input.oninput=()=>prodRefresh(view);
    });
    card.querySelectorAll(".prod-full").forEach(btn=>btn.onclick=()=>{
      const inp=btn.parentElement.querySelector("input"),b=inp.dataset.prodBranch;
      inp.value=prodNeed(l,b).need??l.perBranch[b].text;
      prodRefresh(view);
    });
  });
  const pb=view.querySelector("#prodPrintBtn");
  if(pb)pb.onclick=()=>openChefReportFor(prodDate);
  const sb=view.querySelector("#prodSaveBtn");
  if(sb)sb.onclick=saveProductionView;
  prodRefresh(view);
  if(typeof KitchenDay!=="undefined")KitchenDay.refreshOutput?.();
}

// A dish can be weighed before any branch is packed. An empty field is not zero.
function prodMerge(before, latest, changed) {
  const items=JSON.parse(JSON.stringify(latest||{})), touched=new Set();
  const same=(a,b)=>String(a??"")===String(b??"");
  for(const f of changed) {
    const get=data=>f.b?data?.[f.key]?.[f.b]:data?.[f.key]?.__cooked?.[f.unit];
    if(Number.isNaN(f.v))throw Error(f.line.name+" · أدخل كمية صحيحة بلا إشارة سالبة.");
    if(!same(get(before),get(latest))&&!same(get(latest),f.v))
      throw Error("تعدّل "+f.line.name+" على جهاز آخر. افتح الطلبية من جديد.");
    if(items[f.key]!=null && (typeof items[f.key]!=="object"||Array.isArray(items[f.key])))
      throw Error("راجع التسجيل السابق لصنف "+f.line.name);
    const row=items[f.key] ||= {};
    prodSet(row,f);
    touched.add(f.line);
  }
  for(const l of touched) {
    const row=items[l.key];
    const known=Object.keys(l.perBranch);
    const units=prodGroups(l).map(g=>g.unit);
    if(Object.keys(row.__cooked||{}).some(k=>!units.includes(k)))
      throw Error(l.name+" · تغيّرت الوحدة، راجع الوزن المحفوظ.");
    if(branchList().some(b=>!known.includes(b)&&prodHas(row[b])&&Number(row[b])!==0))
      throw Error(l.name+" · تغيّرت الفروع. راجع الحصص المحفوظة قبل التعديل.");
    for(const g of prodGroups(l)) {
      if(!g.unit)continue;
      const s=prodStats(l,row,g);
      if(s.bad)throw Error(l.name+" · راجع الكميات.");
      if(!prodHas(s.qty)&&g.branches.some(b=>prodHas(row[b])))
        throw Error(l.name+" · سجّل إنتاج الصنف أولًا، ولو كان صفرًا.");
      if(s.left<0)throw Error(l.name+" · التوزيع أكبر من الإنتاج بـ "+prodFmt(-s.left)+" "+g.unit);
    }
  }
  return items;
}
async function saveProductionView() {
  const view=document.getElementById("kd-orders"), btn=view.querySelector("#prodSaveBtn");
  if(!btn||btn.disabled||Auth.isReadOnly())return;
  const day=prodDate, seq=prodLoadSeq, before=prodSaved?.items||{};
  const changed=Array.from(view.querySelectorAll(".prod-item")).flatMap(card=>
    prodFields(card,prodLines[Number(card.dataset.idx)]).filter(f=>f.input.value!==f.input.defaultValue));
  if(!changed.length){showToast("لا توجد تعديلات جديدة");return;}
  const invalid=changed.find(f=>Number.isNaN(f.v));
  if(invalid){invalid.input.focus();showToast("راجع الكمية في "+invalid.line.name);return;}
  const inputs=[...view.querySelectorAll("input:not(:disabled),button:not(:disabled),select:not(:disabled)")];
  inputs.forEach(e=>e.disabled=true);
  btn.textContent="جاري الحفظ…";
  try {
    const latest=await SupaEngine.getProduction(day);
    if(seq!==prodLoadSeq || day!==prodDate)throw Error("تغيّر اليوم، راجع التاريخ.");
    const items=prodMerge(before,latest?.items,changed);
    const row={date:day,items,chef_name:Auth.getEmployee()?.name||"",saved_at:new Date().toISOString()};
    const stored=await SupaEngine.saveProduction(row,latest);
    if(!changed.every(f=>{
      const v=stored?.items?.[f.key];
      return (f.b?v?.[f.b]:v?.__cooked?.[f.unit])===f.v;
    }))throw Error("تعذّر تأكيد الحفظ. راجع السجل قبل المحاولة.");
    if(day!==prodDate||seq!==prodLoadSeq)return;
    prodSaved=stored;
    prodLines=prodWithExtras(prodLines.filter(l=>!l.extra),stored.items);
    renderProductionView();
    const count=prodLines.filter(l=>prodLineDone(stored.items,l)).length;
    showToast(count===prodLines.length?"✓ تم حفظ الإنتاج والتوزيع":"✓ تم الحفظ · باقي "+(prodLines.length-count)+" صنف غير مكتمل");
  } catch(e) {
    showToast("⚠ "+(e.message||"راجع السجل قبل إعادة الحفظ"));
  } finally {
    inputs.forEach(e=>e.disabled=false);
    btn.textContent="حفظ الإنتاج";
  }
}

// Use only already-saved, complete chicken figures for the same cooking date.
// A staff meal, a pan count, another date or incomplete splits cannot supply grams.
function prodChickenOutput(day) {
  if(day!==prodDate || prodSaved?.date!==day || prodChanged())return null;
  const lines=prodLines.filter(l=>["دجاج","الدجاج"].includes(l.category));
  if(!lines.length||lines.some(l=>prodGroups(l).some(g=>g.unit!=="جم")||Object.keys(prodSaved.items?.[l.key]?.__cooked||{}).some(u=>u!=="جم")||branchList().some(b=>!l.perBranch[b]&&Number(prodSaved.items?.[l.key]?.[b])>0)))return null;
  const summary=prodCategory(lines,prodSaved.items,"جم");
  return summary.full?summary:null;
}
