"""Read selected and typed Quran ranges and summarize confirmed recitation."""

from bisect import bisect_right
from dataclasses import dataclass
from fractions import Fraction
import re

from .quran_metadata import PAGE_STARTS as LEGACY_STARTS, SURAHS
from .mushaf_shares import PAGE_STARTS, SHARES
from .typed_recitation import typed_ranges
from .schedule import MISSED_ATTENDANCE_STATUSES


SURAHS_BY_NAME = {name: (number, length) for number, name, length in SURAHS}
KINDS = {"حفظ جديد": "new", "مراجعة": "review"}
SURAHS_BY_NUMBER = {number: (name, length) for number, name, length in SURAHS}
SURAH_OFFSETS = {}
offset = 0
for number, _, count in SURAHS:
    SURAH_OFFSETS[number] = offset
    offset += count

FRACTIONS = {"1/6": 2, "1/4": 3, "1/3": 4, "1/2": 6, "2/3": 8, "3/4": 9}
RANGE = re.compile(r"(?:(حفظ جديد|مراجعة): )?سورة ([^()]+) \(([0-9]{1,3})–([0-9]{1,3})\)")
CROSS_RANGE = re.compile(r"(?:(حفظ جديد|مراجعة): )?من سورة ([^()]+) \(([0-9]{1,3})\) إلى سورة ([^()]+) \(([0-9]{1,3})\)")
PAGE_FRACTION = re.compile(r"ص ([0-9]{1,3})=([123]/[2346])")


@dataclass(frozen=True)
class Selection:
    kind: str
    portions: tuple
    fractions: dict

    @property
    def first(self):
        return SURAHS_BY_NUMBER[self.portions[0][0]][0]

    @property
    def last(self):
        return SURAHS_BY_NUMBER[self.portions[-1][0]][0]


def surah_portions(start_surah, start, end_surah, end):
    _, start_limit = SURAHS_BY_NUMBER[start_surah]
    _, end_limit = SURAHS_BY_NUMBER[end_surah]
    if not 1 <= start <= start_limit or not 1 <= end <= end_limit:
        return ()
    if start_surah == end_surah:
        return ((start_surah, start, end),) if start <= end else ()
    step = 1 if end_surah > start_surah else -1
    middle = ((surah, 1, SURAHS_BY_NUMBER[surah][1])
              for surah in range(start_surah + step, end_surah, step))
    return ((start_surah, start, start_limit), *middle, (end_surah, 1, end))


def page_coverage(portions, starts=PAGE_STARTS):
    """Collect the covered ayahs by page, even when the surahs run backwards."""
    pages = {}
    for surah, begin, end in portions:
        first = SURAH_OFFSETS[surah] + begin
        last = SURAH_OFFSETS[surah] + end
        for page in range(bisect_right(starts, first), bisect_right(starts, last) + 1):
            lower = max(starts[page-1], first)
            upper = min(starts[page]-1, last)
            pages.setdefault(page, set()).update(range(lower, upper+1))
    return pages


def page_size(page):
    return PAGE_STARTS[page] - PAGE_STARTS[page-1]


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


def selected_portions(text, *, review=False):
    """Read picker entries, including an optional teacher-entered page fraction."""
    for part in split_ranges(text):
        if part.startswith("مراجعة(") and part.endswith(")"):
            yield from selected_portions(part[len("مراجعة("):-1], review=True)
            continue
        text_range, marker, fraction_text = part.partition(" [")
        match = RANGE.fullmatch(text_range)
        if match:
            label, first_name, begin, end = match.groups()
            last_name = first_name
        else:
            match = CROSS_RANGE.fullmatch(text_range)
            if not match:
                for kind, bounds in typed_ranges(part, review):
                    portions = surah_portions(*bounds)
                    if portions:
                        yield Selection(kind, portions, {})
                continue
            label, first_name, begin, last_name, end = match.groups()
        if first_name not in SURAHS_BY_NAME or last_name not in SURAHS_BY_NAME:
            continue
        first_surah = SURAHS_BY_NAME[first_name][0]
        last_surah = SURAHS_BY_NAME[last_name][0]
        portions = surah_portions(first_surah, int(begin), last_surah, int(end))
        if not portions:
            continue
        fractions = {}
        if marker and fraction_text.endswith("]"):
            for item in re.split(r" \+ |،", fraction_text[:-1]):
                item_match = PAGE_FRACTION.fullmatch(item.strip())
                if item_match and item_match[2] in FRACTIONS:
                    fractions[int(item_match[1])] = FRACTIONS[item_match[2]]
        yield Selection("review" if review else KINDS.get(label, "new"), portions, fractions)


def selected_ranges(text):
    """The historic API shape remains one item per surah."""
    for selection in selected_portions(text):
        for surah, start, end in selection.portions:
            yield (selection.kind, surah, start, end)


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


def page_summary(selections):
    # A repeated ayah contributes once. Keep explicit fractions on older records.
    covered, manual = {}, {}
    for selection in selections:
        pages = page_coverage(selection.portions)
        for page, ayahs in pages.items():
            covered.setdefault(page, set()).update(ayahs)
        if not selection.fractions:
            continue
        legacy = page_coverage(selection.portions, LEGACY_STARTS)
        for page, units in selection.fractions.items():
            ayahs = pages.get(page) or legacy.get(page)
            if not ayahs:
                continue
            weight = Fraction(units, len(ayahs))
            for ayah in ayahs:
                manual[ayah] = max(weight, manual.get(ayah, 0))

    total = Fraction()
    for page, ayahs in covered.items():
        if len(ayahs) == page_size(page):
            total += 12
        else:
            total += min(12, sum(manual.get(a, Fraction(12 * SHARES[a], 1000000)) for a in ayahs))
    rounded = int(total + Fraction(1, 2))
    return {
        "units": rounded,
        "incomplete": False,
        "first": selections[0].first,
        "last": selections[-1].last,
    }


def monthly_page_progress(state, month):
    students = {}
    for _, student, text in sorted(confirmed_recitations(state, month)):
        for selection in selected_portions(text):
            students.setdefault(student, {}).setdefault(selection.kind, []).append(selection)
    return {student: {kind: page_summary(selections) for kind, selections in kinds.items()}
            for student, kinds in students.items()}
