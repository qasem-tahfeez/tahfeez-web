"""Extract explicitly selected Quran ranges and summarize confirmed recitation."""

import re

from .quran_metadata import SURAHS
from .schedule import MISSED_ATTENDANCE_STATUSES


SURAHS_BY_NAME = {name: (number, length) for number, name, length in SURAHS}
KINDS = {"حفظ جديد": "new", "مراجعة": "review"}
RANGE = re.compile(r"(حفظ جديد|مراجعة): سورة ([^()]+) \(([0-9]{1,3})–([0-9]{1,3})\)")


def split_ranges(text):
    """Keep a carried review together when it wraps several selected ranges."""
    depth = 0
    start = 0
    for index, char in enumerate(text):
        if char == "(":
            depth += 1
        elif char == ")":
            depth = max(0, depth-1)
        elif char == "؛" and depth == 0:
            yield text[start:index].strip()
            start = index+1
    yield text[start:].strip()


def selected_ranges(text, *, review=False):
    """Count picker entries only. Older free text stays readable without a guessed total."""
    for part in split_ranges(text):
        if part.startswith("مراجعة(") and part.endswith(")"):
            yield from selected_ranges(part[len("مراجعة("):-1], review=True)
            continue
        match = RANGE.fullmatch(part)
        if not match:
            continue
        label, name, start, end = match.groups()
        if name not in SURAHS_BY_NAME:
            continue
        surah, length = SURAHS_BY_NAME[name]
        start, end = int(start), int(end)
        if 1 <= start <= end <= length:
            yield ("review" if review else KINDS[label], surah, start, end)


def confirmed_recitations(state, month=None):
    closed = state.get("closed_days", {})
    attendance = state.get("attendance", {})
    active = {student["id"] for student in state["students"] if not student.get("archived")}
    for day, entries in state.get("recited", {}).items():
        if day in closed or (month and not day.startswith(month + "-")):
            continue
        for student, text in entries.items():
            if (student in active and isinstance(text, str) and text.strip()
                    and attendance.get(day, {}).get(student) not in MISSED_ATTENDANCE_STATUSES):
                yield day, student, text


def recitation_ranges(state, month=None):
    days = {}
    for day, student, text in confirmed_recitations(state, month):
        ranges = list(selected_ranges(text))
        if ranges:
            days.setdefault(day, {})[student] = ranges
    return days


def monthly_ayah_counts(state, month):
    students = {}
    for entries in recitation_ranges(state, month).values():
        for student, ranges in entries.items():
            totals = students.setdefault(student, {"new": set(), "review": set()})
            for kind, surah, start, end in ranges:
                totals[kind].update((surah, verse) for verse in range(start, end + 1))
    return {student: (len(totals["new"]), len(totals["review"]))
            for student, totals in students.items()}
