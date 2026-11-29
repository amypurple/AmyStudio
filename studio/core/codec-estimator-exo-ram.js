import { estimateExomizerDirectCycles } from "./codecEstimateentropy.js";
import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// Timing of the standalone Exomizer 2 raw P0 LDIR adapter only.
export function estimateExoRamDecodeCycles(packed) {
  if (!(packed instanceof Uint8Array)) throw new TypeError("Expected packed bytes");
  const { direct, outputBytes, packedBytes, paths } = estimateExomizerDirectCycles(packed);
  const literals = literalBytes(packed);
  const matches = outputBytes - literals;
  // Remove the VRAM address setup and the AF save/restore around each copy.
  // LDIR costs 23 cycles/byte (18 on the last), vs. 64/220 for VRAM.
  const packets = Object.values(paths).reduce((a, b) => a + b, 0);
  const ram = direct - 56 - 23 * packets - 41 * literals - 197 * matches;
  const upload = estimateOs7VramUploadCycles(outputBytes);
  return { outputBytes, packedBytes, ram, upload, ramUpload: ram + upload, paths };
}

// The direct parser has validated the stream. Rewalk to distinguish the
// literal-run bytes from match bytes; its public counts are per packet.
function literalBytes(packed) {
  let cursor = 1, tag = packed[0], total = 0;
  function byte() {
    if (cursor >= packed.length) throw new RangeError("Truncated Exomizer stream");
    return packed[cursor++];
  }
  function bits(n) {
    let value = 0;
    while (n-- > 0) {
      if (tag === 1) tag = 256 + byte();
      value = 2 * value + (tag & 1);
      tag >>= 1;
    }
    return value;
  }
  let base = 1;
  const table = Array.from({ length: 52 }, (_, i) => {
    if (i % 16 === 0) base = 1;
    const width = bits(4);
    const entry = { base, width };
    base += 2 ** width;
    return entry;
  });
  for (;;) {
    if (bits(1)) {
      byte();
      total++;
      continue;
    }
    let index = 0;
    while (!bits(1)) index++;
    if (index === 16) return total;
    if (index === 17) {
      const length = bits(16);
      cursor += length;
      total += length;
    } else {
      const { base, width } = table[index];
      const length = base + bits(width);
      const bucket = length === 1 ? 48 + bits(2) : (length === 2 ? 32 : 16) + bits(4);
      bits(table[bucket].width);
    }
  }
}
