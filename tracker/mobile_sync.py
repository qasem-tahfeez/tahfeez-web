"""Compare mobile edits with the values they were made from."""

from .access import AccessError
from .scoring import apply_action, criteria_for, parse_action_day


def current_value(circle, source, day, student, default=None):
    return circle.get(source, {}).get(day, {}).get(student, default)


def sync_action(circle, payload, edited_by=None):
    """Reject a stale write, or acknowledge an already applied retry."""
    if payload.get("action") == "save_recitation_entries" and payload.get("sync_guard") is True:
        entries = payload.get("entries")
        if not isinstance(entries, list) or not entries:
            raise ValueError("لا توجد بطاقات للمزامنة.")
        pending = []
        for entry in entries:
            if not isinstance(entry, dict):
                raise ValueError("بطاقة التسميع غير صحيحة.")
            check = {**entry, "action": "save_recitation_entry", "date": payload.get("date")}
            if should_write(circle, check):
                pending.append(entry)
        if not pending:
            return None
        return apply_action(circle, {**payload, "entries": pending}, edited_by)
    if "sync_expected" not in payload or should_write(circle, payload):
        return apply_action(circle, payload, edited_by)
    return None


def should_write(circle, payload):
    action = payload.get("action")
    date = payload.get("date")
    student = payload.get("id")
    if not isinstance(student, str):
        raise ValueError("اختر طالبًا صحيحًا.")
    day = parse_action_day(date)
    single_fields = {
        "save_attendance": ("attendance", "status"),
        "save_homework_progress": ("homework_progress", "status"),
        "save_note": ("notes", "note"),
    }
    if action in single_fields:
        field, key = single_fields[action]
        current = current_value(circle, field, date, student, "")
        desired = payload.get(key)
    elif action in ("save_record", "clear_record"):
        current = current_value(circle, "records", date, student)
        desired = payload.get("bits") if action == "save_record" else None
        if payload.get("sync_criteria") != criteria_for(circle, day):
            revision_conflict()
    elif action == "save_recitation_entry":
        due = payload.get("due")
        if due is not None:
            parse_action_day(due)
        current = [
            current_value(circle, "recited", date, student, ""),
            current_value(circle, "homework", due, student, ""),
        ]
        desired = [payload.get("recited"), payload.get("required")]
        if payload.get("complete_assignment") is True:
            assigned = current_value(circle, "homework", date, student, "")
            status = current_value(circle, "attendance", date, student, "")
            if not assigned or assigned != desired[0] or status in ("absent", "excused"):
                revision_conflict()
            current.append(current_value(circle, "homework_progress", date, student, ""))
            desired.append("done")
    else:
        raise ValueError("هذه العملية غير متاحة للمزامنة.")
    if current == desired:
        return False
    if current != payload.get("sync_expected"):
        revision_conflict()
    return True


def revision_conflict():
    raise AccessError(409, "تغيّر السجل على جهاز آخر. راجع القيمة الحالية قبل التعديل من جديد.")
