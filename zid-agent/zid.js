#!/usr/bin/env node
// ==================== أداة متجر زد (Zid Agent) ====================
// بتشتغل بنفس الطريقة اللي بيشتغل فيها داشبورد زد (hermod.zid.sa) برمز الجلسة.
// القواعد الثابتة:
//   1) ما في أي تعديل بدون خطة (جدول قبل/بعد) ورمز موافقة.
//   2) نسخة احتياطية من القيم القديمة قبل كل تنفيذ (backups/).
//   3) ممنوع الحذف نهائياً: الإخفاء بدل الحذف (is_published=false).
//   4) الرمز من متغير البيئة أو ملف، أبداً مش بالكود.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const API = process.env.ZID_API || "https://hermod.zid.sa/v1";
const STORE_ID = process.env.ZID_STORE_ID || "3085426";
const DIR = __dirname;
const BACKUP_DIR = path.join(DIR, "backups");
const PLAN_DIR = path.join(DIR, "plans");
const MIN_GAP_MS = 1100; // زد: 60 طلب بالدقيقة لكل متجر

// الحقول المسموح تعديلها (أي حقل غيرها بيترفض)
const EDITABLE = new Set([
  "name", "description", "short_description", "price", "sale_price", "cost",
  "quantity", "is_infinite", "is_published", "keywords", "seo", "sku", "barcode",
  "weight", "purchase_restrictions", "requires_shipping", "is_taxable", "categories",
]);
// حقول مبيعات ما بتنحفظ ولا بتنطبع (المستودع عام)
const PRIVATE_FIELDS = ["sold_products_count", "waiting_customers_count", "rating"];

// ---------- الرمز ----------
function token() {
  let t = process.env.ZID_MANAGER_TOKEN || "";
  if (!t && process.env.ZID_TOKEN_FILE && fs.existsSync(process.env.ZID_TOKEN_FILE)) {
    t = fs.readFileSync(process.env.ZID_TOKEN_FILE, "utf8");
  }
  t = t.trim();
  if (!t) {
    console.error("ما في رمز: حط ZID_MANAGER_TOKEN (أو ZID_TOKEN_FILE) — شوف README.");
    process.exit(2);
  }
  return t;
}

// ---------- الاتصال ----------
let lastCall = 0;
async function zid(method, url, { json, form, lang = "ar", allowImageDelete = false, allowCategoryDelete = false } = {}) {
  if (String(method).toUpperCase() === "DELETE") {
    // حذف المنتجات ممنوع نهائياً. حذف صورة مسموح بس من خطوة remove_old_images بعد ما تنحفظ نسخة منها،
    // وحذف تصنيف مسموح بس بطلب صريح من المالك (بعد حفظ اسمه ومنتجاته)
    const okImage = allowImageDelete && /^\/products\/[^/]+\/images\/[^/]+\/$/.test(url);
    const okCategory = allowCategoryDelete && /^\/managers\/store\/categories\/\d+\/delete$/.test(url);
    if (!(okImage || okCategory)) {
      throw new Error("ممنوع الحذف بهالأداة. استعمل الإخفاء (is_published=false).");
    }
  }
  const wait = lastCall + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastCall = Date.now();
  const headers = {
    Accept: "application/json",
    "Accept-Language": lang,
    role: "Manager",
    "store-id": STORE_ID,
    Origin: "https://dashboard.zid.sa",
    Referer: "https://dashboard.zid.sa/",
    Cookie: `xManagerToken=${token()}`,
  };
  let body;
  if (json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
  if (form) body = form;
  const full = url.startsWith("http") ? url : API + url;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(full, { method, headers, body });
    if (res.status === 429) {
      const ra = Number(res.headers.get("retry-after") || 10);
      await new Promise(r => setTimeout(r, ra * 1000));
      continue;
    }
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
    if (res.status === 401) throw new Error("زد رفضت الرمز (401): الرمز انتهى أو غلط — طلّع رمز جديد.");
    if (!res.ok) {
      const msg = data && data.message ? JSON.stringify(data.message).slice(0, 400) : JSON.stringify(data).slice(0, 400);
      throw new Error(`${method} ${url} → ${res.status}: ${msg}`);
    }
    return data;
  }
  throw new Error("زد ضلّت ترد 429 (كثير طلبات). جرّب بعد شوي.");
}

// ---------- المنتجات ----------
function clean(p) {
  const c = { ...p };
  for (const f of PRIVATE_FIELDS) delete c[f];
  return c;
}
async function allProducts() {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const d = await zid("GET", `/products/?page=${page}&page_size=100&ordering=created_at`);
    out.push(...(d.results || []));
    if (!d.next) break;
  }
  return out;
}
async function getProduct(id) {
  return zid("GET", `/products/${id}/`, { lang: "all-languages" });
}
const nameOf = p => (p.name && (p.name.ar || p.name.en)) || (typeof p.name === "string" ? p.name : p.id);

function findProduct(products, ref) {
  const r = String(ref).trim();
  const hit = products.filter(p => p.id === r || p.sku === r || nameOf(p) === r);
  if (hit.length === 1) return hit[0];
  if (hit.length > 1) throw new Error(`"${r}" بيطابق أكثر من منتج — استعمل الـid أو SKU.`);
  const part = products.filter(p => nameOf(p).includes(r));
  if (part.length === 1) return part[0];
  throw new Error(part.length ? `"${r}" بيطابق ${part.length} منتجات: ${part.map(nameOf).join("، ")}` : `ما لقيت منتج اسمه "${r}".`);
}

// ---------- الخطة ----------
const show = v => v === undefined || v === null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// يدمج كائنات اللغات {ar,en} مع القديم حتى ما تنمسح لغة ما انذكرت
function mergeValue(field, oldV, newV) {
  if (["name", "description", "short_description"].includes(field) && newV && typeof newV === "object" && !Array.isArray(newV)) {
    return { ...(oldV && typeof oldV === "object" ? oldV : {}), ...newV };
  }
  return newV;
}

async function buildPlan(changes) {
  if (!Array.isArray(changes)) throw new Error("ملف التعديلات لازم يكون قائمة [ ... ].");
  const products = await allProducts();
  const items = [];
  for (const ch of changes) {
    if (ch.delete || ch.remove) throw new Error("ممنوع الحذف. للإخفاء استعمل: \"set\": {\"is_published\": false}");
    const base = findProduct(products, ch.product);
    const full = clean(await getProduct(base.id));
    const set = ch.set || {};
    for (const [field, raw] of Object.entries(set)) {
      if (!EDITABLE.has(field)) throw new Error(`الحقل "${field}" مش مسموح تعديله بالأداة.`);
      const oldV = full[field];
      const newV = mergeValue(field, oldV, raw);
      if (same(oldV, newV)) continue;
      items.push({ id: full.id, product: nameOf(full), field, old: oldV ?? null, new: newV });
    }
    if (ch.remove_images_after !== undefined) {
      const keep = Number(ch.remove_images_after);
      const imgs = [...(full.images || [])].sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
      const gone = imgs.slice(keep);
      if (gone.length) items.push({ id: full.id, product: nameOf(full), field: "remove_old_images", old: `${imgs.length} صور`, new: `بتضل أول ${keep}، وبتنشال ${gone.length} (بعد ما تنحفظ نسخة منها)`, remove: gone.map(i => ({ id: i.id, url: (i.image && (i.image.full_size || i.image.large)) || "" })) });
    }
    if (ch.replace_images && ch.replace_images.length) {
      const files = ch.replace_images.map(img => {
        const f = path.resolve(img);
        if (!fs.existsSync(f)) throw new Error(`الصورة مش موجودة: ${img}`);
        return f;
      });
      const sha = crypto.createHash("sha1").update(files.map(f => fs.readFileSync(f)).reduce((a, b) => Buffer.concat([a, b]))).digest("hex").slice(0, 10);
      const oldCount = (full.images || []).length;
      items.push({ id: full.id, product: nameOf(full), field: "replace_images", old: `${oldCount} صور قديمة`, new: `${files.length} صور جديدة بالأول (القديمة بتنزل لآخر المعرض، ما بتنحذف)`, files, sha, alt: ch.alt_text || nameOf(full), old_image_ids: (full.images || []).map(i => i.id) });
    }
    for (const img of ch.add_images || []) {
      const f = path.resolve(img);
      if (!fs.existsSync(f)) throw new Error(`الصورة مش موجودة: ${img}`);
      const hash = crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex").slice(0, 10);
      items.push({ id: full.id, product: nameOf(full), field: "add_image", old: `${(full.images || []).length} صور`, new: path.basename(f), file: f, sha: hash, alt: ch.alt_text || nameOf(full) });
    }
  }
  const code = crypto.createHash("sha256").update(JSON.stringify(items.map(i => [i.id, i.field, i.old, i.new, i.sha || "", i.old_image_ids || [], (i.remove || []).map(r => r.id)]))).digest("hex").slice(0, 6).toUpperCase();
  return { created_at: new Date().toISOString(), store_id: STORE_ID, code, items };
}

function planTable(plan) {
  const rows = plan.items.map((i, n) => `| ${n + 1} | ${i.product} | ${i.field} | ${show(i.old).slice(0, 80)} | ${show(i.new).slice(0, 80)} |`);
  return ["| # | المنتج | الحقل | القديم | الجديد |", "|---|---|---|---|---|", ...rows].join("\n");
}

function savePlan(plan) {
  fs.mkdirSync(PLAN_DIR, { recursive: true });
  const f = path.join(PLAN_DIR, `plan-${plan.created_at.replace(/[:.]/g, "-")}-${plan.code}.json`);
  fs.writeFileSync(f, JSON.stringify(plan, null, 2));
  return f;
}

async function applyPlan(planFile, confirm, limit) {
  const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
  if (!confirm || confirm.toUpperCase() !== plan.code) {
    throw new Error(`رمز الموافقة غلط. رمز هالخطة: ${plan.code} — ما بنفّذ إلا بالرمز الصحيح.`);
  }
  let items = plan.items;
  const ids = [...new Set(items.map(i => i.id))];
  const allowIds = limit ? ids.slice(0, limit) : ids;
  items = items.filter(i => allowIds.includes(i.id));

  // 1) نسخة احتياطية كاملة للمنتجات المعنية قبل أي تعديل + تأكد إن القيم القديمة ما تغيّرت
  const backup = { created_at: new Date().toISOString(), store_id: STORE_ID, plan_code: plan.code, products: [] };
  for (const id of allowIds) {
    const cur = clean(await getProduct(id));
    backup.products.push(cur);
    for (const it of items.filter(i => i.id === id && !["add_image", "replace_images", "remove_old_images"].includes(i.field))) {
      if (!same(cur[it.field], it.old)) {
        throw new Error(`"${it.product}" (${it.field}) تغيّر من وقت الخطة — اعمل خطة جديدة. ما انعمل أي تعديل.`);
      }
    }
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const bf = path.join(BACKUP_DIR, `backup-${backup.created_at.replace(/[:.]/g, "-")}-${plan.code}.json`);
  fs.writeFileSync(bf, JSON.stringify(backup, null, 2));
  console.log(`✔ نسخة احتياطية: ${path.relative(process.cwd(), bf)}`);

  // 2) التنفيذ
  const results = [];
  for (const id of allowIds) {
    const its = items.filter(i => i.id === id);
    const patch = {};
    for (const it of its.filter(i => !["add_image", "replace_images", "remove_old_images"].includes(i.field))) patch[it.field] = it.new;
    if (Object.keys(patch).length) {
      await zid("PATCH", `/products/${id}/`, { json: patch });
      const after = clean(await getProduct(id));
      for (const [f, v] of Object.entries(patch)) {
        results.push({ product: its[0].product, field: f, ok: same(after[f], v) || (typeof v === "object" && v && Object.entries(v).every(([k, x]) => same((after[f] || {})[k], x))) });
      }
    }
    for (const it of its.filter(i => i.field === "remove_old_images")) {
      const dir = path.join(BACKUP_DIR, "images", id);
      fs.mkdirSync(dir, { recursive: true });
      let removed = 0;
      for (const r of it.remove) {
        // 1) نحفظ الصورة عندنا أول، وإذا ما انحفظت ما منشيلها
        const res = await fetch(r.url);
        if (!res.ok) { console.log(`⚠ ما قدرت أحفظ صورة من "${it.product}" — ما شلتها`); continue; }
        fs.writeFileSync(path.join(dir, `${r.id}${path.extname(new URL(r.url).pathname) || ".jpg"}`), Buffer.from(await res.arrayBuffer()));
        fs.writeFileSync(path.join(dir, `${r.id}.url.txt`), r.url);
        await zid("DELETE", `/products/${id}/images/${r.id}/`, { allowImageDelete: true });
        removed++;
      }
      results.push({ product: it.product, field: `صور قديمة: انحفظت وانشالت ${removed} من ${it.remove.length}`, ok: removed === it.remove.length });
    }
    for (const it of its.filter(i => i.field === "replace_images")) {
      const newIds = [];
      for (const f of it.files) {
        const fd = new FormData();
        fd.append("image", new Blob([fs.readFileSync(f)], { type: "image/jpeg" }), path.basename(f));
        fd.append("alt_text", it.alt || it.product);
        const r = await zid("POST", `/products/${id}/images/`, { form: fd });
        if (r && r.id) newIds.push(r.id);
      }
      // ترتيب: الجديدة بالأول بنفس ترتيب الملفات، والقديمة بعدها (بدون حذف)
      const order = [...newIds, ...it.old_image_ids];
      for (let k = 0; k < order.length; k++) {
        await zid("PATCH", `/products/${id}/images/${order[k]}/`, { json: { display_order: k + 1 } });
      }
      const after = await getProduct(id);
      const firstOk = after.images && after.images[0] && after.images[0].id === newIds[0];
      results.push({ product: it.product, field: `صور: انرفع ${newIds.length} من ${it.files.length}`, ok: newIds.length === it.files.length && firstOk });
    }
    for (const it of its.filter(i => i.field === "add_image")) {
      const fd = new FormData();
      fd.append("image", new Blob([fs.readFileSync(it.file)]), path.basename(it.file));
      fd.append("alt_text", it.alt || it.product);
      await zid("POST", `/products/${id}/images/`, { form: fd });
      results.push({ product: it.product, field: `صورة ${it.new}`, ok: true });
    }
  }
  console.log("\n| المنتج | الحقل | النتيجة |\n|---|---|---|");
  for (const r of results) console.log(`| ${r.product} | ${r.field} | ${r.ok ? "✔ تم" : "⚠ تحقق يدوي"} |`);
  if (limit && ids.length > allowIds.length) console.log(`\n(نفّذت ${allowIds.length} من ${ids.length} منتجات بسبب --limit. الباقي ما انلمس.)`);
}

// خطة استرجاع: ترجّع الحقول اللي تعدّلت بخطة سابقة لقيمها من النسخة الاحتياطية
function restoreChanges(backupFile, planFile) {
  const backup = JSON.parse(fs.readFileSync(backupFile, "utf8"));
  const plan = planFile ? JSON.parse(fs.readFileSync(planFile, "utf8")) : null;
  const changes = [];
  for (const p of backup.products) {
    const fields = plan ? [...new Set(plan.items.filter(i => i.id === p.id && i.field !== "add_image").map(i => i.field))] : [];
    const set = {};
    for (const f of fields) set[f] = p[f];
    if (Object.keys(set).length) changes.push({ product: p.id, set });
  }
  return changes;
}

// ---------- الأوامر ----------
async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

  if (cmd === "list") {
    const ps = await allProducts();
    const q = opt("--search");
    console.log("| # | المنتج | السعر | بعد الخصم | الكمية | ظاهر | id |\n|---|---|---|---|---|---|---|");
    ps.filter(p => !q || nameOf(p).includes(q)).forEach((p, n) =>
      console.log(`| ${n + 1} | ${nameOf(p)} | ${show(p.price)} | ${show(p.sale_price)} | ${p.is_infinite ? "∞" : show(p.quantity)} | ${p.is_published ? "✔" : "✘"} | ${p.id} |`));
    console.log(`\nالمجموع: ${ps.length}`);
    return;
  }
  if (cmd === "snapshot") {
    const ps = await allProducts();
    const full = [];
    for (const p of ps) full.push(clean(await getProduct(p.id)));
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const f = path.join(BACKUP_DIR, `snapshot-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.writeFileSync(f, JSON.stringify({ created_at: new Date().toISOString(), store_id: STORE_ID, products: full }, null, 2));
    console.log(`✔ نسخة كاملة لـ ${full.length} منتج: ${path.relative(process.cwd(), f)}`);
    return;
  }
  if (cmd === "plan") {
    const changes = JSON.parse(fs.readFileSync(args[0], "utf8"));
    const plan = await buildPlan(changes);
    if (!plan.items.length) { console.log("ما في شي يتغيّر — كل القيم متل ما هي."); return; }
    const f = savePlan(plan);
    console.log(planTable(plan));
    console.log(`\nالخطة محفوظة: ${path.relative(process.cwd(), f)}\nرمز الموافقة: ${plan.code}\nللتنفيذ: node zid.js apply ${path.relative(process.cwd(), f)} --confirm ${plan.code} [--limit 1]`);
    return;
  }
  if (cmd === "apply") {
    await applyPlan(args[0], opt("--confirm"), opt("--limit") ? Number(opt("--limit")) : undefined);
    return;
  }
  if (cmd === "restore") {
    // node zid.js restore backups/backup-....json plans/plan-....json → بيعمل خطة استرجاع (بدها موافقة متل أي خطة)
    const changes = restoreChanges(args[0], args[1]);
    if (!changes.length) { console.log("ما لقيت حقول للاسترجاع."); return; }
    const plan = await buildPlan(changes);
    const f = savePlan(plan);
    console.log(planTable(plan));
    console.log(`\nخطة الاسترجاع: ${path.relative(process.cwd(), f)}\nرمز الموافقة: ${plan.code}`);
    return;
  }
  console.log(`الاستعمال:
  node zid.js list [--search نص]          عرض المنتجات
  node zid.js snapshot                     نسخة احتياطية كاملة لكل المنتجات
  node zid.js plan changes.json            جدول قبل/بعد + رمز موافقة (بدون أي تعديل)
  node zid.js apply plans/<plan>.json --confirm <رمز> [--limit 1]
  node zid.js restore backups/<backup>.json plans/<plan>.json   خطة ترجيع للقيم القديمة`);
}

if (require.main === module) {
  main().catch(e => { console.error("✘ " + e.message); process.exit(1); });
}
module.exports = { buildPlan, mergeValue, findProduct, planTable, restoreChanges, zid };
