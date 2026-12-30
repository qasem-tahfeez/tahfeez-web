import base64
import io
import unittest
from zipfile import ZipFile
from unittest.mock import patch

from tracker.access import AccessError, apply_access_action
from tracker.cloud_http import CloudHandler
from tracker.reports import build_report, report_excel


class ReportsTest(unittest.TestCase):
    def setUp(self):
        self.state = {
            "students": [{"id": "a", "name": "أ"}, {"id": "b", "name": "ب"},
                         {"id": "c", "name": "ج", "archived": True}],
            "records": {},
            "attendance": {"2026-11-02": {"a": "present", "b": "absent"},
                           "2026-11-03": {"a": "excused"},
                           "2026-12-03": {"a": "present", "b": "present"},
                           "2026-12-04": {"a": "absent"}},
            "recited": {"2026-11-02": {"a": "سرد جزء عم"}, "2026-11-03": {"a": "الغاشية"},
                        "2026-12-03": {"a": "سرد جزء عمّ"}, "2026-12-04": {"b": "الفلق"},
                        "2026-12-05": {"c": "الفلق"}, "2026-12-06": {"a": "الفلق"}},
            "closed_days": {"2026-12-06": True}}
        self.query = {"report": ["compare"], "from": ["2026-12-01"], "to": ["2026-12-31"],
                      "old_from": ["2026-11-01"], "old_to": ["2026-11-30"]}

    def test_comparison(self):
        data = build_report(self.state, self.query, "حلقة")
        self.assertEqual(data["summary"]["sessions"], 2)
        self.assertEqual(len(data["rows"]), 2)
        self.assertEqual(data["rows"][0], ["أ", 50, 50, 0, 30, 30, -50])
        self.assertEqual(data["rows"][1][1:4], [100, 0, -100])
        self.assertIsNone(data["rows"][1][-1])
        self.assertEqual(data["footer"][1:4], [66.67, 33.33, -33.33])
        with ZipFile(io.BytesIO(report_excel(data))) as book:
            self.assertIsNone(book.testzip())
            self.assertIn(b"-50", book.read("xl/worksheets/sheet1.xml"))

    def test_unknown_and_invalid_period(self):
        self.state["recited"]["2026-12-03"]["a"] = "غير واضح"
        data = build_report(self.state, self.query, "حلقة")
        self.assertIsNone(data["rows"][0][-1])
        self.assertEqual(data["summary"]["unknown"], 1)
        with self.assertRaises(ValueError):
            build_report(self.state, {**self.query, "to": ["2026-01-01"]}, "حلقة")

    @patch.dict("os.environ", TAHFEEZ_PASSWORD="owner-test", TAHFEEZ_USERNAME="owner")
    def test_permissions(self):
        state = self.state
        admin = {"admin": True, "username": "owner"}
        user = dict(action="save_user", username="reader", circles=["default"], enabled=True)
        def save(**changes):
            apply_access_action(state, admin, state, {**user, **changes}, None)
        save(create=True, password="reader-test")
        request = object.__new__(CloudHandler)
        request.headers = {"Authorization": "Basic " + base64.b64encode(b"reader:reader-test").decode()}
        request.path = "/api/state"
        self.assertTrue(request.visible_state(state)["can_reports"])
        del state["accounts"]["reader"]["can_reports"]
        self.assertTrue(request.visible_state(state)["can_reports"])
        with self.assertRaises(AccessError):
            request.change_state(state, {**user, "can_reports": True})
        save(can_reports=False)
        save(can_score=True)
        self.assertFalse(request.visible_state(state)["can_reports"])
        for path in ["state?month=2026-12", "state?report=overview", "download",
                     "download?report=compare", "download?export=students", "download?month=2026-11"]:
            request.path = "/api/" + path
            with self.assertRaises(AccessError) as caught:
                (request.visible_state if path.startswith("state") else request.create_download)(state)
            self.assertEqual(caught.exception.status, 403)
        save(can_reports=True)
        request.path = "/api/state?report=overview&from=2026-12-01&to=2026-12-31"
        self.assertEqual(request.visible_state(state)["summary"]["students"], 2)
        request.headers["X-Tahfeez-Circle"] = "another"
        with self.assertRaises(AccessError):
            request.visible_state(state)
