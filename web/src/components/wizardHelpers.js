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
