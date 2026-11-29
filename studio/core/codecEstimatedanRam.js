import { estimateDanDecodeCycles } from "./codecEstimatedan.js";
import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// Only for the benchmark-only LDI/LDIR adapters, not the stock routines.
export function estimateDanRamDecodeCycles(codec, packed) {
  const { direct, outputBytes, matchBytes, matches, packedBytes } = estimateDanDecodeCycles(codec, packed);
  const literalBytes = outputBytes - matchBytes;
  const setup = codec === "dan3" ? 85 : 56;
  const literalDelta = codec === "dan2" ? -15 : 3;
  // Same wrapper/parser. Remove VRAM setup and replace each measured
  // 99 + 200N copy with 82 + 23N.
  const ram = direct - setup + literalDelta * literalBytes - 17 * matches - 177 * matchBytes;
  const upload = estimateOs7VramUploadCycles(outputBytes);
  return { outputBytes, packedBytes, ram, upload, ramUpload: ram + upload };
}
