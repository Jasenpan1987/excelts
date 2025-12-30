import { describe, it } from "vitest";

import { compress, decompress, hasCompressionStream } from "../../modules/archive/compress.browser";

function makeData(size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0; i < out.length; i++) {
    out[i] = i & 0xff;
  }
  return out;
}

const isCI = process.env.CI === "true" || process.env.CI === "1";
const describeBench = isCI ? describe.skip : describe;

describeBench("browser compress benchmark (non-assertive)", () => {
  it("runs compress/decompress with both thresholds", async () => {
    // This is intentionally non-assertive on timing because CI environments vary.
    // It serves as a smoke test for both branches:
    // - Force JS fallback (very large threshold)
    // - Prefer native streams for almost everything (threshold=0)

    const sizes = [256];

    // Force JS fallback branch (keep inputs small to avoid timeouts).
    for (const size of sizes) {
      const data = makeData(size);
      const compressed = await compress(data, { level: 6, thresholdBytes: 1024 * 1024 * 1024 });
      const decompressed = await decompress(compressed, { thresholdBytes: 1024 * 1024 * 1024 });
      if (decompressed.length !== data.length) {
        throw new Error("decompress length mismatch");
      }
    }

    // If native stream exists, also exercise that branch
    if (hasCompressionStream()) {
      for (const size of sizes) {
        const data = makeData(size);
        const compressed = await compress(data, { level: 6, thresholdBytes: 0 });
        const decompressed = await decompress(compressed, { thresholdBytes: 0 });
        if (decompressed.length !== data.length) {
          throw new Error("decompress length mismatch (native) ");
        }
      }
    }
  });
});
