// ==================== طريقة الاستخدام (مختصر ومصوّر) ====================
// خطوات قليلة وكلام قليل. كل خطوة مربوطة بشاشة وبتظهر بس للي عنده صلاحية عليها.
const HELP_BASICS = {
  icon: "✅", title: "قبل ما تبدأ",
  lines: [
    "📅 تأكد من التاريخ فوق الشاشة — لازم يكون «اليوم». غلط؟ اضغط «اليوم».",
    ["🏪 تأكد إن الفرع صح.", "00-date", 259],
    ["➕ وصلك صنف غير موجود بالقائمة؟ انزل لآخر القسم واضغط «➕ إضافة صنف».", "00-add", 86],
    "💾 بالأخير دائماً اضغط «حفظ»."
  ]
};
const HELP_SECTIONS = [
  { tab: "receiving", icon: "📦", title: "الصبح: الاستلام", img: "05-receiving-item",
    lines: ["وزّن كل صنف واكتب الرقم بالجرام.", "زيادة عن الطلب؟ اكتب الرقم عادي — يطلع «زائد».", "ما وصل؟ اضغط «لم يصل». بالأخير «💾 حفظ»."] },
  { tab: "opening", icon: "📷", title: "التوثيق بالصور", img: "07-docs",
    lines: ["3 مرات باليوم: صوّر كل منطقة.", "بالأخير اضغط «✓ اعتماد»."] },
  { tab: "remaining", icon: "🌙", title: "آخر الدوام: المتبقي", img: "09-remaining-item",
    lines: ["وزّن اللي باقي واكتبه.", "خلص الصنف؟ اضغط «نفد (0)».", "رميت شيء؟ اضغط 🗑. بالأخير «💾 حفظ»."] },
  { tab: "custody", icon: "💰", title: "العهدة والمصروفات", img: "11-custody",
    lines: ["أول ما توصل: اكتب الكاش واضغط «سجّل العهدة».", "أي مصروف أو مشتريات: «📷 سكان فاتورة» واكتب المبلغ.", "آخر اليوم: الكاش والشبكة واضغط «🔒 إغلاق العهدة»."] },
  { tab: "tomorrow", icon: "📋", title: "طلبية الغد", img: "21-tomorrow",
    lines: ["تأكد إن التاريخ «بكرة» واختر الفرع.", "اكتب الكمية لكل صنف («🤖 المقترح» للمعلومة بس) واضغط «💾 حفظ»."] },
  { tab: "purorder", icon: "🛒", title: (typeof PhLang !== "undefined" && PhLang === "bn") ? "কেনাকাটার অর্ডার" : "نموذج طلب المشتريات", video: "purorder", img: "30-purorder",
    lines: (typeof PhLang !== "undefined" && PhLang === "bn") ? [
      "🎬 ১ মিনিটের ভিডিওটা দেখুন।",
      "১. বিভাগ, শাখা আর কবে লাগবে বাছুন।",
      "২. প্রতিটা জিনিসে «আছে» আর «লাগবে» লিখুন, একক বাছুন। যেটা লাগবে না খালি রাখুন।",
      "৩. «📤 পাঠান» চাপুন — ইয়াজিদের কাছে খবর যাবে।",
      "৪. মাল এলে অর্ডার খুলে «এসেছে» ঘরে আসলে কতটা এসেছে লিখুন, তারপর «📦 বুঝে নেওয়া সেভ» চাপুন।"
    ] : [
      "🎬 شوف الفيديو (دقيقة).",
      "١. اختار القسم والفرع، ومتى بدك ياه.",
      "٢. لكل صنف: اكتب «الموجود» و«المطلوب»، واختار الوحدة. اللي ما بدك منه اتركه فاضي.",
      "٣. «📤 إرسال الطلب» ← بيوصل تنبيه ليزيد، وبيطلع PDF جاهز لكل مورد.",
      "٤. يزيد بعد الشراء بيضغط «🚚 انشرى».",
      "٥. الاستلام (الشيف وفريقه وكريم): افتح الطلب، اكتب بخانة «وصل» شو وصل فعلاً، واضغط «📦 تسجيل الاستلام». الطلب بيضل مفتوح لحتى يكمل."
    ] },
  { tab: "report", icon: "📈", title: "التقارير", img: "25-report",
    lines: ["اختر النوع والشهر واضغط «عرض»."] },
  { tab: "settings", icon: "⚙️", title: "الإعدادات والموظفين", img: "28-settings",
    lines: ["الموظفين، الأصناف، والتذكيرات."] }
];

function renderHelpView() {
  const el = document.getElementById("helpView");
  if (!el) return;
  const allowed = (t) => typeof tabAllowed !== "function" || tabAllowed(t);
  const secs = [HELP_BASICS, ...HELP_SECTIONS.filter(s => allowed(s.tab))];
  el.innerHTML = `
    <div class="help-head">
      <h2>📘 طريقة الاستخدام</h2>
      <p>ضعت؟ الرئيسية تقولك «الخطوة الجاية» — اضغطها.</p>
      <button type="button" class="home-help-link" onclick="setActiveTab('assistant')">💬 عندك سؤال؟ اسأل المساعد</button>
    </div>
    ${secs.map((s, i) => `
      <section class="help-sec">
        <h3><span class="help-num">${i + 1}</span><span>${s.icon} ${s.title}</span></h3>
        ${s.lines.map(l => Array.isArray(l)
          ? `<p class="help-line">${l[0]}</p><img class="help-shot help-shot-wide" src="assets/guide/${l[1]}.jpg" alt="" loading="lazy" width="390" height="${l[2]}">`
          : `<p class="help-line">${l}</p>`).join("")}
        ${s.video ? `<video class="help-shot help-video" src="assets/guide/${s.video}.mp4" poster="assets/guide/${s.img}.jpg" controls playsinline preload="none" width="390" height="780"></video>`
          : s.img ? `<img class="help-shot" src="assets/guide/${s.img}.jpg" alt="" loading="lazy" width="390" height="780">` : ""}
      </section>`).join("")}
    <p class="help-foot">كل شيء يُحفظ تلقائياً. أي مشكلة كلّم المدير.</p>`;
}
