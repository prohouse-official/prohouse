// ==================== مراقبة أخطاء التطبيق (من جوالات الموظفين الحقيقية) ====================
// أي خطأ برمجي أو وعد مرفوض بينسجل بجدول client_errors (بدون بيانات شخصية: رقم الموظف ودوره بس).
// المالك والمحاسب بيشوفوها بشاشة «حالة النظام». حد أقصى 5 أخطاء بالجلسة، ونفس الخطأ ما بينعاد.
(function () {
  const seen = new Set(); let sent = 0;
  const IGNORE = /ResizeObserver loop|Script error\.?$|Non-Error promise rejection|AbortError|The user aborted|Load failed|Failed to fetch|NetworkError/i;
  function fp(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return String(h); }
  function report(kind, msg, stack) {
    try {
      msg = String(msg || "").slice(0, 400);
      if (!msg || IGNORE.test(msg) || sent >= 5) return;
      const key = fp(kind + msg + String(stack || "").split("\n")[1]);
      if (seen.has(key)) return; seen.add(key); sent++;
      if (typeof SUPABASE_URL === "undefined" || !SUPABASE_URL || (typeof window !== "undefined" && window.PH_DEMO)) return;
      let tok = ""; try { tok = (typeof Auth !== "undefined" && Auth.getToken && Auth.getToken()) || localStorage.getItem("ph_token") || ""; } catch (e) { /* */ }
      if (!tok) return;
      const body = { p: { v: (typeof window.PH_VERSION !== "undefined" ? window.PH_VERSION : ""), tab: (typeof lastActiveTab !== "undefined" ? lastActiveTab : ""), kind, msg, stack: String(stack || "").slice(0, 1200), url: location.pathname + location.search.slice(0, 60), ua: navigator.userAgent, fp: key } };
      fetch(SUPABASE_URL + "/rest/v1/rpc/log_client_error", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "x-session-token": tok }, body: JSON.stringify(body) }).catch(() => {});
    } catch (e) { /* المراقب ما لازم يسبب خطأ */ }
  }
  window.addEventListener("error", (ev) => { if (ev && ev.message) report("error", ev.message + (ev.filename ? " @" + String(ev.filename).split("/").pop() + ":" + ev.lineno : ""), ev.error && ev.error.stack); });
  window.addEventListener("unhandledrejection", (ev) => { const r = ev && ev.reason; report("promise", (r && (r.message || r)) || "rejected", r && r.stack); });
  window.phReportError = report;
})();
