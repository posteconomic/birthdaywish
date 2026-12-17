import { pipeline, fetchAddons } from "../lib/app.js";
import { verifyStripeSignature } from "../lib/stripe.js";

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export async function POST(request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return json({ error: "STRIPE_WEBHOOK_SECRET is not set" }, 503);
  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get("stripe-signature"), secret)) return json({ error: "bad signature" }, 400);
  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: "bad json" }, 400); }
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    try { return json({ received: true, result: await pipeline.onPaid(event.data.object, { fetchAddons }) }); }
    catch (e) { console.error("webhook failed", e); return json({ error: "processing failed" }, 500); } // Stripe will retry
  }
  return json({ received: true, ignored: event.type });
}
