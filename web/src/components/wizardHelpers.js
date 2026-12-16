// Pure helpers for the onboarding wizard (kept separate so they can be tested without a browser).
const pad = (n) => String(n).padStart(2, "0");

// Mandate end date for "maximum period": 40 years after the start date, less one day (stays inside the limit).
export function maxMandateEnd(startIso, years = 40) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso || "");
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]) + years, Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() - 1);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// NSE: member_mandate_no is at most 20 characters and must be unique across all mandates.
// M + 8 digits of the client code + 8 base-36 timestamp chars + 3 random chars = 20.
export function newMandateRef(clientCode, now = Date.now(), rnd = Math.random) {
  const digits = String(clientCode || "").replace(/\D/g, "").slice(-8).padStart(8, "0");
  const ts = now.toString(36).toUpperCase().slice(-8).padStart(8, "0");
  let r = ""; for (let i = 0; i < 3; i++) r += Math.floor(rnd() * 36).toString(36).toUpperCase();
  return ("M" + digits + ts + r).slice(0, 20);
}

export function mandateDatesError(startIso, endIso, todayIso, years = 40) {
  if (!startIso || !endIso) return "Choose the start and end dates";
  if (startIso < todayIso) return "The start date cannot be in the past";
  if (endIso <= startIso) return "The end date must be after the start date";
  if (endIso > maxMandateEnd(startIso, years)) return `The end date is more than ${years} years after the start date`;
  return "";
}

export function accountMatch(a, b) {
  if (!b) return "empty";
  return a === b ? "match" : "mismatch";
}

// NSE answers HTTP 200 even when it rejects a request; the verdict is in the body. Read it.
// 502/504 come from our gateway when NSE did not answer: that is "not confirmed", not "rejected".
export function nseResult(r) {
  const d = (r && r.data) || {};
  const http = r && r.http_status;
  if (http === 502 || http === 504) {
    return { ok: false, unreachable: true, text: (d.error_remark || "NSE did not respond. Try again in a minute.") + " The request may or may not have reached NSE; if it says the client already exists next time, that earlier attempt worked." };
  }
  const row = (d.reg_details && d.reg_details[0]) || (d.report_data && d.report_data[0]) || (d.mandate_details && d.mandate_details[0]) || d;
  const status = row.reg_status || row.trxn_status || row.response_status || d.response_status || d.status || "";
  const remark = row.reg_remark || row.trxn_remark || row.error_remark || d.error_remark || d.remark || d.message || "";
  const failed = /^(F|FAIL|FAILED|ERROR|REG_FAILED|REJECTED)/i.test(String(status)) || (!status && !!d.error_remark);
  const ok = !!r && http === 200 && !failed;
  const exists = failed && /already\s+(exist|regist)|duplicate|exists\b(?!.*not)/i.test(String(remark)) && !/not\s+exist/i.test(String(remark));
  const text = ok ? `NSE: ${status || "accepted"} ${remark}`.trim() : `NSE rejected: ${status || "no status"} ${remark || JSON.stringify(d).slice(0, 240)}`.trim();
  return { ok, exists, text };
}
