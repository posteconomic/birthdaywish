import fs from "node:fs";

// Test provider. Real providers implement the same four methods.
// 1x1 JPEG
const JPG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
export function createMockProvider({ pollsBeforeDone = 1 } = {}) {
  const seen = new Map();
  const step = (id, bytes) => {
    const n = (seen.get(id) || 0) + 1; seen.set(id, n);
    return n <= pollsBeforeDone ? { state: "running" } : { state: "done", bytes: bytes() };
  };
  let c = 0;
  return {
    name: "mock",
    async imageStart() { return { id: "img-" + ++c }; },
    async imageStatus(id) { return step(id, () => JPG); },
    async videoStart() { return { id: "vid-" + ++c }; },
    async videoStatus(id) { return step(id, () => fs.readFileSync(process.env.MOCK_VIDEO_PATH)); }
  };
}
