export function createReports({ $, iso, parse, plus, start, esc, apiFetch, saveExcelFile, notifyUser }) {
  const root = $("reports-page");
  const tabs = { overview: "نظرة عامة", attendance: "الحضور والغياب", recitation: "التسميع",
    compare: "مقارنة فترتين", student: "تقرير طالب", follow: "المتابعة", trend: "التطور الشهري", messages: "رسائل جاهزة" };
  let generation = 0, mode, circle;
  function clear() {
    generation++;
    circle = null;
    root.replaceChildren();
  }

  function open(state, selected) {
    if (circle === state.circle_id) return refresh();
    clear();
    circle = state.circle_id;
    mode = "overview";
    const students = state.students.filter(s => !s.archived);
    const archive = [...new Set(["records", "attendance", "recited"].flatMap(key =>
      Object.keys(state[key] || {}).filter(d => !state.closed_days?.[d] &&
        students.some(s => state[key][d]?.[s.id])).map(d => d.slice(0, 7))))].sort().reverse();
    const dateField = (id, label) => `<label>${label}<input id="rp-${id}" type="date" required></label>`;
    root.innerHTML = `<div class="rp-controls">
      <div class="rp-tabs">${Object.entries(tabs).map(([id, label]) =>
        `<button data-report="${id}">${label}</button>`).join("")}</div>
      <div class="rp-fields">
        <label>الفترة<select id="rp-period"><option value="month">شهر</option><option value="week">أسبوع</option>
          <option value="year">سنة</option><option value="custom">فترة مخصصة</option></select></label>
        <label id="rp-archive-label">أرشيف الحلقة<select id="rp-archive"><option value="">اختر شهرًا</option>
          ${archive.map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
        <label id="rp-month-label">الشهر<input id="rp-month" type="month" value="${iso(selected).slice(0,7)}"></label>
        <label id="rp-before-label" hidden>الشهر الأول<input type="month" id="rp-before"></label>
        <div class="rp-fields" id="rp-dates" hidden>${dateField("from","من")}${dateField("to","إلى")}</div>
        <div class="rp-fields" id="rp-old" hidden>${dateField("old_from","بداية الفترة الأولى")}${dateField("old_to","نهاية الفترة الأولى")}</div>
        <label id="rp-person" hidden>الطالب<select id="rp-student"></select></label>
        <label id="rp-target" hidden>هدف الفترة بالصفحات (اختياري)<input type="number" min="0.01" max="99999" step="0.01" id="rp-goal" placeholder="لهذا التقرير فقط"></label>
        <button id="rp-go" class="primary">عرض التقرير</button>
      </div></div>
      <div id="rp-output" aria-live="polite"></div>`;
    $("rp-student").replaceChildren(...students.map(s => new Option(s.name, s.id)));
    root.querySelectorAll("[data-report]").forEach(button => button.onclick = () => {
      mode = button.dataset.report;
      if (mode === "trend" && $("rp-period").value === "month") {
        $("rp-period").value = "year";
        return setDates();
      }
      refresh();
    });
    $("rp-go").onclick = refresh;
    $("rp-archive").onchange = () => {
      if (!$("rp-archive").value) return;
      $("rp-month").value = $("rp-archive").value;
      $("rp-period").value = "month";
      setDates();
    };
    const shift = (day, n) => new Date(day.getFullYear(), day.getMonth()+n, 1);
    function setDates() {
      const unit = $("rp-period").value;
      const base = $("rp-month").value ? parse($("rp-month").value+"-01") : selected;
      let a = base, b = plus(shift(base,1),-1), before = shift(base,-1);
      if (unit === "week") {
        a = start(selected); b = plus(a,6); before = plus(a,-7);
      } else if (unit === "year") {
        a = new Date(base.getFullYear(),0,1); b = plus(shift(a,12),-1); before = shift(a,-12);
      }
      $("rp-before").value = iso(before).slice(0,7);
      $("rp-from").value = iso(a); $("rp-to").value = iso(b);
      $("rp-old_from").value = iso(before); $("rp-old_to").value = iso(plus(a,-1));
      refresh();
    }
    $("rp-month").onchange = $("rp-period").onchange = () => {
      $("rp-archive").value = "";
      setDates();
    };
    $("rp-before").onchange = () => {
      const value = $("rp-before").value;
      $("rp-old_from").value = value && value+"-01";
      $("rp-old_to").value = value && iso(plus(shift(parse(value+"-01"),1),-1));
      refresh();
    };
    $("rp-student").onchange = () => { $("rp-goal").value = ""; refresh(); };
    $("rp-goal").onchange = refresh;
    for (const id of ["from","to","old_from","old_to"]) {
      $("rp-"+id).onchange = () => {
        const unit = $("rp-period").value;
        if (unit === "week" || unit === "year") {
          const input = $("rp-"+id);
          if (!input.value) return refresh();
          const d = parse(input.value), prefix = id.startsWith("old") ? "old_" : "";
          const a = unit === "week" ? start(d) : new Date(d.getFullYear(),0,1);
          $("rp-"+prefix+"from").value = iso(a);
          $("rp-"+prefix+"to").value = iso(unit === "week" ? plus(a,6) : plus(shift(a,12),-1));
          if (!prefix) {
            $("rp-old_from").value = iso(unit === "week" ? plus(a,-7) : shift(a,-12));
            $("rp-old_to").value = iso(plus(a,-1));
          }
        }
        refresh();
      };
    }
    setDates();
  }

  async function refresh() {
    const token = ++generation, output = $("rp-output");
    const compare = ["compare","follow"].includes(mode);
    const monthly = $("rp-period").value === "month";
    $("rp-month-label").hidden = !monthly;
    $("rp-month-label").firstChild.textContent = compare ? "الشهر الثاني" : "الشهر";
    $("rp-before-label").hidden = !monthly || !compare;
    $("rp-target").hidden = $("rp-person").hidden = mode !== "student";
    $("rp-dates").hidden = monthly;
    $("rp-old").hidden = monthly || !compare;
    root.querySelectorAll("[data-report]").forEach(b => b.setAttribute("aria-pressed", b.dataset.report === mode));
    const query = new URLSearchParams({report:mode, student:$("rp-student").value});
    if (mode === "student") query.set("goal", $("rp-goal").value);
    for (const key of ["from","to","old_from","old_to"]) query.set(key, $("rp-"+key).value);
    if (monthly && !$("rp-month").value) {
      output.textContent = "اختر الشهر."; return;
    }
    output.textContent = "جارٍ إعداد التقرير…";
    try {
      const res = await apiFetch("/api/state?"+query, {}, circle);
      const data = await res.json();
      if (token !== generation) return;
      if (!res.ok) throw new Error(data.error || "تعذّر عرض التقرير.");
      display(data, output, query);
    } catch (err) {
      if (token === generation) output.textContent = err.message || "تعذّر عرض التقرير.";
    }
  }

  function display(data, output, query) {
    const {summary:s, headers, rows, footer, colors, heading} = data;
    const fmt = n => n == null ? "—" : String(n);
    const percent = n => n == null ? "—" : n+"%";
    const metrics = [...(mode==="student" ? [] : [["الطلاب النشطون",s.students]]), [mode === "student" ? "أيام الطالب المسجّلة" : "أيام الدوام المسجّلة",s.days],
      ["نسبة الغياب",percent(s.absence)], [mode === "student" ? "أيام تسميع الطالب" : "أيام تسميع الحلقة", s.sessions],
      ["صفحات التسميع",s.pages],["متوسط التقييم",percent(s.evaluation)]];
    function row(cells) {
      return "<tr>"+cells.map((value,i) => {
        const sign = colors[i] && value != null ? value * colors[i] : 0;
        const style = sign > 0 ? "rp-good" : sign < 0 ? "rp-bad" : "";
        const suffix = headers[i].includes("%") && value != null ? "%" : "";
        const prefix = colors[i] && value > 0 ? "+" : "";
        return `<td class="${style}"><bdi>${prefix}${esc(fmt(value))}${suffix}</bdi></td>`;
      }).join("")+"</tr>";
    }
    const comparison = colors[3] != null;
    output.innerHTML = `<h2>${tabs[mode]}</h2><p class="muted">${esc(heading)}</p>
      <div class="rp-stats">${metrics.map(([label,n]) => `<div>${label}<strong><bdi>${fmt(n)}</bdi></strong></div>`).join("")}</div>
      ${comparison ? '<p>البطاقات للفترة الثانية. <b class="rp-good">الأخضر تحسّن</b> و<b class="rp-bad">الأحمر تراجع</b>. نقارن الغياب بالنقاط المئوية والتسميع بنسبة تغيّر الصفحات لكل يوم تسميع.</p>' : ""}
      ${s.unknown || s.priorUnknown ? '<p class="danger">بعض نصوص التسميع غير محددة. تظهر الصفحات المعروفة فقط، وتُترك الإجماليات والمعدلات غير المكتملة دون حساب.</p>' : ""}
      ${["overview","trend"].includes(mode) ? '<div id="rp-bars"></div>' : ""}
      ${rows.length ? `<div class="rp-table" tabindex="0"><table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(row).join("")}</tbody>${footer ? "<tfoot>"+row(footer)+"</tfoot>" : ""}</table></div>` :
      `<p>${mode==="follow" ? "لا توجد حالات متابعة مسجّلة لهذه المقارنة." : "لا توجد سجلات في الفترة المختارة."}</p>`}
      <p class="muted">يشمل الغياب الأعذار ويُحسب من أيام كل طالب المسجّلة. تُحسب الصفحات على أيام التسميع الفعلية للحلقة. السرد الكامل لجزء عمّ يُحسب 30 صفحة. تعني الشرطة أن البيانات لا تكفي للحساب.</p>
      <div class="rp-actions"><button class="primary" id="rp-excel">تنزيل Excel</button>
        <button id="rp-print">طباعة أو حفظ PDF</button><button id="rp-copy">نسخ للواتساب</button>
        <button id="rp-monthly" ${$("rp-period").value==="month" ? "" : "hidden"}>التقرير الشهري والنصوص</button></div>
      <div id="rp-editor" ${["messages","student"].includes(mode) ? "" : "hidden"}>
        <label>نص قابل للتعديل<textarea rows="10" id="rp-message"></textarea></label></div>`;
    if (mode === "trend") {
      const maxRate = Math.max(1,...rows.map(row => row[5]));
      $("rp-bars").innerHTML = "<strong>الصفحات لكل يوم تسميع</strong>" + rows.map(row =>
        `<label><bdi>${esc(row[0])}</bdi><progress max="${maxRate}" value="${row[5] ?? 0}"></progress><b>${fmt(row[5])}</b></label>`).join("");
    }
    if (mode === "overview") {
      const items = [["حفظ جديد",s.new],["مراجعة",s.review],["سرد",s.recital]];
      $("rp-bars").innerHTML = items.map(([label,n]) =>
        `<label>${label}<progress max="${Math.max(1,s.new+s.review+s.recital)}" value="${n}"></progress><b>${n}</b></label>`).join("");
    }
    const message = $("rp-message");
    message.value = ["السلام عليكم ورحمة الله وبركاته", mode === "student" ? "ولي الأمر الكريم،" : "أولياء الأمور الكرام،", mode === "messages" ? "*تقرير الحضور والتسميع*" : "*"+tabs[mode]+"*", heading,
      ...rows.map(cells => "*"+cells[0]+"* — "+cells.slice(1).map((v,i) => headers[i+1]+" "+fmt(v)).join("، ")),
      "بارك الله في أبنائنا ووفقهم لحفظ كتابه."].join("\n");
    $("rp-copy").onclick = async () => {
      $("rp-editor").hidden = false;
      try { await navigator.clipboard.writeText(message.value); notifyUser("تم نسخ التقرير."); }
      catch { message.select(); notifyUser("حدّد النص وانسخه يدويًا."); }
    };
    $("rp-print").onclick = () => window.print();
    $("rp-excel").onclick = () => saveExcelFile("?"+query, tabs[mode]+"_"+query.get("from")+".xlsx",circle)
      .catch(e => notifyUser(e.message,"error"));
    $("rp-monthly").onclick = () => {
      $("monthly-open").dataset.month = $("rp-month").value;
      $("monthly-open").click();
    };
  }
  return {open, clear};
}
