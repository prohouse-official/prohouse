// Private clarification requests. The RPC authenticates the employee and filters the inbox.
// Keep drafts in this session's live controls only. No browser storage, push text or client-side inbox cache.
window.PHReview = (() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const make = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const root = make("section");
  root.id = "ph-review";
  root.setAttribute("dir", "rtl");
  root.setAttribute("aria-label", "طلبات التوضيح");
  const note = make("div", "", "pr-message");
  note.setAttribute("role", "status");
  const activate = make("button", "تفعيل إشعارات الجوال", "btn");
  activate.type = "button";
  activate.hidden = true;
  root.append(activate, note);
  const bell = make("button");
  bell.id = "ph-review-open";
  bell.type = "button";
  bell.hidden = root.hidden = true;
  const css = make("style", `
    #ph-review[hidden], #ph-review [hidden], #ph-review-open[hidden] {display:none!important}
    #ph-review {margin-block:8px 16px;text-align:right;overflow-wrap:anywhere;scroll-margin-top:92px}
    #ph-review article {padding:15px;border-inline-start:4px solid var(--yellow,#f7dc4e);margin:0 0 10px}
    #ph-review article.pr-answered {border-inline-start-color:#34825d}
    #ph-review .pr-top {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:5px;font-weight:800}
    #ph-review small {font-weight:600;font-size:13px;color:#5b5952}
    #ph-review .pr-text {font-size:16px;line-height:1.55;margin:8px 0;white-space:pre-line}
    #ph-review details {margin:8px 0;padding:8px 10px;background:#f5f5f1;border-radius:10px}
    #ph-review summary {font-size:14px;font-weight:700;cursor:pointer}
    #ph-review textarea {box-sizing:border-box;display:block;width:100%;font:inherit;font-size:16px;resize:vertical;line-height:1.5;padding:10px;margin:10px 0;border-radius:10px;border:1px solid #b7bab1}
    #ph-review .btn {width:100%;min-height:44px;font:inherit;font-weight:800}
    #ph-review .pr-message:not(:empty) {color:#9c3810;font-weight:700;margin:7px 0;font-size:14px}
    #ph-review-open {background:var(--yellow,#f7dc4e);color:#171717;border:0;border-radius:12px;min-height:40px;padding:5px 10px;font:inherit;font-size:14px;font-weight:800;cursor:pointer;white-space:nowrap}
  `);
  document.head.append(css);

  let session = null;
  function identity() {
    if (window.PH_DEMO) return null;
    const emp = Auth.getEmployee();
    const login = $("loginView");
    if (!emp?.id || (login && !login.classList.contains("hidden"))) return null;
    const token = Auth.getToken();
    return token ? { token, id:String(emp.id) } : null;
  }
  function current(s) {
    if (!s || session !== s) return false;
    const who = identity();
    if (!who || who.id !== s.id || who.token !== s.token) { reset(); return false; }
    return true;
  }
  function reset() {
    session = null;
    root.replaceChildren(activate, note);
    activate.hidden = true;
    activate.disabled = false;
    note.textContent = "";
    root.remove(); bell.remove();
    bell.hidden = root.hidden = true;
  }
  async function pushOption(s,count) {
    const rev = ++s.pushCheck;
    if (!count || typeof Push === "undefined") { activate.hidden = true; return; }
    try {
      const state = await Push.state();
      if (current(s) && s.pushCheck === rev) activate.hidden = state !== "off";
    } catch (_) { if (current(s) && s.pushCheck === rev) activate.hidden = true; }
  }
  activate.onclick = async () => {
    const s = session;
    if (!current(s) || activate.hidden || activate.disabled) return;
    activate.disabled = true;
    try {
      await Push.enable();
      if (!current(s)) return;
      activate.hidden = true;
      if (typeof mountPushCard === "function") await mountPushCard($("pushCardHome"), { compact:true });
      if (current(s)) showToast("تم تفعيل إشعارات هذا الجهاز");
    } catch (_) {
      if (current(s)) note.textContent = "تعذّر تفعيل الإشعارات. راجع أذونات المتصفح.";
    } finally {
      if (current(s)) { activate.disabled = false; show(s); }
    }
  };
  function show(s) {
    if (!current(s)) return;
    let count = 0;
    for (const c of s.cards.values()) if (!c.answered) count++;
    root.hidden = document.hidden || !s.cards.size;
    bell.hidden = document.hidden || !count;
    bell.textContent = "🔔 " + count;
    bell.setAttribute("aria-label", "طلبات توضيح مفتوحة " + count);
    pushOption(s,count);
  }
  bell.onclick = () => {
    if (!current(session)) return;
    const home = $("dashboardView");
    if (home?.classList.contains("hidden")) {
      session.jump = true;
      document.querySelector('.tab-btn[data-tab="dashboard"]')?.click();
    } else root.scrollIntoView({ block: "start" });
  };

  function card(s, id) {
    const el = make("article", null, "item-card");
    const top = make("div", null, "pr-top");
    const title = make("strong"), meta = make("small");
    top.append(title, meta);
    const question = make("div", null, "pr-text");
    const history = make("details");
    const answer = make("textarea");
    answer.placeholder = "اكتب توضيحك هنا";
    answer.setAttribute("aria-label", "ردّك على طلب التوضيح");
    answer.autocomplete = "off";
    answer.maxLength = 1000;
    answer.rows = 2;
    const message = make("div", "", "pr-message");
    message.setAttribute("role", "status");
    const send = make("button", "إرسال الرد", "btn gold");
    send.type = "button";
    el.append(top, question, history, answer, message, send);
    const c = { el, title, meta, question, history, answer, message, send, answered:false, busy:false };
    send.onclick = async () => {
      if (!current(s) || c.busy || c.answered || s.cards.get(id) !== c) return;
      const text = answer.value.trim();
      if (!text) { message.textContent = "اكتب توضيحك أولًا."; answer.focus(); return; }
      message.textContent = "";
      send.textContent = "جارٍ الإرسال…";
      c.busy = answer.disabled = send.disabled = true;
      s.revision++;
      try {
        await SupaEngine.rpc("ph_ops_review_reply", { p_id:id, p_body:text });
        if (!current(s)) return;
        answer.value = "";
        c.sent = true;
        mark(c, true);
        show(s);
      } catch (_) {
        if (!current(s)) return;
        message.textContent = "تعذّر تأكيد الإرسال. راجع حالة الطلب قبل إعادة المحاولة.";
      } finally {
        if (current(s)) {
          s.revision++;
          c.busy = send.disabled = answer.disabled = false;
          send.textContent = "إرسال الرد";
          refresh(s);
        }
      }
    };
    return c;
  }
  function mark(c, answered) {
    c.answered = answered;
    c.el.classList.toggle("pr-answered", answered);
    c.title.textContent = answered ? "✓ تم إرسال ردّك" : "مطلوب توضيح";
    c.answer.hidden = c.send.hidden = answered;
    if (answered) c.message.textContent = "";
  }
  function paint(s, rows) {
    note.textContent = "";
    const seen = new Set();
    for (const row of rows) {
      if (row?.id == null || !["open","answered"].includes(row.status)) continue;
      const id = String(row.id);
      seen.add(id);
      let c = s.cards.get(id);
      if (!c) {
        c = card(s, id);
        s.cards.set(id, c);
        if (row.status === "open") root.insertBefore(c.el, note.nextSibling);
        else root.append(c.el);
      }
      if (c.busy) continue;
      c.meta.textContent = [row.branch, row.work_day].filter(Boolean).join(" · ");
      c.question.textContent = row.question || "";
      const replies = Array.isArray(row.replies) ? row.replies : [];
      c.history.hidden = !replies.length;
      const history = [make("summary", "المراسلات السابقة")];
      for (const r of replies) {
        const time = new Date(r.at);
        const at = Number.isFinite(+time) ? time.toLocaleString("ar-SA-u-ca-gregory", { timeZone:"Asia/Riyadh", dateStyle:"short", timeStyle:"short" }) : "";
        history.push(make("small", [r.by, at].filter(Boolean).join(" · ")), make("div", r.body, "pr-text"));
      }
      c.history.replaceChildren(...history);
      mark(c, row.status === "answered" || c.sent === true);
    }
    for (const [id,c] of s.cards) if (!seen.has(id) && !c.busy) { c.el.remove(); s.cards.delete(id); }
    show(s);
  }
  async function refresh(s) {
    if (document.hidden || !current(s)) return;
    if (s.loading) { s.again = true; return; }
    s.loading = true;
    const revision = s.revision;
    try {
      const rows = await SupaEngine.rpc("ph_ops_review_inbox", {});
      if (!current(s) || s.revision !== revision) return;
      if (!Array.isArray(rows)) throw Error();
      paint(s, rows);
    } catch (_) {
      if (current(s)) note.textContent = "تعذّر تحديث طلبات التوضيح. ستتم إعادة المحاولة تلقائيًا.";
    } finally {
      s.loading = false;
      if (current(s) && s.again) { s.again = false; refresh(s); }
    }
  }
  function mount() {
    const home = $("dashboardView");
    const who = identity();
    if (!home || !who) { reset(); return; }
    if (!current(session)) session = { ...who, revision:0, pushCheck:0, cards:new Map() };
    if (root.parentNode !== home) home.prepend(root);
    if (!bell.isConnected) document.querySelector(".app-topbar")?.append(bell);
    show(session);
    if (session.jump) { session.jump = false; root.scrollIntoView({ block:"start" }); }
    return refresh(session);
  }
  function wake() {
    if (document.hidden) { root.hidden = bell.hidden = true; return; }
    if (session) { show(session); refresh(session); }
  }
  const login = $("loginView");
  if (login) new MutationObserver(() => {
    if (!login.classList.contains("hidden")) reset();
    else if (!session) mount();
  }).observe(login, { attributes:true, attributeFilter:["class"] });
  $("logoutBtn")?.addEventListener("click", reset);
  window.addEventListener("storage", () => current(session));
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", e => { if (e.persisted) mount(); });
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", wake);
  window.setInterval(() => { if (session) refresh(session); }, 30000);
  return { mount, reset };
})();
