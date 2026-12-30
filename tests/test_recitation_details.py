import json
import unittest

from tracker.monthly_messages import monthly_messages, recitation_preview
from tracker.recitation_ranges import monthly_ayah_counts
from tracker.scoring import write_recitation_entry


class RecitationDetailsTest(unittest.TestCase):
    def setUp(self):
        self.state = {"students": [{"id": "a", "name": "طالب"}], "records": {}}

    def save(self, day, text):
        write_recitation_entry(self.state, day, "a", text, "", None, False)

    def test_session_date_not_save_date(self):
        self.save("2026-12-28", "الغاشية")
        self.save("2026-12-31", "الانشقاق")
        self.assertNotIn("recitation_details", self.state)
        before = monthly_messages(self.state, "2026-12")
        self.assertIn("من الغاشية إلى الإنشقاق", before["recitation"])
        self.save("2027-01-01", "الغاشية")
        self.save("2027-01-04", "الانشقاق")
        self.assertIn("2027-01-01", self.state["recitation_details"])
        self.assertEqual(before, monthly_messages(self.state, "2026-12"))
        self.assertIn("الغاشية، الإنشقاق", monthly_messages(self.state, "2027-01")["recitation"])

    def test_preview_and_overlap(self):
        self.assertIn("⅓ صفحة", recitation_preview("البلد ١-١٠")["lines"][0])
        self.save("2027-01-04", "البلد 1-10؛ مراجعة: البلد 1-10")
        self.save("2027-01-11", "البلد 5-12؛ البلد 15-17")
        self.assertEqual(monthly_ayah_counts(self.state, "2027-01")["a"], (15, 10))
        self.assertIn("البلد (1–12، 15–17)", monthly_messages(self.state, "2027-01")["recitation"])

    def test_unresolved_does_not_win(self):
        self.save("2027-01-04", "البلد - جزء من الشمس")
        report = monthly_messages(self.state, "2027-01")
        self.assertIn("لم يُحتسب", report["recitation"])
        self.assertNotIn("أعلى إنجاز", report["recitation"])
        self.assertTrue(recitation_preview("البلد 1-99")["unparsed"])

    def test_grouped_review(self):
        for text in ["مراجعة(سورة البلد (1–10)؛ سورة الشمس (1–15))", "مراجعة: البلد 1-10 - الشمس"]:
            self.save("2027-01-04", text)
            self.assertEqual(monthly_ayah_counts(self.state, "2027-01")["a"], (0, 25))

    def test_override_edit_and_delete(self):
        self.save("2027-01-04", "سورة البلد (1–10) [ص 594=1/2]")
        self.state = json.loads(json.dumps(self.state))
        self.assertEqual(monthly_messages(self.state, "2027-01")["pages"]["a"]["new"], "½")
        self.save("2027-01-04", "البلد 1-10")
        self.assertEqual(monthly_messages(self.state, "2027-01")["pages"]["a"]["new"], "⅓")
        self.save("2027-01-04", "")
        self.assertFalse(self.state["recitation_details"])
