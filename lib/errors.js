// Thrown when a step needs a key or setting that has not been added yet.
// The worker leaves the job queued and tries again later instead of burning retries.
export class NotConfigured extends Error {
  constructor(what) { super("Not configured: " + what); this.name = "NotConfigured"; this.what = what; }
}
export const need = (name) => {
  const v = process.env[name];
  if (!v) throw new NotConfigured(name);
  return v;
};
