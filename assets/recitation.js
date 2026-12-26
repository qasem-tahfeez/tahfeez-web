import { chooseAyahRange } from "./ayahs.js?v=2";

// Recitation cards, drafts, and text sharing. The app owns the session and API.
export function createRecitationView({
  $,
  context,
  iso,
  parse,
  format,
  esc,
  nextRecitationDate,
  previousRecitationDate,
  saveKey,
  act,
  feedbackMarkup,
  clearFeedback,
  openNote,
}) {
  const recitationDrafts = new Map();
  const recitationRemainders = new Map();

  const HOMEWORK_STATUS = { done: "تم التسميع", missed: "لم يسمع", weak: "حفظ ضعيف", partial: "جزئي" };
  function homeworkStatus(date, id) {
    const { state } = context();
    return state.homework_progress?.[date]?.[id] || "";
  }
  function homeworkMarkup(date, student, homework, editable) {
    const attendance = context().state.attendance?.[date]?.[student.id];
    if (attendance === "absent" || attendance === "excused") {
      const label = attendance === "excused" ? "غائب بعذر" : "غائب";
      const assigned = homework ? `<small>مطلوب التسميع: ${esc(homework)}</small>` : "";
      return `<div class="homework-summary absence-summary">${assigned}<small>${label}${homework ? " · لم يسمع" : ""}</small></div>`;
    }
    if (!homework) return "";
    const status = homeworkStatus(date, student.id);
    const control = editable
      ? `<select class="attendance-select homework-control" data-homework-progress="${student.id}" aria-label="إنجاز التسميع: ${esc(student.name)}">
      <option value="">اختر حالة الإنجاز</option>
      ${Object.entries(HOMEWORK_STATUS)
        .map(
          ([value, label]) =>
            `<option value="${value}" ${value === status ? "selected" : ""}>${label}</option>`,
        )
        .join("")}
    </select>`
      : `<small>${HOMEWORK_STATUS[status] || "الإنجاز غير مسجّل"}</small>`;
    return `<div class="homework-summary"><small>مطلوب التسميع: ${esc(homework)}</small>${control}</div>`;
  }
  function recitationValues(date, id, next) {
    const { state } = context();
    const due = state.recitation_due?.[date]?.[id] || next;
    return {
      due,
      recited: state.recited?.[date]?.[id] || "",
      required: due ? state.homework?.[due]?.[id] || "" : "",
    };
  }
  const RECITATION_TEMPLATES = {
    new: "حفظ جديد: ",
    review: "مراجعة: ",
  };

  function recitationShortcuts(id, remainder, canPick) {
    return `<div class="recitation-shortcuts row" role="group" aria-label="قوالب المطلوب">
    <button type="button" data-recitation-template="new">حفظ جديد</button>
    <button type="button" data-recitation-template="review">مراجعة</button>
    ${canPick ? '<button type="button" data-ayah-field="required">تحديد السورة والآيات</button>' : ""}
  </div>
  <label for="remainder-${id}">باقي الحفظ</label>
  <div class="recitation-remainder">
    <input id="remainder-${id}" name="remainder" maxlength="300" value="${esc(remainder)}" placeholder="مثال: سورة الماعون" />
    <button type="button" data-carry-remainder>رحّل للجلسة القادمة</button>
  </div>`;
  }

  function updateRecitationSaveAll() {
    const { state, selected, busy } = context();
    const date = iso(selected);
    const count = state.students.filter(
      (student) =>
        !student.archived && recitationDrafts.has(saveKey(date, student.id)),
    ).length;
    const button = $("recitation-save-all");
    button.disabled = busy || !count;
    button.textContent = count
      ? `حفظ كل البطاقات (${count})`
      : "حفظ كل البطاقات";
  }

  $("recitation-save-all").onclick = () => {
    const { state, selected } = context();
    const date = iso(selected);
    const entries = state.students.flatMap((student) => {
      const draft = recitationDrafts.get(saveKey(date, student.id));
      return draft && !student.archived ? [{ id: student.id, ...draft }] : [];
    });
    if (entries.length)
      act({ action: "save_recitation_entries", date, entries });
  };

  function appendRequired(input, text) {
    const existing = input.value.trim();
    const prefix = existing ? existing + "؛ " : "";
    const combined = prefix + text;
    input.setCustomValidity(
      combined.length > input.maxLength ? "النص يتجاوز 300 حرف." : "",
    );
    if (!input.reportValidity()) {
      input.setCustomValidity("");
      return false;
    }
    input.value = combined;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    const marker = text.indexOf("…");
    const start = marker < 0 ? combined.length : prefix.length + marker;
    input.setSelectionRange(start, marker < 0 ? start : start + 1);
    return true;
  }

  function homeworkParts(text = "") {
    return text
      .split(/[؛;،,]|\s+[-–—]\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
  }

  function homeworkComparisonKey(text) {
    return text
      .replace(/\s*\[ص [^\]]+\]$/, "")
      .normalize("NFKC")
      .replace(/[\u064B-\u065F\u0670ـ]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function renderRepeatedHomework(students, selected) {
    const { state } = context();
    const date = iso(selected);
    const previous = students.length && previousRecitationDate(selected);
    const alert = $("repeated-homework");
    const repeated = previous
      ? students.flatMap((student) => {
          const id = student.id;
          if (
            student.archived ||
            homeworkStatus(previous, id) === "done" ||
            homeworkStatus(date, id) === "done"
          ) {
            return [];
          }
          const priorParts = new Set(
            homeworkParts(state.homework?.[previous]?.[id]).map(
              homeworkComparisonKey,
            ),
          );
          const matches = homeworkParts(state.homework?.[date]?.[id]).filter(
            (part) => priorParts.has(homeworkComparisonKey(part)),
          );
          return matches.length
            ? [{ student, matches: [...new Set(matches)] }]
            : [];
        })
      : [];
    alert.hidden = !repeated.length;
    $("repeated-homework-list").innerHTML = repeated
      .map(
        ({ student, matches }) =>
          `<li><button type="button" class="plain student-link" data-history="${student.id}">${esc(student.name)}</button>
        <span>${matches.map(esc).join("، ")}</span></li>`,
      )
      .join("");
  }

  function renderRecitationEntries(students, editable, empty) {
    const { state, selected } = context();
    const date = iso(selected);
    const next = nextRecitationDate(selected);
    const due = next && iso(next);
    const entries = $("recitation-entries");
    renderRepeatedHomework(students, selected);
    entries.innerHTML =
      students
        .map((student) => {
          const id = student.id;
          const saved = recitationValues(date, id, due);
          const key = saveKey(date, id);
          const draft = recitationDrafts.get(key);
          const values = draft || saved;
          const active = editable;
          const note = state.notes?.[date]?.[id];
          const completed = state.homework?.[date]?.[id];
          const attendance = state.attendance?.[date]?.[id];
          const canComplete = active && Boolean(completed) && !["absent", "excused"].includes(attendance);
          const canPick = active && Boolean(state.quran_surahs?.length && state.quran_pages?.length);
          return `<article id="recitation-card-${id}" class="recitation-card" tabindex="-1">
      <h3><button class="plain student-link" data-history="${id}">${esc(student.name)}</button></h3>
      ${homeworkMarkup(date, student, completed, active)}
      <form class="recitation-form" data-recitation-id="${id}">
        <label for="recited-${id}">ما تم تسميعه</label>
        <input id="recited-${id}" name="recited" maxlength="300" value="${esc(values.recited)}" ${active ? "" : "readonly"} />
        ${canPick || canComplete ? `<div class="row recitation-entry-tools">
        ${canComplete ? '<button type="button" data-complete-assignment>سمّع كامل المطلوب</button>' : ""}
        ${canPick ? '<button type="button" data-ayah-field="recited">تحديد السورة والآيات</button>' : ""}
        ${canComplete ? `<small data-complete-label ${draft?.complete_assignment ? "" : "hidden"}>سيُسجّل تم التسميع عند الحفظ.</small>` : ""}
      </div>` : ""}
      <label for="required-${id}">المطلوب تسميعه المرة القادمة</label>
        ${values.due ? `<small>${format(parse(values.due))}</small>` : "<small>حدّد يوم تسميع قادم لإضافة المطلوب.</small>"}
        <input id="required-${id}" name="required" maxlength="300" value="${esc(values.required)}" ${active && values.due ? "" : "readonly"} />
        ${active && values.due && homeworkStatus(date, id) === "partial" ? '<button type="button" data-calculate-remainder>احسب باقي المطلوب</button>' : ""}
        ${active && values.due ? recitationShortcuts(id, recitationRemainders.get(key) || "", canPick) : ""}
        ${active ? '<button class="primary">حفظ</button>' : ""}
        <small class="card-save" id="save-${id}" role="status">${feedbackMarkup(key, id) || (draft ? "تعديلات غير محفوظة" : "")}</small>
      </form>
      ${note ? `<small class="note-summary">${esc(note)}</small>` : ""}
      ${active ? `<button class="plain" data-recitation-note="${id}">${note ? "تعديل الملاحظة" : "+ ملاحظة"}</button>` : ""}
    </article>`;
        })
        .join("") || empty;
    for (const form of entries.querySelectorAll(".recitation-form")) {
      const id = form.dataset.recitationId;
      const key = saveKey(date, id);
      let completeAssignment = recitationDrafts.get(key)?.complete_assignment === true;
      const assigned = state.homework?.[date]?.[id] || "";
      const readValues = () => ({
        recited: form.elements.recited.value,
        required: form.elements.required.value,
        due: (recitationDrafts.get(key) || recitationValues(date, id, due)).due,
        complete_assignment: completeAssignment,
      });
      form.oninput = (event) => {
        const input = event.target;
        const required = form.elements.required;
        required.setCustomValidity("");
        if (input.name === "remainder") {
          input.setCustomValidity("");
          if (input.value) recitationRemainders.set(key, input.value);
          else recitationRemainders.delete(key);
          return;
        }
        if (input.name === "recited" && input.value.trim() !== assigned) completeAssignment = false;
        const completionLabel = form.querySelector("[data-complete-label]");
        if (completionLabel) completionLabel.hidden = !completeAssignment;
        const values = readValues();
        const saved = recitationValues(date, id, due);
        const changed =
          values.recited.trim() !== saved.recited ||
          values.required.trim() !== saved.required || completeAssignment;
        if (changed) recitationDrafts.set(key, values);
        else recitationDrafts.delete(key);
        clearFeedback(key);
        $("save-" + id).textContent = changed ? "تعديلات غير محفوظة" : "";
        updateRecitationSaveAll();
      };
      form.onclick = async (event) => {
        const button = event.target.closest("button");
        if (!button || context().busy) return;
        const template =
          RECITATION_TEMPLATES[button.dataset.recitationTemplate];
        if (template) appendRequired(form.elements.required, template);
        if (button.hasAttribute("data-complete-assignment")) {
          completeAssignment = true;
          form.elements.recited.value = assigned;
          form.elements.recited.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (button.dataset.ayahField) {
          const range = await chooseAyahRange(state.quran_surahs ?? [], state.quran_pages ?? []);
          if (range && form.isConnected) appendRequired(form.elements[button.dataset.ayahField], range);
        }
        if (button.hasAttribute("data-calculate-remainder")) {
          const assigned = context().state.homework?.[date]?.[id] || "";
          const heard = new Set(homeworkParts(form.elements.recited.value).map(homeworkComparisonKey));
          form.elements.required.value = homeworkParts(assigned).filter(part => !heard.has(homeworkComparisonKey(part))).join("؛ ");
          form.elements.required.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (button.hasAttribute("data-carry-remainder")) {
          const input = form.elements.remainder;
          const text = input.value.trim();
          input.setCustomValidity(text ? "" : "اكتب باقي الحفظ أولًا.");
          if (!input.reportValidity()) return;
          const required = form.elements.required;
          const alreadyAdded = required.value
            .split("؛")
            .some((part) => part.trim() === text);
          if (!alreadyAdded && !appendRequired(required, text)) return;
          input.value = "";
          recitationRemainders.delete(key);
        }
      };
      form.onsubmit = (event) => {
        event.preventDefault();
        if (editable && !form.elements.recited.readOnly) {
          act({ action: "save_recitation_entry", date, id, ...readValues() });
        }
      };
    }
  }
  $("recitation-entries").onclick = (event) => {
    const { selected } = context();
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.recitationNote) openNote(button.dataset.recitationNote);
    if (button.dataset.retry) {
      button.closest("form")?.requestSubmit();
    }
  };
  async function updateHomeworkProgress(event) {
    const control = event.target;
    const id = control.dataset.homeworkProgress;
    if (!id) return;
    const date = iso(context().selected);
    const status = control.value;
    const key = saveKey(date, id);
    const draft = recitationDrafts.get(key);
    if (draft?.complete_assignment) recitationDrafts.set(key, { ...draft, complete_assignment: false });
    if (
      !(await act({
        action: "save_homework_progress",
        date,
        id,
        status: control.value,
      }))
    ) {
      if (draft?.complete_assignment) recitationDrafts.set(key, draft);
      control.value = homeworkStatus(date, id);
      return;
    }
    if (status === "partial") {
      const assigned = context().state.homework?.[date]?.[id];
      const form = document.getElementById("recitation-card-" + id)?.querySelector("form");
      if (!form || !assigned) return;
      if (!form.elements.recited.value) form.elements.recited.value = assigned;
      if (!form.elements.required.value && !form.elements.required.readOnly) form.elements.required.value = assigned;
      form.elements.recited.dispatchEvent(new Event("input", { bubbles: true }));
      form.elements.recited.focus();
    }
  }
  $("recitation-entries").onchange = updateHomeworkProgress;

  const REQUIRED_INTRO =
    "السلام عليكم  ورحمة الله وبركاته..\nأولياء الأمور الكرام، نرفق لكم المطلوب حفظه للطلاب خلال الأسبوع المقبل، وننوه إلى ضرورة أن يأتي الطالب يوم الحفظ حافظًا ومتمكنًا مما هو مطلوب منه.";
  $("recitation-export").onclick = () => {
    const { state, selected } = context();
    const date = iso(selected);
    const next = nextRecitationDate(selected);
    const due = next && iso(next);
    const required = [];
    const actual = [];
    for (const student of state.students) {
      if (student.archived) continue;
      const values = recitationValues(date, student.id, due);
      if (values.required)
        required.push(`${student.name} : ${values.required}`);
      if (values.recited) actual.push(`${student.name} : ${values.recited}`);
    }
    $("recitation-share-required").value = required.length
      ? REQUIRED_INTRO + "\n\n" + required.join("\n")
      : "";
    $("recitation-share-actual").value = actual.length
      ? `تسميع اليوم: ${format(selected)}\n` +
        actual.join("\n")
      : "";
    $("recitation-export-drafts").hidden = !state.students.some((student) =>
      !student.archived && recitationDrafts.has(saveKey(date, student.id)),
    );
    $("recitation-copy-status").textContent = "";
    for (const type of ["required", "actual"]) {
      document.querySelector(`[data-copy-recitation="${type}"]`).disabled = !$(
        "recitation-share-" + type,
      ).value;
    }
    $("recitation-export-dialog").showModal();
  };
  $("recitation-export-close").onclick = () =>
    $("recitation-export-dialog").close();
  document.querySelectorAll("[data-copy-recitation]").forEach((button) => {
    button.onclick = async () => {
      const field = $("recitation-share-" + button.dataset.copyRecitation);
      try {
        await navigator.clipboard.writeText(field.value);
        $("recitation-copy-status").textContent = "تم النسخ.";
      } catch {
        field.focus();
        field.select();
        $("recitation-copy-status").textContent =
          "النص محدّد، انسخه من القائمة.";
      }
    };
  });

  function openRecitationHistory(student) {
    const { state } = context();
    const id = student.id;
    const dates = new Set();
    for (const source of [
      state.recited,
      state.homework,
      state.notes,
      state.recitation_due,
    ]) {
      for (const [date, entries] of Object.entries(source || {})) {
        if (entries[id]) dates.add(date);
      }
    }
    $("history-heading").textContent = "سجل تسميع " + student.name;
    $("student-history").innerHTML =
      [...dates]
        .sort()
        .reverse()
        .map((date) => {
          const values = recitationValues(date, id, null);
          const dueWork = state.homework?.[date]?.[id];
          const note = state.notes?.[date]?.[id];
          return `<div class="history-day"><strong>${format(parse(date))}</strong>
      ${values.recited ? `<p>ما تم تسميعه: ${esc(values.recited)}</p>` : ""}
      ${values.required ? `<p>المطلوب للمرة القادمة: ${esc(values.required)}</p>` : ""}
      ${homeworkMarkup(date, student, dueWork, false)}
      ${note ? `<p>ملاحظة: ${esc(note)}</p>` : ""}
    </div>`;
        })
        .join("") || '<p class="muted">ما في بيانات تسميع لهذا الطالب.</p>';
    $("history-modal").showModal();
  }

  return {
    render: renderRecitationEntries,
    openHistory: openRecitationHistory,
    homeworkMarkup,
    refreshSaveAll: updateRecitationSaveAll,
    confirmSave: (key) => recitationDrafts.delete(key),
    clear() {
      recitationDrafts.clear();
      recitationRemainders.clear();
    },
  };
}
