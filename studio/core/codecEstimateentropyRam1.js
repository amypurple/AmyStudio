import { estimateAplibDirectCycles, estimateMegalzDirectCycles } from "./codecEstimateentropy.js";
import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// These deltas target only the entropy-ram1 adapters, including their
// two register loads and CALL. They are not generic RAM decoder timings.
export function estimateEntropyRam1Cycles(codec, packed) {
  if (!(packed instanceof Uint8Array) || !packed.length || packed.length > 8192) {
    throw new RangeError("Expected a bounded packed stream");
  }
  let measuredPath, ram;
  if (codec === "aplib") {
    measuredPath = estimateAplibDirectCycles(packed);
    const { outputBytes, direct, paths: p } = measuredPath;
    const copies = p.single + p.short + p.reuse + p.near + p.middle + p.far;
    const copyBytes = outputBytes - p.literal - p.zero;
    // LDI instead of the raw emit, a RAM store for zero, and LDIR/RET for copy.
    ram = direct - 46 - 39 * p.literal - 4 * p.zero - 89 * copies - 161 * copyBytes;
  } else if (codec === "megalz") {
    measuredPath = estimateMegalzDirectCycles(packed);
    const { outputBytes, direct, paths: p } = measuredPath;
    const copies = p.one + p.two + p.three + p.variable;
    const copyBytes = outputBytes - p.literal;
    // LDIR replaces VRAM copying and AF save/restore; the dispatch jump is JR.
    ram = direct - 56 - 16 * p.literal - 21 * copies - 197 * copyBytes;
  } else {
    throw new RangeError("Unknown entropy RAM adapter");
  }
  const { packedBytes, outputBytes, paths } = measuredPath;
  const upload = estimateOs7VramUploadCycles(outputBytes);
  return { packedBytes, outputBytes, ram, upload, ramUpload: ram + upload, paths };
}
