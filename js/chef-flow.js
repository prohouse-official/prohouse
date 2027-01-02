// Read-only guide. A step opens an existing form, never submits or marks it complete.
const ChefFlow = (() => {
  const steps = [
    ["attendance","تسجيل الحضور","بعد إغلاق الروضة ومرور منتصف الليل، تأكد من اختيار المطبخ المركزي وسجّل حضورك."],
    ["ktasks","توزيع المهام","راجع مهام كل فرد في المطبخ. علّم على المهمة بعد تنفيذها فقط."],
    ["production","المتبل قبل الطبخ","زِن المتبل النيّ قبل أي إضافة أو طبخ. اطرح وزن الوعاء وسجّل الوزن بالكيلو ووقت القياس الفعلي.","kd-mar"],
    ["leftovers","استلام المتبقي","بعد اعتماد جرد الروضة، طابق كل صنف بالميزان وحدّد ما يصلح للتشغيل. احفظ الاستلام قبل حساب المطلوب."],
    ["production","مراجعة الطلبية","راجع المطلوب لكل صنف بعد خصم المتبقي المعتمد. لا تطرحه مرة ثانية. أجّل تعبئة حصص الفروع إلى وقت التوزيع.","kd-branch"],
    ["production","الصرف وعينة التنظيف","افتح القسم أو ابحث عن الصنف. اكتب إجمالي ما سحبته واختر «مراجعة الصرف» ثم «اعتماد الصرف». لعينة الأسبوع افتح الصنف من سجل اليوم وزِن نفس الدفعة قبل التنظيف وبعده.","kd-tab"],
    ["production","وزن الإنتاج","زِن كل طبخة لوحدها قبل التوزيع. اكتب الجاهز الجديد بالجرام فوق حصص الفروع. تقدر تحفظ الأوزان الآن وتكمل الحصص بعدين.","kd-branch"],
    ["production","توزيع الحصص","تحت كل طبخة، اكتب حصة كل فرع بالوحدة الظاهرة. راجع المتبقي واضغط «حفظ الإنتاج». الموقع يجمع أوزان الدجاج تلقائيًا. في سجل الصدور اضغط «استخدم إجمالي الطبخات» وراجع الهدر قبل التحديث.","kd-branch"],
    ["salads","تجهيز السلطات","راجع التاريخ والفرع، وسجّل الجاهز والناقص من المكونات المطلوبة لكل فرع ثم احفظ القائمة."],
    ["purorder","طلب النواقص","عند الحاجة، راجع الموجود والطلبات السابقة ثم اكتب الكمية المطلوبة ووحدتها. إذا ما عندك نقص انتقل للخطوة التالية."],
    ["production","تسليم المتبل","زِن كل المتبل النيّ المتروك للطلبات، بما فيه الباقي السابق. تأكد أن الشاشة تعرض وزن التسليم قبل الحفظ.","kd-mar"],
    ["ktasks","مراجعة الوردية","راجع إنجاز المهام وحفظ الصرف والجاهز والهدر وتوزيع الحصص ووزن التسليم. ارجع لأي خطوة ناقصة من دليل الوردية."],
    ["attendance","تسجيل الانصراف","اختر المطبخ المركزي وسجّل الانصراف عند المغادرة. تأكد من ظهور التسجيل قبل الخروج."]
  ];
  const chef = () => Auth.role() === "chef";
  const byId = id => document.getElementById(id);
  const available = () => steps.map((_, i) => i).filter(i => tabAllowed(steps[i][0]));
  const dateText = s => new Date(s+"T12:00:00Z").toLocaleDateString("ar-SA-u-ca-gregory", {weekday:"short", day:"numeric", month:"short", timeZone:"Asia/Riyadh"});
  let current = -1, requested = -1, turn = 0;
  function home() {
    if (!chef() || (typeof dashboardDate !== "undefined" && dashboardDate && dashboardDate !== todayStr())) return "";
    const list = available(), day = prodDefaultDate();
    const phases = [["بعد منتصف الليل",0,4],["الطبخ والتوزيع",4,8],["قبل المغادرة",8,steps.length]];
    return `<section class="cf-card" id="cf-home" lang="ar" dir="rtl" aria-label="دليل وردية الشيف">
      <div class="cf-heading"><strong>خطوات الوردية</strong><small>طلبية ${dateText(day)}</small></div>
      ${new Date(day+"T12:00:00Z").getUTCDay()===5 ? '<p class="cf-friday">الجمعة بلا طبخ. لا تسجّل إنتاجًا أو أصفارًا.</p>' : ""}
      <div class="cf-gate"><span role="status">جاري التحقق من جرد الروضة…</span><button type="button" data-cf-refresh>تحديث</button></div>
      ${phases.map(([heading,start,end]) => `<h3>${heading}</h3><div class="cf-links">${list.filter(i => i>=start && i<end).map(i => `<button type="button" data-cf-step="${i}"><b>${list.indexOf(i)+1}</b>${steps[i][1]}</button>`).join("")}</div>`).join("")}
    </section>`;
  }

  async function refresh(box) {
    const day = Handover.closeDay(), id = String(Date.now()) + "-" + (++turn);
    box.dataset.check = id;
    const label = box.querySelector('[role="status"]');
    let result;
    try { result = await Handover.status(day); } catch (_) { result = null; }
    if (!box.isConnected || box.dataset.check !== id || !chef()) return;
    const ready = result?.approved === true;
    box.classList.toggle("cf-ready",ready);
    label.textContent = "جرد الروضة · " + dateText(day) + " — " + (ready ? "معتمد وجاهز للاستلام" :
      result ? "بانتظار الاعتماد. ابدأ التحضير المستقل عن الجرد." : "تعذر التحقق. أعد المحاولة قبل اعتماد الكميات.");
  }

  document.addEventListener("ph-handover", () => {
    if (!chef()) return;
    const box = byId("cf-guide")?.querySelector(".cf-gate");
    if (box) refresh(box);
  });

  function mount() {
    const root = byId("cf-home");
    if (!chef() || !root) return;
    const box = root.querySelector(".cf-gate");
    root.onclick = e => {
      const btn = e.target.closest("button");
      if (!btn) return;
      if (btn.hasAttribute("data-cf-refresh")) refresh(box);
      else if (btn.dataset.cfStep != null) go(Number(btn.dataset.cfStep));
    };
    refresh(box);
  }

  function pending(tab) {
    const view = byId(tab+"View");
    if (!view) return false;
    if (tab==="attendance") return !!view.querySelector("#attSave");
    if (tab==="salads" && typeof saladDraft !== "undefined" && JSON.stringify(saladDraft)!==JSON.stringify(saladCheck?.items || {})) return true;
    if (view.querySelector('.left-item[data-changed="1"]')) return true;
    const fields = "#kd-form input, #mar-form input, .prod-input, .prod-cooked, #saladMissingInput, .po-in, #poRecNote, .po-note, .po-cname";
    return Array.from(view.querySelectorAll(fields)).some(x => x.value !== x.defaultValue);
  }
  // The form controllers replace their fields after a successful save.
  async function go(index) {
    if (!chef()) return;
    const target = steps[index], tab = target?.[0] || "dashboard";
    if (!tabAllowed(tab)) return;
    const before = current;
    if (before >= 0) {
      const active = steps[before][0];
      const view = byId(active+"View");
      if (document.querySelector('#kd-body[aria-busy="true"]') || view?.querySelector("#prodSaveBtn:disabled,#leftSaveBtn:disabled,#saladSaveBtn:disabled,#attSave:disabled,#poSubmit:disabled,#kd-form:disabled #kd-save,#mar-form:disabled #mar-save")) {
        showToast("انتظر انتهاء الحفظ أولًا."); return;
      }
      if (before===5 && view?.querySelector("#kd-sheet .is-bar:not([hidden])") &&
          !await phConfirm("عندك مسودة صرف ما اعتمدتها. تقدر ترجع لها من «تسجيل الصرف» على نفس الجهاز.", {ok:"متابعة بدون اعتماد",cancel:"الرجوع للمسودة"})) return;
      if (!(steps[before][3]==="kd-branch" && target?.[3]==="kd-branch") && pending(active) && !await phConfirm("قد توجد تعديلات غير محفوظة. الانتقال لا يحفظها. هل تريد المتابعة؟", {ok:"انتقال",cancel:"الرجوع للحفظ"})) return;
      if (current !== before || !chef()) return;
    }
    const sameProduction = tab==="production" && before>=0 && steps[before][0]===tab;
    // A new guided visit targets this shift, not a previously inspected historical date.
    if (tab==="attendance" && typeof ATT_KITCHEN !== "undefined" && attPlaces().includes(ATT_KITCHEN)) {
      attPlace = ATT_KITCHEN;
      attDatePicked = false;
    }
    if (tab==="ktasks" && typeof ktShiftDate==="function") ktDate=ktShiftDate();
    if (tab==="leftovers" && typeof leftDatePicked !== "undefined") leftDatePicked = false;
    if (tab==="production" && !sameProduction && typeof prodDatePicked !== "undefined") prodDatePicked = false;
    if (tab==="salads" && typeof saladDate !== "undefined") saladDate = prodDefaultDate();
    requested = index;
    // Adjacent production steps share the form. Keep the current item and its fields.
    if (sameProduction) onTab(tab);
    else setActiveTab(tab);
    window.scrollTo(0,0);
  }

  function onTab(tab) {
    byId("cf-guide")?.remove();
    const index = requested;
    requested = current = -1;
    const target = steps[index], view = byId(tab+"View");
    if (!chef() || !view || !target || target[0]!==tab) return;
    const list = available(), at = list.indexOf(index);
    if (at<0) return;
    current = index;
    if (target[3]) {
      const mode = byId(target[3]);
      if (mode && mode.getAttribute("aria-pressed")!=="true") mode.click();
    }
    if(target[3]==="kd-tab" && typeof KitchenDay!=="undefined") KitchenDay.showPanel(index===6?"saved":"issue");
    const panel = document.createElement("section");
    panel.id="cf-guide"; panel.className="cf-card"; panel.lang="ar"; panel.dir="rtl";
    panel.innerHTML=`<div class="cf-heading"><strong>${target[1]}</strong><small>خطوة ${at+1} من ${list.length}</small></div>
      <p>${target[2]}</p>
      ${index===3 || index===4 ? '<div class="cf-gate"><span role="status">جاري التحقق من الجرد…</span><button type="button" data-cf-refresh>تحديث</button></div>' : ""}
      <nav aria-label="تنقل بين خطوات الوردية">
        ${at>0 ? '<button type="button" data-cf-step="'+list[at-1]+'">السابق</button>' : ""}
        <button type="button" data-cf-step="-1">كل الخطوات</button>
        ${at+1<list.length ? '<button type="button" class="cf-next" data-cf-step="'+list[at+1]+'">التالي ←</button>' : ""}
      </nav>`;
    view.before(panel);
    const box = panel.querySelector(".cf-gate");
    if (box) refresh(box);
    panel.onclick = e => {
      const button=e.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-cf-refresh")) refresh(box);
      else go(Number(button.dataset.cfStep));
    };
  }
  return { home, mount, onTab };
})();
