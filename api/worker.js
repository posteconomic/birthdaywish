import { pipeline } from "../lib/app.js";

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

// Runs every minute from Vercel Cron. Vercel sends "Authorization: Bearer $CRON_SECRET".
export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: "CRON_SECRET is not set" }, 503);
  if (request.headers.get("authorization") !== "Bearer " + secret) return json({ error: "unauthorized" }, 401);
  try { return json(await pipeline.tick()); }
  catch (e) { console.error("worker failed", e); return json({ error: String(e.message || e) }, e.name === "NotConfigured" ? 503 : 500); }
}
