"""Compare mobile edits with the values they were made from."""

from .access import AccessError
from .scoring import apply_action, criteria_for, parse_action_day


def current_value(circle, source, day, student, default=None):
    return circle.get(source, {}).get(day, {}).get(student, default)


def sync_action(circle, payload, edited_by=None):
    """Reject a stale write, or acknowledge an already applied retry."""
    if "sync_expected" not in payload:
        return apply_action(circle, payload, edited_by)

    action = payload.get("action")
    date = payload.get("date")
    student = payload.get("id")
    if not isinstance(student, str):
        raise ValueError("اختر طالبًا صحيحًا.")
    day = parse_action_day(date)
    if action == "save_attendance":
        current = current_value(circle, "attendance", date, student, "")
        desired = payload.get("status")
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
    else:
        raise ValueError("هذه العملية غير متاحة للمزامنة.")

    if current == desired:
        return None
    if current != payload["sync_expected"]:
        revision_conflict()
    return apply_action(circle, payload, edited_by)


def revision_conflict():
    raise AccessError(409, "تغيّر السجل على جهاز آخر. راجع القيمة الحالية قبل التعديل من جديد.")
