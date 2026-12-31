import unittest
from datetime import date

from tracker.access import AccessError, apply_access_action, public_state
from tracker.cloud_http import CloudHandler
from tracker.scoring import initial_state


QASEM = {"username": "qasem", "admin": True, "can_score": True}
TEACHER = {"username": "teacher", "admin": False, "can_score": True, "circles": ["default"]}


class ParentAccessTest(unittest.TestCase):
    def setUp(self):
        self.state = initial_state()
        self.state.update(
            students=[
                {"id": "one", "name": "أحمد", "profile": {"identity_number": "0042", "phone": "خاص"}},
                {"id": "two", "name": "يوسف", "profile": {"identity_number": "5678"}},
            ],
            attendance={"2026-12-27": {"one": "present", "two": "absent"}},
            recited={"2026-12-27": {"one": "سورة الملك"}},
            homework={"2026-12-29": {"one": "مراجعة سورة الملك"}},
            notes={"2026-12-27": {"one": "ملاحظة داخلية"}},
            closed_days={"2026-12-26": True},
        )
        self.state["attendance"]["2026-12-26"] = {"one": "absent"}
        self.handler = CloudHandler.__new__(CloudHandler)
        self.handler.path = "/api/state?parent_access"
        self.handler.send_json = lambda status, body: self.responses.append((status, body))
        self.responses = []

    def set_access(self, actor, enabled):
        apply_access_action(self.state, actor, self.state,
                            {"action": "set_parent_access", "enabled": enabled}, None)

    def login(self, identity, allow_attempt=lambda: True, *, include_history=False):
        self.handler.parent_login(
            self.state, {"identity_number": identity, "include_history": include_history}, allow_attempt,
        )
        return self.responses[-1][1]

    def test_default_denial_and_qasem_only_switch(self):
        self.assertEqual(self.handler.visible_state(self.state), {"enabled": False})
        self.assertFalse(public_state(self.state, TEACHER, "default")["can_administer"])
        with self.assertRaises(AccessError) as disabled:
            self.login("0042")
        self.assertEqual(disabled.exception.status, 403)
        for actor in (TEACHER, dict(QASEM, username="other")):
            with self.assertRaises(AccessError):
                self.set_access(actor, True)
        self.set_access(QASEM, True)
        self.assertEqual(self.handler.visible_state(self.state), {"enabled": True})
        self.set_access(QASEM, False)
        with self.assertRaises(AccessError):
            self.login("0042")

    def test_parent_gets_only_own_students_public_activity(self):
        self.set_access(QASEM, True)
        response = self.login("٠٠٤٢")
        self.assertEqual(set(response), {"name", "circle", "attendance", "recited", "homework"})
        self.assertEqual(response["name"], "أحمد")
        self.assertEqual(response["attendance"], [{"date": "2026-12-27", "value": "present"}])
        self.assertEqual(response["recited"][0]["value"], "سورة الملك")
        self.assertEqual(response["homework"][0]["value"], "مراجعة سورة الملك")
        with self.assertRaises(AccessError) as limited:
            self.login("0042", allow_attempt=lambda: False)
        self.assertEqual(limited.exception.status, 429)

    def test_duplicates_and_archived_students_do_not_expose_data(self):
        self.set_access(QASEM, True)
        first, second = self.state["students"]
        second["profile"]["identity_number"] = "0042"
        with self.assertRaises(AccessError):
            self.login("0042")
        second["archived"] = True
        self.assertEqual(self.login("0042")["name"], first["name"])
        first["archived"] = True
        with self.assertRaises(AccessError):
            self.login("0042")

    def test_history_keeps_complete_months_without_private_fields(self):
        self.set_access(QASEM, True)
        today = date.today()
        dates = [today.replace(day=day).isoformat() for day in range(1, 13)]
        self.state["attendance"] = {
            day: {"one": "present", "two": "absent"} for day in dates
        }
        self.state["attendance"]["2000-01-01"] = {"one": "present"}
        self.state["records"] = {dates[0]: {"one": [1]}}
        response = self.login("0042", include_history=True)
        self.assertEqual(len(response["attendance"]), 10)
        self.assertEqual(set(response["history"]), {"attendance", "recited", "homework"})
        self.assertEqual(response["history"]["attendance"], dict.fromkeys(dates, "present"))
