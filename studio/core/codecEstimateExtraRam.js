import { estimateLightDecodeCycles } from "./codecEstimatelight.js";
import { estimatePletterDirectCycles } from "./codecEstimateentropy.js";
import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// Timing of the standalone LDI/LDIR benchmark derivatives only.
export function estimateExtraRamDecodeCycles(codec, packed) {
  if (!(packed instanceof Uint8Array)) throw new TypeError("Expected packed bytes");
  let outputBytes, packedBytes, ram;
  if (codec === "pletter") {
    const model = estimatePletterDirectCycles(packed);
    ({ outputBytes, packedBytes } = model);
    ram = model.direct - 85 - 15 * model.literals - 35 * model.matches
      - 174 * (outputBytes - model.literals);
  } else if (codec === "bitbuster12") {
    const model = estimateLightDecodeCycles(codec, packed);
    ({ outputBytes, packedBytes } = model);
    const { literals, matches } = bitbusterCounts(packed);
    ram = model.cycles - 42 - 15 * literals - 28 * matches - 143 * (outputBytes - literals);
  } else {
    throw new RangeError("Unsupported extra RAM codec");
  }
  const upload = estimateOs7VramUploadCycles(outputBytes);
  return { outputBytes, packedBytes, ram, upload, ramUpload: ram + upload };
}

// The direct model has already validated the entire stream. Only token
// counts are needed here; no need to read the terminator's unused suffix.
function bitbusterCounts(packed) {
  let pos = 4, tag = 0, remaining = 0, literals = 0, matches = 0;
  function bit() {
    if (!remaining) {
      tag = packed[pos++];
      remaining = 8;
    }
    return (tag >> --remaining) & 1;
  }
  for (;;) {
    if (!bit()) {
      pos++;
      literals++;
      continue;
    }
    if (packed[pos++] & 128) for (let i = 0; i < 4; i++) bit();
    let prefix = 0;
    while (bit()) prefix++;
    if (prefix === 16) return { literals, matches };
    for (let i = 0; i < prefix; i++) bit();
    matches++;
  }
}
