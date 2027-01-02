// Independent of the sales-day cut-off: a 00:30 cook prepares today's order
// using the closing count of the previous trading day. Dates are in Riyadh.
const Handover = (() => {
  const start = "2027-01-02";
  const kitchen = () => ["chef", "kitchen"].includes(Auth.role());
  const orderDay = () => new Date(Date.now() + 15 * 3600000).toISOString().slice(0,10);
  const closeDay = () => addDaysStr(orderDay(), -1);
  const applies = day => !window.PH_DEMO && day >= start;
  const valid = day => /^\d{4}-\d{2}-\d{2}$/.test(day || "");
  const inFlight = new Map();
  function status(day) {
    if (!valid(day)) return Promise.reject(Error("راجع تاريخ الجرد"));
    if (!applies(day)) return Promise.resolve({approved:true,revision:0});
    const key = Auth.getEmployee()?.id + ":" + day;
    if (!inFlight.has(key)) {
      const request = SupaEngine.rpc("ph_rawdah_status",{p_day:day}).then(value => {
        if (typeof value?.approved !== "boolean") throw Error("تعذر التحقق من اعتماد الجرد");
        return value;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key,request);
    }
    return inFlight.get(key);
  }
  const waiting = "بانتظار اعتماد جرد الروضة";
  function open(day) {
    if (!valid(day)) return;
    leftDate=day; leftDatePicked=true;
    setActiveTab("leftovers");
  }
  function restore(params) {
    const day = params.get("leftDate");
    if (params.get("tab")==="leftovers" && valid(day)) {
      leftDate=day; leftDatePicked=true;
    }
    params.delete("leftDate");
  }
  function pendingHTML(day) {
    return `<section class="item-card" data-release-wait="${day}" role="status">
      <h2 class="juice-page-title">${waiting}</h2>
      <p>جرد <bdi>${day}</bdi> قيد المراجعة. ستظهر الكميات هنا بعد الاعتماد.</p>
      <button type="button" class="btn" onclick="setActiveTab(lastActiveTab)">تحديث</button>
    </section>`;
  }
  let watching=false, polling=false, lastKey="", displayed="";
  async function poll() {
    if (polling || document.hidden || !kitchen() || !Auth.isLoggedIn() || window.PH_DEMO) return;
    const day=closeDay(), emp=Auth.getEmployee().id;
    if (!applies(day)) return;
    polling=true;
    try {
      const state=await status(day);
      if (Auth.getEmployee()?.id!==emp || day!==closeDay()) return;
      const key=emp+":"+day+":"+state.revision+":"+(state.latest?.day||"")+":"+(state.latest?.revision||0);
      const alert=document.getElementById("handoverAlert");
      if (key!==lastKey) {
        const changed=!!lastKey;
        lastKey=key;
        document.dispatchEvent(new CustomEvent("ph-handover",{detail:{day,...state}}));
        if (lastActiveTab==="dashboard" && changed) renderDashboard();
        if (alert && !state.approved && !state.latest) alert.hidden=true;
      }
      if (lastActiveTab==="leftovers" && !leftSaving && leftDate===day &&
          (leftPending===state.approved || (leftRevision && leftRevision!==state.revision))) {
        await loadLeftoversView();
      }
      if (lastActiveTab==="remaining" && currentRemainingDate===day) {
        const wait=document.querySelector("#remainingView [data-release-wait]");
        if ((wait && state.approved) || (remainingDataKey && !state.approved))
          await loadRemainingData(day,currentRemainingBranch);
      }
      if (Auth.role()!=="chef" || !alert || (!state.approved && !state.latest)) return;
      const notice=state.latest || {day,revision:state.revision};
      const noticeKey=emp+":"+notice.day+":"+notice.revision;
      const storage="ph_rawdah_notice";
      if (lastActiveTab==="leftovers" && leftDate===notice.day && !leftPending && leftRevision===notice.revision) {
        alert.hidden=true;
        if(localStorage.getItem(storage)!==noticeKey && displayed!==noticeKey)
          showToast("تم اعتماد جرد الروضة. المتبقي جاهز للاستلام.");
        localStorage.setItem(storage,noticeKey);
      } else if (localStorage.getItem(storage)!==noticeKey && displayed!==noticeKey) {
        displayed=noticeKey;
        alert.hidden=false;
        alert.textContent="🔔 تم اعتماد جرد الروضة "+notice.day+" · افتح المستلم المتبقي";
        alert.onclick=()=>{ alert.hidden=true; open(notice.day); };
        showToast("تم اعتماد جرد الروضة. المتبقي جاهز للاستلام.");
      }
    } catch (_) { /* Retry on resume. Never infer approval on a network error. */ }
    finally { polling=false; }
  }
  function watch() {
    if (!kitchen() || watching || window.PH_DEMO) return;
    watching=true;
    document.addEventListener("visibilitychange",poll);
    window.addEventListener("online",poll);
    setInterval(poll,8000);
    poll();
  }
  async function approve(payload) {
    const number=v=> v==null || v==="" ? null : Number(v);
    const counts=payload.items.map(i=>({id:i.itemId,w:number(i.remainingWeight),
      s:number(i.remainingSauce),q:number(i.remaining)}))
      .filter(i=>i.w!==null || i.s!==null || i.q!==null);
    const day=payload.date;
    const result=await SupaEngine.rpc("ph_approve_rawdah",{p_day:day,p_counts:counts});
    if (!result?.approved) throw Error("تعذّر اعتماد الجرد");
    if (result.fresh && result.queued) {
      // The queue was committed with approval. Only wake this handover, not other reminders.
      fetch(PUSH_FUNCTION_URL,{method:"POST",keepalive:true,
        headers:{"Content-Type":"application/json",Authorization:"Bearer "+SUPABASE_ANON_KEY,apikey:SUPABASE_ANON_KEY},
        body:JSON.stringify({closingDay:day})}).catch(()=>{}); // normal scheduled delivery is the fallback
    }
    return result;
  }
  return {status,applies,waiting,orderDay,closeDay,open,watch,restore,pendingHTML,kitchen,approve};
})();
