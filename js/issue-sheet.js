// Drafts contain daily totals. Only the reviewed changes are sent to the kitchen RPC.
const IssueSheet = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const normalize = s => s.toLowerCase().replace(/[أإآ]/g,"ا").replace(/ة/g,"ه")
    .replace(/[\u0640\u064b-\u065f]/g,"").replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const scale = m => ["جم","مل"].includes(m.unit) ? 1000 : 1;
  const unit = m => ({"جم":"كجم","مل":"لتر"})[m.unit] || m.unit;
  const value = (m, v) => String(v / scale(m));
  function quantity(m, raw) {
    const s = normalize(raw.trim()).replace(/[٫,،]/g, ".");
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(s)) return null;
    const n = Number(s) * scale(m);
    return n <= 1e9 && Math.abs(n - Math.round(n)) < 1e-7 ? Math.round(n) : null;
  }
  const volatileDrafts = new Map();

  function mount(host, {page, user, onSubmit, onOpen}) {
    const items = new Map(page.items.map(m => [m.id, m]));
    const key = "ph.issue.v1:" + encodeURIComponent(user) + ":" + page.day;
    const writable = !!(user && page.write);
    const byGroup = new Map(IssueGroups.labels.map(label => [label, []]));
    const names = new Map();
    for (const m of page.items) {
      const group = IssueGroups.group(m);
      if (!byGroup.has(group)) byGroup.set(group, []);
      byGroup.get(group).push(m);
      names.set(m.id, normalize(m.name + " " + group));
    }
    const frequent = page.items.filter(m => m.frequency > 0).sort((a,b) => b.frequency - a.frequency).slice(0,12);
    const drafts = new Map();
    let busy = false, review = false, popular = false, temporary = false;
    const revision = m => m.row?.revision || 0;
    const stale = (m,d) => !m || m.row?.ready != null || d.revision !== revision(m) ||
      m.carried !== d.carried || m.unit !== d.unit;
    if (writable) {
      try {
        const entries = volatileDrafts.get(key) ?? JSON.parse(localStorage.getItem(key) || "[]");
        for (const [id,d] of entries) {
          if (typeof id !== "string" || typeof d?.text !== "string") continue;
          const m = items.get(id);
          // A response may have been lost after a successful save.
          if (m?.row && quantity(m,d.text) === m.row.issued && d.unit === m.unit) continue;
          drafts.set(id,d);
        }
      } catch { temporary = true; }
    }
    function persist() {
      if (!writable) return;
      try {
        if (drafts.size) localStorage.setItem(key,JSON.stringify([...drafts]));
        else localStorage.removeItem(key);
        volatileDrafts.delete(key);
        temporary = false;
      } catch {
        volatileDrafts.set(key,[...drafts]);
        temporary = true;
      }
    }
    persist();
    host.innerHTML = `<section class="is-sheet" lang="ar" dir="rtl" aria-label="صرف المستودع">
      <div class="is-title"><strong>صرف المستودع</strong><span class="is-count"></span></div>
      <p class="is-hint">اكتب إجمالي ما سحبته اليوم لكل صنف، حتى لو تأخرت الفاتورة. اترك الباقي فارغًا.</p>
      <div class="is-tools">
        <input type="search" class="is-search" aria-label="بحث في كل الأقسام" autocomplete="off" placeholder="ابحث في كل الأقسام">
        <button type="button" class="is-frequent" aria-pressed="false" ${frequent.length ? "" : "hidden"}>الأكثر استخدامًا</button>
      </div>
      <div class="is-list"></div>
      <div class="is-bar" hidden>
        <span class="is-state"></span>
        <div role="alert" class="is-error"></div>
        <div class="is-actions">
          <button type="button" class="is-review"></button>
          <button type="button" class="is-back" hidden>رجوع</button>
          <button type="button" class="is-confirm" hidden>اعتماد الصرف</button>
        </div>
      </div>
    </section>`;
    const find = sel => host.querySelector(".is-" + sel);
    const list = find("list"), search = find("search"), error = find("error");
    const opened = new Set();
    const groups = [...byGroup].filter(([,rows]) => rows.length);
    const changed = rows => rows.filter(m => drafts.has(m.id)).length;
    function status() {
      const count = drafts.size;
      find("count").textContent = review ? page.day : count ? "مسودة · " + count : "";
      find("bar").hidden = !count;
      find("review").textContent = "مراجعة الصرف (" + count + ")";
      find("state").textContent = temporary ? "المسودة مؤقتة وقد تضيع عند إغلاق الصفحة" :
        review ? "راجع إجمالي اليوم قبل الاعتماد" : "مسودة على هذا الجهاز · لم تُعتمد بعد";
      find("review").hidden = review;
      find("back").hidden = find("confirm").hidden = !review;
      find("confirm").disabled = busy || !count || [...drafts].some(([id,d]) => {
        const m = items.get(id);
        return stale(m,d) || quantity(m,d.text) == null;
      });
      list.querySelectorAll("[data-group]").forEach(el => {
        const rows = groups[el.dataset.group][1];
        const n = changed(rows);
        el.querySelector("small").textContent = n ? n + " في المسودة" : rows.length;
        el.classList.toggle("has-changes",!!n);
      });
    }
    function row(m) {
      const d = drafts.get(m.id), id = esc(m.id), u = esc(unit(m));
      const old = m.row ? value(m,m.row.issued) : "";
      const locked = !writable || m.row?.ready != null || (d && stale(m,d));
      const saved = m.row ? `<small>المسجّل اليوم ${old} ${u}</small>` : "";
      const input = locked ? "" : `<label class="is-qty"><input type="text" inputmode="${scale(m) === 1 ? "numeric" : "decimal"}"
          autocomplete="off" dir="ltr" maxlength="16" aria-label="صرف ${esc(m.name)} · ${u}"
          data-issue="${id}" value="${esc(d?.text ?? old)}" placeholder="—"
          aria-invalid="${!!d && quantity(m,d.text) == null}"><span>${u}</span></label>`;
      return `<div class="is-row${d ? " is-dirty" : ""}">
        <div><b>${esc(m.name)}</b>${saved}
          ${m.carried > 0 ? `<small>خام مرحّل ${value(m,m.carried)} ${u}</small>` : ""}
          <button type="button" data-open="${id}">${m.row?.ready != null ? "سجل الإنتاج" : m.target ? "التفاصيل والعينة" : "التفاصيل"}</button>
        </div>${input}</div>`;
    }
    function reviewRow(id,d) {
      const m = items.get(id), conflict = stale(m,d);
      const q = m && quantity(m,d.text);
      const note = conflict ? "تغيّر السجل. استبعد المسودة وتحقق من الصنف مجددًا." :
        q == null ? (scale(m) === 1 ? "أدخل عددًا صحيحًا" : "أدخل كمية صحيحة حتى ثلاث منازل عشرية") : "";
      return `<div class="is-row is-check">
        <div><b>${esc(m?.name || d.name)}</b>
          ${m?.row ? `<small>المسجّل اليوم ${value(m,m.row.issued)} ${esc(unit(m))}</small>` : ""}
          <strong><bdi>${esc(conflict || q == null ? d.text : value(m,q))}</bdi> ${esc(unit(d))}</strong>
          ${note ? `<small class="is-error">${note}</small>` : ""}
        </div>
        <div class="is-fixes">
          ${conflict ? "" : `<button type="button" data-edit="${esc(id)}">تعديل</button>`}
          <button type="button" data-drop="${esc(id)}">استبعاد</button>
        </div></div>`;
    }
    function draw() {
      find("title").querySelector("strong").textContent = review ? "مراجعة الصرف" : "صرف المستودع";
      find("tools").hidden = review;
      find("hint").textContent = review ? "تُحفظ هذه الكميات كإجمالي اليوم لكل صنف. الاستبعاد يزيل التعديل من المسودة فقط." :
        "اكتب إجمالي ما سحبته اليوم لكل صنف، حتى لو تأخرت الفاتورة. اترك الباقي فارغًا.";
      find("frequent").setAttribute("aria-pressed",String(popular));
      error.textContent = "";
      const tokens = normalize(search.value).trim().split(/\s+/);
      if (review) {
        list.innerHTML = [...drafts].map(([id,d]) => reviewRow(id,d)).join("");
      } else if (popular || tokens[0]) {
        const matches = popular ? frequent : page.items.filter(m => tokens.every(t => names.get(m.id).includes(t)));
        list.innerHTML = matches.map(row).join("") || "<p>ما فيه نتائج. جرّب جزءًا من اسم الصنف.</p>";
      } else {
        list.innerHTML = groups.map(([name,rows],i) =>
          `<details class="is-group" data-group="${i}" ${opened.has(i) ? "open" : ""}>
            <summary><span>${esc(name)}</span><small></small></summary>
            <div>${opened.has(i) ? rows.map(row).join("") : ""}</div>
          </details>`).join("");
        list.querySelectorAll("details").forEach(el => {
          el.ontoggle = () => {
            const i = Number(el.dataset.group);
            if (el.open) {
              opened.add(i);
              const body = el.lastElementChild;
              if (!body.childElementCount) body.innerHTML = groups[i][1].map(row).join("");
            } else opened.delete(i);
          };
        });
      }
      status();
    }
    function top() { find("sheet").scrollIntoView({block:"start"}); }
    search.oninput = () => { popular = false; draw(); };
    find("frequent").onclick = () => { popular = !popular; search.value = ""; draw(); };
    list.oninput = e => {
      const field = e.target, m = items.get(field.dataset.issue);
      if (!m || !writable || busy || review) return;
      const text = field.value.trim();
      const issued = quantity(m,text);
      if (!text || issued === (m.row?.issued ?? 0)) drafts.delete(m.id);
      else drafts.set(m.id, {text,revision:revision(m),carried:m.carried,unit:m.unit,name:m.name});
      field.closest(".is-row").classList.toggle("is-dirty",drafts.has(m.id));
      field.setAttribute("aria-invalid",String(!!text && issued == null));
      persist();
      status();
    };
    list.onfocusin = e => { if (e.target.dataset.issue) e.target.select(); };
    list.onfocusout = e => {
      const m = items.get(e.target.dataset.issue);
      if (m?.row && !e.target.value.trim()) e.target.value = value(m,m.row.issued);
    };
    list.onclick = e => {
      const button = e.target.closest("button");
      if (!button || busy) return;
      const {drop,edit,open} = button.dataset;
      if (drop) {
        drafts.delete(drop);
        persist();
        review = !!drafts.size;
        draw();
      } else if (edit) {
        review = popular = false;
        search.value = "";
        opened.add(groups.findIndex(([,rows]) => rows.includes(items.get(edit))));
        draw();
        const field = [...list.querySelectorAll("[data-issue]")].find(el => el.dataset.issue === edit);
        field?.focus();
        field?.scrollIntoView({block:"center"});
      } else if (open) {
        if (drafts.has(open)) {
          review = true;
          draw();
          error.textContent = "اعتمد الصرف أولًا أو استبعد التعديل قبل فتح تفاصيل هذا الصنف.";
          top();
        } else onOpen(open);
      }
    };
    find("review").onclick = () => { if (drafts.size) { review = true; draw(); top(); } };
    find("back").onclick = () => { if (!busy) { review = false; draw(); top(); } };
    find("confirm").onclick = async () => {
      if (!review || busy || !writable || !drafts.size) return;
      const changes = [];
      for (const [id,d] of drafts) {
        const m = items.get(id);
        if (stale(m,d) || quantity(m,d.text) == null) return;
        changes.push({material_id:id, revision:d.revision, carried:d.carried, issued:quantity(m,d.text)});
      }
      busy = true;
      error.textContent = "";
      find("confirm").textContent = "جارٍ الحفظ…";
      host.querySelectorAll("button").forEach(b => b.disabled = true);
      try {
        await onSubmit(changes);
        drafts.clear();
        persist();
      } catch (err) {
        error.textContent = err.message || "تعذّر الاعتماد. راجع السجل وأعد المحاولة.";
      } finally {
        busy = false;
        if (list.isConnected) {
          find("confirm").textContent = "اعتماد الصرف";
          host.querySelectorAll("button").forEach(b => b.disabled = false);
          status();
        }
      }
    };
    draw();
  }
  return {mount};
})();
