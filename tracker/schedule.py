"""Weekly calendars for attendance, recitation, and historical records."""

from datetime import date, timedelta


DAYS = ["السبت", "الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"]
DEFAULT_DAYS = (0, 1, 2, 3, 4)
MISSED_ATTENDANCE_STATUSES = frozenset({"absent", "excused"})

def week_start(day):
    return day - timedelta(days=(day.weekday() - 5) % 7)


def active_days(state, day):
    schedule = state.get("week_schedule", {})
    current = week_start(day).isoformat()
    latest = max((start for start in schedule if start <= current), default=None)
    return schedule.get(latest, DEFAULT_DAYS)


def recitation_days(state, day):
    schedule = state.get("recitation_schedule", {})
    current = week_start(day).isoformat()
    latest = max((start for start in schedule if start <= current), default=None)
    return sorted(set(schedule.get(latest, [2])) & set(active_days(state, day)))


def recitation_assignment_due(state, key, student):
    due = state.get("recitation_due", {}).get(key, {}).get(student)
    if state.get("attendance", {}).get(key, {}).get(student) in MISSED_ATTENDANCE_STATUSES:
        carry = state.get("absence_homework", {}).get(key, {}).get(student, {}).get("due")
        if carry and carry not in state.get("closed_days", {}):
            return carry
    return due


def without_closed_days(state):
    """Return the reporting view while keeping the original records intact."""
    closed = state.get("closed_days", {})
    if not closed:
        return state
    view = dict(state)
    for field in ("records", "attendance", "notes", "score_edits", "recited", "recitation_details",
                  "homework", "homework_progress", "recitation_history", "recitation_due"):
        if field in view:
            view[field] = {key: value for key, value in view[field].items() if key not in closed}
    if "recitation_due" in view:
        view["recitation_due"] = {day: {sid: due for sid, due in entries.items() if due not in closed}
                                  for day, entries in view["recitation_due"].items()}
    return view


def is_recitation_day(state, day):
    return day.isoformat() not in state.get("closed_days", {}) and (day.weekday() - 5) % 7 in recitation_days(state, day)


def next_recitation_day(state, day):
    """Check this week, the next, and each later schedule change."""
    saturday = week_start(day)
    candidates = {saturday, saturday + timedelta(days=7)}
    for field in ("recitation_schedule", "week_schedule"):
        candidates.update(date.fromisoformat(key) for key in state.get(field, {})
                          if key > saturday.isoformat())
    for key in state.get("closed_days", {}):
        candidates.add(week_start(date.fromisoformat(key)) + timedelta(days=7))
    for week in sorted(candidates):
        for offset in recitation_days(state, week):
            due = week + timedelta(days=offset)
            if due > day and is_recitation_day(state, due):
                return due
    return None


def recorded_day_keys(state):
    return set().union(*(state.get(field, {}) for field in
                         ("records", "attendance", "notes", "score_edits")))


def week_offsets(state, start):
    """Keep dates with existing activity visible after a schedule change."""
    offsets = set(active_days(state, start))
    offsets.update(
        i for i in range(7)
        if any(state.get(field, {}).get((start + timedelta(days=i)).isoformat())
               for field in ("records", "attendance", "notes", "score_edits"))
    )
    return sorted(i for i in offsets if (start + timedelta(days=i)).isoformat() not in state.get("closed_days", {}))
