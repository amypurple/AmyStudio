import { estimateLightDecodeCycles } from "./codecEstimatelight.js";
import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// Only for the standalone RAM benchmark adapters.
export function estimateLightRamDecodeCycles(codec, packed) {
  if (!["msc1", "lzf", "nibble"].includes(codec)) throw new RangeError("Unsupported light RAM codec");
  const { cycles, outputBytes, packedBytes } = estimateLightDecodeCycles(codec, packed);
  if (!outputBytes) throw new RangeError("Expected nonempty output");
  let ram = cycles;
  if (codec === "nibble") {
    ram += 15 - 7 * outputBytes;
  } else {
    ram -= codec === "msc1" ? 54 : 85;
    // The shared direct model has already checked packet bounds and distances.
    for (let pos = 0; pos < packed.length;) {
      const token = packed[pos++];
      if (codec === "msc1") {
        if (!token) break;
        if (token < 128) {
          pos += token;
          ram += 8 - 13 * token;
        } else {
          pos++;
          ram += 10 - 11 * (((token & 124) >> 2) || 32);
        }
      } else {
        if (token === 255) break;
        if (token < 32) {
          const length = token + 1;
          pos += length;
          ram += 8 - 25 * length;
        } else {
          const length = token >= 224 ? packed[pos++] + 9 : (token >> 5) + 2;
          pos++;
          ram -= 20 + 177 * length;
        }
      }
    }
  }
  const upload = estimateOs7VramUploadCycles(outputBytes);
  return { outputBytes, packedBytes, ram, upload, ramUpload: ram + upload };
}
