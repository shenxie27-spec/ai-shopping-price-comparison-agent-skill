// Public shopping search gateway. The mobile page does NOT embed the long-term
// access token; instead it calls GET /session on the same gateway to exchange a
// short-lived HMAC session token (see gateway.mjs). No secrets ship to clients.
window.ECOM_REBATE_CONFIG = {
  apiBase: "https://api.solzero.top/ecom-rebate-api",
};
