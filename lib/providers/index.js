import { NotConfigured } from "../errors.js";
import { createMockProvider } from "./mock.js";
import { createHiggsfieldProvider } from "./higgsfield.js";

// A provider turns (photo + prompt) into a character image, and (image + prompt) into a 15 second video.
// Interface: imageStart({photoUrl, prompt}) -> {id}; imageStatus(id) -> {state:'running'|'done'|'failed', bytes|url, error?}
//            videoStart({imageUrl, prompt, seconds}) -> {id}; videoStatus(id) -> same shape.
// PROVIDER=higgsfield (needs HF_API_KEY_ID and HF_API_KEY_SECRET) or PROVIDER=mock for tests.
export function getProvider() {
  const p = process.env.PROVIDER;
  if (p === "mock") return createMockProvider();
  if (p === "higgsfield") return createHiggsfieldProvider();
  throw new NotConfigured("PROVIDER (set PROVIDER=higgsfield)");
}
