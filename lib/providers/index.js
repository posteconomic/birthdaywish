import { NotConfigured } from "../errors.js";
import { createMockProvider } from "./mock.js";

// A provider turns (photo + prompt) into a character image, and (image + prompt) into a 15 second video.
// Interface: imageStart({photoUrl, prompt}) -> {id}; imageStatus(id) -> {state:'running'|'done'|'failed', bytes|url, error?}
//            videoStart({imageUrl, prompt, seconds}) -> {id}; videoStatus(id) -> same shape.
// The real provider is not wired yet: set PROVIDER once one is chosen and implemented.
export function getProvider() {
  const p = process.env.PROVIDER;
  if (p === "mock") return createMockProvider();
  throw new NotConfigured("PROVIDER (no image/video provider chosen yet)");
}
