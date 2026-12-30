"""Validate and store the contact and identity details attached to a roster entry."""

from uuid import uuid4


PROFILE_COLUMNS = (
    ("full_name", "اسم الطالب رباعي", 100, 38),
    ("identity_number", "رقم الهوية", 32, 20),
    ("birth_date", "تاريخ الميلاد", 32, 20),
    ("phone", "رقم الجوال", 80, 26),
    ("alternate_phone", "رقم آخر", 80, 24),
    ("status", "حالة الطالب", 100, 25),
)


def active_students(circle):
    return [student for student in circle["students"] if not student.get("archived")]


def without_archived_activity(circle):
    """Keep archived records in storage while excluding them from the live view."""
    archived_ids = {student["id"] for student in circle["students"] if student.get("archived")}
    if not archived_ids:
        return circle
    view = dict(circle)
    for field in ("records", "attendance", "notes", "score_edits", "recited", "recitation_details", "homework",
                  "homework_progress", "recitation_due", "absence_homework"):
        if field not in view:
            continue
        days = {}
        for date, entries in view[field].items():
            visible = {sid: value for sid, value in entries.items() if sid not in archived_ids}
            if visible:
                days[date] = visible
        view[field] = days
    return view


def validate_text(value, limit, label):
    if not isinstance(value, str):
        raise ValueError(f"أدخل {label} كنص.")
    value = value.strip()
    if len(value) > limit or any(ord(char) < 32 or ord(char) in (0xFFFE, 0xFFFF) for char in value):
        raise ValueError(f"{label} غير صالح. الحد الأقصى {limit} حرفًا.")
    return value


def clean_profile(raw):
    if not isinstance(raw, dict):
        raise ValueError("بيانات الطالب غير صحيحة.")
    return {key: value for key, label, limit, _ in PROFILE_COLUMNS
            if key != "status" and (value := validate_text(raw.get(key, ""), limit, label))}


def current_profile(student):
    """An imported status must never override the current roster membership."""
    return {
        **student.get("profile", {}),
        "status": "طالب مؤرشف" if student.get("archived") else "فعال",
    }


def read_profile(circle, student_id):
    for student in circle["students"]:
        if student["id"] == student_id:
            return {"profile": current_profile(student)}
    raise ValueError("الطالب غير موجود في هذه الحلقة.")


def save_profiles(circle, entries, *, allow_new=False):
    if not isinstance(entries, list) or not 1 <= len(entries) <= 100:
        raise ValueError("أرسل من 1 إلى 100 ملف طالب.")
    students = circle["students"]
    by_id = {student["id"]: student for student in students}
    by_name = {student["name"]: student for student in students}
    changes = []
    added = []
    seen = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("بيانات الطالب غير صحيحة.")
        student_id = entry.get("id")
        if student_id is not None and not isinstance(student_id, str):
            raise ValueError("معرّف الطالب غير صالح.")
        student = by_id.get(student_id)
        if student is None:
            if student_id is not None or not allow_new:
                raise ValueError("الطالب غير موجود في هذه الحلقة.")
            name = validate_text(entry.get("name", ""), 100, "اسم الطالب")
            if not name:
                raise ValueError("أدخل اسم الطالب.")
            student = by_name.get(name)
            if student is None:
                student = {"id": uuid4().hex, "name": name}
                added.append(student)
                by_name[name] = student
        if student["id"] in seen:
            raise ValueError("تكرر الطالب داخل الدفعة.")
        seen.add(student["id"])
        changes.append((student, clean_profile(entry.get("profile"))))

    students.extend(added)
    for student, profile in changes:
        if profile:
            student["profile"] = profile
        else:
            student.pop("profile", None)
    return {"saved_profiles": len(changes), "created_students": len(added)}
