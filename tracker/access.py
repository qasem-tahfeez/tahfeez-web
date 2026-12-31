"""Circle selection and account permissions shared by both deployments."""

import base64
from datetime import date
from hashlib import pbkdf2_hmac
from hmac import compare_digest
import re
from secrets import token_bytes
from uuid import uuid4

from .schedule import MISSED_ATTENDANCE_STATUSES, recitation_assignment_due, without_closed_days
from .student_profiles import save_profiles, without_archived_activity
from .quran_metadata import SURAHS
from .mushaf_shares import PAGE_STARTS
from .recitation_ranges import recitation_ranges
from .student_import import plan_student_import
from .student_progress import save_part_exam, student_history, transfer_student


DEFAULT_CIRCLE = "default"
RECORD_FIELDS = ("students", "records", "date_criteria", "criteria_schedule", "notes",
                 "attendance", "score_edits", "week_schedule", "homework", "homework_progress",
                 "recitation_schedule", "recitation_history", "recited", "recitation_due", "closed_days", "evaluation_enabled", "custom_criteria")
SCORE_ACTIONS = {"save_record", "clear_record", "save_note", "save_attendance",
                 "save_homework", "save_recitation_entry", "save_recitation_entries", "save_homework_progress", "save_present_batch", "save_attendance_batch", "set_day_closed", "undo_update"}
CIRCLE_SETTINGS_ACTIONS = {
    "add_student", "add_students", "archive_student", "restore_student", "delete_student",
    "save_weekdays", "save_recitation_days", "set_criteria", "set_evaluation_enabled",
}
MANAGEMENT_ACTIONS = {"save_circle", "save_user"}
RECITATION_TOOLS = frozenset({"quick_complete", "ayah_picker", "progress", "templates", "carry", "notes"})


class AccessError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def circle_names(state):
    return {
        DEFAULT_CIRCLE: state.get("default_circle_name", "الحلقة الرئيسية"),
        **{key: circle["name"] for key, circle in state.get("circles", {}).items()},
    }


def authenticate(state, header, owner, secret):
    if secret is None:
        return {"username": owner, "admin": True, "can_score": True}
    try:
        scheme, encoded = header.split(" ", 1)
        if scheme.lower() != "basic":
            raise ValueError()
        username, supplied = base64.b64decode(encoded, validate=True).decode("utf-8").split(":", 1)
    except ValueError:
        raise AccessError(401, "بيانات الدخول غير صحيحة.")
    if username == owner and compare_digest(supplied.encode(), secret.encode()):
        return {"username": owner, "admin": True, "can_score": True}
    account = state.get("accounts", {}).get(username.lower())
    if account and account["enabled"] and len(supplied) <= 128:
        digest = password_digest(supplied, bytes.fromhex(account["salt"]))
        if compare_digest(digest, account["digest"]):
            return {"username": username.lower(), "admin": False,
                    "can_reports": account.get("can_reports", True),
                    "can_score": account["can_score"], "circles": account["circles"]}
    raise AccessError(401, "بيانات الدخول غير صحيحة.")


def password_digest(password, salt):
    return pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600_000).hex()


def select_circle(state, actor, requested):
    names = circle_names(state)
    allowed = {key: name for key, name in names.items()
               if actor["admin"] or key in actor["circles"]}
    if not allowed or (requested and requested not in allowed):
        raise AccessError(403, "لا تملك صلاحية الوصول إلى هذه الحلقة.")
    key = requested or next(iter(allowed))
    circle = state if key == DEFAULT_CIRCLE else state["circles"][key]
    return key, circle, allowed


def reports_allowed(actor):
    return actor["admin"] or actor.get("can_reports") is True


def is_qasem(actor):
    return actor["admin"] and actor["username"] == "qasem"


def parent_access_enabled(state):
    return state.get("parent_access_enabled") is True


def parent_student_view(state, identity_number, *, include_history=False):
    digits = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
    identity = identity_number.strip().translate(digits) if isinstance(identity_number, str) else ""
    if not re.fullmatch(r"[0-9]{1,32}", identity):
        raise ValueError("أدخل رقم هوية الطالب بالأرقام.")
    match = None
    for key, name in circle_names(state).items():
        circle = state if key == DEFAULT_CIRCLE else state["circles"][key]
        for student in circle["students"]:
            saved = student.get("profile", {}).get("identity_number", "")
            if student.get("archived") or saved.strip().translate(digits) != identity:
                continue
            if match is not None:
                raise AccessError(404, "تعذّر العثور على ملف الطالب. راجع إدارة المركز.")
            match = (name, circle, student)
    if match is None:
        raise AccessError(404, "تعذّر العثور على ملف الطالب. راجع إدارة المركز.")
    name, circle, student = match
    response = {"name": student["name"], "circle": name}
    records = student_history(circle, student)
    history = {}
    today = date.today()
    first_month = today.month + 1
    first_year = today.year - 1
    if first_month == 13:
        first_month, first_year = 1, today.year
    first_day = date(first_year, first_month, 1).isoformat()
    for field in ("attendance", "recited", "homework"):
        entries = [{"date": day, "value": value}
                   for day, value in sorted(records[field].items(), reverse=True) if value]
        response[field] = entries[:10]
        if include_history:
            history[field] = {entry["date"]: entry["value"] for entry in entries if entry["date"] >= first_day}
    if include_history:
        response["history"] = history
        if student.get("part_exams"):
            response["part_exams"] = student["part_exams"]
    return response


def public_account(username, account):
    return {"username": username, "can_reports": account.get("can_reports", True), **{key: account[key] for key in ("enabled", "can_score", "circles")}}


def needs_onboarding(state):
    return (state.get("evaluation_enabled") is False and not state.get("default_circle_name")
            and not state.get("circles") and not state.get("students"))


def public_state(state, actor, requested):
    key, circle, allowed = select_circle(state, actor, requested)
    circle = without_archived_activity(without_closed_days(circle))
    response = {field: circle[field] for field in RECORD_FIELDS if field in circle}
    response["students"] = [
        {key: value for key, value in student.items()
         if key not in {"profile", "previous_history", "closed_history"}}
        for student in circle["students"]
    ]
    if circle.get("absence_homework"):
        links = {day: dict(values) for day, values in response.get("recitation_due", {}).items()}
        for day, values in circle["absence_homework"].items():
            for student in values:
                if circle.get("attendance", {}).get(day, {}).get(student) not in MISSED_ATTENDANCE_STATUSES:
                    continue
                if due := recitation_assignment_due(circle, day, student):
                    links.setdefault(day, {})[student] = due
        response["recitation_due"] = links
    response.update(circle_id=key, circles=allowed, is_admin=actor["admin"], can_score=actor["can_score"])
    response["can_reports"] = reports_allowed(actor)
    response["can_manage_circle"] = True
    response["recitation_tools"] = circle.get("recitation_tools", {})
    response["quran_surahs"] = SURAHS
    response["quran_pages"] = PAGE_STARTS
    response["recitation_ranges"] = recitation_ranges(circle)
    response["needs_onboarding"] = actor["admin"] and needs_onboarding(state)
    response["can_administer"] = is_qasem(actor)
    if response["can_administer"]:
        response["parent_access_enabled"] = parent_access_enabled(state)
    if actor["admin"]:
        response["accounts"] = [public_account(name, account)
                                for name, account in sorted(state.get("accounts", {}).items())]
    return response


def apply_access_action(state, actor, selected, payload, apply_score_action):
    if not isinstance(payload, dict):
        raise ValueError("الطلب غير صحيح.")
    action = payload.get("action")
    if not isinstance(action, str):
        raise ValueError("الأمر غير معروف.")
    if action == "save_part_exam":
        if not (actor["admin"] or actor["can_score"]):
            raise AccessError(403, "تسجيل الاختبار يحتاج صلاحية تسجيل.")
        return save_part_exam(selected, payload)
    if action == "transfer_student":
        if not actor["admin"]:
            raise AccessError(403, "نقل الطلاب متاح للمدير فقط.")
        names = circle_names(state)
        destination = payload.get("destination")
        if not isinstance(destination, str) or destination not in names:
            raise ValueError("اختر الحلقة الجديدة.")
        target = state if destination == DEFAULT_CIRCLE else state["circles"][destination]
        if target is selected:
            raise ValueError("اختر حلقة مختلفة.")
        source_id = next(key for key in names
                         if (state if key == DEFAULT_CIRCLE else state["circles"][key]) is selected)
        if payload.get("source") != source_id:
            raise ValueError("تغيّرت الحلقة الحالية. حدّث السجل وأعد المحاولة.")
        return transfer_student(selected, target, payload, names[source_id], names[destination])
    if action == "set_parent_access":
        if not is_qasem(actor):
            raise AccessError(403, "هذا الإعداد متاح لحساب قاسم فقط.")
        enabled = payload.get("enabled")
        if type(enabled) is not bool:
            raise ValueError("اختر حالة دخول وليّ الأمر.")
        state["parent_access_enabled"] = enabled
        return None
    if action == "save_student_profile":
        return save_profiles(selected, [payload])
    if action == "import_student_profiles":
        if not actor["admin"]:
            raise AccessError(403, "استيراد بيانات الطلاب متاح للمدير فقط.")
        entries, summary = plan_student_import(selected, payload.get("workbook"), payload.get("overrides"))
        if payload.get("preview") is True or summary["ambiguous_rows"]:
            return summary
        saved = save_profiles(selected, entries, allow_new=True) if entries else {
            "saved_profiles": 0, "created_students": 0,
        }
        return {**summary, **saved}
    if action == "save_recitation_tools":
        options = payload.get("options")
        if not isinstance(options, dict) or options.keys() != RECITATION_TOOLS or any(
            type(enabled) is not bool for enabled in options.values()
        ):
            raise ValueError("اختر حالة كل أداة من أدوات التسميع.")
        selected["recitation_tools"] = dict(options)
        return None
    if action == "set_evaluation_enabled":
        enabled = payload.get("enabled")
        if type(enabled) is not bool:
            raise ValueError("اختر حالة نظام النقاط.")
        selected["evaluation_enabled"] = enabled
        return None
    if action not in MANAGEMENT_ACTIONS:
        if (not actor["admin"] and action not in CIRCLE_SETTINGS_ACTIONS
                and (not actor["can_score"] or action not in SCORE_ACTIONS)):
            raise AccessError(403, "هذه العملية تتطلب صلاحية تسجيل من المدير.")
        return apply_score_action(selected, payload, edited_by=actor["username"])
    if not actor["admin"]:
        raise AccessError(403, "إدارة الحلقات والمستخدمين متاحة للمدير فقط.")
    if action == "save_circle":
        name = payload.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
            raise ValueError("أدخل اسم الحلقة، بحد أقصى 80 حرفًا.")
        name = name.strip()
        circles = state.setdefault("circles", {})
        key = payload.get("id")
        names = circle_names(state)
        if key is not None and (not isinstance(key, str) or key not in names):
            raise ValueError("الحلقة غير موجودة.")
        if any(name == existing and existing_id != key for existing_id, existing in names.items()):
            raise ValueError("اسم الحلقة موجود بالفعل.")
        if key is None and needs_onboarding(state):
            state["default_circle_name"] = name
            return {"circle_id": DEFAULT_CIRCLE}
        if key == DEFAULT_CIRCLE:
            state["default_circle_name"] = name
        elif key:
            circles[key]["name"] = name
        else:
            key = uuid4().hex
            circles[key] = {"name": name, "students": [], "records": {},
                            "evaluation_enabled": False, "custom_criteria": True}
            return {"circle_id": key}
        return

    username = payload.get("username")
    if not isinstance(username, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{2,40}", username):
        raise ValueError("اسم المستخدم من 2 إلى 40 حرفًا إنجليزيًا أو رقمًا أو نقطة أو شرطة.")
    username = username.lower()
    if username == actor["username"].lower():
        raise ValueError("اسم المدير محجوز.")
    permissions = payload.get("circles")
    names = circle_names(state)
    if not isinstance(permissions, list) or not permissions or any(
        not isinstance(key, str) or key not in names for key in permissions
    ):
        raise ValueError("اختر حلقة واحدة على الأقل.")
    accounts = state.setdefault("accounts", {})
    previous = accounts.get(username)
    if payload.get("create") is True and previous is not None:
        raise ValueError("اسم المستخدم موجود بالفعل.")
    if payload.get("create") is not True and previous is None:
        raise ValueError("المستخدم غير موجود.")
    password = payload.get("password", "")
    if not isinstance(password, str) or ((password or previous is None) and not 8 <= len(password) <= 128):
        raise ValueError("أدخل كلمة مرور من 8 إلى 128 حرفًا.")
    credentials = previous or {}
    if password:
        salt = token_bytes(16)
        credentials = {"salt": salt.hex(), "digest": password_digest(password, salt)}
    accounts[username] = {
        "salt": credentials["salt"], "digest": credentials["digest"],
        "can_reports": payload.get("can_reports", (previous or {}).get("can_reports", True)) is True,
        "enabled": payload.get("enabled") is True,
        "can_score": payload.get("can_score") is True,
        "circles": list(dict.fromkeys(permissions)),
    }
