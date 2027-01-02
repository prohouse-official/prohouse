// ==================== محرك Supabase فائق السرعة لـ Pro House ====================
// الإصدار المقوّى v3.1 — يشتغل مع supabase_hardening.sql
// كل طلب بيرسل هيدر x-session-token (جلسة الموظف)، والمصادقة صارت داخل الداتابيس.
// ما في أي وصول بدون جلسة صالحة — لا قراءة ولا كتابة ولا حذف.

const SupaEngine = (() => {
  const PIN_SALT = "prohouse-2026-salt";

  async function sha256(str) {
    const encoder = new TextEncoder();
    const data = encoder.encode(PIN_SALT + str);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
  }

  // توكن الجلسة الحالي — الداتابيس بيتحقق منه بكل طلب عبر هيدر x-session-token
  function sessionToken() {
    try {
      if (typeof Auth !== "undefined" && Auth.getToken) return Auth.getToken();
      return localStorage.getItem("ph_token") || "";
    } catch (e) {
      return "";
    }
  }

  function getHeaders(extraHeaders) {
    return {
      "apikey": SUPABASE_ANON_KEY,
      "Authorization": "Bearer " + SUPABASE_ANON_KEY,
      "Content-Type": "application/json",
      "x-session-token": sessionToken(),
      "Prefer": "return=representation",
      ...(extraHeaders || {})
    };
  }

  // دوال السيرفر (Edge Functions): بدون "Prefer" — هالهيدر خاص بقاعدة البيانات، والمتصفح كان يوقف الطلب بسببه
  function fnHeaders() {
    const h = getHeaders();
    delete h.Prefer;
    return h;
  }

  function assertWritable() {
    if (typeof Auth !== "undefined" && Auth.isReadOnly && Auth.isReadOnly()) throw new Error("حساب المحاسب للقراءة فقط");
  }

  async function query(endpoint, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    if (method !== "GET" && !endpoint.startsWith("rpc/")) assertWritable();
    if (method === "GET" && endpoint.startsWith("daily_entries?") && !window.PH_DEMO &&
        typeof Auth !== "undefined" && ["chef","kitchen"].includes(Auth.role())) {
      endpoint = endpoint.replace("daily_entries?", "ph_kitchen_entries?");
    }
    const url = SUPABASE_URL + "/rest/v1/" + endpoint;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    let res;
    try {
      res = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: getHeaders(options.headers)
      });
    } finally {
      clearTimeout(timeoutId);
    }
    if (!res.ok) {
      // رسائل الخطأ العربية اللي بترجع من الداتابيس (raise exception) بينعرضوا زي ما هني
      let msg = "";
      try {
        const errJson = await res.json();
        msg = errJson.message || errJson.error || errJson.hint || "";
      } catch (e) { /* مو JSON */ }
      const err = new Error(msg || `Supabase error [${res.status}]`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  // الداتابيس بترجّع ١٠٠٠ سطر كحد أقصى بالطلب — التقارير الطويلة (شهر لكل الفروع = ٤٠٠٠+ سطر)
  // كانت تنقص بدون ما حد ينتبه. هاد بيجيب كل الصفحات ورا بعض بترتيب ثابت.
  const PAGE = 1000;
  async function queryAll(endpoint, order) {
    const sep = endpoint.includes("?") ? "&" : "?";
    const page = async (offset) => (await query(`${endpoint}${sep}order=${order}&limit=${PAGE}&offset=${offset}`)) || [];
    const out = await page(0);
    if (out.length < PAGE) return out;
    // تقرير طويل: منجيب ٤ صفحات مع بعض بدل وحدة ورا التانية
    for (let offset = PAGE; ; offset += PAGE * 4) {
      const batch = await Promise.all([0, 1, 2, 3].map(k => page(offset + k * PAGE)));
      for (const rows of batch) {
        out.push(...rows);
        if (rows.length < PAGE) return out;
      }
    }
  }

  // أعمدة ميتا اليوم بدون الصور (الصور كبيرة وبتنجاب لحالها لما تنعرض) + عدد الصور محسوب بالداتابيس
  const META_COLS = "date,branch,employee_name,payments_report_link,removed_item_ids,remaining_removed_item_ids,saved_at,updated_at,photos_count";

  // أرقام بتترجع من الداتابيس: فاضي = null (بلا قيمة)، عدا هيك رقم
  function numOrNull(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return isNaN(n) ? null : n;
  }

  // نداء دالة بالداتابيس (RPC) — الجلسة بتنبعت بالهيدر متل كل الطلبات
  // قراءة جدول بمسار REST (للشاشات اللي بدها استعلام مباشر)
  async function rpcGet(endpoint) { return query(endpoint); }

  async function rpc(name, body) {
    return query("rpc/" + name, { method: "POST", body: JSON.stringify(body || {}) });
  }

  // --- تسجيل الدخول والمصادقة ---
  // الشيك الفعلي للرقم السري صار داخل دالة login بالداتابيس (ما حد يقدر يقرأ جدول
  // الموظفين ولا يشوف الهاشات من المتصفح)
  async function login(pin) {
    const data = await query("rpc/login", {
      method: "POST",
      body: JSON.stringify({ p_pin: String(pin == null ? "" : pin) })
    });
    if (!data || !data.token) throw new Error("تعذر تسجيل الدخول");
    const emp = data.employee || {};
    // الأسماء من جدول الموظفين (كانت مكتوبة هون ثابتة وتغطّي على أي تعديل)
    const finalName = (emp.name && !emp.name.includes("?") ? emp.name : "موظف");
    const isBranchUser = emp.id === "emp_6" || emp.role === "employee" || emp.role === "branch_staff";
    const finalRole = isBranchUser ? "branch_staff" : emp.role;
    return {
      token: data.token,
      employee: {
        id: emp.id,
        name: finalName,
        role: finalRole,
        // محمد البلول: عبداللطيف جميل دايماً. أي موظف فرع ثاني: فروعه المسجلة له
            // الفروع من جدول الموظفين — موظف بدون فرع ما بينحط تلقائي بعبداللطيف
            branches: (emp.branches || "").split(",").map(s => s.trim()).filter(Boolean)
      }
    };
  }

  async function changePin(employee, { currentPin, newPin }) {
    await query("rpc/change_pin", {
      method: "POST",
      body: JSON.stringify({ p_current: String(currentPin || ""), p_new: String(newPin || "") })
    });
    return { ok: true };
  }

  // --- قراءة الأصناف ---
  async function getItems(all) {
    const filter = all ? "" : "&active=eq.true";
    const res = await query(`items?select=*${filter}&order=sort_order.asc,id.asc`);
    return (res || []).map(r => ({
      id: r.id,
      category: r.category,
      name: r.name,
      unit: r.unit,
      hasCustomName: r.has_custom_name,
      panSize: r.pan_size || "",
      optional: !!r.optional,
      branches: r.branches,
      active: r.active,
      sortOrder: r.sort_order,
      updatedAt: r.updated_at
    }));
  }

  async function saveItem(payload) {
    const id = payload.id || (crypto.randomUUID ? crypto.randomUUID() : "it_" + Date.now());
    const body = {
      id,
      category: payload.category,
      name: payload.name,
      unit: payload.unit,
      has_custom_name: !!payload.hasCustomName,
      pan_size: payload.panSize || "",
      optional: !!payload.optional,
      branches: payload.branches || "",
      kind: payload.kind === "snack" ? "snack" : "juice",
      active: payload.active !== false,
      sort_order: payload.sortOrder || 0,
      updated_at: new Date().toISOString()
    };
    await query("items", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(body)
    });
    return { id };
  }

  async function deleteItem(payload) {
    await query(`items?id=eq.${payload.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: false, updated_at: new Date().toISOString() })
    });
    return { id: payload.id };
  }

  // --- العصائر: إدارة القائمة (كانت ناقصة — الحفظ كان بيرجع للباك اند القديم) ---
  async function saveJuice(payload) {
    const id = payload.id || (crypto.randomUUID ? crypto.randomUUID() : "ju_" + Date.now());
    const body = {
      id,
      name: payload.name,
      unit: payload.unit || "",
      tabsense_name: payload.tabsenseName || payload.tabsense_name || "",
      branches: payload.branches || "",
      active: payload.active !== false,
      sort_order: payload.sortOrder || 0,
      updated_at: new Date().toISOString()
    };
    await query("juices", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(body)
    });
    return { id };
  }

  async function deleteJuice(payload) {
    await query(`juices?id=eq.${payload.id}`, {
      method: "PATCH",
      body: JSON.stringify({ active: false, updated_at: new Date().toISOString() })
    });
    return { id: payload.id };
  }

  // ضمان وجود كل الأصناف في جدول items لتفادي رفض الحفظ بسبب قيود المفتاح الأجنبي (Foreign Key)
  async function ensureItemsExist(items, branch) {
    if (!items || !items.length) return;
    try {
      const dbItems = await query("items?select=id");
      const existingIds = new Set((dbItems || []).map(i => i.id));
      const missing = [];
      const seen = new Set();
      items.forEach(it => {
        const id = it.itemId || it.id;
        if (!id || existingIds.has(id) || seen.has(id)) return;
        seen.add(id);
        missing.push({
          id: id,
          category: it.category || "عام",
          name: it.itemName || it.name || id,
          unit: it.unit || "جرام",
          has_custom_name: true,
          branches: branch || "",
          // صنف انعمل تلقائي من الحفظ: يطلع بس باليوم اللي انسجل فيه
          optional: true,
          active: true,
          sort_order: 99,
          updated_at: new Date().toISOString()
        });
      });

      if (missing.length > 0) {
        await query("items", {
          method: "POST",
          headers: { "Prefer": "resolution=merge-duplicates" },
          body: JSON.stringify(missing)
        });
      }
    } catch (e) {
      console.warn("ensureItemsExist note:", e.message || e);
    }
  }

  // --- مخطّطات مشتركة بين القراءات ---
  function mapEntry(e) {
    return {
      date: e.date,
      branch: e.branch,
      itemId: e.item_id,
      itemName: e.item_name,
      unit: e.unit,
      confirmed: e.confirmed,
      received: e.received,
      returned: e.returned,
      cookName: e.cook_name,
      notes: e.notes,
      remaining: e.remaining,
      remainingWeight: e.remaining_weight,
      remainingSauce: e.remaining_sauce,
      remainingNotes: e.remaining_notes,
      savedAt: e.saved_at
    };
  }

  function mapMeta(m) {
    if (!m) return null;
    let removedItemIds = [];
    if (m.removed_item_ids) {
      if (Array.isArray(m.removed_item_ids)) {
        removedItemIds = m.removed_item_ids;
      } else if (typeof m.removed_item_ids === "string") {
        try { removedItemIds = JSON.parse(m.removed_item_ids); } catch(e){}
      }
    }
    if ((m.removed_item_ids === null || m.removed_item_ids === undefined) && m.payments_report_link && typeof m.payments_report_link === "string" && m.payments_report_link.startsWith("{")) {
      try {
        const parsed = JSON.parse(m.payments_report_link);
        if (parsed && Array.isArray(parsed._removedItemIds)) {
          removedItemIds = parsed._removedItemIds;
        }
      } catch(e){}
    }
    return {
      date: m.date,
      branch: m.branch,
      employeeName: m.employee_name,
      salesReportLink: m.sales_report_link,
      photosCount: m.photos_count,
      paymentsReportLink: m.payments_report_link,
      removedItemIds: Array.isArray(removedItemIds) ? removedItemIds : [],
      // الأصناف اللي انشالت من جرد المتبقي بس (ما تمس الاستلام)
      remainingRemovedItemIds: Array.isArray(m.remaining_removed_item_ids) ? m.remaining_removed_item_ids : [],
      savedAt: m.saved_at,
      updatedAt: m.updated_at
    };
  }

  // --- تقرير الاستلام وميتا اليوم (DailyEntries & DayMeta) ---
  async function getDay(date, branch) {
    const [entries, meta] = await Promise.all([
      query(`daily_entries?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`),
      query(`day_meta?select=${META_COLS}&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`)
    ]);

    const mappedMeta = meta && meta[0] ? mapMeta(meta[0]) : null;
    const removedItemIds = (mappedMeta && Array.isArray(mappedMeta.removedItemIds)) ? mappedMeta.removedItemIds : [];

    return {
      date,
      branch,
      meta: mappedMeta,
      items: (entries || []).map(mapEntry),
      removedItemIds: removedItemIds,
      remainingRemovedItemIds: (mappedMeta && mappedMeta.remainingRemovedItemIds) || []
    };
  }

  async function saveDay(payload) {
    const { date, branch, items, employeeName, salesReportLink, paymentsReportLink, removedItemIds } = payload;
    const remIds = Array.isArray(removedItemIds) ? removedItemIds : [];

    // الميتا: منكتب بس الأعمدة اللي إلها علاقة بالاستلام. الصور (sales_report_link) وقائمة الفحص
    // (payments_report_link) إلهم دوال ذرّية بالداتابيس — ما منرجع نكتبهم من نسخة قديمة.
    const metaBody = { date, branch, updated_at: new Date().toISOString() };
    if (employeeName) metaBody.employee_name = employeeName;
    if (Array.isArray(removedItemIds)) metaBody.removed_item_ids = remIds;
    if (salesReportLink !== undefined) metaBody.sales_report_link = salesReportLink;
    if (paymentsReportLink !== undefined) metaBody.payments_report_link = paymentsReportLink;
    await query("day_meta", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(metaBody)
    }).catch(e => console.warn("day_meta save error:", e));

    // إزالة الأصناف المستبعدة نهائياً من daily_entries لهذا اليوم والفرع
    if (remIds.length > 0) {
      const idList = remIds.map(id => `"${encodeURIComponent(id)}"`).join(",");
      await query(`daily_entries?date=eq.${date}&branch=eq.${encodeURIComponent(branch)}&item_id=in.(${idList})`, {
        method: "DELETE"
      }).catch(e => console.warn("delete removed daily_entries error:", e));
    }

    if (items && items.length) {
      await ensureItemsExist(items, branch);
      const rows = items.map(it => ({
        date,
        branch,
        item_id: it.itemId,
        item_name: it.itemName || "",
        unit: it.unit || "",
        confirmed: !!it.confirmed,
        received: it.received === "" || it.received == null ? 0 : Number(it.received),
        returned: it.returned === "" || it.returned == null ? 0 : Number(it.returned),
        cook_name: it.cookName || "",
        notes: it.notes || "",
        saved_at: new Date().toISOString()
      }));

      // on_conflict: التحديث يصير على مفتاح (اليوم + الفرع + الصنف)
      await query("daily_entries?on_conflict=date,branch,item_id", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(rows)
      });
    }

    return { date, branch, savedAt: new Date().toISOString() };
  }

  // حفظ تقرير المتبقي: بيحدّث أعمدة المتبقي فقط على نفس صف اليوم
  async function saveRemainingReport(payload) {
    const { date, branch, items, removedItemIds } = payload;
    const day = `date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`;

    // ✕ بالجرد: الصنف اللي انستلم منه = "خلص" → متبقيه 0 وبيضل بالحسبة (مستلمه لازم ينحسب قدام المبيعات).
    // الصنف اللي ما انستلم = "ما ينجرد اليوم" → ينمسح متبقيه بس وبيدخل بقائمة المشالة. الاستلام ما ينمسح أبداً.
    if (Array.isArray(removedItemIds)) {
      let remIds = removedItemIds;
      if (remIds.length > 0) {
        const idList = remIds.map(id => `"${encodeURIComponent(id)}"`).join(",");
        let rows = [];
        try { rows = (await query(`daily_entries?select=item_id,received,cook_name,remaining&${day}&item_id=in.(${idList})`)) || []; }
        catch (e) { if (payload.finalizing) throw e; console.warn("read removed rows error:", e); }
        const finished = rows.filter(r => Number(r.received) > 0).map(r => r.item_id);
        const finishedSet = new Set(finished);
        const q = (ids) => ids.map(id => `"${encodeURIComponent(id)}"`).join(",");
        if (finished.length) {
          await query(`daily_entries?${day}&item_id=in.(${q(finished)})`, {
            method: "PATCH",
            body: JSON.stringify({ remaining: 0, remaining_weight: 0, remaining_sauce: null, saved_at: new Date().toISOString() })
          }).catch(e => { if(payload.finalizing) throw e; console.warn("finished=0 error:", e); });
        }
        remIds = remIds.filter(id => !finishedSet.has(id));
        if (remIds.length) {
          await query(`daily_entries?${day}&item_id=in.(${q(remIds)})`, {
            method: "PATCH",
            body: JSON.stringify({ remaining: null, remaining_weight: null, remaining_sauce: null, remaining_notes: null })
          }).catch(e => { if(payload.finalizing) throw e; console.warn("clear remaining error:", e); });
          // صف ما فيه استلام ولا اسم طبخة ما إله لزوم
          const empty = rows.filter(r => remIds.includes(r.item_id) && !(Number(r.received) > 0) && !String(r.cook_name || "").trim()).map(r => r.item_id);
          if (empty.length) await query(`daily_entries?${day}&item_id=in.(${q(empty)})`, { method: "DELETE" }).catch(e => { if(payload.finalizing) throw e; console.warn("delete empty rows error:", e); });
        }
      }
      await query("day_meta", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify({ date, branch, remaining_removed_item_ids: remIds, updated_at: new Date().toISOString() })
      }).catch(e => { if(payload.finalizing) throw e; console.warn("saveRemainingReport day_meta error:", e); });
    }

    if (items && items.length) {
      await ensureItemsExist(items, branch);
      const rows = items.map(it => ({
        date,
        branch,
        item_id: it.itemId,
        item_name: it.itemName || "",
        unit: it.unit || "",
        remaining: numOrNull(it.remainingWeight) ?? numOrNull(it.remaining),
        remaining_weight: numOrNull(it.remainingWeight),
        remaining_sauce: numOrNull(it.remainingSauce),
        remaining_notes: it.notes || null, // ملاحظة المتبقي بخانتها — ما بتلمس ملاحظة الاستلام
        saved_at: new Date().toISOString()
      }));

      await query("daily_entries?on_conflict=date,branch,item_id", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(rows)
      });
    }
    return { date, branch, savedAt: new Date().toISOString() };
  }

  // --- طلبيات الغد (TomorrowOrders) ---
  // أسماء الطبخات اللي انكتبت على أصناف الشيف آخر 120 يوم (ذاكرة الأسماء)
  async function getRecentCookNames() {
    const since = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
    const [a, b] = await Promise.all([
      queryAll(`daily_entries?select=item_id,cook_name&cook_name=neq.&date=gte.${since}`, "id"),
      queryAll(`tomorrow_orders?select=item_id,cook_name&cook_name=neq.&date=gte.${since}`, "id")
    ]);
    return [...(a || []), ...(b || [])].map(r => ({ itemId: r.item_id, cookName: r.cook_name }));
  }

  async function getTomorrowOrder(date, branch) {
    const res = await query(`tomorrow_orders?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
    return (res || []).map(r => ({
      date: r.date,
      branch: r.branch,
      itemId: r.item_id,
      itemName: r.item_name,
      unit: r.unit,
      qty: r.qty,
      notes: r.notes,
      cookName: r.cook_name || "",
      employeeName: r.employee_name
    }));
  }

  // الأصناف اللي انشالت من طلبية يوم وفرع (✕) — كانت تنحفظ بالذاكرة بس، فترجع بعد أي تحديث
  async function getTomorrowRemoved(date, branch) {
    const res = await query(`tomorrow_meta?select=removed_item_ids&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
    const v = res && res[0] && res[0].removed_item_ids;
    return Array.isArray(v) ? v : [];
  }

  async function saveTomorrowOrder(payload) {
    const { date, branch, items, employeeName, removedItemIds } = payload;

    // استبدال كامل لطلبية نفس اليوم والفرع (نفس سلوك النظام القديم) — عشان لو
    // الموظف شال صنف من الطلبية، ما يضل صف قديم إله بيرجع يبيّن بالمقارنة
    // أول شي منحفظ الصفوف (upsert)، وبعدين منشيل بس الأصناف اللي انشالت من الطلبية —
    // قبل كان يمسح الطلبية كاملة ثم يكتبها، فأي فشل بالنص كان يضيّع الطلبية.
    const keepIds = (items || []).map(it => it.itemId).filter(Boolean);
    if (items && items.length) {
      await ensureItemsExist(items, branch);
      const rows = items.map(it => ({
        date,
        branch,
        item_id: it.itemId,
        item_name: it.itemName || "",
        unit: it.unit || "",
        qty: it.qty === "" || it.qty == null ? 0 : Number(it.qty),
        notes: it.notes || "",
        cook_name: it.cookName || "",
        employee_name: employeeName || "",
        saved_at: new Date().toISOString()
      }));

      await query("tomorrow_orders?on_conflict=date,branch,item_id", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(rows)
      });
    }
    const notIn = keepIds.length ? `&item_id=not.in.(${keepIds.map(id => `"${encodeURIComponent(id)}"`).join(",")})` : "";
    await query(`tomorrow_orders?date=eq.${date}&branch=eq.${encodeURIComponent(branch)}${notIn}`, { method: "DELETE" });
    if (Array.isArray(removedItemIds)) {
      await query("tomorrow_meta?on_conflict=date,branch", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify({ date, branch, removed_item_ids: removedItemIds, updated_at: new Date().toISOString() })
      });
    }
    return { date, branch, savedAt: new Date().toISOString() };
  }

  // --- سجل الهدر (WasteLog) ---
  async function getWasteReport(date, branch) {
    const res = await query(`waste_log?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
    return {
      date,
      branch,
      items: (res || []).map(r => ({
        id: r.id,
        date: r.date,
        branch: r.branch,
        itemId: r.item_id,
        itemName: r.item_name,
        unit: r.unit,
        qty: r.qty,
        reason: r.reason,
        notes: r.notes,
        employeeName: r.employee_name,
        timestamp: r.timestamp
      }))
    };
  }

  async function saveWasteReport(payload) {
    const { date, branch, items } = payload;
    // منحفظ (upsert) أول، وبعدين منشيل بس السجلات اللي انحذفت — بدل ما نمسح اليوم كامل ونكتبه
    (items || []).forEach(it => { if (!it.id) it.id = crypto.randomUUID ? crypto.randomUUID() : "wst_" + Date.now() + Math.random(); });
    const keepIds = (items || []).map(it => String(it.id));
    if (items && items.length) {
      const rows = items.map(it => ({
        id: it.id,
        date,
        branch,
        item_id: it.itemId || "",
        item_name: it.itemName || "",
        unit: it.unit || "",
        qty: it.qty === "" || it.qty == null ? 0 : Number(it.qty),
        reason: it.reason || "",
        notes: it.notes || "",
        employee_name: it.employeeName || "",
        timestamp: it.timestamp || "",
        saved_at: new Date().toISOString()
      }));

      await query("waste_log?on_conflict=id", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(rows)
      });
    }
    const notIn = keepIds.length ? `&id=not.in.(${keepIds.map(id => `"${encodeURIComponent(id)}"`).join(",")})` : "";
    await query(`waste_log?date=eq.${date}&branch=eq.${encodeURIComponent(branch)}${notIn}`, { method: "DELETE" });
    return { date, branch, count: (items || []).length };
  }

  // --- جرد العصيرات (Juices & Counts) ---
  async function getJuices(all) {
    const filter = all ? "" : "&active=eq.true";
    const res = await query(`juices?select=*${filter}&order=sort_order.asc,id.asc`);
    return (res || []).map(r => ({
      id: r.id,
      name: r.name,
      unit: r.unit,
      tabsenseName: r.tabsense_name,
      receiveNames: r.receive_names || "",
      branches: r.branches,
      kind: r.kind || "juice",
      active: r.active,
      sortOrder: r.sort_order
    }));
  }

  async function getJuiceDay(date, branch) {
    const prevDate = addDaysStr(date, -1);
    const [todayItems, prevItems, sales, productSales] = await Promise.all([
      query(`juice_counts?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`),
      query(`juice_counts?select=*&date=eq.${prevDate}&branch=eq.${encodeURIComponent(branch)}`),
      query(`juice_sales?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`),
      // مبيعات كل المنتجات (تابسنس/فوديكس) — عشان أي صنف بالجرد (بروتين بار…) تنسحب مبيعاته
      query(`tabsense_product_sales?select=product,qty&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`).catch(() => [])
    ]);

    const prevCounted = {};
    (prevItems || []).forEach(r => { prevCounted[r.juice_id] = r.counted; });

    return {
      date,
      branch,
      items: (todayItems || []).map(r => ({
        juiceId: r.juice_id,
        juiceName: r.juice_name,
        unit: r.unit,
        opening: r.opening,
        added: r.added,
        sold: r.sold,
        counted: r.counted,
        notes: r.notes,
        employeeName: r.employee_name
      })),
      prevCounted,
      sales: [...(productSales || []).map(r => ({ productName: r.product, qty: Number(r.qty) || 0 })),
        ...(sales || []).map(r => ({ productName: r.product_name, qty: r.qty }))]
    };
  }

  async function saveJuiceDay(payload) {
    const { date, branch, items, employeeName } = payload;
    if (items && items.length) {
      const rows = items.map(it => ({
        date,
        branch,
        juice_id: it.juiceId,
        juice_name: it.juiceName || "",
        unit: it.unit || "",
        opening: Number(it.opening) || 0,
        added: Number(it.added) || 0,
        sold: Number(it.sold) || 0,
        counted: Number(it.counted) || 0,
        notes: it.notes || "",
        employee_name: employeeName || "",
        saved_at: new Date().toISOString()
      }));

      await query("juice_counts?on_conflict=date,branch,juice_id", {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(rows)
      });
    }
    return { date, branch, savedAt: new Date().toISOString() };
  }

  // --- الإعدادات والموظفين ---
  async function getSettings() {
    const res = await query("settings?select=*");
    const out = {};
    (res || []).forEach(r => { out[r.key] = r.value; });
    return out;
  }

  async function saveSettings(payload) {
    const entries = Object.keys(payload).map(k => ({
      key: k,
      value: String(payload[k]),
      updated_at: new Date().toISOString()
    }));
    await query("settings", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(entries)
    });
    return getSettings();
  }

  // ملاحظة: عمود الرقم السري (pin) ما عاد قابل للقراءة من المتصفح نهائياً —
  // حتى لو حاول حد، الداتابيس بترفض الطلب
  async function getEmployees() {
    const res = await query("employees?select=id,name,role,branches,active&active=eq.true");
    return (res || []).map(r => ({
      id: r.id,
      name: r.name,
      pin: "••••",
      role: r.role,
      branches: r.branches,
      active: r.active
    }));
  }

  // --- المبيعات والتقارير الشاملة ---
  async function getSalesByCategory(start, end, branch) {
    const branchFilter = branch ? `&branch=eq.${encodeURIComponent(branch)}` : "";
    const res = await queryAll(`tabsense_sales?select=*&date=gte.${start}&date=lte.${end}${branchFilter}`, "id");
    return (res || []).map(r => ({
      date: r.date,
      branch: r.branch,
      category: r.category,
      qty: r.qty
    }));
  }

  // مبيعات المنتجات لفرع وفترة (عشان نشيل الأصناف اللي تنعمل حسب الطلب من المتوسط)
  async function getProductSales(start, end, branch) {
    const res = await queryAll(`tabsense_product_sales?select=date,product,qty&date=gte.${start}&date=lte.${end}&branch=eq.${encodeURIComponent(branch)}`, "date,product");
    return (res || []).map(r => ({ date: r.date, product: r.product, qty: Number(r.qty || 0) }));
  }

  // تفاصيل تابسنس للفترة: مبيعات كل منتج + الإضافات + طرق الدفع (طرق الدفع بترجع للمالك بس)
  async function getTabsenseDetails(start, end) {
    const range = `date=gte.${start}&date=lte.${end}`;
    const [products, modifiers, payments] = await Promise.all([
      queryAll(`tabsense_product_sales?select=date,branch,product,qty&${range}`, "date,branch,product").catch(() => []),
      queryAll(`tabsense_modifier_sales?select=date,branch,modifier,option,qty&${range}`, "date,branch,modifier,option").catch(() => []),
      queryAll(`tabsense_payments?select=date,branch,channel,amount,transactions&${range}`, "date,branch,channel").catch(() => [])
    ]);
    return { products: products || [], modifiers: modifiers || [], payments: payments || [] };
  }

  async function getReport(start, end, branchFilter) {
    let bf = "";
    if (branchFilter && branchFilter.length) {
      const branchesArr = Array.isArray(branchFilter) ? branchFilter : branchFilter.split(",");
      bf = `&branch=in.(${branchesArr.map(b => `"${b.trim()}"`).join(",")})`;
    }

    const [entries, metaRows, tabsense, juices] = await Promise.all([
      queryAll(`daily_entries?select=*&date=gte.${start}&date=lte.${end}${bf}`, "id"),
      queryAll(`day_meta?select=date,branch,employee_name&date=gte.${start}&date=lte.${end}${bf}`, "date,branch"),
      queryAll(`tabsense_sales?select=*&date=gte.${start}&date=lte.${end}${bf}`, "id"),
      queryAll(`juice_sales?select=*&date=gte.${start}&date=lte.${end}${bf}`, "id")
    ]);

    const byDateBranch = {};
    (entries || []).forEach(r => {
      const k = r.date + "||" + r.branch;
      if (!byDateBranch[k]) byDateBranch[k] = [];
      byDateBranch[k].push(mapEntry(r));
    });

    const days = Object.keys(byDateBranch).sort().map(k => {
      const [date, branch] = k.split("||");
      const m = (metaRows || []).find(x => x.date === date && x.branch === branch) || null;
      return {
        date,
        branch,
        meta: m ? { employeeName: m.employee_name } : null,
        items: byDateBranch[k]
      };
    });

    // حساب الإجماليات
    const totalsMap = {};
    (entries || []).forEach(r => {
      if (!totalsMap[r.item_id]) {
        totalsMap[r.item_id] = { itemId: r.item_id, itemName: r.item_name, unit: r.unit, totalReceived: 0, totalReturned: 0, dayCount: 0 };
      }
      const t = totalsMap[r.item_id];
      const rec = Number(r.received) || 0;
      const ret = Number(r.returned) || 0;
      t.totalReceived += rec;
      t.totalReturned += ret;
      if (rec > 0) t.dayCount++;
    });

    const totals = Object.keys(totalsMap).map(id => {
      const t = totalsMap[id];
      t.avgDaily = t.dayCount > 0 ? t.totalReceived / t.dayCount : null;
      t.returnPct = t.totalReceived > 0 ? t.totalReturned / t.totalReceived : null;
      t.flagged = t.returnPct !== null && t.returnPct >= 0.30;
      return t;
    });

    return {
      days,
      totals,
      flaggedCount: totals.filter(t => t.flagged).length,
      tabsenseSales: tabsense || [],
      juiceSales: juices || []
    };
  }

  // أعلى نسب الإرجاع — نسخة خفيفة (بس جدول الإدخالات + الإعدادات)
  async function getFlaggedItems(start, end, branchFilter) {
    let bf = "";
    if (branchFilter && branchFilter.length) {
      const branchesArr = Array.isArray(branchFilter) ? branchFilter : branchFilter.split(",");
      bf = `&branch=in.(${branchesArr.map(b => `"${b.trim()}"`).join(",")})`;
    }

    const [entries, settings] = await Promise.all([
      queryAll(`daily_entries?select=item_id,item_name,unit,received,returned&date=gte.${start}&date=lte.${end}${bf}`, "id"),
      getSettings()
    ]);

    const returnThreshold = settings && settings.returnThresholdPct !== undefined && settings.returnThresholdPct !== ""
      ? Number(settings.returnThresholdPct) : 0.30;

    const totalsMap = {};
    (entries || []).forEach(r => {
      if (!totalsMap[r.item_id]) {
        totalsMap[r.item_id] = { itemId: r.item_id, itemName: r.item_name, unit: r.unit, totalReceived: 0, totalReturned: 0, dayCount: 0 };
      }
      const t = totalsMap[r.item_id];
      const rec = Number(r.received) || 0;
      const ret = Number(r.returned) || 0;
      t.totalReceived += rec;
      t.totalReturned += ret;
      if (rec > 0) t.dayCount++;
    });

    const flagged = [];
    Object.keys(totalsMap).forEach(id => {
      const t = totalsMap[id];
      t.avgDaily = t.dayCount > 0 ? t.totalReceived / t.dayCount : null;
      t.returnPct = t.totalReceived > 0 ? t.totalReturned / t.totalReceived : null;
      t.flagged = t.returnPct !== null && t.returnPct >= returnThreshold;
      if (t.flagged) flagged.push(t);
    });
    return flagged;
  }

  // --- الداشبورد المجمّع: كل الفروع بنداء واحد ---
  // نفس شكل البيانات اللي الواجهة بتتوقعها من الباك اند القديم، فالداشبورد بيضل
  // سريع بعد الهجرة وما بيلزمه يلمس الشيت.
  async function getDashboard(date) {
    const prevDate = addDaysStr(date, -1);
    const nextDate = addDaysStr(date, 1);

    const [todayRows, yestRows, metaRows, tomorrowRows, jCounts, jSales, settings] = await Promise.all([
      query(`daily_entries?select=*&date=eq.${date}`),
      query(`daily_entries?select=*&date=eq.${prevDate}`),
      query(`day_meta?select=${META_COLS}&date=in.(${date},${prevDate})`),
      query(`tomorrow_orders?select=*&date=eq.${nextDate}`),
      query(`juice_counts?select=*&date=in.(${date},${prevDate})`),
      query(`juice_sales?select=*&date=eq.${date}`),
      getSettings()
    ]);

    // الفروع من الإعدادات + أي فرع ظهر بالبيانات
    const branches = [];
    const addBranch = (b) => { if (b && branches.indexOf(b) === -1) branches.push(b); };
    ((settings && settings.branches) || DEFAULT_BRANCHES_FALLBACK).split(",").forEach(b => addBranch(b.trim()));
    [].concat(todayRows || [], tomorrowRows || []).forEach(r => addBranch(r.branch));

    function dayShape(rowSource, d, b) {
      const meta = (metaRows || []).find(m => m.date === d && m.branch === b) || null;
      return {
        date: d,
        branch: b,
        meta: mapMeta(meta),
        items: (rowSource || []).filter(r => r.date === d && r.branch === b).map(mapEntry)
      };
    }

    const out = {};
    branches.forEach(b => {
      const prevCounted = {};
      (jCounts || []).filter(r => r.date === prevDate && r.branch === b)
        .forEach(r => { prevCounted[r.juice_id] = r.counted; });

      out[b] = {
        today: dayShape(todayRows, date, b),
        yesterday: dayShape(yestRows, prevDate, b),
        tomorrow: (tomorrowRows || []).filter(r => r.date === nextDate && r.branch === b).map(r => ({
          date: r.date,
          branch: r.branch,
          itemId: r.item_id,
          itemName: r.item_name,
          unit: r.unit,
          qty: r.qty,
          notes: r.notes,
          employeeName: r.employee_name
        })),
        juiceDay: {
          date,
          branch: b,
          items: (jCounts || []).filter(r => r.date === date && r.branch === b).map(r => ({
            juiceId: r.juice_id,
            juiceName: r.juice_name,
            unit: r.unit,
            opening: r.opening,
            added: r.added,
            sold: r.sold,
            counted: r.counted,
            notes: r.notes,
            employeeName: r.employee_name
          })),
          prevCounted,
          sales: (jSales || []).filter(r => r.date === date && r.branch === b).map(r => ({ productName: r.product_name, qty: r.qty }))
        }
      };
    });

    return { date, branches: out };
  }

  // --- صور الفحص البصري والمعاينة الميدانية (Inspection Photos) ---
  async function getInspectionPhotos(date, branch) {
    try {
      const res = await query(`day_meta?select=sales_report_link&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
      if (!res || !res.length || !res[0].sales_report_link) return [];
      const raw = res[0].sales_report_link;
      if (raw.startsWith("[") || raw.startsWith("{")) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.photos)) return parsed.photos;
      }
      return [];
    } catch (e) {
      console.warn("getInspectionPhotos error:", e);
      return [];
    }
  }

  // حفظ/حذف الصور ذرّي بالداتابيس (قفل للصف) — جهازين بيرفعوا صور سوا ما بيضيّعوا بعض
  // الصور بتنرفع كملفات على Storage عن طريق دالة photos (قاعدة البيانات بتحفظ الرابط بس)
  async function photosFn(body) {
    if (body && body.action !== "receipt_url") assertWritable();
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(SUPABASE_URL + "/functions/v1/photos", {
        method: "POST", signal: controller.signal,
        headers: fnHeaders(), body: JSON.stringify(body)
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `photos [${res.status}]`);
      return out;
    } finally { clearTimeout(t); }
  }

  async function saveInspectionPhoto(photoObj) {
    const { date, branch } = photoObj;
    if (!date || !branch) return photoObj;
    const out = await photosFn({ action: "upload", date, branch, photo: photoObj });
    return out.photo || photoObj;
  }

  async function deleteInspectionPhoto(photoId, date, branch) {
    if (!date || !branch) return [];
    return (await photosFn({ action: "delete", date, branch, id: String(photoId) })).photos || [];
  }

  // نماذج قوقل اللي الموقع بيبعتها لحاله (نموذج الصوص)
  async function sendGoogleForm(body) {
    assertWritable();
    const res = await fetch(SUPABASE_URL + "/functions/v1/forms", { method: "POST", headers: fnHeaders(), body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) throw new Error(out.error || `forms [${res.status}]`);
    return out;
  }
  // 🔄 سحب مبيعات تابسنس الحين (يشغّل سحب GitHub) — action: "start" أو "status"
  async function tabsensePull(action) {
    const res = await fetch(SUPABASE_URL + "/functions/v1/tabsense-pull", { method: "POST", headers: fnHeaders(), body: JSON.stringify({ action }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok && out.error !== "not_configured") throw new Error(out.error || `tabsense-pull [${res.status}]`);
    return out;
  }
  // نفس الدالة لأي أداة سحب (تابسنس، فودكس، تكرار، كيتا، تقارير عبداللطيف جميل) — للمالك
  async function actionsPull(action, workflow, extra) {
    const res = await fetch(SUPABASE_URL + "/functions/v1/tabsense-pull", { method: "POST", headers: fnHeaders(), body: JSON.stringify({ action, workflow, ...(extra || {}) }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error === "not_configured" ? "زر السحب يحتاج مفتاح GitHub بالسيرفر" : (out.error || `pull [${res.status}]`));
    return out;
  }
  // 💬 المساعد بالذكاء الاصطناعي (يرجع null إذا ما فيه مفتاح بالسيرفر)
  async function askAssistant(question, lang, context) {
    const res = await fetch(SUPABASE_URL + "/functions/v1/assistant", { method: "POST", headers: fnHeaders(), body: JSON.stringify({ question, lang, context }) });
    if (!res.ok) return null;
    const out = await res.json().catch(() => ({}));
    return out.answer || null;
  }
  // 🤖 قراءة فاتورة كاملة بالذكاء الاصطناعي (بالسيرفر). {off:true} إذا مو مفعّلة
  async function readInvoice(dataUrl) {
    // حد أقصى دقيقة ونص — كانت الشاشة تضل «جاري القراءة» للأبد لو النت أو النموذج علّق
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 100000);
    let res;
    try { res = await fetch(SUPABASE_URL + "/functions/v1/invoice-read", { method: "POST", headers: fnHeaders(), body: JSON.stringify({ image: dataUrl }), signal: ctl.signal }); }
    catch (e) { throw new Error(e && e.name === "AbortError" ? "ai_timeout" : String(e && e.message || e)); }
    finally { clearTimeout(t); }
    if (res.status === 503 || res.status === 404) return { off: true };
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `invoice-read [${res.status}]`);
    return out;
  }
  async function getLastFormSubmission(form, date, branch) {
    const rows = await query(`form_submissions?select=payload,ok,sent_at,sent_by&form=eq.${form}&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}&ok=is.true&order=sent_at.desc&limit=1`);
    return (rows && rows[0]) || null;
  }

  async function migratePhotosToStorage() {
    return await photosFn({ action: "migrate" });
  }


  // --- إغلاق العهدة ---
  // تجهيز السلطات: قائمة يومية لكل فرع
  async function getSaladCheck(date, branch) {
    const rows = await query(`salad_checks?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
    return (rows && rows[0]) || null;
  }
  async function getSaladChecks(date) {
    return (await query(`salad_checks?select=*&date=eq.${date}`)) || [];
  }
  // الحضور والانصراف (branch = null → كل الفروع). الوقت recorded_at من السيرفر
  async function getAttendance(date, branch) {
    const b = branch ? `&branch=eq.${encodeURIComponent(branch)}` : "";
    return (await query(`attendance_log?select=*&date=eq.${date}${b}&order=recorded_at.asc,id.asc`)) || [];
  }
  async function addAttendance(row) {
    const r = await query("attendance_log", { method: "POST", headers: { "Prefer": "return=representation" }, body: JSON.stringify(row) });
    return Array.isArray(r) ? r[0] : r;
  }
  // ملاحظات الأصناف (branch = null → كل الفروع)
  async function getItemNotes(date, branch) {
    if (!branch) return (await query(`item_notes?select=*&date=eq.${date}`)) || [];
    const r = (await query(`item_notes?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`)) || [];
    return r[0] || null;
  }
  async function saveItemNotes(row) {
    await query("item_notes?on_conflict=date,branch", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(row)
    });
  }
  // استلام المتبقي من الفروع (فريق الشيف) — صف لكل يوم
  async function getLeftoverCheck(date) {
    const r = (await query(`leftover_checks?select=*&date=eq.${date}`)) || [];
    return r[0] || null;
  }
  async function saveLeftoverCheck(row) {
    await query("leftover_checks?on_conflict=date", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(row)
    });
  }
  // تسجيل الإنتاج بالمطبخ المركزي (صف لكل يوم: الكمية المنتجة لكل صنف + وقت طباعة الطلبية)
  async function getProduction(date) {
    const r = (await query(`production_checks?select=*&date=eq.${date}`)) || [];
    return r[0] || null;
  }
  async function saveProduction(row, expected) {
    const insert = "production_checks?on_conflict=date";
    if (arguments.length === 1) {
      // طباعة الطلبية تحدّث وقت الطباعة فقط.
      await query(insert, {
        method: "POST",
        headers: { "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(row)
      });
      return;
    }
    // expected هو آخر صف قرأناه، أو null إذا لم يُسجّل إنتاج لهذا اليوم بعد.
    const conflict = () => new Error("تغيّر سجل الإنتاج. افتح الطلبية من جديد وراجع الكميات قبل الحفظ.");
    if (expected !== null && expected?.date !== row.date) throw conflict();
    const previous = Date.parse(expected?.saved_at);
    const stamp = Date.parse(row.saved_at);
    const saved_at = new Date(Math.max(Number.isFinite(stamp) ? stamp : Date.now(),
      Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
    const body = JSON.stringify({ ...row, saved_at });
    let rows;
    if (expected === null) {
      // محاكي المتصفح يدمج الصفوف المكررة دائمًا، حتى عند طلب تجاهلها.
      if (window.PH_DEMO && await getProduction(row.date)) throw conflict();
      rows = await query(insert, {
        method: "POST", headers: { "Prefer": "resolution=ignore-duplicates,return=representation" }, body
      });
    } else {
      const version = expected.saved_at == null ? "is.null" : "eq." + encodeURIComponent(expected.saved_at);
      rows = await query(`production_checks?date=eq.${encodeURIComponent(row.date)}&saved_at=${version}`, {
        method: "PATCH", headers: { "Prefer": "return=representation" }, body
      });
      if (window.PH_DEMO && !rows?.length) {
        const stored = await getProduction(row.date);
        if (stored?.saved_at === saved_at && JSON.stringify(stored.items) === JSON.stringify(row.items)) rows = [stored];
      }
    }
    if (rows?.length !== 1 || rows[0].date !== row.date || !rows[0].items) throw conflict();
    return rows[0];
  }
  // أصناف تكرار مع قيمها الغذائية (لكل حجم) — للملصقات
  async function getTakrarProducts() {
    return (await query("takrar_products?select=id,name_ar,name_en,category,nutrition&order=category,name_ar,id")) || [];
  }
  // كميات اشتراكات تكرار لليوم (تقرير BoQ) — قراءة بس
  async function getTakrarBoq(date) {
    const r = (await query(`takrar_boq?select=items&date=eq.${date}`)) || [];
    return (r[0] && r[0].items) || [];
  }
  // مهام المطبخ اليومية: صف لكل (تاريخ، موظف) فيه checks = {رقم المهمة: {t, by}}
  async function getKitchenChecks(date) {
    return (await query(`kitchen_task_checks?select=*&date=eq.${date}`)) || [];
  }
  // أوزان الدجاج واللحم (قبل/بعد الذوبان، بعد التقطيع) لكل يوم
  async function getKitchenWeights(date) {
    return (await query(`kitchen_weights?select=*&date=eq.${date}`)) || [];
  }
  async function saveKitchenWeights(rows) {
    await query("kitchen_weights?on_conflict=date,item", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(rows)
    });
  }
  async function saveKitchenChecks(row) {
    await query("kitchen_task_checks?on_conflict=date,emp", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(row)
    });
  }
  async function saveSaladCheck(row) {
    await query("salad_checks?on_conflict=date,branch", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(row)
    });
  }

  async function getCustody(date, branch) {
    const rows = await query(`custody_closings?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
    return (rows && rows[0]) || null;
  }

  async function saveCustody(row) {
    await query("custody_closings?on_conflict=date,branch", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(row)
    });
  }

  // تقارير عبداللطيف جميل اليومية (مخزن خاص) — قائمة الشهر ورابط تنزيل مؤقت
  async function aljReports(body) {
    const res = await fetch(SUPABASE_URL + "/functions/v1/alj-reports", { method: "POST", headers: fnHeaders(), body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `alj-reports [${res.status}]`);
    return out;
  }

  // صورة فاتورة مصروف → مخزن خاص (receipts). بترجع المسار بس؛ العرض برابط مؤقت
  async function uploadReceipt(date, branch, dataUrl) {
    return (await photosFn({ action: "receipt", date, branch, dataUrl })).path;
  }
  async function receiptUrl(path) {
    return (await photosFn({ action: "receipt_url", path })).url;
  }

  // --- المشتريات ---
  // الكتابة كلها من دالة purchase_save بالداتابيس (هي اللي تتحقق: المالك كل شي، والمحاسب المراجعة بس)
  async function getPurchases(start, end) {
    return (await queryAll(`purchase_invoices?select=*&invoice_date=gte.${start}&invoice_date=lte.${end}`, "invoice_date,id")) || [];
  }
  async function getPurchasesBySourceRefs(refs) {
    const unique = [...new Set(refs || [])], rows = [];
    for (let offset = 0; offset < unique.length; offset += 40) {
      const values = unique.slice(offset, offset + 40).map(ref => encodeURIComponent(JSON.stringify(String(ref)))).join(",");
      rows.push(...await queryAll(`purchase_invoices?select=*&source_ref=in.(${values})`, "invoice_date,id"));
    }
    return rows;
  }
  // تاريخ الفاتورة قد يختلف عن يوم الدفع؛ تصفية الفترة بعد دمج المصادر.
  async function getCustodyExpenseSources() {
    return (await queryAll("custody_closings?select=date,branch,expenses", "date,branch")) || [];
  }
  // تكلفة المنتجات: الريسبي والأسعار اليدوية (للمالك والمحاسب والشيف بس — RLS)
  async function getCostRecipes() { return (await query("cost_recipes?select=*&order=name")) || []; }
  async function saveCostRecipe(row) {
    await query("cost_recipes?on_conflict=id", { method: "POST", headers: { "Prefer": "resolution=merge-duplicates" }, body: JSON.stringify(row) });
  }
  async function getCostPrices() { return (await query("cost_prices?select=*")) || []; }
  async function saveCostPrice(row) {
    await query("cost_prices?on_conflict=material_id", { method: "POST", headers: { "Prefer": "resolution=merge-duplicates" }, body: JSON.stringify(row) });
  }
  // المخزون: المواد + حركاتها (الوارد من المشتريات وغيره)
  async function getInventory() {
    const [materials, moves] = await Promise.all([
      queryAll("inv_materials?select=id,name,category,base_unit,sort_order&active=eq.true", "sort_order,name"),
      queryAll("inv_movements?select=id,date,location,material_id,kind,qty_base,value,estimated,voided,created_by&voided=eq.false", "date,id")
    ]);
    return { materials: materials || [], moves: moves || [] };
  }
  // المستودع الفعلي منفصل عن حركات الفواتير التاريخية. البوابة تتحقق من الجلسة والدور.
  async function warehouse(body) {
    const res = await fetch(SUPABASE_URL + "/functions/v1/warehouse", {
      method: "POST", headers: fnHeaders(), body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(out.message || out.error || `warehouse [${res.status}]`);
      err.status = res.status; err.code = out.code || "";
      throw err;
    }
    return out;
  }
  async function savePurchase(row) {
    return rpc("purchase_save", { p_row: row });
  }
  // مبيعات كل الفروع بفترة (طرق الدفع من تابسنس وفوديكس) — لنسبة المشتريات من المبيعات
  async function getSalesRange(start, end) {
    return (await queryAll(`tabsense_payments?select=date,branch,channel,amount,returns_amount,transactions&date=gte.${start}&date=lte.${end}`, "date,branch,channel")) || [];
  }
  // الموردين (من شيت يزيد + اللي يضيفهم المالك)
  async function getPurchaseSuppliers() {
    return (await queryAll("purchase_suppliers?select=*", "name")) || [];
  }
  async function savePurchaseSupplier(row) {
    return query("purchase_suppliers?on_conflict=name", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([row])
    });
  }
  // مصروفات العهدة لكل الفروع بفترة (تطلع بالمشتريات عشان المحاسب يصنّفها)
  async function getCustodyExpensesRange(start, end) {
    return (await queryAll(`custody_closings?select=date,branch,expenses&date=gte.${start}&date=lte.${end}`, "date,branch")) || [];
  }

  // مبيعات تابسنس حسب طريقة الدفع — الداتابيس بترجّعها للمالك بس
  // ملخص الشهر للمالك: كل إغلاقات العهدة ومبيعات طرق الدفع بفترة
  async function getCustodyRange(start, end, branch) {
    const range = `date=gte.${start}&date=lte.${end}&branch=eq.${encodeURIComponent(branch)}`;
    const [closings, payments] = await Promise.all([
      queryAll(`custody_closings?select=*&${range}`, "date"),
      queryAll(`tabsense_payments?select=date,channel,amount&${range}`, "date,channel").catch(() => [])
    ]);
    return { closings: closings || [], payments: payments || [] };
  }

  async function getPayments(date, branch) {
    return (await query(`tabsense_payments?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`)) || [];
  }

  // نسخة من صف صنف بيوم معيّن قبل ما ينشال — لزر التراجع
  async function getEntryRows(date, branch, itemId) {
    return (await query(`daily_entries?select=*&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}&item_id=eq.${encodeURIComponent(itemId)}`)) || [];
  }

  async function restoreEntryRows(rows) {
    if (!rows || !rows.length) return;
    await query("daily_entries?on_conflict=date,branch,item_id", {
      method: "POST",
      headers: { "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify(rows.map(({ id, ...row }) => row))
    });
  }

  // الفروع اللي سجّلت استلام فعلي من تاريخ معيّن — لنعرف مين شغّال عالنظام
  async function getActiveBranches(since) {
    const rows = await queryAll(`daily_entries?select=branch&date=gte.${since}&received=gt.0`, "id");
    return [...new Set((rows || []).map(r => r.branch).filter(Boolean))];
  }

  // --- نموذج طلب المشتريات ---
  async function getPurchaseItems() {
    return (await query("purchase_items?select=*&active=eq.true&order=sort.asc")) || [];
  }
  async function getPurchaseRequests() {
    return (await query("purchase_requests?select=*&status=neq.archived&order=created_at.desc&limit=60")) || [];
  }

  // --- قائمة الفحص والافتتاح اليومي (Daily Shift Checklist) ---
  async function getChecklist(date, branch) {
    try {
      const res = await query(`day_meta?select=payments_report_link&date=eq.${date}&branch=eq.${encodeURIComponent(branch)}`);
      if (!res || !res.length || !res[0].payments_report_link) return {};
      const raw = res[0].payments_report_link;
      if (raw.startsWith("{")) {
        return JSON.parse(raw);
      }
      return {};
    } catch (e) {
      console.warn("getChecklist error:", e);
      return {};
    }
  }

  async function saveChecklist(payload) {
    const { date, branch, shift, data } = payload;
    if (!date || !branch) return;
    return rpc("save_checklist_shift", { p_date: date, p_branch: branch, p_shift: shift || "morning", p_data: data || {} });
  }


  return {
    getSaladCheck,
    getSaladChecks,
    getKitchenChecks,
    saveKitchenChecks,
    getKitchenWeights,
    saveKitchenWeights,
    getTakrarBoq,
    getTakrarProducts,
    getCostRecipes,
    saveCostRecipe,
    getCostPrices,
    saveCostPrice,
    getAttendance,
    addAttendance,
    getProduction,
    getLeftoverCheck,
    saveLeftoverCheck,
    getItemNotes,
    saveItemNotes,
    saveProduction,
    saveSaladCheck,
    rpc,
    rpcGet,
    login,
    changePin,
    getItems,
    saveItem,
    deleteItem,
    saveJuice,
    deleteJuice,
    getDay,
    getActiveBranches,
    getEntryRows,
    getCustody,
    saveCustody,
    uploadReceipt,
    aljReports,
    receiptUrl,
    getPayments,
    getCustodyRange,
    getPurchases,
    getPurchasesBySourceRefs,
    getCustodyExpenseSources,
    getInventory,
    warehouse,
    savePurchase,
    getPurchaseSuppliers,
    getSalesRange,
    savePurchaseSupplier,
    getCustodyExpensesRange,
    readInvoice,
    migratePhotosToStorage,
    sendGoogleForm,
    askAssistant,
    tabsensePull,
    actionsPull,
    getLastFormSubmission,
    restoreEntryRows,
    saveDay,
    saveRemainingReport,
    getTomorrowOrder,
    getTomorrowRemoved,
    getRecentCookNames,
    saveTomorrowOrder,
    getWasteReport,
    saveWasteReport,
    getJuices,
    getJuiceDay,
    saveJuiceDay,
    getSettings,
    saveSettings,
    getEmployees,
    getSalesByCategory,
    getTabsenseDetails,
    getProductSales,
    getReport,
    getFlaggedItems,
    getDashboard,
    getInspectionPhotos,
    saveInspectionPhoto,
    deleteInspectionPhoto,
    getChecklist,
    saveChecklist,
    getPurchaseItems,
    getPurchaseRequests
  };
})();

