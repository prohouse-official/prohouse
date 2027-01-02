// المستودع الفعلي: جرد افتتاحي ثم استلام معتمد. الفواتير التاريخية تبقى في تبويبها.
const WarehouseUI = (() => {
  const CUTOVER = "2027-01-01", LOCATION = "main_warehouse";
  const TEXT = {
    stock: ["الافتتاح والوارد", "Opening & receipts", "প্রারম্ভিক মজুত ও প্রাপ্তি"],
    receive: ["استلام بضاعة", "Receive goods", "পণ্য গ্রহণ"],
    opening: ["جرد 1 يناير 2027", "1 January 2027 count", "১ জানুয়ারি ২০২৭ গণনা"],
    purchases: ["وارد فواتير المشتريات", "Purchase invoice history", "ক্রয় চালানের ইতিহাস"],
    title: ["سجل المستودع", "Warehouse register", "গুদাম নিবন্ধন"],
    loading: ["جاري تحميل سجل المستودع…", "Loading warehouse register…", "গুদাম নিবন্ধন লোড হচ্ছে…"],
    unavailable: ["تعذر تحميل سجل المستودع", "Warehouse register could not be loaded", "গুদাম নিবন্ধন লোড করা যায়নি"],
    retry: ["إعادة المحاولة", "Retry", "আবার চেষ্টা করুন"],
    asOf: ["حتى تاريخ", "As of", "এই তারিখ পর্যন্ত"],
    scope: ["الرصيد يشمل الافتتاح والوارد المعتمد بعد خصم صافي صرف المطبخ. التحويلات الأخرى غير مشمولة.", "Opening and receipts less net kitchen issues. Other transfers excluded.", "প্রারম্ভিক মজুত ও প্রাপ্তি থেকে রান্নাঘরের নিট ব্যবহার বাদ। অন্য স্থানান্তর অন্তর্ভুক্ত নয়।"],
    noOpening: ["الرصيد ينتظر الجرد الافتتاحي واعتماده. لا توجد كميات افتراضية.", "Balances await the opening count and approval. No quantities are assumed.", "প্রারম্ভিক গণনা ও অনুমোদনের অপেক্ষা। কোনো পরিমাণ ধরে নেওয়া হয়নি।"],
    draft: ["مسودة", "Draft", "খসড়া"], approved: ["معتمد", "Approved", "অনুমোদিত"],
    posted: ["تم الاستلام", "Received", "গৃহীত"], reversed: ["معكوس بمرجع", "Reversed with reference", "রেফারেন্সসহ বিপরীত করা হয়েছে"],
    search: ["ابحث عن صنف", "Search materials", "পণ্য খুঁজুন"],
    material: ["الصنف", "Material", "পণ্য"], category: ["التصنيف", "Category", "বিভাগ"],
    quantity: ["الكمية", "Quantity", "পরিমাণ"], unit: ["الوحدة", "Unit", "একক"],
    notCounted: ["لم يُعد بعد", "Not counted", "এখনো গণনা করা হয়নি"],
    catalog: ["يحتاج تجهيز الصنف والوحدة قبل العد أو الاستلام", "Material and unit need preparation before counting or receiving", "গণনা বা গ্রহণের আগে পণ্য ও একক ঠিক করতে হবে"],
    noRows: ["لا توجد أصناف جاهزة للعرض", "No materials ready to display", "দেখানোর উপযোগী পণ্য নেই"],
    reviewCatalog: ["أصناف تحتاج تجهيز الاسم والوحدة", "Materials need a precise name and unit", "পণ্যের নির্দিষ্ট নাম ও একক প্রয়োজন"],
    allCategories: ["كل الأصناف", "All materials", "সব পণ্য"],
    raw: ["مواد خام", "Raw ingredients", "কাঁচামাল"], packaging: ["تغليف", "Packaging", "প্যাকেজিং"], cleaning: ["نظافة وأدوات", "Cleaning & tools", "পরিষ্কার ও সরঞ্জাম"],
    receiverNote: ["سجّل ما وصل فعلياً. ربط الفاتورة اختياري ولا ينشئ شراءً أو مصروفاً جديداً.", "Record goods physically received. Linking an invoice is optional and does not create a new purchase or expense.", "বাস্তবে আসা পণ্য লিখুন। চালান যুক্ত করা ঐচ্ছিক; এতে নতুন ক্রয় বা খরচ তৈরি হয় না।"],
    date: ["تاريخ الاستلام الفعلي", "Actual receipt date", "বাস্তব গ্রহণের তারিখ"],
    supplier: ["المورد", "Supplier", "সরবরাহকারী"],
    reference: ["مرجع الاستلام أو إذن التسليم", "Receipt or delivery reference", "গ্রহণ বা ডেলিভারি রেফারেন্স"],
    invoice: ["فاتورة مشتريات مرتبطة — اختياري", "Linked purchase invoice — optional", "সংযুক্ত ক্রয় চালান — ঐচ্ছিক"],
    noInvoice: ["بدون ربط فاتورة", "No linked invoice", "কোনো চালান যুক্ত নেই"],
    invoiceLine: ["سطر الفاتورة", "Invoice line", "চালানের সারি"],
    chooseInvoiceLine: ["اختر سطر الفاتورة", "Choose an invoice line", "চালানের সারি নির্বাচন করুন"],
    unknownInvoiceQty: ["كمية الفاتورة غير معلومة، لا يمكن فحص سقفها", "Invoice quantity is unknown; its receipt limit cannot be checked", "চালানের পরিমাণ অজানা; গ্রহণের সীমা যাচাই করা যায় না"],
    payment: ["طريقة سداد الشراء", "Purchase payment method", "ক্রয়ের পরিশোধ পদ্ধতি"],
    note: ["ملاحظة", "Note", "মন্তব্য"],
    choose: ["اختر الصنف", "Choose material", "পণ্য নির্বাচন করুন"],
    packSize: ["محتوى العبوة بالوحدة الأساسية", "Base units per pack", "প্রতি প্যাকে মূল এককের পরিমাণ"],
    conversion: ["مصدر معرفة حجم العبوة", "Pack size evidence", "প্যাকের পরিমাণের তথ্যসূত্র"],
    basePreview: ["الكمية بالوحدة الأساسية", "Quantity in base units", "মূল এককে পরিমাণ"],
    addLine: ["إضافة صنف", "Add material", "পণ্য যোগ করুন"],
    remove: ["إزالة السطر", "Remove line", "সারি সরান"],
    saveDraft: ["حفظ المسودة", "Save draft", "খসড়া সংরক্ষণ"],
    saveCount: ["حفظ الجرد كمسودة", "Save count as draft", "গণনা খসড়া হিসেবে সংরক্ষণ"],
    post: ["تأكيد الاستلام الفعلي", "Confirm physical receipt", "বাস্তব গ্রহণ নিশ্চিত করুন"],
    saved: ["تم حفظ المسودة", "Draft saved", "খসড়া সংরক্ষিত"],
    postedMessage: ["تم اعتماد الاستلام مرة واحدة", "Receipt posted once", "পণ্য গ্রহণ একবার নিবন্ধিত হয়েছে"],
    saving: ["جاري الحفظ…", "Saving…", "সংরক্ষণ হচ্ছে…"],
    editFirst: ["احفظ التعديلات أولاً قبل الاعتماد", "Save changes before approval", "অনুমোদনের আগে পরিবর্তন সংরক্ষণ করুন"],
    startAfter: ["يبدأ اعتماد الاستلام بعد جرد 1 يناير واعتماده", "Receipts can be posted after the 1 January count is approved", "১ জানুয়ারির গণনা অনুমোদনের পর পণ্য গ্রহণ নিবন্ধন করা যাবে"],
    approve: ["اعتماد الجرد الافتتاحي", "Approve opening count", "প্রারম্ভিক গণনা অনুমোদন"],
    openingNote: ["عدّ الموجود فعلياً يوم 1 يناير. اترك غير المعدود فارغاً؛ اكتب صفرًا فقط بعد التأكد. الحفظ الآن مسودة ولا يغيّر الرصيد.", "Count actual stock on 1 January. Leave uncounted items blank; enter zero only when verified. Saving a draft does not change balances.", "১ জানুয়ারি বাস্তব মজুত গুনুন। না গোনা পণ্য খালি রাখুন; নিশ্চিত হলে শূন্য লিখুন। খসড়া সংরক্ষণে মজুত বদলায় না।"],
    approveCheck: ["راجعت العد الفعلي لكل الأصناف وأعتمد جرد 1 يناير 2027", "I reviewed every physical count and approve the 1 January 2027 opening", "সব বাস্তব গণনা পর্যালোচনা করে ১ জানুয়ারি ২০২৭-এর প্রারম্ভিক গণনা অনুমোদন করছি"],
    beforeDate: ["اعتماد الافتتاح متاح من 1 يناير 2027 بعد العد", "Opening approval is available from 1 January 2027 after counting", "গণনার পর ১ জানুয়ারি ২০২৭ থেকে প্রারম্ভিক অনুমোদন করা যাবে"],
    countProgress: ["أصناف معدودة", "Materials counted", "গণনা করা পণ্য"],
    newReceipt: ["استلام جديد", "New receipt", "নতুন গ্রহণ"],
    recent: ["الاستلامات المسجلة", "Recorded receipts", "নিবন্ধিত গ্রহণ"],
    emptyReceipts: ["لا توجد استلامات مسجلة", "No receipts recorded", "কোনো গ্রহণ নিবন্ধিত নেই"],
    readonly: ["عرض فقط حسب صلاحية حسابك", "Read-only for your account", "আপনার অ্যাকাউন্টে শুধু দেখা যাবে"],
    postConfirm: ["تؤكد أن هذه الكميات وصلت فعلياً إلى المستودع؟", "Confirm these quantities physically arrived at the warehouse?", "এই পরিমাণ পণ্য বাস্তবে গুদামে এসেছে কি?"],
    approveConfirm: ["اعتماد الجرد يجعل الكميات المعدودة افتتاح المستودع. هل تؤكد العد؟", "Approval makes the counted quantities the warehouse opening. Confirm the count?", "অনুমোদনে গণনা করা পরিমাণ গুদামের প্রারম্ভিক মজুত হবে। নিশ্চিত করবেন?"],
    invalid: ["أكمل البيانات المطلوبة وتحقق من الكميات والوحدات", "Complete required fields and verify quantities and units", "প্রয়োজনীয় তথ্য পূরণ করে পরিমাণ ও একক যাচাই করুন"],
    conflict: ["تغير السجل من جهاز آخر. أعد تحميله وراجع مسودتك المحلية قبل الحفظ.", "Another device changed this record. Reload it and review your local draft before saving.", "অন্য ডিভাইসে তথ্য বদলেছে। পুনরায় লোড করে স্থানীয় খসড়া দেখে সংরক্ষণ করুন।"],
    localDraft: ["توجد مسودة محلية غير محفوظة في المستودع", "A local draft has not been saved to the warehouse", "স্থানীয় খসড়া এখনো গুদামে সংরক্ষিত হয়নি"],
    reverse: ["عكس الاستلام", "Reverse receipt", "গ্রহণ বিপরীত করুন"],
    reverseReason: ["سبب عكس الاستلام — مطلوب", "Reason for reversal — required", "বিপরীত করার কারণ — আবশ্যক"],
    reverseConfirm: ["سيُسجل عكس الاستلام بمرجع، مع بقاء الأصل. تؤكد؟", "A linked reversal will be recorded and the original retained. Confirm?", "মূল তথ্য রেখে রেফারেন্সসহ বিপরীত নিবন্ধন হবে। নিশ্চিত করবেন?"],
    reversalSaved: ["تم تسجيل حركة عكسية مع بقاء الأصل", "Reversal recorded; original retained", "মূল তথ্য রেখে বিপরীত লেনদেন নিবন্ধিত হয়েছে"],
    purchaseLink: ["فتح المشتريات", "Open purchases", "ক্রয় খুলুন"],
    refresh: ["تحديث", "Refresh", "হালনাগাদ"],
    reloadSaved: ["تحميل النسخة المحفوظة", "Load saved version", "সংরক্ষিত সংস্করণ লোড করুন"],
    reloadConfirm: ["تُحفظ نسخة احتياطية من المسودة المحلية، ثم تُحمّل النسخة المحفوظة للمراجعة. تتابع؟", "Keep a local backup of this draft, then load the saved record for review. Continue?", "স্থানীয় খসড়ার ব্যাকআপ রেখে সংরক্ষিত তথ্য লোড হবে। এগোবেন?"],
    incomplete: ["غير مكتمل", "Incomplete", "অসম্পূর্ণ"]
  };
  const state = { data: null, asOf: "", query: "", group: "", openingQuery: "", openingGroup: "", busy: false, sequence: 0, error: "", info: "",
    opening: null, receipt: null, openingDirty: false, receiptDirty: false, approvalChecked: false, keys: new Map(), cacheConflict: false };
  const text = key => (TEXT[key] || [key, key, key])[typeof PhLang === "undefined" || PhLang === "ar" ? 0 : PhLang === "bn" ? 2 : 1];
  const esc = value => escHtml(String(value ?? ""));
  const clone = value => JSON.parse(JSON.stringify(value));
  const num = value => value === null || value === undefined || typeof value === "boolean" || String(value).trim() === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
  const uuid = () => globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const n = Math.random() * 16 | 0; return (c === "x" ? n : (n & 3 | 8)).toString(16); });
  // تاريخ تقويمي في الرياض، مطابق للبوابة؛ يوم التشغيل حتى 4 صباحاً لا يؤخر الافتتاح.
  const today = () => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    return ["year", "month", "day"].map(type => parts.find(part => part.type === type).value).join("-");
  };
  const materials = () => (state.data?.materials || []).filter(m => m.active !== false && m.base_unit !== "قيمة");
  const material = id => materials().find(m => m.id === id);
  const isCountable = m => !!m && m.opening_countable !== false && m.countable !== false && !m.is_grouped &&
    !["herbs", "veg_more"].includes(m.id) && ["جم", "مل", "حبة", "ربطة", "زوج"].includes(m.base_unit);
  const canWrite = () => !state.busy && !!state.data?.permissions?.can_write && ["owner", "chef"].includes(Auth.role()) && !Auth.isReadOnly();
  const canApprove = () => !state.busy && !!state.data?.permissions?.can_approve && Auth.isOwner();
  const baseDisplay = m => m.base_unit === "جم" ? { unit: "كجم", factor: 1000 } : m.base_unit === "مل" ? { unit: "لتر", factor: 1000 } : { unit: m.base_unit, factor: 1 };
  const quantity = (value, m) => value === null || value === undefined ? text("notCounted") :
    `${(Number(value) / baseDisplay(m).factor).toLocaleString("en-US", { maximumFractionDigits: 3 })} ${baseDisplay(m).unit}`;
  const groupOf = m => /تغليف|بلاستيك/.test(m.category) ? "packaging" : /منظف|نظاف|أدوات/.test(m.category) ? "cleaning" : "raw";
  function unitsFor(m) {
    if (!m) return [];
    return [...new Set([baseDisplay(m).unit, m.base_unit, "كرتون", "كيس", "عبوة", "ربطة", "علبة"])];
  }
  function convertedQuantity(line, m) {
    const qty = num(line.qty);
    if (!isCountable(m) || qty === null || qty <= 0) return null;
    if (line.unit === m.base_unit) return qty;
    if ((m.base_unit === "جم" && line.unit === "كجم") || (m.base_unit === "مل" && line.unit === "لتر")) return Number.isFinite(qty * 1000) ? qty * 1000 : null;
    const pack = num(line.units_per_pack);
    const converted = pack !== null && pack > 0 && String(line.conversion_note || "").trim() ? qty * pack : null;
    return converted !== null && Number.isFinite(converted) ? converted : null;
  }
  function newLine() { return { line_id: uuid(), material_id: "", qty: null, unit: "", units_per_pack: null, conversion_note: "", invoice_line_no: null, note: "" }; }
  function newReceipt() { return { location_id: LOCATION, received_date: today() >= CUTOVER ? today() : null, batch_ref: "", supplier: "", invoice_id: null, payment_method: "غير محدد", note: "", lines: [newLine()] }; }
  function openingDraft(opening) {
    return opening ? clone(opening) : { location_id: LOCATION, effective_date: CUTOVER,
      expected_material_ids: materials().map(m => m.id), lines: materials().map(m => ({ material_id: m.id, qty_base: null, note: "" })) };
  }
  const dirty = () => state.openingDirty || state.receiptDirty;
  function cacheKey() { return `ph_warehouse_draft:${Auth.getEmployee()?.id || Auth.role()}:${LOCATION}`; }
  function cacheDrafts() {
    try { localStorage.setItem(cacheKey(), JSON.stringify({ opening: state.openingDirty ? state.opening : null,
      receipt: state.receiptDirty ? state.receipt : null, openingDirty: state.openingDirty, receiptDirty: state.receiptDirty, keys: [...state.keys] })); } catch (e) { /* تبقى المسودة في الذاكرة */ }
  }
  function restoreDrafts() {
    let saved; try { saved = JSON.parse(localStorage.getItem(cacheKey()) || "null"); } catch (e) { return; }
    if (!saved) return;
    (saved.keys || []).forEach(([key, value]) => { if (!state.keys.has(key)) state.keys.set(key, value); });
    if (saved.openingDirty && saved.opening && state.data.opening?.status !== "approved") {
      if ((saved.opening.revision || null) === (state.data.opening?.revision || null)) { state.opening = saved.opening; state.openingDirty = true; }
      else state.cacheConflict = true;
    }
    if (saved.receiptDirty && saved.receipt) {
      const current = (state.data.receipts || []).find(r => r.id === saved.receipt.id);
      if ((!saved.receipt.id || current?.status === "draft") && (saved.receipt.revision || null) === (current?.revision || null)) {
        state.receipt = saved.receipt; state.receiptDirty = true;
      } else state.cacheConflict = true;
    }
  }
  function navigation() {
    return `<div class="wh-nav" role="tablist" aria-label="${esc(text("title"))}">${["stock", "receive", "opening", "purchases"].filter(k=>k!=="stock" || Auth.role()!=="chef").map(k =>
      `<button type="button" role="tab" aria-selected="${invScreen === k}" class="pur-chip ${invScreen === k ? "active" : ""}" data-wh-screen="${k}">${esc(text(k))}</button>`).join("")}</div>`;
  }
  function bindNavigation(view) {
    view.querySelectorAll("[data-wh-screen]").forEach(btn => btn.addEventListener("click", () => { invScreen = btn.dataset.whScreen; loadInventory(); }));
  }
  async function load() {
    const view = document.getElementById("inventoryView"); if (!view) return;
    if (Auth.role()==="chef" && invScreen==="stock") invScreen="receive";
    if (!state.asOf) state.asOf = today();
    const seq = ++state.sequence;
    view.innerHTML = navigation() + `<div class="loader">${esc(text("loading"))}</div>`;
    bindNavigation(view);
    try {
      const data = await SupaEngine.warehouse({ action: "overview", p_location: LOCATION, p_as_of: state.asOf });
      if (seq !== state.sequence || invScreen === "purchases") return;
      if (data.schema_version !== 1 || !data.permissions?.can_read) throw new Error(text("unavailable"));
      if (invScreen === "stock" && Auth.role()!=="chef" && state.asOf >= CUTOVER) {
        const sheet = await SupaEngine.rpc("ph_kitchen_day", {p_day:state.asOf});
        if (seq !== state.sequence || invScreen !== "stock") return;
        const ready = data.opening?.status==="approved";
        if (ready !== !!sheet.opened) throw new Error("تغيرت حالة الافتتاح، حدّث السجل.");
        const balances = new Map((data.balances || []).map(row=>[row.material_id,row]));
        data.pendingIssues=[];
        for (const item of sheet.items) {
          if (ready && item.balance!=null) balances.set(item.id,{material_id:item.id,base_unit:item.unit,qty_base:item.balance});
          // Derived only from the signed net quantity as of the chosen day. No synthetic receipt or invoice.
          const gap = ready && item.balance!=null ? -item.balance : item.net;
          if (gap>0) data.pendingIssues.push({id:item.id, name:item.name, unit:item.unit, gap});
        }
        data.balances = Array.from(balances.values());
      }
      state.data = data; state.error = ""; state.cacheConflict = false;
      if (!state.openingDirty) state.opening = openingDraft(data.opening);
      if (!state.receipt) state.receipt = newReceipt();
      restoreDrafts(); render();
    } catch (error) {
      if (seq !== state.sequence || invScreen === "purchases") return;
      view.innerHTML = navigation() + `<div class="cust-owner wh-message error" role="alert">${esc(text("unavailable"))}<p>${esc(error.message)}</p><button type="button" class="cust-btn" data-wh-retry>${esc(text("retry"))}</button></div>`;
      bindNavigation(view); view.querySelector("[data-wh-retry]")?.addEventListener("click", load);
    }
  }
  const field = (label, html) => `<label class="wh-field"><span>${esc(label)}</span>${html}</label>`;
  const disabled = allowed => allowed ? "" : "disabled";
  function commonHeader() {
    return `<div class="cust-owner wh-head"><div><h2>${esc(text("title"))}</h2><p>${esc(state.data.location?.name || "مستودع الروضة")}</p></div>
      <button type="button" class="cust-btn" id="whRefresh" ${disabled(!state.busy)}>${esc(text("refresh"))}</button></div>
      ${state.info ? `<div class="wh-message success" role="status">${esc(state.info)}</div>` : ""}
      ${state.error ? `<div class="wh-message error" role="alert">${esc(state.error)}</div>` : ""}
      ${state.cacheConflict ? `<div class="wh-message warn">${esc(text("conflict"))}<div><button type="button" class="cust-btn" id="whReloadSaved">${esc(text("reloadSaved"))}</button></div></div>` : ""}
      ${dirty() ? `<div class="wh-message warn">${esc(text("localDraft"))}</div>` : ""}`;
  }
  function catalogNotice() {
    const unresolved = materials().filter(m => !isCountable(m));
    const warnings = state.data.catalog_warnings || [];
    return unresolved.length || warnings.length ? `<div class="wh-message warn"><details><summary style="min-height:44px;cursor:pointer"><strong>${esc(text("reviewCatalog"))}: ${unresolved.length + warnings.length}</strong></summary><p>${unresolved.map(m => esc(m.name)).join(" · ")}</p>${warnings.map(w => `<p>${esc(typeof w === "string" ? w : w.message || w.name || w.id || "")}</p>`).join("")}</details><p>${esc(text("catalog"))}</p></div>` : "";
  }
  function pendingHtml(ready) {
    const rows=state.data.pendingIssues || [];
    if (!rows.length || Auth.role()==="chef") return "";
    return `<div class="wh-message warn" dir="rtl" id="whPendingIssues">
      <strong>${ready?"صرف يحتاج مطابقة":"صافي الصرف بانتظار اعتماد الافتتاح"} · ${rows.length} صنف</strong>
      <p>${ready?"راجع الاستلامات والفواتير بتاريخ التوريد. الكميات أدناه تزيد عن الرصيد المسجّل وقد يكون الوارد متأخرًا.":"سُجّل الصرف الفعلي. تتضح الفروقات بعد اعتماد الجرد الافتتاحي والاستلامات."}</p>
      <details><summary>عرض الكميات حتى ${esc(state.asOf)}</summary>
        ${rows.map(r=>`<div class="wh-stock-row"><span>${esc(r.name)}</span><b>${esc(quantity(r.gap,{base_unit:r.unit}))}</b></div>`).join("")}
      </details></div>`;
  }
  function stockHtml() {
    if (Auth.role()==="chef") return "";
    const ready = state.data.opening?.status === "approved" && state.asOf >= CUTOVER;
    const balances = new Map((state.data.balances || []).map(b => [b.material_id, b]));
    const q = state.query.trim().toLowerCase();
    const rows = materials().filter(m => (!q || `${m.name} ${m.category}`.toLowerCase().includes(q)) && (!state.group || groupOf(m) === state.group));
    return `<div class="cust-owner">${pendingHtml(ready)}<div class="wh-message ${ready ? "" : "warn"}">${esc(text(ready ? "scope" : "noOpening"))}</div>
      <div class="wh-filters">${field(text("asOf"), `<input type="date" id="whAsOf" max="${today()}" value="${esc(state.asOf)}">`)}
      ${field(text("search"), `<input type="search" id="whSearch" value="${esc(state.query)}">`)}
      ${field(text("category"), `<select id="whGroup"><option value="">${esc(text("allCategories"))}</option>${["raw", "packaging", "cleaning"].map(k => `<option value="${k}" ${state.group === k ? "selected" : ""}>${esc(text(k))}</option>`).join("")}</select>`)}</div>
      <div class="wh-stock-list">${rows.map(m => `<div class="wh-stock-row"><div><strong>${esc(m.name)}</strong><small>${esc(m.category)}</small></div><b>${esc(!isCountable(m) ? text("catalog") : ready ? quantity(balances.get(m.id)?.qty_base, m) : "—")}</b></div>`).join("") || `<p>${esc(text("noRows"))}</p>`}</div></div>${catalogNotice()}`;
  }
  function openingProgress(opening) {
    const ids = opening?.expected_material_ids || materials().map(m => m.id);
    const lines = new Map((opening?.lines || []).map(l => [l.material_id, l]));
    const blocked = ids.filter(id => !isCountable(material(id)));
    const missing = ids.filter(id => { const q = num(lines.get(id)?.qty_base); return q === null || q < 0; });
    return { total: ids.length, counted: ids.length - missing.length, missing, blocked };
  }
  function openingCanApprove() {
    const p = openingProgress(state.opening);
    return canApprove() && today() >= CUTOVER && state.opening?.id && state.opening.status !== "approved" &&
      !state.openingDirty && !p.missing.length && !p.blocked.length && p.total > 0 && state.approvalChecked;
  }
  function openingHtml() {
    const o = state.opening, p = openingProgress(o), approved = state.data.opening?.status === "approved";
    const editable = canWrite() && !approved;
    const lines = new Map((o.lines || []).map(l => [l.material_id, l]));
    const ids = o.expected_material_ids || materials().map(m => m.id);
    const categories = [...new Set(ids.map(id => material(id)?.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const query = state.openingQuery.trim().toLowerCase();
    const visibleIds = ids.filter(id => { const m = material(id); return (!query || `${m?.name || id} ${m?.category || ""}`.toLowerCase().includes(query)) && (!state.openingGroup || m?.category === state.openingGroup); });
    return `<div class="cust-owner"><h3>${esc(text("opening"))} <span class="wh-status">${esc(text(approved ? "approved" : "draft"))}</span></h3>
      <p class="wh-message">${esc(text("openingNote"))}</p>${today() < CUTOVER ? `<p class="wh-message warn">${esc(text("beforeDate"))}</p>` : ""}
      <div class="wh-progress" id="whCountProgress">${esc(text("countProgress"))}: <b>${p.counted} / ${p.total}</b></div>
      <div class="wh-form-grid">${field(text("search"), `<input type="search" id="whOpeningSearch" value="${esc(state.openingQuery)}">`)}
      ${field(text("category"), `<select id="whOpeningGroup"><option value="">${esc(text("allCategories"))}</option>${categories.map(c => `<option value="${esc(c)}" ${state.openingGroup === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>`)}</div>
      <div class="wh-count-list">${visibleIds.map(id => { const m = material(id), l = lines.get(id) || {}, counted = num(l.qty_base), unit = m ? baseDisplay(m) : { unit: "", factor: 1 };
        return `<div class="wh-count-row"><div><strong>${esc(m?.name || id)}</strong><small>${esc(m?.category || "")}</small></div>
          ${isCountable(m) ? `<label><input type="number" inputmode="decimal" min="0" step="any" data-wh-count="${esc(id)}" value="${counted === null ? "" : counted / unit.factor}" placeholder="${esc(text("notCounted"))}" aria-label="${esc(m.name)}" ${disabled(editable)}><span>${esc(unit.unit)}</span></label>` : `<span class="wh-unready">${esc(text("catalog"))}</span>`}</div>`;
      }).join("")}</div>
      ${!approved ? `<div class="wh-actions"><button type="button" class="cust-btn primary" id="whSaveOpening" ${disabled(editable)}>${esc(text(state.busy ? "saving" : "saveCount"))}</button></div>
      ${state.data.permissions?.can_approve && Auth.isOwner() ? `<label class="wh-confirm"><input type="checkbox" id="whOpeningChecked" ${state.approvalChecked ? "checked" : ""} ${disabled(!state.busy)}>${esc(text("approveCheck"))}</label><button type="button" class="cust-btn wh-approve" id="whApproveOpening" ${disabled(openingCanApprove())}>${esc(text("approve"))}</button>` : ""}` : ""}
      ${!state.data.permissions?.can_write ? `<p>${esc(text("readonly"))}</p>` : ""}</div>${catalogNotice()}`;
  }
  function receiptComplete(row) {
    return !!row && !!String(row.supplier || "").trim() && !!String(row.batch_ref || "").trim() &&
      !!row.received_date && row.received_date >= CUTOVER && row.received_date <= today() &&
      Array.isArray(row.lines) && row.lines.length > 0 && row.lines.every(l => convertedQuantity(l, material(l.material_id)) !== null &&
        (!row.invoice_id || invoiceSourceLine(row, l) !== null));
  }
  function invoiceSourceLine(row, line) {
    const lineNo = num(line.invoice_line_no);
    if (!row.invoice_id || !Number.isInteger(lineNo) || lineNo < 1) return null;
    const invoice = (state.data.invoices || []).find(i => i.id === row.invoice_id);
    return (invoice?.lines || []).find(l => Number(l.line_no) === lineNo) || null;
  }
  function invoiceQuantityUnknown(row, line) {
    if (!row.invoice_id) return false;
    const source = invoiceSourceLine(row, line), m = material(line.material_id);
    if (!source || !m) return false;
    const qty = num(source.qty), unit = String(source.unit || "").trim();
    if (qty === null || qty <= 0) return true;
    if (unit === m.base_unit || (m.base_unit === "جم" && ["كجم", "كغ", "kg"].includes(unit)) ||
      (m.base_unit === "مل" && ["لتر", "l", "L"].includes(unit))) return false;
    return !(unit === line.unit && num(line.units_per_pack) > 0 && String(line.conversion_note || "").trim());
  }
  function receiptCanPost() {
    return canWrite() && today() >= CUTOVER && state.data.opening?.status === "approved" &&
      state.receipt?.id && state.receipt.status === "draft" && !state.receiptDirty && receiptComplete(state.receipt);
  }
  function receiptLineHtml(line, index, editable) {
    const m = material(line.material_id), converted = convertedQuantity(line, m);
    const direct = m && (line.unit === m.base_unit || (m.base_unit === "جم" && line.unit === "كجم") || (m.base_unit === "مل" && line.unit === "لتر"));
    const invoice = (state.data.invoices || []).find(i => i.id === state.receipt.invoice_id);
    return `<fieldset class="wh-receipt-line" data-wh-line="${index}"><legend>${index + 1}</legend>
      <div class="wh-form-grid">${field(text("material"), `<select data-wh-line-field="material_id" ${disabled(editable)}><option value="">${esc(text("choose"))}</option>${materials().filter(isCountable).map(x => `<option value="${esc(x.id)}" ${line.material_id === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>`)}
      ${field(text("quantity"), `<input type="number" inputmode="decimal" min="0" step="any" data-wh-line-field="qty" value="${line.qty ?? ""}" ${disabled(editable)}>`)}
      ${field(text("unit"), `<select data-wh-line-field="unit" ${disabled(editable)}>${unitsFor(m).map(u => `<option value="${esc(u)}" ${line.unit === u ? "selected" : ""}>${esc(u)}</option>`).join("")}</select>`)}</div>
      ${state.receipt.invoice_id ? field(text("invoiceLine"), `<select data-wh-line-field="invoice_line_no" ${disabled(editable)}><option value="">${esc(text("chooseInvoiceLine"))}</option>${(invoice?.lines || []).map(l => `<option value="${esc(l.line_no)}" ${Number.isInteger(num(line.invoice_line_no)) && Number(line.invoice_line_no) === Number(l.line_no) ? "selected" : ""}>${esc([l.line_no, l.name, num(l.qty) === null ? text("incomplete") : l.qty, l.unit].filter(v => v !== null && v !== undefined && v !== "").join(" · "))}</option>`).join("")}</select>`) : ""}
      ${invoiceQuantityUnknown(state.receipt, line) ? `<p class="wh-message warn" data-wh-invoice-unknown>${esc(text("unknownInvoiceQty"))}</p>` : ""}
      ${m && !direct ? `<div class="wh-form-grid">${field(`${text("packSize")} (${m.base_unit})`, `<input type="number" inputmode="decimal" min="0" step="any" data-wh-line-field="units_per_pack" value="${line.units_per_pack ?? ""}" ${disabled(editable)}>`)}
      ${field(text("conversion"), `<input type="text" data-wh-line-field="conversion_note" value="${esc(line.conversion_note)}" ${disabled(editable)}>`)}
      </div>` : ""}<div class="wh-line-foot"><span data-wh-converted>${esc(text("basePreview"))}: ${converted === null ? "—" : esc(converted.toLocaleString("en-US", { maximumFractionDigits: 6 }) + " " + m.base_unit)}</span>
      <button type="button" class="cust-btn" data-wh-remove="${index}" ${disabled(editable)}>${esc(text("remove"))}</button></div></fieldset>`;
  }
  function receiptHtml() {
    const r = state.receipt || newReceipt(), posted = r.status === "posted" || r.status === "reversed", editable = canWrite() && !posted;
    const invoices = state.data.invoices || [];
    const selectedMissing = r.invoice_id && !invoices.some(i => i.id === r.invoice_id);
    return `<div class="cust-owner"><div class="wh-head"><h3>${esc(text("receive"))} <span class="wh-status">${esc(text(r.status || "draft"))}</span></h3><button type="button" class="cust-btn" id="whNewReceipt" ${disabled(!state.busy)}>${esc(text("newReceipt"))}</button></div>
      <p class="wh-message">${esc(text("receiverNote"))}</p>
      <div class="wh-form-grid">${field(text("date"), `<input type="date" id="whReceiptDate" min="${CUTOVER}" max="${today()}" value="${esc(r.received_date || "")}" ${disabled(editable)}>`)}
      ${field(text("supplier"), `<input type="text" id="whReceiptSupplier" value="${esc(r.supplier)}" ${disabled(editable)}>`)}
      ${field(text("reference"), `<input type="text" id="whReceiptRef" value="${esc(r.batch_ref)}" ${disabled(editable)}>`)}
      ${field(text("payment"), `<select id="whReceiptPayment" ${disabled(editable)}>${["نقدي", "آجل", "جزئي", "غير محدد"].map(v => `<option value="${v}" ${r.payment_method === v ? "selected" : ""}>${v}</option>`).join("")}</select>`)}</div>
      ${field(text("invoice"), `<select id="whReceiptInvoice" ${disabled(editable)}><option value="">${esc(text("noInvoice"))}</option>${selectedMissing ? `<option value="${esc(r.invoice_id)}" selected>${esc(r.invoice_id)}</option>` : ""}${invoices.map(i => `<option value="${esc(i.id)}" ${r.invoice_id === i.id ? "selected" : ""}>${esc([i.invoice_no, i.supplier, i.invoice_date].filter(Boolean).join(" · "))}</option>`).join("")}</select>`)}
      ${field(text("note"), `<textarea id="whReceiptNote" rows="2" ${disabled(editable)}>${esc(r.note)}</textarea>`)}
      <div>${r.lines.map((l, i) => receiptLineHtml(l, i, editable)).join("")}</div>
      ${!posted ? `<div class="wh-actions"><button type="button" class="cust-btn" id="whAddReceiptLine" ${disabled(editable)}>${esc(text("addLine"))}</button><button type="button" class="cust-btn primary" id="whSaveReceipt" ${disabled(editable)}>${esc(text(state.busy ? "saving" : "saveDraft"))}</button>
      <button type="button" class="cust-btn wh-approve" id="whPostReceipt" ${disabled(receiptCanPost())}>${esc(text("post"))}</button></div>
      ${state.receiptDirty ? `<p>${esc(text("editFirst"))}</p>` : ""}${state.data.opening?.status !== "approved" || today() < CUTOVER ? `<p class="wh-message warn">${esc(text("startAfter"))}</p>` : ""}` : ""}
      ${r.status === "posted" && Auth.isOwner() ? `<div class="wh-reversal">${field(text("reverseReason"), `<input type="text" id="whReverseReason" ${disabled(!state.busy)}>`)}<button type="button" class="cust-btn" id="whReverseReceipt" ${disabled(!state.busy)}>${esc(text("reverse"))}</button></div>` : ""}
      ${Auth.isOwner() ? `<button type="button" class="cust-btn" id="whPurchaseLink">${esc(text("purchaseLink"))}</button>` : ""}
      ${!state.data.permissions?.can_write ? `<p>${esc(text("readonly"))}</p>` : ""}</div>
      <div class="cust-owner"><h3>${esc(text("recent"))}</h3>${(state.data.receipts || []).map(x => `<button type="button" class="wh-record" data-wh-receipt="${esc(x.id)}"><strong>${esc(x.batch_ref || x.supplier || x.id)}</strong><span>${esc(x.received_date || "—")} · ${esc(x.supplier)} · ${esc(text(x.status))}</span></button>`).join("") || `<p>${esc(text("emptyReceipts"))}</p>`}</div>${catalogNotice()}`;
  }
  function render() {
    const view = document.getElementById("inventoryView"); if (!view || !state.data || invScreen === "purchases") return;
    view.innerHTML = navigation() + commonHeader() + (invScreen === "opening" ? openingHtml() : invScreen === "receive" ? receiptHtml() : stockHtml());
    bindNavigation(view); bind(view);
  }
  function updateButtons() {
    const opening = document.getElementById("whApproveOpening"), receipt = document.getElementById("whPostReceipt");
    if (opening) opening.disabled = !openingCanApprove(); if (receipt) receipt.disabled = !receiptCanPost();
    const progress = document.getElementById("whCountProgress"); if (progress) { const p = openingProgress(state.opening); progress.textContent = `${text("countProgress")}: ${p.counted} / ${p.total}`; }
  }
  function markDirty(kind) { state[kind + "Dirty"] = true; state.info = ""; state.error = ""; if (kind === "opening") state.approvalChecked = false; cacheDrafts(); updateButtons(); }
  async function mutate(action, row, extra = {}) {
    if (state.busy) return null;
    const signature = action + JSON.stringify(row || extra);
    if (!state.keys.has(signature)) state.keys.set(signature, uuid());
    const idempotency_key = state.keys.get(signature);
    cacheDrafts();
    state.busy = true; state.error = ""; render();
    try {
      const body = row ? { action, p_row: { ...row, idempotency_key } } : { action, ...extra, idempotency_key };
      const result = await SupaEngine.warehouse(body);
      if (result.schema_version !== 1) throw new Error(text("unavailable"));
      state.keys.delete(signature); cacheDrafts(); return result;
    } catch (error) {
      const conflict = error.status === 409 || /revision|conflict/i.test(error.code || "");
      if (conflict) state.cacheConflict = true;
      state.error = conflict ? text("conflict") : error.message;
      return null;
    } finally { state.busy = false; render(); }
  }
  async function saveOpening() {
    if (!canWrite() || state.data.opening?.status === "approved") return;
    const o = state.opening;
    if ((o.lines || []).some(l => num(l.qty_base) !== null && num(l.qty_base) < 0)) { state.error = text("invalid"); render(); return; }
    const result = await mutate("opening_save", { id: o.id, expected_revision: o.revision, location_id: LOCATION, effective_date: CUTOVER,
      lines: (o.lines || []).map(l => ({ material_id: l.material_id, qty_base: num(l.qty_base), note: l.note || "" })) });
    if (!result?.opening) return;
    state.opening = clone(result.opening); state.openingDirty = false; state.info = text("saved"); state.data.opening = result.opening; cacheDrafts(); render();
  }
  async function approveOpening() {
    if (!openingCanApprove() || !await phConfirm(text("approveConfirm"), { ok: text("approve") })) return;
    const result = await mutate("opening_approve", null, { p_id: state.opening.id, p_revision: state.opening.revision });
    if (!result?.opening) return;
    state.openingDirty = false; state.approvalChecked = false; state.opening = clone(result.opening); state.data.opening = result.opening; cacheDrafts(); await load();
  }
  async function saveReceipt() {
    if (!canWrite() || ["posted", "reversed"].includes(state.receipt?.status)) return;
    const r = state.receipt;
    const lines = (r.lines || []).filter(l => l.material_id || num(l.qty) !== null || String(l.note || "").trim());
    if (lines.some(l => !isCountable(material(l.material_id)) || (num(l.qty) !== null && num(l.qty) <= 0))) { state.error = text("invalid"); render(); return; }
    const result = await mutate("receipt_save", { id: r.id, expected_revision: r.revision, location_id: LOCATION, received_date: r.received_date || null,
      batch_ref: String(r.batch_ref || "").trim(), supplier: String(r.supplier || "").trim(), invoice_id: r.invoice_id || null,
      payment_method: r.payment_method || "غير محدد", note: r.note || "", lines: lines.map(l => ({ line_id: l.line_id, material_id: l.material_id,
        qty: num(l.qty), unit: l.unit, units_per_pack: num(l.units_per_pack), conversion_note: l.conversion_note || "", invoice_line_no: l.invoice_line_no ?? null, note: l.note || "" })) });
    if (!result?.receipt) return;
    state.receipt = clone(result.receipt); state.receiptDirty = false; state.info = text("saved");
    state.data.receipts = [result.receipt, ...(state.data.receipts || []).filter(x => x.id !== result.receipt.id)]; cacheDrafts(); render();
  }
  async function postReceipt() {
    if (!receiptCanPost() || !await phConfirm(text("postConfirm"), { ok: text("post") })) return;
    const result = await mutate("receipt_post", null, { p_id: state.receipt.id, p_revision: state.receipt.revision });
    if (!result?.receipt) return;
    state.receipt = clone(result.receipt); state.receiptDirty = false; state.info = text("postedMessage"); cacheDrafts(); await load();
  }
  async function reverseReceipt() {
    if (state.busy || !Auth.isOwner() || state.receipt?.status !== "posted") return;
    const reason = document.getElementById("whReverseReason")?.value.trim();
    if (!reason) { state.error = text("invalid"); render(); return; }
    if (!await phConfirm(text("reverseConfirm"), { ok: text("reverse") })) return;
    const result = await mutate("receipt_reverse", null, { p_id: state.receipt.id, p_revision: state.receipt.revision, reason });
    if (!result?.receipt) return;
    state.receipt = clone(result.receipt); state.info = text("reversalSaved"); await load();
  }
  function bind(view) {
    const on = (id, event, fn) => view.querySelector("#" + id)?.addEventListener(event, fn);
    on("whRefresh", "click", load);
    on("whReloadSaved", "click", async () => {
      if (state.busy || !await phConfirm(text("reloadConfirm"), { ok: text("reloadSaved") })) return;
      try { localStorage.setItem(cacheKey() + ":conflict-backup", JSON.stringify({ opening: state.opening, receipt: state.receipt })); } catch (e) { /* لا نحذف الأصل من الخادم */ }
      state.openingDirty = false; state.receiptDirty = false; state.opening = null; state.receipt = null; state.approvalChecked = false;
      cacheDrafts(); await load();
    });
    on("whAsOf", "change", event => { state.asOf = event.target.value || today(); load(); });
    on("whSearch", "input", event => { state.query = event.target.value; const pos = event.target.selectionStart; render(); const input = document.getElementById("whSearch"); input?.focus(); try { input?.setSelectionRange(pos, pos); } catch (e) {} });
    on("whGroup", "change", event => { state.group = event.target.value; render(); });
    on("whOpeningSearch", "input", event => { state.openingQuery = event.target.value; const pos = event.target.selectionStart; render(); const input = document.getElementById("whOpeningSearch"); input?.focus(); try { input?.setSelectionRange(pos, pos); } catch (e) {} });
    on("whOpeningGroup", "change", event => { state.openingGroup = event.target.value; render(); });
    on("whOpeningChecked", "change", event => { state.approvalChecked = event.target.checked; updateButtons(); });
    on("whSaveOpening", "click", saveOpening); on("whApproveOpening", "click", approveOpening);
    view.querySelectorAll("[data-wh-count]").forEach(input => input.addEventListener("input", () => {
      if (!canWrite() || state.data.opening?.status === "approved") return;
      const id = input.dataset.whCount, m = material(id), q = num(input.value);
      const line = state.opening.lines.find(l => l.material_id === id);
      if (line) line.qty_base = q === null ? null : Math.round(q * baseDisplay(m).factor * 1e6) / 1e6;
      markDirty("opening");
    }));
    const header = { whReceiptDate: "received_date", whReceiptSupplier: "supplier", whReceiptRef: "batch_ref", whReceiptPayment: "payment_method", whReceiptInvoice: "invoice_id", whReceiptNote: "note" };
    Object.entries(header).forEach(([id, key]) => on(id, ["whReceiptPayment", "whReceiptInvoice", "whReceiptDate"].includes(id) ? "change" : "input", event => {
      if (!canWrite() || ["posted", "reversed"].includes(state.receipt?.status)) return;
      state.receipt[key] = event.target.value || (key === "invoice_id" || key === "received_date" ? null : "");
      if (key === "invoice_id") state.receipt.lines.forEach(line => { line.invoice_line_no = null; });
      markDirty("receipt"); if (key === "invoice_id") render();
    }));
    view.querySelectorAll("[data-wh-line-field]").forEach(input => input.addEventListener(input.tagName === "SELECT" ? "change" : "input", () => {
      if (!canWrite() || ["posted", "reversed"].includes(state.receipt?.status)) return;
      const row = input.closest("[data-wh-line]"), line = state.receipt.lines[Number(row.dataset.whLine)], key = input.dataset.whLineField;
      line[key] = ["qty", "units_per_pack", "invoice_line_no"].includes(key) ? num(input.value) : input.value;
      if (key === "material_id") { line.unit = baseDisplay(material(line.material_id) || { base_unit: "" }).unit; line.units_per_pack = null; line.conversion_note = ""; line.invoice_line_no = null; }
      if (key === "unit") { line.units_per_pack = null; line.conversion_note = ""; }
      markDirty("receipt");
      if (["material_id", "unit", "invoice_line_no"].includes(key)) render();
      else { const m = material(line.material_id), q = convertedQuantity(line, m); const target = row.querySelector("[data-wh-converted]"); if (target) target.textContent = `${text("basePreview")}: ${q === null ? "—" : q + " " + m.base_unit}`; }
    }));
    on("whAddReceiptLine", "click", () => { if (!canWrite()) return; state.receipt.lines.push(newLine()); markDirty("receipt"); render(); });
    view.querySelectorAll("[data-wh-remove]").forEach(btn => btn.addEventListener("click", () => {
      if (!canWrite()) return; state.receipt.lines.splice(Number(btn.dataset.whRemove), 1); markDirty("receipt"); render();
    }));
    on("whSaveReceipt", "click", saveReceipt); on("whPostReceipt", "click", postReceipt); on("whReverseReceipt", "click", reverseReceipt);
    on("whNewReceipt", "click", async () => { if (state.receiptDirty && !await phConfirm(text("localDraft"), { ok: text("newReceipt") })) return; state.receipt = newReceipt(); state.receiptDirty = false; state.info = ""; state.error = ""; cacheDrafts(); render(); });
    on("whPurchaseLink", "click", () => setActiveTab("purchases"));
    view.querySelectorAll("[data-wh-receipt]").forEach(btn => btn.addEventListener("click", async () => {
      if (state.receiptDirty && !await phConfirm(text("localDraft"), { ok: text("recent") })) return;
      const receipt = (state.data.receipts || []).find(r => r.id === btn.dataset.whReceipt);
      if (receipt) { state.receipt = clone(receipt); state.receiptDirty = false; state.error = ""; cacheDrafts(); render(); }
    }));
  }
  return { load, navigation, bindNavigation,
    test: { state, text, num, isCountable, convertedQuantity, receiptComplete, invoiceSourceLine, invoiceQuantityUnknown, openingProgress, openingCanApprove, receiptCanPost, quantity,
      openingDraft, newReceipt, saveOpening, saveReceipt, approveOpening, postReceipt, reverseReceipt, cacheDrafts, restoreDrafts, render } };
})();
