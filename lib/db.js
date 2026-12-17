import { need } from "./errors.js";

const base = () => process.env.SUPABASE_URL || "https://ykahqozxnddaojmnqclv.supabase.co";
const hdr = (extra = {}) => {
  const k = need("SUPABASE_SERVICE_ROLE_KEY");
  // New-style secret keys (sb_secret_...) go in apikey only; legacy JWT keys also work as a bearer token.
  const h = { apikey: k, ...extra };
  if (!k.startsWith("sb_")) h.Authorization = "Bearer " + k;
  return h;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s) => typeof s === "string" && UUID.test(s);
const q = encodeURIComponent;

async function rest(method, path, body, prefer) {
  const r = await fetch(base() + "/rest/v1/" + path, {
    method,
    headers: hdr({ "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) }),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!r.ok) throw new Error(`Supabase ${method} ${path.split("?")[0]} failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const nowIso = () => new Date().toISOString();

export const db = {
  // ----- orders
  async newOrders(limit) { return rest("GET", `orders?status=eq.new&select=id,email,created_at&order=created_at.asc&limit=${Number(limit)}`); },
  async getOrder(id) { const r = await rest("GET", `orders?id=eq.${q(id)}&select=*`); return r[0] || null; },
  async getOrderByToken(token) { const r = await rest("GET", `orders?access_token=eq.${q(token)}&select=*`); return r[0] || null; },
  async updateOrder(id, patch) { await rest("PATCH", `orders?id=eq.${q(id)}`, { ...patch, updated_at: nowIso() }, "return=minimal"); },
  // Marks paid once. Returns the order row if THIS call did it, else null (already paid or unknown).
  async markPaid(id, patch) {
    const r = await rest("PATCH", `orders?id=eq.${q(id)}&paid_at=is.null`, { ...patch, status: "paid", paid_at: nowIso(), updated_at: nowIso() }, "return=representation");
    return r && r[0] ? r[0] : null;
  },
  // ----- Meta events still to send (only visitors who were allowed to be tracked)
  async leadsToSend(sinceIso, n) { return rest("GET", `orders?tracking_ok=eq.true&capi_lead_at=is.null&created_at=gte.${q(sinceIso)}&select=id,email,created_at,fbc,fbp,client_ua,tracking_ok&order=created_at.asc&limit=${Number(n)}`); },
  async purchasesToSend(sinceIso, n) { return rest("GET", `orders?tracking_ok=eq.true&capi_purchase_at=is.null&paid_at=gte.${q(sinceIso)}&select=id,email,paid_at,amount_total,currency,fbc,fbp,client_ua,tracking_ok&order=paid_at.asc&limit=${Number(n)}`); },
  // ----- jobs
  async countPreviewJobs({ sinceIso, email }) {
    if (!email) { const r = await rest("GET", `jobs?kind=eq.preview&created_at=gte.${q(sinceIso)}&select=id`); return r.length; }
    const orders = await rest("GET", `orders?email=eq.${q(email)}&select=id&created_at=gte.${q(sinceIso)}`);
    if (!orders.length) return 0;
    const ids = orders.map((o) => o.id).join(",");
    const r = await rest("GET", `jobs?kind=eq.preview&order_id=in.(${ids})&select=id`); return r.length;
  },
  async createJob(job) {
    // unique(order_id, kind, seq) makes this idempotent
    const r = await rest("POST", "jobs?on_conflict=order_id,kind,seq", job, "resolution=ignore-duplicates,return=representation");
    return r && r[0] ? r[0] : null;
  },
  async claimDueJobs(n) {
    const due = await rest("GET", `jobs?status=eq.queued&run_after=lte.${q(nowIso())}&select=id&order=created_at.asc&limit=${Number(n)}`);
    const claimed = [];
    for (const d of due) {
      const r = await rest("PATCH", `jobs?id=eq.${d.id}&status=eq.queued`, { status: "running", updated_at: nowIso() }, "return=representation");
      if (r && r[0]) claimed.push(r[0]);
    }
    return claimed;
  },
  async updateJob(id, patch) { await rest("PATCH", `jobs?id=eq.${q(id)}`, { ...patch, updated_at: nowIso() }, "return=minimal"); },
  async jobsForOrder(orderId) { return rest("GET", `jobs?order_id=eq.${q(orderId)}&select=*&order=kind.asc,seq.asc`); },
  // jobs stuck "running" (function died mid-step) go back to the queue
  async requeueStuck(olderThanIso) { await rest("PATCH", `jobs?status=eq.running&updated_at=lt.${q(olderThanIso)}`, { status: "queued", updated_at: nowIso() }, "return=minimal"); },
  // ----- storage
  async signedUrl(bucket, path, seconds) {
    const r = await fetch(`${base()}/storage/v1/object/sign/${bucket}/${path.split("/").map(q).join("/")}`, {
      method: "POST", headers: hdr({ "Content-Type": "application/json" }), body: JSON.stringify({ expiresIn: seconds })
    });
    if (!r.ok) throw new Error("Signed URL failed: " + r.status);
    const j = await r.json();
    return base() + "/storage/v1" + j.signedURL;
  },
  async upload(bucket, path, bytes, contentType) {
    const r = await fetch(`${base()}/storage/v1/object/${bucket}/${path.split("/").map(q).join("/")}`, {
      method: "POST", headers: hdr({ "Content-Type": contentType, "x-upsert": "true" }), body: bytes
    });
    if (!r.ok) throw new Error(`Upload ${bucket}/${path} failed: ${r.status} ${(await r.text()).slice(0, 160)}`);
  },
  async download(bucket, path) {
    const r = await fetch(`${base()}/storage/v1/object/${bucket}/${path.split("/").map(q).join("/")}`, { headers: hdr() });
    if (!r.ok) throw new Error(`Download ${bucket}/${path} failed: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
};
