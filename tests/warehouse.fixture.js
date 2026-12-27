// Synthetic preview data. No Pro House inventory quantities or financial rows.
(function (root) {
  const fixture = {
    schema_version: 1, cutover_date: "2027-01-01", location: { id: "main_warehouse", name: "مستودع الروضة" },
    permissions: { can_read: true, can_write: true, can_approve: true },
    materials: [
      { id: "test-rice", name: "أرز — صنف اختبار", category: "نشويات", base_unit: "جم", opening_countable: true },
      { id: "test-cups", name: "كوب — صنف اختبار", category: "تغليف", base_unit: "حبة", opening_countable: true },
      { id: "test-cleaner", name: "منظف — صنف اختبار", category: "منظفات", base_unit: "مل", opening_countable: true }
    ],
    catalog_warnings: ["صنف اختبار مجمع مستبعد حتى تحديد الاسم والوحدة"],
    opening: { id: "test-opening", location_id: "main_warehouse", status: "draft", revision: 1, effective_date: "2027-01-01",
      expected_material_ids: ["test-rice", "test-cups", "test-cleaner"],
      lines: [ { material_id: "test-rice", qty_base: null, note: "" }, { material_id: "test-cups", qty_base: null, note: "" }, { material_id: "test-cleaner", qty_base: null, note: "" } ], missing_count: 3 },
    balances: [], receipts: [], invoices: [
      { id: "test-invoice-a", invoice_no: "TEST-INVOICE-A", invoice_date: "2027-01-01", supplier: "Test supplier", lines: [
        { line_no: 1, name: "أرز — سطر فاتورة اختبار", qty: 3, unit: "كجم" },
        { line_no: 2, name: "أرز — كمية فاتورة غير معلومة", qty: null, unit: "كجم" }
      ] },
      { id: "test-invoice-b", invoice_no: "TEST-INVOICE-B", invoice_date: "2027-01-01", supplier: "Another test supplier", lines: [
        { line_no: 1, name: "أرز — فاتورة اختبار ثانية", qty: 1, unit: "كجم" }
      ] }
    ], movements: [], warnings: [],
    balance_scope: "opening_and_receipts_only", is_complete_stock_balance: false
  };
  if (typeof module !== "undefined" && module.exports) module.exports = fixture;
  else root.WAREHOUSE_FIXTURE = fixture;
})(typeof globalThis !== "undefined" ? globalThis : this);
