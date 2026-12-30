import unittest

from tracker.monthly_messages import monthly_messages
from tracker.mushaf_shares import PAGE_STARTS, SHARES
from tracker.recitation_ranges import monthly_ayah_counts, selected_ranges


def sessions(*texts):
    return {
        "students": [{"id": "a", "name": "طالب"}],
        "records": {},
        "recited": {f"2026-12-{i * 7:02}": {"a": text} for i, text in enumerate(texts, 1)},
    }


class MonthlyPagesTest(unittest.TestCase):
    def test_each_complete_page_counts_once(self):
        self.assertEqual((len(PAGE_STARTS), PAGE_STARTS[0], PAGE_STARTS[-1]), (605, 1, 6237))
        for start, end in zip(PAGE_STARTS, PAGE_STARTS[1:]):
            self.assertEqual(sum(SHARES[start:end]), 1000000)

    def test_full_surahs_and_reverse_range(self):
        for texts in [("الغاشية", "الأعلى - الطارق", "البروج", "الانشقاق"),
                      ("من الغاشية إلى الانشقاق",)]:
            result = monthly_messages(sessions(*texts), "2026-12")
            self.assertEqual(result["pages"]["a"], {"new": "4"})
        self.assertEqual(monthly_messages(sessions("البينة - التين - العلق"), "2026-12")
                         ["pages"]["a"]["new"], "2")

    def test_attendance_counts_dates_not_students(self):
        state = sessions()
        state["students"].extend([{"id":"b","name":"ب"}, {"id":"c","archived":True}])
        state["closed_days"] = {"2026-12-06": True}
        state["attendance"] = {
            "2026-12-01": {"a":"present","b":"absent"}, "2026-12-02": {"b":"excused"},
            "2026-12-03": {"a":"absent"}, "2026-12-04": {}, "2026-12-05":{"c":"present"},
            "2026-12-06": {"a":"present"}, "2026-11-30": {"a":"present"},
        }
        text = monthly_messages(state, "2026-12")["attendance"]
        self.assertIn("عدد أيام الحضور المسجّلة خلال الشهر: 3", text)

    def test_overlap_and_review(self):
        state = sessions("البلد ١-١٠", "البلد (8-10)", "البلد من 11 إلى آخر السورة", "مراجعة(البلد)")
        self.assertEqual(monthly_ayah_counts(state, "2026-12")["a"], (20, 20))
        self.assertEqual(monthly_messages(state, "2026-12")["pages"]["a"],
                         {"new": "⅔", "review": "⅔"})

    def test_skip_missed_and_closed_sessions(self):
        state = sessions("البلد", "التين", "الليل", "مراجعة(الشمس) - قريش")
        state["attendance"] = {"2026-12-07": {"a": "excused"}, "2026-12-14": {"a": "absent"}}
        state["closed_days"] = {"2026-12-21": True}
        self.assertEqual(monthly_ayah_counts(state, "2026-12")["a"], (4, 15))

    def test_unlabelled_memorization(self):
        for text in ["سورة قريش (1–4) [ص 602=1/4]", "من سورة التين (1) إلى سورة العلق (3)"]:
            old = sessions("حفظ جديد: " + text)
            plain = sessions(text)
            self.assertEqual(monthly_messages(old, "2026-12"), monthly_messages(plain, "2026-12"))
            self.assertEqual(list(selected_ranges(text))[0][0], "new")
            self.assertEqual(list(selected_ranges("مراجعة: " + text))[0][0], "review")

    def test_manual_fraction_and_bad_ranges(self):
        state = sessions("حفظ جديد: سورة قريش (1–4) [ص 602=1/4]")
        self.assertEqual(monthly_messages(state, "2026-12")["pages"]["a"]["new"], "¼")
        for entry in ("البلد 1-99", "البلد 10-2", "لم يسمع", "مراجعة غير محددة"):
            self.assertFalse(list(selected_ranges(entry)))
