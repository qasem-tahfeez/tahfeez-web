"""Student achievements and history carried between circles."""

from datetime import date, datetime, timezone
from uuid import uuid4

from .scoring import criteria_for, find_student, parse_action_day, remove_daily_entry
from .schedule import without_closed_days


HISTORY_FIELDS = ("records", "notes", "attendance", "score_edits", "homework",
                  "homework_progress", "recited", "recitation_details", "recitation_due", "absence_homework")


def student_history(circle, student):
    """Return records for one student with the criteria originally used."""
    visible = without_closed_days(circle)
    sid = student["id"]
    history = {field: dict(entries) for field, entries in student.get("previous_history", {}).items()}
    for field in HISTORY_FIELDS:
        history.setdefault(field, {}).update(
            (day, entries[sid]) for day, entries in visible.get(field, {}).items() if sid in entries
        )
    criteria = history.setdefault("criteria", {})
    for field in ("records", "attendance"):
        for day, entries in visible.get(field, {}).items():
            if sid in entries:
                criteria[day] = (criteria_for(circle, date.fromisoformat(day))
                                 if circle.get("evaluation_enabled") is not False else [])
    return history


def transfer_student(source, target, payload, source_name, target_name):
    student = find_student(source, payload.get("id"))
    sid = student["id"]
    if student.get("archived"):
        raise ValueError("استعد الطالب من الأرشيف قبل نقله.")
    if any(entry["id"] == sid for entry in target["students"]):
        raise ValueError("الطالب موجود بالفعل في الحلقة الجديدة.")
    history = student_history(source, student)
    transfer_day = datetime.now(timezone.utc).date().isoformat()
    student["previous_history"] = history
    student.setdefault("transfers", []).append({
        "from": source_name, "to": target_name,
        "date": transfer_day,
    })
    for field in HISTORY_FIELDS:
        entries = source.get(field, {})
        for day in list(entries):
            if sid not in entries[day]:
                continue
            value = remove_daily_entry(entries, day, sid)
            if day in source.get("closed_days", {}):
                student.setdefault("closed_history", {}).setdefault(field, {})[day] = value
            elif field == "homework" and day >= transfer_day and day not in target.get("closed_days", {}):
                target.setdefault(field, {}).setdefault(day, {})[sid] = value
                history[field].pop(day, None)
    source["students"].remove(student)
    target["students"].append(student)


def save_part_exam(circle, payload):
    student = find_student(circle, payload.get("id"))
    if student.get("archived"):
        raise ValueError("الطالب مؤرشف.")
    exam_date = parse_action_day(payload.get("date")).isoformat()
    part, score, minimum = (payload.get(key) for key in ("part", "score", "minimum"))
    if type(part) is not int or not 1 <= part <= 30:
        raise ValueError("اختر جزءًا من 1 إلى 30.")
    if type(score) is not int or not 0 <= score <= 100 or type(minimum) is not int or not 1 <= minimum <= 100:
        raise ValueError("أدخل درجة من 100 وحدّد درجة النجاح.")
    exams = student.setdefault("part_exams", [])
    exam = next((item for item in exams if item["date"] == exam_date and item["part"] == part), None)
    if exam is None:
        exam = {"id": uuid4().hex, "date": exam_date, "part": part}
        exams.append(exam)
    exam.update(score=score, minimum=minimum, passed=score >= minimum)
