class NSEGatewayClient {
  constructor({ baseUrl = "http://127.0.0.1:8001", gatewaySecret }) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.gatewaySecret = gatewaySecret;
  }
  async _request(path, method = "POST", body = null) {
    const headers = { "Content-Type": "application/json", "x-gateway-secret": this.gatewaySecret };
    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);
    const res = await fetch(this.baseUrl + path, options);
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
    if (!res.ok) throw new Error("NSE Gateway Error (" + res.status + "): " + JSON.stringify(data));
    return data;
  }
  registerPartnerTenant(tenantData) { return this._request("/v1/tenants/register", "POST", tenantData); }
  searchSchemes({ role, query = "", limit = 25, purpose = "" }) {
    const params = new URLSearchParams({ role, q: query, limit: String(limit) });
    if (purpose) params.set("purpose", purpose);
    return this._request("/v1/schemes/search?" + params.toString(), "GET");
  }
  checkKYC({ panNo, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/kyc-check", "POST", { pan_no: panNo, tenant_id: tenantId, environment });
  }
  getClientStatus({ clientCode, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/client-status", "POST", { client_code: clientCode, tenant_id: tenantId, environment });
  }
  registerEKYC({ panNo, mobileNo, email, amcCode, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/ekyc-register", "POST", { pan_no: panNo, mobile_no: mobileNo, email, amc_code: amcCode, tenant_id: tenantId, environment });
  }
  registerUCC({ investorData, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/ucc-register", "POST", { data: investorData, tenant_id: tenantId, environment });
  }
  uploadFATCA({ fatcaData, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/fatca-upload", "POST", { data: fatcaData, tenant_id: tenantId, environment });
  }
  registerMandate({ mandateData, tenantId = null, environment = null }) {
    return this._request("/v1/payments/mandate-register", "POST", { data: mandateData, tenant_id: tenantId, environment });
  }
  initiatePayment({ paymentMode, paymentData, tenantId = null, environment = null }) {
    return this._request("/v1/payments/purchase-pay", "POST", { payment_mode: paymentMode, data: paymentData, tenant_id: tenantId, environment });
  }
  placeNormalOrder({ orderData, tenantId = null, environment = null }) {
    return this._request("/v1/orders/normal", "POST", { data: orderData, tenant_id: tenantId, environment });
  }
  registerSIP({ sipData, tenantId = null, environment = null }) {
    return this._request("/v1/orders/sip", "POST", { data: sipData, tenant_id: tenantId, environment });
  }
  getOrderStatus({ fromDate, toDate, transType = "ALL", tenantId = null, environment = null }) {
    return this._request("/v1/orders/status", "POST", { from_date: fromDate, to_date: toDate, trans_type: transType, tenant_id: tenantId, environment });
  }
}
module.exports = NSEGatewayClient;
