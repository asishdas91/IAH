import unittest, sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from datetime import date
from services import onboarding as ob

def rep(rows, status="S"): return {"http_status": 200, "data": {"response_status": status, "report_data": rows, "error_remark": "x" if status != "S" else ""}}

class T(unittest.TestCase):
    def test_inactive_with_reason(self):
        r = ob.summarize_client_status(rep([{"ucc_status": "Inactive", "ucc_remediation": "FATCA Upload is pending", "auth_status": "PENDING", "auth_email_sent": "Y"}]))
        self.assertEqual(r["state"], "INACTIVE"); self.assertEqual(r["remediation"], "FATCA Upload is pending"); self.assertEqual(r["auth_status"], "PENDING")
    def test_active(self):
        self.assertEqual(ob.summarize_client_status(rep([{"ucc_status": "Active"}]))["state"], "ACTIVE")
    def test_unrecognised_is_not_active(self):
        self.assertEqual(ob.summarize_client_status(rep([{"ucc_status": "Weird"}]))["state"], "UNKNOWN")
        self.assertEqual(ob.summarize_client_status(rep([{}]))["state"], "UNKNOWN")
    def test_not_found_and_errors(self):
        self.assertEqual(ob.summarize_client_status(rep([]))["state"], "NOT_FOUND")
        self.assertEqual(ob.summarize_client_status(rep([], status="F"))["state"], "UNKNOWN")
        self.assertEqual(ob.summarize_client_status({"http_status": 504, "data": {"error_remark": "slow"}})["state"], "UNKNOWN")
    def test_request_shape(self):
        sent = {}
        ob.fetch_client_status(None, " IA00000009 ", today=date(2026, 12, 16), _post=lambda path, body: sent.update(p=path, b=body) or rep([{"ucc_status": "Inactive"}]))
        self.assertTrue(sent["p"].endswith("CLIENT_DETAIL_REPORT"))
        self.assertEqual(sent["b"], {"from_date": "10-12-2026", "to_date": "16-12-2026", "client_code": "IA00000009"})
if __name__ == "__main__": unittest.main()
