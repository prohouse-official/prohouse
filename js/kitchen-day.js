// Stock leaves the store on the cooking day, independently of the branches' order date.
const KitchenDay = (() => {
  const today = () => new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Riyadh"}).format(new Date());
  const esc = v => String(v ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt = v => Number(Number(v).toFixed(3)).toString();
  const factor = m => ["جم","مل"].includes(m.unit) ? 1000 : 1;
  const unit = m => ({"جم":"كجم","مل":"لتر"})[m.unit] || m.unit;
  const val = (m,v) => v == null ? "" : fmt(v/factor(m));
  const num = s => {
    const n=String(s).trim().replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٫,]/g,".");
    if (!n) return null;
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(n) || !Number.isFinite(Number(n))) return NaN;
    return Number(n);
  };
  const rpc=(date,change=null)=>SupaEngine.rpc("ph_kitchen_day",{p_day:date,p_change:change});
  let seq=0, activeUser, date, page, selected="",dirty=false,busy=false, mode="day", panel="issue";
  const $=id=>document.getElementById("kd-"+id);
  const current=()=>page?.items.find(m=>m.id===selected);
  const canLeave=()=>!busy && (!dirty || window.confirm("عندك كميات غير محفوظة. تتركها بدون حفظ؟"));
  function mount() {
    const user=Auth.getEmployee()?.id;
    if (user!==activeUser) {
      PHMarinade.reset();activeUser=user; seq++; selected=""; page=null; dirty=false; busy=false; date=today();mode="day";panel="issue";
      $("host").innerHTML="";
    }
    const access=["owner","chef","accountant"].includes(Auth.role());
    $("host").hidden=!access;
    $("orders").hidden=!access?false:mode!=="orders";
    if(!access) return;
    if(!$("body")) {
      $("host").innerHTML='<nav class="kd-tabs"><button type="button" id="kd-tab">صرف وإنتاج المطبخ</button><button type="button" id="kd-branch">طلبية الفروع والطبخات</button><button type="button" id="kd-mar">متبل الطلبات · الروضة</button></nav><div id="kd-body"></div><div id="mar-view" hidden></div>';
      $("tab").onclick=()=>switchMode("day");
      $("branch").onclick=()=>switchMode("orders");
      $("mar").onclick=()=>switchMode("mar");
    }
    switchMode(mode);
    if(!busy && !dirty) reload(today(),date===today()?selected:"");
  }
  function switchMode(next) {
    mode=next;
    $("tab").setAttribute("aria-pressed",next==="day");
    $("branch").setAttribute("aria-pressed",next==="orders");
    $("mar").setAttribute("aria-pressed",next==="mar");
    document.getElementById("mar-view").hidden=next!=="mar";
    if(next==="mar")PHMarinade.load();
    if(next==="day")refreshOutput();
    $("orders").hidden=next!=="orders"; $("body").hidden=next!=="day";
  }
  async function reload(day,id="") {
    const ticket=++seq;
    dirty=false; page=null; date=day;
    $("body").innerHTML='<p role="status">جاري تحميل الأصناف وسجل اليوم…</p>';
    try {
      const result=await rpc(day);
      if(ticket!==seq) return;
      page=result; selected=id; render();
    } catch(err) {
      if(ticket!==seq) return;
      $("body").innerHTML='<p role="alert">'+esc(err.message)+'</p><button type="button" id="kd-retry">إعادة المحاولة</button>';
      $("retry").onclick=()=>reload(today());
    }
  }
  function render(message="") {
    const friday=new Date(date+"T12:00:00Z").getUTCDay()===5;
    const list=page.items;
    const saved=list.filter(m=>m.row);
    const needsCook=m=>(m.target || IssueGroups.group(m)==="الكربوهيدرات") && m.row.ready==null &&
      m.row.issued+m.carried>(m.row.returned||0)+(m.row.held||0)+(m.row.to_order||0);
    saved.sort((a,b)=>Number(!!needsCook(b))-Number(!!needsCook(a)));
    const detail=!!selected && list.some(m=>m.id===selected);
    if(!detail) selected="";
    $("body").innerHTML=`
      <div class="kd-top"><label>تاريخ الطبخ<input type="date" id="kd-day" value="${esc(date)}" min="2027-01-01" max="${today()}"></label>
      <button type="button" id="kd-refresh">تحديث السجل</button></div>
      <div id="kd-status" role="status">${esc(message)}</div>
      ${friday?'<p class="kd-info"><strong>الجمعة يوم بلا طبخ</strong><br>لا يلزم تسجيل إنتاج أو أصفار.</p>':""}
      ${!list.length?'<p>لا توجد أصناف متاحة للصرف لهذا التاريخ.</p>':
      `${friday?'<button type="button" id="kd-exception" aria-expanded="false">عرض حركات المطبخ عند الحاجة</button>':""}
      <div id="kd-daily" ${friday?"hidden":""}>
        <div class="kd-grid kd-views">
          <button type="button" id="kd-sheet-tab" aria-pressed="${!detail&&panel==="issue"}">تسجيل الصرف</button>
          <button type="button" id="kd-saved-tab" aria-pressed="${!detail&&panel==="saved"}">سجل اليوم · ${saved.length}</button>
        </div>
        <div id="kd-sheet" ${detail||panel!=="issue"?"hidden":""}></div>
        <div class="kd-saved" ${detail||panel!=="saved"?"hidden":""}>
          ${!saved.length?'<p>لا يوجد صرف مسجّل لهذا اليوم. افتح «تسجيل الصرف» وراجع المسودة ثم اعتمدها.</p>':""}
          ${saved.map(m=>`<button type="button" data-material="${esc(m.id)}"><span>${esc(m.name)}<small>صُرف ${val(m,m.row.issued)} ${esc(unit(m))}</small></span><b>${m.row.ready!=null?"جاهز "+val(m,m.row.ready)+" "+esc(unit(m)):m.row.to_order>0&&m.row.raw_used===m.row.to_order?"للطلبات":needsCook(m)&&!friday?"أكمل الإنتاج":"صرف فقط"}</b></button>`).join("")}
        </div>
        <div id="kd-fields"></div>
      </div>`}`;
    $("day").onchange=e=>{
      if(!e.target.value || e.target.value>today() || !canLeave()) {e.target.value=date;return;}
      reload(e.target.value);
    };
    $("refresh").onclick=()=>{ if(canLeave()) reload(date,selected); };
    if(!$("daily"))return;
    if($("exception")) {
      const toggle=$("exception");
      const open=on=>{ $("daily").hidden=!on;toggle.setAttribute("aria-expanded",String(on)); };
      toggle.onclick=()=>open($("daily").hidden);
      open(!!selected || !!message || !!saved.length || panel==="saved");
    }
    const choose=id=>{
      if(!canLeave())return;
      selected=id;dirty=false;render();
      $("host").scrollIntoView({block:"start"});
    };
    $("sheet-tab").onclick=()=>showPanel("issue");
    $("saved-tab").onclick=()=>showPanel("saved");
    $("body").querySelectorAll("[data-material]").forEach(b=>b.onclick=()=>choose(b.dataset.material));
    if(!detail && panel==="issue") IssueSheet.mount($("sheet"),{
      page, user:activeUser, onOpen:choose,
      async onSubmit(issues){
        if(busy || !page.write) throw Error("تعذّر حفظ الصرف الآن.");
        const ticket=seq;
        busy=true;
        $("body").setAttribute("aria-busy","true");
        try {
          const result=await rpc(date,{issues});
          if(ticket!==seq)return;
          if(!result?.issue_sheet || !issues.every(i=>result.items.some(m=>m.id===i.material_id && m.row?.issued===i.issued && m.row.revision===i.revision+1)))
            throw Error("تعذّر تأكيد الحفظ. حدّث السجل قبل إعادة المحاولة.");
          page=result;selected="";panel="saved";
          render("✓ تم حفظ الصرف في سجل اليوم · "+issues.length+" صنف");
          $("host").scrollIntoView({block:"start"});
        } finally {
          if(ticket===seq){ busy=false; $("body").removeAttribute("aria-busy"); }
        }
      }
    });
    const m=current(); if(!m)return;
    const row=m.row||{}, f=factor(m), u=esc(unit(m)), own=row.sample_before!=null;
    const onOrder=["PROT-salmon","PROT-fish_fillet","PROT-beef_fillet","PROT-beef_striploin","PROT-beef_forequarter","PROT-beef_brisket"].includes(m.id);
    const field=(key,label)=>`<label>${label}<input id="kd-${key}" type="text" inputmode="decimal" dir="ltr" placeholder="${u}" autocomplete="off" value="${val(m,row[key])}"></label>`;
    $("fields").innerHTML=`
      <div class="kd-info"><strong>${esc(m.name)}</strong> · ${u}
      ${m.carried?"<br>خام مرحّل تلقائيًا من المطبخ "+val(m,m.carried)+" "+u:""}</div>
      ${m.id==="PROT-chicken_breast"&&row.issued!=null&&m.unit==="جم"?'<div id="kd-output"></div>':""}
      <fieldset id="kd-form" ${page.write?"":"disabled"}>
        <div class="kd-grid">${field("issued","المنصرف من المستودع")}${field("ready","الجاهز بعد الطبخ")}${field("remaining","المتبقي الجاهز")}${field("waste","الهدر الفعلي")}</div>
        ${onOrder?`<div class="kd-info">${field("to_order","من الخام أعلاه، كم خُصص للطلبات قبل التتبيل؟")}<button type="button" id="kd-all">كل الخام للطلبات</button><p>اتركها فارغة إذا طبخت الكل. زن المتبل النيّ في «متبل الطلبات» فقط ولا تضفه للجاهز أو للخام المرحّل.</p></div>`:""}
        <label id="kd-why">سبب الهدر<input id="kd-reason" maxlength="250" value="${esc(row.reason)}" placeholder="مثلاً تلف أثناء التحضير"></label>
        <details ${row.held||row.returned?"open":""}><summary>مرتجع أو خام متبقٍ في المطبخ</summary>
          <div class="kd-grid">${field("returned","أُعيد للمستودع")}${field("held","خام للمرّة القادمة")}</div>
        </details>
        ${page.sample&&!own?`<p>✓ عينة الأسبوع مسجّلة · ${esc(page.sample.name)} · ${esc(page.sample.date)}</p>`:
          m.target&&(!friday||own)?`<details id="kd-week"><summary>${own?"✓ تعديل عينة الأسبوع":"عينة التنظيف الأسبوعية"}</summary>
          <p>عينة واحدة من السبت للخميس. زِن نفس الدفعة قبل التنظيف وبعده، قبل الطبخ.</p>
          <div class="kd-grid">${field("sample_before","قبل التنظيف")}${field("sample_after","بعد التنظيف")}</div>
          <p id="kd-loss"></p></details>`:""}
        <div id="kd-total" aria-live="polite"></div>
        ${page.write?`<p class="kd-hint">${m.row?"عدّل إجمالي اليوم، لا تضف الصرف السابق مرة أخرى.":friday?"سجّل فقط الحركة الفعلية إذا وجدت.":"سجّل إجمالي اليوم للصنف. اكتب صفرًا إذا ما فيه متبقٍ أو هدر."}</p>
        <button class="kd-save" type="button" id="kd-save">${m.row?"تحديث سجل اليوم":"حفظ سجل اليوم"}</button>
        ${row.ready==null?`<button class="kd-part" type="button" id="kd-issue">حفظ الصرف فقط</button>`:""}`:""}
      </fieldset>`;
    function read(k) {
      const v=num($(k)?.value??"");
      if(v==null)return null;
      const scaled=v*f;
      if(!Number.isFinite(scaled)||scaled<0||Math.abs(scaled-Math.round(scaled))>1e-7 || scaled>1e9)throw Error("راجع الأرقام. أدخل "+(f===1?"عددًا صحيحًا.":"حتى ثلاث خانات عشرية."));
      return Math.round(scaled);
    }
    function collect() {
      const o={material_id:m.id,revision:row.revision||0,carried:m.carried};
      for(const k of ["issued","returned","held","ready","remaining","waste","sample_before","sample_after"])o[k]=read(k);
      if(onOrder)o.to_order=read("to_order")??0;
      o.reason=o.waste>0?$("reason").value.trim():null;
      return o;
    }
    const raw=o=>o.issued-(o.returned||0)+o.carried-(o.held||0)-(o.to_order||0);
    function totals(){
      $("why").hidden=!(num($("waste").value)>0);
      const el=$("total");el.className="";el.textContent="";
      if($("loss"))$("loss").textContent="";
      try{
        const o=collect();
        if(o.sample_before>0 && o.sample_after!=null && o.sample_before>=o.sample_after)
          $("loss").textContent="فرق العينة "+val(m,o.sample_before-o.sample_after)+" "+u+" · لا تضفه للصرف";
        if(o.issued==null)return;
        const net=o.issued-(o.returned||0), used=raw(o);
        if(used<0)throw Error("راجع الخام والمرتجع والمخصص للطلبات");
        let label="صافي الصرف "+val(m,net)+" "+u+" · الخام للطبخ "+val(m,used)+" "+u;
        if(used>0 && m.target && o.ready!=null) {
          const pct=100*o.ready/used;
          label+="\nالعائد "+Number(pct.toFixed(2))+"٪ · المعتاد "+m.target+"٪";
          if(Math.abs(100*o.ready-m.target*used)>=5*used){el.className="kd-warn";label+="\nراجع الكميات، الفرق ٥ نقاط مئوية أو أكثر.";}
        }
        el.textContent=label;
      }catch(e){el.textContent=e.message;}
    }
    $("form").oninput=()=>{dirty=true;$("status").textContent="";totals();};totals();
    if($("all"))$("all").onclick=()=>{
      try {
        const available=(read("issued")||0)+m.carried-(read("returned")||0)-(read("held")||0);
        if(available<=0)throw Error("حدّد كمية الخام المتاحة أولاً");
        $("to_order").value=val(m,available);dirty=true;$("status").textContent="";totals();
      }catch(e){$("status").textContent=e.message;}
    };
    async function save(partial) {
      if(busy||!page.write)return;
      const ticket=seq;
      try{
        const o=collect();
        if(o.issued==null)throw Error("أدخل المنصرف أو صفرًا إذا استخدمت الخام المرحّل فقط.");
        if(partial&&(o.ready!=null||o.remaining!=null))throw Error("لحفظ الجاهز والمتبقي اختر حفظ سجل اليوم.");
        if(!partial && [o.ready,o.remaining,o.waste].includes(null)) throw Error("أكمل الجاهز والمتبقي والهدر، أو اختر حفظ الصرف فقط قبل الطبخ.");
        if(o.waste>0&&!o.reason)throw Error("اكتب سبب الهدر الفعلي.");
        if(o.remaining>o.ready||raw(o)<0)throw Error("راجع كميات المتبقي والمرتجع.");
        if((o.sample_before==null)!=(o.sample_after==null)||o.sample_after>o.sample_before || o.sample_before===0)throw Error("أكمل وزني العينة وراجع الكميتين.");
        busy=true;$("form").disabled=true;$("status").textContent="جاري الحفظ…";
        const result=await rpc(date,o);
        if(ticket!==seq)return;
        page=result;dirty=false;render("✓ تم حفظ "+m.name+" في سجل "+date);
        showToast("تم حفظ سجل المطبخ");
      }catch(e){if(ticket===seq){$("status").textContent=e.message||"تعذّر الحفظ";$("status").scrollIntoView({block:"nearest"});}}
      finally{if(ticket===seq){busy=false;if($("form"))$("form").disabled=!page.write;}}
    }
    if($("save"))$("save").onclick=()=>save(false);
    if($("issue"))$("issue").onclick=()=>save(true);
    refreshOutput();
  }
  function showPanel(next) {
    if(!canLeave())return;
    panel=next;selected="";dirty=false;
    if(page && $("body")) render();
  }
  // Show the saved dish summary only for an existing breast issue, never employee meals.
  // Applying it changes the form only. Stock, waste and issue amounts remain untouched.
  function refreshOutput(){
    const box=$("output");
    if(!box || !Array.isArray(page?.items) || typeof prodChickenOutput!=="function")return;
    const m=current();
    if(!m || m.id!=="PROT-chicken_breast")return;
    const saved=prodChickenOutput(date);
    if(!saved){
      box.innerHTML='<p>زِن كل طبخة ووزّع حصصها في «طلبية الفروع والطبخات» لنحسب إجمالي الدجاج.</p>';
      return;
    }
    const ready=val(m,saved.total), remaining=val(m,saved.left);
    box.innerHTML='<div class="kd-info">طبخات الدجاج المحفوظة · '+ready+' كجم · المتبقي '+remaining+' كجم</div>';
    if(!page.write || (m.row.ready===saved.total && m.row.remaining===saved.left))return;
    const button=document.createElement("button");
    button.type="button"; button.id="kd-use-output";button.textContent="استخدم إجمالي الطبخات";
    button.onclick=()=>{
      if(busy || !prodChickenOutput(date))return;
      if((($("ready").value && $("ready").value!==ready)||($("remaining").value&&$("remaining").value!==remaining)) &&
         !window.confirm("تختلف الكميات الحالية. استبدال الجاهز والمتبقي بإجمالي الطبخات؟"))return;
      $("ready").value=ready;$("remaining").value=remaining;
      $("ready").dispatchEvent(new Event("input",{bubbles:true}));
      showToast("راجع الهدر واحفظ سجل اليوم");
    };
    box.appendChild(button);
  }
  return {mount, showPanel, refreshOutput};
})();
