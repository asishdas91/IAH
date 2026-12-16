// Pincode -> city / state lookup for the onboarding form.
// Uses the public India Post directory from the server (only the 6-digit pincode leaves this server, never investor data).
// Falls back to the state implied by the pincode's first two digits when the directory does not answer.
const STATE_CODES = {
  "ANDAMAN AND NICOBAR ISLANDS": "AN", "ANDHRA PRADESH": "AP", "ARUNACHAL PRADESH": "AR", ASSAM: "AS", BIHAR: "BR", CHANDIGARH: "CH",
  CHHATTISGARH: "CG", "DADRA AND NAGAR HAVELI": "DN", "DAMAN AND DIU": "DD", "THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU": "DN", DELHI: "DL", GOA: "GA", GUJARAT: "GJ",
  HARYANA: "HR", "HIMACHAL PRADESH": "HP", "JAMMU AND KASHMIR": "JK", JHARKHAND: "JH", KARNATAKA: "KA", KERALA: "KL", LADAKH: "LA",
  LAKSHADWEEP: "LD", "MADHYA PRADESH": "MP", MAHARASHTRA: "MH", MANIPUR: "MN", MEGHALAYA: "ML", MIZORAM: "MZ", NAGALAND: "NL",
  ODISHA: "OR", ORISSA: "OR", PUDUCHERRY: "PY", PUNJAB: "PB", RAJASTHAN: "RJ", SIKKIM: "SK", "TAMIL NADU": "TN", TELANGANA: "TG",
  TRIPURA: "TR", "UTTAR PRADESH": "UP", UTTARAKHAND: "UT", "WEST BENGAL": "WB",
};
// First two digits of an Indian pincode identify the postal circle; this is the state-level fallback.
const PREFIX_STATE = {
  11: "DL", 12: "HR", 13: "HR", 14: "PB", 15: "PB", 16: "PB", 17: "HP", 18: "JK", 19: "JK", 20: "UP", 21: "UP", 22: "UP", 23: "UP", 24: "UP", 25: "UP",
  26: "UT", 27: "UP", 28: "UP", 30: "RJ", 31: "RJ", 32: "RJ", 33: "RJ", 34: "RJ", 36: "GJ", 37: "GJ", 38: "GJ", 39: "GJ", 40: "MH", 41: "MH", 42: "MH",
  43: "MH", 44: "MH", 45: "MP", 46: "MP", 47: "MP", 48: "MP", 49: "CG", 50: "TG", 51: "AP", 52: "AP", 53: "AP", 56: "KA", 57: "KA", 58: "KA", 59: "KA",
  60: "TN", 61: "TN", 62: "TN", 63: "TN", 64: "TN", 67: "KL", 68: "KL", 69: "KL", 70: "WB", 71: "WB", 72: "WB", 73: "WB", 74: "WB", 75: "OR", 76: "OR",
  77: "OR", 78: "AS", 79: "AR", 80: "BR", 81: "BR", 82: "BR", 83: "JH", 84: "BR", 85: "BR",
};
const cache = new Map();

function parseIndiaPost(json) {
  const first = Array.isArray(json) ? json[0] : null;
  if (!first || first.Status !== "Success" || !Array.isArray(first.PostOffice) || !first.PostOffice.length) return null;
  const count = (k) => { const m = {}; first.PostOffice.forEach((o) => { const v = String(o[k] || "").trim(); if (v) m[v] = (m[v] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0] || ""; };
  const city = count("District") || count("Block");
  const stateName = count("State");
  const code = STATE_CODES[stateName.toUpperCase()] || "";
  return { city: city.toUpperCase(), state_code: code, state_name: stateName };
}

async function lookupPincode(pin, fetchImpl = fetch) {
  if (!/^[1-9][0-9]{5}$/.test(pin)) return { ok: false, reason: "invalid" };
  if (cache.has(pin)) return cache.get(pin);
  let result = null;
  try {
    const res = await fetchImpl("https://api.postalpincode.in/pincode/" + pin, { signal: AbortSignal.timeout(5000) });
    if (res.ok) { const parsed = parseIndiaPost(await res.json()); if (parsed && parsed.state_code) result = { ok: true, source: "india-post", ...parsed }; }
  } catch (e) { /* fall through to the prefix fallback */ }
  if (!result) {
    const st = PREFIX_STATE[Number(pin.slice(0, 2))];
    result = st ? { ok: true, source: "prefix", city: "", state_code: st, state_name: "" } : { ok: false, reason: "not_found" };
  }
  if (result.source === "india-post") cache.set(pin, result);
  return result;
}
module.exports = { lookupPincode, parseIndiaPost, STATE_CODES };
