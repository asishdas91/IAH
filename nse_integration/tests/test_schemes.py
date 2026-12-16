import os, sys, tempfile, sqlite3, unittest
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from services import scheme_master as sm
SNAP = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tests", "fixtures", "sch_sample.txt")

class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = sm.parse_sch_text(open(SNAP, encoding="utf-8").read())
    def test_count(self): self.assertGreater(len(self.rows), 100)
    def test_classify(self):
        c = sm.classify_plan
        self.assertEqual(c("NORMAL","X FUND - DIRECT PLAN - GROWTH"), "DIRECT")
        self.assertEqual(c("NORMAL","X FUND - DIR - GROWTH"), "DIRECT")
        self.assertEqual(c("NORMAL","X FUND - REGULAR PLAN - GROWTH"), "REGULAR")
        self.assertEqual(c("NORMAL","X FUND -REG- GROWTH"), "REGULAR")
        self.assertEqual(c("NORMAL","X FUND - GROWTH"), "UNKNOWN")
        self.assertEqual(c("NORMAL","X DIRECT REGULAR"), "UNKNOWN")
        self.assertEqual(c("NORMAL","MOTILAL OSWAL ELSS TAX SAVER FUNDREGULAR GROWTH"), "REGULAR")
        self.assertEqual(c("NORMAL","HSBC EQUITY SAVINGS FUND - QUARTERLY IDCW PAYOUT"), "UNKNOWN")
    def test_infer_regular_only_master(self):
        import tempfile, os
        mk = lambda i, cat: {"nse_scheme_code": f"C{i}", "amc_code": "A", "isin": "I", "scheme_name": f"N{i}", "scheme_type": "EQUITY",
            "plan_category": cat, "purchase_allowed": "Y", "sip_allowed": "Y", "redemption_allowed": "Y", "amc_active": "Y", "min_purchase_amt": 100.0}
        d = tempfile.mkdtemp()
        rows = [mk(i, "REGULAR") for i in range(5100)] + [mk(9000 + i, "UNKNOWN") for i in range(10)]
        res = sm.store_schemes(rows, db_path=os.path.join(d, "a.db"))
        self.assertEqual(res["inferred_regular"], 10); self.assertEqual(res["plan_counts"]["UNKNOWN"], 0)
        rows = [mk(i, "REGULAR") for i in range(5100)] + [mk(8000, "DIRECT")] + [mk(9000 + i, "UNKNOWN") for i in range(10)]
        res = sm.store_schemes(rows, db_path=os.path.join(d, "b.db"))
        self.assertEqual(res["inferred_regular"], 0); self.assertEqual(res["plan_counts"]["UNKNOWN"], 10)
    def test_policy(self):
        self.assertTrue(sm.plan_allowed("MFD","REGULAR")); self.assertTrue(sm.plan_allowed("MFD","UNKNOWN"))
        self.assertFalse(sm.plan_allowed("MFD","DIRECT"))
        self.assertTrue(sm.plan_allowed("RIA","DIRECT")); self.assertFalse(sm.plan_allowed("RIA","REGULAR"))
        self.assertFalse(sm.plan_allowed("RIA","UNKNOWN")); self.assertFalse(sm.plan_allowed("", "REGULAR"))
    def test_sip_column(self):
        r = {x["nse_scheme_code"]: x for x in self.rows}["IIIBHRG-GR"]
        self.assertEqual(r["sip_allowed"], "Y"); self.assertEqual(r["redemption_allowed"], "Y")
        self.assertEqual(r["plan_category"], "REGULAR")
        l1 = {x["nse_scheme_code"]: x for x in self.rows}["IIIBHRG-GR-L1"]
        self.assertEqual(l1["sip_allowed"], "Y"); self.assertEqual(l1["redemption_allowed"], "N")
    def test_store_search_validate(self):
        d = tempfile.mkdtemp(); db = os.path.join(d, "s.db")
        old = sm.DB_PATH; sm.DB_PATH = db
        try:
            info = sm.store_schemes(self.rows, db)
            self.assertEqual(info["records_processed"], len(self.rows))
            print("plan counts:", info["plan_counts"])
            con = sqlite3.connect(db); con.execute("INSERT INTO schemes(nse_scheme_code,scheme_name,plan_category,updated_at) VALUES('STALE','x','DIRECT','2000')"); con.commit(); con.close()
            info2 = sm.store_schemes(self.rows, db, prune_min_rows=50)
            self.assertEqual(info2["removed_stale"], 1)
            self.assertIsNone(sm.get_scheme("STALE"))
            ria = sm.search_schemes("RIA", "", 50); mfd = sm.search_schemes("MFD", "", 50)
            self.assertTrue(all(x["plan_category"] == "DIRECT" for x in ria))
            self.assertTrue(all(x["plan_category"] != "DIRECT" for x in mfd))
            sip = sm.search_schemes("MFD", "", 200, "SIP")
            self.assertTrue(sip and all(x["sip_allowed"] == "Y" for x in sip))
            from services.orders import validate_sebi_scheme_compliance as v
            from core.models import TenantCredentials
            mk = lambda role: TenantCredentials(tenant_id="t", role=role, environment="UAT", member_id="m", user_id="u", api_key="k", api_secret="s")
            v(mk("MFD"), "IIIBHRG-GR")
            with self.assertRaises(ValueError): v(mk("RIA"), "IIIBHRG-GR")
            with self.assertRaises(ValueError): v(mk("MFD"), "NOSUCH-CODE")
            dr = next(x for x in self.rows if x["plan_category"] == "DIRECT") if any(x["plan_category"] == "DIRECT" for x in self.rows) else None
            self.assertIsNone(dr)  # prod master carries no Direct names today
            sm.store_schemes([dict(self.rows[0], nse_scheme_code="TESTDIR", plan_category="DIRECT")] , db)
            v(mk("RIA"), "TESTDIR")
            with self.assertRaises(ValueError): v(mk("MFD"), "TESTDIR")
        finally:
            sm.DB_PATH = old
if __name__ == "__main__": unittest.main(verbosity=2)
