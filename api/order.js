import { db, } from "../lib/app.js";
import { isUuid } from "../lib/db.js";
import { PLANS } from "../lib/config.js";

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// Customer status page data. The unguessable access token is the only credential.
export async function GET(request) {
  const token = new URL(request.url).searchParams.get("t");
  if (!isUuid(token)) return json({ error: "not found" }, 404);
  let order;
  try { order = await db.getOrderByToken(token); } catch (e) { console.error(e); return json({ error: "server error" }, 500); }
  if (!order) return json({ error: "not found" }, 404);

  const out = { status: order.status, name: order.recipient_name, paid: !!order.paid_at };
  const pv = order.preview;
  if (pv && pv.script) {
    out.preview = { title: pv.script.title, logline: pv.script.logline, outline: pv.script.outline };
    if (pv.character_path) { try { out.preview.character_url = await db.signedUrl("previews", pv.character_path, 3600); } catch {} }
  }
  if (order.status === "preview_ready") {
    const q = `?client_reference_id=${encodeURIComponent(order.id)}&prefilled_email=${encodeURIComponent(order.email)}`;
    out.plans = Object.values(PLANS).map((p) => ({ label: p.label, price: p.price, url: p.url + q }));
  }
  if (order.status === "ready" && order.movie_path) {
    try { out.movie_url = await db.signedUrl("movies", order.movie_path, 30 * 24 * 3600); } catch {}
  }
  return json(out);
}
