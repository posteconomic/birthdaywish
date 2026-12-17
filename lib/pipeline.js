import { NotConfigured } from "./errors.js";
import { PLANS, SCENE_SECONDS, MAX_PREVIEWS_PER_DAY, MAX_PREVIEWS_PER_EMAIL_PER_DAY } from "./config.js";
import { characterPrompt } from "./llm.js";

const POLL_MS = 10_000;
const MAX_POLLS = { preview: 60, scene: 120, script: 20, stitch: 400 };
const MAX_ATTEMPTS = 3;

// Generated images can come back as PNG or JPEG; store them under the right name and type.
const isPng = (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

async function fetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("Could not download generated file: " + r.status);
  return Buffer.from(await r.arrayBuffer());
}

// Everything that talks to the outside world is injected, so tests can swap it.
export function createPipeline({ db, llm, mail, getProvider, stitchClips, meta = null, now = () => Date.now(), pollMs = POLL_MS }) {
  const iso = (ms) => new Date(ms).toISOString();

  // Put the job back in the queue to check again shortly.
  async function wait(job, extra = {}) {
    const polls = (job.polls || 0) + 1;
    if (polls > (MAX_POLLS[job.kind] || 60)) throw new Error(`${job.kind} timed out waiting`);
    await db.updateJob(job.id, { status: "queued", polls, run_after: iso(now() + pollMs), note: null, ...extra });
    return "waiting";
  }
  const done = async (job) => { await db.updateJob(job.id, { status: "done", note: null }); return "done"; };

  // New orders become preview jobs, within the daily budget.
  async function intake() {
    const orders = await db.newOrders(10);
    const since = iso(now() - 86_400_000);
    let total = await db.countPreviewJobs({ sinceIso: since });
    let started = 0;
    for (const o of orders) {
      if (total >= MAX_PREVIEWS_PER_DAY()) break; // stays "new" until budget frees up
      const perEmail = await db.countPreviewJobs({ sinceIso: since, email: o.email });
      if (perEmail >= MAX_PREVIEWS_PER_EMAIL_PER_DAY()) { await db.updateOrder(o.id, { status: "held", error: "Preview limit reached for this email today." }); continue; }
      await db.createJob({ order_id: o.id, kind: "preview", seq: 0 });
      await db.updateOrder(o.id, { status: "previewing" });
      total++; started++;
    }
    return started;
  }

  const handlers = {
    async preview(job) {
      let order = await db.getOrder(job.order_id);
      let pv = order.preview || {};
      if (!pv.character_path) {
        if (!pv.script) {
          pv = { ...pv, script: await llm.writePreview(order) };
          pv.character_prompt = characterPrompt(order, pv.script);
          await db.updateOrder(order.id, { preview: pv });
        }
        const prov = getProvider();
        if (!job.provider_id) {
          const photoUrl = order.photo_paths && order.photo_paths[0] ? await db.signedUrl("photos", order.photo_paths[0], 3600) : null;
          const { id } = await prov.imageStart({ photoUrl, prompt: pv.character_prompt, key: `char-${order.id}-${job.attempts || 0}` });
          return wait(job, { provider_id: id, polls: 0 });
        }
        const st = await prov.imageStatus(job.provider_id);
        if (st.state === "running") return wait(job);
        if (st.state === "failed") throw new Error("Character image failed: " + (st.error || "unknown"));
        const bytes = st.bytes || (await fetchBytes(st.url));
        const png = isPng(bytes), cpath = `${order.id}/character.${png ? "png" : "jpg"}`;
        await db.upload("previews", cpath, bytes, png ? "image/png" : "image/jpeg");
        pv = { ...pv, character_path: cpath };
        await db.updateOrder(order.id, { preview: pv, status: order.paid_at ? order.status : "preview_ready" });
        order = { ...order, preview: pv };
      }
      if (!pv.emailed) {
        await mail.previewReady(order);
        await db.updateOrder(order.id, { preview: { ...pv, emailed: true } });
      }
      return done(job);
    },

    async script(job) {
      const order = await db.getOrder(job.order_id);
      if (!order.movie || !order.movie.script) {
        const scenes = Math.round(order.plan_seconds / SCENE_SECONDS);
        const script = await llm.writeScript(order, scenes);
        await db.updateOrder(order.id, { movie: { ...(order.movie || {}), script }, status: "generating" });
      }
      return done(job);
    },

    async scene(job) {
      const order = await db.getOrder(job.order_id);
      const script = order.movie && order.movie.script;
      if (!script) return wait(job); // script job not finished yet
      if (!order.preview || !order.preview.character_path) return wait(job); // character not ready yet
      const scene = script.scenes[job.seq];
      if (!scene) throw new Error("No script for scene " + job.seq);
      const prov = getProvider();
      if (!job.provider_id) {
        const imageUrl = await db.signedUrl("previews", order.preview.character_path, 3600);
        const { id } = await prov.videoStart({ imageUrl, prompt: scene.prompt, seconds: SCENE_SECONDS, key: `scene-${order.id}-${job.seq}-${job.attempts || 0}` });
        return wait(job, { provider_id: id, polls: 0 });
      }
      const st = await prov.videoStatus(job.provider_id);
      if (st.state === "running") return wait(job);
      if (st.state === "failed") throw new Error("Scene video failed: " + (st.error || "unknown"));
      const bytes = st.bytes || (await fetchBytes(st.url));
      await db.upload("movies", `${order.id}/scene-${job.seq}.mp4`, bytes, "video/mp4");
      return done(job);
    },

    async stitch(job) {
      let order = await db.getOrder(job.order_id);
      if (!order.movie_path) {
        const scenes = (await db.jobsForOrder(order.id)).filter((j) => j.kind === "scene").sort((a, b) => a.seq - b.seq);
        if (scenes.some((s) => s.status === "failed")) throw new Error("A scene failed, so the movie cannot be assembled.");
        if (!scenes.length || scenes.some((s) => s.status !== "done")) return wait(job);
        const clips = [];
        for (const s of scenes) clips.push(await db.download("movies", `${order.id}/scene-${s.seq}.mp4`));
        const movie = await stitchClips(clips);
        await db.upload("movies", `${order.id}/movie.mp4`, movie, "video/mp4");
        await db.updateOrder(order.id, { movie_path: `${order.id}/movie.mp4`, status: "ready" });
        order = { ...order, movie_path: `${order.id}/movie.mp4` };
      }
      if (!(order.movie && order.movie.emailed)) {
        await mail.movieReady(order);
        await db.updateOrder(order.id, { movie: { ...(order.movie || {}), emailed: true } });
      }
      return done(job);
    }
  };

  async function fail(job, err) {
    if (err instanceof NotConfigured) { // wait for a key to be added; do not burn attempts
      await db.updateJob(job.id, { status: "queued", run_after: iso(now() + 5 * 60_000), note: err.message });
      return "waiting-config";
    }
    const attempts = (job.attempts || 0) + 1;
    const note = String(err.message || err).slice(0, 300);
    if (attempts >= MAX_ATTEMPTS) {
      await db.updateJob(job.id, { status: "failed", attempts, note });
      await db.updateOrder(job.order_id, { status: "failed", error: `${job.kind}: ${note}` });
      await mail.admin("birthdaywish: an order failed", `Order ${job.order_id} failed at ${job.kind}: ${note}`);
      return "failed";
    }
    await db.updateJob(job.id, { status: "queued", attempts, note, run_after: iso(now() + attempts * 60_000) });
    return "retry";
  }

  // Send Lead and Purchase to Meta for visitors who were allowed to be tracked. Best effort: a failure here
  // never touches fulfilment, and unsent events are simply tried again on the next tick (Meta takes events up to 7 days old).
  async function sendMetaEvents() {
    const out = { lead: 0, purchase: 0, errors: 0 };
    if (!meta || !meta.enabled()) return out;
    const since = iso(now() - 6 * 86_400_000);
    for (const [kind, load, send, col] of [
      ["lead", () => db.leadsToSend(since, 20), (o) => meta.lead(o), "capi_lead_at"],
      ["purchase", () => db.purchasesToSend(since, 20), (o) => meta.purchase(o), "capi_purchase_at"]
    ]) {
      let rows = [];
      try { rows = await load(); } catch (e) { console.error("meta: could not load", kind, e.message); out.errors++; continue; }
      for (const o of rows) {
        try {
          const r = await send(o);
          await db.updateOrder(o.id, { [col]: iso(now()) });
          if (r === "sent") out[kind]++;
        } catch (e) { out.errors++; console.error("meta: " + kind + " failed for order " + String(o.id).slice(0, 8) + ": " + e.message); }
      }
    }
    return out;
  }

  async function tick({ maxJobs = 5 } = {}) {
    await db.requeueStuck(iso(now() - 10 * 60_000));
    const started = await intake();
    const jobs = await db.claimDueJobs(maxJobs);
    const results = [];
    for (const job of jobs) {
      try { results.push([job.kind, job.seq, await handlers[job.kind](job)]); }
      catch (e) { results.push([job.kind, job.seq, await fail(job, e)]); }
    }
    let metaOut = null;
    try { metaOut = await sendMetaEvents(); } catch (e) { console.error("meta step failed", e.message); }
    return { intake: started, jobs: results, ...(metaOut && (metaOut.lead || metaOut.purchase || metaOut.errors) ? { meta: metaOut } : {}) };
  }

  // Called when Stripe says an order was paid.
  async function onPaid(session, { fetchAddons }) {
    if (session.payment_status && session.payment_status !== "paid") return { ignored: "not paid yet" };
    const id = session.client_reference_id;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || "")) return { ignored: "no order reference" };
    const planKey = session.metadata && session.metadata.movie;
    const plan = PLANS[planKey];
    let addons = [];
    try { addons = (await fetchAddons(session.id)) || []; } catch {}
    const order = await db.markPaid(id, {
      stripe_session_id: session.id, plan_seconds: plan ? plan.seconds : null, addons,
      amount_total: session.amount_total == null ? null : session.amount_total,
      currency: session.currency ? String(session.currency).toUpperCase() : null,
      error: plan ? null : `Paid, but plan "${planKey}" is unknown. Fulfil by hand.`
    });
    if (!order) return { ignored: "already paid, or no such order" };
    if (!plan) { await mail.admin("birthdaywish: paid order needs attention", `Order ${id} paid with unknown plan "${planKey}".`); return { paid: id, plan: null }; }
    const n = plan.seconds / SCENE_SECONDS;
    await db.createJob({ order_id: id, kind: "script", seq: 0 });
    for (let i = 0; i < n; i++) await db.createJob({ order_id: id, kind: "scene", seq: i });
    await db.createJob({ order_id: id, kind: "stitch", seq: 0 });
    return { paid: id, scenes: n };
  }

  return { tick, intake, onPaid };
}
