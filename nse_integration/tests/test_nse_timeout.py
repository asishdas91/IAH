import unittest, sys, os, asyncio, json
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import requests
from api import server

class T(unittest.TestCase):
    def _call(self, exc):
        r = asyncio.run(server.nse_unreachable_handler(None, exc))
        return r.status_code, json.loads(r.body)
    def test_timeout(self):
        code, b = self._call(requests.exceptions.ReadTimeout("x"))
        self.assertEqual(code, 200); self.assertEqual(b["http_status"], 504); self.assertEqual(b["data"]["response_status"], "F")
        self.assertIn("did not respond", b["data"]["error_remark"])
    def test_connection(self):
        code, b = self._call(requests.exceptions.ConnectionError("x"))
        self.assertEqual(b["http_status"], 502)
    def test_registered(self):
        self.assertIn(requests.exceptions.RequestException, server.app.exception_handlers)
if __name__ == "__main__": unittest.main()
