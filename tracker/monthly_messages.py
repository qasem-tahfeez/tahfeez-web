"""Editable parent messages built from one circle's confirmed monthly records."""

from .schedule import without_closed_days
from .recitation_ranges import confirmed_recitations, monthly_ayah_counts
from .student_profiles import active_students


def days_phrase(n, single, dual, plural):
    if n == 1:
        return single
    if n == 2:
        return dual
    return f"{n} {plural}" if n <= 10 else f"{n} يومًا"


def monthly_messages(state, month):
    state = without_closed_days(state)
    period = "\\".join(reversed(month.split("-")))
    attendance = [f"السلام عليكم ورحمة الله وبركاته....\nأولياء الأمور الكرام،\nنضع بين أيديكم *تقرير وتوثيق حضور الطلاب خلال شهر {period}*، وذلك بهدف متابعة الالتزام بالحضور وتشجيع أبنائنا على المواظبة والاستمرار.\n\n*📋 الحضور والغياب المسجّل:*"]
    recitation = [f"السلام عليكم ورحمة الله وبركاته ...\nأولياء الأمور الكرام،\nنضع بين أيديكم *تقرير وتوثيق إنجاز الطلاب خلال شهر {period} في التسميع*، وذلك بهدف متابعة مستوى الحفظ وتشجيع أبنائنا على الاستمرار والاجتهاد.\n\n*إنجاز الطلاب:*"]
    regular, sessions = [], set()
    by_student = {}
    for day, student, text in sorted(confirmed_recitations(state, month)):
        if text.strip():
            by_student.setdefault(student, []).append((day, text.strip()))
    ayahs = monthly_ayah_counts(state, month)
    roll = [v for d, v in state.get("attendance", {}).items() if d.startswith(month + "-")]
    for student in active_students(state):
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
        summary = "لم يُسجّل تسميع"
        if heard:
            summary = heard[0][1] if len(heard) == 1 else f"أول تسميع: {heard[0][1]}؛ آخر تسميع: {heard[-1][1]}"
        if sid in ayahs:
            memorized, reviewed = ayahs[sid]
            result = []
            if memorized:
                result.append(f"حفظ جديد: {memorized} آية")
            if reviewed:
                result.append(f"مراجعة: {reviewed} آية")
            summary += " · " + "، ".join(result)
        recitation.append(f"- *{name}:* {summary}")
    if regular:
        attendance.extend(["\n*أبرز الطلاب في المواظبة:* 💙", "الطلاب الذين حضروا ولم يُسجّل عليهم غياب:", "*" + "، ".join(regular) + "*"])
    attendance.append("\nنسأل الله أن يبارك في أبنائنا، وأن يعينهم على المواظبة على الحضور وحفظ كتاب الله وإتقانه.\n\n*وبارك الله فيكم على متابعتكم وحرصكم المستمر على أبنائكم. 🌷*")
    recitation.append(f"\n📌 *عدد أيام التسميع المسجّلة خلال الشهر: {len(sessions)}.*\n\nنسأل الله أن يبارك في أبنائنا، وأن يجعل القرآن ربيع قلوبهم، وأن يوفقهم في حفظه وإتقانه والعمل به.")
    return {"attendance": "\n".join(attendance), "recitation": "\n".join(recitation)}
