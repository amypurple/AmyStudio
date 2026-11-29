import { estimateUpkrDirectCycles } from "./codecEstimateentropy.js";
import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// Timing for the private adapter in tools/codec-estimator-upkr-ram-adapter.mjs.
// It keeps the direct decoder's entropy path and replaces only the output path.
export function estimateUpkrRamDecodeCycles(packed) {
  if (!(packed instanceof Uint8Array) || !packed.length || packed.length > 8192) {
    throw new RangeError("Expected 1 to 8192 UPKR packed bytes");
  }
  const { packedBytes, outputBytes, direct, paths } = estimateUpkrDirectCycles(packed);
  const matches = paths.newOffset + paths.repeat;
  const matchBytes = outputBytes - paths.literal;
  // Literal: 116 -> 48; match: (205N - 5) -> (23N - 5), minus SET/RES.
  const ram = direct - 68 * paths.literal - 20 * matches - 182 * matchBytes;
  const upload = estimateOs7VramUploadCycles(outputBytes);
  return { packedBytes, outputBytes, ram, upload, ramUpload: ram + upload, paths };
}
