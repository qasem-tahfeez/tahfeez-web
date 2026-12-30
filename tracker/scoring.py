"""Attendance calendar, criteria, and updates to a circle record."""


from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

from .recitation_ranges import DETAILS_START, analyze_recitation
from .schedule import (MISSED_ATTENDANCE_STATUSES, active_days, is_recitation_day,
                       next_recitation_day, recitation_assignment_due, week_start)


ITEMS = ["صلاة المغرب في المسجد", "الانتباه والمشاركة (القراءة)", "الأدب وترك الحديث الجانبي"]
RECITATION_ITEMS = ["صلاة المغرب في المسجد", "الأدب وترك الحديث الجانبي", "الالتزام بالمطلوب (الحفظ)", "جودة الحفظ"]
ATTENDANCE_LABELS = {"present": "حاضر", "absent": "غائب", "excused": "بعذر"}


def attendance_day_count(state, month):
    """Count distinct recorded dates, including days everyone was absent."""
    active = {student["id"] for student in state["students"] if not student.get("archived")}
    closed = state.get("closed_days", {})
    return sum(
        any(sid in active and status in ATTENDANCE_LABELS for sid, status in entries.items())
        for day, entries in state.get("attendance", {}).items()
        if day.startswith(month + "-") and day not in closed
    )


def initial_state():
    return {"students": [], "records": {}, "evaluation_enabled": False, "custom_criteria": True}


def criteria_for(state, day):
    """Prefer saved date criteria over the recurring schedule and defaults."""
    key = day.isoformat()
    if key in state.get("date_criteria", {}):
        return state["date_criteria"][key]
    schedule = state.get("criteria_schedule", {})
    applicable = [
        start for start in schedule
        if start <= key and date.fromisoformat(start).weekday() == day.weekday()
    ]
    if applicable:
        return schedule[max(applicable)]
    if state.get("custom_criteria"):
        return []
    return RECITATION_ITEMS if is_recitation_day(state, day) else ITEMS


def set_criteria(state, day, labels, repeat):
    if not isinstance(labels, list) or not (0 if state.get("custom_criteria") else 1) <= len(labels) <= 20 or any(
        not isinstance(label, str) or not label.strip() or len(label.strip()) > 100
        or any(ord(char) < 32 for char in label)
        for label in labels
    ):
        raise ValueError("يسمح بحد أقصى 20 بندًا و100 حرف لكل بند. الحلقات القديمة تحتاج بندًا واحدًا على الأقل.")
    labels = [label.strip() for label in labels]
    if len(set(labels)) != len(labels):
        raise ValueError("أسماء البنود يجب أن تكون مختلفة.")
    key = day.isoformat()
    snapshots = state.setdefault("date_criteria", {})
    scores = state["records"].get(key, {})
    if scores and len(labels) < len(criteria_for(state, day)):
        raise ValueError("يمكن تعديل أسماء البنود وإضافة بنود لهذا التاريخ بعد تسجيل النقاط.")
    if repeat:
        for old_key in state["records"]:
            old_day = date.fromisoformat(old_key)
            if old_key > key and old_day.weekday() == day.weekday():
                snapshots.setdefault(old_key, criteria_for(state, old_day))
        state.setdefault("criteria_schedule", {})[key] = labels
    snapshots[key] = labels
    for sid, bits in scores.items():
        scores[sid] = bits + [0] * (len(labels) - len(bits))


def scoring_blocked(state, day, student_id):
    return state.get("attendance", {}).get(day, {}).get(student_id) in MISSED_ATTENDANCE_STATUSES


def daily_score(state, day, student_id):
    """Return zero for absence, or None when points have not been entered."""
    if state.get("evaluation_enabled") is False or not criteria_for(state, date.fromisoformat(day)):
        return None
    if scoring_blocked(state, day, student_id):
        return 0
    bits = state["records"].get(day, {}).get(student_id)
    return None if bits is None else sum(bits)


def mark_score_edit(state, day, sid, editor, kind):
    if editor is not None:
        state.setdefault("score_edits", {}).setdefault(day, {})[sid] = {
            "by": editor,
            "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "kind": kind,
        }


def valid_student_name(name):
    return bool(name) and len(name) <= 100 and all(
        ord(char) >= 32 and ord(char) not in (0xFFFE, 0xFFFF) for char in name
    )


def add_students(state, supplied):
    if not isinstance(supplied, list) or not 1 <= len(supplied) <= 100:
        raise ValueError("أدخل من 1 إلى 100 اسم في الدفعة الواحدة.")
    names = []
    for index, raw in enumerate(supplied, 1):
        name = raw.strip() if isinstance(raw, str) else ""
        if not valid_student_name(name):
            raise ValueError(f"الاسم رقم {index} غير صالح. الحد الأعلى 100 حرف لكل اسم.")
        names.append(name)

    known = {student["name"] for student in state["students"]}
    new_students = []
    for name in names:
        if name not in known:
            known.add(name)
            new_students.append({"id": uuid4().hex, "name": name})
    state["students"].extend(new_students)
    return {"added": len(new_students), "skipped": len(names) - len(new_students)}


def find_student(state, student_id):
    student = next((entry for entry in state["students"] if entry["id"] == student_id), None)
    if student is None:
        raise ValueError("الطالب غير موجود.")
    return student


def remove_daily_entry(entries, day, student_id):
    values = entries.get(day, {})
    previous = values.pop(student_id, None)
    if not values:
        entries.pop(day, None)
    return previous


def update_student_list(state, action, payload):
    if action == "add_students":
        return add_students(state, payload.get("names"))
    if action == "add_student":
        name = str(payload.get("name", "")).strip()
        if not valid_student_name(name):
            raise ValueError("أدخل اسم طالب صحيحًا.")
        if any(student["name"] == name for student in state["students"]):
            raise ValueError("هذا الاسم موجود بالفعل.")
        state["students"].append({"id": uuid4().hex, "name": name})
        return None

    student = find_student(state, payload.get("id"))
    if action == "archive_student":
        student["archived"] = True
    elif action == "restore_student":
        student.pop("archived", None)
    else:
        state["students"].remove(student)
        for field in ("records", "notes", "attendance", "score_edits", "homework", "homework_progress", "recited", "recitation_details", "recitation_due", "absence_homework"):
            entries = state.get(field, {})
            for day in list(entries):
                remove_daily_entry(entries, day, student["id"])
    return None


def parse_action_day(value):
    raw = str(value)
    try:
        day = date.fromisoformat(raw)
        if day.isoformat() == raw:
            return day
    except ValueError:
        pass
    raise ValueError("التاريخ غير صحيح.")


def save_weekdays(state, day, offsets):
    if day != week_start(day) or not isinstance(offsets, list) or not offsets or any(
        type(offset) is not int or not 0 <= offset < 7 for offset in offsets
    ):
        raise ValueError("اختر يوم حضور واحدًا على الأقل وتاريخ بداية أسبوع صحيحًا.")
    preserve_recitation_records(state, day)
    state.setdefault("week_schedule", {})[day.isoformat()] = sorted(set(offsets))


def preserve_recitation_records(state, day):
    """Keep past scores classified and their original rubrics intact."""
    for key, scores in state["records"].items():
        if not scores or key < day.isoformat():
            continue
        recorded_date = date.fromisoformat(key)
        if is_recitation_day(state, recorded_date):
            state.setdefault("recitation_history", {})[key] = True
        state.setdefault("date_criteria", {}).setdefault(key, criteria_for(state, recorded_date))


def save_recitation_days(state, day, offsets):
    if day != week_start(day) or not isinstance(offsets, list) or any(
        type(offset) is not int or offset not in active_days(state, day) for offset in offsets
    ):
        raise ValueError("اختر أيام التسميع من أيام الحضور المتاحة.")
    preserve_recitation_records(state, day)
    state.setdefault("recitation_schedule", {})[day.isoformat()] = sorted(set(offsets))


def reverse_absence_homework(state, key, student_id, marker):
    progress = state.get("homework_progress", {})
    if progress.get(key, {}).get(student_id) == "missed":
        if marker["progress"]:
            progress.setdefault(key, {})[student_id] = marker["progress"]
        else:
            remove_daily_entry(progress, key, student_id)
    due = marker.get("due")
    if not due:
        return
    homework = state.get("homework", {})
    if (homework.get(due, {}).get(student_id) != marker.get("carried", marker["text"])
            or progress.get(due, {}).get(student_id)
            or state.get("recited", {}).get(due, {}).get(student_id)):
        return
    if marker.get("due_before"):
        homework.setdefault(due, {})[student_id] = marker["due_before"]
    else:
        remove_daily_entry(homework, due, student_id)
    links = state.get("recitation_due", {})
    if "previous_due" in marker and links.get(key, {}).get(student_id) == due:
        if marker["previous_due"]:
            links[key][student_id] = marker["previous_due"]
        else:
            remove_daily_entry(links, key, student_id)


def update_absence_homework(state, day, student_id, status):
    """Carry missed work forward and track automatic changes for attendance corrections."""
    key = day.isoformat()
    markers = state.get("absence_homework", {})
    marker = markers.get(key, {}).get(student_id)
    if status not in MISSED_ATTENDANCE_STATUSES:
        if marker:
            reverse_absence_homework(state, key, student_id, marker)
            remove_daily_entry(markers, key, student_id)
        return

    homework = state.get("homework", {})
    text = homework.get(key, {}).get(student_id)
    if not is_recitation_day(state, day) or not text or (marker and marker.get("due")):
        return
    progress = state.setdefault("homework_progress", {})
    marker = marker or {"progress": progress.get(key, {}).get(student_id, ""), "text": text}
    progress.setdefault(key, {})[student_id] = "missed"
    next_same_day = day + timedelta(days=7)
    target = (next_same_day if is_recitation_day(state, next_same_day)
              else next_recitation_day(state, week_start(day) + timedelta(days=6)))
    if target:
        due = target.isoformat()
        existing = homework.get(due, {}).get(student_id, "")
        carried = existing if existing == text or existing.endswith("؛ " + text) else "؛ ".join(filter(None, (existing, text)))
        if (len(carried) <= 300 and not progress.get(due, {}).get(student_id)
                and not state.get("recited", {}).get(due, {}).get(student_id)):
            links = state.setdefault("recitation_due", {})
            marker.update(due=due, due_before=existing, carried=carried,
                          previous_due=links.get(key, {}).get(student_id))
            links.setdefault(key, {})[student_id] = due
            homework.setdefault(due, {})[student_id] = carried
    state.setdefault("absence_homework", {}).setdefault(key, {})[student_id] = marker


def save_attendance(state, day, student_id, status):
    if not isinstance(status, str) or (status and status not in ATTENDANCE_LABELS):
        raise ValueError("اختر حالة حضور صحيحة.")
    entries = state.setdefault("attendance", {})
    if status:
        entries.setdefault(day, {})[student_id] = status
    else:
        remove_daily_entry(entries, day, student_id)
    update_absence_homework(state, date.fromisoformat(day), student_id, status)


def save_present_batch(state, day, ids):
    if not isinstance(ids, list) or not ids or any(not isinstance(sid, str) for sid in ids):
        raise ValueError("اختر الطلاب الحاضرين.")
    changes = []
    for sid in dict.fromkeys(ids):
        if find_student(state, sid).get("archived"):
            raise ValueError("لا يمكن تسجيل حضور طالب مؤرشف.")
        previous = state.get("attendance", {}).get(day, {}).get(sid, "")
        if not previous:
            changes.append({"id": sid, "before": previous, "after": "present"})
    for change in changes:
        save_attendance(state, day, change["id"], "present")
    return {"undo": {"date": day, "field": "attendance", "changes": changes}}


def save_attendance_batch(state, day, entries):
    from .access import AccessError

    if not isinstance(entries, list):
        raise ValueError("بيانات الحضور غير صحيحة.")
    active = {s["id"] for s in state["students"] if not s.get("archived")}
    current = state.get("attendance", {}).get(day, {})
    changes, seen, unchanged_absent = [], set(), []
    for item in entries:
        if not isinstance(item, dict):
            raise ValueError("بيانات الحضور غير صحيحة.")
        sid, before, after = item.get("id"), item.get("before"), item.get("after")
        if (not isinstance(sid, str) or sid not in active or sid in seen
                or before not in ("", "present", "absent", "excused")
                or after not in ("", "present", "absent")):
            raise ValueError("بيانات الحضور غير صحيحة.")
        seen.add(sid)
        if current.get(sid, "") == after:
            if after == "absent":
                unchanged_absent.append(sid)
            continue
        if current.get(sid, "") != before:
            raise AccessError(409, "تغيّر الحضور. حدّث السجل وراجع القائمة.")
        changes.append({"id": sid, "before": before, "after": after})
    for change in changes:
        save_attendance(state, day, change["id"], change["after"])
    for sid in unchanged_absent:
        update_absence_homework(state, date.fromisoformat(day), sid, "absent")
    return {"undo": {"date": day, "field": "attendance", "changes": changes}}


def undo_update(state, day, payload, edited_by):
    """Validate every value before reverting, so intervening edits survive."""
    field, changes = payload.get("field"), payload.get("changes")
    if field not in ("attendance", "records") or not isinstance(changes, list) or not changes:
        raise ValueError("التراجع غير متاح لهذا التعديل.")
    key = day.isoformat()
    for change in changes:
        if not isinstance(change, dict) or not {"id", "before", "after"} <= change.keys():
            raise ValueError("بيانات التراجع غير صحيحة.")
        sid = change.get("id")
        if find_student(state, sid).get("archived"):
            raise ValueError("لا يمكن تعديل طالب مؤرشف.")
        default = "" if field == "attendance" else None
        if state.get(field, {}).get(key, {}).get(sid, default) != change.get("after"):
            raise ValueError("تغيّر السجل بعد هذا التعديل. حدّث الصفحة قبل المتابعة.")
        previous = change.get("before")
        if field == "attendance" and previous not in ("", *ATTENDANCE_LABELS):
            raise ValueError("حالة الحضور السابقة غير صحيحة.")
        if field == "records" and previous is not None and (
            scoring_blocked(state, key, sid) or not isinstance(previous, list)
            or len(previous) != len(criteria_for(state, day))
            or any(type(bit) is not int or bit not in (0, 1) for bit in previous)
        ):
            raise ValueError("لا يمكن استعادة التقييم السابق.")
    for change in changes:
        sid, previous = change["id"], change["before"]
        if field == "attendance":
            save_attendance(state, key, sid, previous)
        elif previous is not None:
            save_score(state, day, sid, previous, edited_by)
        elif remove_daily_entry(state["records"], key, sid) is not None:
            mark_score_edit(state, key, sid, edited_by, "clear")


def save_note(state, day, student_id, note, *, homework=False, expected_due=None):
    if not is_recitation_day(state, day):
        raise ValueError("ملاحظات التسميع والواجب متاحة في أيام التسميع المحددة.")
    if not isinstance(note, str) or len(note) > 300 or any(
        ord(char) < 32 or ord(char) in (0xFFFE, 0xFFFF) for char in note
    ):
        raise ValueError("اكتب ملاحظة من سطر واحد بحد أقصى 300 حرف.")
    entries = state.setdefault("homework" if homework else "notes", {})
    target = next_recitation_day(state, day) if homework else day
    if target is None:
        raise ValueError("حدّد موعد تسميع قادم قبل تسجيل الواجب.")
    key = target.isoformat()
    if homework and expected_due is not None and expected_due != key:
        raise ValueError("تغيّر موعد التسميع القادم. حدّث الصفحة قبل تسجيل الواجب.")
    if homework and entries.get(key, {}).get(student_id, "") != note.strip():
        remove_daily_entry(state.get("homework_progress", {}), key, student_id)
    if note.strip():
        entries.setdefault(key, {})[student_id] = note.strip()
    else:
        remove_daily_entry(entries, key, student_id)


def validate_recitation_entry(state, day, student_id, payload, next_due):
    recited = payload.get("recited")
    required = payload.get("required")
    for text in (recited, required):
        if not isinstance(text, str) or len(text) > 300 or any(
            ord(char) < 32 or ord(char) in (0xFFFE, 0xFFFF) for char in text
        ):
            raise ValueError("اكتب كل حقل في سطر واحد بحد أقصى 300 حرف.")
    key = day.isoformat()
    due = recitation_assignment_due(state, key, student_id)
    if not due or due in state.get("closed_days", {}):
        due = next_due
    if due != payload.get("due"):
        raise ValueError("تغيّر موعد الواجب. حدّث الصفحة قبل الحفظ.")
    if required.strip() and not due:
        raise ValueError("حدّد موعد تسميع قادم قبل تسجيل المطلوب.")
    complete = payload.get("complete_assignment", False)
    if type(complete) is not bool:
        raise ValueError("حالة إتمام المطلوب غير صحيحة.")
    if complete:
        assigned = state.get("homework", {}).get(key, {}).get(student_id, "")
        if not assigned or recited.strip() != assigned:
            raise ValueError("تغيّر المطلوب. راجعه قبل تسجيل التسميع كاملًا.")
        if scoring_blocked(state, key, student_id):
            raise ValueError("لا يمكن إتمام مطلوب طالب غائب أو بعذر.")
    return student_id, recited.strip(), required.strip(), due, complete


def write_recitation_entry(state, key, student_id, recited, required, due, complete):
    if complete:
        save_homework_progress(state, key, student_id, "done")
    if key >= DETAILS_START:
        details = state.setdefault("recitation_details", {})
        if recited:
            details.setdefault(key, {})[student_id] = analyze_recitation(recited)
        else:
            remove_daily_entry(details, key, student_id)
    actual = state.setdefault("recited", {})
    if recited:
        actual.setdefault(key, {})[student_id] = recited
    else:
        remove_daily_entry(actual, key, student_id)
    if due:
        homework = state.setdefault("homework", {})
        if homework.get(due, {}).get(student_id, "") != required:
            remove_daily_entry(state.get("homework_progress", {}), due, student_id)
        if required:
            homework.setdefault(due, {})[student_id] = required
            state.setdefault("recitation_due", {}).setdefault(key, {})[student_id] = due
            status = state.get("attendance", {}).get(due, {}).get(student_id)
            if status in MISSED_ATTENDANCE_STATUSES:
                update_absence_homework(state, date.fromisoformat(due), student_id, status)
        else:
            remove_daily_entry(homework, due, student_id)


def save_recitation_entries(state, day, entries):
    """Check the whole batch before changing any student record."""
    if not is_recitation_day(state, day):
        raise ValueError("هذا التاريخ غير متاح لتسجيل التسميع.")
    if not isinstance(entries, list) or not entries:
        raise ValueError("أضف بيانات التسميع أولًا.")
    active_ids = {student["id"] for student in state["students"] if not student.get("archived")}
    seen = set()
    validated = []
    next_day = next_recitation_day(state, day)
    next_due = next_day.isoformat() if next_day else None
    for entry in entries:
        sid = entry.get("id") if isinstance(entry, dict) else None
        if not isinstance(sid, str) or sid not in active_ids or sid in seen:
            raise ValueError("اختر طالبًا نشطًا مرة واحدة لكل بطاقة تسميع.")
        seen.add(sid)
        validated.append(validate_recitation_entry(state, day, sid, entry, next_due))
    key = day.isoformat()
    for values in validated:
        write_recitation_entry(state, key, *values)


def save_homework_progress(state, day, student_id, status):
    homework = state.get("homework", {})
    assigned = homework.get(day, {}).get(student_id)
    if not assigned:
        raise ValueError("لا يوجد واجب تسميع مستحق لهذا الطالب.")
    if status not in ("", "done", "partial", "missed", "weak"):
        raise ValueError("اختر حالة إنجاز صحيحة.")
    if scoring_blocked(state, day, student_id):
        raise ValueError("صحّح حالة الحضور قبل تغيير إنجاز الطالب الغائب أو المسجّل بعذر.")

    if status in ("missed", "weak"):
        due = state.get("recitation_due", {}).get(day, {}).get(student_id)
        if not due or due in state.get("closed_days", {}):
            target = next_recitation_day(state, date.fromisoformat(day))
            due = target.isoformat() if target else None
        if not due:
            raise ValueError("حدّد جلسة تسميع قادمة قبل ترحيل الواجب.")
        required = assigned if status == "missed" or assigned.startswith("مراجعة(") else f"مراجعة({assigned})"
        if len(required) > 300:
            raise ValueError("اختصر نص الواجب حتى يتّسع له وصف المراجعة.")
        existing = homework.get(due, {}).get(student_id)
        if existing and existing != required:
            raise ValueError("يوجد واجب مختلف في الجلسة القادمة. راجعه قبل الترحيل.")
        homework.setdefault(due, {})[student_id] = required
        state.setdefault("recitation_due", {}).setdefault(day, {})[student_id] = due

    entries = state.setdefault("homework_progress", {})
    if status:
        entries.setdefault(day, {})[student_id] = status
    else:
        remove_daily_entry(entries, day, student_id)


def save_score(state, day, student_id, bits, edited_by):
    key = day.isoformat()
    if scoring_blocked(state, key, student_id):
        raise ValueError("غيّر حالة الحضور قبل تسجيل نقاط لطالب غائب أو بعذر.")
    labels = criteria_for(state, day)
    if not isinstance(bits, list) or len(bits) != len(labels) or any(
        type(bit) is not int or bit not in (0, 1) for bit in bits
    ):
        raise ValueError("نقاط التقييم غير صحيحة.")
    records = state["records"].setdefault(key, {})
    if records.get(student_id) != bits:
        mark_score_edit(state, key, student_id, edited_by, "save")
    records[student_id] = bits
    state.setdefault("date_criteria", {}).setdefault(key, labels)


STUDENT_ACTIONS = {"add_student", "add_students", "archive_student", "restore_student", "delete_student"}
DATED_ACTIONS = {"save_weekdays", "save_recitation_days", "set_criteria", "save_record", "clear_record", "save_attendance", "save_note", "save_homework", "save_recitation_entry", "save_recitation_entries", "save_homework_progress", "save_present_batch", "save_attendance_batch", "undo_update"}


def apply_action(state, payload, edited_by=None):
    """Apply one validated change to the selected circle."""
    action = payload.get("action")
    if action in ("save_record", "clear_record", "set_criteria") and state.get("evaluation_enabled") is False:
        raise ValueError("فعّل نظام النقاط من إعدادات الحلقة أولًا.")
    if action == "save_record" and not criteria_for(state, parse_action_day(payload.get("date", ""))):
        raise ValueError("أضف بنود تقييم لهذا اليوم أولًا.")
    if action in STUDENT_ACTIONS:
        return update_student_list(state, action, payload)
    if action == "set_day_closed":
        day = parse_action_day(payload.get("date", ""))
        closed = payload.get("closed")
        if type(closed) is not bool or (day.weekday() - 5) % 7 not in active_days(state, day):
            raise ValueError("اختر يومًا متاحًا للحلقة.")
        key = day.isoformat()
        days = state.setdefault("closed_days", {})
        if closed == (key in days):
            return None
        attendance = state.get("attendance", {}).get(key, {})
        absentees = {
            student["id"]: attendance[student["id"]]
            for student in state["students"]
            if not student.get("archived")
            and attendance.get(student["id"]) in MISSED_ATTENDANCE_STATUSES
        }
        if closed:
            for sid in absentees:
                update_absence_homework(state, day, sid, "")
            days[key] = True
        else:
            days.pop(key)
            for sid, status in absentees.items():
                update_absence_homework(state, day, sid, status)
        return None
    if action not in DATED_ACTIONS:
        raise ValueError("الأمر غير معروف.")

    student_id = payload.get("id")
    if action not in ("set_criteria", "save_weekdays", "save_recitation_days", "save_present_batch", "save_attendance_batch", "undo_update", "save_recitation_entries"):
        find_student(state, student_id)
    day = parse_action_day(payload.get("date", ""))
    if action == "save_recitation_days":
        save_recitation_days(state, day, payload.get("days"))
        return None
    if action == "save_weekdays":
        save_weekdays(state, day, payload.get("days"))
        return None

    if (day.weekday() - 5) % 7 not in active_days(state, day):
        raise ValueError("هذا اليوم غير متاح للحضور والتقييم في هذه الحلقة.")
    key = day.isoformat()
    if key in state.get("closed_days", {}):
        raise ValueError("فش مركز اليوم. افتح اليوم قبل التسجيل.")
    if action == "save_attendance_batch":
        return save_attendance_batch(state, key, payload.get("entries"))
    if action == "save_present_batch":
        return save_present_batch(state, key, payload.get("ids"))
    if action == "undo_update":
        undo_update(state, day, payload, edited_by)
        return None
    field = {"save_attendance": "attendance", "save_record": "records",
             "clear_record": "records"}.get(action)
    default = "" if field == "attendance" else None
    before = state.get(field, {}).get(key, {}).get(student_id, default)
    if action == "set_criteria":
        set_criteria(state, day, payload.get("labels"), payload.get("repeat") is True)
    elif action == "save_attendance":
        save_attendance(state, key, student_id, payload.get("status"))
    elif action == "save_note":
        save_note(state, day, student_id, payload.get("note"))
    elif action == "save_homework":
        save_note(state, day, student_id, payload.get("note"), homework=True,
                  expected_due=payload.get("due"))
    elif action == "save_recitation_entry":
        save_recitation_entries(state, day, [payload])
    elif action == "save_recitation_entries":
        save_recitation_entries(state, day, payload.get("entries"))
    elif action == "save_homework_progress":
        save_homework_progress(state, key, student_id, payload.get("status"))
    elif action == "save_record":
        save_score(state, day, student_id, payload.get("bits"), edited_by)
    elif remove_daily_entry(state["records"], key, student_id) is not None:
        mark_score_edit(state, key, student_id, edited_by, "clear")
    if field:
        after = state.get(field, {}).get(key, {}).get(student_id, default)
        if after != before:
            return {"undo": {"date": key, "field": field, "changes": [
                {"id": student_id, "before": before, "after": after}
            ]}}
    return None
