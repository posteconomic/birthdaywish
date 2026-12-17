import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const run = promisify(execFile);

async function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { const m = await import("ffmpeg-static"); if (m.default) return m.default; } catch {}
  return "ffmpeg";
}

// Joins clips in order into one 1280x720 mp4. Every clip is normalised first (size, frame rate),
// because a plain "copy" join silently produces a broken file when clips differ.
export async function stitchClips(buffers) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bw-"));
  try {
    const files = [];
    for (let i = 0; i < buffers.length; i++) { const f = path.join(dir, `c${i}.mp4`); await fs.writeFile(f, buffers[i]); files.push(f); }
    const out = path.join(dir, "out.mp4"), bin = await ffmpegPath(), n = files.length;
    const inputs = files.flatMap((f) => ["-i", f]);
    const norm = files.map((_, i) => `[${i}:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p[v${i}]`).join(";");
    const enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
    const withAudio = [...inputs, "-filter_complex", `${norm};${files.map((_, i) => `[v${i}][${i}:a]`).join("")}concat=n=${n}:v=1:a=1[v][a]`, "-map", "[v]", "-map", "[a]", ...enc, "-c:a", "aac", "-b:a", "160k"];
    const silent = [...inputs, "-filter_complex", `${norm};${files.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0[v]`, "-map", "[v]", ...enc];
    try { await run(bin, ["-y", ...withAudio, out], { timeout: 280000 }); }
    catch { await run(bin, ["-y", ...silent, out], { timeout: 280000 }); }
    return await fs.readFile(out);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
