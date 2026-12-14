/**
 * Drop-in Node.js Client SDK for STARIT / MF_APP Backend
 * Connects to Python NSE Multi-Tenant Execution Gateway on http://127.0.0.1:8001
 */
class NSEGatewayClient {
  constructor({ baseUrl = "http://127.0.0.1:8001", gatewaySecret }) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.gatewaySecret = gatewaySecret;
  }

  async _request(path, method = "POST", body = null) {
    const headers = {
      "Content-Type": "application/json",
      "x-gateway-secret": this.gatewaySecret,
    };
    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);

    const res = await fetch(`${this.baseUrl}${path}`, options);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(`NSE Gateway Error (${res.status}): ${JSON.stringify(data)}`);
    }
    return data;
  }

  // 1. Onboard/Update an MFD or RIA Partner into the Encrypted Vault
  registerPartnerTenant(tenantData) {
    return this._request("/v1/tenants/register", "POST", tenantData);
  }

  // 2. Search Schemes (Automatically enforces Regular for MFD, Direct for RIA)
  searchSchemes({ role, query = "", limit = 25 }) {
    const params = new URLSearchParams({ role, q: query, limit: String(limit) });
    return this._request(`/v1/schemes/search?${params.toString()}`, "GET");
  }

  // 3. Investor Onboarding
  checkKYC({ panNo, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/kyc-check", "POST", {
      pan_no: panNo,
      tenant_id: tenantId,
      environment,
    });
  }

  registerUCC({ investorData, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/ucc-register", "POST", {
      data: investorData,
      tenant_id: tenantId,
      environment,
    });
  }

  uploadFATCA({ fatcaData, tenantId = null, environment = null }) {
    return this._request("/v1/onboarding/fatca-upload", "POST", {
      data: fatcaData,
      tenant_id: tenantId,
      environment,
    });
  }

  // 4. Mandates & Payments
  registerMandate({ mandateData, tenantId = null, environment = null }) {
    return this._request("/v1/payments/mandate-register", "POST", {
      data: mandateData,
      tenant_id: tenantId,
      environment,
    });
  }

  initiatePayment({ paymentMode, paymentData, tenantId = null, environment = null }) {
    return this._request("/v1/payments/purchase-pay", "POST", {
      payment_mode: paymentMode,
      data: paymentData,
      tenant_id: tenantId,
      environment,
    });
  }

  // 5. Orders & SIPs
  placeNormalOrder({ orderData, tenantId = null, environment = null }) {
    return this._request("/v1/orders/normal", "POST", {
      data: orderData,
      tenant_id: tenantId,
      environment,
    });
  }

  registerSIP({ sipData, tenantId = null, environment = null }) {
    return this._request("/v1/orders/sip", "POST", {
      data: sipData,
      tenant_id: tenantId,
      environment,
    });
  }

  getOrderStatus({ fromDate, toDate, transType = "ALL", tenantId = null, environment = null }) {
    return this._request("/v1/orders/status", "POST", {
      from_date: fromDate,
      to_date: toDate,
      trans_type: transType,
      tenant_id: tenantId,
      environment,
    });
  }
}

module.exports = NSEGatewayClient;
