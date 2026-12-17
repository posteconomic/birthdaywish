// In-memory stand-in for lib/db.js, used by the tests.
import crypto from "node:crypto";
export function createFakeDb(clock) {
  const orders = new Map(), jobs = [], files = new Map();
  const iso = () => new Date(clock.t).toISOString();
  const api = {
    orders, jobs, files,
    addOrder(o) { const row = { status: "new", access_token: crypto.randomUUID(), paid_at: null, preview: null, movie: null, movie_path: null, addons: [], photo_paths: [], created_at: iso(), ...o }; orders.set(row.id, row); return row; },
    async newOrders(n) { return [...orders.values()].filter((o) => o.status === "new").slice(0, n); },
    async getOrder(id) { const o = orders.get(id); return o ? structuredClone(o) : null; },
    async getOrderByToken(t) { const o = [...orders.values()].find((x) => x.access_token === t); return o ? structuredClone(o) : null; },
    async updateOrder(id, patch) { Object.assign(orders.get(id), structuredClone(patch)); },
    async markPaid(id, patch) { const o = orders.get(id); if (!o || o.paid_at) return null; Object.assign(o, structuredClone(patch), { status: "paid", paid_at: iso() }); return structuredClone(o); },
    async leadsToSend(sinceIso, n) { return structuredClone([...orders.values()].filter((o) => o.tracking_ok && !o.capi_lead_at && o.created_at >= sinceIso).slice(0, n)); },
    async purchasesToSend(sinceIso, n) { return structuredClone([...orders.values()].filter((o) => o.tracking_ok && !o.capi_purchase_at && o.paid_at && o.paid_at >= sinceIso).slice(0, n)); },
    async countPreviewJobs({ sinceIso, email }) { return jobs.filter((j) => j.kind === "preview" && j.created_at >= sinceIso && (!email || orders.get(j.order_id).email === email)).length; },
    async createJob(j) { if (jobs.find((x) => x.order_id === j.order_id && x.kind === j.kind && x.seq === j.seq)) return null; const row = { id: crypto.randomUUID(), status: "queued", attempts: 0, polls: 0, provider_id: null, payload: {}, note: null, run_after: iso(), created_at: iso(), ...j }; jobs.push(row); return structuredClone(row); },
    async claimDueJobs(n) { const due = jobs.filter((j) => j.status === "queued" && j.run_after <= iso()).slice(0, n); due.forEach((j) => (j.status = "running")); return structuredClone(due); },
    async updateJob(id, patch) { Object.assign(jobs.find((j) => j.id === id), structuredClone(patch)); },
    async jobsForOrder(id) { return structuredClone(jobs.filter((j) => j.order_id === id)); },
    async requeueStuck() {},
    async signedUrl(b, p) { return `https://signed.test/${b}/${p}`; },
    async upload(b, p, bytes) { files.set(b + "/" + p, Buffer.from(bytes)); },
    async download(b, p) { if (!files.has(b + "/" + p)) throw new Error("missing " + b + "/" + p); return files.get(b + "/" + p); }
  };
  return api;
}
