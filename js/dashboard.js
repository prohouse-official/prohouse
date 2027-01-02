// مجموع الوجبات المستلمة (الأصناف اللي بتتوزن فقط) لهذا اليوم — نفس معادلة شاشة الاستلام
function mealsFromDayItems(dayItems) {
  const catById = {};
  Items.current.forEach(it => { catById[it.id] = it.category; });
  let grams = 0;
  (dayItems || []).forEach(it => {
    if (!isMealCategory(catById[it.itemId])) return;
    const n = Number(it.received);
    if (it.received !== "" && it.received != null && !isNaN(n)) grams += n;
  });
  return grams / MEAL_WEIGHT_G;
}

// يبذر كاش كل شاشة من رد الداشبورد المجمّع — هيك شاشات الاستلام/المتبقي/العصيرات
// بتلاقي بياناتها محفوظة محلياً وما بتحتاج طلبات إضافية أول ما يفتحها الموظف.
function applyDashboardPayload(dash) {
  if (!dash || !dash.branches) return;
  const today = dash.date || todayStr();
  const yesterday = addDaysStr(today, -1);
  const tomorrow = addDaysStr(today, 1);
  Object.keys(dash.branches).forEach(branch => {
    const b = dash.branches[branch];
    if (!b) return;
    
    // حماية التعديلات الحالية: لا نكتب فوق كاش اليوم إذا كان المستخدم بدأ يعبّيه محلياً
    const existingDay = Sync.cacheGet ? Sync.cacheGet("day:" + today + ":" + branch) : null;
    const hasLocalEdits = existingDay && existingDay.items && existingDay.items.some(i => i.received !== "" && i.received != null);
    if (b.today && !hasLocalEdits) Sync.cacheSet("day:" + today + ":" + branch, b.today);

    if (b.yesterday) Sync.cacheSet("day:" + yesterday + ":" + branch, b.yesterday);
    if (b.tomorrow) Sync.cacheSet("tomorrow:" + tomorrow + ":" + branch, b.tomorrow);
    if (b.juiceDay) Sync.cacheSet("juiceday:" + today + ":" + branch, b.juiceDay);
  });
}

// اليوم المعروض بالرئيسية ("" = اليوم). المالك يرجع لأمس يشوف إذا خلصت مهامه
let dashboardDate = "";
function dashDay() { return dashboardDate || todayStr(); }

async function loadBranchStatus(branch, dash) {
  const today = dashDay();
  const yesterday = addDaysStr(today, -1);
  const tomorrow = addDaysStr(today, 1);

  let dayData, yesterdayData, tomorrowOrder, juiceDay;
  const fromDash = dash && dash.branches && dash.branches[branch];
  if (fromDash) {
    // نداء واحد مجمّع من السيرفر (getDashboard) بدل 4 نداءات مستقلة لكل فرع
    dayData = fromDash.today;
    yesterdayData = fromDash.yesterday;
    tomorrowOrder = fromDash.tomorrow;
    juiceDay = fromDash.juiceDay || null;
  } else {
    // ما رجع الداشبورد (أوفلاين من أول مرة)؟ منرجع للطريقة القديمة — الكاش المحلي بيكفّي
    [dayData, yesterdayData, tomorrowOrder, juiceDay] = await Promise.all([
      Sync.get("getDay", { date: today, branch }, "day:" + today + ":" + branch),
      Sync.get("getDay", { date: yesterday, branch }, "day:" + yesterday + ":" + branch),
      Sync.get("getTomorrowOrder", { date: tomorrow, branch }, "tomorrow:" + tomorrow + ":" + branch),
      tabAllowed("juices")
        ? Sync.get("getJuiceDay", { date: today, branch }, "juiceday:" + today + ":" + branch)
        : Promise.resolve(null)
    ]);
  }

  const items = (dayData && dayData.items) || [];
  const confirmedIds = new Set(items.filter(it => it.confirmed === true || it.confirmed === "TRUE").map(it => it.itemId));
  const touchedIds = new Set(items.filter(it => it.received !== "" && it.received != null).map(it => it.itemId));

  // نفس أصناف شاشة الاستلام بالضبط: الثابتة ناقص اللي انشال اليوم، + الاختيارية (خانات الشيف)
  // اللي انطلبت لهاليوم أو انستلمت، + الأصناف الإضافية اللي انضافت يدوي
  const removed = new Set((dayData && (dayData.removedItemIds || (dayData.meta && dayData.meta.removedItemIds))) || []);
  const orderedToday = new Set();
  try {
    const ord = await Sync.get("getTomorrowOrder", { date: today, branch }, "tomorrow:" + today + ":" + branch);
    (ord || []).forEach(o => { if (Number(o.qty) > 0) orderedToday.add(o.itemId); });
  } catch (e) { /* بدون طلبية: نعدّ الثابت بس */ }
  const receivedPositive = new Set(items.filter(it => it.received !== "" && it.received != null && Number(it.received) > 0).map(it => it.itemId));
  const recIds = Items.current.filter(it => {
    if (removed.has(it.id)) return false;
    const b = itemBranches(it);
    if (b.length && !b.includes(branch)) return false;
    if (isOptionalItem(it)) return receivedPositive.has(it.id) || orderedToday.has(it.id);
    // نفس شاشة الاستلام: إذا فيه طلبية لهاليوم، الثابت يطلع بس إذا انطلب أو انسجل له استلام
    if (orderedToday.size) return orderedToday.has(it.id) || touchedIds.has(it.id);
    return true;
  }).map(it => it.id);
  const catalog = new Set(Items.current.map(it => it.id));
  items.forEach(it => { if (!catalog.has(it.itemId) && !removed.has(it.itemId) && !recIds.includes(it.itemId)) recIds.push(it.itemId); });

  const total = recIds.length;
  const confirmed = recIds.filter(id => confirmedIds.has(id)).length;
  const touched = recIds.filter(id => touchedIds.has(id)).length;

  let status = "none";
  if (touched > 0 && confirmed >= total && total > 0) status = "done";
  else if (touched > 0) status = "partial";

  const juicesTotal = typeof visibleJuicesFor === "function" ? visibleJuicesFor(branch, true).length : 0;
  const juicesCounted = ((juiceDay && juiceDay.items) || [])
    .filter(r => r.counted !== "" && r.counted != null && !isNaN(Number(r.counted))).length;

  const chkStats = typeof Checklist !== "undefined" ? Checklist.getCompletionStats(today, branch, "morning") : null;
  const checklistComplete = !!(chkStats && chkStats.isComplete);
  const checklistPercent = chkStats ? chkStats.percent : 0;

  const hasValue = (v) => v !== "" && v !== null && v !== undefined;
  const countedIds = new Set(items.filter(it => hasValue(it.remaining) || hasValue(it.remainingWeight) || hasValue(it.remainingSauce)).map(it => it.itemId));
  // نفس أصناف شاشة المتبقي: بدون الكارب واللي انشال اليوم، وخانات الشيف بس إذا انستلمت أو انجردت
  const isCarb = (c) => remainingHidesCategory(c, branch);
  // ✕ على صنف انستلم = خلص (متبقي 0) — يضل محسوب
  const remRemoved = new Set(((dayData && dayData.remainingRemovedItemIds) || []).filter(id => !receivedPositive.has(id)));
  const remIds = Items.current.filter(it => {
    if (removed.has(it.id) || remRemoved.has(it.id) || isCarb(it.category)) return false;
    const b = itemBranches(it);
    if (b.length && !b.includes(branch)) return false;
    if (isOptionalItem(it)) return receivedPositive.has(it.id) || countedIds.has(it.id);
    return true;
  }).map(it => it.id);
  items.forEach(it => {
    if (!catalog.has(it.itemId) && !removed.has(it.itemId) && !remRemoved.has(it.itemId) && !isCarb(it.category) && !remIds.includes(it.itemId)) remIds.push(it.itemId);
  });
  const remainingVisible = remIds.map(id => ({ id }));
  let photosCount = 0;
  const meta = dayData && dayData.meta;
  if (meta && typeof meta.photosCount === "number") {
    photosCount = meta.photosCount; // محسوب بالداتابيس — بدون تنزيل الصور
  } else {
    try {
      const raw = meta && meta.salesReportLink;
      const photos = raw && String(raw).startsWith("[") ? JSON.parse(raw) : [];
      photosCount = Array.isArray(photos) ? photos.length : 0;
    } catch (e) { photosCount = 0; }
  }
  // صور التوثيق: الجولة الحالية (حسب الوقت) — أول جولة لسه ناقصة من الجولات اللي جا وقتها
  let photoRound = null;
  if (typeof INSPECTION_STAGES !== "undefined" && typeof SupaEngine !== "undefined" && SupaEngine.getInspectionPhotos) {
    try {
      const dayPhotos = await SupaEngine.getInspectionPhotos(today, branch);
      const cps = typeof getCheckpointsForBranch === "function" ? getCheckpointsForBranch(branch) : [];
      const prefix = "INSP-" + branch.replace(/\s+/g, "_") + "-" + today.replace(/-/g, "") + "-";
      const doneIn = (stg) => cps.filter(cp => (dayPhotos || []).some(p => p.sessionId === prefix + stg.id.toUpperCase() && p.checkpointId === cp.id)).length;
      // يوم فات: كل الجولات جا وقتها
      const STG = typeof inspectionStagesFor === "function" ? inspectionStagesFor(branch) : INSPECTION_STAGES;
      const autoIdx = today < todayStr() ? STG.length - 1 : Math.max(0, STG.findIndex(st => st.id === getAutoInspectionStage(branch)));
      const due = STG.slice(0, autoIdx + 1).map((st, i) => ({ n: i + 1, done: doneIn(st), total: cps.length }));
      // الجولة اللي جا وقتها الحين (حسب الساعة)، ونذكر إذا جولة قبلها ناقصة
      const cur = due[due.length - 1];
      const missed = due.slice(0, -1).filter(r => r.total > 0 && r.done < r.total).map(r => r.n);
      photoRound = { ...cur, complete: cur.total > 0 && cur.done >= cur.total, missed };
    } catch (e) { photoRound = null; }
  }
  const custody = typeof Custody !== "undefined" ? await Custody.statusFor(today, branch) : null;
  // الحضور والانصراف: كم حضور وكم انصراف انسجّل اليوم
  let inotes = { saved: false, issues: 0 };
  try { if (typeof itemNotesStatus === "function") inotes = await itemNotesStatus(today, branch); } catch (e) {}
  let attIn = 0, attOut = 0;
  try {
    const att = (SupaEngine.getAttendance && await SupaEngine.getAttendance(today, branch)) || [];
    attIn = att.filter(r => r.kind === "in").length; attOut = att.filter(r => r.kind === "out").length;
  } catch (e) { /* بدونها */ }

  return {
    branch, total, confirmed, touched, status,
    remainingTotal: remainingVisible.length,
    remainingCounted: remainingVisible.filter(it => countedIds.has(it.id)).length,
    photosCount, photoRound,
    custodyClosed: !!(custody && custody.closed),
    custodyOpened: !!(custody && custody.opened),
    mealsToday: mealsFromDayItems(items),
    mealsYesterday: mealsFromDayItems((yesterdayData && yesterdayData.items) || []),
    tomorrowSaved: !!(tomorrowOrder && tomorrowOrder.length),
    juicesTotal, juicesCounted, attIn, attOut, inotes,
    checklistComplete, checklistPercent
  };
}



// ---- خطوات اليوم: نفس القائمة للموظف (فرعه) وللمالك (كل فرع شغّال) ----
// كل خطوة: حالتها باختصار (✓ / رقم / لسا) وبتفتح شاشتها لما تنكبس
function dayStepsFor(s) {
  const steps = [];
  const fraction = (done, total) => (total > 0 ? `${done}/${total}` : "—");
  const state = (done, total) => (total > 0 && done >= total ? "done" : done > 0 ? "partial" : "todo");

  if (tabAllowed("attendance") && !(typeof isAttendanceOffBranch === "function" && isAttendanceOffBranch(s.branch))) {
    steps.push({ tab: "attendance", icon: "🕘", title: "الحضور والانصراف",
      state: s.attIn > 0 && s.attOut >= s.attIn ? "done" : s.attIn > 0 ? "partial" : "todo",
      note: s.attIn > 0 ? `${s.attIn} حضور · ${s.attOut} انصراف` : "باقي" });
  }
  steps.push({ tab: "receiving", icon: "📦", title: "استلام الصبح", state: state(s.touched, s.total), note: fraction(s.touched, s.total) });
  if (tabAllowed("opening") && !(typeof isPhotoOffBranch === "function" && isPhotoOffBranch(s.branch))) {
    const r = s.photoRound;
    if (r) {
      steps.push({ tab: "opening", icon: "📷", title: `صور التوثيق — الجولة ${r.n}${r.missed && r.missed.length ? ` (الجولة ${r.missed.join(" و")} ناقصة)` : ""}`,
        state: r.complete ? "done" : r.done > 0 ? "partial" : "todo", note: `${r.done}/${r.total}` });
    } else {
      steps.push({ tab: "opening", icon: "📷", title: "صور التوثيق", state: s.photosCount > 0 ? "done" : "todo", note: s.photosCount > 0 ? `${s.photosCount} صورة` : "باقي" });
    }
  }
  steps.push({ tab: "remaining", icon: "📊", title: "جرد المتبقي", state: state(s.remainingCounted, s.remainingTotal), note: fraction(s.remainingCounted, s.remainingTotal) });
  // جرد الثلاجة (بروتين بار ومشروبات) — عبداللطيف جميل والروضة
  if ((s.branch === "عبداللطيف جميل" || s.branch === "الروضة") && tabAllowed("juices") && s.juicesTotal > 0) {
    steps.push({ tab: "juices", icon: "🧊", title: "جرد الثلاجة", state: state(s.juicesCounted, s.juicesTotal), note: fraction(s.juicesCounted, s.juicesTotal) });
  }
  if (tabAllowed("itemnotes")) {
    const n = s.inotes || {};
    steps.push({ tab: "itemnotes", icon: "📝", title: "ملاحظات الأصناف", state: n.saved ? "done" : "todo",
      note: n.saved ? (n.issues ? `${n.issues} ملاحظة` : "تم") : "باقي" });
  }
  if (tabAllowed("tomorrow")) {
    steps.push({ tab: "tomorrow", icon: "📝", title: "طلبية الغد", state: s.tomorrowSaved ? "done" : "todo", note: s.tomorrowSaved ? "تم" : "باقي" });
  }
  if (tabAllowed("custody")) {
    steps.push({ tab: "custody", icon: "💰", title: "العهدة والمصروفات", state: s.custodyClosed ? "done" : s.custodyOpened ? "partial" : "todo",
      note: s.custodyClosed ? "تقفّلت" : s.custodyOpened ? "باقي الإغلاق" : "باقي" });
  }
  return steps;
}

function stepRowHtml(step, branch, isNext) {
  const label = step.state === "done" ? "✓ تم" : step.note === "باقي" ? "باقي" : step.note;
  const owner = taskOwner(branch, step.tab);
  return `
    <button type="button" class="day-step ${step.state}${isNext ? " next" : ""}" data-tab="${step.tab}" data-branch="${branch}">
      <span class="day-step-icon">${step.icon}</span>
      <span class="day-step-title">${step.title}${owner ? `<small class="day-step-owner">👤 ${escHtml(owner)}</small>` : ""}</span>
      <span class="day-step-status">${label}</span>
      <span class="day-step-go">‹</span>
    </button>`;
}

function stepsCardHtml(s, showBranchName) {
  const steps = dayStepsFor(s);
  const nextIndex = steps.findIndex(st => st.state !== "done");
  const doneCount = steps.filter(st => st.state === "done").length;
  return `
    <div class="day-steps-card">
      <div class="day-steps-head">
        <span class="day-steps-branch">${showBranchName ? "🏪 " + s.branch : "خطوات اليوم"}</span>
        <span class="day-steps-count">${doneCount}/${steps.length}</span>
      </div>
      ${steps.map((st, i) => stepRowHtml(st, s.branch, i === nextIndex)).join("")}
    </div>`;
}

// ---- المطبخ المركزي: مو فرع مبيعات — بطاقة لحالها (المسؤول، الموظفين، ومهامهم لما تنضاف) ----
// من الإعدادات: central_kitchen = {"name","lead","staff":[...],"tasks":[...]}
function centralKitchen() {
  const raw = typeof currentSettings !== "undefined" && currentSettings.central_kitchen;
  if (!raw) return null;
  try { const k = typeof raw === "string" ? JSON.parse(raw) : raw; return k && k.name ? k : null; } catch (e) { return null; }
}

// حالة مهام فريق الشيف لليوم: الحضور، طباعة طلبية الفروع، وتسجيل الإنتاج
async function loadKitchenStatus(k, day) {
  const st = { noCooking: new Date(day+"T12:00:00Z").getUTCDay()===5, attIn: 0, attOut: 0, prod: { total: 0, done: 0, printedAt: null } };
  try {
    const att = (await SupaEngine.getAttendance(day===todayStr()?ktShiftDate():day, k.name)) || [];
    st.attIn = att.filter(r => r.kind === "in").length; st.attOut = att.filter(r => r.kind === "out").length;
  } catch (e) {}
  // الإنتاج والطباعة على طلبية الليلة: بعد الضهر طلبية بكرا
  const prodDay = day === todayStr() && typeof prodDefaultDate === "function" ? prodDefaultDate() : day;
  st.noCooking = new Date(prodDay+"T12:00:00Z").getUTCDay()===5;
  try { if (typeof productionStatus === "function") st.prod = await productionStatus(prodDay); } catch (e) {}
  try { if (typeof leftoverStatus === "function") st.left = await leftoverStatus(addDaysStr(prodDay, -1)); } catch (e) {}
  try {
    const rows = typeof SupaEngine.getItemNotes === "function" ? await SupaEngine.getItemNotes(day, null) : [];
    st.notes = { branches: rows.length, issues: rows.reduce((t, r) => t + (typeof inoteIssues === "function" ? inoteIssues(r) : 0), 0) };
  } catch (e) {}
  return st;
}

function kitchenReadySummary(left) {
  if (!left?.rawdah?.length || !["chef","owner"].includes(Auth.role())) return "";
  return `<details class="item-card" style="margin:8px 0" open>
    <summary style="font-weight:700">جرد الروضة · <bdi>${escHtml(left.date)}</bdi> · ${left.rawdah.length} أصناف</summary>
    ${left.rawdah.map(x=>`<div style="display:flex;gap:5px;justify-content:space-between;flex-wrap:wrap;padding:7px 0;border-bottom:1px solid #ddd">
      <span>${escHtml(x.name)} · ${prodFmt(x.qty)} ${escHtml(x.unit)}</span>
      <small>${x.confirmed===null?"بانتظار التأكيد":(x.confirmed!==x.qty?"استُلم "+prodFmt(x.confirmed)+" "+escHtml(x.unit)+" · ":"")+(x.reuse?"للتشغيل "+prodFmt(x.reuse)+" "+escHtml(x.unit):"استلام فقط")}</small>
    </div>`).join("")}
  </details>`;
}

function kitchenCardHtml(k, st) {
  const staff = Array.isArray(k.staff) ? k.staff.filter(Boolean) : [];
  st = st || { attIn: 0, attOut: 0, prod: { total: 0, done: 0 } };
  const p = st.prod || {};
  const team = "فريق الشيف";
  const steps = [];
  if (tabAllowed("attendance")) steps.push({ tab: "attendance", icon: "🕘", title: "الحضور والانصراف", extra: `data-att-place="${escHtml(k.name)}"`,
    state: st.attIn > 0 && st.attOut >= st.attIn ? "done" : st.attIn > 0 ? "partial" : "todo",
    note: st.attIn > 0 ? `${st.attIn} حضور · ${st.attOut} انصراف` : "باقي" });
  if (tabAllowed("leftovers")) {
    const lf = st.left || { total: 0, done: 0 };
    steps.push({ tab: "leftovers", icon: "♻️", title: "المستلم المتبقي", extra: "",
      state: !st.left || lf.pending ? "todo" : lf.total > 0 && lf.done >= lf.total ? "done" : lf.done > 0 ? "partial" : lf.total ? "todo" : "done",
      note: !st.left ? "تحقق من الجرد" : lf.pending ? Handover.waiting : lf.total ? `${lf.done}/${lf.total}` : "ما في متبقي" });
  }
  if (tabAllowed("report") || tabAllowed("production")) steps.push({ tab: tabAllowed("report") ? "report" : "production", icon: "🖨", title: "طباعة طلبية الفروع", extra: `data-chef-print="1"`,
    state: p.printedAt ? "done" : "todo", note: p.printedAt ? "تم" : "باقي" });
  if (!st.noCooking && tabAllowed("production")) steps.push({ tab: "production", icon: "🏭", title: "تسجيل الإنتاج ومطابقته مع الطلبية", extra: "",
    state: p.total > 0 && p.done >= p.total ? "done" : p.done > 0 ? "partial" : "todo",
    note: p.total > 0 ? `${p.done}/${p.total}` : "—" });
  if (tabAllowed("itemnotes")) {
    const n = st.notes || { branches: 0, issues: 0 }, total = branchList().length;
    steps.push({ tab: "itemnotes", icon: "📝", title: "متابعة ملاحظات الفروع على الأصناف", extra: `data-inote-all="1"`,
      state: n.branches >= total ? "done" : n.branches > 0 ? "partial" : "todo",
      note: n.branches ? `${n.branches}/${total} فروع${n.issues ? ` · ${n.issues} ملاحظة` : ""}` : "باقي" });
  }
  const next = steps.findIndex(x => x.state !== "done");
  return `
    <div class="day-steps-card kitchen-card">
      <div class="day-steps-head">
        <span class="day-steps-branch">🍳 ${escHtml(k.name)}</span>
        <span class="day-steps-count">${steps.filter(x => x.state === "done").length}/${steps.length}</span>
      </div>
      ${st.noCooking ? '<div class="kitchen-line">الجمعة يوم بلا طبخ، ولا يلزم تسجيل إنتاج.</div>' : ""}
      ${k.lead ? `<div class="kitchen-line">👨‍🍳 المسؤول: <b>${escHtml(k.lead)}</b></div>` : ""}
      ${staff.length ? `<div class="kitchen-line">👥 ${staff.map(x => escHtml(x)).join(" · ")}</div>` : ""}
      ${steps.map((x, i) => {
        const label = x.state === "done" ? "✓ تم" : x.note;
        return `<button type="button" class="day-step ${x.state}${i === next ? " next" : ""}" data-tab="${x.tab}" ${x.extra}>
          <span class="day-step-icon">${x.icon}</span>
          <span class="day-step-title">${x.title}<small class="day-step-owner">👤 ${escHtml(taskOwner(k.name, x.tab) || team)}</small></span>
          <span class="day-step-status">${label}</span>
          <span class="day-step-go">‹</span>
        </button>${x.tab==="leftovers"?kitchenReadySummary(st.left):""}`;
      }).join("")}
    </div>`;
}

async function renderDashboard() {
  const view = document.getElementById("dashboardView");
  if (!view.children.length) {
    view.innerHTML = '<div class="loader">جاري تحميل الرئيسية…</div>';
  }

  await Items.load();
  // الموظف: فرعه الشغّال. المالك: كل الفروع (الشغّالة أول) ببطاقات بتنسحب
  const working = workingBranchList();
  const branches = Auth.isBranchStaff() ? working : [...working, ...allowedBranchList().filter(b => !working.includes(b))];
  const today = dashDay();
  const isPast = today < todayStr();
  const dash = await Sync.get("getDashboard", { date: today }, "dashboard:" + today, (fresh) => applyDashboardPayload(fresh));
  applyDashboardPayload(dash);
  const statuses = await Promise.all(branches.map(b => loadBranchStatus(b, dash)));

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "صباح الخير" : "مساء الخير";
  const name = (Auth.getEmployee() || {}).name || "";
  const dateLabel = new Date(today + "T12:00:00Z").toLocaleDateString(phLocale(), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const dayWord = today === todayStr() ? "اليوم" : today === addDaysStr(todayStr(), -1) ? "أمس" : "";
  const dayBar = `
    <div class="home-daybar">
      <button type="button" class="home-day-arrow" data-dash-shift="-1" aria-label="اليوم السابق">→</button>
      <div class="home-day-chips">
        <button type="button" class="home-day-chip${dayWord === "أمس" ? " active" : ""}" data-dash-go="${addDaysStr(todayStr(), -1)}">أمس</button>
        <button type="button" class="home-day-chip${dayWord === "اليوم" ? " active" : ""}" data-dash-go="">اليوم</button>
      </div>
      <button type="button" class="home-day-arrow" data-dash-shift="1" aria-label="اليوم التالي" ${isPast ? "" : "disabled"}>←</button>
    </div>
    ${isPast ? `<div class="home-past-note">📅 مهام يوم ${dateLabel} — اضغط على أي مهمة تفتحها على نفس اليوم</div>` : ""}`;

  if (typeof currentSettings !== "undefined" && !Object.keys(currentSettings).length && typeof loadSettings === "function") { try { await loadSettings(); } catch (e) {} }
  const kitchen = centralKitchen();
  const kitchenSt = kitchen ? await loadKitchenStatus(kitchen, today) : null;
  // الشيف تبع المطبخ المركزي: كرت المطبخ أول شي بالرئيسية
  const chefFirst = !!kitchen && Auth.role() === "chef";
  if (Auth.role() === "kitchen") {
    view.innerHTML = `
      <div class="home-hello">${greeting}، ${escHtml(name)} 👋</div>
      <div class="home-sub">${dateLabel}</div>
      ${kitchen ? kitchenCardHtml(kitchen, kitchenSt) : ""}
      <div id="purAlertsCard"></div>
      <div id="shiftNotesCard"></div>
      <button type="button" class="home-help-link" data-tab="assistant">💬 عندك سؤال؟ اسأل المساعد</button>
    `;
  } else if (Auth.isBranchStaff()) {
    const activeBranch = Branch.get() || branches[0] || "";
    const s = statuses.find(x => x.branch === activeBranch) || statuses[0];
    const steps = s ? dayStepsFor(s) : [];
    const next = steps.find(st => st.state !== "done");
    view.innerHTML = `
      <div class="home-hello">${greeting}، ${name} 👋</div>
      <div class="home-sub">${dateLabel} · ${activeBranch}</div>
      ${dayBar}
      ${next ? `
        <button type="button" class="home-next" data-tab="${next.tab}" data-branch="${s.branch}">
          <span class="home-next-label">الخطوة الجاية</span>
          <span class="home-next-title">${next.icon} ${next.title}</span>
        </button>` : `<div class="home-all-done">✅ خلّصت كل خطوات اليوم. يعطيك العافية!</div>`}
      ${s ? stepsCardHtml(s, false) : ""}
      <div id="shiftNotesCard"></div>
      ${tabAllowed("custody") ? `<button type="button" class="home-scan" data-tab="custody" data-branch="${s ? s.branch : ""}" data-scan="1">📷 سكان فاتورة مصروف / مشتريات</button>` : ""}
      <div id="pushCardHome" class="push-card-slot"></div>
      <button type="button" class="home-help-link" data-tab="help">📘 أول مرة؟ شوف طريقة الاستخدام</button>
      <button type="button" class="home-help-link" data-tab="assistant">💬 عندك سؤال؟ اسأل المساعد</button>
    `;
  } else {
    let flagged = [];
    if (Auth.canSeeReports()) {
      const monthStart = today.slice(0, 7) + "-01";
      const flaggedData = await Sync.get("getFlaggedItems", { start: monthStart, end: today }, "flagged:" + monthStart + ":" + today);
      flagged = (flaggedData || []).filter(t => t.returnPct > 0);
    }
    view.innerHTML = `
      <div class="home-hello">${greeting}، ${name}</div>
      ${Auth.role()==="chef" && !isPast ? ChefFlow.home() : ""}
      <div class="home-sub">${Auth.role()==="chef" ? "متابعة الفروع · " : ""}${dateLabel}</div>
      ${dayBar}
      <div class="home-swiper" id="homeSwiper">
        ${chefFirst ? `<div class="home-slide">${kitchenCardHtml(kitchen, kitchenSt)}</div>` : ""}
        ${statuses.map(s => `<div class="home-slide">${stepsCardHtml(s, true)}${typeof homeDaySummaryAllowed === "function" && homeDaySummaryAllowed() ? `<div class="home-daysum" data-daysum="${escHtml(s.branch)}"></div>` : ""}</div>`).join("")}
        ${kitchen && !chefFirst ? `<div class="home-slide">${kitchenCardHtml(kitchen, kitchenSt)}</div>` : ""}
      </div>
      ${statuses.length + (kitchen ? 1 : 0) > 1 ? `<div class="home-dots">${(chefFirst ? [kitchen.name, ...statuses.map(s => s.branch)] : [...statuses.map(s => s.branch), ...(kitchen ? [kitchen.name] : [])]).map((b, i) => `<button type="button" class="home-dot${i ? "" : " active"}" data-slide="${i}" aria-label="${escHtml(b)}"></button>`).join("")}</div>` : ""}
      ${flagged.length ? `<button type="button" class="home-flag" data-tab="report">⚠ ${flagged.length} صنف إرجاعه مرتفع هالشهر ‹</button>` : ""}
      ${tabAllowed("custody") && !Auth.isReadOnly() ? `<button type="button" class="home-scan" data-tab="custody" data-scan="1">📷 سكان فاتورة مصروف / مشتريات</button>` : ""}
      ${Auth.isReadOnly() ? `<div class="home-past-note">👁 حساب المحاسب: تقدر تشوف كل البيانات والتقارير، بدون تعديل.</div>` : ""}
      <div id="purAlertsCard"></div>
      <div id="shiftNotesCard"></div>
      <div id="complianceCard"></div>
      <div id="monthAlertsCard"></div>
      <div id="pushCardHome" class="push-card-slot"></div>
    `;
    if ((Auth.isOwner && Auth.isOwner()) || (Auth.isReadOnly && Auth.isReadOnly())) renderMonthAlerts(today);
  }

  if (Auth.role()==="chef" && !isPast) ChefFlow.mount();
  if (typeof fillHomeDaySummaries === "function") fillHomeDaySummaries(today);
  renderPurchaseAlertsCard();
  window.PHReview?.mount();
  if (typeof renderShiftNotesCard === "function") renderShiftNotesCard();
  if (typeof renderComplianceCard === "function") renderComplianceCard();
  const swiper = document.getElementById("homeSwiper");
  if (swiper) {
    const dots = view.querySelectorAll(".home-dot");
    const slides = swiper.querySelectorAll(".home-slide");
    swiper.addEventListener("scroll", () => {
      const w = swiper.clientWidth;
      const i = Math.round(Math.abs(swiper.scrollLeft) / (slides[0] ? slides[0].offsetWidth + 12 : w));
      dots.forEach((d, k) => d.classList.toggle("active", k === i));
    }, { passive: true });
    dots.forEach(d => d.addEventListener("click", () => slides[Number(d.dataset.slide)].scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" })));
  }

  view.querySelectorAll("[data-dash-go]").forEach(btn => btn.addEventListener("click", () => {
    dashboardDate = btn.dataset.dashGo;
    renderDashboard();
  }));
  view.querySelectorAll("[data-dash-shift]").forEach(btn => btn.addEventListener("click", () => {
    const next = addDaysStr(dashDay(), Number(btn.dataset.dashShift));
    dashboardDate = next >= todayStr() ? "" : next;
    renderDashboard();
  }));

  view.querySelectorAll("[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.dataset.chefPrint && typeof openChefReportFor === "function" && tabAllowed("report")) { openChefReportFor(dashDay() === todayStr() && typeof prodDefaultDate === "function" ? prodDefaultDate() : dashDay(), ""); return; }
      if (btn.dataset.attPlace && typeof attPlace !== "undefined") attPlace = btn.dataset.attPlace;
      if (typeof inoteBranch !== "undefined") inoteBranch = btn.dataset.inoteAll ? "__all" : (btn.dataset.branch || inoteBranch);
      if (btn.dataset.branch) Branch.set(btn.dataset.branch);
      // مهمة من يوم فات: الشاشة تنفتح على نفس اليوم
      if (btn.classList.contains("day-step") || btn.classList.contains("home-next")) openScreensOnDay(dashDay());
      if (btn.dataset.scan && typeof custodyScanRequested !== "undefined") custodyScanRequested = true;
      setActiveTab(btn.dataset.tab);
    });
  });
  if (typeof mountPushCard === "function") mountPushCard(document.getElementById("pushCardHome"), { compact: true });
}

function openScreensOnDay(day) {
  const setInput = (id, v) => { const el = document.getElementById(id); if (el) { el.value = v; if (el._phRefresh) el._phRefresh(); } };
  currentReceivingDate = day; setInput("receivingDateInput", day);
  currentRemainingDate = day; setInput("remainingDateInput", day);
  if (typeof currentCustodyDate !== "undefined") { currentCustodyDate = day; setInput("custodyDateInput", day); }
  const past = day !== todayStr();
  if (typeof attDate !== "undefined") { attDate = day; attDatePicked = past; }
  if (typeof prodDate !== "undefined") { prodDate = past ? day : prodDefaultDate(); prodDatePicked = past; }
  if (typeof inoteDate !== "undefined") { inoteDate = day; inoteDatePicked = past; }
  if (typeof leftDate !== "undefined") { leftDate = addDaysStr(past ? day : prodDefaultDate(), -1); leftDatePicked = past; }
  if (typeof currentOpeningDate !== "undefined") { currentOpeningDate = day; setInput("openingDateInput", day); }
  // طلبية الغد = اليوم اللي بعد يوم الرئيسية
  if (typeof currentTomorrowDate !== "undefined") { currentTomorrowDate = addDaysStr(day, 1); setInput("tomorrowDateInput", currentTomorrowDate); }
}

// ==================== تنبيهات الشهر (للمالك) ====================
// عجز/زيادة الدجاج واللحم والبحري من أول الشهر لكل فرع (المستلم − المباع − الهدر مقارنة بالمتبقي)
// + فروقات الكاش والأيام اللي لم تُغلق فيها العهدة. الحساب كله بالداتابيس.
async function renderMonthAlerts(today) {
  const el = document.getElementById("monthAlertsCard");
  if (!el || typeof SupaEngine === "undefined" || !SupaEngine.rpc) return;
  let data;
  try { data = await SupaEngine.rpc("owner_month_alerts", { p_start: today.slice(0, 7) + "-01", p_end: today }); }
  catch (e) { return; }
  const meals = (g) => (Math.abs(g) / MEAL_WEIGHT_G).toFixed(1).replace(/\.0$/, "");
  const kg = (g) => (Math.abs(g) / 1000).toFixed(1).replace(/\.0$/, "");
  const lines = [];
  (data.categories || []).forEach(c => {
    if (c.variance_g !== null && c.variance_g <= -MEAL_WEIGHT_G) {
      lines.push(`<li class="bad">🔻 ${c.branch} · ${c.category}: عجز <b>${kg(c.variance_g)} كجم</b> (${meals(c.variance_g)} وجبة) خلال ${c.counted_days} يوم</li>`);
    } else if (c.variance_g !== null && c.variance_g >= MEAL_WEIGHT_G * 3) {
      lines.push(`<li>🔺 ${c.branch} · ${c.category}: زيادة ${kg(c.variance_g)} كجم — تأكد من الجرد</li>`);
    }
    if (c.missing_days > 0) lines.push(`<li>📝 ${c.branch} · ${c.category}: ${c.missing_days} يوم بدون جرد متبقي</li>`);
  });
  (data.cash || []).forEach(c => {
    if (c.open_days > 0) lines.push(`<li>💵 ${c.branch}: ${c.open_days} يوم لم تُغلق العهدة</li>`);
    if (c.big_diff_days > 0 || Math.abs(c.cash_diff) >= 20) lines.push(`<li class="${c.cash_diff < 0 ? "bad" : ""}">💵 ${c.branch}: فرق الكاش ${c.cash_diff < 0 ? "عجز" : "زيادة"} <b>${Math.abs(c.cash_diff).toFixed(2)} ر.س</b>${c.big_diff_days ? ` · ${c.big_diff_days} يوم فيها فرق كبير` : ""}</li>`);
  });
  el.innerHTML = lines.length
    ? `<div class="month-alerts"><div class="month-alerts-title">⚠ تنبيهات الشهر</div><ul>${lines.join("")}</ul></div>`
    : `<div class="month-alerts ok">✅ ما فيه تنبيهات هذا الشهر</div>`;
}

// كرت «طلبات المشتريات» بالرئيسية: المالك يشوف اللي بانتظار الشراء، والمستلمين يشوفوا اللي بالطريق
async function renderPurchaseAlertsCard() {
  const box = document.getElementById("purAlertsCard");
  if (!box || typeof tabAllowed !== "function" || !tabAllowed("purorder") || typeof poCanReceive !== "function") return;
  try {
    const list = (await SupaEngine.getPurchaseRequests()) || [];
    const open = list.filter(r => r.status === "open"), onway = list.filter(r => r.status === "done" || r.status === "partial");
    const showOpen = Auth.isOwner() || Auth.isReadOnly(), showWay = poCanReceive() || Auth.isReadOnly();
    const rows = [];
    if (showOpen && open.length) rows.push(`<button type="button" class="home-flag" data-tab="purorder">🛒 ${typeof poL === "function" ? poL(`${open.length} طلب مشتريات بانتظار الشراء`, `${open.length}টা কেনাকাটার অর্ডার কেনার অপেক্ষায়`) : `${open.length} طلب مشتريات بانتظار الشراء`} ‹</button>`);
    if (showWay && onway.length) rows.push(`<button type="button" class="home-flag" data-tab="purorder">📦 ${typeof poL === "function" ? poL(`${onway.length} طلب مشتريات بالطريق/استلام جزئي — بانتظار الاستلام`, `${onway.length}টা কেনাকাটার অর্ডার আসছে/আংশিক এসেছে — বুঝে নিতে হবে`) : `${onway.length} طلب مشتريات بالطريق/استلام جزئي — بانتظار الاستلام`} ‹</button>`);
    if (!rows.length) return;
    box.innerHTML = rows.join("");
    box.querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => { if (typeof poMode !== "undefined") { poMode = "list"; poOpenId = null; } setActiveTab("purorder"); }));
  } catch (e) { /* الكرت اختياري */ }
}

function initDashboardTab() {
  renderDashboard();
}
