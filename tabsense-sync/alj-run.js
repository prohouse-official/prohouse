// تشغيل يومي (GitHub Actions، فرع main): ينزّل تقريرين عبداللطيف جميل من تابسنس زي ما هم
// (ملخص PDF + طلبات Excel) ويحفظهم بالمخزن الخاص بالموقع. بدون أي تعديل على الملفات.
// ALJ_START / ALJ_END (YYYY-MM-DD) لسحب أيام قديمة — فاضي = اليوم بتوقيت الرياض.
// المستودع عام: السجل يطبع التاريخ وحالة الرفع بس، بدون أرقام مبيعات.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { downloadAljReports, mask } = require("./alj-reports");

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const BASE = "https://app.tabsense.ai/prohouse/dashboard";
const SUPA_URL = String(config.supabaseUrl || "https://sadtinfdwucwrxlmwxov.supabase.co").replace(/\/$/, "");
const ANON = config.supabaseAnonKey || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNhZHRpbmZkd3Vjd3J4bG13eG92Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk1NTM4MDgsImV4cCI6MjEwNTEyOTgwOH0.jMtjOIBQIuv0N0Q4ms9LJ5ys3h3lfakND4pVQXNbU2w";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// تشغيل GitHub المجدول بيتأخر ساعات (مرات لليوم الثاني). اليوم ما بيكتمل إلا بعد إغلاق الفرع (٦ المسا):
// لو الساعة قبل ٦ المسا بتوقيت الرياض نسحب يوم أمس (المكتمل) مو اليوم الناقص — صار مع ٢/١٢ (طلب واحد بس)
const riyadhToday = () => {
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hour12: false }).format(now));
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(hour < 18 ? new Date(now.getTime() - 86400000) : now);
};
function dateList(start, end) {
  const out = [];
  for (let t = Date.parse(start + "T00:00:00Z"); t <= Date.parse(end + "T00:00:00Z"); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
// نفس أسماء الملفات اللي ترسلونها: "Summary 15 sep.pdf" و "Orders (15 sep).xlsx"
function fileNames(iso) {
  const [, m, d] = iso.split("-");
  const label = `${Number(d)} ${MONTHS[Number(m) - 1]}`;
  return { summary: `Summary ${label}.pdf`, orders: `Orders (${label}).xlsx` };
}

async function oidcToken() {
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, bearer = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) throw new Error("ما في هوية GitHub (OIDC) — هالسكربت يشتغل من GitHub Actions بس");
  const res = await fetch(url + "&audience=prohouse-ingest", { headers: { Authorization: "bearer " + bearer } });
  if (!res.ok) throw new Error("GitHub OIDC [" + res.status + "]");
  return (await res.json()).value;
}

async function uploadFile(storagePath, filePath) {
  const res = await fetch(SUPA_URL + "/functions/v1/tabsense-ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON, Authorization: "Bearer " + ANON, "x-github-oidc": await oidcToken() },
    body: JSON.stringify({ file: { path: storagePath, base64: fs.readFileSync(filePath).toString("base64") } })
  });
  if (!res.ok) throw new Error("رفع فشل [" + res.status + "] " + mask((await res.text().catch(() => "")).slice(0, 120)));
}

// أرقام ملخص اليوم → الداتابيس الخاصة (تطلع بالموقع تحت زر الإرسال للمالك والمحاسب)
async function sendSummary(summary) {
  const res = await fetch(SUPA_URL + "/functions/v1/tabsense-ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON, Authorization: "Bearer " + ANON, "x-github-oidc": await oidcToken() },
    body: JSON.stringify({ aljSummary: summary })
  });
  if (!res.ok) throw new Error("الملخص [" + res.status + "]");
}

// الإيميل: المرسل والمستلمين محفوظين بإعدادات الموقع (مو بالمستودع العام)، وكلمة مرور تطبيق Gmail سر بـ GitHub.
// ALJ_SEND=1 يرسل (التشغيل اليومي دايماً)، ALJ_MAIL_TEST=1 يرسل للمرسل نفسه بس للتجربة.
async function mailConfig() {
  const res = await fetch(SUPA_URL + "/functions/v1/tabsense-ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON, Authorization: "Bearer " + ANON, "x-github-oidc": await oidcToken() },
    body: JSON.stringify({ mailConfig: true })
  });
  if (!res.ok) throw new Error("إعدادات الإيميل [" + res.status + "]");
  const c = await res.json();
  if (!c.from || !c.to) throw new Error("إعدادات الإيميل ناقصة");
  return process.env.ALJ_MAIL_TEST === "1" ? { from: c.from, to: c.from } : c;
}

(async () => {
  const start = process.env.ALJ_START || riyadhToday();
  const end = process.env.ALJ_END || start;
  const days = dateList(start, end);
  if (!days.length || days.length > 40) throw new Error("فترة غلط");
  const browser = await chromium.launch({ headless: true });
  // كل يوم بجلسة جديدة (دخول من جديد): الملخص يطلع بنفس الإعدادات اللي اتجرّبت وطلعت مطابقة للملف المرسل
  async function freshPage() {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"], input[name="email"]', config.email);
    await page.fill('input[type="password"], input[name="password"]', config.password);
    await Promise.all([page.waitForNavigation({ waitUntil: "networkidle" }).catch(() => {}),
      page.click('button[type="submit"], button:has-text("تسجيل الدخول"), button:has-text("Login")')]);
    return page;
  }
  let failed = 0;
  let mail = null;
  if (process.env.ALJ_SEND === "1") {
    if (!process.env.GMAIL_APP_PASSWORD) console.log("ALJ_MAIL_OFF ما في كلمة مرور Gmail (GMAIL_APP_PASSWORD)");
    else mail = await mailConfig();
  }
  try {
    const dir = path.join(__dirname, "alj-out");
    for (const iso of days) {
      // الفرع مسكّر الجمعة والسبت — ما في تقرير
      const wd = new Date(iso + "T12:00:00Z").getUTCDay();
      if (wd === 5 || wd === 6) { console.log("ALJ_SKIP", iso, "weekend"); continue; }
      for (let attempt = 1; attempt <= 2; attempt++) {
      let page = null;
      try {
        page = await freshPage();
        const r = await downloadAljReports(page, iso, dir);
        // ملف الطلبات: نشيل الفواتير بدون رقم + سطر المجموع (معادلات من الفواتير نفسها)
        const { execFileSync } = require("child_process");
        const totals = execFileSync("python3", ["-I", path.join(__dirname, "add_totals.py"), r.orders.path]).toString().trim();
        console.log("ALJ_TOTALS", iso, mask(totals));
        // مطابقة مجاميع الإكسل مع الملخص — بس ok/diff بالسجل، بدون أرقام
        // مطابقة مجاميع الإكسل مع الملخص + أرقام الملخص للموقع (تروح للداتابيس الخاصة — السجل فيه ok/diff بس)
        const noOrders = /no orders/.test(totals);
        try {
          const dropped = (/removed (\d+)/.exec(totals) || [])[1] || "0";
          const sum = JSON.parse(execFileSync("python3", ["-I", path.join(__dirname, "alj_check.py"), r.summary.path, r.orders.path, "--json", "--dropped=" + dropped]).toString());
          console.log("ALJ_CHECK", iso, sum.check_text, Number(dropped) ? "dropped-rows" : "");
          await sendSummary({ date: iso, ...sum });
        } catch (e) { console.log("ALJ_CHECK", iso, "skipped", mask(String(e.message || e)).slice(0, 80)); }
        // يوم بدون طلبات (إجازة) ما إله تقرير
        if (noOrders) { console.log("ALJ_SKIP", iso, "no orders"); break; }
        const names = fileNames(iso);
        const folder = `${iso.slice(0, 7)}/${iso}`;
        await uploadFile(`${folder}/${names.summary}`, r.summary.path);
        await uploadFile(`${folder}/${names.orders}`, r.orders.path);
        console.log("ALJ_OK", iso);
        if (mail) {
          const out = execFileSync("python3", ["-I", path.join(__dirname, "send_mail.py"), iso, r.summary.path, names.summary, r.orders.path, names.orders],
            { env: { PATH: process.env.PATH, MAIL_FROM: mail.from, MAIL_TO: mail.to, GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD } }).toString().trim();
          console.log("ALJ_MAIL_SENT", iso, mask(out));
        }
        break;
      } catch (e) {
        // محاولة ثانية مرة وحدة — تابسنس أحياناً يتأخر
        if (attempt === 2) { failed++; console.error("ALJ_FAIL", iso, mask(e.message)); }
        else console.error("ALJ_RETRY", iso, mask(e.message).slice(0, 80));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
        if (page) await page.context().close().catch(() => {});
      }
      }
    }
  } finally {
    await browser.close();
  }
  if (failed) process.exitCode = 1;
})().catch(e => { console.error("ALJ_FATAL", mask(e.message)); process.exit(1); });
