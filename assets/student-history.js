const tabs = ["نظرة عامة", "الحضور", "التسميع", "النقاط"];
const sessions = ["recited", "homework", "notes", "recitation_due", "homework_progress"];
const fields = [...sessions, "attendance", "records", "score_edits"];

export function showHistory(student, options) {
  renderStudentHistory(document.getElementById("student-history"), student, options);
  document.getElementById("history-heading").textContent = "سجلّ " + student.name;
  document.getElementById("history-modal").showModal();
}

export function renderStudentHistory(root, student, {
  state, selected, iso, parse, format, start, plus, dayIndex, DAYS, ATTENDANCE,
  criteriaFor = () => [], dailyScore = () => undefined, displayedDays, scoreEditText = () => "", esc,
  evaluationEnabled = () => false, homeworkMarkup, progressLabels = {}, initialTab = 0,
  showPoints = true,
}) {
  const id = student.id;
  const get = (field, date) => state[field]?.[date]?.[id];
  const dates = [...new Set(fields.flatMap(field => Object.keys(state[field] || {})
    .filter(date => get(field, date) != null && !state.closed_days?.[date])))]
    .sort().reverse();
  const today = iso(new Date());
  const upcoming = dates.slice().reverse().find(d => d >= today && get("homework", d)
    && !get("homework_progress", d) && !get("recited", d));
  const lessons = dates.filter(d => sessions.some(f => get(f, d)));
  const weeks = showPoints ? [...new Set(dates.filter(d => ["attendance","records","score_edits"].some(f => get(f,d) != null))
    .map(d => iso(start(parse(d)))))].map(key => {
    const days = displayedDays(parse(key)).map(i => plus(parse(key), i)).filter(day => !state.closed_days?.[iso(day)]);
    const scores = days.map(day => dailyScore(day, id)).filter(v => v !== undefined);
    return {key, days, total: scores.length ? scores.reduce((a,b) => a+b,0) : null,
      max: days.reduce((n,day) => n + criteriaFor(day).length,0)};
  }) : [];
  const monthKey = d => d.slice(0,7);
  const months = [...new Set([monthKey(iso(selected)), ...dates.map(monthKey)])].sort().reverse();
  let month = monthKey(iso(selected));
  let tab = initialTab;
  let focusDay = "";
  const dateText = d => '<bdi>'+format(parse(d))+'</bdi>';
  const line = (label, value) => value ? `<div class="sh-line"><span>${label}</span><strong>${esc(value)}</strong></div>` : "";
  const empty = text => `<p class="muted">${text}</p>`;
  const next = upcoming ? `<div class="sh-next">المطلوب القادم · ${dateText(upcoming)}<strong>${esc(get("homework",upcoming))}</strong></div>` : "";
  const period = w => dateText(w.key)+" – "+dateText(iso(w.days.at(-1) || parse(w.key)));
  const points = w => w.total == null ? "لم يُقيّم" : `<bdi>${w.total} / ${w.max}</bdi>`;
  const meter = w => w.total == null || !w.max ? "" : `<progress max="${w.max}" value="${w.total}"></progress>`;
  const inMonth = d => monthKey(d) === month;
  function lessonCard(d) {
    const attendance = get("attendance", d);
    const recited = get("recited", d);
    const progress = get("homework_progress", d);
    const due = get("recitation_due", d);
    const status = ["absent", "excused"].includes(attendance)
      ? attendance : progress || (recited ? "done" : "recorded");
    const badge = ATTENDANCE[status] || progressLabels[status] ||
      (status === "done" ? "تم التسميع" : "جلسة مسجّلة");
    const badgeStyle = ["done", "absent", "excused"].includes(status) ? status : "recorded";
    return `<article class="sh-session">
      <div class="sh-session-header">
        <strong>${DAYS[dayIndex(parse(d))]} · ${dateText(d)}</strong>
        <span class="sh-session-badge sh-session-${badgeStyle}">${esc(badge)}</span>
      </div>
      ${line("ما تم تسميعه", recited || "غير مسجّل")}
      ${line("مطلوب الجلسة", get("homework", d) || "غير مسجّل")}
      ${line("المطلوب القادم", due && !state.closed_days?.[due] && get("homework", due))}
      ${line("ملاحظة", get("notes", d))}
    </article>`;
  }
  function detail(d) {
    const day = parse(d);
    const status = get("attendance",d);
    const bits = get("records",d);
    const score = dailyScore(day,id);
    const due = get("recitation_due",d);
    const required = get("homework",d);
    const missed = ["absent","excused"].includes(status);
    const items = criteriaFor(day);
    const marks = !missed && score !== undefined && Array.isArray(bits)
      ? items.map((name,i) => `<div>${bits[i] ? "✓" : "✕"} ${esc(name)}</div>`).join("") : "";
    return `<div class="history-day">
      <strong>${DAYS[dayIndex(day)]} · ${dateText(d)}</strong>
      ${line("الحضور", ATTENDANCE[status] || "غير مسجّل")}
      ${evaluationEnabled() && items.length ? line("النقاط", missed ? "لا ينطبق" : score == null ? "لم يُقيّم" : "\u2066"+score+" / "+items.length+"\u2069") : ""}
      ${marks}
      ${line("ما تم تسميعه", get("recited",d))}
      ${required ? (homeworkMarkup?.(d, student, required) ?? line("مطلوب الجلسة", required)) : line("الإنجاز",progressLabels[get("homework_progress",d)])}
      ${line("المطلوب القادم",due && !state.closed_days?.[due] && get("homework",due))}
      ${line("ملاحظة",get("notes",d))}
      ${line("آخر تعديل",scoreEditText(get("score_edits",d)))}</div>`;
  }
  function attendance() {
    const days = dates.filter(d => monthKey(d) === month);
    const counts = Object.keys(ATTENDANCE).map(k => days.filter(d => get("attendance",d) === k).length);
    const total = counts.reduce((a,b) => a+b,0);
    const pct = total ? Math.round(100*counts[0]/total) : 0;
    const stats = `<div class="sh-stats">${Object.entries(ATTENDANCE).map(([k,label],i) =>
      `<div class="sh-${k}"><b>${counts[i]}</b>${label}</div>`).join("")}</div>`;
    if (!tab) return `<div class="sh-over"><div class="sh-ring" style="--p:${pct}%"><b>${total ? pct+"%" : "—"}</b></div>${stats}</div>`;
    const first = parse(month+"-01");
    const length = new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
    if (!days.includes(focusDay)) focusDay = days.find(d => get("attendance",d)) || days[0];
    const cells = Array.from({length},(_,i) => {
      const d = iso(plus(first,i)), status = get("attendance",d);
      return `<button class="sh-${ATTENDANCE[status] ? status : "none"}" data-date="${d}" aria-label="${format(parse(d))} · ${ATTENDANCE[status] || "غير مسجّل"}" aria-pressed="${focusDay===d}" ${days.includes(d)?"":"disabled"}>${i+1}</button>`;
    });
    return stats+`<div class="sh-calendar">${DAYS.map(x=>"<small>"+x+"</small>").join("")}${"<span></span>".repeat(dayIndex(first))}${cells.join("")}</div>`+
      (focusDay ? detail(focusDay) : empty("لا توجد تسجيلات في هذا الشهر."));
  }
  function content() {
    if (tab === 3) {
      if (!evaluationEnabled()) return empty("نظام النقاط متوقف لهذه الحلقة.");
      return weeks.map((w,i) => `<details class="history-week" ${i===0?"open":""}><summary>${period(w)} · ${points(w)}${meter(w)}</summary>
        ${w.days.map(iso).filter(d => dates.includes(d)).map(d => detail(d)).join("")}</details>`).join("") || empty("لا توجد تقييمات بعد.");
    }
    const picker = `<label class="sh-month">الشهر<select data-history-month>${months.map(m=>`<option value="${m}" ${m===month?"selected":""}>${m.split("-").reverse().join("\\")}</option>`).join("")}</select></label>`;
    if (tab === 2) {
      const past = lessons.filter(d => inMonth(d) &&
        (d !== upcoming || sessions.some(f => f !== "homework" && get(f, d))));
      return next + picker + (past.map(lessonCard).join("") || empty("لا توجد جلسات تسميع في هذا الشهر."));
    }
    if (tab===1) return picker + attendance();
    const latest = weeks.find(w => w.total !== null && w.days.some(d => inMonth(iso(d)) && dailyScore(d, id) !== undefined));
    const heard = lessons.find(d => inMonth(d) && get("recited",d) && !["absent","excused"].includes(get("attendance",d)));
    return picker+attendance()+(latest ? `<div class="sh-score">آخر أسبوع مقيّم · ${period(latest)}<strong>${points(latest)} نقطة</strong>${meter(latest)}</div>` : "")+
      (heard ? line("آخر تسميع · "+dateText(heard),get("recited",heard)) : empty("لا يوجد تسميع مسجّل في هذا الشهر."))+
      (next || empty("لا يوجد مطلوب قادم مسجّل."));
  }
  function render() {
    root.innerHTML = `<div class="sh-tabs">${tabs.slice(0, showPoints ? 4 : 3).map((label,i)=>`<button data-tab="${i}" aria-pressed="${tab===i}">${label}</button>`).join("")}</div><div class="sh-content">${content()}</div>`;
  }
  root.onclick = e => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.tab) tab = Number(button.dataset.tab);
    else if (button.dataset.date) focusDay = button.dataset.date;
    else return;
    const key = button.dataset.tab ? "tab" : "date";
    render();
    root.querySelector(`[data-${key}="${button.dataset[key]}"]`)?.focus({preventScroll:true});
  };
  root.onchange = e => {
    if (!e.target.matches("[data-history-month]")) return;
    month = e.target.value;
    focusDay = "";
    render();
    root.querySelector("[data-history-month]").focus({preventScroll:true});
  };
  render();
}
