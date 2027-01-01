// Start a local server first: python3 -m http.server 8864 --bind 127.0.0.1
const { chromium } = require("playwright"), assert = require("node:assert/strict"), path = require("node:path"), fs = require("node:fs");
let browser, preview;
(async () => {
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH || (fs.existsSync(chromium.executablePath()) ? chromium.executablePath() : "/usr/bin/chromium");
  browser = await chromium.launch({ headless: true, executablePath, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on("pageerror", error => errors.push(error.message)); page.on("dialog", dialog => dialog.accept());
  if (!process.env.WAREHOUSE_PREVIEW_URL) preview = await require("./warehouse-server.js")();
  const previewUrl = process.env.WAREHOUSE_PREVIEW_URL || preview.url;
  await page.goto(previewUrl);
  await page.locator("#whCountProgress").waitFor();
  const counts = page.locator("[data-wh-count]");
  assert.equal(await counts.count(), 3);
  assert.equal(await counts.nth(0).inputValue(), "");
  await counts.nth(0).fill("0"); assert((await page.locator("#whCountProgress").textContent()).includes("1 / 3"));
  assert.equal(await counts.nth(1).inputValue(), "", "Blank does not become zero");
  await counts.nth(1).fill("0"); await counts.nth(2).fill("0");
  await page.locator("#whSaveOpening").click(); await page.getByText("تم حفظ المسودة", { exact: true }).waitFor();
  await page.locator("#whOpeningChecked").check(); assert(await page.locator("#whApproveOpening").isDisabled());
  const catalog = page.locator(".wh-message details").first();
  assert.equal(await catalog.getAttribute("open"), null, "Catalog details are collapsed by default");
  assert.equal(await page.getByText("صنف اختبار مجمع مستبعد حتى تحديد الاسم والوحدة", { exact: true }).isVisible(), false);
  await catalog.locator("summary").click();
  assert(await page.getByText("صنف اختبار مجمع مستبعد حتى تحديد الاسم والوحدة", { exact: true }).isVisible());
  await page.screenshot({ path: path.join(__dirname, "../warehouse-before-jan1.png"), fullPage: true });

  await page.locator("#demoDate").selectOption("2027-01-01"); await page.locator("#whCountProgress").waitFor();
  await page.locator("#demoRole").selectOption("accountant"); await page.locator("#whCountProgress").waitFor();
  assert.equal(await page.locator("#whApproveOpening").count(), 0);
  assert(await page.locator("#whSaveOpening").isDisabled()); assert(await page.locator("[data-wh-count]").first().isDisabled());
  await page.screenshot({ path: path.join(__dirname, "../warehouse-accountant.png"), fullPage: true });
  await page.locator("#demoRole").selectOption("chef"); await page.locator("#whCountProgress").waitFor();
  assert.equal(await page.locator("#whApproveOpening").count(), 0);
  await page.locator("#demoRole").selectOption("owner"); await page.locator("#whOpeningChecked").waitFor();
  await page.locator("#whOpeningChecked").check(); assert(await page.locator("#whApproveOpening").isEnabled());
  await page.locator("#whApproveOpening").click(); await page.locator("#whSaveOpening").waitFor({ state: "detached" });

  await page.locator('[data-wh-screen="receive"]').click(); await page.locator("#whReceiptSupplier").waitFor();
  await page.locator("#whReceiptDate").fill("2027-01-01");
  await page.locator("#whReceiptSupplier").fill("مورد اختبار"); await page.locator("#whReceiptRef").fill("TEST-DELIVERY-1");
  await page.locator("#whReceiptPayment").selectOption("آجل");
  await page.locator('[data-wh-line-field="material_id"]').selectOption("test-rice");
  await page.locator('[data-wh-line-field="qty"]').fill("2");
  await page.locator("#whReceiptInvoice").selectOption("test-invoice-a");
  assert.equal(await page.locator('[data-wh-line-field="invoice_line_no"]').inputValue(), "");
  assert(await page.locator("#whPostReceipt").isDisabled());
  await page.locator("#whSaveReceipt").click(); await page.getByText("تم حفظ المسودة", { exact: true }).waitFor();
  assert(await page.locator("#whPostReceipt").isDisabled(), "Saving an unbound draft does not enable posting");
  await page.locator('[data-wh-line-field="invoice_line_no"]').selectOption("2");
  assert(await page.getByText("كمية الفاتورة غير معلومة، لا يمكن فحص سقفها", { exact: true }).isVisible());
  await page.locator('[data-wh-line-field="invoice_line_no"]').selectOption("1");
  await page.locator("#whReceiptInvoice").selectOption("test-invoice-b");
  assert.equal(await page.locator('[data-wh-line-field="invoice_line_no"]').inputValue(), "", "Changing invoice clears source-line bindings");
  assert(await page.locator("#whPostReceipt").isDisabled());
  await page.locator("#whReceiptInvoice").selectOption("test-invoice-a");
  await page.locator('[data-wh-line-field="invoice_line_no"]').selectOption("1");
  await page.locator("#whSaveReceipt").click(); await page.getByText("تم حفظ المسودة", { exact: true }).waitFor();
  assert(await page.locator("#whPostReceipt").isEnabled());
  await page.screenshot({ path: path.join(__dirname, "../warehouse-receipt.png"), fullPage: true });
  await page.locator("#whPostReceipt").click(); await page.locator("#whPostReceipt").waitFor({ state: "detached" });
  const capped = await page.evaluate(async () => {
    const line = { ...structuredClone(previewData.receipts[0].lines[0]), line_id: crypto.randomUUID(), qty: 2 };
    const saved = await SupaEngine.warehouse({ action: "receipt_save", p_row: { location_id: "main_warehouse", received_date: "2027-01-01", batch_ref: "TEST-DELIVERY-OVER-CAP", supplier: "مورد اختبار", invoice_id: "test-invoice-a", payment_method: "آجل", lines: [line], idempotency_key: crypto.randomUUID() } });
    try { await SupaEngine.warehouse({ action: "receipt_post", p_id: saved.receipt.id, p_revision: saved.receipt.revision, idempotency_key: crypto.randomUUID() }); return false; }
    catch (error) { return /exceed invoice quantity/.test(error.message); }
  });
  assert(capped, "Fixture server rejects a second 2kg partial against a 3kg invoice after 2kg was received");
  await page.locator('[data-wh-screen="stock"]').click(); await page.locator("#whAsOf").waitFor();
  assert((await page.locator(".wh-stock-row").first().textContent()).includes("2 كجم"));
  assert(await page.getByText("الرصيد يشمل الافتتاح والوارد المعتمد بعد خصم صافي صرف المطبخ. التحويلات الأخرى غير مشمولة.", { exact: true }).isVisible());
  await page.evaluate(() => previewKitchenIssues.push(
    { material_id: "test-rice", work_date: "2027-01-01", issued: 700, returned: 200 },
    { material_id: "test-rice", work_date: "2027-01-02", issued: 100, returned: 0 }
  ));
  for (let refresh = 0; refresh < 2; refresh++) {
    await page.locator("#whRefresh").click();
    await page.locator(".wh-stock-row").first().waitFor();
    assert.equal(await page.locator(".wh-stock-row").first().locator("b").textContent(), "1.5 كجم",
      "Only net kitchen issues up to the selected day are deducted, once per physical receipt");
  }
  assert.equal(await page.evaluate(() => previewData.receipts.filter(r => r.status === "posted").length), 1, "One physical receipt is recorded");
  await page.screenshot({ path: path.join(__dirname, "../warehouse-stock.png"), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, "Mobile layout has no horizontal overflow");
  assert.deepEqual(errors, []);
  const englishUrl = new URL(previewUrl); englishUrl.searchParams.set("lang", "en");
  await page.goto(englishUrl.href); await page.getByRole("tab", { name: "Receive goods", exact: true }).waitFor();
  const bengaliUrl = new URL(previewUrl); bengaliUrl.searchParams.set("lang", "bn");
  await page.goto(bengaliUrl.href); await page.getByRole("tab", { name: "পণ্য গ্রহণ", exact: true }).waitFor();
  await browser.close(); await preview?.close(); console.log("warehouse browser checks passed: mobile count, permissions, cutoff, catalog, receipt posting, stock scope and language previews");
})().catch(async error => { console.error(error); await browser?.close(); await preview?.close(); process.exitCode = 1; });
