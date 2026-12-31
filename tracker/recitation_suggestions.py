"""Suggest the next passage from confirmed new memorization."""

from statistics import median

from .recitation_ranges import SURAHS_BY_NUMBER, analyze_recitation, stored_selections
from .schedule import MISSED_ATTENDANCE_STATUSES
from .scoring import find_student, parse_action_day
from .student_progress import student_history


def suggest_assignment(circle, payload):
    student = find_student(circle, payload.get("id"))
    if student.get("archived"):
        raise ValueError("الطالب مؤرشف.")
    selected = parse_action_day(payload.get("date")).isoformat()
    history = student_history(circle, student)
    sessions = []
    for day, text in sorted(history["recited"].items(), reverse=True):
        if day > selected or history["attendance"].get(day) in MISSED_ATTENDANCE_STATUSES:
            continue
        parsed = analyze_recitation(text)
        selections = [item for item in stored_selections(parsed) if item.kind == "new"]
        if parsed["unparsed"]:
            if not sessions:
                raise ValueError("حدّد آيات آخر تسميع بوضوح قبل طلب الاقتراح.")
            break
        if selections:
            sessions.append((day, selections))
        if len(sessions) == 3:
            break
    if not sessions:
        raise ValueError("يحتاج الاقتراح إلى تسميع حفظ جديد محفوظ.")
    last = sessions[0][1][-1].portions
    direction = -1 if len(last) > 1 and last[-1][0] < last[0][0] else 1
    if len(last) == 1:
        previous_surah = next((items[-1].portions[-1][0] for _, items in sessions[1:]
                               if items[-1].portions[-1][0] != last[-1][0]), None)
        if previous_surah is not None and last[-1][0] < previous_surah:
            direction = -1
    count = int(median(len({(surah, ayah) for item in items for surah, a, b in item.portions
                            for ayah in range(a, b + 1)}) for _, items in sessions))
    surah, _, ayah = last[-1]
    ayah += 1
    if ayah > SURAHS_BY_NUMBER[surah][1]:
        surah, ayah = surah + direction, 1
    if surah not in SURAHS_BY_NUMBER:
        raise ValueError("وصل الطالب إلى آخر نطاق في هذا الاتجاه.")
    first_surah, first_ayah = surah, ayah
    while ayah + count - 1 > SURAHS_BY_NUMBER[surah][1]:
        limit = SURAHS_BY_NUMBER[surah][1]
        if surah + direction not in SURAHS_BY_NUMBER:
            count = limit - ayah + 1
            break
        count -= limit - ayah + 1
        surah, ayah = surah + direction, 1
    end = ayah + count - 1
    first_name = SURAHS_BY_NUMBER[first_surah][0]
    last_name = SURAHS_BY_NUMBER[surah][0]
    text = (f"سورة {first_name} ({first_ayah}–{end})" if surah == first_surah else
            f"من سورة {first_name} ({first_ayah}) إلى سورة {last_name} ({end})")
    return {"required": text, "source_date": sessions[0][0]}
