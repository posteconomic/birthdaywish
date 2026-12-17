// Likeness test: turns real photos into the animated character the same way the pipeline does.
// Run on your own computer so your Higgsfield keys never leave it:
//   HF_API_KEY_ID=... HF_API_KEY_SECRET=... node scripts/likeness.mjs photo1.jpg photo2.jpg photo3.jpg
// Each photo costs one image generation. Results are saved to ./likeness-out/.
import fs from "node:fs";
import path from "node:path";
import { createHiggsfieldProvider } from "../lib/providers/higgsfield.js";
import { characterPrompt } from "../lib/llm.js";

const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runLikeness({ files, env = process.env, fetchImpl = fetch, out = "likeness-out", pollMs = 4000, maxPolls = 90, log = console.log, sleepFn = sleep }) {
  if (!env.HF_API_KEY_ID || !env.HF_API_KEY_SECRET) throw new Error("Set HF_API_KEY_ID and HF_API_KEY_SECRET in your shell first (do not paste them anywhere else).");
  if (!files.length) throw new Error("Give 1 to 3 photo files.");
  const base = (env.HF_BASE_URL || "https://api.higgsfield.ai").replace(/\/+$/, "");
  const auth = `Key ${env.HF_API_KEY_ID}:${env.HF_API_KEY_SECRET}`;
  const prov = createHiggsfieldProvider({ fetchImpl, env });
  fs.mkdirSync(out, { recursive: true });
  const results = [];
  for (const f of files) {
    const type = TYPES[path.extname(f).toLowerCase()];
    if (!type) throw new Error("Unsupported photo type: " + f);
    // 1. get a temporary public URL for the photo (documented upload flow)
    const r1 = await fetchImpl(base + "/files/generate-upload-url", { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify({ content_type: type }) });
    if (!r1.ok) throw new Error("Could not get an upload URL: " + r1.status);
    const up = await r1.json();
    const r2 = await fetchImpl(up.upload_url, { method: "PUT", headers: up.upload_headers || { "Content-Type": type }, body: fs.readFileSync(f) });
    if (!r2.ok) throw new Error("Photo upload failed: " + r2.status);
    // 2. same prompt the pipeline builds
    const prompt = characterPrompt({ recipient_name: "the birthday person" }, { character: "Warm, friendly, wearing a paper party hat." });
    log(`${path.basename(f)}: generating...`);
    const { id } = await prov.imageStart({ photoUrl: up.public_url, prompt, key: "likeness-" + path.basename(f) + "-" + Date.now() });
    let st = { state: "running" };
    for (let i = 0; i < maxPolls && st.state === "running"; i++) { await sleepFn(pollMs); st = await prov.imageStatus(id); }
    if (st.state !== "done") { results.push({ file: f, ok: false, error: st.error || "timed out" }); log(`  failed: ${st.error || "timed out"}`); continue; }
    const img = await fetchImpl(st.url);
    const buf = Buffer.from(await img.arrayBuffer());
    const png = buf[0] === 0x89 && buf[1] === 0x50;
    const dest = path.join(out, path.basename(f, path.extname(f)) + (png ? ".png" : ".jpg"));
    fs.writeFileSync(dest, buf);
    results.push({ file: f, ok: true, out: dest }); log(`  saved ${dest}`);
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  runLikeness({ files: process.argv.slice(2) }).then((r) => process.exit(r.every((x) => x.ok) ? 0 : 1)).catch((e) => { console.error(e.message); process.exit(1); });
}
