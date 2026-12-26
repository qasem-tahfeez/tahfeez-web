"""Preview and import the six-column student workbook within an authorized circle."""

from base64 import b64decode
from binascii import Error as Base64Error
from datetime import datetime, timedelta
from difflib import SequenceMatcher
from io import BytesIO
import re
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile

from .student_profiles import PROFILE_COLUMNS


NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
MAX_FILE = 300_000
MAX_XML = 1_500_000
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def read_xml(archive, name):
    if archive.getinfo(name).file_size > MAX_XML:
        raise ValueError("ملف Excel أكبر من الحد المسموح.")
    return ElementTree.fromstring(archive.read(name))


def normalized(value):
    value = re.sub(r"[\u064b-\u065f\u0670ـ]", "", value)
    value = value.translate(str.maketrans("أإآٱىةؤئ", "اااايهوي"))
    value = re.sub(r"^(عبد|ابو)\s+", r"\1", value.strip())
    return tuple(value.split())


def student_birth_date(value, numeric):
    if not value:
        return ""
    if numeric:
        try:
            day = datetime(1899, 12, 30) + timedelta(days=float(value))
            if 1900 <= day.year <= datetime.now().year:
                return f"{day.day:02d}\\{day.month:02d}\\{day.year}"
        except (ValueError, OverflowError):
            return value
    parts = re.fullmatch(r"(\d{1,4})\D+(\d{1,2})\D+(\d{1,4})", value.translate(ARABIC_DIGITS))
    if parts:
        first, middle, last = parts.groups()
        year, month, day = (first, middle, last) if len(first) == 4 else (last, middle, first)
        try:
            if len(year) == 4:
                parsed = datetime(int(year), int(month), int(day))
                return f"{parsed.day:02d}\\{parsed.month:02d}\\{parsed.year}"
        except ValueError:
            pass
    return value


def parse_student_rows(encoded):
    if not isinstance(encoded, str) or len(encoded) > (4 * MAX_FILE // 3 + 4):
        raise ValueError("اختر ملف Excel بصيغة XLSX لا يتجاوز 300 كيلوبايت.")
    try:
        data = b64decode(encoded, validate=True)
        if len(data) > MAX_FILE:
            raise ValueError("ملف Excel أكبر من الحد المسموح.")
        with ZipFile(BytesIO(data)) as archive:
            shared = []
            if "xl/sharedStrings.xml" in archive.namelist():
                shared = ["".join(node.text or "" for node in item.iter(NS + "t"))
                          for item in read_xml(archive, "xl/sharedStrings.xml")]
            sheet = read_xml(archive, "xl/worksheets/sheet1.xml")
        rows = []
        for row in sheet.findall(NS + "sheetData/" + NS + "row"):
            cells = {}
            for cell in row:
                address = cell.get("r", "")
                column = re.fullmatch(r"([A-F])[0-9]+", address)
                if not column:
                    continue
                if cell.find(NS + "f") is not None:
                    raise ValueError("حوّل المعادلات إلى قيم نصية قبل الاستيراد.")
                kind = cell.get("t")
                value = cell.findtext(NS + "v", "")
                if kind == "s":
                    value = shared[int(value)]
                elif kind == "inlineStr":
                    value = "".join(node.text or "" for node in cell.iter(NS + "t"))
                cells[column[1]] = (value.strip(), kind in (None, "n"))
            if cells:
                rows.append((int(row.get("r", "0")), cells))
    except (Base64Error, BadZipFile, ElementTree.ParseError, KeyError, IndexError, OSError) as failure:
        raise ValueError("تعذّر قراءة ورقة XLSX الأولى.") from failure
    if not rows:
        raise ValueError("ملف Excel فارغ.")
    headings = [normalized(rows[0][1].get(column, ("", False))[0]) for column in "ABCDEF"]
    expected = [normalized(label) for _, label, _, _ in PROFILE_COLUMNS]
    if headings != expected:
        raise ValueError("ترتيب أعمدة الملف غير مطابق. استخدم ملف «تنزيل سجل الطلاب Excel».")
    profiles = []
    for row, cells in rows[1:]:
        profile = {}
        for index, (key, _, _, _) in enumerate(PROFILE_COLUMNS):
            value, numeric = cells.get(chr(65 + index), ("", False))
            if key == "birth_date":
                value = student_birth_date(value, numeric)
            if value:
                profile[key] = value
        if profile:
            if not profile.get("full_name"):
                raise ValueError(f"اسم الطالب مفقود في الصف {row}.")
            profiles.append((row, profile))
    if not 1 <= len(profiles) <= 100:
        raise ValueError("يجب أن يتضمن الملف من 1 إلى 100 طالب.")
    return profiles


def plan_student_import(circle, workbook, overrides=None):
    overrides = {} if overrides is None else overrides
    if not isinstance(overrides, dict) or any(
        not isinstance(key, str) or not key.isdecimal() or not isinstance(value, str)
        for key, value in overrides.items()
    ):
        raise ValueError("اختيارات ربط الطلاب غير صحيحة.")
    existing = [(student, normalized(student.get("profile", {}).get("full_name", student["name"])),
                 normalized(student["name"])) for student in circle["students"]]
    by_id = {student["id"]: student for student, _, _ in existing}
    entries, review = [], []
    matched = skipped_archived = 0
    used_ids, used_names = set(), set()
    for row, profile in parse_student_rows(workbook):
        full_name = profile["full_name"]
        tokens = normalized(full_name)
        exact = [student for student, known, short in existing if tokens in (known, short)]
        compatible = [
            student for student, _, short in existing
            if len(short) >= 2 and len(tokens) >= 2 and short[0] == tokens[0]
            and short[-1] == tokens[-1]
        ]
        candidates = exact or compatible
        related = candidates or similar_students(tokens, existing)
        override = overrides.get(str(row))
        if override and override != "new" and (
            override not in by_id or by_id[override].get("archived")
        ):
            raise ValueError(f"الطالب المختار في الصف {row} غير نشط في هذه الحلقة.")

        if override == "new":
            student = None
        elif override:
            student = by_id[override]
        else:
            student = candidates[0] if len(candidates) == 1 else None

        if student is not None and student.get("archived"):
            skipped_archived += 1
        elif student is not None and student["id"] not in used_ids:
            used_ids.add(student["id"])
            matched += 1
            entries.append({"id": student["id"], "profile": profile})
        elif student is None and tokens not in used_names and (not related or override == "new" and not exact):
            used_names.add(tokens)
            entries.append({"name": full_name, "profile": profile})
        else:
            review.append({"row": row, "full_name": full_name,
                           "suggested": [item["id"] for item in related if not item.get("archived")]})
    summary = {"matched": matched, "new_students": len(entries)-matched,
               "ambiguous_rows": [item["row"] for item in review]}
    if skipped_archived:
        summary["skipped_archived"] = skipped_archived
    if review:
        summary["review"] = review
    return entries, summary


def similar_students(tokens, existing):
    matches = []
    if len(tokens) < 2:
        return matches
    for student, _, short in existing:
        if len(short) < 2:
            continue
        first = SequenceMatcher(None, tokens[0], short[0]).ratio()
        last = SequenceMatcher(None, tokens[-1], short[-1]).ratio()
        if (first == 1 and last >= 0.55) or (last == 1 and first >= 0.65):
            matches.append(student)
    return matches
