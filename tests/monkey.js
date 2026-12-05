// اختبار "قرد" تفاعلي: بيفتح كل شاشات كل الأدوار بوضع المعاينة، بيعبّي الخانات بقيم عشوائية (فيها سالب وحروف وHTML)
// وبيضغط الأزرار الآمنة — أي خطأ JavaScript بيطلع بالنتيجة. التشغيل: NODE_PATH=$(npm root -g) node tests/monkey.js
// (ما بدو سيرفر: بيقدّم الملفات بنفسه). الهدف: صفر أخطاء.
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = require("path").resolve(__dirname, "..");
const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".mp4": "video/mp4" };
async function ctxFor(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Riyadh", serviceWorkers: "block", locale: "ar", ...opts });
  if (opts.lang) await ctx.addInitScript((l) => localStorage.setItem("ph_lang", l), opts.lang);
  await ctx.route("http://app.local/**", r => { let p = decodeURIComponent(new URL(r.request().url()).pathname); if (p === "/") p = "/index.html"; const f = path.join(ROOT, p); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ path: f, contentType: types[path.extname(f)] || "application/octet-stream" }); });
  return ctx;
}
function launch() { return pw.chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: "app.local" } } : {}); }



const roles = { "1111": "owner", "2222": "staff", "3333": "manager", "6666": "kitchen", "4444": "accountant" };
const SKIP = /حذف|مسح|خروج|إعادة البيانات|اسحب|رفع|تصدير|تنزيل|PDF|طباعة|اطبع|مشاركة|تصوير|سكان|📷|كاميرا|logout|reset|delete/i;
const VALS = ["0", "12.5", "-3", "٣٠٠", "abc", "99999999", "<b>x</b>"];
(async () => {
  const b = await launch(); const found = {}; const roleOf = {};
  for (const [pin, role] of Object.entries(roles)) {
    const ctx = await ctxFor(b, { hasTouch: true, isMobile: true }); const page = await ctx.newPage();
    let cur = "login"; const errs = [];
    page.on("pageerror", e => errs.push({ tab: cur, msg: e.message.slice(0, 160) }));
    page.on("dialog", d => d.accept("5").catch(() => {}));
    await page.goto("http://app.local/?demo=1"); await page.waitForTimeout(1000);
    await page.fill("#loginPinInput", pin); await page.click("#loginSubmitBtn"); await page.waitForTimeout(2200);
    const tabs = await page.evaluate(() => [...new Set([...document.querySelectorAll(".tab-btn")].map(b => b.dataset.tab))].filter(t => tabAllowed(t)));
    for (const t of tabs) {
      cur = t; await page.evaluate((t) => setActiveTab(t), t); await page.waitForTimeout(900);
      const root = "#" + (t === "report" ? "reportContainer" : t + "View");
      const inputs = await page.$$(root + " input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), " + root + " textarea");
      for (const el of inputs.slice(0, 25)) {
        try {
          if (!(await el.isVisible())) continue;
          const ty = await el.getAttribute("type");
          await el.fill(ty === "date" ? "2026-12-05" : VALS[Math.floor(Math.random() * VALS.length)], { timeout: 800 });
        } catch (e) { /* تجاهل */ }
      }
      const btns = await page.$$(root + " button, " + root + " select");
      let clicks = 0;
      for (const el of btns) {
        if (clicks >= 40) break;
        try {
          if (!(await el.isVisible())) continue;
          const txt = ((await el.innerText().catch(() => "")) + " " + ((await el.getAttribute("id").catch(() => "")) || "")).trim();
          if (SKIP.test(txt)) continue;
          const tag = await el.evaluate(e => e.tagName);
          if (tag === "SELECT") {
            const n = await el.evaluate(e => e.options.length);
            if (n > 1) await el.selectOption({ index: Math.floor(Math.random() * n) }, { timeout: 800 });
          } else { await el.click({ timeout: 800, force: true }); }
          clicks++; await page.waitForTimeout(120);
          const now = await page.evaluate(() => lastActiveTab);
          if (now !== t) await page.evaluate((x) => setActiveTab(x), t);
        } catch (e) { /* تجاهل */ }
      }
    }
    errs.forEach(e => { const k = e.tab + " | " + e.msg; found[k] = (found[k] || 0) + 1; roleOf[k] = role; });
    await ctx.close();
  }
  await b.close();
  const keys = Object.keys(found);
  console.log("UNIQUE ERRORS:", keys.length);
  keys.forEach(k => console.log(found[k] + "x", k, "(" + roleOf[k] + ")"));
})();
