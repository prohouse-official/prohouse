// Counts of uncooked marinated stock at the restaurant, not warehouse movements.
const PHMarinade=(()=>{
 const names={salmon:"سالمون",steak:"ستيك",fish:"سمك فيليه"};
 const items=Object.keys(names), movements={added:"إضافة",moved:"تحويل خارج",waste:"هدر"};
 const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const stamp=()=>new Date(Date.now()+10800000).toISOString().slice(0,16);
 const when=x=>String(x).slice(0,16).replace("T"," · ");
 const kg=g=>g==null?"":String(Number(g)/1000);
 const el=id=>document.getElementById("mar-"+id);
 const rpc=p_event=>SupaEngine.rpc("ph_marinade",{p_event});
 let data, user,seq=0,dirty=false,pending=false,editing=false,initial="before";
 const stage=k=>k==="before"?"عند الرجوع قبل الطبخ":"تسليم المتبل قبل المغادرة";
 function reset(){seq++;data=null;dirty=false;pending=false;editing=false;initial="before";}
 async function load(refresh=false) {
  const u=Auth.getEmployee()?.id;
  if(u!==user){reset();user=u;}
  if(pending||(!refresh&&dirty))return;
  if(dirty&&!confirm("سيتم إلغاء التغييرات غير المحفوظة. متابعة؟"))return;
  dirty=false;editing=false;const token=++seq;
  el("view").innerHTML='<p>جاري تحميل أوزان الروضة…</p>';
  try{
   const d=await rpc(null);
   if(token!==seq)return;
   data=d;render();
  }catch(e){
   if(token!==seq)return;
   el("view").innerHTML='<p role="alert">'+esc(e.message)+'</p><button id="mar-retry" type="button">إعادة المحاولة</button>';
   el("retry").onclick=()=>load(true);
  }
 }
 function results(row){
  if(!row?.usage)return "";
  const past=data.history.find(a=>a.id===row.handoff_id);
  const interval=past?'<bdi>'+esc(when(past.at))+'</bdi> إلى <bdi>'+esc(when(row.at))+'</bdi>':"";
  const rows=data.view_sales&&past?data.sales.filter(s=>s.day>=past.at.slice(0,10)&&s.day<=row.at.slice(0,10)):[];
  const weights=items.map(k=>{
    const v=row.usage[k], a=row.changes?.[k]||{};
    const detail=Object.keys(movements).filter(t=>a[t]).map(t=>movements[t]+" "+kg(a[t])).join(" · ");
    const byDay=new Map();
    for(const s of rows)if(s.item===k)byDay.set(s.day,(byDay.get(s.day)||0)+Number(s.qty));
    const daily=Array.from(byDay,([d,q])=>`<small>مبيعات يوم <bdi>${esc(d)}</bdi> كاملًا · ${q} حبة</small>`).join("");
    return `<div class="mar-stat"><span>${names[k]} ${detail?"<small>"+esc(detail)+"</small>":""}${daily}</span><strong>${v<0?"زيادة تحتاج مراجعة ":""}${kg(Math.abs(v))} كجم</strong></div>`;
  }).join("");
  let sales="";
  if(data.view_sales&&past){
    sales=`<p><b>بانتظار تفاصيل المبيعات</b> · مطابقة الفترة تحتاج وقت الطلب ووزن الحصة من المتبل. لا تجمع إجمالي يوم مشترك مرتين.</p>
    <details><summary>مبيعات الروضة اليومية المرتبطة</summary>
    ${rows.map(s=>`<div class="mar-stat"><span>${esc(s.product)}${s.item==="review"?" · راجع الصنف":""}<small>${esc(s.day)}</small></span><b>${esc(s.qty)} حبة</b></div>`).join("")||'<p>لم تصل مبيعات مطابقة بعد.</p>'}</details>`;
  }
  return `<div class="mar-box"><b>فرق التشغيل بعد تسوية الحركات</b><p>${interval}</p>${weights}
  <p>الفرق للاستخدام والمراجعة. لا تسجّله هدرًا أو صرفًا جديدًا.</p>${sales}</div>`;
 }
 function render(msg=""){
  const last=data.last,entry=editing?last:null,kind=entry?.kind||(last?(last.kind==="handoff"?"before":"handoff"):initial);
  const prior=editing?data.history[1]:last;
  const returning=kind==="before"&&prior?.kind==="handoff";
  const latest=data.history.find(r=>r.usage);
  const balance=data.view_sales&&last?`<div class="mar-box"><b>آخر وزن مسجّل · ${stage(last.kind)}</b>
    <p><bdi>${esc(when(last.at))}</bdi> · توقيت الرياض</p>
    ${items.map(k=>`<div class="mar-stat"><span>${names[k]}</span><b>${kg(last.weights[k])} كجم</b></div>`).join("")}
    ${last.kind==="handoff"?"<p>بانتظار وزن الرجوع.</p>":""}</div>`:"";
  const field=(id,value,caption,hint="كجم")=>`<input type="text" inputmode="decimal" id="mar-${id}" autocomplete="off" dir="ltr" value="${kg(value)}" placeholder="${hint}" aria-label="${esc(caption)}">`;
  const form=`<fieldset id="mar-form">
    ${!last?`<label>أول قياس<select id="mar-type"><option value="before">قبل الطبخ</option><option value="handoff" ${kind==="handoff"?"selected":""}>التسليم قبل المغادرة</option></select></label>`:""}
    <div class="mar-top"><b>${editing?"تعديل آخر وزن":"الوزن التالي"}</b><button type="button" id="mar-refresh">تحديث</button></div>
    <h3>${stage(kind)}</h3>
    <p>${kind==="before"?"زِن المتبل النيّ قبل أي إضافة أو طبخ.":"بعد التجهيز زِن كل المتبل النيّ الذي ستتركه للطلبات، بما فيه المتبقي السابق."} اطرح وزن الوعاء واكتب صفرًا للصنف غير الموجود.</p>
    <label>وقت الوزن بتوقيت الرياض<input type="datetime-local" id="mar-at" value="${entry?esc(entry.at.slice(0,16)):stamp()}" dir="ltr"></label>
    ${prior?`<p>${prior.kind==="handoff"?"آخر تسليم":"قبل الطبخ"} · <bdi>${esc(when(prior.at))}</bdi></p>`:""}
    <div class="mar-table">
    <div class="mar-line mar-title"><b>الصنف</b><b>${returning?"التسليم":prior?"قبل الطبخ":"السابق"}</b><b>الآن بالكيلو</b></div>
    ${items.map(k=>`<div class="mar-line"><label for="mar-${k}">${names[k]}</label><b>${prior?kg(prior.weights[k]):"—"}</b>${field(k,entry?.weights[k],names[k])}</div>`).join("")}</div>
    ${returning?`<details ${Object.keys(entry?.changes||{}).length?"open":""}><summary>إضافة أو تحويل أو هدر أثناء التشغيل</summary>
      <p>اكتب بالكيلو فقط ما حدث بعد التسليم وقبل وزن الرجوع. لا تدخل طلبات البيع هنا.</p>
      ${items.map(k=>`<div class="mar-adj"><strong>${names[k]}</strong><div class="mar-line">${Object.entries(movements).map(([t,n])=>`<label>${n}${field(k+t,entry?.changes?.[k]?.[t],n+" "+names[k],"0")}</label>`).join("")}</div></div>`).join("")}
    </details>`:""}
    <label>ملاحظة<input id="mar-note" maxlength="350" value="${esc(entry?.note)}" placeholder="سبب الهدر أو التحويل إن وجد"></label>
    <div id="mar-preview" aria-live="polite"></div>
    <button type="button" class="kd-save" id="mar-save">${editing?"تحديث آخر وزن":kind==="handoff"?"حفظ وزن التسليم":"حفظ وزن ما قبل الطبخ"}</button>
    ${last?`<button type="button" id="mar-edit">${editing?"إلغاء التعديل":"تعديل آخر وزن"}</button>`:""}
  </fieldset>`;
  el("view").innerHTML=`<div class="mar-head">متبل الطلبات · الروضة</div>
  <div id="mar-message" role="status">${esc(msg)}</div>
  ${balance}${data.view_sales?results(latest):""}
  ${data.write?form:""}
  <div id="mar-error" role="alert"></div>
  ${data.view_sales?"":results(latest)}
  <details id="mar-history"><summary>سجل الأوزان الأخيرة</summary>
   ${data.history.map(r=>`<details><summary>${stage(r.kind)} · <bdi>${esc(when(r.at))}</bdi></summary>
   ${items.map(k=>`<div class="mar-stat">${names[k]}<b>${kg(r.weights[k])} كجم</b></div>`).join("")}
   ${r.note?`<p>${esc(r.note)}</p>`:""}${results(r)}</details>`).join("")||"<p>لا توجد قياسات سابقة.</p>"}</details>`;
  if(!data.write)return;
  const read=(id,opt=false)=>{
   const s=el(id).value.trim().replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٫,]/g,".");
   if(!s&&opt)return 0;
   if(!/^(?:[0-9]+(?:[.][0-9]{1,3})?|[.][0-9]{1,3})$/.test(s)||Number(s)>10000)throw Error("أدخل الأوزان بالكيلو حتى ثلاث خانات عشرية. اكتب صفرًا للصنف غير الموجود.");
   return Math.round(Number(s)*1000);
  };
  function collect(){
   const weights={},changes={},diff=[];
   for(const k of items){
    weights[k]=read(k);
    if(!returning)continue;
    const adj={};
    for(const t of Object.keys(movements)){const v=read(k+t,true);if(v)adj[t]=v;}
    if(Object.keys(adj).length)changes[k]=adj;
    const n=prior.weights[k]+(adj.added||0)-(adj.moved||0)-(adj.waste||0)-weights[k];
    diff.push(names[k]+" "+(n<0?"زيادة ":"")+kg(Math.abs(n)));
   }
   el("preview").textContent=diff.length?"فرق التشغيل بالكيلو · "+diff.join("، "):"";
   const at=el("at").value;
   if(!at || at>stamp() || (prior && at<=prior.at.slice(0,16)))throw Error("تأكد من وقت الوزن. يجب أن يكون بعد القياس السابق وحتى الآن.");
   const note=el("note").value.trim();
   if(Object.values(changes).some(a=>a.waste>0||a.moved>0)&&!note)throw Error("وضّح سبب الهدر أو وجهة التحويل في الملاحظة.");
   return {weights,changes,note,kind,at,edit:editing,expected:last?.revision||0};
  }
  el("form").oninput=e=>{
   if(e.target===el("type"))return;
   if(!dirty&&!editing&&e.target!==el("at"))el("at").value=stamp();
   dirty=true;el("message").textContent="";el("error").textContent="";el("preview").textContent="";
   try{collect();}catch{}
  };
  const clear=()=>!dirty||confirm("ترك التغييرات غير المحفوظة؟");
  if(el("type"))el("type").onchange=e=>{if(!clear()){e.target.value=kind;return;}initial=e.target.value;dirty=false;render();};
  el("refresh").onclick=()=>load(true);
  if(el("edit"))el("edit").onclick=()=>{if(!clear())return;editing=!editing;dirty=false;render();};
  el("save").onclick=async()=>{
   if(pending)return;
   const token=seq;
   try{
    const event=collect();
    pending=true;el("form").disabled=true;
    const res=await rpc(event);
    if(token!==seq)return;
    data=res;dirty=false;editing=false;
    render("✓ تم حفظ "+stage(event.kind)+" · "+when(event.at));
    el("message").scrollIntoView({block:"nearest"});
    showToast("تم حفظ وزن المتبل");
   }catch(e){if(token===seq){el("error").textContent=e.message||"تعذّر الحفظ";el("error").scrollIntoView({block:"nearest"});}}
   finally{if(token===seq){pending=false;el("form").disabled=false;}}
  };
 }
 return {load,reset};
})();
