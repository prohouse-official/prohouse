// ==================== انضباط الفروع (آخر 7 أيام مكتملة) ====================
// مؤشر تشغيلي بسيط: كم يوم من آخر 7 أيام كل فرع سجّل الاستلام والمتبقي والعهدة (مقفلة) وجرد الثلاجة.
// للمالك والمحاسب بس. بيستعمل بيانات موجودة، بدون إدخال زيادة على الموظفين.

const CMP_COLS = [
  ["recv", "📦 استلام"], ["rem", "📊 متبقي"], ["cust", "💰 عهدة"], ["fr", "🧊 ثلاجة"]
];

function cmpColor(n, total) {
  const r = total ? n / total : 0;
  return r >= 0.85 ? "ok" : r >= 0.55 ? "mid" : "bad";
}

async function renderComplianceCard() {
  const box = document.getElementById("complianceCard");
  if (!box || !(Auth.isOwner() || Auth.isReadOnly())) return;
  try {
    const today = todayStr();
    const days = Array.from({ length: 7 }, (_, i) => addDaysStr(today, -(i + 1)));
    const since = days[days.length - 1], until = days[0];
    const rng = `date=gte.${since}&date=lte.${until}`;
    const [recv, rem, cust, fr] = await Promise.all([
      SupaEngine.rpcGet(`daily_entries?select=date,branch&received=gt.0&${rng}&limit=5000`),
      SupaEngine.rpcGet(`daily_entries?select=date,branch&or=(remaining.not.is.null,remaining_weight.not.is.null)&${rng}&limit=5000`),
      SupaEngine.rpcGet(`custody_closings?select=date,branch,closed_at&closed_at=not.is.null&${rng}&limit=500`),
      SupaEngine.rpcGet(`juice_counts?select=date,branch&counted=not.is.null&${rng}&limit=5000`)
    ]);
    const sets = { recv, rem, cust, fr };
    const branches = (typeof branchList === "function" ? branchList() : []);
    const score = {};
    branches.forEach(b => { score[b] = {}; CMP_COLS.forEach(([k]) => { score[b][k] = new Set((sets[k] || []).filter(r => r.branch === b).map(r => r.date)).size; }); });
    // الفرع اللي ما سجّل ولا شي بكل المؤشرات = غير فعّال بالنظام، ما منعرضه
    const active = branches.filter(b => CMP_COLS.some(([k]) => score[b][k] > 0));
    if (!active.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="item-card cmp-card">
      <div class="cmp-title"><b>🎯 انضباط الفروع</b><small>آخر 7 أيام (من ${since.slice(5)} لـ ${until.slice(5)})</small></div>
      <table class="cmp-table"><thead><tr><th></th>${CMP_COLS.map(([, l]) => `<th>${l}</th>`).join("")}</tr></thead><tbody>
        ${active.map(b => `<tr><td class="cmp-b">${escHtml(b)}</td>${CMP_COLS.map(([k]) => k === "fr" && score[b][k] === 0 ? `<td><span class="cmp-chip na">—</span></td>` : `<td><span class="cmp-chip ${cmpColor(score[b][k], 7)}">${score[b][k]}/7</span></td>`).join("")}</tr>`).join("")}
      </tbody></table>
      <small class="cust-hint">الأخضر = منتظم · الأصفر = أحياناً بيفوّت · الأحمر = غالباً ما بيتسجّل · «—» = الفرع ما بيستعمل جرد الثلاجة</small>
    </div>`;
  } catch (e) { box.innerHTML = ""; }
}
