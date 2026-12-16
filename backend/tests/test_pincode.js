const assert = require("assert");
const { lookupPincode, parseIndiaPost } = require("../src/services/pincode");
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const sample = [{ Status: "Success", PostOffice: [{ Name: "Barabazar", District: "Kolkata", State: "West Bengal" }, { Name: "Posta", District: "Kolkata", State: "West Bengal" }] }];
const p = parseIndiaPost(sample);
ok(p.city === "KOLKATA" && p.state_code === "WB", "parses India Post reply");
ok(parseIndiaPost([{ Status: "Error", PostOffice: null }]) === null, "error reply -> null");
(async () => {
  let r = await lookupPincode("700001", async () => ({ ok: true, json: async () => sample })); ok(r.ok && r.city === "KOLKATA" && r.state_code === "WB" && r.source === "india-post", "lookup via directory");
  r = await lookupPincode("411001", async () => { throw new Error("down"); }); ok(r.ok && r.state_code === "MH" && r.source === "prefix" && r.city === "", "falls back to state by prefix when directory is down");
  r = await lookupPincode("12345", async () => ({})); ok(r.ok === false, "rejects short pincode");
  r = await lookupPincode("000000", async () => ({})); ok(r.ok === false, "rejects pincode starting with 0");
  r = await lookupPincode("999999", async () => { throw new Error("down"); }); ok(r.ok === false, "unknown prefix with directory down -> not found");
  console.log("pincode: " + n + "/" + n + " ok");
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
