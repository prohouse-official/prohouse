// ==================== ملاحظات التسليم والتعميمات ====================
// بدل الكلام الشفوي اللي بينضاع بين الشفتات: كل واحد بيكتب ملاحظة للفرع («الرمان خلص»، «الفريزر 2 محتاج صيانة»)،
// والإدارة بتبعت تعميم لكل الفروع. العاجل بيوصل تنبيه. اللي انحل بيتأشّر ✓ وبيضل مرئي 24 ساعة.
// المعروض: ملاحظات فروع الموظف + التعميمات. المالك/الشيف بيشوفوا كل الفروع.

const SN_ALL = "*";
// اللغة حسب اختيار الموظف: بنقالي لمين مختار বাংলা، وعربي للباقي
const snL = (ar, bn) => (typeof PhLang !== "undefined" && PhLang === "bn" && bn ? bn : ar);
let snNotes = [];
let snBusy = false;

function snBranchOptions() {
  const own = typeof allowedBranchList === "function" ? allowedBranchList() : [];
  const opts = own.slice();
  if (Auth.role() === "kitchen") { const k = typeof centralKitchen === "function" ? centralKitchen() : null; if (k && k.name && !opts.includes(k.name)) opts.push(k.name); }
  return opts;
}
function snCanBroadcast() { return ["owner", "chef", "manager"].includes(Auth.role()); }
function snVisible(n) {
  if (n.branch === SN_ALL) return true;
  if (Auth.canSeeAllBranches()) return true;
  const mine = (Auth.branches && Auth.branches()) || [];
  return mine.includes(n.branch);
}
function snAgo(iso) {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? snL("هسه", "এইমাত্র") : m < 60 ? snL(`قبل ${m} د`, `${m} মিনিট আগে`) : m < 1440 ? snL(`قبل ${Math.floor(m / 60)} س`, `${Math.floor(m / 60)} ঘণ্টা আগে`) : snL(`قبل ${Math.floor(m / 1440)} يوم`, `${Math.floor(m / 1440)} দিন আগে`);
}

async function renderShiftNotesCard() {
  const box = document.getElementById("shiftNotesCard");
  if (!box || Auth.isReadOnly()) { if (box && Auth.isReadOnly()) await snLoadAndPaint(box, false); return; }
  await snLoadAndPaint(box, true);
}

async function snLoadAndPaint(box, canWrite) {
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const rows = (await SupaEngine.rpcGet(`shift_notes?select=*&or=(done.eq.false,created_at.gte.${since})&order=created_at.desc&limit=60`)) || [];
    snNotes = rows.filter(snVisible);
  } catch (e) { box.innerHTML = ""; return; }
  const open = snNotes.filter(n => !n.done), done = snNotes.filter(n => n.done);
  const opts = snBranchOptions();
  const noteHtml = (n) => `<div class="sn-note ${n.done ? "done" : ""} ${n.urgent && !n.done ? "urgent" : ""}">
      ${canWrite ? `<button type="button" class="sn-chk" data-sndone="${n.id}" data-snval="${n.done ? "0" : "1"}" aria-label="${n.done ? snL("رجّعها مفتوحة", "আবার খুলুন") : snL("تم", "হয়েছে")}">${n.done ? "✓" : ""}</button>` : ""}
      <div class="sn-body"><div class="sn-text">${n.urgent && !n.done ? "🔴 " : ""}${escHtml(n.text)}</div>
        <small>${n.branch === SN_ALL ? snL("📣 تعميم", "📣 ঘোষণা") : "🏪 " + escHtml(n.branch)} · ${escHtml(n.author_name || "")} · ${snAgo(n.created_at)}${n.done && n.done_by ? ` · ✓ ${escHtml(n.done_by)}` : ""}</small></div></div>`;
  box.innerHTML = `<div class="item-card sn-card">
    <div class="sn-head"><b>${snL("📝 ملاحظات التسليم والتعميمات", "📝 শিফট নোট ও ঘোষণা")}</b>${open.length ? `<span class="sn-count">${open.length}</span>` : ""}</div>
    ${open.length ? open.slice(0, 6).map(noteHtml).join("") : `<div class="cust-hint">${snL("ما في ملاحظات مفتوحة ✅", "কোনো খোলা নোট নেই ✅")}</div>`}
    ${open.length > 6 ? `<small class="cust-hint">+${open.length - 6} ${snL("ملاحظة ثانية", "আরও নোট")}</small>` : ""}
    ${done.length ? `<details class="sn-done"><summary>${snL("تمّت آخر 24 ساعة", "গত ২৪ ঘণ্টায় শেষ")} (${done.length})</summary>${done.slice(0, 8).map(noteHtml).join("")}</details>` : ""}
    ${canWrite && (opts.length || snCanBroadcast()) ? `<div class="sn-form">
      <textarea id="snText" rows="2" maxlength="500" placeholder="${snL("اكتب ملاحظة للشفت الجاي…", "পরের শিফটের জন্য নোট লিখুন…")}"></textarea>
      <div class="sn-row">
        <select id="snBranch">${opts.map(b => `<option value="${escHtml(b)}">${escHtml(b)}</option>`).join("")}${snCanBroadcast() ? `<option value="${SN_ALL}">${snL("📣 كل الفروع (تعميم)", "📣 সব শাখা (ঘোষণা)")}</option>` : ""}</select>
        <label class="sn-urg"><input type="checkbox" id="snUrgent"> ${snL("🔴 عاجل", "🔴 জরুরি")}</label>
        <button type="button" class="btn gold" id="snAdd">${snL("إرسال", "পাঠান")}</button>
      </div></div>` : ""}
  </div>`;
  box.querySelectorAll("[data-sndone]").forEach(b => b.addEventListener("click", async () => {
    b.disabled = true;
    try { await SupaEngine.rpc("set_shift_note_done", { p_id: Number(b.dataset.sndone), p_done: b.dataset.snval === "1" }); await snLoadAndPaint(box, canWrite); }
    catch (e) { b.disabled = false; showToast("⚠ " + (e.message || e)); }
  }));
  const add = document.getElementById("snAdd");
  if (add) add.addEventListener("click", async () => {
    if (snBusy) return;
    const text = document.getElementById("snText").value.trim();
    if (text.length < 2) { showToast(snL("⚠ اكتب الملاحظة", "⚠ নোট লিখুন")); return; }
    snBusy = true; add.disabled = true;
    try {
      await SupaEngine.rpc("add_shift_note", { p_branch: document.getElementById("snBranch").value, p_text: text, p_urgent: document.getElementById("snUrgent").checked });
      showToast(snL("✅ انبعتت الملاحظة", "✅ নোট পাঠানো হয়েছে"));
      await snLoadAndPaint(box, canWrite);
    } catch (e) { showToast("⚠ " + (e.message || e)); add.disabled = false; }
    snBusy = false;
  });
}
