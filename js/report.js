// ==================== التقارير (يوم / شهر / فترة) + فلاتر + تصدير Excel ====================

let lastReportData = null;      // البيانات الخام من السيرفر (كل الفروع/الموظفين) لنفس الفترة
let lastReportRange = { start: "", end: "" };
let lastFilteredDays = [];      // بعد تطبيق فلاتر الفرع/الموظف/التصنيف — تُستخدم بالعرض والتصدير معاً

function monthRange(monthStr) {
  const [y, m] = monthStr.split("-").map(Number);
  const start = monthStr + "-01";
  const lastDay = new Date(y, m, 0).getDate();
  const end = monthStr + "-" + String(lastDay).padStart(2, "0");
  return { start, end };
}

// ---- تحميل مكتبات التقارير عند الطلب ----
// بتنجلب مرة وحدة بس أول ما تُفتح شاشة التقارير. لو ما في نت، بتفشل بهدوء — الجداول
// بتضل تشتغل، وبس الرسم البياني والتصدير بيتعطلوا (الكود اللي بيستخدمهم بيفحص وجودهم أصلاً).
let reportLibsPromise = null;
function loadReportLibs() {
  if (reportLibsPromise) return reportLibsPromise;
  const load = (src) => new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  reportLibsPromise = Promise.all([
    load("https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js"),
    load("https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js")
  ]);
  return reportLibsPromise;
}

function initReportTab() {
  document.getElementById("reportType").addEventListener("change", (e) => {
    const type = e.target.value;
    const isTomorrow = type === "tomorrow";
    document.getElementById("dailyReportControls").classList.toggle("hidden", type !== "daily");
    document.getElementById("entriesReportControls").classList.toggle("hidden", type === "daily" || isTomorrow || type === "alj" || type === "acct" || type === "labels");
    document.getElementById("labelsReportControls").classList.toggle("hidden", type !== "labels");
    if (type === "labels" && typeof loadLabelsView === "function") loadLabelsView("labelsReportView");
    document.getElementById("acctReportControls").classList.toggle("hidden", type !== "acct");
    if (type === "acct") loadAcctReport();
    document.getElementById("tomorrowReportControls").classList.toggle("hidden", !isTomorrow);
    document.getElementById("aljReportControls").classList.toggle("hidden", type !== "alj");
    if (type === "alj") loadAljReports();
    if (isTomorrow) runTomorrowReport();
    if (type === "daily") runDailyReport();
    if (type === "entries") runReport();
  });
  initTomorrowReportControls();
  if (typeof initAcctReportControls === "function") initAcctReportControls();
  initDailyReportControls();
  const aljDate = document.getElementById("aljReportDate");
  if (aljDate) aljDate.addEventListener("change", () => loadAljReports(aljDate.value));

  const modeSel = document.getElementById("reportMode");
  const dayInput = document.getElementById("reportDayInput");
  const monthInput = document.getElementById("reportMonthInput");
  const startInput = document.getElementById("reportStartInput");
  const endInput = document.getElementById("reportEndInput");
  const rangeSep = document.getElementById("reportRangeSep");

  function syncBars() {
    const mode = modeSel.value;
    document.getElementById("reportDayBar").classList.toggle("hidden", mode !== "day");
    monthInput.classList.toggle("hidden", mode !== "month");
    startInput.classList.toggle("hidden", mode !== "range");
    endInput.classList.toggle("hidden", mode !== "range");
    rangeSep.classList.toggle("hidden", mode !== "range");
  }
  modeSel.addEventListener("change", syncBars);
  syncBars();

  document.getElementById("reportGoBtn").addEventListener("click", runReport);
  document.getElementById("exportExcelBtn").addEventListener("click", exportExcel);
  ["reportBranchFilter", "reportCategoryFilter", "reportEmployeeFilter"].forEach(id => {
    document.getElementById(id).addEventListener("change", () => renderReport(lastReportData));
  });
  document.getElementById("reportFlaggedOnly").addEventListener("change", () => renderReport(lastReportData));

  document.getElementById("reportDayInput").value = todayStr();
  document.getElementById("reportMonthInput").value = todayStr().slice(0, 7);
  const r = monthRange(todayStr().slice(0, 7));
  document.getElementById("reportStartInput").value = r.start;
  document.getElementById("reportEndInput").value = r.end;

  populateReportFilterOptions();
  // التقرير الافتراضي «تقرير اليوم» ينعرض لما تنفتح شاشة التقارير (بدل ما يحمّل تقرير الشهر عند كل فتح للتطبيق)
}

async function populateReportFilterOptions() {
  const branchSel = document.getElementById("reportBranchFilter");
  branchSel.innerHTML = `<option value="">كل الفروع</option>` + branchList().map(b => `<option value="${b}">${b}</option>`).join("");

  await Items.load();
  const cats = [...new Set(Items.current.map(it => it.category).filter(Boolean))].sort((a, b) => categoryRank(a) - categoryRank(b));
  document.getElementById("reportCategoryFilter").innerHTML = `<option value="">كل التصنيفات</option>` + cats.map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`).join("");

  const empData = Sync.cacheGet("employees");
  const employees = (empData && empData.value) || [];
  document.getElementById("reportEmployeeFilter").innerHTML = `<option value="">كل الموظفين</option>` + employees.map(e => `<option value="${escHtml(e.name)}">${escHtml(e.name)}</option>`).join("");
}

function currentReportRange() {
  const mode = document.getElementById("reportMode").value;
  if (mode === "day") {
    const d = document.getElementById("reportDayInput").value || todayStr();
    return { start: d, end: d };
  }
  if (mode === "month") {
    const m = document.getElementById("reportMonthInput").value || todayStr().slice(0, 7);
    return monthRange(m);
  }
  const start = document.getElementById("reportStartInput").value;
  const end = document.getElementById("reportEndInput").value;
  return { start: start || todayStr(), end: end || todayStr() };
}

async function runReport() {
  const view = document.getElementById("reportView");
  view.innerHTML = '<div class="loader">جاري تجميع التقرير…</div>';
  const { start, end } = currentReportRange();
  lastReportRange = { start, end };

  const cacheKey = "report:" + start + ":" + end;
  try {
    localStorage.removeItem("ph_cache:" + cacheKey);
    localStorage.removeItem("ph_cache:tabsense:" + start + ":" + end);
  } catch (e) {}

  const [data, salesData, tsDetails] = await Promise.all([
    Sync.get("getReport", { start, end }, cacheKey),
    Sync.get("getSalesByCategory", { start, end }, "tabsense:" + start + ":" + end),
    SupaEngine.getTabsenseDetails(start, end).catch(() => null)
  ]);

  const reportObj = data || { days: [], totals: [], flaggedCount: 0 };
  if (salesData && Array.isArray(salesData)) {
    reportObj.tabsenseSales = salesData;
  }
  reportObj.tsDetails = tsDetails;

  lastReportData = reportObj;
  renderReport(reportObj);
}

// يعيد بناء "الإجمالي حسب الصنف" من مجموعة أيام مفلترة (يطابق منطق السيرفر لكن على العميل)
function computeTotalsFromDays(days) {
  const returnThreshold = thresholdFrom("returnThresholdPct", RETURN_THRESHOLD_DEFAULT);
  const totalsMap = {};
  days.forEach(d => (d.items || []).forEach(it => {
    if (!totalsMap[it.itemId]) totalsMap[it.itemId] = { itemId: it.itemId, itemName: it.itemName, unit: it.unit, totalReceived: 0, totalReturned: 0, dayCount: 0 };
    const t = totalsMap[it.itemId];
    const rec = Number(it.received), ret = Number(it.returned);
    if (!isNaN(rec) && it.received !== "" && it.received != null) { t.totalReceived += rec; t.dayCount += 1; }
    if (!isNaN(ret) && it.returned !== "" && it.returned != null) { t.totalReturned += ret; }
  }));
  let flaggedCount = 0;
  const totals = Object.values(totalsMap).map(t => {
    t.avgDaily = t.dayCount > 0 ? t.totalReceived / t.dayCount : null;
    t.returnPct = t.totalReceived > 0 ? t.totalReturned / t.totalReceived : null;
    t.flagged = t.returnPct !== null && t.returnPct >= returnThreshold;
    if (t.flagged) flaggedCount++;
    return t;
  });
  return { totals, flaggedCount };
}

function applyReportFilters(data) {
  if (!data || !data.days) return { days: [], totals: [], flaggedCount: 0 };
  const branch = document.getElementById("reportBranchFilter").value;
  const category = document.getElementById("reportCategoryFilter").value;
  const employee = document.getElementById("reportEmployeeFilter").value;

  let days = data.days;
  if (branch) days = days.filter(d => d.branch === branch);
  if (employee) days = days.filter(d => d.meta && d.meta.employeeName === employee);

  if (category) {
    days = days.map(d => ({ ...d, items: (d.items || []).filter(it => { const item = Items.byId(it.itemId); return item && item.category === category; }) }));
  }

  const noFilters = !branch && !category && !employee;
  const { totals, flaggedCount } = noFilters ? { totals: data.totals, flaggedCount: data.flaggedCount } : computeTotalsFromDays(days);
  return { days, totals, flaggedCount };
}

function renderTabSenseSalesBlock(data) {
  const tabsenseSales = (data && data.tabsenseSales) || [];
  const juiceSales = (data && data.juiceSales) || [];

  const branchFilter = document.getElementById("reportBranchFilter").value;
  let filteredTabsense = tabsenseSales;
  let filteredJuice = juiceSales;

  if (branchFilter) {
    filteredTabsense = filteredTabsense.filter(r => r.branch === branchFilter);
    filteredJuice = filteredJuice.filter(r => r.branch === branchFilter);
  }

  if (!filteredTabsense.length && !filteredJuice.length) {
    return `<div class="empty-state">لا توجد بيانات مبيعات مسحوبة من تابسنس لهذه الفترة/الفلترة بعد.</div>`;
  }

  // 1) إجمالي حسب التصنيف
  const catTotals = {};
  filteredTabsense.forEach(r => {
    catTotals[r.category] = (catTotals[r.category] || 0) + Number(r.qty || 0);
  });

  // 2) تفاصيل حسب اليوم والفرع
  const byDateBranch = {};
  filteredTabsense.forEach(r => {
    const key = `${r.date} — ${r.branch}`;
    if (!byDateBranch[key]) byDateBranch[key] = {};
    byDateBranch[key][r.category] = (byDateBranch[key][r.category] || 0) + Number(r.qty || 0);
  });

  // 3) إجمالي العصيرات حسب المنتج
  const juiceTotals = {};
  filteredJuice.forEach(r => {
    juiceTotals[r.productName] = (juiceTotals[r.productName] || 0) + Number(r.qty || 0);
  });

  let html = `
    <div class="cat-title">📈 إجمالي كميات مبيعات تابسنس (حسب التصنيف)</div>
    <div class="dash-tile" style="margin-bottom:16px;">
  `;

  const cats = Object.keys(catTotals);
  if (cats.length) {
    cats.forEach(c => {
      html += `
        <div>
          <div class="lbl">${c}</div>
          <div class="big" style="color:var(--black);">${catTotals[c]}</div>
        </div>
      `;
    });
  } else {
    html += `<div><div class="lbl">المبيعات</div><div class="big">—</div></div>`;
  }
  html += `</div>`;

  const keys = Object.keys(byDateBranch).sort();
  if (keys.length) {
    html += `
      <div class="cat-title">تفاصيل المبيعات حسب اليوم والفرع</div>
      <div class="order-table-wrap" style="margin-bottom:20px;">
        <table class="order-table">
          <thead>
            <tr><th>اليوم والفرع</th>${cats.map(c => `<th>${c}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${keys.map(k => `
              <tr>
                <td class="cat-cell">${k}</td>
                ${cats.map(c => `<td>${byDateBranch[k][c] || 0}</td>`).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  const juices = Object.keys(juiceTotals);
  if (juices.length) {
    html += `
      <div class="cat-title">🥤 إجمالي مبيعات العصيرات والمنتجات (من تابسنس)</div>
      <div class="order-table-wrap" style="margin-bottom:20px;">
        <table class="order-table">
          <thead><tr><th>اسم المنتج</th><th>الكمية المباعة</th></tr></thead>
          <tbody>
            ${juices.map(j => `
              <tr><td class="cat-cell">${j}</td><td><strong>${juiceTotals[j]}</strong></td></tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  return html;
}

function renderReport(data) {
  const view = document.getElementById("reportView");
  const reportType = document.getElementById("reportType").value;
  const filtered = applyReportFilters(data);
  lastFilteredDays = filtered.days;

  if (reportType === "tabsense") {
    view.innerHTML = renderTabSenseSalesBlock(data) + renderTabsenseDetailsBlock(data && data.tsDetails);
    return;
  }

  const hasSalesData = data && ((data.tabsenseSales && data.tabsenseSales.length) || (data.juiceSales && data.juiceSales.length));

  if (!filtered.days.length) {
    if (hasSalesData) {
      view.innerHTML = `
        <div class="summary-banner" style="background:#fff9c4;border-color:#fbc02d;color:#573b00;margin-bottom:16px;">
          <div class="lbl" style="color:#573b00;font-size:13.5px;font-weight:800;">
            💡 لم يتم تسجيل كميات استلام يومية بتاب "طلبية اليوم" لهذه الفترة بعد.<br>
            أدناه تقرير مبيعات تابسنس المسحوبة تلقائياً لهذه الفترة:
          </div>
        </div>
        ${renderTabSenseSalesBlock(data)}
      `;
    } else {
      view.innerHTML = '<div class="empty-state">ما فيه بيانات محفوظة لهذه الفترة/الفلترة بعد.<br>ابدأ بتعبئة تاب "طلبية اليوم".</div>';
    }
    return;
  }

  const flaggedOnly = document.getElementById("reportFlaggedOnly").checked;

  const summary = `
    <div class="summary-banner">
      <div class="lbl">عدد الأصناف بنسبة إرجاع مرتفعة بهذه الفترة/الفلترة (هدر محتمل)</div>
      <div class="big">${filtered.flaggedCount}</div>
    </div>
  `;

  const branchStats = branchList().map(b => {
    const branchDays = filtered.days.filter(d => d.branch === b);
    let recv = 0, ret = 0;
    branchDays.forEach(d => (d.items || []).forEach(it => {
      const r = Number(it.received), rt = Number(it.returned);
      if (!isNaN(r)) recv += r;
      if (!isNaN(rt)) ret += rt;
    }));
    return { branch: b, dayCount: branchDays.length, recv, ret };
  }).filter(s => s.dayCount > 0);

  const branchStatsBlock = branchStats.length ? `
    <div class="cat-title">ملخص حسب الفرع</div>
    ${branchStats.map(s => `
      <div class="report-card">
        <div class="top-row"><div class="name">${s.branch}</div></div>
        <div class="stat-grid">
          <div class="stat"><div class="v">${s.dayCount}</div><div class="l">أيام مسجلة</div></div>
          <div class="stat"><div class="v">${Math.round(s.recv)}</div><div class="l">إجمالي مستلم (جم)</div></div>
          <div class="stat"><div class="v">${Math.round(s.ret)}</div><div class="l">إجمالي مرتجع (جم)</div></div>
        </div>
      </div>
    `).join("")}
  ` : "";

  const dayLinks = filtered.days.map(d => {
    const links = [];
    const isUrl = (v) => typeof v === "string" && /^https?:\/\//.test(v); // الحقول هاي صارت فيها صور وقائمة الفحص، مو روابط
    if (d.meta && isUrl(d.meta.salesReportLink)) links.push(`<a href="${d.meta.salesReportLink}" target="_blank" rel="noopener">📈 مبيعات ${d.branch} — ${d.date}</a>`);
    if (d.meta && isUrl(d.meta.paymentsReportLink)) links.push(`<a href="${d.meta.paymentsReportLink}" target="_blank" rel="noopener">💳 مدفوعات ${d.branch} — ${d.date}</a>`);
    return links.join("");
  }).filter(Boolean).join("");

  const linksBlock = dayLinks ? `<div class="report-card"><div class="name">روابط تقارير الأيام</div><div class="day-links">${dayLinks}</div></div>` : "";

  const totalsCards = filtered.totals
    .filter(t => !flaggedOnly || t.flagged)
    .slice()
    .sort((a, b) => (a.itemName || "").localeCompare(b.itemName || ""))
    .map(t => `
      <div class="report-card">
        <div class="top-row">
          <div class="name">${t.itemName}</div>
          <div class="cat">${t.unit}</div>
        </div>
        <div class="stat-grid">
          <div class="stat"><div class="v">${Math.round(t.totalReceived)}</div><div class="l">إجمالي مستلم (جم)</div></div>
          <div class="stat"><div class="v">${Math.round(t.totalReturned)}</div><div class="l">إجمالي مرتجع (جم)</div></div>
          <div class="stat"><div class="v">${t.avgDaily ? Math.round(t.avgDaily) : "—"}</div><div class="l">متوسط يومي (جم)</div></div>
        </div>
        <div class="badges">
          ${t.returnPct !== null ? `<span class="badge ${t.flagged ? 'warn' : 'ok'}">${t.flagged ? '⚠ ' : ''}نسبة إرجاع ${Math.round(t.returnPct * 100)}%</span>` : ""}
        </div>
      </div>
    `).join("");

  const chartBlock = `<div class="chart-wrap"><canvas id="reportTrendChart"></canvas></div>`;

  view.innerHTML = summary + chartBlock + branchStatsBlock + linksBlock
    + '<div id="mealsSummaryBlock"></div>'
    + `<div class="cat-title">الإجمالي حسب الصنف</div>` + (totalsCards || '<div class="empty-state">ما فيه أصناف تطابق هالفلترة.</div>');

  renderTrendChart(filtered.days);
  renderMealsSummary(filtered.days);
}

// ==================== ملخص الوجبات: مستلم (من عندنا) مقابل مباع (من تابسنس) ====================

async function renderMealsSummary(days) {
  const container = document.getElementById("mealsSummaryBlock");
  if (!container) return;

  const branches = [...new Set(days.map(d => d.branch))];
  if (!branches.length) { container.innerHTML = ""; return; }
  const { start, end } = lastReportRange;

  const receivedGramsByCat = {};
  days.forEach(d => (d.items || []).forEach(it => {
    const item = Items.byId(it.itemId);
    if (!item || !isMealCategory(item.category)) return;
    const r = Number(it.received);
    if (!isNaN(r)) receivedGramsByCat[item.category] = (receivedGramsByCat[item.category] || 0) + r;
  }));

  function updateTable(salesArrays) {
    const soldByCat = {};
    let hasAnySalesData = false;
    (salesArrays || []).forEach(arr => (arr || []).forEach(r => {
      hasAnySalesData = true;
      soldByCat[r.category] = (soldByCat[r.category] || 0) + Number(r.qty || 0);
    }));

    const relevantCats = MEAL_CATEGORIES.filter(c => receivedGramsByCat[c] !== undefined || soldByCat[c] !== undefined);
    if (!relevantCats.length) { container.innerHTML = ""; return; }

    let totalReceivedMeals = 0, totalSoldMeals = 0, allHaveSales = true;
    const rows = relevantCats.map(cat => {
      const rawRec = receivedGramsByCat[cat] || 0;
      const isSandwichOrSalad = cat.includes("ساندويتش") || cat.includes("فطور") || cat.includes("سلط");
      const receivedMeals = isSandwichOrSalad ? Number(rawRec.toFixed(1)) : (Number(mealsCount(rawRec)) || 0);
      const hasSales = soldByCat[cat] !== undefined;
      const sold = hasSales ? soldByCat[cat] : 0;
      const remaining = receivedMeals - sold;
      totalReceivedMeals += receivedMeals;
      if (hasSales) totalSoldMeals += sold; else allHaveSales = false;
      return { cat, receivedMeals, sold, remaining, hasSales, matched: Math.abs(remaining) < 1 };
    });

    const totalRemaining = totalReceivedMeals - totalSoldMeals;

    container.innerHTML = `
      <div class="cat-title">ملخص الوجبات والساندويتشات (دجاج / لحم / بحري / ساندويتشات)</div>
      <div class="dash-tile" style="margin-bottom:10px;">
        <div>
          <div class="lbl">إجمالي الوجبات المستلمة</div>
          <div class="big">${totalReceivedMeals.toFixed(1)}</div>
        </div>
        <div>
          <div class="lbl">إجمالي الوجبات المباعة${allHaveSales ? "" : " (بيانات جزئية)"}</div>
          <div class="big">${allHaveSales || hasAnySalesData ? totalSoldMeals.toFixed(1) : "—"}</div>
        </div>
        <div>
          <div class="lbl">المتبقي</div>
          <div class="big">${allHaveSales ? totalRemaining.toFixed(1) : "—"}</div>
        </div>
      </div>
      <div class="order-table-wrap">
        <table class="order-table">
          <thead><tr><th>التصنيف</th><th>الوجبات المستلمة</th><th>الوجبات المباعة</th><th>المتبقي</th><th>الحالة</th></tr></thead>
          <tbody>${rows.map(r => `
            <tr>
              <td class="cat-cell">${r.cat}</td>
              <td>${r.receivedMeals.toFixed(1)}</td>
              <td>${r.hasSales ? r.sold.toFixed(1) : "—"}</td>
              <td>${r.hasSales ? r.remaining.toFixed(1) : "—"}</td>
              <td>${!r.hasSales
                ? '<span class="badge neutral">لا يوجد بيانات مبيعات لهذا الفرع/اليوم</span>'
                : (r.matched ? '<span class="badge ok">✅ مطابق</span>' : '<span class="badge warn">⚠ فيه هدر/فرق محتمل</span>')}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  // 1) رسم فوري بالبيانات المستلمة فوراً بالذاكرة (بدون أي تأخير 0ms)
  updateTable([]);

  // 2) جلب المبيعات بالخلفية وتحديث الأرقام فور الجاهزية
  const salesArrays = await Promise.all(
    branches.map(b => Sync.get("getSalesByCategory", { start, end, branch: b }, "sales:" + start + ":" + end + ":" + b, () => {
      Promise.all(branches.map(br => Sync.get("getSalesByCategory", { start, end, branch: br }, "sales:" + start + ":" + end + ":" + br))).then(updateTable);
    }))
  );
  updateTable(salesArrays);
}

let trendChartInstance = null;
let lastTrendDays = null; // نحتفظ بآخر بيانات اترسمت حتى نقدر نعيد الرسم لما توصل مكتبة Chart

// تُنادى بعد ما تخلص مكتبة Chart تحميل — بترسم الرسم البياني للتقرير المعروض أصلاً
function redrawTrendChartIfReady() {
  if (lastTrendDays && typeof Chart !== "undefined" && !trendChartInstance) renderTrendChart(lastTrendDays);
}

function renderTrendChart(days) {
  lastTrendDays = days;
  const canvas = document.getElementById("reportTrendChart");
  if (!canvas || typeof Chart === "undefined") return;

  const byDate = {};
  days.forEach(d => {
    if (!byDate[d.date]) byDate[d.date] = { received: 0, returned: 0 };
    (d.items || []).forEach(it => {
      const r = Number(it.received), rt = Number(it.returned);
      if (!isNaN(r)) byDate[d.date].received += r;
      if (!isNaN(rt)) byDate[d.date].returned += rt;
    });
  });
  const dates = Object.keys(byDate).sort();

  if (trendChartInstance) { trendChartInstance.destroy(); trendChartInstance = null; }
  trendChartInstance = new Chart(canvas.getContext("2d"), {
    type: "line",
    data: {
      labels: dates,
      datasets: [
        { label: "مستلم (جم)", data: dates.map(d => byDate[d].received), borderColor: "#000000", backgroundColor: "rgba(0,0,0,.08)", tension: .3, fill: true },
        { label: "مرتجع (جم)", data: dates.map(d => byDate[d].returned), borderColor: "#ff5151", backgroundColor: "rgba(255,81,81,.1)", tension: .3, fill: true }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { font: { family: "Tajawal" } } } },
      scales: {
        x: { ticks: { font: { family: "Tajawal" }, maxRotation: 0 } },
        y: { ticks: { font: { family: "Tajawal" } }, beginAtZero: true }
      }
    }
  });
}

// ==================== أدوات مشتركة لتصدير Excel (ExcelJS — بتدعم تلوين وارتفاع صفوف حقيقي) ====================

const EXCEL_ROW_HEIGHT = 22;
const EXCEL_HEADER_FILL = "FFF7DC4E"; // أصفر الهوية
const EXCEL_HEADER_FONT = { bold: true, color: { argb: "FF000000" } };

function styleExcelSheet(sheet, colWidths) {
  sheet.views = [{ rightToLeft: true }];
  if (colWidths) sheet.columns = colWidths.map(w => ({ width: w }));
  const headerRow = sheet.getRow(1);
  headerRow.height = EXCEL_ROW_HEIGHT;
  headerRow.eachCell(cell => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: EXCEL_HEADER_FILL } };
    cell.font = EXCEL_HEADER_FONT;
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
  });
  sheet.eachRow(row => {
    row.height = EXCEL_ROW_HEIGHT;
    row.eachCell(cell => { cell.alignment = { horizontal: "center", vertical: "middle" }; });
  });
}

async function downloadWorkbook(workbook, filename) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportExcel() {
  if (!lastFilteredDays.length) {
    showToast("ما فيه بيانات للتصدير بهذه الفترة/الفلترة");
    return;
  }
  await loadReportLibs();
  if (typeof ExcelJS === "undefined") {
    showToast("مكتبة Excel ما تحمّلت — تأكد من الاتصال بالنت");
    return;
  }

  const workbook = new ExcelJS.Workbook();

  const detailSheet = workbook.addWorksheet("التفاصيل اليومية");
  detailSheet.addRow(["التاريخ", "الفرع", "الموظف", "تم الاستلام", "الصنف", "الوحدة", "اسم الطبخة", "المستلم", "المرتجع", "ملاحظات"]);
  lastFilteredDays.forEach(d => {
    (d.items || []).forEach(it => {
      detailSheet.addRow([
        d.date, d.branch, d.meta ? d.meta.employeeName : "",
        it.confirmed === true || it.confirmed === "TRUE" ? "نعم" : "لا",
        it.itemName, it.unit, it.cookName || "", it.received, it.returned, it.notes || ""
      ]);
    });
  });
  styleExcelSheet(detailSheet, [12, 14, 14, 12, 20, 10, 16, 12, 12, 22]);

  const { totals } = computeTotalsFromDays(lastFilteredDays);
  const totalsSheet = workbook.addWorksheet("الإجمالي");
  totalsSheet.addRow(["الصنف", "الوحدة", "إجمالي مستلم", "إجمالي مرتجع", "متوسط يومي", "نسبة إرجاع %"]);
  totals.forEach(t => {
    totalsSheet.addRow([
      t.itemName, t.unit, Math.round(t.totalReceived), Math.round(t.totalReturned),
      t.avgDaily ? Math.round(t.avgDaily) : "", t.returnPct !== null ? Math.round(t.returnPct * 100) : ""
    ]);
  });
  styleExcelSheet(totalsSheet, [20, 10, 14, 14, 14, 14]);

  await downloadWorkbook(workbook, `تقرير_${lastReportRange.start}_${lastReportRange.end}.xlsx`);
}

// ==================== طلبية الغد (للشيف) — نفس "نموذج طلب الاكل" بالضبط ====================
// ورقة لكل فرع: اليوم / التاريخ / الفرع، وتحتها: استلام | الفئة | تسليم | اسم الصنف | حجم السفنديش | العدد | المستلمة | المتبقية | ملاحظات
// نفس عرض الأعمدة وارتفاع الصفوف والخطوط تبع ملف الإكسل، وتطلع Excel أو PDF جاهز للطباعة وينرسل واتساب.

let lastTomorrowReportSheets = []; // [{ branch, rows: [{category, name, size, qty, notes}] }]
let tomorrowReportSubSameDay = false; // اشتراكات نفس يوم الطلبية بدل اليوم اللي بعده (لما ما انجهزت قبل يوم)
let tomorrowReportSubBoth = false;
let tomorrowReportSubTouched = false; // السبت: افتراضياً اشتراكات السبت + الأحد (ما في طلبية الجمعة) لين المستخدم يبدّل
// اشتراكات اليومين (نفس اليوم + اللي بعده) مع بعض — مثلاً السبت لما ما في طلبية الجمعة
let tomorrowReportCombined = false; // ورقة مجمعة لكل الفروع (اختيار لحاله — أوراق الفروع ما تتغير)
let lastTomorrowReportDate = "";
let lastSaladChecks = {};   // {فرع: صف salad_checks} لصفحة السلطات
let lastSaladBranches = []; // الفروع اللي تطلع بصفحة السلطات

// مقاسات ملف الإكسل الأصلي (عرض الأعمدة بوحدة الإكسل، ارتفاع الصفوف بالنقطة)
const CHEF_SHEET = {
  cols: [15.2, 15.2, 15.2, 37.93, 23.68, 22.73, 24.35, 23.95, 70.63],
  headers: ["استلام", "الفئة", "تسليم", "اسم الصنف", "حجم السفنديش", "العدد", "الكمية المستلمة", "الكمية المتبقية", "ملاحظات"],
  titleH: 69.75, headH: 92.25, rowH: 51.75,
  titleFont: 47, bodyFont: 26, boxFont: 42,
  headFill: "BFBFBF", border: "505050"
};
const chefColPx = (w) => Math.trunc(w * 7 + 5);  // عرض عمود الإكسل ← بكسل
const chefPtPx = (pt) => Math.round(pt * 4 / 3); // نقطة ← بكسل

function chefDayName(date) {
  return new Date(date + "T12:00:00Z").toLocaleDateString("ar-SA-u-ca-gregory", { weekday: "long", timeZone: "UTC" });
}
function chefDateText(date) { const [y, m, d] = date.split("-"); return `${d}-${m}-${y}`; }

// "دجاج الشيف 1" + "دجاج بيكانت" ← "دجاج الشيف (بيكانت)"، وبدون اسم ← "دجاج الشيف……" (متل النموذج)
function chefReportName(it, cookName) {
  const base = String(it.name || "").trim();
  if (!/الشيف/.test(base)) return base;
  const plain = base.replace(/\s*\d+\s*$/, "");
  const dish = String(cookName || "").trim();
  return dish || `${plain}……`;
}

// حجم السفنديش المكتوب بالنموذج (من شاشة الأصناف)، وإذا فاضي: البروتين 1/3 والباقي نفس الوحدة
const isWeightUnit = (u) => /جرام|جم|كجم|كيلو/.test(String(u || ""));
function itemPanSize(it) {
  if (it.panSize) return it.panSize;
  if (["دجاج", "لحم", "بحري"].includes(String(it.category || "").trim())) return "1/3";
  return isWeightUnit(it.unit) ? "" : String(it.unit || "");
}
// العدد: للأصناف اللي تنطلب بالوزن نكتب الجرامات صريحة عشان ما تنفهم عدد سفنديشات
// لون سطر كل فئة بورقة الشيف (تفتيح خفيف عشان الكتابة تبقى واضحة)
function chefCatColor(cat) {
  const c = String(cat || "");
  if (c.includes("دجاج")) return "FFF2A8";      // أصفر
  if (c.includes("لحم")) return "F8C9C4";       // أحمر
  if (c.includes("بحري") || c.includes("سمك")) return "BFDDF5";  // أزرق
  if (c.includes("حلويات")) return "F8D0E6";    // وردي
  if (c.includes("فطور")) return "C9EBC4";      // أخضر
  if (c.includes("اشتراك")) return "E1D2F3";    // بنفسجي
  return "FFFFFF";                               // كارب والأطباق الجانبية وغيرها: أبيض
}
function chefQtyText(qty, unit) {
  if (/كجم|كيلو/.test(String(unit || ""))) return `${Math.round(Number(qty) * 1000)} جم`;
  // رقم كبير بوحدة سفنديش (1/3…) = جرامات مكتوبة بوحدة الحجم
  if (isWeightUnit(unit) || (/\d\/\d/.test(String(unit || "")) && Number(qty) >= 50)) return `${qty} جم`;
  return qty;
}

function initTomorrowReportControls() {
  document.getElementById("tomorrowReportBranch").innerHTML =
    `<option value="">كل الفروع</option>` + branchList().map(b => `<option value="${b}">${b}</option>`).join("");
  document.getElementById("tomorrowReportDate").value = addDaysStr(todayStr(), 1);
  document.getElementById("tomorrowReportGoBtn").addEventListener("click", runTomorrowReport);
  document.getElementById("tomorrowReportExportBtn").addEventListener("click", exportTomorrowReportExcel);
  document.getElementById("tomorrowReportPdfBtn").addEventListener("click", () => shareTomorrowReportPdf(false));
  const bnBtn = document.getElementById("tomorrowReportPdfBnBtn");
  if (bnBtn) bnBtn.addEventListener("click", () => shareTomorrowReportPdf(true));
  const saveBtn = document.getElementById("tomorrowReportSaveBtn");
  if (saveBtn) saveBtn.addEventListener("click", () => shareTomorrowReportPdf(false, "save"));
  const printBtn = document.getElementById("tomorrowReportPrintBtn");
  if (printBtn) printBtn.addEventListener("click", () => shareTomorrowReportPdf(false, "print"));
  const ssBtn = document.getElementById("subsSheetsBtn");
  if (ssBtn) ssBtn.addEventListener("click", openSubsSheets);
  const ssFrom = document.getElementById("subsSheetsFrom");
  if (ssFrom) ssFrom.addEventListener("change", () => { const t = document.getElementById("subsSheetsTo"); if (!t.value || t.value < ssFrom.value) t.value = ssFrom.value; });
  const subDayBtn = document.getElementById("tomorrowReportSubDayBtn");
  // التبديل: اليوم اللي بعده ← نفس اليوم ← اليومين مع بعض ← ...
  if (subDayBtn) subDayBtn.addEventListener("click", () => {
    tomorrowReportSubTouched = true;
    if (tomorrowReportSubBoth) { tomorrowReportSubBoth = false; tomorrowReportSubSameDay = false; }
    else if (tomorrowReportSubSameDay) { tomorrowReportSubBoth = true; }
    else tomorrowReportSubSameDay = true;
    runTomorrowReport();
  });
  document.getElementById("tomorrowReportCombinedBtn").addEventListener("click", () => {
    tomorrowReportCombined = !tomorrowReportCombined;
    const sel = document.getElementById("tomorrowReportBranch");
    if (tomorrowReportCombined && sel.value) { sel.value = ""; if (sel._phRender) sel._phRender(); }
    runTomorrowReport();
  });
  // تغيير الفرع أو التاريخ يحدّث التقرير مباشرة (بدون ما تضغط «عرض» مرة ثانية)
  ["tomorrowReportBranch", "tomorrowReportDate"].forEach(id => document.getElementById(id).addEventListener("change", () => {
    if (id === "tomorrowReportBranch" && document.getElementById(id).value) tomorrowReportCombined = false;
    if (document.getElementById("tomorrowReportView").children.length) runTomorrowReport();
  }));
}

// موظف (مدير فرع) مسموح له يشوف تقرير الشيف بس — لكل الفروع، عشان يطبع الورقة المجمعة للشيف.
// من الإعدادات: chef_report_employees (أرقام الموظفين مفصولة بفاصلة، مثل emp_5)
function isChefReportOnlyUser() {
  if (typeof Auth === "undefined" || Auth.role() === "owner") return false;
  if (["chef", "kitchen"].includes(Auth.role())) return true; // فريق الشيف بيطبع طلبية الفروع
  const e = Auth.getEmployee();
  const raw = (typeof currentSettings !== "undefined" && currentSettings.chef_report_employees) || "";
  return !!e && raw.split(",").map(x => x.trim()).includes(e.id);
}
// المالك يشوف كل التقارير؛ صاحب «تقرير الشيف بس» يشوف طلبية الشيف لكل الفروع وبس
function applyReportRoleView() {
  const limited = isChefReportOnlyUser();
  const type = document.getElementById("reportType");
  const pills = type && type.nextElementSibling;
  if (pills && pills.classList.contains("ph-tab-pills")) pills.classList.toggle("hidden", limited);
  if (!limited) return false;
  // يشوف طلبية كل الفروع (يطبع الورقة المجمعة للشيف) — قراءة بس، ما يقدر يعدّل طلبية فرع مو فرعه
  const brSel = document.getElementById("tomorrowReportBranch");
  const all = branchList();
  if (brSel && brSel.dataset.limited !== all.join(",")) {
    brSel.innerHTML = `<option value="">كل الفروع</option>` + all.map(b => `<option value="${escHtml(b)}">${escHtml(b)}</option>`).join("");
    brSel.dataset.limited = all.join(",");
    if (all.length > 1) tomorrowReportCombined = true; // يفتح على الورقة المجمعة مباشرة
  }
  if (type.value !== "tomorrow") {
    type.value = "tomorrow";
    type.dispatchEvent(new Event("change", { bubbles: true })); // يفتح تقرير الشيف ويحمّله
  } else runTomorrowReport();
  return true;
}
// زر من شاشة طلبية الغد: يفتح تقرير الشيف على نفس اليوم والفرع
function openChefReportFor(date, branch) {
  if (!tabAllowed("report")) return;
  setActiveTab("report");
  const d = document.getElementById("tomorrowReportDate");
  if (d && date) { d.value = date; if (d._phRefresh) d._phRefresh(); }
  const b = document.getElementById("tomorrowReportBranch");
  if (b && branch && [...b.options].some(o => o.value === branch)) b.value = branch;
  const type = document.getElementById("reportType");
  if (type.value !== "tomorrow") { type.value = "tomorrow"; type.dispatchEvent(new Event("change", { bubbles: true })); }
  else runTomorrowReport();
}

let tomorrowReportRun = 0;
async function runTomorrowReport() {
  const run = ++tomorrowReportRun;
  const view = document.getElementById("tomorrowReportView");
  view.innerHTML = '<div class="loader">جاري تجميع طلبية الغد…</div>';
  await Items.load();

  const date = document.getElementById("tomorrowReportDate").value || addDaysStr(todayStr(), 1);
  const branchFilter = document.getElementById("tomorrowReportBranch").value;
  const branches = branchFilter ? [branchFilter] : branchList();
  lastTomorrowReportDate = date;

  const [perBranch, perDay] = await Promise.all([
    Promise.all(branches.map(b => Sync.get("getTomorrowOrder", { date, branch: b }, "tomorrow:" + date + ":" + b))),
    Promise.all(branches.map(b => Sync.get("getDay", { date, branch: b }, "day:" + date + ":" + b).catch(() => null)))
  ]);
  if (run !== tomorrowReportRun) return; // انضغط فرع/تاريخ ثاني وهذا لسه يحمّل
  const order = new Map((Items.current || []).map((it, i) => [it.id, i]));
  const blank = (v) => v === "" || v === null || v === undefined;
  lastTomorrowReportSheets = branches.map((branch, i) => {
    // إذا اليوم انستلم: نعبّي الكمية المستلمة والمتبقية، والصنف اللي انطلب وما انعمل ينشال
    // ومكانه الأصناف اللي الشيف عملها بداله (انستلمت بدون ما تنطلب)
    const dayItems = ((perDay[i] && perDay[i].items) || []);
    const dayById = new Map(dayItems.map(d => [d.itemId, d]));
    const received = (d) => d && !blank(d.received) && Number(d.received) > 0;
    const hasReceiving = dayItems.some(received);
    const actual = (d, unit) => {
      if (!received(d)) return hasReceiving ? { rec: chefQtyText(0, unit), rem: "", sauce: false, notMade: true } : { rec: "", rem: "", sauce: false };
      const u = unit || d.unit;
      const leftRaw = !blank(d.remainingWeight) ? d.remainingWeight : !blank(d.remainingSauce) ? d.remainingSauce : d.remaining;
      const sauce = blank(d.remainingWeight) && !blank(d.remainingSauce) && Number(d.remainingSauce) > 0;
      return { rec: chefQtyText(Number(d.received), u), rem: blank(leftRaw) ? "" : chefQtyText(Number(leftRaw), u), sauce };
    };
    const rowFor = (it, e, d) => {
      const a = actual(d, it.unit || (e && e.unit));
      const notes = [e && e.notes, a.sauce ? "متبقي صوص" : "", a.notMade ? "لم يُحضَّر" : ""].filter(Boolean).join(" · ");
      return {
        category: it.category || "-", name: chefReportName(it, (d && d.cookName) || (e && e.cookName)),
        // فرع يطلب بالسفنديشات: الحجم من الطلبية نفسها والعدد عدد سفنديشات
        // فرع عادي اختار وحدة غير الجرام (سفنديش/طاسة…): الحجم = الوحدة المختارة والعدد رقم بس
        size: e && isPanOrderBranch(branch) ? (e.unit || itemPanSize(it))
          : e && e.unit && !isWeightUnit(e.unit) ? e.unit : itemPanSize({ ...it, unit: it.unit || (e && e.unit) }),
        qty: !e ? "—" : isPanOrderBranch(branch) ? Number(e.qty)
          : e.unit && !isWeightUnit(e.unit) ? Number(e.qty) : chefQtyText(Number(e.qty), e.unit || it.unit),
        rec: a.rec, rem: a.rem, notes,
        rank: categoryRank(it.category), sort: order.has(it.id) ? order.get(it.id) : 9999
      };
    };
    const ordered = (perBranch[i] || []).filter(e => e.qty !== "" && e.qty != null && Number(e.qty) > 0);
    const orderedIds = new Set(ordered.map(e => e.itemId));
    const rows = ordered
      // الطلب يضل ظاهر حتى لو ما انعمل (مستلم 0 ولم يُحضَّر)، إلا خانات الشيف الفاضية — مكانها الطبخات اللي انعملت فعلاً
      .filter(e => { const it = Items.byId(e.itemId); return !hasReceiving || received(dayById.get(e.itemId)) || !(it && isChefItem(it)); })
      .map(e => rowFor(Items.byId(e.itemId) || { id: e.itemId, name: e.itemName, category: "-", unit: e.unit }, e, dayById.get(e.itemId)))
      .concat(hasReceiving ? dayItems.filter(d => received(d) && !orderedIds.has(d.itemId)).map(d => {
        const it = Items.byId(d.itemId) || { id: d.itemId, name: d.itemName, category: "-", unit: d.unit };
        return rowFor(it, null, d);
      }) : [])
      .sort((a, b) => a.rank - b.rank || a.sort - b.sort);
    return { branch, rows };
  }).filter(s => s.rows.length);

  const cBtn = document.getElementById("tomorrowReportCombinedBtn");
  if (cBtn) {
    const can = !branchFilter ? branches.length > 1 : branchList().length > 1;
    cBtn.classList.toggle("hidden", !can);
    cBtn.classList.toggle("active", tomorrowReportCombined && !branchFilter);
    cBtn.textContent = tomorrowReportCombined && !branchFilter ? "✓ ورقة مجمعة — اضغط لأوراق الفروع" : "📋 ورقة مجمعة لكل الفروع";
  }
  // اشتراكات تكرار (تقرير BoQ): تطلع كأنها فرع (كميات تصنيع) — التوزيع بعدين على الموظف المسؤول
  // الاشتراكات تنطبخ قبل يوم: طلبية الأحد فيها اشتراكات الاثنين
  let boq = [];
  if (!tomorrowReportSubTouched) { const sat = new Date(date + "T12:00:00Z").getUTCDay() === 6; tomorrowReportSubBoth = sat; tomorrowReportSubSameDay = sat; }
  const subDate = addDaysStr(date, tomorrowReportSubSameDay && !tomorrowReportSubBoth ? 0 : 1);
  const subDates = tomorrowReportSubBoth ? [date, addDaysStr(date, 1)] : [subDate];
  const sdBtn = document.getElementById("tomorrowReportSubDayBtn");
  const dLabel = (d) => `${chefDayName(d)} ${d.slice(8)}/${d.slice(5, 7)}`;
  if (sdBtn) { sdBtn.textContent = `🔁 الاشتراكات: ${subDates.map(dLabel).join(" + ")} — اضغط للتبديل`; sdBtn.classList.toggle("hidden", !!branchFilter); }
  if (!branchFilter) {
    try {
      const lists = await Promise.all(subDates.map(d => SupaEngine.getTakrarBoq(d).catch(() => [])));
      // اليومين مع بعض: كل يوم بعمود لحاله — اليوم الأول خلايا غامقة والتاني خلايا مفرغة (بأمر المالك 21/11)
      boq = subDates.length > 1
        ? [].concat(...lists.map((l, k) => (l || []).map(r => ({ ...r, _col: "اشتراكات " + chefDayName(subDates[k]), _shade: k === 0 ? "dark" : "empty" }))))
        : mergeBoqDays(lists);
    } catch (e) { /* بدونها */ }
  }
  // بأمر المالك (14/11): طلبية الغد فيها اشتراكات التوصيل بس — الاستلام ما ينحسب
  boq = takrarDeliveryOnly(boq);
  if (run !== tomorrowReportRun) return;

  // ورقة مجمعة (اختيار لحاله): الصنف، إجمالي المطلوب، وكم طالب كل فرع (+ الاشتراكات مدموجة مع أصناف الفروع)
  if (tomorrowReportCombined && !branchFilter && branches.length > 1) {
    // المتبقي اليوم: متبقي فرع الروضة بس لليوم اللي قبل تاريخ الطلبية (طلبية الاثنين = متبقي الأحد)
    let remItems = null;
    const prevDate = addDaysStr(date, -1);
    const planned = prevDate >= "2027-01-01";
    try {
      if (planned) {
        remItems = await chefReuseForSheet(date);
      } else {
        const prev = await Sync.get("getDay", { date: prevDate, branch: "الروضة" }, "day:" + prevDate + ":الروضة").catch(() => null);
        remItems = ((prev && prev.items) || []).map(x => {
          const w = !blank(x.remainingWeight) ? Number(x.remainingWeight) : null, n = w === null && !blank(x.remaining) ? Number(x.remaining) : null;
          const it = Items.byId(x.itemId) || { id: x.itemId, name: x.itemName, category: "-", unit: x.unit };
          // اسم الطبق إذا انكتب، وإلا اسم الخانة برقمها (لحم الشيف 2)
          return { id: x.itemId, name: String(x.cookName || "").trim() || String(it.name || x.itemName || "").trim(), category: it.category || "-", w: w > 0 ? w : null, n: n > 0 ? n : null };
        }).filter(x => x.w || x.n);
      }
    } catch (e) {
      remItems = null;
      if (planned && run === tomorrowReportRun) showToast("تعذّر تحميل كميات التشغيل المعتمدة. راجع المستلم المتبقي.");
    }
    if (run !== tomorrowReportRun) return;
    const combined = chefCombinedSheet(branches, perBranch, order, boq, remItems, planned);
    lastTomorrowReportSheets = combined.rows.length ? [combined] : [];
  } else if (boq.length) {
    const fmt = (q) => String(Number(q) || 0);
    // التوصيل والاستلام بعمودين (البيانات القديمة بدون تقسيم: عمود واحد بالعدد)
    const split = boq.some(r => r.delivery != null || r.pickup != null);
    const subRows = boq.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "ar") || String(a.size).localeCompare(String(b.size)))
      .map(r => ({
        category: "اشتراكات",
        name: r.name + ((r.variants || []).length ? " (" + r.variants.map(v => `${v.name} ×${fmt(v.qty)}`).join("، ") + ")" : ""),
        size: r.size || "—", qty: fmt(r.qty), total: fmt(r.qty), rec: "", rem: "", notes: "", rank: 9999, sort: 9999,
        byBranch: split ? [Number(r.delivery) ? fmt(r.delivery) : "", Number(r.pickup) ? fmt(r.pickup) : ""] : undefined
      }));
    lastTomorrowReportSheets.push(split
      ? { combined: true, branch: "اشتراكات", title: "اشتراكات", branches: ["توصيل", "استلام"], rows: subRows }
      : { branch: "اشتراكات", rows: subRows });
  }

  // صفحة السلطات (لحالها بنفس الملف): فروع الطلبية + اللي محفوظ لهاليوم
  lastSaladBranches = branches.filter(b => typeof SALAD_BRANCH_KEY !== "undefined" && SALAD_BRANCH_KEY[b]);
  lastSaladChecks = {};
  try { (await SupaEngine.getSaladChecks(date)).forEach(c => { lastSaladChecks[c.branch] = c; }); } catch (e) { /* بدونها تطلع فاضية */ }
  if (run !== tomorrowReportRun) return;

  renderTomorrowReport();
}

// قيمة الطلب لفرع: بالجرام للأصناف الموزونة، وعدد السفنديشات لفروع السفنديش
// (المفتاح يجمع المتشابه: جرامات مع جرامات، سفنديش ١/٣ مع ١/٣، طاسة مع طاسة)
const chefIsPanSize = (u) => /\d\/\d/.test(String(u || ""));
function chefOrderPart(branch, e, it) {
  const qty = Number(e.qty);
  // صنف بالجرام: حتى فرع السفنديش (الشاطئ) يكتب الجرامات والحجم بس للسفنديش — فيتجمع مع باقي الفروع.
  // رقم صغير (أقل من ٥٠) بفرع سفنديش = عدد سفنديشات مو جرامات
  // فرع عادي: الوحدة اللي اختارها بالطلبية. فرع سفنديش: وحدة الصنف (الوحدة المحفوظة عنده حجم السفنديش)
  const baseUnit = isPanOrderBranch(branch) ? it.unit : (e.unit || it.unit);
  const weight = /كجم|كيلو/.test(String(baseUnit || "")) ? 1000 : (isWeightUnit(baseUnit) || (chefIsPanSize(baseUnit) && qty >= 50)) ? 1 : 0;
  if (weight && !(isPanOrderBranch(branch) && qty < 50)) {
    const g = qty * weight;
    return { key: "g", qty: g, text: `${g} جم` };
  }
  if (isPanOrderBranch(branch)) {
    const size = e.unit || itemPanSize(it);
    return { key: "n:" + size, qty, text: chefIsPanSize(size) ? `${qty} (${size})` : String(qty) };
  }
  const unit = baseUnit;
  return { key: "n:" + (unit || ""), qty, text: chefIsPanSize(unit) ? `${qty} (${unit})` : String(qty) };
}
function chefTotalText(parts) {
  const byKey = new Map();
  parts.forEach(p => byKey.set(p.key, (byKey.get(p.key) || 0) + p.qty));
  return [...byKey.entries()].map(([k, q]) => {
    const n = Math.round(q * 100) / 100;
    if (k === "g") return `${n} جم`;
    const u = k.slice(2);
    return chefIsPanSize(u) ? `${n} (${u})` : String(n);
  }).join(" + ");
}

// أصناف تنجمع بالورقة المجمعة تحت اسم واحد (الشيف هو اللي يقرر الطبخة)
// الهدف بدون رقم = أول خانة شيف موجودة بالورقة بنفس الاسم (سمك الشيف 1، 2…)
const CHEF_COMBINED_ALIASES = { "رز بخاري": "رز الشيف", "سمك فيليه": "سمك الشيف", "جمبري داينمت": "جمبري الشيف" };
const chefNormName = (n) => String(n || "").replace(/\s*\(.*\)\s*$/, "").replace(/[ة]$/, "ه").replace(/\s+/g, " ").trim();
// مفتاح تجميع السطور بالورقة المجمعة: فرق الإملاء بين الفروع ما يفصل الصنف (شامبنيون/شامبينيون، «ماتيلدا كيك 100 مل»/«ماتيلدا 100 مل»)
const chefKeyName = (n) => chefNormName(n).replace(/شامبنيون/g, "شامبينيون").replace(/\s+كيك(?=\s+100\s*مل)/, "");

// اسم الطبق بدون «مع رز أبيض…» وبدون فروق الهمزة — لمطابقة أصناف تكرار مع أصناف الفروع
const chefLooseName = (n) => chefNormName(n).replace(/\s+مع\s+.*$/, "").replace(/ة/g, "ه").replace(/[أإآ]/g, "ا").trim();
const SUB_BRANCH = "اشتراكات";  // عمودها بالورقة المجمعة = كميات اشتراكات اليوم اللي بعده
// لما تكرار يفصل التوصيل عن الاستلام: عمودين بدل «اشتراكات»
const SUB_DELIVERY = "اشتراكات توصيل", SUB_PICKUP = "اشتراكات استلام";

// أوزان جرد الفرع بوحدة الجرام، والعدد يبقى بوحدته. نعرض المخصص فقط، دون تغيير إجمالي الطلب.
async function chefReuseForSheet(date) {
  const lines = await leftoverForProduction(date);
  return lines.filter(x => x.branch === "الروضة" && !x.sauce && !x.sauceOnly && Number.isFinite(x.confirmed) && x.confirmed > 0)
    .map(x => ({ id: x.itemId, name: x.name, category: x.category || "-", unit: isWeightUnit(x.unit) ? "جم" : x.unit || "عدد", qty: x.confirmed }));
}

function chefCombinedSheet(branches, perBranch, order, boq = [], remItems = null, planned = false) {
  const rows = new Map();
  const shades = {}; // عمود اشتراكات يوم → "dark" | "empty"
  const orderBranches = branches.length; // أعمدة الفروع الحقيقية (قبل ما نضيف أعمدة الاشتراكات)
  const aliased = []; // [{ base, branch, e, it }]
  const addTo = (key, init, branch, e, it) => {
    if (!rows.has(key)) rows.set(key, { ...init, sizes: new Set(), parts: {}, notes: [] });
    const row = rows.get(key);
    const sz = itemPanSize(it);
    if (sz) row.sizes.add(sz);
    row.rank = Math.min(row.rank, categoryRank(it.category));
    row.sort = Math.min(row.sort, order.has(it.id) ? order.get(it.id) : 9999);
    (row.parts[branch] = row.parts[branch] || []).push(chefOrderPart(branch, e, it));
    (row.itemIds = row.itemIds || []).push([branch, it.id]);
    if (String(e.notes || "").trim()) row.notes.push(`${branch}: ${String(e.notes).trim()}`);
  };
  branches.forEach((branch, bi) => {
    (perBranch[bi] || []).filter(e => e.qty !== "" && e.qty != null && Number(e.qty) > 0).forEach(e => {
      const it = Items.byId(e.itemId) || { id: e.itemId, name: e.itemName, category: "-", unit: e.unit };
      const norm = chefNormName(it.name);
      const alias = Object.keys(CHEF_COMBINED_ALIASES).find(k => chefNormName(k) === norm);
      if (alias) { aliased.push({ base: CHEF_COMBINED_ALIASES[alias], branch, e, it }); return; }
      // أطباق الشيف بدون اسم طبخة: كل خانة (دجاج الشيف 1، 2…) سطر واحد لكل الفروع
      // والأصناف العادية بنفس الاسم (رز أبيض، ويدجز…) سطر واحد حتى لو كل فرع إله صنف مختلف
      // خانة الشيف اللي الفرع كتب اسم طبختها («دجاج كاري»، «داوود باشا») بتطلع باسم الطبخة؛ الفاضية «دجاج الشيف 1 ……»
      const chef = /الشيف/.test(norm) && !String(e.cookName || "").trim();
      const name = chef ? `${norm} ……` : chefReportName(it, e.cookName);
      const key = (chef ? "chef:" : "n:") + (chef ? chefNormName(norm) : chefKeyName(name));
      addTo(key, { category: it.category || "-", name, base: chef ? norm.replace(/\s*\d+$/, "") : "", rank: 999, sort: 9999 }, branch, e, it);
    });
  });
  aliased.forEach(({ base, branch, e, it }) => {
    // أول خانة شيف بنفس الاسم (أصغر رقم) — وإذا ما فيه، سطر جديد باسم الشيف
    const target = [...rows.entries()].filter(([k, r]) => k.startsWith("chef:") && r.base === base)
      .sort((x, y) => x[0].localeCompare(y[0], "en", { numeric: true }))[0];
    const key = target ? target[0] : "chef:" + base;
    const cat = target ? target[1].category : (it.category || "-");
    addTo(key, { category: cat, name: `${base} ……`, base, rank: 999, sort: 9999 }, branch, e, it);
  });
  // الاشتراكات: كل طبق ينجمع (كل الأحجام) — البروتين بالجرام (150P × العدد) وينضاف لسطر نفس الطبق عند الفروع،
  // والرز الأبيض (الكارب C) ينضاف لسطر «رز أبيض». الطبق اللي مو موجود عند الفروع سطر جديد بالعدد.
  if (boq.length) {
    const dayCols = [...new Set(boq.filter(r => r._col).map(r => r._col))];
    branches = branches.concat(SUB_BRANCH, SUB_DELIVERY, dayCols);  // اشتراكات الاستلام ما بيجهزها الشيف: المشترك بيجي يستلم
    boq.forEach(r => { if (r._col) shades[r._col] = r._shade; });
    // كل كمية بتنقسم على أعمدة الاشتراكات: [[عمود، نسبة من الكمية]]
    const splitOf = (r) => r.delivery != null || r.pickup != null
      ? [[r._col || SUB_DELIVERY, Number(r.delivery) || 0]] : [[r._col || SUB_BRANCH, Number(r.qty) || 0]];
    // أصناف الفروع: بالاسم، وكمان باسم الفئة قدّامه (فرع: «بخاري مع الكشنة» = تكرار: «دجاج بخاري»، «مندي» = «دجاج مندي»)
    const byLoose = new Map();
    [...rows.entries()].filter(([k]) => k.startsWith("n:")).forEach(([k, r]) => {
      const l = chefLooseName(r.name);
      if (!byLoose.has(l)) byLoose.set(l, k);
      const pre = { "دجاج": "دجاج", "لحم": "لحم" }[r.category];
      if (pre && !l.startsWith(pre + " ") && !byLoose.has(pre + " " + l)) byLoose.set(pre + " " + l, k);
    });
    const meals = new Map(); // key → عدد الوجبات
    const add = (key, init, part, count, col = SUB_BRANCH) => {
      if (!rows.has(key)) rows.set(key, { ...init, sizes: new Set(), parts: {}, notes: [] });
      (rows.get(key).parts[col] = rows.get(key).parts[col] || []).push(part);
      if (count) meals.set(key, (meals.get(key) || 0) + count);
    };
    // مطابقة صنف تكرار مع صنف الفروع: نفس الاسم، أو بدون «دجاج/لحم» قدّامه (شيش طاووق = دجاج شيش طاووق)،
    // أو اسم الفرع أطول بكلمة (دجاج تكا = دجاج تكا بالفرن)، أو بالأسماء البديلة
    const SUB_ALIAS = { "دجاج زبده": "دجاج بالزبده", "زبده": "دجاج بالزبده", "دجاج ترياكي": "دجاج تيرياكي", "ترياكي": "دجاج تيرياكي" };
    const findKey = (loose) => {
      loose = SUB_ALIAS[loose] || loose;
      if (byLoose.has(loose)) return byLoose.get(loose);
      const bare = loose.replace(/^(دجاج|لحم)\s+/, "");
      for (const [l, k] of byLoose) if (l.replace(/^(دجاج|لحم)\s+/, "") === bare) return k;
      if (loose.split(" ").length >= 2) {
        const cands = [...byLoose.entries()].filter(([l]) => l.startsWith(loose + " "));
        if (cands.length === 1) return cands[0][1];
      }
      return null;
    };
    // الكارب: رز أبيض/ويدجز/مهروسة… بينضاف لسطر نفس الكارب عند الفروع (فرق إملاء ودجز/ويدجز ما بيفرق)
    const carbLoose = (n) => chefLooseName(String(n).replace(/^ال/, "")).replace(/ـ/g, "").replace(/ودجز|الويدجز|ويدجز/g, "ويدجز").replace(/^ارز\s+/, "رز ").replace(/\sال(ابيض|برياني)$/, " $1").replace(/^ويدجز$/, "بطاطس ويدجز");
    boq.forEach(r => {
      const qty = Number(r.qty) || 0;
      if (!qty) return;
      const m = /(\d+)\s*P\s*-\s*(\d+)\s*C/i.exec(String(r.size || ""));
      const loose = chefLooseName(String(r.name).replace(/ـ/g, ""));
      const key = findKey(loose) || "sub:" + loose;
      const init = { category: SUB_BRANCH, name: chefNormName(r.name).replace(/\s+مع\s+.*$/, ""), base: "", rank: 9999, sort: 9999 };
      splitOf(r).forEach(([col, q]) => { if (q) add(key, init, m ? { key: "g", qty: Number(m[1]) * q } : { key: "n:", qty: q }, q, col); });
      // الكارب بالجرام (C × العدد): الخيارات اللي اختارها الزبون، وإذا ما في خيار فالكارب اللي باسم الطبق («مع رز أبيض»، «مع الويدجز»)
      if (m && Number(m[2])) {
        const vs = r.variants || [];
        const nameCarb = (/\s+مع\s+(.*)$/.exec(String(r.name).replace(/ـ/g, "")) || [])[1] || "";
        const carbs = vs.length ? vs.map(v => [v.name, v]) : /رز|ارز|أرز|ويدجز|ودجز|بطاطس|بطاطا/.test(nameCarb) ? [[nameCarb, r]] : [];
        carbs.forEach(([vn, src]) => {
          const cl = carbLoose(vn);
          const rk = findKey(cl) || "sub:" + cl;
          splitOf({ ...src, _col: r._col }).forEach(([col, vq]) => { if (vq) add(rk, { category: SUB_BRANCH, name: chefNormName(vn), base: "", rank: 9999, sort: 9999 }, { key: "g", qty: Number(m[2]) * vq }, 0, col); });
        });
      }
    });
    meals.forEach((n, key) => { if ([SUB_BRANCH, SUB_DELIVERY, ...dayCols].some(c => (rows.get(key).parts[c] || []).some(p => p.key === "g"))) rows.get(key).notes.push(`اشتراكات: ${n} وجبة`); });
  }
  // المتبقي اليوم (متبقي الروضة): لو الصنف بالطلبية بينكتب بنفس سطره (مطابقة باسم الطبق مو برقم الخانة)،
  // ولو مو بالطلبية (بيستو، كاري…) بياخد سطر لحاله باسمه تحت تصنيفه
  const remKey = (n) => chefLooseName(n).replace(/[….\s]+$/, "");
  const remFmt = (v) => [v.g ? `${Math.round(v.g * 100) / 100} جم` : "", v.n ? String(Math.round(v.n * 100) / 100) : ""].filter(Boolean).join(" + ");
  if (planned && remItems && remItems.length) {
    const grouped = new Map();
    remItems.forEach(x => {
      const k = JSON.stringify([x.category, chefNormName(x.name), x.unit]);
      if (!grouped.has(k)) grouped.set(k, { ...x, qty: 0 });
      grouped.get(k).qty += x.qty;
    });
    grouped.forEach((v, k) => {
      const target = [...rows.values()].find(r => r.category === v.category && chefNormName(r.name) === chefNormName(v.name)
        && r.parts["الروضة"]?.every(p => p.key === (v.unit === "جم" ? "g" : "n:" + v.unit)));
      const remToday = `${Math.round(v.qty * 100) / 100} ${v.unit}`;
      if (target) target.remToday = remToday;
      else rows.set("reuse:" + k, { category: v.category, name: v.name, base: "", rank: categoryRank(v.category), sort: 5000 + (order.get(v.id) ?? 9999), sizes: new Set(), parts: {}, notes: ["مُعاد للروضة"], remToday });
    });
  } else if (remItems && remItems.length) {
    const own = new Map();
    remItems.forEach(x => {
      const k = remKey(x.name);
      const cur = own.get(k) || { g: 0, n: 0, name: x.name, id: x.id, category: x.category };
      cur.g += x.w || 0; cur.n += x.n || 0;
      own.set(k, cur);
    });
    const used = new Set();
    rows.forEach(r => {
      const v = own.get(remKey(r.name));
      if (v && !used.has(remKey(r.name))) { r.remToday = remFmt(v); used.add(remKey(r.name)); }
    });
    own.forEach((v, k) => {
      if (used.has(k)) return;
      rows.set("rem:" + k, { category: v.category, name: v.name, base: "", rank: categoryRank(v.category), sort: 5000 + (order.has(v.id) ? order.get(v.id) : 0), sizes: new Set(), parts: {}, notes: [], remToday: remFmt(v) });
    });
  }
  const list = [...rows.values()].map(r => ({
    ...r, size: [...r.sizes].join("، "), remToday: r.remToday || "",
    total: chefTotalText(Object.values(r.parts).flat()), notes: r.notes.join(" · "),
    byBranch: branches.map(b => (r.parts[b] ? chefTotalText(r.parts[b]) : ""))
  })).sort((a, b) => a.rank - b.rank || a.sort - b.sort);
  const used = branches.filter((b, i) => list.some(r => r.byBranch[i]));
  const idx = used.map(b => branches.indexOf(b));
  return { combined: true, planned, hasRem: !!(remItems && remItems.length), branch: "كل الفروع", branches: used, shades, rows: list.map(r => ({ ...r, byBranch: idx.map(i => r.byBranch[i]) })) };
}

// أعمدة ورقة كل الفروع: استلام | الفئة | تسليم | اسم الصنف | حجم السفنديش | إجمالي المطلوب | فرع، فرع…
// خلية التاريخ بالعنوان: عمودين (وعمود واحد لو الورقة فيها فرع واحد بس)
function chefDateSpan(sheet) { return sheet.combined && sheet.branches.length < 2 ? 1 : 2; }
function chefCombinedLayout(sheet) {
  const n = sheet.branches.length;
  const branchW = n > 3 ? 24 : 30;
  return {
    cols: [15.2, 15.2, 15.2, 40, 23.68, 40, ...(sheet.hasRem ? [30] : []), ...sheet.branches.map(() => branchW), 50],
    headers: ["استلام", "الفئة", "تسليم", "اسم الصنف", "حجم السفنديش", sheet.planned && sheet.hasRem ? "الطلب قبل الخصم" : "إجمالي المطلوب", ...(sheet.hasRem ? [sheet.planned ? "مُعاد لتشغيل الروضة" : "المتبقي اليوم"] : []), ...sheet.branches, "ملاحظات"]
  };
}

// ورقة HTML بنفس مقاسات الإكسل بالبكسل (تنعرض مصغّرة بالشاشة، وتتصوّر للـ PDF بحجمها الحقيقي)
function chefSheetHtml(sheet, date) {
  const S = sheet.combined ? { ...CHEF_SHEET, ...chefCombinedLayout(sheet) } : CHEF_SHEET;
  const dateSpan = chefDateSpan(sheet);
  const colW = S.cols.map(chefColPx);
  const totalW = colW.reduce((a, b) => a + b, 0);
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const bd = `1px solid #${S.border}`;
  const cell = (txt, extra = "") => `<td style="border:${bd};${extra}">${esc(txt)}</td>`;
  // تجميع الفئات عشان خلية الفئة تندمج عمودياً
  const groups = [];
  sheet.rows.forEach(r => { const g = groups[groups.length - 1]; if (g && g.category === r.category) g.rows.push(r); else groups.push({ category: r.category, rows: [r] }); });
  const box = (bg) => cell("□", `font-size:${chefPtPx(S.boxFont)}px;background:#${bg}`);
  const tail = (r, bg) => { const cb = (t, x = "") => cell(t, `background:#${bg};${x}`); return sheet.combined
    ? cb(r.total, "font-weight:700;filter:brightness(.93)") + (sheet.hasRem ? cb(r.remToday || "") : "")
      + r.byBranch.map((t, j) => { const sh = sheet.shades && sheet.shades[sheet.branches[j]];
          return sh === "dark" ? cell(t, "background:#c8c8c8;font-weight:700") : sh === "empty" ? cell(t, "background:#ffffff") : cb(t); }).join("") + cb(r.notes || "")
    : `${cb(r.qty)}${cb(r.rec || "")}${cb(r.rem || "")}${cb(r.notes)}`; };
  const body = groups.map(g => { const bg = chefCatColor(g.category); return g.rows.map((r, i) => `<tr style="height:${chefPtPx(S.rowH)}px">
      ${box(bg)}
      ${i === 0 ? `<td rowspan="${g.rows.length}" style="border:${bd};background:#${bg}">${esc(g.category)}</td>` : ""}
      ${box(bg)}${cell(r.name, `background:#${bg}`)}${cell(r.size, `background:#${bg}`)}${tail(r, bg)}
    </tr>`).join(""); }).join("");
  return `<div class="chef-sheet" style="width:${totalW}px">
    <table style="width:${totalW}px">
      <colgroup>${colW.map(w => `<col style="width:${w}px">`).join("")}</colgroup>
      <tr class="chef-title" style="height:${chefPtPx(S.titleH)}px">
        <td colspan="3" style="text-align:left">اليوم:</td><td style="text-align:right">${esc(chefDayName(date))}</td>
        <td style="text-align:right">التاريخ:</td><td colspan="${dateSpan}" style="text-align:right">${esc(chefDateText(date))}</td>
        <td colspan="${S.cols.length - 5 - dateSpan}">${sheet.title ? esc(sheet.title) : sheet.combined ? "كل الفروع" : "فرع " + esc(sheet.branch)}</td>
      </tr>
      <tr class="chef-head" style="height:${chefPtPx(S.headH)}px">${S.headers.map(h => cell(h, `background:#${S.headFill}`)).join("")}</tr>
      ${body}
    </table>
  </div>`;
}

function renderTomorrowReport() {
  const view = document.getElementById("tomorrowReportView");
  if (!lastTomorrowReportSheets.length && !lastSaladBranches.length) {
    view.innerHTML = '<div class="empty-state">ما فيه طلبية محفوظة لهذا اليوم/الفرع بعد.<br>ابدأ بتعبئة تاب "طلبية الغد".</div>';
    return;
  }
  view.innerHTML = lastTomorrowReportSheets.map(s => `<div class="chef-page"><img class="chef-logo" src="assets/logo.png" alt="Pro House"><div class="chef-sheet-frame">${chefSheetHtml(s, lastTomorrowReportDate)}</div></div>`).join("")
    + (lastSaladBranches.length ? `<div class="chef-page"><img class="chef-logo" src="assets/logo.png" alt="Pro House"><div class="chef-sheet-frame">${saladSheetHtml(lastSaladBranches, lastTomorrowReportDate, lastSaladChecks)}</div></div>` : "");
  fitChefSheets();
}
// النص الطويل يصغر لين يدخل بالخلية (متل "تصغير للاحتواء" بالإكسل) بدل ما ينكسر على سطرين
function fitChefCells(sheetEl) {
  sheetEl.querySelectorAll("td").forEach(td => {
    if (!td.textContent.trim()) return;
    let size = parseFloat(getComputedStyle(td).fontSize);
    while ((td.scrollWidth > td.clientWidth + 1 || td.scrollHeight > td.clientHeight + 1) && size > 14) {
      size -= 1;
      td.style.fontSize = size + "px";
    }
  });
}

// الورقة عرضها ~1600 بكسل: نصغّرها لعرض الشاشة
function fitChefSheets() {
  document.querySelectorAll("#tomorrowReportView .chef-sheet-frame").forEach(frame => {
    const sheet = frame.firstElementChild;
    sheet.style.transform = "";
    fitChefCells(sheet);
    const s = Math.min(1, frame.clientWidth / sheet.offsetWidth);
    sheet.style.transform = `scale(${s})`;
    frame.style.height = Math.ceil(sheet.offsetHeight * s) + "px";
  });
}
window.addEventListener("resize", () => { if (lastTomorrowReportSheets.length) fitChefSheets(); });

async function exportTomorrowReportExcel() {
  if (!lastTomorrowReportSheets.length && !lastSaladBranches.length) { showToast("اضغط «عرض» أول"); return; }
  if (typeof markProductionPrinted === "function" && lastTomorrowReportDate && !document.getElementById("tomorrowReportBranch").value) markProductionPrinted(lastTomorrowReportDate);
  await loadReportLibs();
  if (typeof ExcelJS === "undefined") { showToast("مكتبة Excel ما تحمّلت — تأكد من الاتصال بالنت"); return; }
  const S = CHEF_SHEET;
  const workbook = new ExcelJS.Workbook();
  const thin = { style: "thin", color: { argb: "FF" + S.border } };
  const border = { top: thin, bottom: thin, left: thin, right: thin };
  const font = (sz) => ({ name: "Aptos Narrow", size: sz, color: { argb: "FF000000" } });
  const center = { horizontal: "center", vertical: "middle", wrapText: true, readingOrder: "rtl" };
  lastTomorrowReportSheets.forEach(sheetData => {
    const L = sheetData.combined ? { ...S, ...chefCombinedLayout(sheetData) } : S;
    const ws = workbook.addWorksheet(String(sheetData.branch).slice(0, 31));
    ws.views = [{ rightToLeft: true }];
    ws.columns = L.cols.map(w => ({ width: w }));
    ws.pageSetup = { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 1,
      margins: { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 } };
    // الصف 1: اليوم / التاريخ / الفرع
    const lastCol = L.cols.length;
    ws.mergeCells("A1:C1");
    const span = chefDateSpan(sheetData);
    if (span === 2) ws.mergeCells(1, 6, 1, 7);
    if (lastCol > 6 + span) ws.mergeCells(1, 6 + span, 1, lastCol);
    const [y, m, d] = lastTomorrowReportDate.split("-").map(Number);
    const title = [["A1", "اليوم:", "left"], ["D1", chefDayName(lastTomorrowReportDate), "right"], ["E1", "التاريخ:", "right"],
      ["F1", new Date(Date.UTC(y, m - 1, d)), "right"], [ws.getCell(1, 6 + chefDateSpan(sheetData)).address, sheetData.title || (sheetData.combined ? "كل الفروع" : "فرع " + sheetData.branch), "center"]];
    title.forEach(([a, v, h]) => { const c = ws.getCell(a); c.value = v; c.font = font(S.titleFont); c.alignment = { horizontal: h, vertical: "middle" }; });
    ws.getCell("F1").numFmt = "dd-mm-yyyy";
    ws.getRow(1).height = S.titleH;
    // الصف 2: العناوين
    const head = ws.getRow(2);
    L.headers.forEach((h, i) => {
      const c = head.getCell(i + 1);
      c.value = h; c.font = font(S.bodyFont); c.alignment = center; c.border = border;
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + S.headFill } };
    });
    head.height = S.headH;
    // الأصناف
    let r = 3;
    const groups = [];
    sheetData.rows.forEach(x => { const g = groups[groups.length - 1]; if (g && g.category === x.category) g.rows.push(x); else groups.push({ category: x.category, rows: [x] }); });
    groups.forEach(g => {
      const start = r;
      g.rows.forEach((x, i) => {
        const row = ws.getRow(r);
        const tail = sheetData.combined ? [x.total, ...(sheetData.hasRem ? [x.remToday || null] : []), ...x.byBranch.map(t => t || null), x.notes || null] : [x.qty, x.rec || null, x.rem || null, x.notes || null];
        ["□", i === 0 ? g.category : null, "□", x.name, x.size, ...tail].forEach((v, ci) => {
          const c = row.getCell(ci + 1);
          if (v !== null) c.value = v;
          c.font = font(ci === 0 || ci === 2 ? S.boxFont : S.bodyFont); c.alignment = center; c.border = border;
          c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + chefCatColor(g.category) } };
          if (sheetData.combined && ci === 5) { c.font = { ...c.font, bold: true }; }
        });
        row.getCell(5).numFmt = "@";
        row.height = S.rowH;
        r++;
      });
      if (g.rows.length > 1) ws.mergeCells(start, 2, r - 1, 2);
    });
  });
  const suffix = lastTomorrowReportSheets.length === 1 ? "_" + lastTomorrowReportSheets[0].branch : "";
  await downloadWorkbook(workbook, `طلبية_الغد_${lastTomorrowReportDate}${suffix}.xlsx`);
}

// ---- PDF جاهز للطباعة: صفحة A4 لكل فرع، وينرسل واتساب من زر المشاركة ----
function loadPdfLibs() {
  const load = (src) => new Promise((resolve) => {
    const s = document.createElement("script"); s.src = src;
    s.onload = () => resolve(true); s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return Promise.all([
    window.html2canvas ? true : load("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"),
    window.jspdf ? true : load("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js")
  ]);
}

// ترجمة ورقة الطلبية للبنقالي (لفريق المطبخ) — بتشتغل حتى لو لغة التطبيق عربي
let chefBnTr = null;
async function loadChefBnTranslator() {
  if (chefBnTr) return chefBnTr;
  if (typeof PH_I18N_DICT === "undefined") {
    await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "js/i18n-dict.js?v=" + (window.PH_VERSION || Date.now()); sc.onload = res; sc.onerror = () => rej(new Error("القاموس ما تحمّل — تأكد من النت")); document.head.appendChild(sc); });
  }
  if (!document.getElementById("phBnFont")) {
    const l = document.createElement("link"); l.id = "phBnFont"; l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;600;700;800&display=swap";
    document.head.appendChild(l);
  }
  try { await document.fonts.load('700 16px "Noto Sans Bengali"', "ক"); } catch (e) { /* بالخط الافتراضي */ }
  const norm = (x) => String(x).replace(/\s+/g, " ").trim();
  const map = new Map();
  Object.entries(PH_I18N_DICT).forEach(([k, v]) => { if (v && v[1]) map.set(norm(k), v[1]); });
  const keys = [...map.keys()].filter(k => k.length > 2).sort((a, b) => b.length - a.length);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const L = "\\u0621-\\u064A";
  const re = new RegExp(`(^|[^${L}])(${keys.map(esc).join("|")})(?=[^${L}]|$)`, "g");
  chefBnTr = (t) => {
    t = t.replace(/(\d)\s*جم(?![\u0600-\u06FF])/g, "$1 গ্রাম");
    if (!/[\u0600-\u06FF]/.test(t)) return t;
    const core = norm(t);
    const hit = map.get(core) || map.get(core.replace(/\s*…+\s*$/, ""));
    if (hit) return hit;
    return t.replace(re, (m, pre, key) => pre + (map.get(key) || key)).replace(/،\s*/g, ", ");
  };
  return chefBnTr;
}
function translateChefSheetBn(root, tr) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
  nodes.forEach(n => { const v = tr(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; });
  root.style.fontFamily = '"Noto Sans Bengali", ' + (getComputedStyle(root).fontFamily || "sans-serif");
}

async function buildTomorrowReportPdf(bn = false) {
  const bnTr = bn ? await loadChefBnTranslator() : null;
  await loadPdfLibs();
  if (!window.html2canvas || !window.jspdf) throw new Error("مكتبة PDF ما تحمّلت — تأكد من النت");
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const pageW = 210, pageH = 297;
  const mX = 0.7 * 25.4, mY = 0.75 * 25.4; // نفس هوامش الإكسل
  // نرسم الورقة بحجمها الحقيقي خارج الشاشة ونصوّرها
  // لوقو برو هاوس بالمساحة الفاضية فوق الجدول (هامش الصفحة) — مقاسات الجدول ما تتغير
  let logo = null;
  try {
    const blob = await (await fetch("assets/logo.png")).blob();
    logo = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(blob); });
  } catch (e) { logo = null; }
  const stage = document.createElement("div");
  stage.style.cssText = "position:fixed;left:-99999px;top:0;background:#fff;";
  document.body.appendChild(stage);
  try {
    for (let i = 0; i < lastTomorrowReportSheets.length; i++) {
      stage.innerHTML = chefSheetHtml(lastTomorrowReportSheets[i], lastTomorrowReportDate);
      const el = stage.firstElementChild;
      if (bnTr) translateChefSheetBn(el, bnTr);
      fitChefCells(el);
      const canvas = await html2canvas(el, { scale: 1.5, backgroundColor: "#ffffff", logging: false });
      const img = canvas.toDataURL("image/jpeg", 0.92);
      const maxW = pageW - 2 * mX, maxH = pageH - 2 * mY;
      const ratio = Math.min(maxW / canvas.width, maxH / canvas.height);
      const w = canvas.width * ratio, h = canvas.height * ratio;
      if (i) pdf.addPage();
      pdf.addImage(img, "JPEG", (pageW - w) / 2, mY, w, h);
      if (logo) { const lh = mY - 6, lw = lh * 197 / 132; pdf.addImage(logo, "PNG", (pageW - lw) / 2, 3, lw, lh); }
    }
    // صفحة السلطات لحالها بآخر الملف
    if (lastSaladBranches.length) {
      stage.innerHTML = saladSheetHtml(lastSaladBranches, lastTomorrowReportDate, lastSaladChecks);
      const canvas = await html2canvas(stage.firstElementChild, { scale: 1.5, backgroundColor: "#ffffff", logging: false });
      const img = canvas.toDataURL("image/jpeg", 0.92);
      const maxW = pageW - 2 * mX, maxH = pageH - 2 * mY;
      const ratio = Math.min(maxW / canvas.width, maxH / canvas.height);
      const w = canvas.width * ratio, h = canvas.height * ratio;
      if (lastTomorrowReportSheets.length) pdf.addPage();
      pdf.addImage(img, "JPEG", (pageW - w) / 2, mY, w, h);
      if (logo) { const lh = mY - 6, lw = lh * 197 / 132; pdf.addImage(logo, "PNG", (pageW - lw) / 2, 3, lw, lh); }
    }
  } finally { stage.remove(); }
  return pdf.output("blob");
}

async function shareTomorrowReportPdf(bn = false, mode = "share") {
  if (!lastTomorrowReportSheets.length) { showToast("اضغط «عرض» أول"); return; }
  if (typeof markProductionPrinted === "function" && lastTomorrowReportDate && !document.getElementById("tomorrowReportBranch").value) markProductionPrinted(lastTomorrowReportDate);
  const btn = document.getElementById(mode === "save" ? "tomorrowReportSaveBtn" : mode === "print" ? "tomorrowReportPrintBtn" : bn ? "tomorrowReportPdfBnBtn" : "tomorrowReportPdfBtn");
  // الطباعة: نفتح نافذة قبل التجهيز (المتصفح بيمنع النوافذ اللي بتنفتح بعد انتظار)
  const printWin = mode === "print" ? window.open("", "_blank") : null;
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "⏳ جاري تجهيز PDF…";
  try {
    const blob = await buildTomorrowReportPdf(bn);
    const suffix = (lastTomorrowReportSheets.length === 1 ? "_" + lastTomorrowReportSheets[0].branch : "") + (bn ? "_bn" : "");
    const name = `طلبية_${chefDayName(lastTomorrowReportDate)}_${lastTomorrowReportDate}${suffix}.pdf`.replace(/\s+/g, "_");
    const file = new File([blob], name, { type: "application/pdf" });
    if (mode === "print") {
      const purl = URL.createObjectURL(blob);
      if (printWin) printWin.location.href = purl; else window.open(purl, "_blank");
      setTimeout(() => URL.revokeObjectURL(purl), 120000);
      return;
    }
    // بالجوال: نافذة المشاركة (واتساب ← الشيف). بالكمبيوتر أو زر «حفظ»: ينزل الملف
    if (mode !== "save" && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "طلبية الغد", text: `طلبية ${chefDayName(lastTomorrowReportDate)} ${chefDateText(lastTomorrowReportDate)}` });
        return;
      } catch (e) { if (e && e.name === "AbortError") return; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast("✅ نزل الـ PDF — أرسله للشيف بالواتساب");
  } catch (e) {
    if (printWin) printWin.close();
    showToast("⚠ " + (e.message || e));
  } finally { btn.disabled = false; btn.textContent = label; }
}


// ---- تفاصيل تابسنس: الكاش ومدى لكل يوم، الإضافات، ومبيعات كل منتج ----
function renderTabsenseDetailsBlock(d) {
  if (!d) return "";
  const branch = document.getElementById("reportBranchFilter").value;
  const inBranch = (r) => !branch || r.branch === branch;
  const fmt = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const dayLabel = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString(phLocale(), { weekday: "short", day: "numeric", month: "numeric" });
  let html = "";

  // 1) الكاش ومدى لكل يوم (للمالك)
  const pays = (d.payments || []).filter(inBranch);
  if (pays.length) {
    const byDay = {};
    pays.forEach(p => {
      const row = byDay[p.date] || (byDay[p.date] = { cash: 0, card: 0 });
      if (CASH_CHANNEL.test(p.channel)) row.cash += Number(p.amount || 0);
      else row.card += Number(p.amount || 0);
    });
    const days = Object.keys(byDay).sort();
    const tot = days.reduce((a, k) => ({ cash: a.cash + byDay[k].cash, card: a.card + byDay[k].card }), { cash: 0, card: 0 });
    html += `
      <div class="cat-title">💳 المبيعات حسب طريقة الدفع (ر.س)</div>
      <div class="order-table-wrap" style="margin-bottom:20px;">
        <table class="order-table">
          <thead><tr><th>اليوم</th><th>كاش</th><th>شبكة/مدى</th><th>المجموع</th></tr></thead>
          <tbody>
            ${days.map(k => `<tr><td class="cat-cell">${dayLabel(k)}</td><td>${fmt(byDay[k].cash)}</td><td>${fmt(byDay[k].card)}</td><td><strong>${fmt(byDay[k].cash + byDay[k].card)}</strong></td></tr>`).join("")}
            <tr class="total-row"><td class="cat-cell"><strong>المجموع (${days.length} يوم)</strong></td><td><strong>${fmt(tot.cash)}</strong></td><td><strong>${fmt(tot.card)}</strong></td><td><strong>${fmt(tot.cash + tot.card)}</strong></td></tr>
          </tbody>
        </table>
      </div>`;
  }

  // 2) الإضافات (+50 جم …)
  const mods = (d.modifiers || []).filter(inBranch);
  if (mods.length) {
    const byName = {};
    mods.forEach(m => { const k = m.option || m.modifier; byName[k] = (byName[k] || 0) + Number(m.qty || 0); });
    const names = Object.keys(byName).sort((a, b) => byName[b] - byName[a]);
    const grams = (name) => { const m = String(name).match(/(\d+)/); if (!m) return null; const n = Number(m[1]); return /^\s*\+/.test(name) ? n : (n > MEAL_WEIGHT_G ? n - MEAL_WEIGHT_G : null); };
    html += `
      <div class="cat-title">➕ الإضافات (محسوبة ضمن استهلاك التصنيف)</div>
      <div class="order-table-wrap" style="margin-bottom:20px;">
        <table class="order-table">
          <thead><tr><th>الإضافة</th><th>العدد</th><th>الوزن الزيادة</th></tr></thead>
          <tbody>
            ${names.map(n => { const g = grams(n); return `<tr><td class="cat-cell">${n}</td><td><strong>${fmt(byName[n])}</strong></td><td>${g ? fmt(g * byName[n]) + " جم" : "—"}</td></tr>`; }).join("")}
          </tbody>
        </table>
      </div>`;
  }

  // 3) مبيعات كل منتج
  const prods = (d.products || []).filter(inBranch);
  if (prods.length) {
    const byProd = {};
    prods.forEach(p => {
      const r = byProd[p.product] || (byProd[p.product] = { qty: 0, days: new Set() });
      r.qty += Number(p.qty || 0); r.days.add(p.date);
    });
    const names = Object.keys(byProd).sort((a, b) => byProd[b].qty - byProd[a].qty);
    const totalDays = new Set(prods.map(p => p.date)).size || 1;
    html += `
      <div class="cat-title">🧾 مبيعات كل منتج (${names.length} منتج · ${totalDays} يوم)</div>
      <input type="search" class="ts-prod-search" placeholder="🔎 دوّر على منتج…" oninput="filterTsProducts(this.value)">
      <div class="order-table-wrap" style="margin-bottom:20px;">
        <table class="order-table" id="tsProductsTable">
          <thead><tr><th>المنتج</th><th>الكمية</th><th>متوسط/يوم</th></tr></thead>
          <tbody>
            ${names.map(n => `<tr data-name="${n.replace(/"/g, "&quot;")}"><td class="cat-cell">${n}</td><td><strong>${fmt(byProd[n].qty)}</strong></td><td>${fmt(byProd[n].qty / totalDays)}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>`;
  }
  return html;
}

function filterTsProducts(q) {
  const needle = String(q || "").trim();
  document.querySelectorAll("#tsProductsTable tbody tr").forEach(tr => {
    tr.style.display = !needle || tr.dataset.name.includes(needle) ? "" : "none";
  });
}


// ==================== تقارير عبداللطيف جميل اليومية ====================
// نفس ملفي تابسنس بالضبط (ملخص PDF + طلبات Excel مع سطر المجموع) — تنسحب كل يوم ٦:١٥ مساءً.
// تختار اليوم من التاريخ، وتنزّل الملفين أو ترسلهم مع بعض (إيميل/واتساب) من زر المشاركة.
let aljLoadSeq = 0;
const aljMonthCache = new Map();
async function aljMonthDays(month) {
  if (!aljMonthCache.has(month)) {
    const out = await SupaEngine.aljReports({ action: "list", month });
    aljMonthCache.set(month, (out && out.days) || []);
  }
  return aljMonthCache.get(month);
}

// بدون تاريخ: آخر يوم انسحب (هالشهر، وإلا الشهر اللي قبله)
async function loadAljReports(date) {
  const view = document.getElementById("aljReportView");
  const inp = document.getElementById("aljReportDate");
  if (!view) return;
  const seq = ++aljLoadSeq;
  view.innerHTML = '<div class="loader">جاري التحميل…</div>';
  try {
    if (typeof date !== "string" || !date) {
      aljMonthCache.clear();
      const m = todayStr().slice(0, 7);
      const prev = addDaysStr(m + "-01", -1).slice(0, 7);
      const days = [...(await aljMonthDays(m)), ...(await aljMonthDays(prev))].map(d => d.date).sort();
      date = days.pop() || addDaysStr(todayStr(), -1);
      if (inp) { inp.value = date; if (inp._phRefresh) inp._phRefresh(); }
    }
    const day = (await aljMonthDays(date.slice(0, 7))).find(d => d.date === date);
    if (seq !== aljLoadSeq) return;
    renderAljDay(date, day ? day.files : [], day ? day.summary : null);
  } catch (e) {
    if (seq === aljLoadSeq) view.innerHTML = `<div class="empty-state">⚠ ${escHtml(e.message || String(e))}</div>`;
  }
}

// 🔄 سحب تقرير عبداللطيف جميل ليوم معيّن من داخل التطبيق (بدون إرسال إيميل) — بيستنى لحد ما يخلص ويعرض الملفات
let aljPullTimer = null;
function aljBindPull(date) {
  const btn = document.getElementById("aljPullBtn"), msg = document.getElementById("aljPullMsg");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    btn.disabled = true; msg.textContent = "⏳ عم يبدأ السحب…";
    try {
      const out = await SupaEngine.actionsPull("start", "alj-reports.yml", { date });
      msg.textContent = out.started ? "⏳ عم ينسحب التقرير من تابسنس — بياخد ٢-٣ دقايق…" : "⏳ في سحب شغّال هلأ — عم نستنى يخلص…";
      const t0 = Date.now();
      clearInterval(aljPullTimer);
      aljPullTimer = setInterval(async () => {
        try {
          const st = await SupaEngine.actionsPull("status", "alj-reports.yml", { date });
          const run = st.run;
          if (run && run.status === "completed" && Date.parse(run.updated_at) > t0 - 5000) {
            clearInterval(aljPullTimer);
            if (run.conclusion === "success") { msg.textContent = "✅ جاهز"; aljMonthCache.clear(); loadAljReports(date); }
            else { msg.textContent = "⚠ السحب ما زبط — جرّب كمان شوي"; btn.disabled = false; }
          } else if (Date.now() - t0 > 8 * 60000) { clearInterval(aljPullTimer); msg.textContent = "⚠ طوّل كثير — حدّث الصفحة بعد شوي"; btn.disabled = false; }
        } catch (e) { /* نكمل نستنى */ }
      }, 15000);
    } catch (e) { msg.textContent = "⚠ " + (e.message || e); btn.disabled = false; }
  });
}

function renderAljDay(date, allFiles, summary) {
  const files = (allFiles || []).filter(f => !/\(الأصلي\)/.test(f.name)); // نسخ الأصل المحفوظة ما بتنعرض ولا بتنرسل
  const view = document.getElementById("aljReportView");
  const label = new Date(date + "T12:00:00Z").toLocaleDateString(phLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const wd = new Date(date + "T12:00:00Z").getUTCDay();
  if (wd === 5 || wd === 6) {
    view.innerHTML = `<div class="empty-state">${escHtml(label)}: الفرع مسكّر الجمعة والسبت — ما فيه تقرير.</div>`;
    return;
  }
  if (!files.length) {
    view.innerHTML = `<div class="empty-state">ما فيه تقرير ليوم ${escHtml(label)}.<br>التقرير ينسحب كل يوم الساعة ٦:١٥ مساءً.
      ${Auth.isOwner() ? `<br><button type="button" class="alj-share alj-pull" id="aljPullBtn">🔄 جهّز تقرير هاليوم الحين</button><div class="alj-pull-msg" id="aljPullMsg"></div>` : ""}</div>`;
    aljBindPull(date);
    return;
  }
  const sorted = files.slice().sort((a, b) => (/\.pdf$/i.test(a.name) ? -1 : 1) - (/\.pdf$/i.test(b.name) ? -1 : 1));
  view.innerHTML = `<div class="alj-day">
    <b>${escHtml(label)}</b>
    <div class="alj-files">${sorted.map(f => `<button type="button" class="alj-file" data-path="${escHtml(f.path)}">
      ${/\.pdf$/i.test(f.name) ? "📄" : "📊"} <span>${escHtml(f.name)}</span><small>تنزيل</small></button>`).join("")}</div>
    ${Auth.isOwner() ? `<div class="alj-replace"><button type="button" class="alj-share" id="aljReplaceBtn">♻️ استبدال ملف بنسخة معدّلة (المالك)</button><input type="file" id="aljReplaceInp" accept="application/pdf,.pdf,.xlsx" hidden></div>` : ""}
    <button type="button" class="alj-share" id="aljShareBoth">📤 أرسل الملفين (إيميل / واتساب)</button>
    <button type="button" class="alj-share" id="aljMonthZip">📦 حمّل كل تقارير الشهر (ملف واحد zip)</button>
    ${Auth.isOwner() ? `<button type="button" class="alj-share alj-pull" id="aljPullBtn">🔄 اسحب التقرير من جديد</button><div class="alj-pull-msg" id="aljPullMsg"></div>` : ""}
    ${aljSummaryHtml(summary)}
  </div>`;
  view.querySelectorAll("[data-path]").forEach(b => b.addEventListener("click", () => saveAljFiles([files.find(f => f.path === b.dataset.path)], b)));
  document.getElementById("aljShareBoth").addEventListener("click", (e) => shareAljFiles(sorted, e.currentTarget));
  aljPreload(sorted);
  aljBindPull(date);
  const zb = document.getElementById("aljMonthZip");
  if (zb) zb.addEventListener("click", () => aljMonthZip(date.slice(0, 7), zb));
  const rb = document.getElementById("aljReplaceBtn"), ri = document.getElementById("aljReplaceInp");
  if (rb && ri) {
    rb.addEventListener("click", () => ri.click());
    ri.addEventListener("change", async () => {
      const f = ri.files && ri.files[0]; ri.value = "";
      if (!f) return;
      const target = sorted.find(x => /\.pdf$/i.test(x.name) === /\.pdf$/i.test(f.name)) || null;
      if (!target) { showToast("ما لقيت ملف من نفس النوع بهاليوم"); return; }
      if (!confirm(`استبدال «${target.name}» بالملف «${f.name}»؟\nنسخة الأصل بتنحفظ بجنبه.`)) return;
      rb.disabled = true;
      try {
        const buf = new Uint8Array(await f.arrayBuffer());
        let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        await SupaEngine.aljReports({ action: "replace", path: target.path, b64: btoa(bin) });
        aljMonthCache.clear(); aljBlobCache.clear();
        showToast("انستبدل الملف ✓");
        loadAljReports(date);
      } catch (e) { showToast(e.message || String(e)); }
      finally { rb.disabled = false; }
    });
  }
}

// لمحة عن اليوم: أرقام الملخص (PDF) + هل مجاميع الإكسل مطابقة له
function aljSummaryHtml(s) {
  if (!s) return `<div class="alj-sum"><small>الملخص بيطلع هون بعد سحب اليوم الجاي.</small></div>`;
  const n = (v) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const row = (k, v, cls) => `<div class="alj-sum-row${cls ? " " + cls : ""}"><span>${k}</span><b dir="ltr">${v}</b></div>`;
  return `<div class="alj-sum">
    <div class="alj-sum-title">🧾 ملخص اليوم</div>
    ${row("عدد الفواتير", s.orders ?? "—")}
    ${row("إجمالي المبيعات", n(s.gross))}
    ${row("الخصم", n(s.discount))}
    ${Number(s.returns) ? row("المرتجعات", n(s.returns)) : ""}
    ${row("صافي المبيعات", n(s.net))}
    ${row("الضريبة ١٥٪", n(s.vat))}
    ${row("الإجمالي", n(s.total), "main")}
    ${row("مدى", n(s.mada))}
    ${row("نقدي", n(s.cash))}
    ${/^تمت إزالة/.test(String(s.check_text || "")) ? `<div class="alj-sum-adj">✏️ ${escHtml(s.check_text)}<br><small>ملف PDF الأصلي من تابسنس ما تغيّر وفيه الفاتورة.</small></div>` : `<div class="alj-sum-check ${s.check_ok ? "ok" : "bad"}">${s.check_ok
      ? "✅ مجاميع الإكسل مطابقة للملخص PDF بالهللة"
      : "⚠ مجاميع الإكسل مو مطابقة للملخص — لا ترسله قبل ما يتراجع"}${Number(s.dropped) ? `<br><small>انحذف ${Number(s.dropped)} سطر بدون رقم فاتورة من الإكسل</small>` : ""}</div>`}
  </div>`;
}

async function aljFileBlobs(files) {
  return Promise.all(files.map(async f => {
    const { url } = await SupaEngine.aljReports({ action: "url", path: f.path });
    const res = await fetch(url);
    if (!res.ok) throw new Error("ما قدرنا ننزّل " + f.name);
    const type = /\.pdf$/i.test(f.name) ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    return new File([await res.blob()], f.name, { type });
  }));
}

function aljBusy(btn, on, text) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.textContent = text; }
  else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

// تنزيل على الجهاز (بالجوال ينفتح الملف ومنه حفظ/مشاركة)
async function saveAljFiles(files, btn) {
  aljBusy(btn, true, "⏳ جاري التنزيل…");
  try {
    const list = await aljFileBlobs(files);
    for (const file of list) {
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url; a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
  } catch (e) {
    showToast("⚠ " + (e.message || e));
  } finally { aljBusy(btn, false); }
}

// الملفين مع بعض بنافذة المشاركة (إيميل، واتساب…) — وإذا الجهاز ما يدعمها ينزلون
// تحميل الملفين بالخلفية أول ما تنعرض الشاشة: iOS بيرفض المشاركة لو انتظرنا التنزيل بعد الضغطة (انتهت «لمسة المستخدم»)
const aljBlobCache = new Map();
function aljBlobKey(files) { return files.map(f => f.path).join("|"); }
function aljPreload(files) {
  const k = aljBlobKey(files);
  if (!k || aljBlobCache.has(k)) return;
  const entry = { list: null, err: null };
  aljBlobCache.set(k, entry);
  aljFileBlobs(files).then(l => { entry.list = l; }).catch(e => { entry.err = e; aljBlobCache.delete(k); });
}

// ---- zip بسيط (بدون ضغط) بالمتصفح: كل ملفات الشهر (PDF + إكسل) بملف واحد ----
const ALJ_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const aljCrc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = ALJ_CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function aljMakeZip(entries) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const now = new Date(), dosT = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), dosD = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const { name, data } of entries) {
    const nm = enc.encode(name), crc = aljCrc32(data), sz = data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true); lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nm, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true); ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true); ch.setUint16(28, nm.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nm);
    offset += 30 + nm.length + sz;
  }
  const cdSize = central.reduce((a, x) => a + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}
async function aljMonthZip(month, btn) {
  aljBusy(btn, true, "⏳ جاري تجميع ملفات الشهر…");
  try {
    const days = (await aljMonthDays(month)).filter(d => d.files && d.files.length);
    const entries = [];
    for (const d of days) {
      for (const f of d.files) {
        if (!/\.(pdf|xlsx)$/i.test(f.name) || /\((original|الأصلي)\)/.test(f.name)) continue;
        const { url } = await SupaEngine.aljReports({ action: "url", path: f.path });
        const res = await fetch(url);
        if (!res.ok) throw new Error("ما قدرنا ننزّل " + f.name);
        entries.push({ name: d.date + "/" + f.name, data: new Uint8Array(await res.arrayBuffer()) });
      }
    }
    if (!entries.length) { showToast("ما في ملفات لهالشهر"); return; }
    const zip = aljMakeZip(entries);
    const fname = "ALJ-reports-" + month + ".zip";
    const file = new File([zip], fname, { type: "application/zip" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: fname }); return; }
      catch (e) { if (e && e.name === "AbortError") return; /* نكمل بالتنزيل */ }
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(zip); a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    showToast(`✅ ${entries.length} ملف بملف واحد`);
  } catch (e) { showToast("⚠ " + (e.message || e)); }
  finally { aljBusy(btn, false); }
}

async function shareAljFiles(files, btn) {
  const cached = aljBlobCache.get(aljBlobKey(files));
  const ready = cached && cached.list;
  aljBusy(btn, true, "⏳ جاري التجهيز…");
  try {
    const list = ready ? cached.list : await aljFileBlobs(files);
    if (navigator.canShare && navigator.canShare({ files: list })) {
      // نص الإيميل لكل يوم بتاريخه (التاريخ من مسار الملف: 2026-10/2026-10-01/…)
      const iso = ((files[0] && files[0].path) || "").match(/\d{4}-\d{2}-\d{2}/);
      const [y, m, d] = iso ? iso[0].split("-").map(Number) : [];
      const orders = files.find(f => /^Orders/i.test(f.name));
      const subject = orders ? orders.name.replace(/\.xlsx$/i, "") : "تقارير عبداللطيف جميل";
      // CRLF بين السطور: تطبيق Gmail على الآيفون بيلزّق السطور إذا كانت \n بس
      const lines = ["تحية طيبة", `مرفق التقرير اليومي لتاريخ ${iso ? `${d}/${m}/${y}` : ""}`, "مع أطيب التحيات", "حسن."];
      const text = lines.join("\r\n");
      // ونسخة بالحافظة: لو التطبيق لزّق السطور، بيمسح النص وبيلصق
      // بدون await: لازم المشاركة تنادى مباشرة من الضغطة
      try { if (navigator.clipboard) navigator.clipboard.writeText(lines.join("\n")).catch(() => {}); } catch (e) { /* بدونها */ }
      try { await navigator.share({ files: list, title: subject, text }); }
      catch (e) {
        if (e && e.name === "NotAllowedError" && !ready) { aljBlobCache.set(aljBlobKey(files), { list, err: null }); showToast("الملفين جاهزين — اضغط الزر مرة ثانية"); }
        else if (!e || e.name !== "AbortError") throw e;
      }
    } else {
      for (const file of list) {
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url; a.download = file.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
      showToast("✅ نزلوا الملفين");
    }
  } catch (e) {
    showToast("⚠ " + (e.message || e));
  } finally { aljBusy(btn, false); }
}

// اشتراكات تكرار: نخلي التوصيل بس (البيانات القديمة بدون تقسيم بتضل مثل ما هي)
// جمع كميات تكرار لأكتر من يوم: نفس الصنف والحجم والقسم بينجمع (الكمية والتوصيل والاستلام والخيارات)
function mergeBoqDays(lists) {
  if (lists.length === 1) return lists[0] || [];
  const map = new Map();
  const n = (x) => Number(x) || 0;
  lists.forEach(list => (list || []).forEach(r => {
    const k = [r.name, r.size || "", r.category || ""].join("|");
    if (!map.has(k)) { map.set(k, { ...r, variants: (r.variants || []).map(v => ({ ...v })) }); return; }
    const m = map.get(k);
    m.qty = n(m.qty) + n(r.qty);
    if (m.delivery != null || r.delivery != null) m.delivery = n(m.delivery) + n(r.delivery);
    if (m.pickup != null || r.pickup != null) m.pickup = n(m.pickup) + n(r.pickup);
    (r.variants || []).forEach(v => {
      const mv = m.variants.find(x => x.name === v.name);
      if (!mv) { m.variants.push({ ...v }); return; }
      mv.qty = n(mv.qty) + n(v.qty);
      if (mv.delivery != null || v.delivery != null) mv.delivery = n(mv.delivery) + n(v.delivery);
      if (mv.pickup != null || v.pickup != null) mv.pickup = n(mv.pickup) + n(v.pickup);
    });
  }));
  return [...map.values()];
}

function takrarDeliveryOnly(boq) {
  return (boq || []).map(r => {
    if (r.delivery == null && r.pickup == null) return r;
    const d = Number(r.delivery) || 0;
    const variants = (r.variants || []).map(v => (v.delivery == null ? v : { ...v, qty: Number(v.delivery) || 0, pickup: 0 })).filter(v => Number(v.qty) > 0);
    return { ...r, qty: d, pickup: 0, variants };
  }).filter(r => Number(r.qty) > 0);
}

// ---- أوراق اشتراكات التوصيل: تغليف بالمربعات + فاتورة كمية مفصّلة (عربي/بنقالي) + ورقة ابو يزيد ----
// تنفتح بصفحة لحالها جاهزة للطباعة (حبر خفيف). أكتر من يوم = كل مشترك مربع واحد وفاتورة وحدة مجموعة.
function subsSheetsDefaults() {
  const f = document.getElementById("subsSheetsFrom"), t = document.getElementById("subsSheetsTo");
  if (!f || f.value) return;
  const base = (document.getElementById("tomorrowReportDate") || {}).value || addDaysStr(todayStr(), 1);
  f.value = addDaysStr(base, tomorrowReportSubSameDay || tomorrowReportSubBoth ? 0 : 1);
  t.value = addDaysStr(base, tomorrowReportSubSameDay && !tomorrowReportSubBoth ? 0 : 1);
}
async function openSubsSheets() {
  subsSheetsDefaults();
  const from = document.getElementById("subsSheetsFrom").value, to = document.getElementById("subsSheetsTo").value || from;
  if (!from || to < from) { alert("اختار التاريخ"); return; }
  const dates = [];
  for (let d = from; d <= to && dates.length < 7; d = addDaysStr(d, 1)) dates.push(d);
  // الصفحة لازم تنفتح فوراً مع الضغطة (وإلا المتصفح بيمنعها)
  const w = window.open("", "_blank");
  if (w) w.document.write('<p dir="rtl" style="font:20px sans-serif;padding:20px">جاري تجهيز الأوراق…</p>');
  try {
    const days = [];
    for (const d of dates) days.push({ date: d, subs: (await SupaEngine.rpc("takrar_suborders_slim", { p_date: d })) || [] });
    if (!days.some(d => d.subs.length)) throw new Error("ما في طلبات اشتراكات من تكرار لهالتاريخ لسا — بتنسحب العصر وبالليل");
    const raw = typeof currentSettings !== "undefined" && currentSettings.takrar_standing_orders;
    const standing = (typeof raw === "string" ? JSON.parse(raw || "{}") : raw) || {};
    const html = SubsSheets.buildDocument(days, standing, { merge: false });
    if (w) { w.document.open(); w.document.write(html); w.document.close(); }
    else {
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      location.assign(url);
    }
  } catch (e) {
    if (w) w.close();
    alert("ما قدرت طلّع الأوراق: " + (e.message || e));
  }
}
