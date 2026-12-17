import { db } from "./db.js";
import { llm } from "./llm.js";
import { mail } from "./mail.js";
import { getProvider } from "./providers/index.js";
import { stitchClips } from "./stitch.js";
import { fetchAddons } from "./stripe.js";
import { createPipeline } from "./pipeline.js";

export const pipeline = createPipeline({ db, llm, mail, getProvider, stitchClips });
export { db, fetchAddons };
