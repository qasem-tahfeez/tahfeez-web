import { createReports } from "./reports.js?v=1";
import { renderStudentHistory, showHistory } from "./student-history.js?v=4";
import { createRecitationView } from "./recitation.js?v=suggestion-1";
import { monthlyAyahCounts } from "./ayahs.js?v=plain-1";

const DAYS = [
  "السبت",
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
];
const DAILY = [
  "صلاة المغرب في المسجد",
  "الانتباه والمشاركة (القراءة)",
  "الأدب وترك الحديث الجانبي",
];
const RECITATION_ITEMS = [
  "صلاة المغرب في المسجد",
  "الأدب وترك الحديث الجانبي",
  "الالتزام بالمطلوب (الحفظ)",
  "جودة الحفظ",
];
let state = { students: [], records: {} };
const cardSaves = new Map();
let busy = false;
let undoChange, undoTimer;
sessionStorage.removeItem("tahfeez-auth");
const $ = (id) => document.getElementById(id);
const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const plus = (d, n) => {
  let x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const start = (d) => plus(d, -((d.getDay() + 1) % 7));
const dayIndex = (d) => (d.getDay() + 1) % 7;
const initial = () => new Date();
let selected = initial();
const format = (d) => iso(d).split("-").reverse().join("\\");
const inlineDate = (d) => `\u2066${format(d)}\u2069`;
function confirmAction({ title, message, accept, destructive = false }) {
  const dialog = $("confirmation");
  if (dialog.open) return Promise.resolve(false);
  $("confirmation-title").textContent = title;
  $("confirmation-message").textContent = message;
  $("confirmation-accept").textContent = accept;
  dialog.classList.toggle("destructive-confirmation", destructive);
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "accept"), { once: true });
    dialog.showModal();
  });
}

function error(message) {
  $("error").textContent = message;
  $("error").style.display = message ? "block" : "none";
  if (rosterTab) $("student-directory-message").textContent = message;
}

let recitation = false;
let rosterTab = false;
let reportsTab = false;
let adminOpen = false;
const adminTabs = ["accounts", "circles", "parent-access"];
const canReport = () => state.is_admin === true || state.can_reports === true;
const reports = createReports({ $, iso, parse, plus, start, esc, apiFetch, saveExcelFile, notifyUser });
let weekly = false,
  ready = false;
let pendingOnly = false;
let statusFilter = "";
let filterScope;
let noticeTimer;

function notifyUser(message, tone = "success") {
  const notice = $("notice");
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.dataset.tone = tone;
  notice.hidden = false;
  noticeTimer = setTimeout(() => notice.hidden = true, 2700);
}

function statusFor(id) {
  const attendance = attendanceFor(selected, id);
  if (!recitation) return attendance || "unknown";
  if (scoringBlocked(selected, id)) return "away";
  return state.homework_progress?.[iso(selected)]?.[id] || "unknown";
}

function filterStudents(active, enabled) {
  const scope = saveKey(iso(selected), recitation ? "recitation" : "attendance");
  const bar = $("quick-filters");
  if (scope !== filterScope || !enabled) {
    statusFilter = "";
    $("mobile-tools").setAttribute("aria-expanded", "false");
  }
  filterScope = scope;
  bar.hidden = !enabled;
  if (!enabled) return active;
  const labels = recitation
    ? {done:"تم التسميع", partial:"جزئي", weak:"حفظ ضعيف", missed:"لم يسمع", away:"غياب", unknown:"غير مسجّل"}
    : {...ATTENDANCE, unknown:"غير مسجّل"};
  const counts = new Map();
  for (const student of active) {
    const value = statusFor(student.id);
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  const groups = Object.entries(labels).map(([value, label]) => {
    const count = counts.get(value) || 0;
    return `<button data-state="${value}" aria-pressed="${statusFilter === value}">${label} <b>${count}</b></button>`;
  });
  bar.innerHTML = `<button aria-pressed="${!statusFilter}" data-state="">الكل <b>${active.length}</b></button>` + groups.join("");
  return active.filter(student => !statusFilter || statusFor(student.id) === statusFilter);
}

$("mobile-tools").onclick = ({ currentTarget }) => {
  const open = currentTarget.getAttribute("aria-expanded") === "true";
  currentTarget.setAttribute("aria-expanded", String(!open));
};

$("quick-filters").onclick = event => {
  const button = event.target.closest("button");
  if (!button || busy) return;
  statusFilter = statusFilter === button.dataset.state ? "" : button.dataset.state;
  pendingOnly = false;
  render();
};

function avatar(student) {
  const hue = [...student.id].reduce((n, char) => (n * 31 + char.codePointAt(0)) % 360, 0);
  return `<span class="avatar" aria-hidden="true" style="--hue:${hue}">${esc(student.name[0])}</span>`;
}
let editingNote = null;
let authorization = "";
function showLogin(message = "") {
  $("part-certificate").close();
  $("part-exams").close();
  statusFilter = "";
  $("notice").hidden = true;
  cardSaves.clear();
  recitationView.clear();
  clearUndo();
  $("day-tools").close();
  reportsTab = false;
  reports.clear();
  messageVersion++;
  messageDrafts.clear();
  $("recitation-share-actual").value = $("recitation-share-required").value = "";
  $("day-tools-body")?.replaceChildren();
  monthlyRequest = undefined;
  $("monthly-body").replaceChildren();
  $("monthly-message").value = "";
  ready = false;
  authorization = "";
  rosterTab = false;
  $("student-import-file").value = "";
  $("student-archive").open = false;
  showImportReview([], {});
  state = { students: [], records: {} };
  document
    .querySelectorAll("#app dialog[open]")
    .forEach((dialog) => dialog.close());
  closeSettings();
  $("app").hidden = true;
  $("login").hidden = false;
  $("login-error").textContent = message;
  $("login-password").value = "";
  $("login-user").focus();
  void refreshParentAccess();
}
async function apiFetch(path, options = {}, circle = state.circle_id) {
  const headers = { ...options.headers, "X-Tahfeez-Login": "form" };
  if (circle) headers["X-Tahfeez-Circle"] = circle;
  if (authorization) headers.Authorization = authorization;
  const response = await fetch(path, {
    ...options,
    headers,
    cache: "no-store",
    credentials: "omit",
  });
  if (response.status === 401) {
    const message = authorization
      ? "اسم المستخدم أو كلمة المرور غير صحيحة."
      : "";
    showLogin(message);
    throw new Error(message);
  }
  return response;
}
function activeDays(day) {
  const schedule = state.week_schedule || {};
  const saturday = iso(start(day));
  const latest = Object.keys(schedule)
    .filter((date) => date <= saturday)
    .sort()
    .pop();
  return schedule[latest] || [0, 1, 2, 3, 4];
}
function recitationDays(day) {
  const schedule = state.recitation_schedule || {};
  const saturday = iso(start(day));
  const effective = Object.keys(schedule)
    .filter((date) => date <= saturday)
    .sort()
    .at(-1);
  return (schedule[effective] || [2]).filter((offset) =>
    activeDays(day).includes(offset),
  );
}
const canManageCircle = () => state.can_manage_circle === true || state.is_admin === true;
const evaluationEnabled = () => state.evaluation_enabled !== false;
const isClosed = (day) => Boolean(state.closed_days?.[iso(day)]);
function recitationRecordSources() {
  return [state.notes, state.homework, state.recited, state.recitation_due];
}
function hasRecordedRecitation(date, sources) {
  return (
    (state.recitation_history?.[date] &&
      Object.keys(state.records[date] || {}).length) ||
    sources.some((source) => Object.keys(source?.[date] || {}).length)
  );
}
function recitationOffsets(saturday) {
  const scheduled = recitationDays(saturday);
  const sources = recitationRecordSources();
  return DAYS.map((_, offset) => offset).filter(
    (offset) =>
      !isClosed(plus(saturday, offset)) && (scheduled.includes(offset) ||
      hasRecordedRecitation(iso(plus(saturday, offset)), sources)),
  );
}
// Jump to schedule boundaries when an interval has no recitation days.
function previousRecitationDate(day) {
  const date = iso(day);
  const saturday = start(day);
  const weeks = new Set([iso(saturday), iso(plus(saturday, -7))]);
  for (const schedule of [state.recitation_schedule, state.week_schedule]) {
    for (const key of Object.keys(schedule || {})) {
      if (key <= date) weeks.add(iso(plus(parse(key), -7)));
    }
  }
  const sources = recitationRecordSources();
  const recorded = new Set(
    [...sources, state.recitation_history].flatMap((source) =>
      Object.keys(source || {}),
    ),
  );
  const dates = new Set(
    [...recorded].filter((candidate) =>
      hasRecordedRecitation(candidate, sources),
    ),
  );
  for (const key of weeks) {
    const week = parse(key);
    for (const offset of recitationDays(week))
      dates.add(iso(plus(week, offset)));
  }
  return [...dates]
    .filter((candidate) => candidate < date && !state.closed_days?.[candidate])
    .sort()
    .at(-1);
}
function nextRecitationDate(day) {
  const saturday = start(day);
  const first = iso(saturday);
  const weeks = new Set([first, iso(plus(saturday, 7))]);
  for (const schedule of [state.recitation_schedule, state.week_schedule]) {
    for (const key of Object.keys(schedule || {}))
      if (key > first) weeks.add(key);
  }
  for (const day of Object.keys(state.closed_days || {})) weeks.add(iso(plus(start(parse(day)), 7)));
  for (const key of [...weeks].sort()) {
    for (const offset of recitationDays(parse(key))) {
      const date = plus(parse(key), offset);
      if (iso(date) > iso(day) && !isClosed(date)) return date;
    }
  }
  return null;
}
// Keep recorded days accessible even after the schedule closes them.
function displayedDays(saturday) {
  const enabled = new Set(activeDays(saturday));
  const sources = [
    state.records,
    state.attendance,
    state.notes,
    state.score_edits,
    state.homework,
  ];
  return DAYS.map((_, offset) => offset).filter((offset) => {
    const key = iso(plus(saturday, offset));
    return (
      enabled.has(offset) ||
      sources.some((source) => Object.keys(source?.[key] || {}).length)
    );
  });
}
function nearestDisplayedDay(day) {
  const saturday = start(day);
  const offsets = displayedDays(saturday);
  const index = dayIndex(day);
  return plus(
    saturday,
    offsets.filter((offset) => offset <= index).pop() ?? offsets[0],
  );
}
function canEditDay(day) {
  return state.can_score && activeDays(day).includes(dayIndex(day));
}
function criteriaFor(day) {
  const key = iso(day);
  const schedule = state.criteria_schedule || {};
  const effective = Object.keys(schedule)
    .filter((start) => start <= key && dayIndex(parse(start)) === dayIndex(day))
    .sort()
    .pop();
  return (
    state.date_criteria?.[key] ||
    schedule[effective] ||
    (state.custom_criteria ? [] : recitationDays(day).includes(dayIndex(day)) ? RECITATION_ITEMS : DAILY)
  );
}
function record(date, id) {
  return state.records[iso(date)]?.[id] ?? null;
}
const ATTENDANCE = { present: "حاضر", absent: "غائب", excused: "بعذر" };
function attendanceFor(day, id) {
  return state.attendance?.[iso(day)]?.[id] || "";
}
function scoringBlocked(day, id) {
  return ["absent", "excused"].includes(attendanceFor(day, id));
}
function dailyScore(day, id) {
  if (!evaluationEnabled() || !criteriaFor(day).length) return undefined;
  if (scoringBlocked(day, id)) return 0;
  return record(day, id)?.reduce((sum, point) => sum + point, 0);
}
function scoreEditText(edit) {
  if (!edit) return "";
  const edited = new Date(edit.at);
  const time = new Intl.DateTimeFormat("en-GB", { timeStyle: "short" }).format(edited);
  return (
    (edit.kind === "clear" ? "ألغى التقييم: " : "آخر تعديل: ") +
    edit.by +
    " · " +
    format(edited) + " " + time
  );
}
function attendanceControl(day, student, editable) {
  const status = attendanceFor(day, student.id);
  if (!editable) return esc(ATTENDANCE[status] || "غير مسجل");
  return `<select class="attendance-select" data-attendance="${student.id}" aria-label="حضور ${esc(student.name)}">
    <option value="">غير مسجل</option>
    ${Object.entries(ATTENDANCE)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${status === value ? "selected" : ""}>${label}</option>`,
      )
      .join("")}
  </select><div class="attendance-buttons" role="group" aria-label="حضور ${esc(student.name)}">
    ${Object.entries(ATTENDANCE)
      .map(
        ([value, label]) =>
          `<button data-mark="${student.id}" data-value="${value}" aria-pressed="${status === value}">${label}</button>`,
      )
      .join("")}
  </div>`;
}
let historyRequest = 0;
async function openHistory(id) {
  const student = state.students.find((entry) => entry.id === id);
  if (!student) return;
  const request = ++historyRequest;
  const circle = state.circle_id;
  let historyState = state;
  let historyCriteria = criteriaFor;
  let historyScore = dailyScore;
  let historyDays = displayedDays;
  if (student.transfers?.length) {
    try {
      const response = await apiFetch("/api/state?student_history=" + encodeURIComponent(id), {}, circle);
      const history = await response.json();
      if (request !== historyRequest || !ready || state.circle_id !== circle) return;
      if (!response.ok) throw new Error(history.error || "تعذّر تحميل سجل الطالب.");
      const { criteria, ...records } = history;
      historyState = { ...state, closed_days: {} };
      for (const [field, dates] of Object.entries(records)) {
        historyState[field] = Object.fromEntries(Object.entries(dates).map(([day, value]) => [day, { [id]: value }]));
      }
      historyCriteria = day => criteria[iso(day)] ?? criteriaFor(day);
      historyDays = week => [...new Set([...displayedDays(week),
        ...Object.keys(criteria).map(parse).filter(day => iso(start(day)) === iso(week)).map(dayIndex),
      ])].sort((a, b) => a - b);
      historyScore = day => {
        const key = iso(day);
        const bits = historyState.records?.[key]?.[id];
        if (!historyCriteria(day).length) return undefined;
        if (["absent", "excused"].includes(historyState.attendance?.[key]?.[id])) return 0;
        return bits?.reduce((total, bit) => total + bit, 0);
      };
    } catch (failure) {
      if (request === historyRequest && ready) notifyUser(failure.message, "error");
      return;
    }
  }
  $("history-exams").onclick = () => {
    const current = state.students.find(entry => entry.id === id);
    if (current && state.circle_id === circle) openExams(current, circle);
  };
  showHistory(student, {
    state: historyState, selected, iso, parse, format, start, plus, dayIndex, DAYS, ATTENDANCE,
    criteriaFor: historyCriteria, dailyScore: historyScore, displayedDays: historyDays, scoreEditText, esc,
    evaluationEnabled: () => evaluationEnabled() || Boolean(student.transfers?.length),
    homeworkMarkup: student.transfers?.length ? undefined : recitationView.homeworkMarkup,
    progressLabels: recitationView.progressLabels,
    initialTab: recitation && !rosterTab ? 2 : 0,
  });
}
$("history-close").onclick = () => $("history-modal").close();
$("part-exam-close").onclick = () => $("part-exams").close();
$("part-exams").addEventListener("close", () => {
  $("part-exam-form").onsubmit = null;
  $("part-exam-list").replaceChildren();
});
$("part-certificate-close").onclick = () => $("part-certificate").close();
$("part-certificate").addEventListener("close", () => {
  $("part-certificate-detail").textContent = $("part-certificate-id").textContent = "";
});
$("part-certificate-print").onclick = () => window.print();

function openExams(student, circle) {
  const form = $("part-exam-form");
  const list = $("part-exam-list");
  const message = $("part-exam-message");
  const editable = Boolean(circle) && !student.archived && (state.is_admin || state.can_score);
  const renderExams = exams => {
    list.replaceChildren();
    if (!exams.length) list.textContent = "لا توجد اختبارات مسجّلة.";
    for (const exam of [...exams].sort((a, b) => b.date.localeCompare(a.date) || a.part - b.part)) {
      const row = document.createElement("article");
      const content = document.createElement("p");
      content.textContent = `الجزء ${exam.part} · ${format(parse(exam.date))} · ${exam.score}/100 · ${exam.passed ? "ناجح" : "لم يجتز"}`;
      row.append(content);
      if (exam.passed) {
        const certificate = document.createElement("button");
        certificate.type = "button";
        certificate.textContent = "عرض الشهادة";
        certificate.onclick = () => {
          $("part-certificate-detail").textContent =
            `اجتاز ${student.name} اختبار الجزء ${exam.part} بدرجة ${exam.score} من 100 بتاريخ ${format(parse(exam.date))}.`;
          $("part-certificate-id").textContent = `رقم السجل ${exam.id}`;
          $("part-certificate").showModal();
        };
        row.append(certificate);
      }
      list.append(row);
    }
  };
  form.reset();
  form.hidden = !editable;
  form.elements.date.value = iso(new Date());
  message.textContent = "";
  renderExams(student.part_exams ?? []);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!editable || !ready || busy || circle !== state.circle_id) return;
    const fields = new FormData(form);
    const saved = await act({
      action: "save_part_exam", id: student.id, date: fields.get("date"),
      part: Number(fields.get("part")), score: Number(fields.get("score")), minimum: Number(fields.get("minimum")),
    });
    if (!$("part-exams").open) return;
    if (saved) {
      renderExams(state.students.find(entry => entry.id === student.id)?.part_exams ?? []);
      message.textContent = "تم حفظ نتيجة الاختبار.";
    } else message.textContent = $("error").textContent || "تعذّر حفظ النتيجة.";
  };
  $("part-exams").showModal();
}
function saveKey(date, id) {
  return JSON.stringify([state.circle_id, date, id]);
}
function cardFeedback(entry, id) {
  if (!entry) return "";
  if (entry.phase === "saving") return "جارٍ الحفظ…";
  if (entry.phase === "saved") return "تم الحفظ ✓";
  return `تعذّر الحفظ <button type="button" data-retry="${id}">إعادة المحاولة</button>`;
}
// Keep retry tied to the exact circle, day and student that originated the edit.
function showCardFeedback(key, entry, payload) {
  cardSaves.set(key, entry);
  if (key !== saveKey(iso(selected), payload.id)) return;
  const label = document.getElementById("save-" + payload.id);
  if (label) label.innerHTML = cardFeedback(entry, payload.id);
}
function nextPendingStudent(id) {
  const roster = state.students.filter((student) => !student.archived);
  const index = roster.findIndex((student) => student.id === id);
  return (
    index < 0 ? roster : [...roster.slice(index + 1), ...roster.slice(0, index)]
  ).find(
    (student) =>
      !scoringBlocked(selected, student.id) &&
      record(selected, student.id) === null,
  );
}
function focusPendingStudent(id) {
  const next = nextPendingStudent(id);
  const card = next && document.getElementById("card-" + next.id);
  if (next && !card) jumpToMatch(next.id);
  else if (card) focusStudentCard(next.id);
}
function clearUndo() {
  clearTimeout(undoTimer);
  undoChange = null;
  $("undo-banner").hidden = true;
}
function offerUndo(change) {
  if (!change?.changes.length) return;
  clearUndo();
  undoChange = change;
  $("undo-banner").hidden = false;
  undoTimer = setTimeout(clearUndo, 15000);
}
$("undo-last").onclick = async () => {
  if (busy || !undoChange) return;
  const change = undoChange;
  if (await act({ action: "undo_update", ...change })) {
    clearUndo();
    $("status").textContent = "تم التراجع عن التعديل";
  }
};

function focusStudentCard(id) {
  const card = $((recitation ? "recitation-card-" : "card-") + id);
  if (!card) return;
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: "start" });
}

function recordedAbsences(students) {
  const dates = Object.keys(state.attendance || {})
    .filter(
      (date) =>
        date <= iso(selected) && Object.keys(state.attendance[date]).length,
    )
    .sort()
    .slice(-2);
  if (dates.length < 2) return [];
  return students.filter((student) =>
    dates.every((date) => state.attendance[date][student.id] === "absent"),
  );
}
function showHistoryFrom(dialog, id) {
  dialog.close();
  openHistory(id);
}

function monthlyRows(month) {
  const days = [
    ...new Set([
      ...Object.keys(state.records),
      ...Object.keys(state.attendance || {}),
    ]),
  ]
    .filter((date) => date.startsWith(month + "-"))
    .map(parse);
  return state.students.filter((student) => !student.archived).map((student) => {
    let points = 0,
      maximum = 0;
    const counts = { present: 0, absent: 0, excused: 0 };
    for (const day of days) {
      const status = attendanceFor(day, student.id);
      if (status) counts[status]++;
      const bits = record(day, student.id);
      if (bits && !scoringBlocked(day, student.id)) {
        points += dailyScore(day, student.id);
        maximum += criteriaFor(day).length;
      }
    }
    return { student, points, maximum, counts };
  });
}
const messageDrafts = new Map();
let messageVersion = 0;
let monthlyRequest;
function fetchMonthlyReport(month) {
  if (!monthlyRequest) {
    monthlyRequest = apiFetch("/api/state?month=" + month).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "تعذّر تجهيز التقرير.");
      return data;
    });
  }
  return monthlyRequest;
}
function renderMonthlyReport() {
  messageVersion++;
  monthlyRequest = undefined;
  messageDrafts.clear();
  $("monthly-editor").hidden = true;
  const month = $("report-month").value;
  $("report-month-display").textContent = month ? month.split("-").reverse().join("\\") : "—";
  const rows = month ? monthlyRows(month) : [];
  const recordedDays = Object.entries(state.attendance || {}).filter(([date, entries]) =>
    date.startsWith(month + "-") && !state.closed_days?.[date] &&
    rows.some(({student}) => ATTENDANCE[entries[student.id]])).length;
  const ayahs = monthlyAyahCounts(state.recitation_ranges, month);
  $("monthly-body").innerHTML = rows.length
    ? `<p>عدد أيام الحضور المسجّلة خلال الشهر: <b>${recordedDays}</b></p><div class="monthly-table" tabindex="0" aria-label="جدول التقرير الشهري"><table>
      <thead><tr><th>الطالب</th><th>حاضر</th><th>غائب</th><th>بعذر</th><th>النقاط</th><th>نسبة النقاط</th><th>نسبة الحضور</th><th>آيات حفظ جديد</th><th>آيات مراجعة</th><th>صفحات حفظ</th><th>صفحات مراجعة</th></tr></thead>
      <tbody>${rows
        .map(
          ({ student, points, maximum, counts }) =>
            `<tr><th scope="row"><button class="plain student-link" data-month-student="${student.id}">${esc(student.name)}</button></th>
        <td>${counts.present}</td><td>${counts.absent}</td><td>${counts.excused}</td>
        <td dir="ltr">${maximum ? points + " / " + maximum : "—"}</td><td>${maximum ? Math.round((100 * points) / maximum) + "%" : "—"}</td><td>${counts.present + counts.absent + counts.excused ? Math.round(100 * counts.present / (counts.present + counts.absent + counts.excused)) + "%" : "—"}</td>
        <td>${ayahs.get(student.id)?.new.size ?? "—"}</td><td>${ayahs.get(student.id)?.review.size ?? "—"}</td>
        <td data-page-student="${student.id}" data-page-kind="new">—</td>
        <td data-page-student="${student.id}" data-page-kind="review">—</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : '<p class="muted">لا يوجد طلاب لعرضهم لهذا الشهر.</p>';
  if (!rows.length) return;
  const request = fetchMonthlyReport(month);
  request.then((data) => {
    if (monthlyRequest !== request) return;
    for (const cell of $("monthly-body").querySelectorAll("[data-page-student]")) {
      cell.textContent = data.pages?.[cell.dataset.pageStudent]?.[cell.dataset.pageKind] ?? "—";
    }
  }).catch(() => {
    if (monthlyRequest === request) monthlyRequest = undefined;
  });
}
$("monthly-open").onclick = () => {
  if (!canReport()) return;
  $("report-month").value = $("monthly-open").dataset.month || iso(selected).slice(0, 7);
  delete $("monthly-open").dataset.month;
  $("monthly-export-error").textContent = "";
  renderMonthlyReport();
  $("monthly-report").showModal();
};
for (const button of document.querySelectorAll("[data-message]")) {
  button.onclick = async () => {
    if (!$("report-month").reportValidity()) return;
    const version = ++messageVersion;
    const kind = button.dataset.message;
    const field = $("monthly-message");
    if (!$("monthly-editor").hidden) messageDrafts.set(field.dataset.kind, field.value);
    try {
      if (!messageDrafts.has(kind)) {
        const data = await fetchMonthlyReport($("report-month").value);
        if (version !== messageVersion) return;
        if (typeof data[kind] !== "string") throw new Error(data.error || "تعذّر تجهيز التقرير.");
        for (const key of ["attendance", "recitation"]) {
          if (!messageDrafts.has(key)) messageDrafts.set(key, data[key]);
        }
      }
      field.dataset.kind = kind;
      field.value = messageDrafts.get(kind);
      $("monthly-editor").hidden = false;
      $("monthly-export-error").textContent = "";
      field.focus();
    } catch (error) {
      if (version === messageVersion) $("monthly-export-error").textContent = error.message;
    }
  };
}
$("copy-monthly").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("monthly-message").value);
    $("monthly-export-error").textContent = "تم نسخ النص.";
  } catch {
    $("monthly-message").select();
    $("monthly-export-error").textContent = "النص محدّد وجاهز للنسخ يدويًا.";
  }
};
$("monthly-close").onclick = () => $("monthly-report").close();
$("report-month").onchange = () => {
  $("monthly-export-error").textContent = "";
  renderMonthlyReport();
};
$("monthly-download").onclick = async () => {
  const input = $("report-month");
  if (!input.reportValidity()) return;
  const month = input.value;
  const circleId = state.circle_id;
  const circleName = state.circles[circleId].replace(/[<>:"/\\|?*]/g, "-");
  const button = $("monthly-download");
  button.disabled = true;
  $("monthly-export-error").textContent = "";
  try {
    await saveExcelFile(
      "?month=" + encodeURIComponent(month),
      `التقرير_الشهري_${circleName}_${month}.xlsx`,
      circleId,
    );
  } catch (failure) {
    if (!ready) $("monthly-report").close();
    else $("monthly-export-error").textContent = failure.message;
  } finally {
    button.disabled = false;
  }
};
$("monthly-body").onclick = (event) => {
  const id = event.target.closest("[data-month-student]")?.dataset.monthStudent;
  if (id) showHistoryFrom($("monthly-report"), id);
};

function normalStudentName(name) {
  return name
    .trim()
    .toLocaleLowerCase()
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670ـ]/g, "")
    .replace(/[أإآٱ]/g, "ا");
}
function updateStudentMatches() {
  const query = normalStudentName($("student-query").value);
  const results = $("student-matches");
  results.hidden = !query;
  if (!query) return;
  const matches = state.students.filter(
    (student) =>
      !student.archived && normalStudentName(student.name).includes(query),
  );
  results.innerHTML = matches.length
    ? matches
        .map(
          (student) =>
            `<button data-student-match="${student.id}">${esc(student.name)}</button>`,
        )
        .join("")
    : '<p class="muted">ما في طالب بهذا الاسم.</p>';
}
function jumpToMatch(id) {
  if (!id || busy) return;
  $("student-query").value = "";
  pendingOnly = false;
  statusFilter = "";
  render();
  focusStudentCard(id);
}
$("student-query").oninput = updateStudentMatches;
$("student-query").onkeydown = (event) => {
  if (event.key === "Enter")
    jumpToMatch(
      $("student-matches").querySelector("button")?.dataset.studentMatch,
    );
  if (event.key === "Escape") {
    $("student-query").value = "";
    updateStudentMatches();
  }
};
$("student-matches").onclick = (event) =>
  jumpToMatch(
    event.target.closest("[data-student-match]")?.dataset.studentMatch,
  );
function dayAttendanceText(day, students) {
  const namesFor = (status) => students
    .filter(({ id }) => attendanceFor(day, id) === status)
    .map(({ name }) => name);
  const present = namesFor("present").length;
  const absentees = [
    ...namesFor("absent"),
    ...namesFor("excused").map((name) => `${name} (مأذون)`),
  ];
  const [, month, date] = iso(day).split("-");
  return [
    `اليوم: ${DAYS[dayIndex(day)]} ${date}-${month}`,
    `الحضور: ${present}`,
    absentees.length ? `الغياب: ${absentees.length} :` : "الغياب: 0",
    ...(absentees.length ? [] : ["لا يوجد طلاب غائبون."]),
    ...absentees.map((name) => `- ${name}`),
  ].join("\n");
}

function openDayTools(batch) {
  if (!batch && !canReport()) return;
  const students = state.students.filter((student) => !student.archived);
  const date = iso(selected);
  const missingAttendance = students.filter(
    (student) => !attendanceFor(selected, student.id),
  );
  const missingScores = students.filter(
    (student) =>
      evaluationEnabled() && criteriaFor(selected).length && attendanceFor(selected, student.id) === "present" &&
      record(selected, student.id) === null,
  );
  const dialog = $("day-tools");
  $("day-tools-title").textContent =
    (batch ? "حضور جماعي" : "ملخّص اليوم") + " · " + inlineDate(selected);
  $("day-tools-error").textContent = "";
  const body = $("day-tools-body");
  const save = $("batch-present-save");
  const clear = $("batch-clear");
  const exportButton = $("day-summary-export");
  const exportEditor = $("day-summary-editor");
  exportEditor.hidden = true;
  const closed = isClosed(selected);
  const toggle = $("batch-day-closed");
  exportButton.hidden = batch || closed;
  toggle.hidden = !batch;
  clear.hidden = !batch || closed;
  save.hidden = !batch || closed || !students.length;
  if (batch) {
    toggle.textContent = closed ? "إعادة فتح اليوم" : "فش مركز اليوم";
    toggle.onclick = async () => {
      const confirmed = await confirmAction({
        title: closed ? "إعادة فتح اليوم" : "فش مركز اليوم",
        message: closed
          ? "ستظهر تسجيلات هذا اليوم مجددًا في السجل والتقارير."
          : "سيُستبعد هذا اليوم من الحضور والتقييم والتسميع لهذه الحلقة.",
        accept: closed ? "إعادة فتح اليوم" : "استبعاد اليوم",
        destructive: !closed,
      });
      if (confirmed && await act({ action: "set_day_closed", date, closed: !closed })) dialog.close();
    };
  }
  if (batch && closed) {
    body.innerHTML = "<p>فش مركز اليوم. تسجيلات هذا اليوم مستبعدة من السجل والتقارير.</p>";
    body.onchange = null;
  } else if (batch) {
    const previous = new Map(students.map(({ id }) => [id, attendanceFor(selected, id)]));
    body.innerHTML = students.length
      ? `<p>المحدّد حاضر، وغير المحدّد غائب، حتى لو كان مسجّلًا بعذر.</p>
         <label class="day-tool-choice"><input type="checkbox" id="present-select-all"> تحديد الكل</label>
         <div class="day-tool-list">${students.map(({ id, name }) =>
           `<label class="day-tool-choice"><input type="checkbox" name="batch-present" value="${esc(id)}" ${previous.get(id) === "present" ? "checked" : ""}>${esc(name)}</label>`
         ).join("")}</div>`
      : "<p>لا يوجد طلاب في الحلقة.</p>";
    const choices = [...body.querySelectorAll('[name="batch-present"]')];
    const all = $("present-select-all");
    if (all) {
      all.onchange = () => choices.forEach(choice => { choice.checked = all.checked; });
      body.onchange = () => {
        const count = choices.filter(choice => choice.checked).length;
        all.checked = count === choices.length;
        all.indeterminate = count > 0 && count < choices.length;
      };
      body.onchange();
    }
    const recorded = [...previous].filter(([, status]) => status);
    clear.disabled = !recorded.length;
    clear.onclick = async () => {
      const confirmed = await confirmAction({
        title: "إزالة تسجيل اليوم",
        message: `سيُزال تسجيل الحضور لـ ${recorded.length} طالب بتاريخ ${format(parse(date))}. تبقى النقاط والتسميع محفوظين.`,
        accept: "إزالة الحضور",
        destructive: true,
      });
      if (!confirmed) return;
      const entries = recorded.map(([id, before]) => ({ id, before, after: "" }));
      if (await act({ action: "save_attendance_batch", date, entries })) dialog.close();
    };
    save.onclick = async () => {
      const entries = choices.map(({ value: id, checked }) => ({
        id, before: previous.get(id), after: checked ? "present" : "absent",
      })).filter(({ before, after }) => before !== after || after === "absent");
      if (!entries.length || await act({ action: "save_attendance_batch", date, entries }))
        dialog.close();
    };
  } else {
    const counts = Object.entries(ATTENDANCE)
      .map(
        ([value, label]) =>
          `<span>${label} <strong>${students.filter((student) => attendanceFor(selected, student.id) === value).length}</strong></span>`,
      )
      .join("");
    body.innerHTML = `<div class="day-counts">${counts}</div>
      <div class="day-tool-list">${reviewGroup("حضور غير مسجّل", missingAttendance)}
      ${reviewGroup("حاضر وباقي تقييمه", missingScores)}</div>`;
    if (!closed) {
      const field = $("day-summary-text");
      const copyStatus = $("day-summary-copy-status");
      field.value = dayAttendanceText(selected, students);
      copyStatus.textContent = "";
      exportButton.onclick = () => {
        exportEditor.hidden = false;
        field.focus();
      };
    }
    const repeated = recordedAbsences(students);
    if (repeated.length) {
      body.insertAdjacentHTML(
        "beforeend",
        `<section class="absence-alert"><h3>غاب في آخر يومين سُجّل فيهما الحضور</h3>
        ${repeated.map((student) => `<button data-absence-student="${student.id}">${esc(student.name)}</button>`).join("")}</section>`,
      );
      body
        .querySelectorAll("[data-absence-student]")
        .forEach(
          (button) =>
            (button.onclick = () =>
              showHistoryFrom(dialog, button.dataset.absenceStudent)),
        );
    }
    body.querySelectorAll("[data-review]").forEach(
      (button) =>
        (button.onclick = () => {
          dialog.close();
          pendingOnly = false;
          statusFilter = "";
          render();
          focusStudentCard(button.dataset.review);
        }),
    );
  }
  dialog.showModal();
}
function reviewGroup(title, students) {
  return `<section class="day-review-group"><h3>${title} (${students.length})</h3>
    ${students.map((student) => `<button data-review="${student.id}">${esc(student.name)}</button>`).join("")}</section>`;
}
$("day-tools-close").onclick = () => $("day-tools").close();
$("attendance-batch").onclick = () => openDayTools(true);
$("day-review").onclick = () => openDayTools(false);
$("day-summary-copy").onclick = async () => {
  const field = $("day-summary-text");
  const status = $("day-summary-copy-status");
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent = "تم نسخ النص.";
  } catch {
    field.focus();
    field.select();
    status.textContent = "يمكنك نسخ النص المحدد.";
  }
};

// Keep edits serialized and render only after the server confirms the save.
async function act(payload) {
  if (busy || !ready) return;
  busy = true;
  const key = [
    "save_record",
    "clear_record",
    "save_attendance",
    "save_homework_progress",
    "save_recitation_entry",
  ].includes(payload.action)
    ? saveKey(payload.date, payload.id)
    : null;
  const batch =
    payload.action === "save_recitation_entries"
      ? payload.entries.map((entry) => ({ ...entry, date: payload.date }))
      : [];
  if (key) showCardFeedback(key, { phase: "saving" }, payload);
  for (const entry of batch)
    showCardFeedback(saveKey(entry.date, entry.id), { phase: "saving" }, entry);
  document
    .querySelectorAll(
      "button, [data-attendance], [data-homework-progress], .recitation-form input",
    )
    .forEach((b) => (b.disabled = true));
  $("status").textContent = "جارٍ الحفظ…";
  error("");
  $("message").textContent = "";
  try {
    const response = await apiFetch("/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تعذر الحفظ");
    state = data;
    if (payload.action === "save_recitation_entry")
      recitationView.confirmSave(key);
    if (key) cardSaves.set(key, { phase: "saved" });
    for (const entry of batch) {
      const entryKey = saveKey(entry.date, entry.id);
      recitationView.confirmSave(entryKey);
      cardSaves.set(entryKey, { phase: "saved" });
    }
    if (payload.action === "save_homework_progress" && payload.status === "partial") statusFilter = "";
    offerUndo(data.batch_result?.undo);
    if (!data.batch_result?.undo && $("undo-banner").hidden) notifyUser("تم الحفظ ✓");
    render();
    $("status").textContent = "تم الحفظ";
    return data;
  } catch (e) {
    if (key && ready)
      showCardFeedback(key, { phase: "failed", payload }, payload);
    if (ready) {
      for (const entry of batch) {
        const entryKey = saveKey(entry.date, entry.id);
        cardSaves.delete(entryKey);
        const label = $("save-" + entry.id);
        if (label) label.textContent = "تعديلات غير محفوظة";
      }
    }
    if ($("day-tools").open) $("day-tools-error").textContent = e.message;
    else if ($("note-modal").open) $("note-error").textContent = e.message;
    else if (!$("modal").hidden) $("message").textContent = e.message;
    else error(e.message);
    $("status").textContent = "لم يُحفظ التغيير";
    if (ready) notifyUser(e.message, "error");
  } finally {
    busy = false;
    document
      .querySelectorAll(
        "button:not([data-score-blocked]), [data-attendance], [data-homework-progress], .recitation-form input",
      )
      .forEach((b) => (b.disabled = false));
    recitationView.refreshSaveAll();
  }
}
function emptyRosterMarkup() {
  return canManageCircle()
    ? '<div class="empty"><div class="row" style="color:var(--green);margin-bottom:10px"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 21v-2a6 5 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7m1 4q4 1 3 6"/></svg></div><h2>ابدأ بإضافة أول طالب</h2><p class="muted">أضف الطلاب إلى الحلقة عشان تبدأ تسجيل الحضور.</p><button class="primary" data-open-student-settings><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg> إعدادات الطلاب</button></div>'
    : '<div class="empty">لا يوجد طلاب في هذا السجل.</div>';
}

function renderDailyTable({
  students,
  items,
  editable,
  dayOpen,
  hasStudents,
  empty,
}) {
  const visible = students;
  const scoring = evaluationEnabled() && items.length > 0;
  const pending = new Set(
    students
      .filter(
        (student) =>
          !scoringBlocked(selected, student.id) &&
          record(selected, student.id) === null,
      )
      .map((student) => student.id),
  );
  $("daily").innerHTML = visible.length
    ? `<table><thead><tr><th>اسم الطالب</th>${items.map((item) => "<th>" + esc(item) + "</th>").join("")}<th>الحضور</th>${scoring ? "<th>النقاط</th>" : ""}<th></th></tr></thead><tbody>${visible
        .map((st) => {
          const blocked = scoringBlocked(selected, st.id);
          const bits = blocked ? null : record(selected, st.id);
          const score = dailyScore(selected, st.id);
          const name = esc(st.name);
          const edit = scoreEditText(
            state.score_edits?.[iso(selected)]?.[st.id],
          );
          const hideCriteria =
            blocked || (!attendanceFor(selected, st.id) && !bits && editable);
          return `<tr data-state="${attendanceFor(selected, st.id)}" id="card-${st.id}" tabindex="-1" aria-label="${name}" class="${hideCriteria ? "fold-criteria" : ""}"><td><div class="name row">${avatar(st)}<button class="plain student-link" data-history="${st.id}">${name}</button></div></td>
 ${items.map((item, j) => `<td class="criterion"><button class="check ${bits?.[j] ? "checked" : ""}" data-id="${st.id}" data-index="${j}" ${blocked || !editable ? "disabled data-score-blocked" : ""} aria-disabled="${blocked || !editable}" aria-label="${name}، ${esc(item)}" aria-pressed="${!!bits?.[j]}"><span aria-hidden="true">${bits?.[j] ? "✓" : '<span class="mobile">○</span>'}</span><span class="mobile">${esc(item)}</span></button></td>`).join("")}
 <td class="attendance-cell"><small class="mobile">الحضور</small>${attendanceControl(selected, st, editable)}</td>
 ${scoring ? `<td class="total">${score !== undefined ? `<span class="score" dir="ltr">${score} / ${items.length}</span>` : "<small>لم يُقيّم</small>"}<small class="card-save" id="save-${st.id}" role="status">${cardFeedback(cardSaves.get(saveKey(iso(selected), st.id)), st.id)}</small></td>` : ""}
 <td class="actions"><div class="card-tools">
 ${scoring && editable && !hideCriteria ? `<button data-full="${st.id}">النقاط كاملة</button>` : ""}
 ${scoring && editable && (pending.size > 1 || (pending.size === 1 && !pending.has(st.id))) ? `<button data-next="${st.id}">التالي غير المقيّم</button>` : ""}
 </div>
 ${scoring && editable && !blocked ? (bits ? `<button class="plain" data-clear="${st.id}">إلغاء التقييم</button>` : `<button class="plain" data-zero="${st.id}">تسجيل صفر</button>`) : ""}
 ${scoring && edit ? `<small class="edit-summary">${esc(edit)}</small>` : ""}</td></tr>`;
        })
        .join("")}</tbody></table>`
    : hasStudents
      ? `<div class="empty">${statusFilter ? "لا يوجد طلاب بهذه الحالة." : "لا يوجد طلاب بانتظار التقييم لهذا اليوم."}</div>`
      : empty;
  $("daily").onclick = (event) => {
    const button = event.target.closest("button");
    if (!button || busy || !editable) return;
    const { mark, value, full, next, retry } = button.dataset;
    const date = iso(selected);
    if (next) focusPendingStudent(next);
    if (mark) act({ action: "save_attendance", id: mark, date, status: value });
    if (full && !scoringBlocked(selected, full)) {
      act({
        action: "save_record",
        id: full,
        date,
        bits: Array(items.length).fill(1),
      });
    }
    if (retry) {
      const entry = cardSaves.get(saveKey(date, retry));
      if (entry?.phase === "failed") act(entry.payload);
    }
  };
  document.querySelectorAll(".check").forEach(
    (b) =>
      (b.onclick = () => {
        if (!editable || scoringBlocked(selected, b.dataset.id)) return;
        const st = record(selected, b.dataset.id);
        const next = st ? [...st] : Array(items.length).fill(0);
        next[Number(b.dataset.index)] = next[Number(b.dataset.index)] ? 0 : 1;
        act({
          action: "save_record",
          date: iso(selected),
          id: b.dataset.id,
          bits: next,
        });
      }),
  );
  document.querySelectorAll("[data-zero]").forEach(
    (b) =>
      (b.onclick = () =>
        act({
          action: "save_record",
          date: iso(selected),
          id: b.dataset.zero,
          bits: Array(items.length).fill(0),
        })),
  );
  document.querySelectorAll("[data-clear]").forEach(
    (b) =>
      (b.onclick = () =>
        act({
          action: "clear_record",
          date: iso(selected),
          id: b.dataset.clear,
        })),
  );
  document.querySelectorAll("[data-attendance]").forEach((select) => {
    select.onchange = async () => {
      const id = select.dataset.attendance;
      if (
        !(await act({
          action: "save_attendance",
          date: iso(selected),
          id,
          status: select.value,
        }))
      ) {
        select.value = attendanceFor(selected, id);
      }
    };
  });
}

document.addEventListener("click", event => {
  for (const menu of document.querySelectorAll(".student-menu[open]")) {
    if (!menu.contains(event.target) || event.target.closest("button")) menu.open = false;
  }
});
function renderRoster() {
  const active = state.students.filter((student) => !student.archived);
  const archived = state.students.filter((student) => student.archived);
  $("roster-counts").textContent = `نشطون ${active.length} · مؤرشفون ${archived.length}`;
  $("roster").innerHTML = active.map((student) => `
    <div class="row between">
      <button class="plain student-link" data-history="${student.id}">${avatar(student)}${esc(student.name)}</button>
      <details class="student-menu"><summary aria-label="إجراءات ${esc(student.name)}">⋮</summary><span class="student-tools">
        <button type="button" data-profile="${student.id}">البيانات</button>
        <button class="plain" type="button" data-archive="${student.id}">أرشفة</button>
      </span></details>
    </div>`).join("") || '<p class="muted">لا يوجد طلاب نشطون.</p>';
  $("student-archive").hidden = !archived.length;
  $("student-archive-count").textContent = `(${archived.length})`;
  $("archived-roster").innerHTML = archived.map((student) => `
    <div class="row between">
      <span class="row">${avatar(student)}${esc(student.name)}</span>
      <details class="student-menu"><summary aria-label="إجراءات ${esc(student.name)}">⋮</summary><span class="student-tools">
        <button type="button" data-profile="${student.id}">البيانات</button>
        <button class="plain" type="button" data-restore="${student.id}">استعادة</button>
        <button class="plain danger" type="button" data-delete="${student.id}">حذف نهائي</button>
      </span></details>
    </div>`).join("");
  $("students-page").querySelectorAll("[data-profile]").forEach((button) => {
    button.onclick = () => openStudentProfile(button.dataset.profile);
  });
  document.querySelectorAll("[data-archive]").forEach((button) => {
    button.onclick = () =>
      act({ action: "archive_student", id: button.dataset.archive });
  });
  document.querySelectorAll("[data-restore]").forEach((button) => {
    button.onclick = () =>
      act({ action: "restore_student", id: button.dataset.restore });
  });
  document.querySelectorAll("[data-delete]").forEach((button) => {
    button.onclick = () => {
      const student = state.students.find(
        (entry) => entry.id === button.dataset.delete,
      );
      confirmAction({
        title: "حذف الطالب نهائيًا",
        message: `سيُحذف ${student.name} مع جميع تقييماته وملاحظاته.`,
        accept: "حذف نهائي",
        destructive: true,
      }).then((confirmed) => {
        if (confirmed) act({ action: "delete_student", id: student.id });
      });
    };
  });
}

function weeklyRows(saturday, offsets) {
  const rows = state.students
    .filter((student) => !student.archived)
    .map((st) => {
      const scores = offsets.map(
        (i) => dailyScore(plus(saturday, i), st.id) ?? null,
      );
      return {
        id: st.id,
        name: st.name,
        scores,
        total: scores.reduce((a, b) => a + (b || 0), 0),
        evaluated: scores.some((v) => v !== null),
      };
    })
    .sort(
      (a, b) =>
        Number(b.evaluated) - Number(a.evaluated) ||
        b.total - a.total ||
        a.name.localeCompare(b.name, "ar"),
    );
  // Tied totals share the previous rank, including any skipped places.
  let last = null,
    rank = 0;
  rows.forEach((row, i) => {
    if (!row.evaluated) return;
    if (row.total !== last) rank = i + 1;
    row.rank = rank;
    last = row.total;
  });

  return rows;
}

function renderWeeklyTable(saturday, offsets, empty) {
  const rows = weeklyRows(saturday, offsets);
  const previous = plus(saturday, -7);
  const past = weeklyRows(previous, displayedDays(previous).filter(i => !isClosed(plus(previous, i))));
  const ranks = new Map(past.map(row => [row.id, row.rank]));
  const max = offsets.reduce((sum, i) => sum + criteriaFor(plus(saturday,i)).length, 0);
  const podium = [1, 2, 3].map(rank => {
    const leaders = rows.filter(row => row.rank === rank && row.total > 0);
    if (!leaders.length) return "";
    return `<div><strong>${["🥇","🥈","🥉"][rank-1]} ${leaders[0].total} نقطة</strong>${leaders.map(row => `<span>${esc(row.name)}</span>`).join("")}</div>`;
  }).join("");
  function movement(row) {
    const prior = ranks.get(row.id);
    if (!prior || !row.rank || prior === row.rank) return "";
    return `<small title="مقارنة بالأسبوع الماضي">${prior > row.rank ? "↑" : "↓"} ${Math.abs(prior-row.rank)}</small>`;
  }
  $("weekly").innerHTML = rows.length
    ? `${podium ? `<div class="podium">${podium}</div>` : '<p class="muted">لا توجد نقاط مكتسبة هذا الأسبوع.</p>'}<table><thead><tr><th>اسم الطالب</th><th>الترتيب</th><th>المجموع</th>${offsets.map((i) => "<th>" + DAYS[i] + "</th>").join("")}</tr></thead><tbody>${rows.map((r) => `<tr><td><button class="plain student-link" data-history="${r.id}">${esc(r.name)}</button></td><td><b class="rank ${r.rank === 1 ? "gold" : ""}">${r.rank ?? "—"}</b> ${movement(r)}</td><td>${r.evaluated && max ? `<bdi>${r.total} / ${max}</bdi><progress max="${max}" value="${r.total}"></progress>` : "—"}</td>${r.scores.map((v) => "<td>" + (v ?? "—") + "</td>").join("")}</tr>`).join("")}</tbody></table>`
    : empty;
}

// Bind the empty-roster shortcut without exposing a module function on window.
document.querySelector(".panel").addEventListener("click", (event) => {
  if (event.target.closest("[data-open-student-settings]")) openRoster();
  if (event.target.closest("[data-open-circle-settings]")) openSettings("circles");
  if (event.target.closest("[data-open-evaluation-settings]")) openSettings("evaluation");
});

function render() {
  const s = start(selected);
  const evaluationOffsets = displayedDays(s);
  const offsets = recitation ? recitationOffsets(s) : evaluationOffsets;
  const emptyRecitation = recitation && !offsets.length;
  if (recitation && offsets.length && !offsets.includes(dayIndex(selected))) {
    selected = plus(
      s,
      offsets.filter((offset) => offset < dayIndex(selected)).at(-1) ??
        offsets[0],
    );
  }
  if (!recitation) selected = nearestDisplayedDay(selected);
  const end = plus(s, evaluationOffsets.at(-1));
  const idx = dayIndex(selected),
    items = evaluationEnabled() ? criteriaFor(selected) : [];
  const scoredDay = evaluationEnabled() && items.length > 0;
  const isRecitation = recitationDays(selected).includes(idx);
  const dayOpen =
    activeDays(selected).includes(idx) && (!recitation || isRecitation);
  const closed = isClosed(selected);
  const editable = canEditDay(selected) && dayOpen && !closed;
  const active = state.students.filter((student) => !student.archived);
  $("active-circle").replaceChildren(
    ...Object.entries(state.circles).map(([id, name]) => new Option(name, id)),
  );
  $("active-circle").value = state.circle_id;
  $("settings").hidden = !canManageCircle();
  $("adminTab").hidden = state.can_administer !== true;
  $("logout").hidden = !authorization;
  if (!canReport()) reportsTab = false;
  $("download").hidden = !canReport();
  updateNavigation();
  $("reports-page").hidden = !reportsTab;
  $("students-page").hidden = !rosterTab;
  $("tracker-week").hidden = $("tracker-content").hidden = rosterTab || reportsTab;
  if (reportsTab) {
    $("title").textContent = "تقارير الحلقة";
    $("hint").textContent = "";
    $("days").hidden = true;
    reports.open(state, selected);
    return;
  }
  reports.clear();
  if (rosterTab) {
    const onboarding = state.needs_onboarding === true;
    $("student-directory-onboarding").hidden = !onboarding;
    $("student-import").hidden = onboarding || state.is_admin !== true;
    for (const id of ["add-form", "student-batch", "download-student-data", "roster"]) {
      $(id).hidden = onboarding;
    }
    $("download-student-data").hidden = onboarding || !canReport();
    $("title").textContent = "الطلاب";
    $("hint").textContent = "";
    $("days").hidden = true;
    renderRoster();
    $("roster").querySelectorAll("[data-history]").forEach((button) => {
      button.onclick = () => openHistory(button.dataset.history);
    });
    return;
  }
  const eligible = active.filter(
    (student) => !scoringBlocked(selected, student.id),
  );
  const done = eligible.filter(
    (student) => record(selected, student.id) !== null,
  ).length;
  const filtered = filterStudents(active, !weekly && !closed && !emptyRecitation && active.length > 0);
  const visible =
    scoredDay && pendingOnly && dayOpen
      ? eligible.filter((student) => record(selected, student.id) === null)
      : filtered;
  $("first-pending").hidden =
    !scoredDay || weekly || recitation || !pendingOnly || !editable || !visible.length;
  $("first-pending").onclick = () => focusPendingStudent(null);
  $("student-search").hidden = weekly || closed || emptyRecitation || !active.length;
  updateStudentMatches();
  $("recitation-export").hidden = !canReport() || !recitation || emptyRecitation;
  $("recitation-save-all").hidden = !recitation || !editable || !active.length;
  recitationView.refreshSaveAll();
  $("monthly-open").hidden = !canReport() || recitation;
  const mobileTools = $("mobile-tools");
  mobileTools.hidden = weekly || closed || emptyRecitation || !active.length;
  const filtering = Boolean(statusFilter || (pendingOnly && scoredDay && !recitation));
  mobileTools.querySelector("span").textContent = filtering
    ? "تصفية مفعّلة"
    : recitation || !canReport() ? "الفلاتر" : "تقارير وفلاتر";
  mobileTools.classList.toggle("filtering", filtering);
  $("attendance-batch").hidden =
    weekly || recitation || !canEditDay(selected) || !dayOpen;
  $("day-review").hidden = !canReport() || weekly || recitation || closed || !active.length;
  $("pending-only").hidden = !scoredDay || weekly || recitation || !dayOpen;
  $("pending-only").setAttribute("aria-pressed", pendingOnly);
  $("week-date").value = iso(selected);
  $("range").textContent = format(s) + " – " + format(end);
  $("title").textContent = weekly
    ? "الترتيب الأسبوعي"
    : recitation
      ? "التسميع (الحفظ)"
      : evaluationEnabled() ? "تقييم الطلاب" : "سجل حضور وغياب";
  $("today-tab-label").textContent = evaluationEnabled() ? "التقييم اليومي" : "سجل حضور وغياب";
  $("days").hidden = weekly || emptyRecitation;
  $("daily").hidden = weekly || recitation || closed;
  $("recitation-entries").hidden = !recitation || emptyRecitation;
  $("recitation-empty").hidden = !emptyRecitation;
  $("weekly").hidden = !weekly;
  $("heading").textContent = weekly
    ? "نتائج الأسبوع"
    : closed
      ? "فش مركز اليوم"
      : recitation
      ? emptyRecitation
        ? "التسميع لهذا الأسبوع"
        : "تسميع " + inlineDate(selected)
      : DAYS[idx] + " · " + inlineDate(selected) +
        (isRecitation ? " · تسميع" : "") +
        (scoredDay ? " · " + items.length + " نقاط" : "");
  $("progress").hidden = !scoredDay || recitation || closed;
  $("progress").innerHTML = weekly
    ? `المجموع من ${offsets.filter(i => !isClosed(plus(s, i))).reduce((sum, i) => sum + criteriaFor(plus(s, i)).length, 0)} نقطة`
    : `تم تقييم ${done} من ${eligible.length}<span class="progress"><i style="width:${eligible.length ? (100 * done) / eligible.length : 0}%"></i></span>`;
  $("hint").textContent = recitation
    ? ""
    : weekly
      ? "الشرطة تعني أن التقييم لم يُسجّل"
      : dayOpen
        ? scoredDay ? "كل علامة صح تساوي نقطة" : "سجّل حالة حضور كل طالب."
        : "هذا اليوم مغلق للتسجيل، والسجل السابق متاح للعرض.";
  $("days").style.setProperty("--day-count", offsets.length);
  $("days").innerHTML = offsets
    .map(
      (i) =>
        `<button class="day ${idx === i ? "active" : ""}" aria-pressed="${idx === i}" data-date="${iso(plus(s, i))}">${DAYS[i]}<b>${plus(s, i).getDate()}</b></button>`,
    )
    .join("");
  document.querySelectorAll(".day").forEach(
    (b) =>
      (b.onclick = () => {
        selected = parse(b.dataset.date);
        render();
      }),
  );
  const empty = emptyRosterMarkup();
  const guide = $("welcome-guide");
  const onboarding = state.needs_onboarding;
  $("filters").hidden = onboarding;
  guide.hidden = !onboarding && active.length > 0 && !(weekly && !evaluationEnabled());
  guide.innerHTML = onboarding
    ? '<h2>أهلًا بك في سجلّ التحفيظ</h2><p>أنشئ حلقة وأضف طلابًا إليها للبدء.</p><button class="primary" data-open-circle-settings>إنشاء حلقة</button>'
    : !active.length ? empty : '<h2>نظام النقاط متوقف</h2>' + (canManageCircle() ? '<button data-open-evaluation-settings>إعداد نظام النقاط</button>' : '');
  if (onboarding || !active.length || (weekly && !evaluationEnabled())) {
    $("repeated-homework").hidden = true;
    $("daily").hidden = $("weekly").hidden = $("recitation-entries").hidden = $("recitation-empty").hidden = true;
    return;
  }
  if (recitation) {
    $("daily").replaceChildren();
    recitationView.render(
      emptyRecitation ? [] : filtered,
      editable,
      statusFilter ? '<div class="empty">لا يوجد طلاب بهذه الحالة.</div>' : empty,
    );
  } else {
    $("repeated-homework").hidden = true;
    $("recitation-entries").replaceChildren();
    renderDailyTable({
      students: visible,
      items,
      editable,
      dayOpen,
      hasStudents: active.length > 0,
      empty,
    });
  }
  if (weekly) renderWeeklyTable(s, evaluationOffsets.filter(i => !isClosed(plus(s, i))), empty);
  document.querySelectorAll("[data-history]").forEach((button) => {
    button.onclick = () => openHistory(button.dataset.history);
  });
}
function updateNavigation() {
  const settingsOpen = !$("modal").hidden;
  const inTracker = !settingsOpen && !rosterTab && !reportsTab;
  $("reportsTab").setAttribute("aria-pressed", !settingsOpen && reportsTab);
  $("settings").setAttribute("aria-pressed", settingsOpen && !adminOpen);
  $("adminTab").setAttribute("aria-pressed", settingsOpen && adminOpen);
  $("studentsTab").setAttribute("aria-pressed", !settingsOpen && rosterTab);
  $("todayTab").setAttribute("aria-pressed", inTracker && !weekly && !recitation);
  $("weekTab").setAttribute("aria-pressed", inTracker && weekly);
  $("recitationTab").setAttribute("aria-pressed", inTracker && recitation);
}

function closeSettings() {
  $("modal").hidden = true;
  adminOpen = false;
  updateNavigation();
  $("tracker-page").hidden = false;
}
function showSettingsTab(tab) {
  const panels = {
    appearance: "appearance-settings",
    evaluation: "evaluation-form",
    criteria: "criteria-form",
    circles: "circle-form",
    accounts: "account-form",
    weekdays: "weekdays-form",
    "recitation-settings": "recitation-settings-form",
    "recitation-tools": "recitation-tools-form",
    "parent-access": "parent-access-form",
  };
  for (const [name, panel] of Object.entries(panels)) {
    $(name + "-tab").hidden = adminTabs.includes(name) !== adminOpen ||
      (name === "criteria" && !evaluationEnabled());
    $(panel).hidden = name !== tab;
    $(name + "-tab").setAttribute("aria-pressed", name === tab);
  }
  $("message").textContent = "";
}
function loadCircleEditor() {
  const select = $("circle-edit");
  const id = select.value;
  select.replaceChildren(
    new Option("حلقة جديدة", ""),
    ...Object.entries(state.circles).map(
      ([key, name]) => new Option(name, key),
    ),
  );
  select.value = id;
  $("circle-name").value = state.circles[id] || "";
}
function loadAccountEditor() {
  const select = $("account-edit");
  const username = select.value;
  select.replaceChildren(
    new Option("مستخدم جديد", ""),
    ...state.accounts.map(
      (account) => new Option(account.username, account.username),
    ),
  );
  select.value = username;
  const account = state.accounts.find((entry) => entry.username === username);
  $("account-username").value = username;
  $("account-username").readOnly = !!account;
  $("account-password").value = "";
  $("account-password").required = !account;
  $("account-password-label").textContent = account
    ? "كلمة مرور جديدة (اختياري)"
    : "كلمة المرور";
  $("account-enabled").checked = account?.enabled ?? true;
  $("account-can-reports").checked = account?.can_reports ?? true;
  $("account-can-score").checked = account?.can_score ?? false;
  const choices = Object.entries(state.circles).map(([id, name]) => {
    const label = document.createElement("label");
    label.className = "row repeat";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = id;
    checkbox.checked = account
      ? account.circles.includes(id)
      : id === state.circle_id;
    label.append(checkbox, document.createTextNode(name));
    return label;
  });
  $("account-circles").replaceChildren(...choices);
}
$("circle-edit").onchange = loadCircleEditor;
$("account-edit").onchange = loadAccountEditor;
$("circle-form").onsubmit = async (event) => {
  event.preventDefault();
  const id = $("circle-edit").value || undefined;
  const name = $("circle-name").value.trim();
  const saved = await act({ action: "save_circle", id, name });
  if (saved) {
    if (saved.batch_result?.circle_id) {
      try {
        await loadState(saved.batch_result.circle_id);
        openRoster();
      } catch (failure) {
        $("message").textContent = failure.message;
        return;
      }
    }
    loadCircleEditor();
    loadAccountEditor();
    $("message").textContent = "تم حفظ الحلقة.";
  }
};
$("account-form").onsubmit = async (event) => {
  event.preventDefault();
  const username = $("account-username").value.trim();
  const password = $("account-password").value;
  $("account-password").value = "";
  const circles = Array.from(
    $("account-circles").querySelectorAll("input:checked"),
    (input) => input.value,
  );
  if (
    await act({
      action: "save_user",
      username,
      password,
      circles,
      create: !$("account-edit").value,
      enabled: $("account-enabled").checked,
      can_reports: $("account-can-reports").checked,
      can_score: $("account-can-score").checked,
    })
  ) {
    loadAccountEditor();
    $("account-edit").value = username.toLowerCase();
    loadAccountEditor();
    $("message").textContent = "تم حفظ المستخدم.";
  }
};
function appendCriterion(label = "") {
  const fields = $("criteria-fields");
  if (fields.childElementCount >= 20) {
    $("message").textContent = "الحد الأعلى 20 بندًا لليوم.";
    return;
  }
  const row = document.createElement("div");
  row.className = "criterion-editor-row";
  const caption = document.createElement("label");
  const input = document.createElement("input");
  input.id = "criterion-" + (fields.childElementCount + 1);
  caption.htmlFor = input.id;
  caption.textContent = "البند " + (fields.childElementCount + 1);
  input.value = label;
  input.maxLength = 100;
  input.required = !state.custom_criteria;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "إزالة البند";
  remove.onclick = () => {
    row.remove();
    [...fields.children].forEach((entry, index) => {
      const label = entry.querySelector("label");
      const field = entry.querySelector("input");
      field.id = label.htmlFor = "criterion-" + (index + 1);
      label.textContent = "البند " + (index + 1);
    });
  };
  row.append(caption, input, remove);
  fields.append(row);
  return input;
}
function loadCriteriaEditor() {
  $("criteria-fields").replaceChildren();
  criteriaFor(parse($("criteria-day").value)).forEach((label) =>
    appendCriterion(label),
  );
  if (!$("criteria-fields").children.length) appendCriterion();
  $("message").textContent = "";
}
function loadWeekdayEditor() {
  const saturday = start(selected);
  const current = activeDays(saturday);
  const choices = DAYS.map((name, offset) => {
    const label = document.createElement("label");
    label.className = "row repeat";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = offset;
    checkbox.checked = current.includes(offset);
    label.append(checkbox, document.createTextNode(name));
    return label;
  });
  $("weekday-choices").replaceChildren(...choices);
}
function loadCriteriaDates() {
  const saturday = start(selected);
  const dayOptions = activeDays(saturday).map((index) => {
    const day = plus(saturday, index);
    return new Option(DAYS[index] + " · " + format(day), iso(day));
  });
  $("criteria-day").replaceChildren(...dayOptions);
  if (activeDays(selected).includes(dayIndex(selected)))
    $("criteria-day").value = iso(selected);
  loadCriteriaEditor();
}
function openSettings(tab = "evaluation") {
  if (!ready || busy || !canManageCircle()) return;
  const admin = adminTabs.includes(tab);
  if (admin && state.can_administer !== true) return;
  adminOpen = admin;
  $("modalTitle").textContent = admin ? "الإدارة" : "إعدادات · " + (state.circles[state.circle_id] || "");
  $("evaluation-enabled").checked = evaluationEnabled();
  $("criteria-tab").hidden = !evaluationEnabled();
  loadCriteriaDates();
  loadWeekdayEditor();
  loadRecitationEditor();
  loadRecitationTools();
  if (admin) {
    loadCircleEditor();
    loadAccountEditor();
    $("parent-access-enabled").checked = state.parent_access_enabled === true;
  }
  showSettingsTab(tab);
  $("tracker-page").hidden = true;
  $("modal").hidden = false;
  updateNavigation();
  $("modalTitle").setAttribute("tabindex", "-1");
  $("modalTitle").focus();
  window.scrollTo(0, 0);
}
function loadRecitationEditor() {
  const days = recitationDays(selected);
  $("recitation-choices").innerHTML = activeDays(selected)
    .map(
      (offset) => `<label class="row repeat">
    <input type="checkbox" value="${offset}" ${days.includes(offset) ? "checked" : ""}> ${DAYS[offset]}
  </label>`,
    )
    .join("");
}
$("recitation-settings-tab").onclick = () =>
  showSettingsTab("recitation-settings");
$("recitation-settings-form").onsubmit = async (event) => {
  event.preventDefault();
  const days = Array.from(
    $("recitation-choices").querySelectorAll("input:checked"),
    (input) => Number(input.value),
  );
  if (
    await act({
      action: "save_recitation_days",
      date: iso(start(selected)),
      days,
    })
  ) {
    loadRecitationEditor();
    loadCriteriaDates();
    $("message").textContent = "تم حفظ أيام التسميع.";
  }
};
function loadRecitationTools() {
  for (const input of $("recitation-tools-form").querySelectorAll("input[type=checkbox]")) {
    input.checked = state.recitation_tools?.[input.name] !== false;
  }
}
$("recitation-tools-tab").onclick = () => showSettingsTab("recitation-tools");
$("recitation-tools-form").onsubmit = async (event) => {
  event.preventDefault();
  const options = Object.fromEntries(Array.from(
    event.currentTarget.querySelectorAll("input[type=checkbox]"),
    (input) => [input.name, input.checked],
  ));
  if (await act({ action: "save_recitation_tools", options })) {
    loadRecitationTools();
    $("message").textContent = "تم حفظ أدوات التسميع.";
  }
};
$("weekdays-tab").onclick = () => showSettingsTab("weekdays");
$("weekdays-form").onsubmit = async (event) => {
  event.preventDefault();
  const days = Array.from(
    $("weekday-choices").querySelectorAll("input:checked"),
    (input) => Number(input.value),
  );
  if (
    await act({ action: "save_weekdays", date: iso(start(selected)), days })
  ) {
    loadCriteriaDates();
    loadWeekdayEditor();
    loadRecitationEditor();
    $("message").textContent = "تم حفظ أيام الحضور.";
  }
};
$("close").onclick = closeSettings;
$("appearance-tab").onclick = () => showSettingsTab("appearance");
$("evaluation-tab").onclick = () => showSettingsTab("evaluation");
$("evaluation-form").onsubmit = async (event) => {
  event.preventDefault();
  if (await act({ action: "set_evaluation_enabled", enabled: $("evaluation-enabled").checked })) {
    $("criteria-tab").hidden = !evaluationEnabled();
    $("evaluation-enabled").checked = evaluationEnabled();
    if (evaluationEnabled()) {
      loadCriteriaDates();
      showSettingsTab("criteria");
    }
    $("message").textContent = "تم حفظ إعداد نظام النقاط.";
  }
};
$("settings").onclick = () => openSettings();
$("adminTab").onclick = () => openSettings("accounts");
$("appearance-settings").addEventListener("change", event => {
  if (event.target.name === "density" && ready) render();
});
$("criteria-tab").onclick = () => showSettingsTab("criteria");
$("circles-tab").onclick = () => showSettingsTab("circles");
$("accounts-tab").onclick = () => showSettingsTab("accounts");
$("parent-access-tab").onclick = () => showSettingsTab("parent-access");
$("parent-access-form").onsubmit = async (event) => {
  event.preventDefault();
  if (state.can_administer !== true) return;
  await act({ action: "set_parent_access", enabled: $("parent-access-enabled").checked });
  $("parent-access-enabled").checked = state.parent_access_enabled === true;
};
$("criteria-day").onchange = loadCriteriaEditor;
$("criteria-add").onclick = () => appendCriterion()?.focus();
$("criteria-form").onsubmit = async (event) => {
  event.preventDefault();
  const date = $("criteria-day").value;
  const labels = Array.from(
    $("criteria-fields").querySelectorAll("input"),
    (input) => input.value.trim(),
  ).filter(Boolean);
  if (
    await act({
      action: "set_criteria",
      date,
      labels,
      repeat: $("criteria-repeat").checked,
    })
  ) {
    selected = parse(date);
    render();
    loadCriteriaEditor();
    $("message").textContent = "تم حفظ البنود.";
  }
};
$("weekTab").onclick = () => {
  reportsTab = false;
  closeSettings();
  rosterTab = false;
  recitation = false;
  weekly = true;
  render();
};
$("recitationTab").onclick = () => {
  reportsTab = false;
  closeSettings();
  rosterTab = false;
  recitation = true;
  weekly = pendingOnly = false;
  render();
};
$("todayTab").onclick = () => {
  reportsTab = false;
  closeSettings();
  rosterTab = false;
  recitation = false;
  weekly = false;
  render();
};
function openRoster() {
  if (!ready || busy) return;
  closeSettings();
  $("student-directory-message").textContent = "";
  reportsTab = false;
  rosterTab = true;
  render();
}
$("studentsTab").onclick = openRoster;
$("reportsTab").onclick = () => {
  if (!ready || busy) return;
  if (!canReport()) return notifyUser("قريبًا - غير متاح حاليًا", "info");
  closeSettings();
  rosterTab = false;
  reportsTab = true;
  render();
};
$("student-directory-create-circle").onclick = () => openSettings("circles");

function showImportReview(rows, selected) {
  const section = $("student-import-review");
  section.replaceChildren();
  section.hidden = rows.length === 0;
  if (!rows.length) return;
  const help = document.createElement("p");
  help.textContent = "حدّد الطالب المقابل لكل صف، أو اختر إضافة طالب جديد.";
  section.append(help);
  for (const { row, full_name, suggested } of rows) {
    const label = document.createElement("label");
    label.textContent = `الصف ${row} · ${full_name}`;
    const select = document.createElement("select");
    select.dataset.importRow = row;
    select.required = true;
    select.add(new Option("اختر الطالب", ""));
    select.add(new Option("إضافة طالب جديد", "new"));
    const students = state.students.filter((student) => !student.archived)
      .sort((first, second) =>
        Number(suggested.includes(second.id)) - Number(suggested.includes(first.id)));
    for (const student of students) {
      const hint = suggested.includes(student.id) ? " · اسم قريب" : "";
      select.add(new Option(student.name + hint, student.id));
    }
    select.value = selected[row] || "";
    label.append(select);
    section.append(label);
  }
}
$("student-import-file").onchange = () => showImportReview([], {});

$("student-import-form").onsubmit = async (event) => {
  event.preventDefault();
  if (busy || !ready || state.is_admin !== true) return;
  const input = $("student-import-file");
  const file = input.files[0];
  if (!file || file.size > 300000) {
    error("اختر ملف XLSX لا يتجاوز 300 كيلوبايت.");
    return;
  }
  const circle = state.circle_id;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let text = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    if (!ready || circle !== state.circle_id) return;
    const overrides = Object.fromEntries(
      Array.from($("student-import-review").querySelectorAll("select"), (select) =>
        [select.dataset.importRow, select.value]),
    );
    const payload = { action: "import_student_profiles", workbook: btoa(text), overrides };
    const response = await act({ ...payload, preview: true });
    if (!response) return;
    const summary = response.batch_result;
    if (summary.ambiguous_rows.length) {
      showImportReview(summary.review, overrides);
      error("راجع مطابقة الأسماء قبل الحفظ.");
      return;
    }
    const skipped = summary.skipped_archived
      ? ` تم تخطّي ${summary.skipped_archived} طالب مؤرشف.`
      : "";
    if (!summary.matched && !summary.new_students) {
      $("student-directory-message").textContent = skipped.trim();
      return;
    }
    const confirmed = await confirmAction({
      title: "استيراد بيانات الطلاب",
      message: `الحلقة: ${state.circles[circle]}. تحديث ${summary.matched} طالب وإضافة ${summary.new_students} طالب. سيُستبدل محتوى حقول البيانات المستوردة.${skipped}`,
      accept: "حفظ البيانات",
    });
    if (!confirmed || circle !== state.circle_id) return;
    const saved = await act(payload);
    if (saved?.batch_result?.ambiguous_rows.length) {
      showImportReview(saved.batch_result.review, overrides);
      error("تغيّرت مطابقة الأسماء. عاين الملف مرة ثانية.");
    } else if (saved) {
      input.value = "";
      showImportReview([], {});
      $("student-directory-message").textContent =
        `تم استيراد بيانات ${saved.batch_result.saved_profiles} طالب.${skipped}`;
    }
  } catch (failure) {
    if (ready) error(failure.message || "تعذّر استيراد الملف.");
  }
};

const profileDialog = $("student-profile-dialog");
const profileForm = $("student-profile-form");
const transferForm = $("student-transfer-form");
let profileRequest = 0;
let profileContext;
profileDialog.addEventListener("close", () => {
  profileRequest++;
  profileContext = undefined;
  profileForm.reset();
  transferForm.reset();
});
$("student-profile-close").onclick = () => profileDialog.close();

async function openStudentProfile(id) {
  if (busy || !ready) return;
  const student = state.students.find((entry) => entry.id === id);
  if (!student) return;
  const circle = state.circle_id;
  const request = ++profileRequest;
  const message = $("student-profile-message");
  const save = profileForm.querySelector("button[type=submit]");
  profileContext = undefined;
  profileForm.reset();
  transferForm.hidden = true;
  $("student-transfer-log").replaceChildren(...(student.transfers ?? []).map(transfer => {
    const row = document.createElement("li");
    row.textContent = `${format(parse(transfer.date))} · من ${transfer.from} إلى ${transfer.to}`;
    return row;
  }));
  save.disabled = true;
  message.textContent = "جارٍ تحميل البيانات…";
  $("student-profile-title").textContent = student.name;
  profileDialog.showModal();
  try {
    const response = await apiFetch("/api/state?student_profile=" + encodeURIComponent(id), {}, circle);
    const data = await response.json();
    if (request !== profileRequest || !profileDialog.open) return;
    if (!response.ok) throw new Error(data.error || "تعذّر تحميل بيانات الطالب.");
    for (const field of profileForm.querySelectorAll("input[name]")) {
      field.value = data.profile[field.name] ?? "";
    }
    profileContext = { id, circle };
    const destinations = Object.entries(state.circles).filter(([key]) => key !== circle);
    $("student-transfer-circle").replaceChildren(new Option("اختر الحلقة الجديدة", ""),
      ...destinations.map(([key, name]) => new Option(name, key)));
    transferForm.hidden = state.is_admin !== true || student.archived || !destinations.length;
    message.textContent = "";
    save.disabled = false;
  } catch (failure) {
    if (request === profileRequest && profileDialog.open) {
      message.textContent = failure.message || "تعذّر تحميل بيانات الطالب.";
    }
  }
}
profileForm.onsubmit = async (event) => {
  event.preventDefault();
  if (!profileContext || profileContext.circle !== state.circle_id || busy) return;
  const save = profileForm.querySelector("button[type=submit]");
  const profile = Object.fromEntries(new FormData(profileForm));
  save.disabled = true;
  try {
    if (await act({ action: "save_student_profile", id: profileContext.id, profile })) {
      profileDialog.close();
      $("student-directory-message").textContent = "تم حفظ بيانات الطالب.";
    } else if (profileDialog.open) {
      $("student-profile-message").textContent =
        $("student-directory-message").textContent || "تعذّر حفظ بيانات الطالب.";
    }
  } finally {
    save.disabled = false;
  }
};
transferForm.onsubmit = async (event) => {
  event.preventDefault();
  if (!profileContext || profileContext.circle !== state.circle_id || busy) return;
  const { id, circle } = profileContext;
  const choice = $("student-transfer-circle");
  const destination = choice.value;
  if (!destination) return;
  if (!await confirmAction({
    title: "نقل الطالب",
    message: `ينتقل الطالب وسجلّه إلى «${choice.selectedOptions[0].textContent}».`,
    accept: "نقل الطالب",
  })) return;
  if (await act({ action: "transfer_student", id, source: circle, destination })) {
    profileDialog.close();
    $("student-directory-message").textContent = "تم نقل الطالب وسجلّه.";
  } else {
    $("student-profile-message").textContent = $("student-directory-message").textContent || "تعذّر نقل الطالب.";
  }
};
$("download-student-data").onclick = async (event) => {
  const button = event.currentTarget;
  const circle = state.circle_id;
  button.disabled = true;
  try {
    await saveExcelFile("?export=students", "سجل_الطلاب.xlsx", circle);
  } catch (failure) {
    if (ready && circle === state.circle_id) error(failure.message);
  } finally {
    button.disabled = false;
  }
};
$("now").onclick = () => {
  selected = initial();
  weekly = false;
  render();
};
$("add-form").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("student-name").value.trim();
  if (name && (await act({ action: "add_student", name }))) {
    $("student-name").value = "";
    $("student-name").focus();
  }
};
$("batch-form").onsubmit = async (event) => {
  event.preventDefault();
  if (busy) return;
  const input = $("batch-names");
  const names = input.value
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean);
  $("batch-result").textContent = "";
  $("message").textContent = "";
  if (!names.length || names.length > 100) {
    $("batch-result").textContent = "أدخل من 1 إلى 100 اسم.";
    return;
  }
  input.readOnly = true;
  try {
    const response = await act({ action: "add_students", names });
    if (response) {
      const { added, skipped } = response.batch_result;
      input.value = "";
      $("batch-result").textContent =
        `تمت إضافة ${added}. الأسماء المكررة التي تم تخطّيها: ${skipped}.`;
    }
  } finally {
    input.readOnly = false;
  }
};
// Escape names and other stored text before inserting them into HTML.
function esc(v) {
  return String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
$("week-date").onchange = (e) => {
  if (!e.target.value) return;
  const date = parse(e.target.value);
  selected = date;
  render();
};
$("prev-week").onclick = () => {
  selected = plus(selected, -7);
  render();
};
$("next-week").onclick = () => {
  selected = plus(selected, 7);
  render();
};
$("pending-only").onclick = () => {
  statusFilter = "";
  pendingOnly = !pendingOnly;
  render();
};
function openNote(id) {
  const date = iso(selected);
  const student = state.students.find((entry) => entry.id === id);
  editingNote = { id, date };
  const note = state.notes?.[date]?.[id] || "";
  $("note-student").textContent = student.name + " · " + inlineDate(selected);
  $("note-text").value = note;
  $("note-remove").hidden = !note;
  $("note-error").textContent = "";
  $("note-modal").showModal();
  $("note-text").focus();
}
async function saveNote(note) {
  $("note-error").textContent = "";
  if (await act({ action: "save_note", ...editingNote, note }))
    $("note-modal").close();
}
$("note-close").onclick = () => $("note-modal").close();
$("note-form").onsubmit = (event) => {
  event.preventDefault();
  saveNote($("note-text").value);
};
$("note-remove").onclick = () => saveNote("");
$("download").onclick = () => {
  if (!canReport()) return;
  $("export-range").textContent = $("range").textContent;
  $("export-error").textContent = "";
  $("export-modal").showModal();
};
$("export-close").onclick = () => $("export-modal").close();
async function saveExcelFile(query, filename, circle = state.circle_id) {
  const response = await apiFetch("/api/download" + query, {}, circle);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "تعذر تنزيل الملف");
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function downloadExcel(onlySelected) {
  const week = onlySelected ? iso(start(selected)) : "";
  const controls = [$("export-week"), $("export-all")];
  controls.forEach((control) => (control.disabled = true));
  $("export-error").textContent = "";
  try {
    await saveExcelFile(
      week ? "?week=" + week : "",
      week ? `تقييم_أسبوع_${week}.xlsx` : "تقييم_الطلاب.xlsx",
    );
    $("export-modal").close();
  } catch (failure) {
    if (!ready) $("export-modal").close();
    else $("export-error").textContent = failure.message;
  } finally {
    controls.forEach((control) => (control.disabled = false));
  }
}
$("export-week").onclick = () => downloadExcel(true);
$("export-all").onclick = () => downloadExcel(false);

async function loadState(circle = "") {
  const response = await apiFetch("/api/state", {}, circle);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "تعذر تحميل البيانات");
  if (state.circle_id !== data.circle_id) {
    $("student-query").value = "";
    clearUndo();
    $("batch-names").value = "";
    $("batch-result").textContent = "";
    $("student-batch").open = false;
  }
  state = data;
  ready = true;
  render();
  $("login").hidden = true;
  $("login-password").value = "";
  $("app").hidden = false;
  $("status").textContent = "الحفظ تلقائي";
  document
    .querySelectorAll("#app button:not([data-score-blocked]), #app input")
    .forEach((control) => (control.disabled = false));
  recitationView.refreshSaveAll();
}
$("logout").onclick = () => showLogin();
$("active-circle").onchange = async (event) => {
  if (busy) {
    event.target.value = state.circle_id;
    return;
  }
  const circle = event.target.value;
  $("student-import-file").value = "";
  $("student-archive").open = false;
  showImportReview([], {});
  busy = true;
  $("app").setAttribute("inert", "");
  try {
    await loadState(circle);
    if (!$("modal").hidden) {
      busy = false;
      openSettings(adminOpen ? "accounts" : "evaluation");
    }
    error("");
  } catch (failure) {
    event.target.value = state.circle_id || "";
    error(failure.message);
  } finally {
    busy = false;
    $("app").removeAttribute("inert");
  }
};
$("login-form").onsubmit = async (event) => {
  event.preventDefault();
  const credentials =
    $("login-user").value.trim() + ":" + $("login-password").value;
  authorization =
    "Basic " +
    btoa(
      Array.from(new TextEncoder().encode(credentials), (byte) =>
        String.fromCharCode(byte),
      ).join(""),
    );
  $("login-form").classList.add("loading");
  $("login-submit").disabled = true;
  $("login-submit").textContent = "جارٍ تسجيل الدخول…";
  $("login-error").textContent = "";
  try {
    await loadState();
  } catch (failure) {
    $("login-error").textContent = failure.message || "تعذر تسجيل الدخول.";
  } finally {
    $("login-form").classList.remove("loading");
    $("login-submit").textContent = "دخول";
    $("login-submit").disabled = false;
  }
};

function showTeacherLogin(message = "") {
  $("parent-login-form").hidden = true;
  $("parent-view").hidden = true;
  $("parent-login-form").reset();
  $("parent-login-error").textContent = "";
  $("parent-student-name").textContent = "";
  $("parent-circle").textContent = "";
  $("parent-activity").replaceChildren();
  $("parent-activity").onclick = null;
  $("parent-history-month").onchange = null;
  $("parent-history-month").replaceChildren();
  $("parent-exams").onclick = null;
  $("parent-exams").hidden = true;
  $("part-certificate").close();
  $("part-exams").close();
  $("login-form").hidden = false;
  $("login-error").textContent = message;
  $("login-user").focus();
}

async function refreshParentAccess() {
  if ($("login").hidden) return;
  let enabled = false;
  try {
    const response = await fetch("/api/state?parent_access", { cache: "no-store", credentials: "omit" });
    enabled = response.ok && (await response.json()).enabled === true;
  } catch {
    // Keep the option hidden until the server confirms that it is enabled.
  }
  $("parent-login-open").hidden = !enabled;
  if (!enabled && (!$("parent-login-form").hidden || !$("parent-view").hidden))
    showTeacherLogin("دخول وليّ الأمر غير متاح حاليًا.");
}

function showParentView(data) {
  $("parent-login-form").hidden = true;
  $("parent-login-form").reset();
  $("parent-student-name").textContent = data.name;
  $("parent-circle").textContent = data.circle;
  const student = { id: "student", name: data.name, part_exams: data.part_exams };
  $("parent-exams").hidden = !student.part_exams?.length;
  $("parent-exams").onclick = () => openExams(student);
  const history = Object.fromEntries(["attendance", "recited", "homework"].map(field => {
    const entries = data.history?.[field] ?? Object.fromEntries(
      (data[field] ?? []).map(({ date, value }) => [date, value]),
    );
    return [field, Object.fromEntries(
      Object.entries(entries).map(([day, value]) => [day, { [student.id]: value }]),
    )];
  }));
  renderStudentHistory($("parent-activity"), student, {
    state: history, selected: new Date(), iso, parse, format, plus, dayIndex, DAYS, ATTENDANCE,
    esc, showPoints: false, monthPicker: $("parent-history-month"),
  });
  $("parent-view").hidden = false;
  $("parent-student-name").focus();
}

$("parent-login-open").onclick = () => {
  if ($("login-submit").disabled) return;
  $("login-form").hidden = true;
  $("login-password").value = "";
  $("parent-login-form").hidden = false;
  $("parent-identity").focus();
};
$("teacher-login-open").onclick = $("parent-logout").onclick = () => showTeacherLogin();
$("parent-login-form").onsubmit = async (event) => {
  event.preventDefault();
  const submit = $("parent-login-submit");
  if (submit.disabled) return;
  submit.disabled = true;
  $("teacher-login-open").disabled = true;
  $("parent-login-error").textContent = "";
  try {
    const response = await fetch("/api/action", {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "parent_login",
        identity_number: $("parent-identity").value,
        include_history: true,
      }),
    });
    const data = await response.json();
    if (!$("parent-login-form").hidden) {
      if (response.ok) showParentView(data);
      else if (response.status === 403) {
        $("parent-login-open").hidden = true;
        showTeacherLogin(data.error);
      } else $("parent-login-error").textContent = data.error || "تعذّر تسجيل الدخول.";
    }
  } catch {
    $("parent-login-error").textContent = "تعذّر الاتصال. حاول مجددًا.";
  } finally {
    submit.disabled = false;
    $("teacher-login-open").disabled = false;
  }
};

window.addEventListener("focus", refreshParentAccess);
setInterval(() => {
  if (!$("parent-login-form").hidden || !$("parent-view").hidden) void refreshParentAccess();
}, 15000);
const recitationView = createRecitationView({
  $,
  apiFetch,
  context: () => ({ state, selected, busy }),
  iso,
  parse,
  format,
  esc,
  nextRecitationDate,
  previousRecitationDate,
  saveKey,
  act,
  openNote,
  feedbackMarkup: (key, id) => cardFeedback(cardSaves.get(key), id),
  clearFeedback: (key) => cardSaves.delete(key),
});

// Preserve password-free startup on the local server.
if (document.body.hasAttribute("data-local-auto-login")) {
  try {
    await loadState();
  } catch (failure) {
    $("login-error").textContent = failure.message;
  }
}
$("login-submit").disabled = false;
void refreshParentAccess();
