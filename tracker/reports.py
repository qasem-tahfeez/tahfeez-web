"""Read-only circle reports. The browser and Excel share the same calculations."""
from datetime import date
import re

from .excel_report import pack_workbook
from .recitation_ranges import (confirmed_recitations, page_summary, session_selections,
                                 session_details, DETAILS_START)
from .scoring import criteria_for, scoring_blocked, ATTENDANCE_LABELS
from .schedule import without_closed_days
from .student_profiles import active_students, without_archived_activity


def ratio(n, d):
    return n / d if d else None


def number(n):
    return round(n, 2) if n is not None else None


def period(query, prefix):
    try:
        start, end = [query[prefix + key][0] for key in ("from", "to")]
        if all(date.fromisoformat(day).isoformat() == day for day in (start, end)) and start <= end:
            return start, end
    except (KeyError, ValueError, IndexError):
        pass
    raise ValueError("اختر تاريخ بداية ونهاية صحيحين لكل فترة.")


# A complete recitation of Juz Amma counts once per session, separately from review.
AMMA = re.compile(r"سرد\s+(?:ل?جزء\s+عم|الجزء\s+الثلاثين)(?!\w)")


def summarize(state, bounds):
    first, last = bounds
    students = active_students(state)
    rows = {s["id"]: dict(name=s["name"], present=0, absent=0, excused=0, points=0,
                           maximum=0, new=[], review=[], recital=0, log={}, unknown=False)
            for s in students}
    days, sessions = set(), set()
    for day, entries in state.get("attendance", {}).items():
        if first <= day <= last:
            for sid, status in entries.items():
                if sid in rows and status in ATTENDANCE_LABELS:
                    days.add(day)
                    rows[sid][status] += 1
                    rows[sid]["log"].setdefault(day, {})["status"] = ATTENDANCE_LABELS[status]
    for day, entries in state.get("records", {}).items():
        if first <= day <= last and state.get("evaluation_enabled") is not False:
            labels = criteria_for(state, date.fromisoformat(day))
            for sid, bits in entries.items():
                if sid in rows and bits is not None and not scoring_blocked(state, day, sid):
                    rows[sid]["points"] += sum(bits)
                    rows[sid]["maximum"] += len(labels)
                    rows[sid]["log"].setdefault(day, {})["score"] = f"{sum(bits)} / {len(labels)}"
    for day, sid, text in confirmed_recitations(state):
        if not first <= day <= last:
            continue
        row = rows[sid]
        sessions.add(day)
        row["log"].setdefault(day, {})["heard"] = text
        normalized = re.sub(r"[\u064b-\u065f]", "", text)
        if AMMA.search(normalized):
            row["recital"] += 30
            text = AMMA.sub("", normalized).strip(" ،+.-")
            if not text:
                continue
        selections = list(session_selections(state, day, sid, text))
        if not selections or (day >= DETAILS_START and session_details(state, day, sid, text)["unparsed"]):
            row["unknown"] = True
        for item in selections:
            row[item.kind].append(item)
    for r in rows.values():
        for kind in ("new", "review"):
            r[kind] = page_summary(r[kind])["units"] / 12 if r[kind] else 0
        r["pages"] = r["new"] + r["review"] + r["recital"]
        r["heard"] = sum("heard" in entry for entry in r["log"].values())
        r["registered"] = r["present"] + r["absent"] + r["excused"]
    total = {k: sum(r[k] for r in rows.values()) for k in
             ("present", "absent", "excused", "points", "maximum", "registered",
              "new", "review", "recital", "pages", "heard", "unknown")}
    total.update(name="إجمالي الحلقة", days=len(days), sessions=len(sessions))
    for r in [*rows.values(), total]:
        r["absence"] = ratio(100 * (r["absent"] + r["excused"]), r["registered"])
        r["evaluation"] = ratio(100 * r["points"], r["maximum"])
        r["rate"] = None if r["unknown"] or not (r["registered"] or r["heard"] or r["maximum"]) else ratio(r["pages"], len(sessions))
    return rows, total


def changes(old, new):
    a, b = old["absence"], new["absence"]
    absence = b - a if a is not None and b is not None else None
    before, after = old["rate"], new["rate"]
    rate = 100 * (after / before - 1) if before and after is not None else None
    return number(absence), number(rate)


def pages(row):
    return None if row["unknown"] else number(row["pages"])


def build_report(circle, query, name):
    state = without_archived_activity(without_closed_days(circle))
    mode = query["report"][0]
    dates = period(query, "")
    students, total = summarize(state, dates)
    heading = f"{name}  |  {dates[0]} — {dates[1]}"
    rows, colors, footer = [], {}, None
    if mode == "trend":
        headers = ["الشهر", "أيام الدوام", "الغياب %", "أيام التسميع", "الصفحات", "صفحة / يوم تسميع", "التقييم %"]
        months = sorted({day[:7] for field in ("attendance", "records", "recited")
                         for day, entries in state.get(field, {}).items()
                         if entries and dates[0] <= day <= dates[1]})
        for month in months:
            _, part = summarize(state, (max(dates[0], month + "-01"), min(dates[1], month + "-31")))
            rows.append([month, part["days"], number(part["absence"]), part["sessions"],
                         pages(part), number(part["rate"]), number(part["evaluation"])])
    elif mode in ("compare", "follow"):
        previous = period(query, "old_")
        prior, old = summarize(state, previous)
        heading = f"{name}  |  الفترة الأولى {previous[0]} — {previous[1]}  |  الثانية {dates[0]} — {dates[1]}"
        heading += f"  |  أيام التسميع {old['sessions']} ثم {total['sessions']}"
        total["priorUnknown"] = old["unknown"]
        headers = ["الطالب", "غياب ١ %", "غياب ٢ %", "الفرق بالنقاط المئوية", "صفحات ١", "صفحات ٢", "تغيّر المعدل اليومي %"]
        colors = {3: -1, 6: 1}

        def comparison(a, b):
            absence, rate = changes(a, b)
            return [b["name"], number(a["absence"]), number(b["absence"]), absence,
                    pages(a), pages(b), rate]
        if mode == "compare":
            rows = [comparison(prior[sid], r) for sid, r in students.items()]
            footer = comparison(old, total)
        else:
            headers.append("سبب المتابعة")
            for sid, r in students.items():
                a, b = changes(prior[sid], r)
                reasons = []
                if a and a > 0:
                    reasons.append("زاد الغياب")
                if b and b < 0:
                    reasons.append("تراجع التسميع")
                if total["sessions"] and not r["heard"] and r["registered"]:
                    reasons.append("لا يوجد تسميع مسجّل")
                if r["unknown"]:
                    reasons.append("راجع نص التسميع")
                if reasons:
                    rows.append(comparison(prior[sid], r) + ["، ".join(reasons)])
    elif mode == "student":
        r = students.get(query.get("student", [""])[0])
        if not r:
            raise ValueError("اختر طالبًا نشطًا.")
        heading += "  |  " + r["name"]
        goal = query.get("goal", [""])[0]
        if goal:
            if not re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,2})?", goal) or float(goal) <= 0:
                raise ValueError("أدخل هدفًا موجبًا بالصفحات أو اتركه فارغًا.")
            achieved = "غير محدد" if r["unknown"] else f"{100*r['pages']/float(goal):.2f}%"
            heading += f"  |  الهدف {goal} صفحة  |  الإنجاز {achieved}"
        headers = ["اليوم", "الحضور", "التقييم", "ما تم تسميعه"]
        rows = [[day, e.get("status"), e.get("score"), e.get("heard")] for day, e in sorted(r["log"].items())]
        total = {**r, "days": r["registered"], "sessions": r["heard"]}
    else:
        fields = {
            "overview": ["registered", "absence", "evaluation", "heard", "pages", "rate"],
            "attendance": ["registered", "present", "absent", "excused", "absence"],
            "recitation": ["heard", "new", "review", "recital", "pages", "rate"],
            "messages": ["present", "absent", "excused", "new", "review", "recital", "pages"],
        }
        if mode not in fields:
            raise ValueError("اختر تقريرًا صحيحًا.")
        labels = dict(registered="أيام مسجّلة", present="حضور", absent="غياب دون عذر", excused="بعذر",
                      absence="الغياب %", evaluation="التقييم %", heard="مرات التسميع", new="حفظ جديد",
                      review="مراجعة", recital="سرد", pages="إجمالي الصفحات", rate="صفحة / يوم تسميع")
        headers = ["الطالب"] + [labels[k] for k in fields[mode]]

        def values(r):
            return [r["name"]] + [pages(r) if k == "pages" else number(r[k]) for k in fields[mode]]
        rows = [values(r) for r in students.values()]
        footer = values(total)
    summary = {k: number(total[k]) for k in ("days", "sessions", "absence", "evaluation", "new", "review", "recital", "rate", "unknown")}
    summary.update(pages=pages(total), students=len(students), priorUnknown=total.get("priorUnknown", 0))
    return dict(heading=heading, headers=headers, rows=rows, footer=footer, colors=colors, summary=summary)


def report_excel(data):
    rows = [data["headers"], *data["rows"]]
    if data["footer"]:
        rows.append(data["footer"])
    widths = [32] + [24] * (len(rows[0]) - 1)
    widths[-1] = 52
    return pack_workbook([("التقرير", rows, widths),
                          ("الفترة", [[data["heading"]], ["يشمل الغياب الأعذار. يُحسب معدل التسميع لكل يوم تسميع مسجّل للحلقة."],
                                     ["الخانة الفارغة تعني عدم توفر بيانات كافية للحساب."]], [120])])
