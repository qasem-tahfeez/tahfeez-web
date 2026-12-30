"""Editable parent messages built from one circle's confirmed monthly records."""

import re

from .quran_metadata import SURAHS
from .typed_recitation import surah_key
from .schedule import without_closed_days
from .scoring import attendance_day_count
from .recitation_ranges import (DETAILS_START, analyze_recitation, confirmed_recitations,
                                 describe_scope, monthly_page_progress, session_details, stored_selections)
from .student_profiles import active_students


def days_phrase(n, single, dual, plural):
    if n == 1:
        return single
    if n == 2:
        return dual
    return f"{n} {plural}" if n <= 10 else f"{n} يومًا"


PAGE_FRACTIONS = {2: "⅙", 3: "¼", 4: "⅓", 6: "½", 8: "⅔", 9: "¾", 10: "⅚"}


def page_amount(units):
    if units is None:
        return None
    if units == 0:
        return "أقل من 1/12"
    whole, remainder = divmod(units, 12)
    if not remainder:
        return str(whole)
    fraction = PAGE_FRACTIONS.get(remainder, f"{remainder}/12")
    if not whole:
        return fraction
    return f"{whole}{fraction}" if remainder in PAGE_FRACTIONS else f"{whole} و{fraction}"


def pages_phrase(units):
    if units == 12:
        return "صفحة واحدة"
    if units == 24:
        return "صفحتان"
    whole, remainder = divmod(units, 12)
    noun = "صفحات" if remainder == 0 and 3 <= whole <= 10 else "صفحة"
    return f"{page_amount(units)} {noun}"


def recitation_preview(text):
    if not isinstance(text, str) or len(text) > 300:
        raise ValueError("نص التسميع غير صالح")
    details = analyze_recitation(text)
    lines = []
    for kind, units in details["units"].items():
        group = [item for item in stored_selections(details) if item.kind == kind]
        count = len({(s, a) for item in group for s, first, last in item.portions
                     for a in range(first, last + 1)})
        label = "حفظ" if kind == "new" else "مراجعة"
        lines.append(f"{describe_scope(group)} · عدد الآيات: {count} · {pages_phrase(units)} {label}")
    return {"lines": lines, "unparsed": details["unparsed"]}


def achievement_description(item, label):
    scope = f"سورة {item['first']}" if item["first"] == item["last"] else f"من {item['first']} إلى {item['last']}"
    scope = item.get("scope", scope)
    units = item["units"]
    prefix = f"{pages_phrase(units)} {label}" if units is not None else label
    suffix = " (بقيت أجزاء بدون كسر محدد)" if item["incomplete"] else ""
    return f"{prefix} — {scope}{suffix}"


def highest_achievements(students, progress):
    entries = []
    for student in students:
        kinds = progress.get(student["id"], {})
        memorized = kinds.get("new", {}).get("units") or 0
        reviewed = kinds.get("review", {}).get("units") or 0
        if memorized > 0 and not kinds["new"]["incomplete"]:
            entries.append((memorized, reviewed, student["name"]))
    entries.sort(key=lambda entry: -entry[0])
    medals = ("🥇", "🥈")
    rank = -1
    previous = None
    lines = []
    for memorized, reviewed, name in entries:
        if memorized != previous:
            rank += 1
            previous = memorized
        if rank == len(medals):
            break
        review = f" + {pages_phrase(reviewed)} مراجعة" if reviewed else ""
        lines.append(f"{medals[rank]} {name} — {pages_phrase(memorized)} حفظ{review}.")
    return lines


SURAH_KEYS = {surah_key(name) for _, name, _ in SURAHS}
SURAH_LIST_SEPARATOR = re.compile(r"[-–—،,؛;]+|\s+(?:إلى|الى|حتى)\s+")


def legacy_surah_names(text):
    """Recognize lists of surah names without guessing at narrative notes."""
    names = []
    for part in SURAH_LIST_SEPARATOR.split(text):
        name = re.sub(r"^(?:من\s+)?(?:سورة\s+)?", "", part.strip()).strip()
        if surah_key(name) not in SURAH_KEYS:
            return ()
        names.append(name)
    return names


def legacy_recitation_description(heard):
    if not heard:
        return "لم يُسجّل تسميع"
    lists = [legacy_surah_names(text) for _, text in heard]
    if all(lists):
        first, last = lists[0][0], lists[-1][-1]
        return first if surah_key(first) == surah_key(last) else f"من {first} إلى {last}"
    first, last = heard[0][1], heard[-1][1]
    return first if len(heard) == 1 else f"من {first} إلى {last}"


def monthly_messages(state, month):
    state = without_closed_days(state)
    period = "\\".join(reversed(month.split("-")))
    attendance = [f"السلام عليكم ورحمة الله وبركاته....\nأولياء الأمور الكرام،\nنضع بين أيديكم *تقرير وتوثيق حضور الطلاب خلال شهر {period}*، وذلك بهدف متابعة الالتزام بالحضور وتشجيع أبنائنا على المواظبة والاستمرار.\n\n*عدد أيام الحضور المسجّلة خلال الشهر: {attendance_day_count(state, month)}*\n\n*📋 الحضور والغياب المسجّل:*"]
    recitation = [f"السلام عليكم ورحمة الله وبركاته ...\nأولياء الأمور الكرام،\nنضع بين أيديكم *تقرير وتوثيق إنجاز الطلاب خلال شهر {int(month[-2:])} في التسميع*، وذلك بهدف متابعة مستوى الحفظ وتشجيع أبنائنا على الاستمرار والاجتهاد.\n\n*إنجاز الطلاب:*"]
    regular, sessions = [], set()
    unresolved = set()
    by_student = {}
    for day, student, text in sorted(confirmed_recitations(state, month)):
        if text.strip():
            if day >= DETAILS_START and session_details(state, day, student, text)["unparsed"]:
                unresolved.add(student)
            by_student.setdefault(student, []).append((day, text.strip()))
    progress = monthly_page_progress(state, month)
    students = active_students(state)
    roll = [v for d, v in state.get("attendance", {}).items() if d.startswith(month + "-")]
    for student in students:
        sid, name = student["id"], student["name"]
        statuses = [v[sid] for v in roll if v.get(sid)]
        absent, excused = statuses.count("absent"), statuses.count("excused")
        summary = "لا يوجد غياب" if statuses else "لم يُسجّل الحضور"
        if absent:
            summary = days_phrase(absent, "يوم غياب واحد", "يومان غياب", "أيام غياب")
            if absent > 10:
                summary += " غياب"
        if excused:
            summary += "، و" + days_phrase(excused, "يوم واحد مأذون", "يومان بعذر", "أيام بعذر")
            if excused > 10:
                summary += " بعذر"
        attendance.append(f"- *{name}:* {summary}")
        if "present" in statuses and not absent:
            regular.append(name)
        heard = by_student.get(sid, [])
        sessions.update(d for d, _ in heard)
        kinds = progress.get(sid, {})
        parts = [achievement_description(kinds[kind], label)
                 for kind, label in (("new", "حفظ"), ("review", "مراجعة")) if kind in kinds]
        summary = "، بالإضافة إلى ".join(parts) if parts else legacy_recitation_description(heard)
        if sid in unresolved:
            summary = (summary + " · " if parts else "") + "تسميع غير محدّد لم يُحتسب"
        recitation.append(f"- *{name}:* {summary}")
    if regular:
        attendance.extend(["\n*أبرز الطلاب في المواظبة:* 💙", "الطلاب الذين حضروا ولم يُسجّل عليهم غياب:", "*" + "، ".join(regular) + "*"])
    attendance.append("\nنسأل الله أن يبارك في أبنائنا، وأن يعينهم على المواظبة على الحضور وحفظ كتاب الله وإتقانه.\n\n*وبارك الله فيكم على متابعتكم وحرصكم المستمر على أبنائكم. 🌷*")
    recitation.append(f"\n📌 علمًا أن عدد أيام التسميع خلال شهر {int(month[-2:])} هو "
                      f"{days_phrase(len(sessions), 'يوم واحد', 'يومان', 'أيام')}.")
    highest = highest_achievements([s for s in students if s["id"] not in unresolved], progress)
    if highest:
        recitation.extend(["\n*أعلى إنجاز في التسميع:*", *highest])
    recitation.append("\nنسأل الله أن يبارك في أبنائنا، وأن يجعل القرآن ربيع قلوبهم، وأن يوفقهم في حفظه وإتقانه والعمل به.")
    page_values = {
        sid: {kind: page_amount(item["units"]) for kind, item in kinds.items()}
        for sid, kinds in progress.items()
    }
    return {"attendance": "\n".join(attendance), "recitation": "\n".join(recitation), "pages": page_values}
