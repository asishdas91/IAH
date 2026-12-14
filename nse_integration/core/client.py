import time
import json
import logging
import requests
from config.settings import NSE_BASE_URLS
from core.models import TenantCredentials
from core.crypto import build_nse_headers

audit_logger = logging.getLogger("nse_audit")
audit_logger.setLevel(logging.INFO)
file_handler = logging.FileHandler("logs/nse_audit.jsonl")
file_handler.setFormatter(logging.Formatter("%(message)s"))
if not audit_logger.handlers:
    audit_logger.addHandler(file_handler)

class NSEClient:
    def __init__(self, creds: TenantCredentials):
        self.creds = creds
        self.base_url = NSE_BASE_URLS[creds.environment]

    def post(self, endpoint: str, payload: dict) -> dict:
        url = f"{self.base_url}{endpoint}"
        headers = build_nse_headers(self.creds)
        start_time = time.time()

        try:
            response = requests.post(url, json=payload, headers=headers, timeout=25)
            latency_ms = round((time.time() - start_time) * 1000, 2)

            try:
                response_data = response.json()
                audit_response = response_data
            except ValueError:
                response_data = {"raw_text": response.text}
                audit_response = {"raw_text": response.text[:500], "total_chars": len(response.text)}

            self._write_audit_log(
                endpoint=endpoint,
                status_code=response.status_code,
                latency_ms=latency_ms,
                request_payload=payload,
                response_payload=audit_response
            )

            return {
                "http_status": response.status_code,
                "tenant_id": self.creds.tenant_id,
                "role": self.creds.role,
                "environment": self.creds.environment,
                "latency_ms": latency_ms,
                "data": response_data
            }

        except requests.exceptions.RequestException as e:
            latency_ms = round((time.time() - start_time) * 1000, 2)
            self._write_audit_log(
                endpoint=endpoint,
                status_code=0,
                latency_ms=latency_ms,
                request_payload=payload,
                response_payload={"error": str(e)}
            )
            raise

    def _write_audit_log(self, endpoint: str, status_code: int, latency_ms: float, request_payload: dict, response_payload: dict):
        log_entry = {
            "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "tenant_id": self.creds.tenant_id,
            "role": self.creds.role,
            "environment": self.creds.environment,
            "member_id": self.creds.member_id,
            "endpoint": endpoint,
            "http_status": status_code,
            "latency_ms": latency_ms,
            "request": request_payload,
            "response": response_payload
        }
        audit_logger.info(json.dumps(log_entry))
