import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

// Research only: the exact decoder routines and wrappers in benchmark-zx1-ram-vram.mjs.
// Costs are Z80 T-states plus one wait per opcode fetch (two for CB/ED).
export function estimateZxDecodeCycles(codec, packed) {
  if (!["zx0", "zx1", "zx2", "zx7"].includes(codec)) throw new RangeError("Unsupported ZX codec");
  if (!(packed instanceof Uint8Array) || packed.length > 8192) {
    throw new RangeError("Expected a bounded ZX byte stream");
  }
  let pos = 0;
  let buffer = 0;
  let mask = 0;
  let outputBytes = 0;
  let ram = 40; // LD HL,nn; LD DE,nn; CALL
  let directDelta = 0;
  const fail = (reason) => { throw new Error(`${codec}: ${reason}`); };
  const byte = () => {
    if (pos >= packed.length) fail("truncated stream");
    return packed[pos++];
  };
  const bit = (refillCost = 0, zx7End = false) => {
    if (!mask) {
      if (!refillCost) fail("unexpected bit-buffer refill");
      // The ZX7 RAM routine shifts 16 don't-care bits after recognizing
      // the marker. It fetches two bytes beyond the stream in ROM.
      buffer = zx7End ? 0 : byte();
      mask = 128;
      ram += refillCost;
    }
    const value = Number(Boolean(buffer & mask));
    mask >>= 1;
    return value;
  };
  const copy = (length, offset = 0) => {
    if (length < 1 || outputBytes + length > 6144) fail("output exceeds benchmark bounds");
    if (offset) {
      if (offset < 1 || offset > outputBytes) fail("invalid match offset");
    } else {
      pos += length;
      if (pos > packed.length) fail("truncated literals");
    }
    outputBytes += length;
    const ldir = 23 * length - 5; // 21+2 repeated, 16+2 final
    ram += ldir;
    if (offset) {
      // Save AF, set/clear the write bit, restore AF; final JR saves 5.
      directDelta += 30 + 200 * length - 5 - ldir;
    } else if (codec === "zx0") {
      // OUTI loop: partial page followed by full 256-byte pages.
      directDelta += 122 + 38 * length + 21 * Math.ceil(length / 256) - ldir;
    } else {
      // ZX1/2: set up the write address, then check BC before each OUT.
      directDelta += 112 + 72 * length - ldir;
    }
  };
  const finish = () => {
    if (pos !== packed.length) fail("trailing bytes");
    const upload = estimateOs7VramUploadCycles(outputBytes);
    return { packedBytes: pos, outputBytes, ram, upload, ramUpload: ram + upload, direct: ram + directDelta };
  };

  if (codec === "zx7") {
    const next = (zx7End = false) => {
      ram += 35; // CALL; ADD A,A; RET NZ (taken)
      return bit(25, zx7End);
    };
    const literal = () => {
      byte();
      if (++outputBytes > 6144) fail("output exceeds benchmark bounds");
      ram += 18; // LDI
      directDelta += 15; // LD C,$BE; OUTI; INC DE instead
    };
    ram += 8;
    directDelta += 85; // CALL zx7_set_write_addr, including the helper
    literal();
    for (;;) {
      if (!next()) {
        ram += 13;
        literal();
        continue;
      }
      ram += 8 + 12 + 11 + 5; // JR NC not taken; PUSH DE; LD BC,0; LD D,B
      let width = 0;
      for (;;) {
        if (++width > 17) fail("invalid gamma width");
        ram += 5; // INC D
        if (next()) {
          ram += 8;
          break;
        }
        ram += 13;
      }
      // Carry supplies the leading 1, so the first CALL NC is not taken.
      let value = 1;
      if (width === 17 && pos !== packed.length) fail("trailing bytes");
      ram += 11;
      directDelta -= 26; // Start at DEC D with BC=1, skipping the initial rotate.
      for (let i = 0; i < width; i++) {
        if (i) value = value * 2 + next(width === 17);
        ram += 20; // RL C; RL B
        if (i === 16) {
          ram += 13 + 11 + 8 + 11; // JR C exit; POP HL; JR NC not taken; RET
          directDelta += 3; // JP NC instead of JR NC
          return finish();
        }
        ram += 8 + 5 + (i + 1 === width ? 8 : 13);
      }
      ram += 7; // INC BC
      const low = byte();
      ram += 8 + 7 + 10 + 5; // LD E,(HL); INC HL; SLA E; INC E
      directDelta -= 5; // SLL E replaces SLA E; INC E
      let high = 0;
      if (low & 128) {
        ram += 8 + 8 + 47 + 40 + 5 + 10;
        directDelta -= 62; // Unrolled offset-bit reads; CCF/JR instead of SRL.
        for (let i = 0; i < 4; i++) high = high * 2 + next();
        high++;
      } else {
        ram += 13;
      }
      ram += 10 + 20 + 12 + 17 + 11; // RR E; EX; PUSH; SBC HL,DE; POP DE
      copy(value + 1, high * 128 + (low & 127) + 1);
      ram += 11 + 13; // POP HL; JR NC main
      directDelta -= 2; // JP NC instead of JR NC
    }
  }

  const zx0 = codec === "zx0";
  // Elias helper: total = entry + 62 per continued pair + 30 on exit,
  // plus 15 per refill. Data-bit ADDs never refill in these routines.
  const elias = (stop, entry, invert = 0, backtrack = false) => {
    ram += entry + 30;
    let value = 1;
    const pair = () => {
      value = value * 2 + (bit() ^ invert);
      if (value > 6144) fail("length or offset prefix exceeds benchmark bounds");
    };
    if (backtrack) {
      ram += 38; // enter at ADD A,A rather than at the prefix check
      pair();
    }
    while (bit(15) !== stop) {
      ram += 62;
      pair();
    }
    return value;
  };
  const length = () => elias(Number(zx0), 29);
  const selector = (takenOn) => {
    const value = bit();
    ram += 5 + (value === takenOn ? 13 : 8);
    return value;
  };
  ram += 31; // LD BC,$FFFF; PUSH BC; LD A,$80
  let offset = 1;
  let next = 0; // 0 literal, 1 new offset, 2 reused offset
  for (;;) {
    if (next === 0) {
      copy(length());
      next = selector(1) ? 1 : 2;
      continue;
    }
    let count;
    if (next === 2) {
      count = length();
    } else if (zx0) {
      ram += 11 + 8 + 5; // POP BC; LD C,$FE; INC C (after Elias)
      const msb = elias(1, 18, 1);
      if (msb === 256) {
        ram += 12;
        return finish();
      }
      if (msb > 256) fail("invalid offset prefix");
      const low = byte();
      offset = msb * 128 - (low >> 1);
      ram += 6 + 5 + 8 + 7 + 10 + 10 + 12 + 11 + 7 + 13;
      if (low & 1) {
        ram += 11; // CALL NC not taken
        count = 2;
      } else {
        count = elias(1, 18, 0, true) + 1;
      }
    } else if (codec === "zx1") {
      const low = byte();
      if (low & 1) {
        const high = byte();
        if (high >= 254) {
          ram += 94;
          return finish();
        }
        offset = 32512 - (high & 254) * 128 - (low & 254) - (high & 1);
        ram += 130;
      } else {
        offset = 128 - low / 2;
        ram += 89;
      }
      count = length() + 1;
    } else {
      offset = 255 - byte();
      if (!offset) {
        ram += 43;
        return finish();
      }
      ram += 69;
      count = length() + 1;
    }
    if (offset < 1) fail("invalid match offset");
    ram += 75; // EX (SP),HL; PUSH HL; ADD HL,DE; POP HL; EX (SP),HL
    copy(count, offset);
    next = selector(0);
  }
}
