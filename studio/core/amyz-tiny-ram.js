// Timing for tools/amyz-tiny-ram.asm with the SGM benchmark wrapper and M1 waits.
export function estimateAmyzTinyRamCycles(packed) {
  const maxOutput = 6144;
  if (!(packed instanceof Uint8Array) || !packed.length || packed.length > 8192) {
    throw new RangeError("Expected a bounded headerless AMYZ Tiny stream");
  }
  let ram = 71; // LD HL, LD DE, CALL, and decoder initialization.
  let cursor = 0;
  let outputBytes = 0;
  let remaining = 0;
  let buffer = 0;
  let offset = 1;
  let state = "literal";
  const paths = { literals: 0, repeat: 0, newOffset: 0, refills: 0, buckets: [] };
  const bit = () => {
    ram += 35;
    if (!remaining) {
      if (cursor >= packed.length) throw new RangeError("Truncated Tiny control bits");
      buffer = packed[cursor++];
      remaining = 8;
      paths.refills++;
      ram += 25;
    }
    return (buffer >> --remaining) & 1;
  };
  const bits = (count) => {
    let value = 0;
    for (let i = 0; i < count; i++) value = 2 * value + bit();
    return value;
  };
  const gamma = () => {
    ram += 41; // CALL, LD BC, and final RET C.
    let value = 1;
    while (!bit()) {
      ram += 39;
      value = 2 * value + bit();
      if (value > maxOutput) throw new RangeError("Tiny gamma exceeds output bound");
    }
    return value;
  };
  const copy = (length) => {
    outputBytes += length;
    if (outputBytes > maxOutput) throw new RangeError("Tiny output bound exceeded");
    ram += 23 * length - 5; // LDIR, including final iteration.
  };
  for (;;) {
    if (state === "literal") {
      const length = gamma();
      cursor += length;
      if (cursor > packed.length) throw new RangeError("Truncated Tiny literals");
      copy(length);
      paths.literals++;
      const fresh = bit();
      ram += fresh ? 13 : 8;
      state = fresh ? "new" : "repeat";
      continue;
    }
    let length;
    if (state === "new") {
      ram += 121; // Drop old offset, rotate four index bits, and test for EOF.
      const bucket = bits(4);
      if (bucket === 15) {
        if (cursor !== packed.length) throw new RangeError("Bytes after Tiny terminator");
        return { packedBytes: cursor, outputBytes, ram: ram + 12, paths };
      }
      ram += 93 + 39 * bucket; // Reconstruct and install the negative offset.
      offset = 2 ** bucket + bits(bucket);
      length = gamma() + 1;
      ram += 20; // INC BC / JR copy.
      paths.newOffset++;
      paths.buckets.push(bucket);
    } else {
      length = gamma();
      paths.repeat++;
    }
    if (offset > outputBytes) throw new RangeError("Tiny match precedes output");
    ram += 75; // Preserve the stream and convert offset to a source address.
    copy(length);
    const fresh = bit();
    ram += fresh ? 8 : 13;
    state = fresh ? "new" : "literal";
  }
}
