import unittest, sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from services import onboarding as ob

class Creds:
    user_id = "u"

class T(unittest.TestCase):
    def _run(self, data):
        sent = {}
        ob.upload_fatca(Creds(), data, _post=lambda path, body: sent.update(path=path, body=body) or {"http_status": 200, "data": {}})
        return sent["body"]["reg_details"][0], sent["path"]
    def test_indian_resident_gets_pan_as_tpin(self):
        r, path = self._run({"pan_rp": "abcpe1234f", "inv_name": "T", "tax_res1": "IN"})
        self.assertEqual(r["tpin1"], "ABCPE1234F"); self.assertEqual(r["id1_type"], "C"); self.assertTrue(path.endswith("FATCA_COMMON"))
    def test_explicit_tpin_kept(self):
        r, _ = self._run({"pan_rp": "ABCPE1234F", "tax_res1": "IN", "tpin1": "X1", "id1_type": "A"})
        self.assertEqual((r["tpin1"], r["id1_type"]), ("X1", "A"))
    def test_foreign_not_overwritten(self):
        r, _ = self._run({"pan_rp": "ABCPE1234F", "tax_res1": "AU"})
        self.assertEqual(r["tpin1"], "")
if __name__ == "__main__": unittest.main()
