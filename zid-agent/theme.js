// ==================== تعديل ثيم زد (Vitrin) ====================
// node theme.js backup                 نسخة من إعدادات الثيم
// node theme.js apply theme-plan.json  تطبيق خطة (ألوان، أقسام، بانرات، تصنيفات) — بعد موافقة المالك
// كل التعديلات بتنحفظ كمسودة وبعدين بتنتشر (publish). زد بتحفظ تاريخ الإعدادات وفيه ترجيع.
const fs = require("fs");
const path = require("path");
const { zid } = require("./zid.js");
const H = "https://hermod.zid.sa/v2/stores/themes/";

async function activeTheme() { return zid("GET", H + "active"); }
async function backup(st) {
  const d = await zid("GET", `${H}${st}/settings/export`);
  fs.mkdirSync(path.join(__dirname, "backups"), { recursive: true });
  const f = path.join(__dirname, "backups", `theme-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(f, JSON.stringify(d, null, 2));
  console.log("✔ نسخة إعدادات الثيم:", path.relative(process.cwd(), f));
  return d;
}
const T = (st, tpl) => `${H}${st}/templates/${tpl}`;
async function setLayout(st, group, settings, lang = "ar") {
  return zid("PATCH", `${T(st, "layout.jinja")}/layout/${group}/settings?language=${lang}`, { json: settings });
}
async function addSection(st, template, lang = "ar") {
  return zid("POST", `${T(st, "home.jinja")}/sections/?language=${lang}`, { json: { template_name: template } });
}
async function setSection(st, id, settings, lang = "ar") {
  return zid("PATCH", `${T(st, "home.jinja")}/sections/${id}/settings/?language=${lang}&setting_type=section`, { json: settings });
}
async function homeSections(st, lang = "ar") {
  const d = await zid("GET", `${T(st, "home.jinja")}/schema/?language=${lang}`);
  return d.schema.sections;
}
async function reorder(st, ids, lang = "ar") {
  return zid("POST", `${T(st, "home.jinja")}/reorder-sections?language=${lang}`, { json: { section_ids: ids } });
}
async function publish(st) { return zid("POST", `${H}${st}/templates/settings/publish/`, { json: {} }); }

async function categories() {
  const d = await zid("GET", "/managers/store/categories");
  return d.categories || d.results || d;
}
async function createCategory(ar, en) {
  const fd = new FormData();
  fd.append("name[ar]", ar); fd.append("name[en]", en);
  fd.append("description[ar]", ar); fd.append("description[en]", en);
  const d = await zid("POST", "/managers/store/categories/add", { form: fd });
  return d.category || d;
}
async function uploadHostedImage(productId, file) {
  // صور الوصف: بتنرفع على media.zid.store وما بتظهر بمعرض المنتج
  const fd = new FormData();
  fd.append("image", new Blob([fs.readFileSync(file)], { type: file.endsWith(".png") ? "image/png" : "image/jpeg" }), path.basename(file));
  const d = await zid("POST", `/products/${productId}/description-images/`, { form: fd });
  return d.image && d.image.full_size;
}

async function apply(planFile) {
  const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
  const st = (await activeTheme()).id;
  await backup(st);
  const log = [];

  // 1) التصنيفات وربط المنتجات (بدون شيل أي تصنيف موجود)
  const catIds = {};
  if (plan.categories) {
    let cats = await categories();
    for (const c of plan.categories) {
      let hit = cats.find(x => (x.names && x.names.ar) === c.ar || x.name === c.ar);
      if (!hit) { hit = await createCategory(c.ar, c.en); log.push(`تصنيف جديد: ${c.ar}`); cats = await categories(); hit = cats.find(x => (x.names && x.names.ar) === c.ar || x.name === c.ar) || hit; }
      catIds[c.ar] = hit.id;
      for (const pid of c.products || []) {
        try { await zid("POST", `/products/${pid}/categories/`, { json: { id: Number(hit.id) } }); }
        catch (e) { if (!/exist|موجود|already/i.test(e.message)) throw e; }
      }
      log.push(`${c.ar}: ${(c.products || []).length} منتج`);
    }
  }
  // 2) الألوان وبطاقة المنتج والخط
  for (const [group, settings] of Object.entries(plan.layout || {})) {
    await setLayout(st, group, settings); log.push(`إعدادات ${group}`);
  }
  // 3) رفع الصور (بانرات وأيقونات) على media.zid.store
  const hosted = {};
  for (const [k, f] of Object.entries(plan.images || {})) hosted[k] = await uploadHostedImage(plan.image_host_product, f);
  const fill = v => JSON.parse(JSON.stringify(v), (key, val) => (typeof val === "string" && val.startsWith("@img:") ? hosted[val.slice(5)] : typeof val === "string" && val.startsWith("@cat:") ? undefined : val));
  const catVal = v => JSON.parse(JSON.stringify(v), (key, val) => (val && typeof val === "object" && typeof val.category === "string" ? { id: Number(catIds[val.category]), type: "products_category", name: val.category } : val));
  // 4) الأقسام
  const existing = await homeSections(st);
  const order = [];
  for (const s of plan.sections || []) {
    let id = s.reuse ? (existing.find(x => x.template === s.template) || {}).section_id : null;
    if (!id) { const r = await addSection(st, s.template); id = r.section_id || (r.section && r.section.section_id) || r.id; log.push(`قسم جديد: ${s.template}`); }
    await setSection(st, id, catVal(fill(s.settings)));
    order.push(id);
  }
  // الأقسام القديمة اللي ما انذكرت بتضل بآخر الصفحة (ما منحذف شي)
  const all = (await homeSections(st)).map(x => x.section_id);
  await reorder(st, [...order, ...all.filter(x => !order.includes(x))]);
  if (plan.publish) { await publish(st); log.push("✔ انتشرت التعديلات على المتجر"); }
  console.log(log.map(l => "• " + l).join("\n"));
  fs.writeFileSync(path.join(__dirname, "backups", `theme-hosted-images.json`), JSON.stringify(hosted, null, 2));
}

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  (async () => {
    if (cmd === "backup") { const st = (await activeTheme()).id; await backup(st); return; }
    if (cmd === "apply") { await apply(arg); return; }
    console.log("node theme.js backup | node theme.js apply theme-plan.json");
  })().catch(e => { console.error("✘ " + e.message); process.exit(1); });
}
module.exports = { activeTheme, backup, setLayout, addSection, setSection, homeSections, reorder, publish, categories, createCategory };
