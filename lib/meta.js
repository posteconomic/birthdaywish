import crypto from "node:crypto";
import { SITE_URL, META_PIXEL_ID, CURRENCY } from "./config.js";

// Meta Conversions API (server events). Sends Lead and Purchase for orders whose visitor was allowed
// to be tracked (orders.tracking_ok). Events are idempotent: the browser pixel and this module use the
// same event_id, so Meta counts each once.
// Needs META_CAPI_TOKEN (create it in Events Manager, dataset settings). Without it, everything here is a no-op.

const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const SEVEN_DAYS = 7 * 86_400_000;

export function userData(order) {
  const email = clean(order.email);
  const u = {};
  if (email) u.em = [sha(email.toLowerCase())];
  u.external_id = [sha(order.id)];
  if (clean(order.fbc)) u.fbc = order.fbc.trim(); // never hashed
  if (clean(order.fbp)) u.fbp = order.fbp.trim();
  if (clean(order.client_ua)) u.client_user_agent = order.client_ua.trim();
  return u;
}

export function buildEvent(name, order, { eventId, timeMs, value, currency }) {
  const ev = {
    event_name: name,
    event_time: Math.floor(timeMs / 1000),
    event_id: eventId,
    action_source: "website",
    event_source_url: SITE_URL() + "/",
    user_data: userData(order)
  };
  if (value != null) ev.custom_data = { value, currency: String(currency || CURRENCY).toUpperCase() };
  return ev;
}

export function createMeta({ fetchImpl = (...a) => fetch(...a), now = () => Date.now() } = {}) {
  const token = () => process.env.META_CAPI_TOKEN || "";
  const enabled = () => !!token();
  const version = () => process.env.META_GRAPH_VERSION || "v26.0";

  async function post(events) {
    // The token goes in the request body (as Meta's examples show), never in the URL, so it stays out of logs.
    const body = { data: events, access_token: token() };
    if (process.env.META_TEST_EVENT_CODE) body.test_event_code = process.env.META_TEST_EVENT_CODE;
    const r = await fetchImpl(`https://graph.facebook.com/${version()}/${META_PIXEL_ID()}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!r.ok) {
      let msg = ""; try { const j = await r.json(); msg = (j.error && (j.error.message || j.error.type)) || ""; } catch {}
      throw new Error(`Meta Conversions API ${r.status}: ${msg}`.slice(0, 240));
    }
    return r.json().catch(() => ({}));
  }

  // Event time must be within 7 days of sending; older events would make the whole request fail.
  const fresh = (ms) => now() - ms < SEVEN_DAYS - 60_000;

  return {
    enabled,
    // Returns "sent" | "skipped" (nothing to do, mark done) and throws on a send error (retry later).
    async lead(order) {
      if (!order.tracking_ok) return "skipped";
      const t = Date.parse(order.created_at);
      if (!Number.isFinite(t) || !fresh(t)) return "skipped";
      await post([buildEvent("Lead", order, { eventId: "lead-" + order.id, timeMs: t })]);
      return "sent";
    },
    async purchase(order) {
      if (!order.tracking_ok) return "skipped";
      const t = Date.parse(order.paid_at);
      if (!Number.isFinite(t) || !fresh(t)) return "skipped";
      const value = order.amount_total == null ? undefined : Math.round(order.amount_total) / 100;
      await post([buildEvent("Purchase", order, { eventId: "purchase-" + order.id, timeMs: t, value, currency: order.currency })]);
      return "sent";
    }
  };
}
