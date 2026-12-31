import unittest

from tracker.access import AccessError, apply_access_action, parent_student_view
from tracker.recitation_suggestions import suggest_assignment
from tracker.scoring import initial_state
from tracker.student_progress import student_history


class StudentProgressTest(unittest.TestCase):
    def setUp(self):
        self.root = initial_state()
        self.root.update(
            default_circle_name="الأولى",
            evaluation_enabled=True,
            students=[{"id": "one", "name": "أحمد", "profile": {"identity_number": "0042"}}],
            records={"2026-12-10": {"one": [1, 0]}},
            date_criteria={"2026-12-10": ["الأول", "الثاني"]},
            recited={"2026-12-10": {"one": "سورة البقرة (1–4)"},
                     "2026-12-17": {"one": "سورة البقرة (5–8)"},
                     "2026-12-24": {"one": "مراجعة: الفاتحة"}},
            circles={"target": dict(initial_state(), name="الثانية")},
        )
        self.target = self.root["circles"]["target"]
        self.admin = {"admin": True, "can_score": True, "username": "qasem"}

    def action(self, payload, actor=None):
        return apply_access_action(self.root, actor or self.admin, self.root, payload, None)

    def test_suggestion_uses_last_new_memorization_and_keeps_state(self):
        proposal = suggest_assignment(self.root, {"id": "one", "date": "2026-12-24"})
        self.assertEqual(proposal, {"source_date": "2026-12-17", "required": "سورة البقرة (9–12)"})
        self.assertNotIn("homework", self.root)
        self.root["recited"]["2026-12-24"]["one"] = "نطاق غير واضح"
        with self.assertRaises(ValueError):
            suggest_assignment(self.root, {"id": "one", "date": "2026-12-24"})

    def test_exam_and_student_history_travel_with_student(self):
        exam = {"action": "save_part_exam", "id": "one", "date": "2026-12-24",
                "part": 1, "score": 89, "minimum": 70}
        self.action(exam)
        self.action(dict(exam, score=90))
        self.assertEqual(len(self.root["students"][0]["part_exams"]), 1)
        transfer = {"action": "transfer_student", "id": "one", "source": "default", "destination": "target"}
        with self.assertRaises(AccessError):
            self.action(transfer, {"admin": False, "can_score": True})
        self.action(transfer)
        self.assertFalse(self.root["students"])
        self.assertFalse(self.root["records"])
        student = self.target["students"][0]
        self.assertEqual(student["transfers"][0]["from"], "الأولى")
        history = student_history(self.target, student)
        self.assertEqual(history["records"]["2026-12-10"], [1, 0])
        self.assertEqual(history["criteria"]["2026-12-10"], ["الأول", "الثاني"])
        parent = parent_student_view(self.root, "0042", include_history=True)
        self.assertEqual(parent["circle"], "الثانية")
        self.assertTrue(parent["part_exams"][0]["passed"])
        self.assertNotIn("records", parent["history"])
        self.assertEqual(suggest_assignment(self.target, {"id": "one", "date": "2026-12-25"})["required"],
                         "سورة البقرة (9–12)")
