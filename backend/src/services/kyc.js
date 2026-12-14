// Interprets the gateway's KYC_CHECK response. Only an explicit positive result counts as verified.
// Anything else (422, timeouts, unexpected shapes) is UNKNOWN - never "failed", because NSE has returned
// 422 "not able to process kyc check request" for PANs that are fine.
function interpretKyc(gw) {
  const http = gw && gw.http_status;
  const d = (gw && gw.data) || {};
  if (http !== 200) return { state: "UNKNOWN", reason: "NSE could not process the KYC check right now", http_status: http || null };
  const code = String(d.kyc_status || "").trim().toUpperCase();
  const remark = String(d.kyc_status_remark || "").trim();
  if (code === "S" && !/NOT/i.test(remark)) {
    return { state: "VERIFIED", name: d.name || null, kra: d.kra_name || null, remark, http_status: 200 };
  }
  if (code) return { state: "NOT_VERIFIED", remark: remark || ("status " + code), name: d.name || null, kra: d.kra_name || null, http_status: 200 };
  return { state: "UNKNOWN", reason: "Unrecognised KYC response", http_status: 200 };
}
module.exports = { interpretKyc };
