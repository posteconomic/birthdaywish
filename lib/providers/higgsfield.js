import { NotConfigured } from "../errors.js";

// Higgsfield platform API (docs.higgsfield.ai), as read on 2026-12-17:
//   POST {base}/{model path}   Authorization: Key {id}:{secret}   JSON body   -> {request_id, status_url}
//   GET  status_url            -> {status: queued|in_progress|completed|failed|nsfw|canceled, images[0].url | video.url}
// Video:  bytedance/seedance-2.5/reference-to-video  {prompt, image_urls[1..30], duration 4-30, resolution, aspect_ratio, generate_audio}
// Image:  alibaba/qwen-image-3/edit                  {prompt, image_urls[1..3], resolution 1k|2k, aspect_ratio}
// Not confirmed against a live call yet: the text-to-image body (used only when an order has no photo),
// and whether Qwen keeps a likeness well enough. Both paths can be changed with env vars.
const BASE = "https://api.higgsfield.ai";
const DEFAULTS = {
  image: "/alibaba/qwen-image-3/edit",
  imageNoPhoto: "/alibaba/qwen-image-3/text-to-image",
  video: "/bytedance/seedance-2.5/reference-to-video"
};
const RUNNING = new Set(["queued", "in_progress"]);

export function createHiggsfieldProvider({ fetchImpl = fetch, env = process.env } = {}) {
  const base = (env.HF_BASE_URL || BASE).replace(/\/+$/, "");
  const need = (n) => { if (!env[n]) throw new NotConfigured(n); return env[n]; };
  const auth = () => `Key ${need("HF_API_KEY_ID")}:${need("HF_API_KEY_SECRET")}`;
  const path = (k, e) => env[e] || DEFAULTS[k];

  async function call(method, url, body, key) {
    const headers = { Authorization: auth(), Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    if (key) headers["Idempotency-Key"] = String(key).slice(0, 200);
    const r = await fetchImpl(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) });
    const text = await r.text();
    let j = null; try { j = text ? JSON.parse(text) : null; } catch { /* not json */ }
    if (!r.ok) {
      const detail = (j && (j.detail || j.message || j.error)) || text.slice(0, 200) || r.statusText;
      const e = new Error(`Higgsfield ${r.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 200)}`);
      e.status = r.status; throw e; // 4xx other than 429 will fail the job after its retries; the worker backs off between them
    }
    return j || {};
  }

  // The status URL comes back in the submit response; only follow it if it is on the API host.
  const statusUrl = (id) => {
    if (/^https:\/\//.test(id)) { if (new URL(id).origin !== new URL(base).origin) throw new Error("Refusing status URL on another host"); return id; }
    return `${base}/requests/${encodeURIComponent(id)}/status`;
  };
  const submit = async (p, body, key) => {
    const j = await call("POST", base + p, body, key);
    if (!j.request_id) throw new Error("Higgsfield did not return a request id");
    return { id: j.status_url && new URL(j.status_url).origin === new URL(base).origin ? j.status_url : j.request_id };
  };
  async function status(id, pick) {
    const j = await call("GET", statusUrl(id));
    const s = String(j.status || "");
    if (RUNNING.has(s)) return { state: "running" };
    if (s === "completed") {
      const url = pick(j);
      return url ? { state: "done", url } : { state: "failed", error: "Finished with no output file" };
    }
    if (s === "nsfw") return { state: "failed", error: "Blocked by Higgsfield's content check" };
    if (s === "failed" || s === "canceled") return { state: "failed", error: "Generation " + s + (j.error ? ": " + String(j.error).slice(0, 200) : "") };
    return { state: "running" }; // unknown status: keep polling, the job's poll limit ends it
  }

  return {
    name: "higgsfield",
    async imageStart({ photoUrl, prompt, key }) {
      if (photoUrl) {
        return submit(path("image", "HF_IMAGE_PATH"), {
          prompt, image_urls: [photoUrl],
          resolution: env.HF_IMAGE_RESOLUTION || "1k",
          aspect_ratio: env.HF_IMAGE_ASPECT || "4:3"
        }, key);
      }
      return submit(path("imageNoPhoto", "HF_IMAGE_NOPHOTO_PATH"), { prompt }, key);
    },
    imageStatus: (id) => status(id, (j) => j.images && j.images[0] && j.images[0].url),
    async videoStart({ imageUrl, prompt, seconds, key }) {
      const duration = Math.max(4, Math.min(30, Math.round(Number(seconds) || 15)));
      return submit(path("video", "HF_VIDEO_PATH"), {
        prompt, image_urls: [imageUrl], duration,
        resolution: env.HF_VIDEO_RESOLUTION || "720p",
        aspect_ratio: "16:9",
        generate_audio: env.HF_VIDEO_AUDIO !== "false"
      }, key);
    },
    videoStatus: (id) => status(id, (j) => j.video && j.video.url)
  };
}
