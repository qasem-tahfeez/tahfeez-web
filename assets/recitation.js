import { chooseAyahRange } from "./ayahs.js?v=plain-1";

// Recitation cards, drafts, and text sharing. The app owns the session and API.
export function createRecitationView({
  $,
  apiFetch,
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
  const openOptions = new Set();
  const folded = new Map();

  const HOMEWORK_STATUS = { done: "تم التسميع", missed: "لم يسمع", weak: "حفظ ضعيف", partial: "جزئي" };
  function homeworkStatus(date, id) {
    const { state } = context();
    return state.homework_progress?.[date]?.[id] || "";
  }
  function homeworkMarkup(date, student, homework, { hidePending = false, hideStatus = false } = {}) {
    const attendance = context().state.attendance?.[date]?.[student.id];
    if (attendance === "absent" || attendance === "excused") {
      const label = attendance === "excused" ? "غائب بعذر" : "غائب";
      const assigned = homework ? `<small>مطلوب التسميع: ${esc(homework)}</small>` : "";
      return `<div class="homework-summary absence-summary">${assigned}<small>${label}${homework ? " · لم يسمع" : ""}</small></div>`;
    }
    if (!homework) return "";
    const status = homeworkStatus(date, student.id);
    const label = hideStatus ? "" : HOMEWORK_STATUS[status] || (hidePending ? "" : "الإنجاز غير مسجّل");
    return `<div class="homework-summary"><small>مطلوب التسميع: ${esc(homework)}</small>${label ? `<small>${label}</small>` : ""}</div>`;
  }
  function progressControl(date, student) {
    const status = homeworkStatus(date, student.id);
    return `<label class="recitation-progress">حالة إنجاز المطلوب
      <select class="attendance-select homework-control" data-homework-progress="${student.id}">
        <option value="">غير مسجّل</option>
        ${Object.entries(HOMEWORK_STATUS).map(([value, label]) =>
          `<option value="${value}" ${value === status ? "selected" : ""}>${label}</option>`).join("")}
      </select>
    </label>`;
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
    review: "مراجعة: ",
  };

  function optionsMarkup({ date, student, key, due, canPick, enabled }) {
    const { id } = student;
    const actions = [];
    if (canPick) {
      actions.push('<button type="button" data-ayah-field="recited">تحديد آيات التسميع</button>');
      if (due) actions.push('<button type="button" data-ayah-field="required">تحديد آيات المطلوب</button>');
    }
    if (due && enabled("templates")) {
      actions.push('<button type="button" data-recitation-template="review">قالب مراجعة</button>');
    }
    if (enabled("notes")) actions.push(`<button type="button" data-recitation-note="${id}">ملاحظة</button>`);
    const carry = due && enabled("carry");
    if (!actions.length && !carry) return "";
    return `<details class="recitation-options" data-recitation-options ${openOptions.has(key) ? "open" : ""}>
      <summary>خيارات التسميع</summary>
      <div class="recitation-options-content">
        ${actions.length ? `<div class="recitation-shortcuts row">${actions.join("")}</div>` : ""}
        ${carry ? `
          ${homeworkStatus(date, id) === "partial" ? '<button type="button" data-calculate-remainder>احسب باقي المطلوب</button>' : ""}
          <label for="remainder-${id}">باقي الحفظ</label>
          <div class="recitation-remainder">
            <input id="remainder-${id}" name="remainder" maxlength="300" value="${esc(recitationRemainders.get(key) || "")}" />
            <button type="button" data-carry-remainder>أضف للمطلوب القادم</button>
          </div>` : ""}
      </div>
    </details>`;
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

  function withoutNewLabel(text) {
    return text.replace(/(^|[؛;،,]\s*)حفظ جديد:\s*/g, "$1");
  }

  function homeworkComparisonKey(text) {
    return withoutNewLabel(text)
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

  // Only preview edits and focused entries, never issue one request per saved card.
  const previews = new Map();
  function bindPreview(form) {
    const output = form.querySelector("[data-achievement]");
    if (!output) return;
    const input = form.elements.recited;
    let timer;
    const show = ({ lines, unparsed }) => {
      const warning = unparsed.length
        ? "لن يُحتسب الجزء غير الواضح: " + unparsed.join("، ") + ". حدّد السورة والآيات."
        : "";
      output.textContent = [...lines, warning].filter(Boolean).join(" • ");
      output.hidden = !output.textContent;
    };
    const refresh = () => {
      clearTimeout(timer);
      const recited = input.value.trim();
      output.hidden = true;
      if (!recited) return;
      if (previews.has(recited)) return show(previews.get(recited));
      output.textContent = "جارٍ حساب الإنجاز…";
      output.hidden = false;
      timer = setTimeout(async () => {
        if (!form.isConnected) return;
        try {
          const response = await apiFetch("/api/action", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "preview_recitation", recited }),
          });
          if (!response.ok) throw new Error();
          const result = await response.json();
          if (!form.isConnected || input.value.trim() !== recited) return;
          show(result);
          if (previews.size >= 100) previews.clear();
          previews.set(recited, result);
        } catch {
          if (input.value.trim() === recited) output.textContent = "تعذّرت المعاينة. أعد المحاولة عند الاتصال.";
        }
      }, 450);
    };
    input.addEventListener("input", refresh);
    input.addEventListener("focus", refresh);
    if (previews.has(input.value.trim())) refresh();
  }

  function renderRecitationEntries(students, editable, empty) {
    const { state, selected } = context();
    const date = iso(selected);
    const next = nextRecitationDate(selected);
    const due = next && iso(next);
    const entries = $("recitation-entries");
    const enabled = (tool) => state.recitation_tools?.[tool] !== false;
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
          const canMark = active && Boolean(completed) && !["absent", "excused"].includes(attendance);
          const canComplete = canMark && enabled("quick_complete");
          const canProgress = canMark && enabled("progress");
          const canPick = enabled("ayah_picker") && Boolean(state.quran_surahs?.length && state.quran_pages?.length);
          const collapsible = !draft && (saved.recited || saved.required || homeworkStatus(date, id));
          const collapsed = collapsible && (folded.get(key) ?? document.documentElement.dataset.density === "compact");
          return `<article id="recitation-card-${id}" class="recitation-card" data-state="${attendance === "excused" || attendance === "absent" ? "away" : esc(homeworkStatus(date, id))}" tabindex="-1">
      <div class="recitation-card-heading">
        <h3><button class="plain student-link" data-history="${id}">${esc(student.name)}</button></h3>
        ${canProgress ? progressControl(date, student) : ""}
      </div>
      ${homeworkMarkup(date, student, completed, { hidePending: true, hideStatus: canProgress })}
      <div class="card-links">
        ${collapsible ? `<button class="plain" data-fold aria-expanded="${!collapsed}">${collapsed ? "عرض التفاصيل" : "طيّ"}</button>` : ""}
        ${students.length > 1 ? '<button class="plain" data-next-recitation>الطالب التالي ←</button>' : ""}
      </div>
      <div class="recitation-body" ${collapsed ? "hidden" : ""}>
      <form class="recitation-form" data-recitation-id="${id}">
        <label for="recited-${id}">ما تم تسميعه</label>
        <input id="recited-${id}" name="recited" maxlength="300" value="${esc(values.recited)}" ${active ? "" : "readonly"} />
        ${date >= "2027-01-01" ? '<small data-achievement role="status" hidden></small>' : ""}
        ${canComplete ? '<button class="plain complete-assignment" type="button" data-complete-assignment>سمّع كامل المطلوب</button>' : ""}
        ${canComplete || draft?.complete_assignment ? `<small data-complete-label ${draft?.complete_assignment ? "" : "hidden"}>سيُسجّل تم التسميع عند الحفظ.</small>` : ""}
        <label for="required-${id}">المطلوب المرة القادمة ${values.due ? `<small>${format(parse(values.due))}</small>` : ""}</label>
        <input id="required-${id}" name="required" maxlength="300" value="${esc(values.required)}" ${active && values.due ? "" : "readonly"} />
        ${active && values.due ? '<button class="plain" type="button" data-suggest-assignment>اقترح المطلوب القادم</button><small data-suggestion-message role="status"></small>' : ""}
        ${active && !values.due ? "<small>حدّد يوم تسميع قادم لإضافة المطلوب.</small>" : ""}
        ${active ? optionsMarkup({ date, student, key, due: values.due, canPick, enabled }) : ""}
        ${active ? '<button class="primary">حفظ</button>' : ""}
        <small class="card-save" id="save-${id}" role="status">${feedbackMarkup(key, id) || (draft ? "تعديلات غير محفوظة" : "")}</small>
      </form>
      ${note ? `<small class="note-summary">${esc(note)}</small>` : ""}
      </div>
    </article>`;
        })
        .join("") || empty;
    for (const form of entries.querySelectorAll(".recitation-form")) {
      bindPreview(form);
      const id = form.dataset.recitationId;
      const key = saveKey(date, id);
      const options = form.querySelector("[data-recitation-options]");
      if (options) options.ontoggle = () => {
        if (!options.isConnected) return;
        if (options.open) openOptions.add(key);
        else openOptions.delete(key);
      };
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
        if (input.name !== "recited" && input.name !== "required") return;
        const values = readValues();
        const saved = recitationValues(date, id, due);
        const changed =
          values.recited.trim() !== saved.recited ||
          values.required.trim() !== saved.required || completeAssignment;
        const fold = form.closest("article").querySelector("[data-fold]");
        if (fold) fold.hidden = changed;
        if (changed) recitationDrafts.set(key, values);
        else recitationDrafts.delete(key);
        clearFeedback(key);
        $("save-" + id).textContent = changed ? "تعديلات غير محفوظة" : "";
        updateRecitationSaveAll();
      };
      form.onclick = async (event) => {
        const button = event.target.closest("button");
        if (!button || context().busy) return;
        if (button.hasAttribute("data-suggest-assignment")) {
          const required = form.elements.required;
          const previous = required.value;
          const message = form.querySelector("[data-suggestion-message]");
          button.disabled = true;
          try {
            const response = await apiFetch("/api/action", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "suggest_assignment", id, date }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "تعذّر اقتراح المطلوب.");
            if (!form.isConnected || required.value !== previous) return;
            if (!previous.trim()) {
              required.value = data.required;
              required.dispatchEvent(new Event("input", { bubbles: true }));
              message.textContent = "اقتراح للمراجعة قبل الحفظ.";
            } else {
              message.replaceChildren(document.createTextNode(data.required + " "));
              const use = document.createElement("button");
              use.type = "button";
              use.textContent = "استخدم الاقتراح";
              use.onclick = () => {
                required.value = data.required;
                required.dispatchEvent(new Event("input", { bubbles: true }));
                message.textContent = "اقتراح للمراجعة قبل الحفظ.";
              };
              message.append(use);
            }
          } catch (error) {
            message.textContent = error.message || "تعذّر اقتراح المطلوب.";
          } finally {
            button.disabled = false;
          }
          return;
        }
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
    const card = button.closest("article");
    if (button.hasAttribute("data-fold")) {
      const body = card.querySelector(".recitation-body");
      const key = saveKey(iso(selected), card.querySelector("form").dataset.recitationId);
      body.hidden = !body.hidden;
      folded.set(key, body.hidden);
      button.setAttribute("aria-expanded", !body.hidden);
      button.textContent = body.hidden ? "عرض التفاصيل" : "طيّ";
    }
    if (button.hasAttribute("data-next-recitation")) {
      const next = card.nextElementSibling || card.parentElement.firstElementChild;
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: "start" });
    }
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
      const article = form.closest("article");
      if (article.querySelector(".recitation-body").hidden) article.querySelector("[data-fold]").click();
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
    if (!state.can_reports && !state.is_admin) return;
    const date = iso(selected);
    const next = nextRecitationDate(selected);
    const due = next && iso(next);
    const required = [];
    const actual = [];
    for (const student of state.students) {
      if (student.archived) continue;
      const values = recitationValues(date, student.id, due);
      if (values.required)
        required.push(`${student.name} : ${withoutNewLabel(values.required)}`);
      if (values.recited) actual.push(`${student.name} : ${withoutNewLabel(values.recited)}`);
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

  return {
    render: renderRecitationEntries,
    progressLabels: HOMEWORK_STATUS,
    homeworkMarkup,
    refreshSaveAll: updateRecitationSaveAll,
    confirmSave(key) {
      recitationDrafts.delete(key);
      folded.set(key, true);
    },
    clear() {
      previews.clear();
      recitationDrafts.clear();
      recitationRemainders.clear();
      openOptions.clear();
      folded.clear();
    },
  };
}
