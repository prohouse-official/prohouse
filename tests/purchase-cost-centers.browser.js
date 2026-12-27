"use strict";
// Uses only demo fixtures. Run against the local HTTP server, never production.
const assert = require("node:assert/strict");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require("/opt/node22/lib/node_modules/playwright"); }
const BASE = process.env.SMOKE_URL || "http://localhost:8765";
(async () => {
  const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Riyadh" })).newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(BASE + "/?demo=1&tab=purchases", { waitUntil: "load" });
    await page.fill("#loginPinInput", "1111");
    await page.click("#loginSubmitBtn");
    await page.waitForFunction(() => typeof Auth !== "undefined" && Auth.isOwner());
    await page.waitForSelector("#purBranchSelect");
    for (const branch of ["غير محدد", "مشترك بين الفروع", "مركز قديم محفوظ"]) {
      await page.evaluate(branch => {
        const invoice = { id: "_center_fixture", source: "google_form", kind: "invoice", status: "pending",
          invoice_date: todayStr(), invoice_no: "SYNTHETIC", supplier: "Synthetic supplier", branch,
          subtotal: 20, vat: 3, total: 23, lines: [] };
        purInvoices = [invoice]; purDraft = JSON.parse(JSON.stringify(invoice)); purOpenId = invoice.id;
        purBranch = ""; renderPurchasesView();
      }, branch);
      const selector = page.locator('.pur-detail select[data-f="branch"]');
      assert.equal(await selector.inputValue(), branch, "imported center stays selected");
      assert.ok((await page.locator("#purBranchSelect option").allTextContents()).some(v => v === branch));
      await page.locator('.pur-detail input[data-f="supplier"]').fill("Edited synthetic supplier");
      assert.equal(await page.evaluate(() => purDraft.branch), branch, "unrelated edit cannot move invoice to Rawdah");
      assert.equal(await selector.inputValue(), branch);
    }
    const defaults = await page.evaluate(() => {
      newPurchaseInvoice();
      return { branch: purDraft.branch, selected: document.querySelector('.pur-detail select[data-f="branch"]').value };
    });
    assert.deepEqual(defaults, { branch: "الروضة", selected: "الروضة" }, "new invoice intentionally retains the central-kitchen default");
    assert.deepEqual(errors, []);
    console.log("✓ purchase center UI: unknown/shared/legacy values, unrelated edit and new-invoice default");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
