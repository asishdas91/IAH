import unittest, sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from datetime import date
from services import orders as o

class T(unittest.TestCase):
    def test_windows(self):
        w = o.order_status_windows("17-11-2026", "16-12-2026", today=date(2026, 12, 16))
        self.assertEqual(w[0], ("2026-11-17", "2026-11-23")); self.assertEqual(w[-1][1], "2026-12-16")
        self.assertTrue(all((date.fromisoformat(b) - date.fromisoformat(a)).days <= 6 for a, b in w))
    def test_future_clamped(self):
        w = o.order_status_windows("2026-12-01", "2026-12-31", today=date(2026, 12, 16))
        self.assertEqual(w[-1][1], "2026-12-16")
    def test_bad(self):
        with self.assertRaises(ValueError): o.order_status_windows("x", "2026-12-01")
    def test_merge(self):
        calls = []
        def fake(path, payload):
            calls.append(payload)
            return {"http_status": 200, "data": {"response_status": "S", "report_data": [{"order_id": payload["from_date"]}]}}
        r = o.fetch_order_status(None, "01-12-2026", "16-12-2026", _post=fake)
        self.assertEqual(len(calls), 3); self.assertEqual(r["data"]["report_data_total"], "3")
        self.assertTrue(all(len(c["from_date"]) == 10 and c["from_date"][4] == "-" for c in calls))
    def test_error_passthrough(self):
        fake = lambda path, payload: {"http_status": 200, "data": {"response_status": "F", "error_remark": "boom"}}
        r = o.fetch_order_status(None, "01-12-2026", "05-12-2026", _post=fake)
        self.assertEqual(r["data"]["error_remark"], "boom")
if __name__ == "__main__": unittest.main()
