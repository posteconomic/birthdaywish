import crypto from "node:crypto";

// Verifies a Stripe-Signature header against the raw request body.
export function verifyStripeSignature(raw, header, secret, nowSec = Math.floor(Date.now() / 1000), tolerance = 300) {
  if (!header || !secret) return false;
  let t = null; const sigs = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("="); if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") sigs.push(v);
  }
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowSec - Number(t)) > tolerance) return false;
  const expected = crypto.createHmac("sha256", secret).update(t + "." + raw, "utf8").digest("hex");
  const eb = Buffer.from(expected, "hex");
  return sigs.some((s) => {
    if (!/^[0-9a-f]{64}$/i.test(s)) return false;
    const sb = Buffer.from(s, "hex");
    return sb.length === eb.length && crypto.timingSafeEqual(sb, eb);
  });
}

// Which add-ons were bought? Needs a read-only key; without one we just record none.
export async function fetchAddons(sessionId, fetchImpl = fetch) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const r = await fetchImpl(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}/line_items?limit=20&expand[]=data.price.product`, {
    headers: { Authorization: "Bearer " + key }
  });
  if (!r.ok) throw new Error("Stripe line items failed: " + r.status);
  const j = await r.json();
  return (j.data || []).map((li) => li.price && li.price.product && li.price.product.metadata)
    .filter((m) => m && m.kind === "addon" && m.code).map((m) => m.code);
}
