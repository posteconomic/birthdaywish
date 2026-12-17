import { db } from "./db.js";
import { llm } from "./llm.js";
import { mail } from "./mail.js";
import { getProvider } from "./providers/index.js";
import { stitchClips } from "./stitch.js";
import { fetchAddons } from "./stripe.js";
import { createPipeline } from "./pipeline.js";
import { createMeta } from "./meta.js";

export const pipeline = createPipeline({ db, llm, mail, getProvider, stitchClips, meta: createMeta() });
export { db, fetchAddons };
