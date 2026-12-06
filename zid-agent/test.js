// اختبارات بسيطة بدون اتصال بزد
const assert = require("assert");
const { mergeValue, findProduct, zid } = require("./zid.js");
assert.deepStrictEqual(mergeValue("name", { ar: "أ", en: "A" }, { ar: "ب" }), { ar: "ب", en: "A" });
assert.strictEqual(mergeValue("price", 10, 12), 12);
const ps = [{ id: "1", sku: "S1", name: { ar: "كبريت اصلي !" } }, { id: "2", sku: "S2", name: { ar: "صادوه" } }];
assert.strictEqual(findProduct(ps, "صادوه").id, "2");
assert.strictEqual(findProduct(ps, "S1").id, "1");
assert.strictEqual(findProduct(ps, "كبريت").id, "1");
assert.throws(() => findProduct(ps, "غير موجود"));
zid("DELETE", "/products/1/", { allowImageDelete: true }).then(() => { throw new Error("DELETE لازم ينرفض"); }, e => {
  assert.ok(/ممنوع الحذف/.test(e.message));
  console.log("✔ كل الاختبارات نجحت");
});
