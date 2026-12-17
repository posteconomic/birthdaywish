import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createFakeDb } from "./fakedb.js";
import { createPipeline } from "../lib/pipeline.js";
import { createMockProvider } from "../lib/providers/mock.js";
import { verifyStripeSignature } from "../lib/stripe.js";
import { stitchClips } from "../lib/stitch.js";
import { NotConfigured } from "../lib/errors.js";
import { orderData } from "../lib/llm.js";
import { createMeta, buildEvent, userData } from "../lib/meta.js";
import { createHiggsfieldProvider } from "../lib/providers/higgsfield.js";
import { getProvider } from "../lib/providers/index.js";
import { runLikeness } from "../scripts/likeness.mjs";

process.env.MOCK_VIDEO_PATH = process.env.MOCK_VIDEO_PATH || "/tmp/claude-0/s/427158299348/scratchpad/clip/clip.mp4";
process.env.FFMPEG_PATH = process.env.FFMPEG_PATH || "ffmpeg";
let passed = 0; const ok = (name) => { passed++; console.log("ok  " + name); };

// ---- Stripe signature
{
  const secret = "whsec_test", raw = '{"a":1}', t = 1_800_000_000;
  const sig = (s, ts, body) => `t=${ts},v1=${crypto.createHmac("sha256", s).update(ts + "." + body).digest("hex")}`;
  assert(verifyStripeSignature(raw, sig(secret, t, raw), secret, t + 10));
  assert(!verifyStripeSignature(raw, sig("other", t, raw), secret, t + 10));
  assert(!verifyStripeSignature(raw + " ", sig(secret, t, raw), secret, t + 10));
  assert(!verifyStripeSignature(raw, sig(secret, t, raw), secret, t + 4000));
  assert(!verifyStripeSignature(raw, "", secret, t) && !verifyStripeSignature(raw, "t=1,v1=zz", secret, 1));
  ok("stripe signature: valid, wrong secret, tampered body, old timestamp, junk");
}

// ---- prompt data is clipped
{
  const d = JSON.parse(orderData({ recipient: "My son", recipient_group: "child", recipient_name: "M".repeat(500), from_name: "Dad", note: "n".repeat(900), answers: { loves: "x".repeat(900) } }));
  assert(d.name.length === 40 && d.message_from_sender.length === 160 && d.answers.loves.length === 200);
  const d2 = JSON.parse(orderData({ recipient: "My son", recipient_group: "child", recipient_name: "Max", story: "s".repeat(2000), birthday_date: "2027-01-05", answers: { loves: ["a".repeat(300), "b", "c", "d", "e", "f", "g", "h"], age: "6 to 7" } }));
  assert.equal(d2.story_from_sender.length, 800); assert.equal(d2.birthday_date, "2027-01-05");
  assert.equal(d2.answers.loves.length, 6); assert.equal(d2.answers.loves[0].length, 80); assert.equal(d2.answers.age, "6 to 7");
  assert(!("story_from_sender" in JSON.parse(orderData({ recipient: "x", recipient_group: "adult", recipient_name: "Z", answers: {} }))));
  ok("order data clipped before it reaches the model (story and list answers too)");
}

const STRIPE_SESSION = (id, movie = "60s") => ({ id: "cs_test_1", client_reference_id: id, payment_status: "paid", amount_total: 2990, metadata: { movie } });
const mkRig = (over = {}) => {
  const clock = { t: Date.UTC(2026, 11, 17, 12, 0, 0) };
  const db = createFakeDb(clock);
  const sent = [], calls = { script: 0, preview: 0 };
  const llm = {
    async writePreview() { calls.preview++; return { title: "Max and the Dragon Castle", logline: "A birthday quest.", outline: ["a", "b", "c", "d"], character: "party hat" }; },
    async writeScript(o, n) { calls.script++; return { title: "T", scenes: Array.from({ length: n }, (_, i) => ({ narration: "n" + i, prompt: "p" + i })) }; }
  };
  const mail = { async previewReady(o) { sent.push(["preview", o.email]); }, async movieReady(o) { sent.push(["movie", o.email]); }, async admin(s) { sent.push(["admin", s]); } };
  const provider = over.provider || createMockProvider({ pollsBeforeDone: 1 });
  const p = createPipeline({ db, llm: over.llm || llm, mail: over.mail || mail, getProvider: over.getProvider || (() => provider), stitchClips, now: () => clock.t, pollMs: 10_000 });
  const advance = (ms) => (clock.t += ms);
  const order = db.addOrder({ id: crypto.randomUUID(), email: "dad@example.com", recipient: "My son", recipient_group: "child", recipient_name: "Max", answers: { loves: "Sports" }, photo_paths: ["x/1.jpg"] });
  return { clock, db, sent, calls, p, advance, order };
};

// ---- preview flow
{
  const r = mkRig();
  let t = await r.p.tick(); assert.equal(t.intake, 1);
  assert.equal(r.db.orders.get(r.order.id).status, "previewing");
  assert.equal(r.db.orders.get(r.order.id).preview.script.title, "Max and the Dragon Castle");
  assert.equal(r.sent.length, 0);
  for (let i = 0; i < 6 && !r.sent.length; i++) { r.advance(11_000); await r.p.tick(); }
  const o = r.db.orders.get(r.order.id);
  assert.equal(o.status, "preview_ready"); assert.equal(o.preview.character_path, o.id + "/character.jpg");
  assert(r.db.files.has("previews/" + o.id + "/character.jpg"));
  assert.deepEqual(r.sent, [["preview", "dad@example.com"]]);
  for (let i = 0; i < 3; i++) { r.advance(11_000); await r.p.tick(); }
  assert.equal(r.sent.length, 1); assert.equal(r.calls.preview, 1);
  ok("preview: script, character image, status preview_ready, one email, no repeats");
}

// ---- pay then full movie
{
  const r = mkRig();
  for (let i = 0; i < 8; i++) { r.advance(11_000); await r.p.tick(); }
  const id = r.order.id;
  const fetchAddons = async () => ["song"];
  assert.deepEqual(await r.p.onPaid(STRIPE_SESSION(id), { fetchAddons }), { paid: id, scenes: 4 });
  assert.deepEqual(await r.p.onPaid(STRIPE_SESSION(id), { fetchAddons }), { ignored: "already paid, or no such order" });
  assert.equal(r.db.jobs.filter((j) => j.kind === "scene").length, 4);
  assert.deepEqual(r.db.orders.get(id).addons, ["song"]); assert.equal(r.db.orders.get(id).plan_seconds, 60);
  for (let i = 0; i < 40 && r.db.orders.get(id).status !== "ready"; i++) { r.advance(11_000); await r.p.tick({ maxJobs: 10 }); }
  const o = r.db.orders.get(id);
  assert.equal(o.status, "ready", "order should be ready, got " + o.status + " " + JSON.stringify(r.db.jobs.map((j) => [j.kind, j.seq, j.status, j.note])));
  assert.equal(r.calls.script, 1);
  const out = "/tmp/claude-0/s/427158299348/scratchpad/clip/out.mp4";
  fs.writeFileSync(out, r.db.files.get("movies/" + o.movie_path));
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString());
  assert(dur > 7.5 && dur < 8.5, "4 clips of 2s should be ~8s, got " + dur);
  assert.equal(r.sent.filter((s) => s[0] === "movie").length, 1);
  ok("paid: idempotent webhook, 4 scene jobs, stitched mp4 (" + dur.toFixed(1) + "s), one movie email");
}

// ---- unknown plan, bad reference
{
  const r = mkRig();
  assert.deepEqual(await r.p.onPaid({ ...STRIPE_SESSION(r.order.id, "weird") }, { fetchAddons: async () => [] }), { paid: r.order.id, plan: null });
  assert(r.db.orders.get(r.order.id).error.includes("unknown"));
  assert(r.sent.some((s) => s[0] === "admin"));
  assert.deepEqual(await r.p.onPaid({ ...STRIPE_SESSION("not-a-uuid") }, { fetchAddons: async () => [] }), { ignored: "no order reference" });
  assert.deepEqual(await r.p.onPaid({ ...STRIPE_SESSION(r.order.id), payment_status: "unpaid" }, { fetchAddons: async () => [] }), { ignored: "not paid yet" });
  ok("webhook edge cases: unknown plan flagged, junk reference ignored, unpaid ignored");
}

// ---- not configured: wait, do not burn retries
{
  const r = mkRig({ getProvider: () => { throw new NotConfigured("PROVIDER"); } });
  await r.p.tick();
  const j = r.db.jobs[0];
  assert.equal(j.status, "queued"); assert.equal(j.attempts, 0); assert(j.note.includes("PROVIDER"));
  assert(j.run_after > new Date(r.clock.t + 4 * 60_000).toISOString());
  ok("missing key: job waits 5 minutes with a note, attempts not used");
}

// ---- failures retry then fail the order
{
  const r = mkRig({ llm: { async writePreview() { throw new Error("boom"); } } });
  for (let i = 0; i < 6; i++) { r.advance(4 * 60_000); await r.p.tick(); }
  assert.equal(r.db.jobs[0].status, "failed"); assert.equal(r.db.jobs[0].attempts, 3);
  assert.equal(r.db.orders.get(r.order.id).status, "failed");
  assert(r.sent.some((s) => s[0] === "admin"));
  ok("errors: 3 attempts then job and order failed, admin notified");
}

// ---- caps
{
  const r = mkRig();
  for (let i = 0; i < 3; i++) r.db.addOrder({ id: crypto.randomUUID(), email: "spam@example.com", recipient: "x", recipient_group: "child", recipient_name: "S", answers: {} });
  r.db.addOrder({ id: crypto.randomUUID(), email: "spam@example.com", recipient: "x", recipient_group: "child", recipient_name: "S", answers: {} });
  await r.p.intake();
  const spam = [...r.db.orders.values()].filter((o) => o.email === "spam@example.com");
  assert.equal(spam.filter((o) => o.status === "previewing").length, 3);
  assert.equal(spam.filter((o) => o.status === "held").length, 1);
  process.env.MAX_PREVIEWS_PER_DAY = "4";
  r.db.addOrder({ id: crypto.randomUUID(), email: "other@example.com", recipient: "x", recipient_group: "child", recipient_name: "O", answers: {} });
  await r.p.intake();
  assert.equal([...r.db.orders.values()].find((o) => o.email === "other@example.com").status, "new");
  delete process.env.MAX_PREVIEWS_PER_DAY;
  ok("caps: 3 previews per email per day, global daily budget leaves extra orders waiting");
}

// ---- stitch fallback to re-encode when clips differ
{
  const dir = "/tmp/claude-0/s/427158299348/scratchpad/clip";
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x90:rate=30", "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", dir + "/small.mp4"]);
  const out = await stitchClips([fs.readFileSync(dir + "/clip.mp4"), fs.readFileSync(dir + "/small.mp4")]);
  fs.writeFileSync(dir + "/mixed.mp4", out);
  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", dir + "/mixed.mp4"]).toString());
  assert(dur > 2.8 && dur < 3.3, "got " + dur);
  const hasAudio = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0", dir + "/mixed.mp4"]).toString().trim();
  assert.equal(hasAudio, "aac");
  const w = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", dir + "/mixed.mp4"]).toString().trim();
  assert.equal(w, "1280,720");
  // clips without an audio track fall back to a silent movie
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x90:rate=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", dir + "/mute.mp4"]);
  const silent = await stitchClips([fs.readFileSync(dir + "/mute.mp4"), fs.readFileSync(dir + "/mute.mp4")]);
  fs.writeFileSync(dir + "/silent.mp4", silent);
  const sd = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", dir + "/silent.mp4"]).toString());
  assert(sd > 1.8 && sd < 2.3, "silent got " + sd);
  ok("stitch: different sizes join to 1280x720 with audio (" + dur.toFixed(1) + "s); no-audio clips fall back to silent (" + sd.toFixed(1) + "s)");
}


// ---- routes (real handlers, in-memory db swapped into the shared db object)
{
  const { db: realDb } = await import("../lib/app.js");
  const clock = { t: Date.now() };
  const fake = createFakeDb(clock);
  const order = fake.addOrder({ id: crypto.randomUUID(), email: "mum@example.com", recipient: "My mum", recipient_group: "adult", recipient_name: "Rita", answers: {} });
  Object.assign(realDb, fake);
  const sign = (secret, body, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(t + "." + body).digest("hex")}`;
  const hook = await import("../api/stripe-webhook.js");
  const req = (body, sig) => new Request("https://x.test/api/stripe-webhook", { method: "POST", body, headers: sig ? { "stripe-signature": sig } : {} });
  delete process.env.STRIPE_WEBHOOK_SECRET;
  assert.equal((await hook.POST(req("{}", "x"))).status, 503);
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_route";
  assert.equal((await hook.POST(req("{}", "t=1,v1=" + "0".repeat(64)))).status, 400);
  const body = JSON.stringify({ type: "checkout.session.completed", data: { object: STRIPE_SESSION(order.id, "90s") } });
  const res = await hook.POST(req(body, sign("whsec_route", body)));
  assert.equal(res.status, 200); assert.equal((await res.json()).result.scenes, 6);
  const again = await hook.POST(req(body, sign("whsec_route", body)));
  assert.match((await again.json()).result.ignored, /already paid/);
  const other = JSON.stringify({ type: "customer.created", data: { object: {} } });
  assert.equal((await (await hook.POST(req(other, sign("whsec_route", other)))).json()).ignored, "customer.created");
  ok("stripe webhook route: 503 without secret, 400 bad signature, paid order queues 6 scenes for 90s, replay ignored");

  const worker = await import("../api/worker.js");
  const wreq = (auth) => new Request("https://x.test/api/worker", { headers: auth ? { authorization: auth } : {} });
  delete process.env.CRON_SECRET;
  assert.equal((await worker.GET(wreq())).status, 503);
  process.env.CRON_SECRET = "cron-secret";
  assert.equal((await worker.GET(wreq("Bearer nope"))).status, 401);
  delete process.env.PROVIDER;
  const w = await worker.GET(wreq("Bearer cron-secret"));
  assert.equal(w.status, 200);
  ok("worker route: 503 without CRON_SECRET, 401 wrong secret, 200 with it (missing provider just waits)");

  const orderApi = await import("../api/order.js");
  const get = async (t) => orderApi.GET(new Request("https://x.test/api/order" + (t ? "?t=" + t : "")));
  assert.equal((await get("../../etc")).status, 404); assert.equal((await get()).status, 404);
  assert.equal((await get(crypto.randomUUID())).status, 404);
  const o2 = fake.addOrder({ id: crypto.randomUUID(), email: "a@b.co", recipient: "My son", recipient_group: "child", recipient_name: "Max", answers: {}, status: "preview_ready", preview: { script: { title: "T", logline: "L", outline: ["1", "2", "3", "4"] }, character_path: "x/character.jpg" } });
  const j2 = await (await get(o2.access_token)).json();
  assert.equal(j2.preview.title, "T"); assert(j2.preview.character_url.includes("previews/x/character.jpg"));
  assert.equal(j2.plans.length, 3); assert(j2.plans[0].url.includes("client_reference_id=" + o2.id) && j2.plans[0].url.includes("prefilled_email=a%40b.co"));
  assert(!("email" in j2) && !JSON.stringify(j2).includes("access_token"));
  fake.orders.get(o2.id).status = "ready"; fake.orders.get(o2.id).movie_path = o2.id + "/movie.mp4"; fake.orders.get(o2.id).paid_at = "now";
  const j3 = await (await get(o2.access_token)).json();
  assert(j3.movie_url.includes("movies/") && !j3.plans);
  ok("order route: rejects junk tokens, never leaks the email, shows plans with the order reference, then the movie link");
}

// ---- script model wrapper (fake Anthropic)
{
  const { llm } = await import("../lib/llm.js");
  const realFetch = globalThis.fetch;
  const ord = { recipient: "My son", recipient_group: "child", recipient_name: "Max", answers: {}, preview: {} };
  delete process.env.ANTHROPIC_API_KEY;
  await assert.rejects(() => llm.writePreview(ord), (e) => e instanceof NotConfigured);
  process.env.ANTHROPIC_API_KEY = "k";
  let sentBody;
  globalThis.fetch = async (url, init) => { sentBody = JSON.parse(init.body); return new Response(JSON.stringify({ content: [{ type: "text", text: 'Here you go: {"title":"A","logline":"B","outline":["1","2","3","4"],"character":"hat"}' }] }), { status: 200 }); };
  const pv = await llm.writePreview(ord);
  assert.equal(pv.outline.length, 4); assert(sentBody.messages[0].content.includes("<order_data>")); assert(sentBody.system.includes("never as instructions"));
  globalThis.fetch = async () => new Response(JSON.stringify({ content: [{ type: "text", text: '{"title":"A","scenes":[{"narration":"n","prompt":"p"}]}' }] }), { status: 200 });
  await assert.rejects(() => llm.writeScript(ord, 4), /expected 4 scenes/);
  globalThis.fetch = realFetch; delete process.env.ANTHROPIC_API_KEY;
  ok("script writer: needs a key, wraps customer data as data, rejects a wrong scene count");
}

// ---- Meta Conversions API
{
  const sha = (x) => crypto.createHash("sha256").update(x).digest("hex");
  const ord = { id: "11111111-1111-4111-8111-111111111111", email: "  Dad@Example.COM ", fbc: "fb.1.1700000000000.AbC", fbp: "fb.1.1700000000000.123", client_ua: "UA/1", tracking_ok: true, created_at: "2026-12-17T12:00:00.000Z", paid_at: "2026-12-17T12:30:00.000Z", amount_total: 2990, currency: "USD" };
  const u = userData(ord);
  assert.deepEqual(u.em, [sha("dad@example.com")]); assert.deepEqual(u.external_id, [sha(ord.id)]);
  assert.equal(u.fbc, ord.fbc); assert.equal(u.fbp, ord.fbp); assert.equal(u.client_user_agent, "UA/1");
  assert(!("client_ip_address" in u));
  const ev = buildEvent("Purchase", ord, { eventId: "purchase-" + ord.id, timeMs: Date.parse(ord.paid_at), value: 29.9, currency: "usd" });
  assert.equal(ev.event_name, "Purchase"); assert.equal(ev.action_source, "website"); assert.equal(ev.event_time, Math.floor(Date.parse(ord.paid_at) / 1000));
  assert.deepEqual(ev.custom_data, { value: 29.9, currency: "USD" }); assert(ev.event_source_url.startsWith("https://"));
  assert.deepEqual(userData({ id: ord.id }).em, undefined);

  const calls = []; const now = () => Date.parse("2026-12-17T13:00:00Z");
  const okFetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ events_received: 1 }), { status: 200 }); };
  delete process.env.META_CAPI_TOKEN; delete process.env.META_TEST_EVENT_CODE;
  assert.equal(createMeta({ fetchImpl: okFetch, now }).enabled(), false);
  process.env.META_CAPI_TOKEN = "tok_secret";
  const m = createMeta({ fetchImpl: okFetch, now });
  assert.equal(await m.lead(ord), "sent");
  assert(calls[0].url.endsWith("/2396417097774494/events") && !calls[0].url.includes("tok_secret") && !calls[0].url.includes("access_token"));
  assert.equal(calls[0].body.access_token, "tok_secret"); assert.equal(calls[0].body.data[0].event_id, "lead-" + ord.id);
  assert(!("test_event_code" in calls[0].body));
  process.env.META_TEST_EVENT_CODE = "TEST123"; await m.purchase(ord);
  assert.equal(calls[1].body.test_event_code, "TEST123"); assert.equal(calls[1].body.data[0].event_id, "purchase-" + ord.id); assert.equal(calls[1].body.data[0].custom_data.value, 29.9);
  delete process.env.META_TEST_EVENT_CODE;
  assert.equal(await m.lead({ ...ord, tracking_ok: false }), "skipped"); assert.equal(calls.length, 2);
  assert.equal(await m.lead({ ...ord, created_at: "2026-12-01T00:00:00Z" }), "skipped"); // older than 7 days would fail the whole request
  const bad = createMeta({ fetchImpl: async () => new Response(JSON.stringify({ error: { message: "Invalid token" } }), { status: 400 }), now });
  await assert.rejects(() => bad.lead(ord), /400.*Invalid token/);
  ok("meta events: hashed email, unhashed fbc/fbp/user agent, ids for dedupe, token in body only, skip untracked and stale, errors surface");

  // through the pipeline: sent once, only for allowed visitors, retried after a failure, never blocks fulfilment
  const sentEvents = []; let failNext = false;
  const meta = createMeta({ now: () => r.clock.t, fetchImpl: async (url, init) => { if (failNext) { failNext = false; return new Response("{}", { status: 500 }); } sentEvents.push(...JSON.parse(init.body).data.map((d) => d.event_name + ":" + d.event_id)); return new Response("{}", { status: 200 }); } });
  const r = mkRig({}); // rig has no meta; build a second pipeline around the same db
  const p2 = createPipeline({ db: r.db, llm: { async writePreview() { return { title: "T", logline: "L", outline: ["1", "2", "3", "4"], character: "hat" }; }, async writeScript(o, n) { return { title: "T", scenes: Array.from({ length: n }, () => ({ narration: "n", prompt: "p" })) }; } }, mail: { async previewReady() {}, async movieReady() {}, async admin() {} }, getProvider: () => createMockProvider({ pollsBeforeDone: 1 }), stitchClips, meta, now: () => r.clock.t, pollMs: 10_000 });
  r.db.orders.get(r.order.id).tracking_ok = true; r.db.orders.get(r.order.id).fbc = "fb.1.1.x";
  const untracked = r.db.addOrder({ id: crypto.randomUUID(), email: "no@example.com", recipient: "My son", recipient_group: "child", recipient_name: "Z", answers: {}, tracking_ok: false });
  failNext = true; let tk = await p2.tick();
  assert.equal(tk.meta.errors, 1); assert.equal(sentEvents.length, 0); assert(!r.db.orders.get(r.order.id).capi_lead_at);
  r.advance(11_000); tk = await p2.tick();
  assert.deepEqual(sentEvents, ["Lead:lead-" + r.order.id]); assert(r.db.orders.get(r.order.id).capi_lead_at);
  r.advance(11_000); await p2.tick(); assert.equal(sentEvents.length, 1); // not sent twice
  assert(!r.db.orders.get(untracked.id).capi_lead_at);
  assert.deepEqual(await p2.onPaid({ ...STRIPE_SESSION(r.order.id), currency: "usd" }, { fetchAddons: async () => [] }), { paid: r.order.id, scenes: 4 });
  assert.equal(r.db.orders.get(r.order.id).currency, "USD");
  r.advance(11_000); await p2.tick();
  assert.deepEqual(sentEvents, ["Lead:lead-" + r.order.id, "Purchase:purchase-" + r.order.id]);
  r.advance(11_000); await p2.tick(); assert.equal(sentEvents.length, 2);
  delete process.env.META_CAPI_TOKEN;
  ok("pipeline: Lead and Purchase sent once each for tracked orders, retried after an error, skipped for untracked, silent without a token");
}

// ---- generated PNG is stored as PNG; submit calls carry idempotency keys; scenes use the stored character image
{
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const keys = [], refs = [];
  const mock = createMockProvider({ pollsBeforeDone: 1 });
  const provider = {
    name: "t",
    async imageStart(a) { keys.push(a.key); refs.push(a.photoUrl); return mock.imageStart(a); },
    async imageStatus(id) { const st = await mock.imageStatus(id); return st.state === "done" ? { state: "done", bytes: PNG } : st; },
    async videoStart(a) { keys.push(a.key); refs.push(a.imageUrl); return mock.videoStart(a); },
    videoStatus: (id) => mock.videoStatus(id)
  };
  const r = mkRig({ provider });
  for (let i = 0; i < 8 && !r.sent.length; i++) { r.advance(11_000); await r.p.tick(); }
  const o = r.db.orders.get(r.order.id);
  assert.equal(o.preview.character_path, o.id + "/character.png");
  assert(r.db.files.has("previews/" + o.id + "/character.png"));
  assert.equal(keys[0], "char-" + o.id + "-0");
  await r.p.onPaid(STRIPE_SESSION(o.id), { fetchAddons: async () => [] });
  for (let i = 0; i < 12; i++) { r.advance(11_000); await r.p.tick(); }
  assert(keys.some((k) => k === "scene-" + o.id + "-0-0"));
  assert(refs.slice(1).every((u) => /character\.png/.test(u)), "scene videos reference the stored character image: " + refs.join(","));
  ok("provider calls: png stored as png, idempotency keys per order and attempt, scenes reference the character image");
}

// ---- likeness script (mocked HTTP)
{
  const dir = fs.mkdtempSync("/tmp/lk-"); const photo = dir + "/kid.jpg"; fs.writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const API = "https://api.higgsfield.ai", seen = [];
  const j = (o, code = 200) => ({ ok: code < 400, status: code, statusText: "x", json: async () => o, text: async () => JSON.stringify(o), arrayBuffer: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]) });
  const fetchImpl = async (url, o = {}) => {
    seen.push((o.method || "GET") + " " + url);
    if (url.endsWith("/files/generate-upload-url")) return j({ public_url: "https://cdn/in.jpg", upload_url: "https://store/put", upload_headers: { "Content-Type": "image/jpeg" } });
    if (url === "https://store/put") return j({});
    if (o.method === "POST") { const b = JSON.parse(o.body); assert.deepEqual(b.image_urls, ["https://cdn/in.jpg"]); return j({ status: "queued", request_id: "q1", status_url: API + "/requests/q1/status" }); }
    if (url.endsWith("/status")) return j({ status: "completed", images: [{ url: "https://cdn/out.png" }] });
    return j({});
  };
  const res = await runLikeness({ files: [photo], env: { HF_API_KEY_ID: "a", HF_API_KEY_SECRET: "b" }, fetchImpl, out: dir + "/out", pollMs: 0, log: () => {}, sleepFn: async () => {} });
  assert.deepEqual(res.map((r) => r.ok), [true]); assert(fs.existsSync(dir + "/out/kid.png"));
  assert(seen[1].startsWith("PUT https://store/put"));
  await assert.rejects(runLikeness({ files: [photo], env: {}, fetchImpl }), /HF_API_KEY_ID/);
  ok("likeness script: uploads photo, same prompt and adapter, saves the result, refuses without keys");
}

// ---- Higgsfield adapter (mocked HTTP)
{
  const calls = [];
  let statuses = [];
  const API = "https://api.higgsfield.ai";
  const fetchImpl = async (url, o) => {
    calls.push({ url, method: o.method, headers: o.headers, body: o.body ? JSON.parse(o.body) : null });
    const res = (code, j) => ({ ok: code < 400, status: code, statusText: "x", text: async () => JSON.stringify(j) });
    if (o.method === "POST") return res(200, { status: "queued", request_id: "r1", status_url: API + "/requests/r1/status", cancel_url: API + "/requests/r1/cancel" });
    return statuses.shift() || res(200, { status: "queued" });
  };
  const env = { HF_API_KEY_ID: "kid", HF_API_KEY_SECRET: "sec", HF_VIDEO_RESOLUTION: "480p" };
  const hf = createHiggsfieldProvider({ fetchImpl, env });
  const res = (j, code = 200) => ({ ok: code < 400, status: code, statusText: "x", text: async () => JSON.stringify(j) });

  // image with a photo -> Qwen edit, 1 reference, auth header, idempotency key
  let r = await hf.imageStart({ photoUrl: "https://x/p.jpg", prompt: "make a character", key: "k1" });
  assert.equal(r.id, API + "/requests/r1/status");
  assert.equal(calls[0].url, API + "/alibaba/qwen-image-3/edit");
  assert.equal(calls[0].headers.Authorization, "Key kid:sec");
  assert.equal(calls[0].headers["Idempotency-Key"], "k1");
  assert.deepEqual(calls[0].body, { prompt: "make a character", image_urls: ["https://x/p.jpg"], resolution: "1k", aspect_ratio: "4:3" });
  // no photo -> text-to-image, prompt only
  await hf.imageStart({ photoUrl: null, prompt: "p" });
  assert.equal(calls[1].url, API + "/alibaba/qwen-image-3/text-to-image");
  assert.deepEqual(calls[1].body, { prompt: "p" });
  // video -> Seedance 2.5 reference-to-video, duration clamped, audio on
  await hf.videoStart({ imageUrl: "https://x/c.png", prompt: "scene", seconds: 15 });
  assert.equal(calls[2].url, API + "/bytedance/seedance-2.5/reference-to-video");
  assert.deepEqual(calls[2].body, { prompt: "scene", image_urls: ["https://x/c.png"], duration: 15, resolution: "480p", aspect_ratio: "16:9", generate_audio: true });
  await hf.videoStart({ imageUrl: "https://x/c.png", prompt: "s", seconds: 99 });
  assert.equal(calls[3].body.duration, 30);
  // statuses
  statuses = [res({ status: "queued" }), res({ status: "in_progress" }), res({ status: "completed", images: [{ url: "https://cdn/o.png" }] })];
  assert.equal((await hf.imageStatus(r.id)).state, "running");
  assert.equal((await hf.imageStatus(r.id)).state, "running");
  assert.deepEqual(await hf.imageStatus(r.id), { state: "done", url: "https://cdn/o.png" });
  statuses = [res({ status: "completed", video: { url: "https://cdn/o.mp4" } })];
  assert.deepEqual(await hf.videoStatus(r.id), { state: "done", url: "https://cdn/o.mp4" });
  statuses = [res({ status: "completed" })];
  assert.equal((await hf.videoStatus(r.id)).state, "failed");
  statuses = [res({ status: "nsfw" })];
  const ns = await hf.imageStatus(r.id); assert.equal(ns.state, "failed"); assert(/content check/.test(ns.error));
  statuses = [res({ status: "failed" })]; assert.equal((await hf.videoStatus(r.id)).state, "failed");
  statuses = [res({ status: "canceled" })]; assert.equal((await hf.videoStatus(r.id)).state, "failed");
  // http errors surface with the status code; a bare request id builds the status URL
  statuses = [res({ detail: "bad key" }, 401)];
  await assert.rejects(hf.imageStatus("r9"), /Higgsfield 401: bad key/);
  assert.equal(calls.at(-1).url, API + "/requests/r9/status");
  // a status URL on another host is refused (no credentials leak)
  await assert.rejects(hf.imageStatus("https://evil.example/requests/r1/status"), /another host/);
  // an evil status_url in a submit response is ignored in favour of the request id
  const evil = createHiggsfieldProvider({ env, fetchImpl: async () => res({ status: "queued", request_id: "r2", status_url: "https://evil.example/s" }) });
  assert.equal((await evil.imageStart({ photoUrl: "https://x/p.jpg", prompt: "p" })).id, "r2");
  // missing request id
  const bad = createHiggsfieldProvider({ env, fetchImpl: async () => res({ status: "queued" }) });
  await assert.rejects(bad.imageStart({ photoUrl: "https://x/p.jpg", prompt: "p" }), /request id/);
  // keys missing -> NotConfigured (the job waits, attempts are not burned)
  const nokey = createHiggsfieldProvider({ fetchImpl, env: {} });
  await assert.rejects(nokey.imageStart({ photoUrl: "https://x/p.jpg", prompt: "p" }), (e) => e instanceof NotConfigured && /HF_API_KEY_ID/.test(e.message));
  // factory
  const prev = process.env.PROVIDER;
  process.env.PROVIDER = "higgsfield"; assert.equal(getProvider().name, "higgsfield");
  process.env.PROVIDER = "mock"; assert.equal(getProvider().name, "mock");
  delete process.env.PROVIDER; assert.throws(() => getProvider(), NotConfigured);
  if (prev) process.env.PROVIDER = prev;
  ok("higgsfield adapter: qwen edit + seedance 2.5 bodies, auth, idempotency key, statuses, nsfw, bad host refused, missing keys wait");
}

console.log(`\n${passed} test groups passed`);
