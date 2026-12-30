"""Build the daily, weekly, and student sheets in an Excel workbook."""


from datetime import date, timedelta
from io import BytesIO
from urllib.parse import parse_qs, urlparse
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile


from .student_profiles import PROFILE_COLUMNS, active_students, current_profile, without_archived_activity
from .recitation_ranges import monthly_ayah_counts, monthly_page_progress
from .schedule import DAYS, active_days, recorded_day_keys, week_offsets, week_start, without_closed_days
from .scoring import (
    ATTENDANCE_LABELS, attendance_day_count, ITEMS, RECITATION_ITEMS, criteria_for, daily_score, scoring_blocked,
)


def ranking(rows):
    rows.sort(key=lambda row: (-row["total"], row["name"]))
    previous = None
    rank = 0
    for position, row in enumerate(rows, 1):
        if row["total"] != previous:
            rank = position
        row["rank"] = rank
        previous = row["total"]
    return rows


def report_weeks(state, only_week):
    return [only_week] if only_week else sorted({
        week_start(date.fromisoformat(day)) for day in recorded_day_keys(state)
    })


def report_offsets(state, weeks):
    if not weeks:
        return list(active_days(state, date.today()))
    return sorted({offset for start in weeks for offset in week_offsets(state, start)})


def weekly_rows(state, only_week=None):
    weeks = report_weeks(state, only_week)
    columns = report_offsets(state, weeks)
    students = active_students(state)
    result = []
    for start in weeks:
        offsets = week_offsets(state, start)
        maximum = sum(len(criteria_for(state, start + timedelta(days=i))) for i in offsets)
        rows = []
        for student in students:
            scores = []
            for offset in columns:
                day = (start + timedelta(days=offset)).isoformat()
                scores.append(daily_score(state, day, student["id"]))
            if any(score is not None for score in scores):
                rows.append({"name": student["name"], "scores": scores,
                             "total": sum(score or 0 for score in scores)})
        for row in ranking(rows):
            result.append([start.isoformat(), row["name"], *row["scores"], row["total"], row["rank"], maximum])
    return result


def excel_col(number):
    result = ""
    while number:
        number, rem = divmod(number - 1, 26)
        result = chr(65 + rem) + result
    return result


def sheet_xml(rows, widths):
    lines = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
             '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
             '<sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews>',
             '<cols>']
    for index, width in enumerate(widths, 1):
        lines.append(f'<col min="{index}" max="{index}" width="{width}" customWidth="1"/>')
    lines.append('</cols><sheetData>')
    for row_index, row in enumerate(rows, 1):
        lines.append(f'<row r="{row_index}">')
        for col_index, value in enumerate(row, 1):
            if value is None:
                continue
            ref = f'{excel_col(col_index)}{row_index}'
            style = ' s="1"' if row_index == 1 else ''
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                lines.append(f'<c r="{ref}"{style}><v>{value}</v></c>')
            else:
                lines.append(f'<c r="{ref}" t="inlineStr"{style}><is><t>{escape(str(value))}</t></is></c>')
        lines.append('</row>')
    lines.append('</sheetData></worksheet>')
    return ''.join(lines)


def requested_week(path):
    values = parse_qs(urlparse(path).query, keep_blank_values=True).get("week")
    if values is None:
        return None
    try:
        start = date.fromisoformat(values[0])
        if len(values) == 1 and start.isoformat() == values[0] and start == week_start(start):
            return start
    except ValueError:
        pass
    raise ValueError("اختر تاريخ سبت صحيحًا لبداية الأسبوع.")


def requested_month(path):
    query = parse_qs(urlparse(path).query, keep_blank_values=True)
    values = query.get("month")
    if values is None:
        return None
    try:
        month = date.fromisoformat(values[0] + "-01")
        if len(values) == 1 and "week" not in query and month.isoformat()[:7] == values[0]:
            return values[0]
    except ValueError:
        pass
    raise ValueError("اختر شهرًا صحيحًا للتقرير.")


def monthly_workbook_bytes(state, month, circle_name):
    """Summarize attendance and count available points on evaluated days only."""
    state = without_archived_activity(without_closed_days(state))
    rows = [["الطالب", "حاضر", "غائب", "بعذر", "النقاط", "النقاط المتاحة", "نسبة النقاط (%)", "نسبة الحضور (%)",
             "آيات حفظ جديد", "آيات مراجعة", "صفحات حفظ جديد", "صفحات مراجعة"]]
    ayahs = monthly_ayah_counts(state, month)
    pages = monthly_page_progress(state, month)
    records = state["records"]
    attendance = state.get("attendance", {})
    days = {day: len(criteria_for(state, date.fromisoformat(day)))
            for day in records.keys() | attendance.keys() if day.startswith(month + "-")}
    for student in active_students(state):
        sid = student["id"]
        counts = dict.fromkeys(ATTENDANCE_LABELS, 0)
        points = maximum = 0
        for day, available in days.items():
            status = attendance.get(day, {}).get(sid)
            if status in counts:
                counts[status] += 1
            bits = records.get(day, {}).get(sid)
            if state.get("evaluation_enabled") is not False and bits is not None and not scoring_blocked(state, day, sid):
                points += sum(bits)
                maximum += available
        percentage = (200 * points + maximum) // (2 * maximum) if maximum else None
        registered = sum(counts.values())
        attendance_pct = (200 * counts["present"] + registered) // (2 * registered) if registered else None
        page_units = [pages.get(sid, {}).get(kind, {}).get("units") for kind in ("new", "review")]
        rows.append([student["name"], *counts.values(), points if maximum else None,
                     maximum if maximum else None, percentage, attendance_pct,
                     *ayahs.get(sid, (None, None)),
                     *(round(value / 12, 4) if value is not None else None for value in page_units)])
    details = [["الحلقة", "الشهر"], [circle_name, month],
               ["عدد أيام الحضور المسجّلة خلال الشهر", attendance_day_count(state, month)],
               ["النسبة تُحسب من النقاط المتاحة في الأيام التي سُجّل فيها تقييم للطالب."],
               ["إنجاز التسميع يحسب الآيات المقروءة دون تكرار لكل نوع. تُقدّر الصفحات بالأسطر وتُقرّب إلى 1/12 صفحة."]]
    return pack_workbook([("التقرير الشهري", rows, [30, 12, 12, 12, 14, 18, 22, 22, 20, 20, 22, 22]),
                          ("بيانات التقرير", details, [72, 18])])


def daily_sheet(state, only_week):
    criteria_labels = dict.fromkeys([*ITEMS, *RECITATION_ITEMS])
    for source in ("criteria_schedule", "date_criteria"):
        for labels in state.get(source, {}).values():
            criteria_labels.update(dict.fromkeys(labels))
    daily = [["التاريخ", "اليوم", "الطالب", "المجموع", "الحد الأقصى", "ملاحظة التسميع",
              "الحضور", "آخر تعديل للنقاط", "وقت التعديل (UTC)", "نوع التعديل", *criteria_labels]]
    names = {student["id"]: student["name"] for student in active_students(state)}
    notes = state.get("notes", {})
    attendance = state.get("attendance", {})
    edits = state.get("score_edits", {})
    participants = set()
    for day in sorted(recorded_day_keys(state)):
        parsed = date.fromisoformat(day)
        if only_week and week_start(parsed) != only_week:
            continue
        labels = criteria_for(state, parsed)
        day_name = DAYS[(parsed.weekday() - 5) % 7]
        day_records = state["records"].get(day, {})
        day_notes = notes.get(day, {})
        day_attendance = attendance.get(day, {})
        day_edits = edits.get(day, {})
        for sid in dict.fromkeys([*day_records, *day_notes, *day_attendance, *day_edits]):
            if sid not in names:
                continue
            participants.add(sid)
            bits = None if state.get("evaluation_enabled") is False else ([0] * len(labels) if scoring_blocked(state, day, sid) else day_records.get(sid))
            points = dict(zip(labels, bits or []))
            edit = day_edits.get(sid, {})
            daily.append([day, day_name, names[sid], sum(bits) if bits is not None else None,
                          len(labels) if state.get("evaluation_enabled") is not False else None, day_notes.get(sid), ATTENDANCE_LABELS.get(day_attendance.get(sid)),
                          edit.get("by"), edit.get("at"),
                          {"save": "حفظ النقاط", "clear": "إلغاء التقييم"}.get(edit.get("kind")),
                          *[points.get(label) for label in criteria_labels]])
    widths = [17, 15, 28, 14, 16, 48, 14, 23, 26, 20] + [30] * len(criteria_labels)
    return daily, widths, participants


def workbook_bytes(state, only_week=None):
    """Generate an XLSX for one circle, optionally limited to one week."""
    state = without_archived_activity(without_closed_days(state))
    if state.get("evaluation_enabled") is False:
        state = {**state, "records": {}, "score_edits": {}}
    daily, daily_widths, participants = daily_sheet(state, only_week)
    columns = report_offsets(state, report_weeks(state, only_week))
    weekly = [["بداية الأسبوع", "الطالب", *[DAYS[i] for i in columns],
               "المجموع", "الترتيب", "الحد الأقصى"], *weekly_rows(state, only_week)]
    students = [["رقم الطالب", "اسم الطالب", "الحالة"], *[
        [student["id"], student["name"], "نشط"]
        for student in active_students(state)
        if only_week is None or student["id"] in participants
    ]]
    sheets = [("التقييم اليومي", daily, daily_widths),
              ("الترتيب الأسبوعي", weekly, [19, 28] + [15] * len(columns) + [14, 14, 16]),
              ("الطلاب", students, [22, 30, 15])]
    return pack_workbook(sheets)


def student_workbook_bytes(state):
    rows = [[label for _, label, _, _ in PROFILE_COLUMNS]]
    for student in active_students(state):
        profile = current_profile(student)
        rows.append([
            profile.get(key, student["name"] if key == "full_name" else "")
            for key, _, _, _ in PROFILE_COLUMNS
        ])
    return pack_workbook([("بيانات الطلاب", rows, [width for _, _, _, width in PROFILE_COLUMNS])])


def pack_workbook(sheets):
    output = BytesIO()
    with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
        write_package(archive, sheets)
        for index, (_, rows, widths) in enumerate(sheets, 1):
            archive.writestr(f'xl/worksheets/sheet{index}.xml', sheet_xml(rows, widths))
    return output.getvalue()

def write_package(archive, sheets):
    """Write workbook metadata and styles shared by all sheets."""
    sheet_indexes = range(1, len(sheets) + 1)
    overrides = "".join(
        f'<Override PartName="/xl/worksheets/sheet{index}.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        for index in sheet_indexes
    )
    sheet_links = "".join(
        f'<Relationship Id="rId{index}" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        f'Target="worksheets/sheet{index}.xml"/>'
        for index in sheet_indexes
    )
    sheet_names = "".join(
        f'<sheet name="{escape(name)}" sheetId="{index}" r:id="rId{index}"/>'
        for index, (name, _, _) in enumerate(sheets, 1)
    )
    style_link_id = len(sheets) + 1
    archive.writestr(
        '[Content_Types].xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + overrides
        + '</Types>',
    )
    archive.writestr(
        '_rels/.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '</Relationships>',
    )
    archive.writestr(
        'xl/workbook.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets>'
        + sheet_names
        + '</sheets></workbook>',
    )
    archive.writestr(
        'xl/_rels/workbook.xml.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + sheet_links
        + f'<Relationship Id="rId{style_link_id}" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
        'Target="styles.xml"/></Relationships>',
    )
    archive.writestr(
        'xl/styles.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="2">'
        '<font>'
        '<sz val="11"/>'
        '<name val="Arial"/>'
        '</font>'
        '<font>'
        '<b/>'
        '<color rgb="FFFFFFFF"/>'
        '<sz val="11"/>'
        '<name val="Arial"/>'
        '</font>'
        '</fonts>'
        '<fills count="3">'
        '<fill>'
        '<patternFill patternType="none"/>'
        '</fill>'
        '<fill>'
        '<patternFill patternType="gray125"/>'
        '</fill>'
        '<fill>'
        '<patternFill patternType="solid">'
        '<fgColor rgb="FF176A52"/>'
        '<bgColor indexed="64"/>'
        '</patternFill>'
        '</fill>'
        '</fills>'
        '<borders count="1">'
        '<border>'
        '<left/>'
        '<right/>'
        '<top/>'
        '<bottom/>'
        '<diagonal/>'
        '</border>'
        '</borders>'
        '<cellStyleXfs count="1">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'
        '</cellStyleXfs>'
        '<cellXfs count="2">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        '</cellXfs>'
        '</styleSheet>',
    )
