"""Parse unambiguous teacher entries without inferring missing sessions."""

import re
from .quran_metadata import SURAHS


def surah_key(name):
    name = re.sub(r"[\u064b-\u065f\u0670ـ]", "", name)
    return " ".join(name.translate(str.maketrans("أإآٱى", "ااااي")).split())


_NAMES = {surah_key(name): (number, count) for number, name, count in SURAHS}
_ENTRY = re.compile(
    r"(?:سورة\s+)?([ء-ي ]+?)"
    r"(?:\s*(?:من\s+)?\(?\s*(?:اية\s+)?(\d{1,3})"
    r"(?:\s*(?:-|الي|حتى|حتي)\s*(?:اية\s+)?(\d{1,3}|اخر السورة|النهاية))?\s*\)?)?"
)


def _endpoint(text, last):
    match = _ENTRY.fullmatch(text.strip())
    if not match or match[1].strip() not in _NAMES or match[3]:
        return None
    number, limit = _NAMES[match[1].strip()]
    return number, int(match[2]) if match[2] else (limit if last else 1)


def _read(text, kind, rejected=None):
    text = re.sub(r"^(مراجعة|حفظ جديد|حفظ)\s+\(", r"\1(", text.strip())
    parts = re.split(r"\s*(?:[،,؛;+\n]|-(?!\s*\d))\s*", text)
    if len(parts) > 1 and not (text.startswith("مراجعة(") and text.endswith(")") and text.count("(")==1):
        for part in parts:
            if part:
                yield from _read(part, kind, rejected)
        return
    if text.startswith(("مراجعة", "حفظ جديد", "حفظ")):
        label = re.match(r"مراجعة|حفظ جديد|حفظ", text)[0]
        kind = "review" if label == "مراجعة" else "new"
        text = text[len(label):].lstrip(" :")
        if text.startswith("(") and text.endswith(")"):
            yield from _read(text[1:-1].strip(), kind, rejected)
            return
    if text.startswith("من "):
        bounds = re.split(r"\s+(?:الي|حتي)\s+", text[3:], maxsplit=1)
        if len(bounds) == 2:
            first, last = _endpoint(bounds[0], False), _endpoint(bounds[1], True)
            if first and last:
                yield kind, (*first, *last)
                return
    match = _ENTRY.fullmatch(text)
    if not match or match[1].strip() not in _NAMES:
        if rejected is not None:
            rejected.append(text or "نطاق غير مكتمل")
        return
    number, limit = _NAMES[match[1].strip()]
    start = int(match[2] or 1)
    end = int(match[3]) if match[3] and match[3].isdigit() else (
        start if match[2] and not match[3] else limit
    )
    yield kind, (number, start, number, end)


def typed_ranges(text, review=False, rejected=None):
    text = surah_key(text.replace("\n", "؛")).replace("–", "-").replace("—", "-")
    yield from _read(text, "review" if review else "new", rejected)
