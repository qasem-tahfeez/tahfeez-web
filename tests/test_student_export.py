"""Check that a fresh roster export follows the live archive flag."""
import unittest
from base64 import b64encode

from tracker.excel_report import student_workbook_bytes
from tracker.scoring import update_student_list
from tracker.student_import import parse_student_rows
from tracker.student_profiles import read_profile, save_profiles


class RosterExportTest(unittest.TestCase):
    def setUp(self):
        self.circle = {"students": [
            {"id": "a", "name": "أول", "profile": {"status": "طالب مؤرشف", "phone": "05900"}},
            {"id": "b", "name": "ثان"},
        ]}

    def rows(self):
        data = b64encode(student_workbook_bytes(self.circle)).decode()
        return [profile for _, profile in parse_student_rows(data)]

    def test_archive_and_restore(self):
        self.assertEqual([r["status"] for r in self.rows()], ["فعال", "فعال"])
        update_student_list(self.circle, "archive_student", {"id": "a"})
        self.assertEqual(read_profile(self.circle, "a")["profile"]["status"], "طالب مؤرشف")
        self.assertEqual([r["full_name"] for r in self.rows()], ["ثان"])
        update_student_list(self.circle, "restore_student", {"id": "a"})
        self.assertEqual(self.rows()[0], {"full_name": "أول", "phone": "05900", "status": "فعال"})

    def test_new_export_reflects_latest_saved_profile(self):
        self.rows()
        save_profiles(self.circle, [{"id": "a", "profile": {"status": "طالب مؤرشف", "phone": "00123"}}])
        self.assertEqual(self.rows()[0]["phone"], "00123")
        self.assertEqual(self.rows()[0]["status"], "فعال")
        self.assertEqual(read_profile(self.circle, "a")["profile"]["status"], "فعال")
