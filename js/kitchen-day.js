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
  let seq=0, activeUser, date, page, selected="",dirty=false,busy=false, mode="day";
  const $=id=>document.getElementById("kd-"+id);
  const current=()=>page?.items.find(m=>m.id===selected);
  const canLeave=()=>!busy && (!dirty || window.confirm("عندك كميات غير محفوظة. تتركها بدون حفظ؟"));
  function mount() {
    const user=Auth.getEmployee()?.id;
    if (user!==activeUser) {
      PHMarinade.reset();activeUser=user; seq++; selected=""; page=null; dirty=false; busy=false; date=today();mode="day";
      $("host").innerHTML="";
    }
    const access=["owner","chef","accountant"].includes(Auth.role());
    $("host").hidden=!access;
    $("orders").hidden=!access?false:mode!=="orders";
    if(!access) return;
    if(!$("body")) {
      $("host").innerHTML='<nav class="kd-tabs"><button type="button" id="kd-tab">صرف وإنتاج المطبخ</button><button type="button" id="kd-branch">طلبية الفروع</button><button type="button" id="kd-mar">متبل الطلبات · الروضة</button></nav><div id="kd-body"></div><div id="mar-view" hidden></div>';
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
    $("orders").hidden=next!=="orders"; $("body").hidden=next!=="day";
  }
  async function reload(day,id="") {
    const ticket=++seq;
    dirty=false; page=null; date=day;
    $("body").innerHTML='<p role="status">جاري تحميل رصيد المطبخ…</p>';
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
    const list=page.items.filter(m=>m.balance>0 || m.row || m.carried>0);
    const saved=list.filter(m=>m.row);
    if(!list.some(m=>m.id===selected)) selected="";
    $("body").innerHTML=`
      <div class="kd-top"><label>تاريخ الطبخ<input type="date" id="kd-day" value="${esc(date)}" max="${today()}"></label>
      <button type="button" id="kd-refresh">تحديث الرصيد</button></div>
      ${friday?'<p class="kd-info"><strong>الجمعة يوم بلا طبخ</strong><br>لا يلزم تسجيل إنتاج أو أصفار. سجّل المشتريات من «المخزون» ثم «استلام بضاعة».</p>':""}
      ${!page.opened?'<p class="kd-info">بانتظار اعتماد الجرد الافتتاحي. تظهر هنا الأصناف ذات الرصيد بعد الاعتماد، ويمكنك فتح طلبية الفروع الآن.</p>':
      !list.length?'<p>لا توجد أصناف متاحة للصرف لهذا التاريخ.</p>':
      `${friday?'<button type="button" id="kd-exception" aria-expanded="false">عرض حركات المطبخ عند الحاجة</button>':""}
      <div id="kd-daily" ${friday?"hidden":""}><label>الصنف<input type="search" id="kd-search" placeholder="ابحث باسم الصنف" autocomplete="off"></label>
      <select id="kd-item" aria-label="اختر الصنف"></select>
      <div id="kd-fields"></div>
      <div id="kd-status" role="status">${esc(message)}</div>
      <div class="kd-saved">${saved.length?`<h3>سجل اليوم · ${saved.length}</h3>`:""}
       ${saved.map(m=>`<button type="button" data-material="${esc(m.id)}"><span>${esc(m.name)}</span><b>${m.row.ready!=null?"جاهز "+val(m,m.row.ready)+" "+esc(unit(m)):m.row.to_order>0&&m.row.raw_used===m.row.to_order?"للطلبات":m.target&&!friday?"أكمل الإنتاج":"صرف فقط"}</b></button>`).join("")}</div></div>`}`;
    $("day").onchange=e=>{
      if(!e.target.value || e.target.value>today() || !canLeave()) {e.target.value=date;return;}
      reload(e.target.value);
    };
    $("refresh").onclick=()=>{ if(canLeave()) reload(date,selected); };
    if(!$("item"))return;
    if($("exception")) {
      const toggle=$("exception");
      const open=on=>{ $("daily").hidden=!on;toggle.setAttribute("aria-expanded",String(on)); };
      open(Boolean(selected || message || saved.length));
      toggle.onclick=()=>open($("daily").hidden);
    }
    const choose=id=>{
      if(id===selected){$("search").value="";options();return;}
      if(!canLeave()){ $("search").value="";options();return; }
      selected=id;dirty=false;render();
    };
    function options(){
      const term=$("search").value.trim().replace(/[أإآ]/g,"ا").toLowerCase();
      const match=list.filter(m=>m.name.replace(/[أإآ]/g,"ا").toLowerCase().includes(term));
      $("item").innerHTML='<option value="">'+(match.length?"اختر الصنف":"لا توجد نتائج")+'</option>'+match.map(m=>`<option value="${esc(m.id)}">${esc(m.name)} · ${val(m,m.balance)} ${esc(unit(m))}</option>`).join("");
      $("item").value=match.some(m=>m.id===selected)?selected:"";
    }
    options();$("search").oninput=()=>{options();};$("item").onchange=e=>choose(e.target.value);
    $("body").querySelectorAll("[data-material]").forEach(b=>b.onclick=()=>{choose(b.dataset.material);$("host").scrollIntoView({block:"start"});});
    const m=current(); if(!m)return;
    const row=m.row||{}, f=factor(m), u=esc(unit(m)), own=row.sample_before!=null;
    const onOrder=["PROT-salmon","PROT-fish_fillet","PROT-beef_fillet","PROT-beef_striploin","PROT-beef_forequarter","PROT-beef_brisket"].includes(m.id);
    const field=(key,label)=>`<label>${label}<input id="kd-${key}" type="text" inputmode="decimal" dir="ltr" placeholder="${u}" autocomplete="off" value="${val(m,row[key])}"></label>`;
    $("fields").innerHTML=`
      <div class="kd-info"><strong>${esc(m.name)}</strong> · رصيد المستودع ${val(m,m.balance)} ${u}
      ${m.carried?"<br>خام مرحّل تلقائيًا من المطبخ "+val(m,m.carried)+" "+u:""}</div>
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
  }
  return {mount};
})();
