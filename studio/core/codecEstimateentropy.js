// Instruction timings include GearColeco opcode-fetch waits and its measured
// IX/IY timings. These models cover only the benchmark's direct-to-VRAM paths.
const TABLE_BYTES = 6144;

export function estimateMegalzDirectCycles(packed) {
  let cursor = 0;
  let outputBytes = 0;
  let available = 0;
  let tag = 0;
  const paths = { literal: 0, one: 0, two: 0, three: 0, variable: 0, far: 0 };
  const byte = () => {
    if (cursor >= packed.length) throw new Error("Truncated MegaLZ stream");
    return packed[cursor++];
  };
  let direct = 40 + (8 + 14 + 10 + 14 + 10 + 8 + 5);
  const bit = () => {
    direct += 5 + 13; // ADD A,A / relaxed JR NZ.
    if (!available) {
      tag = byte();
      available = 8;
      direct += 8 + 7 + 5 - 5;
    }
    return (tag >> --available) & 1;
  };
  // Rotate bits into C until its sentinel carries out, then dispatch with DJNZ.
  const group = (width, taken = true) => {
    direct += 10 + width * (10 + 13) - 5 + (taken ? 14 : 9);
    let value = 0;
    for (let i = 0; i < width; i++) value = 2 * value + bit();
    return value;
  };
  const emit = (count) => {
    outputBytes += count;
    if (outputBytes > TABLE_BYTES) throw new Error("MegaLZ output exceeds table bound");
  };
  const literal = () => {
    byte();
    emit(1);
    paths.literal++;
    direct += 8 + 7 + 12 + 7;
  };
  const distance = () => {
    direct += 11 + 13; // LD BC / JR bits.
    const far = group(1);
    direct += 14 + 14 + 9 + 5 + (far ? 8 : 13);
    let high = -1;
    if (far) {
      direct += 11 + 13;
      high = group(4) - 17;
      direct += 14 + 14 + 14 + 9 + 5;
      paths.far++;
    }
    direct += 8 + 7;
    return -(high * 256 + byte());
  };
  literal();
  while (true) {
    direct += 11; // LD BC,$02ff.
    const isLiteral = group(1);
    direct += 9 + 10 + (isLiteral ? 13 : 8);
    if (isLiteral) {
      literal();
      continue;
    }
    direct += 5 + 13;
    const kind = group(2, false);
    direct += 8 + 10 + (kind & 1 ? 13 : 8);
    let offset, length;
    if (kind === 0 || kind === 2) {
      direct += 5 + 5 + (kind === 0 ? 8 : 13);
      if (kind === 0) {
        direct += 11 + 13;
        offset = 8 - group(3);
        direct += 14 + 9 + 8 + 13; // Kind 3 / LD A,1 / JR prepare.
        length = 1;
        paths.one++;
      } else {
        offset = distance();
        length = 3;
        paths.three++;
      }
    } else {
      direct += 5 + (kind === 1 ? 13 : 8);
      if (kind === 1) {
        direct += 8 + 7;
        offset = 256 - byte();
        length = 2;
        paths.two++;
      } else {
        direct += 5 + 5;
        let width = 1;
        for (;;) {
          direct += 10; // RR C.
          if (width === 9) {
            if (cursor !== packed.length) throw new Error("Bytes after MegaLZ terminator");
            return { packedBytes: cursor, outputBytes, direct: direct + 12, paths };
          }
          direct += 6 + 10; // Untaken RET C, RL B.
          if (bit()) {
            direct += 8;
            break;
          }
          direct += 13;
          width++;
        }
        if (width > 7) throw new Error("Invalid MegaLZ length width");
        direct += 5 + 5 + 8 + 13;
        length = 2 + (1 << width) + group(width);
        direct += 4 * 14 + 5; // Dispatch to kind 6 / ADD A,C.
        offset = distance();
        paths.variable++;
      }
    }
    if (offset > outputBytes) throw new Error("Invalid MegaLZ offset");
    emit(length);
    direct += (5 + 12 + 5 + 5 + 12 + 5 + 8 + 12)
      + length * (12 + 8 + 14 + 5 + 14 + 7 + 10 + 12 + 15 + 14 + 5 + 10 + 14 + 7 + 10 + 12 + 10 + 11 + 7 + 5 + 5 + 13) - 5
      + (11 + 11 + 11);
  }
}

export function estimateExomizerDirectCycles(packed) {
  let cursor = 0;
  let outputBytes = 0;
  const paths = { literal: 0, literalRun: 0, one: 0, two: 0, long: 0 };
  const byte = () => {
    if (cursor >= packed.length) throw new Error("Truncated Exomizer stream");
    return packed[cursor++];
  };
  let buffer = byte();
  if (!buffer) throw new Error("Invalid Exomizer bit sentinel");
  let direct = 40 + (8 + 14 + 10 + 14 + 10) + (16 + 8 + 7 + 8 + 12 + 5);
  const bit = () => {
    direct += 18 + 10 + 12;
    if (buffer === 1) {
      buffer = 256 + byte();
      direct += 25;
    }
    const value = buffer & 1;
    buffer >>= 1;
    return value;
  };
  const bits = (count) => {
    let value = 0;
    for (let i = 0; i < count; i++) value = 2 * value + bit();
    return value;
  };
  const table = [];
  let base = 1;
  for (let i = 0; i < 52; i++) {
    direct += 8;
    if (i % 16 === 0) {
      direct += 8 + 10 + 11;
      base = 1;
    } else {
      direct += 13;
    }
    const width = bits(4);
    // Taken branch enters the final byte of LD (IY+d),C, executing ADD HL,HL.
    direct += 4 * 10 + 3 * 13 + 8 + (5 + 12 + 11 + 21)
      + width * (5 + 13 + 12) + (5 + 8)
      + (21 + 21 + 12 + 5 + 12 + 11 + 10) + (i === 51 ? 9 : 14);
    table.push({ base, width });
    base += 2 ** width;
  }
  direct += 11 + 13;
  const getbits = (width, directEntry = false) => {
    // DEC B / RET Z at the start (unless entering getbits1) and after every bit.
    direct += (width + Number(!directEntry)) * (5 + 6) + 6;
    direct += width * (10 + 10 + 13);
    return bits(width);
  };
  const pair = (index) => {
    const { width, base } = table[index];
    direct += (17 + 5 + 21 + 18) + (5 + 21 + 21 + 12 + 5 + 11);
    return base + getbits(width);
  };
  const emit = (count, literal) => {
    if (!count || outputBytes + count > TABLE_BYTES) throw new Error("Exomizer output exceeds table bound");
    outputBytes += count;
    if (literal) {
      cursor += count;
      if (cursor > packed.length) throw new Error("Truncated Exomizer literals");
      direct += 12 + count * (8 + 7 + 12 + 7 + 7 + 5 + 5 + 13) - 5 + 11;
    }
  };
  for (;;) {
    direct += 5;
    if (bit()) {
      direct += 13;
      emit(1, true);
      paths.literal++;
      continue;
    }
    direct += 8 + 8;
    let index = 0;
    while (!bit()) {
      direct += 5 + 13;
      if (++index > 17) throw new Error("Invalid Exomizer index");
    }
    direct += 5 + 8;
    if (index === 16) {
      if (cursor !== packed.length) throw new Error("Bytes after Exomizer terminator");
      return { packedBytes: cursor, outputBytes, direct: direct + 12, paths };
    }
    direct += 6 + 12 + 5 + 11;
    if (index === 17) {
      // The sentinel in E exits via carry, not the RET Z used by short fields.
      direct += 5 + 16 * (5 + 6 + 10 + 10) + 15 * 13 + 8 + (5 + 5 + 11);
      emit(bits(16), true);
      paths.literalRun++;
      continue;
    }
    direct += 16 + 18;
    const length = pair(index);
    direct += 12 + 10; // PUSH DE / RLC D.
    if (length < 256) direct += 8 + 5 + 11 + (length === 1 ? 13 : 8 + 5);
    else direct += 13;
    if (length !== 1) direct += 11 + (length === 2 ? 13 : 8 + 11 + 5);
    direct += 18 + 16 + 17 + 18;
    const width = length === 1 ? 2 : 4;
    const start = length === 1 ? 48 : length === 2 ? 32 : 16;
    const offset = pair(start + getbits(width, true));
    if (offset > outputBytes) throw new Error("Invalid Exomizer offset");
    emit(length, false);
    paths[length === 1 ? "one" : length === 2 ? "two" : "long"]++;
    direct += (11 + 20 + 12 + 17 + 11 + 12) + 220 * length - 5 + (11 + 11 + 13);
  }
}

export function estimateUpkrDirectCycles(packed) {
  let cursor = 0;
  let outputBytes = 0;
  let tag = 0;
  let available = 0;
  let state = 0;
  let lastOffset = 0;
  let previousMatch = false;
  const probabilities = new Uint8Array(320).fill(128);
  const paths = { literal: 0, newOffset: 0, repeat: 0, normalizationBits: 0, refillBytes: 0 };
  let direct = 40 + (12 + 16 + 12 + 5 + 11 + 5 + 11 + 11 + 8)
    + 160 * (7 + 8 + 7 + 8 + 5 + 13) - 5 + 5;
  const bit = (context, increment = false) => {
    direct += 18 + (increment ? 5 : 0) + 12 + 10; // CALL, optional INC C, PUSH DE, BIT 7,H.
    if (state < 32768) {
      direct += 8 + 5 + 5;
      do {
        direct += 5 + 13 + 17 + 11;
        if (!available) {
          if (cursor >= packed.length) throw new Error("Truncated UPKR stream");
          tag = packed[cursor++];
          available = 8;
          direct += 21 + 12 + 5 - 5;
          paths.refillBytes++;
        }
        state = 2 * state + ((tag >> --available) & 1);
        paths.normalizationBits++;
      } while (state < 32768);
    } else {
      direct += 13;
    }
    const probability = probabilities[context];
    const low = state & 255;
    const high = state >> 8;
    const value = Number(low >= probability);
    direct += (8 + 5 + 5 + 5 + 12 + 5 + 12)
      + (value ? 8 + 10 : 13) + (8 + 5 + 5 + 8);
    // The conditional ADD HL,DE occurs for each set bit of the old high byte.
    direct += 8 * (12 + 13 + 14) - 5;
    for (let set = high; set; set &= set - 1) direct += 7;
    direct += 12 + 11 + (value ? 8 + 5 + 12 : 13);
    direct += 5 + 8 + 5 + 5 + 5 + 8 + 5 + 11 + 8 + 5 + 8 + 5 + 11 + 11;
    state = (value ? 256 - probability : probability) * high + low - value * probability;
    probabilities[context] += (value ? 0 : 16) - ((probability + 8) >> 4);
    return value;
  };
  const number = (context) => {
    direct += 18 + 11 + 5; // CALL, LD DE,$ffff, OR A.
    direct += 11 + 20; // First conditional CALL is skipped; rotate initial sentinel.
    let width = 0;
    let value = 0;
    while (bit(context + 2 * width, true)) {
      if (width === 12) throw new Error("UPKR number exceeds table bound");
      direct += 13 + 20;
      value += bit(context + 2 * width + 1, true) << width;
      width++;
    }
    direct += 8 + (16 - width) * (5 + 20 + 13) - 5 + 11;
    return value + (1 << width);
  };
  const emit = (count) => {
    outputBytes += count;
    if (outputBytes > TABLE_BYTES) throw new Error("UPKR output exceeds table bound");
  };
  for (;;) {
    direct += 8;
    if (!bit(0)) {
      direct += 8 + 5;
      let context = 1;
      for (let i = 0; i < 8; i++) {
        context = 2 * context + bit(context);
        direct += 10 + (i === 7 ? 8 : 13);
      }
      direct += 5 + 5 + 8 + 5 + 5 + 8 + 14 + 14 + 7 + 5 + 5 + 12 + 5 + 5 + 13;
      emit(1);
      paths.literal++;
      previousMatch = false;
      continue;
    }
    if (!outputBytes) throw new Error("UPKR stream must start with a literal");
    direct += 13 + 5 + 5 + 5;
    if (previousMatch) direct += 11; // Untaken CALL NC when the previous token was a match.
    const replace = previousMatch || bit(256);
    direct += replace ? 8 : 13;
    if (replace) {
      lastOffset = number(257) - 1;
      direct += 7 + 5 + 5;
      if (!lastOffset) {
        if (cursor !== packed.length) throw new Error("Bytes after UPKR terminator");
        return { packedBytes: cursor, outputBytes, direct: direct + 12, paths };
      }
      direct += 6 + 22;
      paths.newOffset++;
    } else {
      paths.repeat++;
    }
    if (!lastOffset || lastOffset > outputBytes) throw new Error("Invalid UPKR offset");
    direct += 8;
    const length = number(288);
    emit(length);
    direct += (12 + 5 + 5 + 5 + 22 + 17 + 11 + 10)
      + length * (12 + 8 + 14 + 5 + 14 + 7 + 15 + 12 + 15 + 14 + 5 + 14 + 7 + 10 + 12 + 11 + 7 + 5 + 5 + 13)
      - 5 + (10 + 5 + 5 + 14);
    previousMatch = true;
  }
}

export function estimateAplibDirectCycles(packed) {
  let cursor = 0;
  let outputBytes = 0;
  let available = 0;
  let tag = 0;
  let lastOffset = 0;
  let afterLiteral = true;
  const paths = { literal: 0, zero: 0, single: 0, short: 0, reuse: 0, near: 0, middle: 0, far: 0 };
  // Wrapper: LD HL, LD DE, CALL. Decoder: save IX/IY, set write address, seed bits.
  let direct = 40 + 88;
  const byte = () => {
    if (cursor >= packed.length) throw new Error("Truncated aPLib stream");
    return packed[cursor++];
  };
  const bit = () => {
    direct += 35; // CALL, ADD A,A, RET NZ
    if (!available) {
      tag = byte();
      available = 8;
      direct += 25; // Refill path instead of taken RET NZ
    }
    return (tag >> --available) & 1;
  };
  const gamma = (shadow = false) => {
    direct += 40 + (shadow ? 5 : 0); // CALL, LD BC, RET, optional EX AF
    let value = 1;
    do {
      value = 2 * value + bit();
      if (value > TABLE_BYTES) throw new Error("aPLib gamma exceeds table bound");
      direct += 33; // RL C, RL B, taken JR C
    } while (bit());
    direct -= 5;
    return value;
  };
  const emit = (count) => {
    outputBytes += count;
    if (outputBytes > TABLE_BYTES) throw new Error("aPLib output exceeds table bound");
  };
  const copy = (offset, length) => {
    if (offset < 1 || offset > outputBytes) throw new Error("Invalid aPLib offset");
    emit(length);
    // Port I/O and pacing NOPs, IY countdown, and the final untaken JR.
    direct += 95 + 184 * length; // Excludes the caller's CALL.
  };
  const literal = () => {
    byte();
    emit(1);
    paths.literal++;
    direct += 57 + 13; // Emit raw, LD IXH,1.
    afterLiteral = true;
  };
  literal();
  while (true) {
    if (!bit()) {
      direct += 13;
      literal();
    } else if (!bit()) {
      direct += 8 + 13;
      const high = gamma() - (afterLiteral ? 3 : 2);
      direct += 5 + 5 + 5 + 10; // DEC C, EX AF, LD A,C, SUB IXH.
      if (afterLiteral && high === -1) {
        direct += 13;
        const length = gamma(true);
        direct += 12 + 12 + 5 + 17 + 11 + 17 + 11 + 18 + 11;
        copy(lastOffset, length);
        paths.reuse++;
      } else {
        const offset = high * 256 + byte();
        const length = gamma(true);
        direct += 8 + 5 + 5 + 8 + 7 + 12 + 16 + 12;
        direct += 20 + 12 + 5 + 5 + 11 + 17; // Through SBC HL,DE.
        // The assembly compares D with 4: +1 only when D > 4.
        const adjustment = offset < 128 ? 2 : offset >= 1280 ? 1 : 0;
        direct += adjustment === 2 ? 8 + 7 + 7 + 13 : 13 + 8 + 5 + (adjustment ? 8 + 7 : 13);
        direct += 11 + 12 + 5 + 17 + 5 + 11 + 18 + 11 + 13;
        copy(offset, length + adjustment);
        lastOffset = offset;
        paths[adjustment === 2 ? "near" : adjustment ? "far" : "middle"]++;
      }
      direct += 24; // LD IXH,0 / JP loop.
      afterLiteral = false;
    } else if (!bit()) {
      direct += 8 + 8 + 13 + 8 + 7 + 5 + 10 + 11;
      const token = byte();
      const offset = token >> 1;
      if (!offset) {
        if (cursor !== packed.length) throw new Error("Bytes after aPLib terminator");
        return { packedBytes: cursor, outputBytes, direct: direct + 43, paths };
      }
      direct += 8 + 8 + 5 + 12 + 12 + 16 + 5 + 5 + 17 + 5 + 5 + 18 + 11 + 13 + 24;
      copy(offset, 2 + (token & 1));
      paths.short++;
      lastOffset = offset;
      afterLiteral = false;
    } else {
      direct += 8 + 8 + 8 + 11 + 40 + 39 + 8;
      let offset = 0;
      for (let i = 0; i < 4; i++) offset = 2 * offset + bit();
      if (offset) {
        direct += 13 + 12 + 5 + 5 + 5 + 17 + 11 + 18 + 11 + 13 + 13;
        copy(offset, 1);
        paths.single++;
      } else {
        direct += 8 + 12 + 5 + 12 + 11 + 7 + 13 + 13;
        emit(1);
        paths.zero++;
      }
      afterLiteral = true;
    }
  }
}

export function estimatePletterDirectCycles(packed) {
  let cursor = 0;
  let outputBytes = 0;
  let available = 0;
  let tag = 0;
  let literals = 0;
  let matches = 0;
  let extended = 0;
  const byte = () => {
    if (cursor >= packed.length) throw new Error("Truncated Pletter stream");
    return packed[cursor++];
  };
  const nextBit = () => {
    if (!available) {
      tag = byte();
      available = 8;
    }
    return (tag >> --available) & 1;
  };
  // Wrapper, set-write-address subroutine, mode dispatch setup.
  let direct = 40 + (18 + 8 + 14 + 10 + 14 + 10 + 11)
    + (17 + 8 + 7 + 5 + 11 + 12 + 5 + 5 + 10 + 5 + 10 + 5 + 10 + 10
       + 11 + 12 + 8 + 7 + 8 + 12 + 16 + 11 + 8 + 5);
  const bit = (shadow = false) => {
    direct += 35 + (available ? 0 : shadow ? 35 : 25);
    return nextBit();
  };
  const emit = (count) => {
    outputBytes += count;
    if (outputBytes > TABLE_BYTES) throw new Error("Pletter output exceeds table bound");
  };
  const literal = () => {
    byte();
    emit(1);
    literals++;
    direct += 8 + 18 + 7; // LD C, OUTI, INC DE.
  };
  const mode = 1 + (nextBit() * 4 + nextBit() * 2 + nextBit());
  if (mode > 6) throw new Error("Unsupported Pletter mode");
  literal();
  while (true) {
    if (!bit()) {
      direct += 13;
      literal();
      continue;
    }
    direct += 8 + 5 + 5 + 5; // JR NC, EXX, LD H,D, LD L,E.
    let value = 1;
    let odd = true;
    let initial = true;
    while (true) {
      const more = bit(true);
      direct += initial || !odd ? (more ? 8 : 13) : (more ? 13 : 8);
      initial = false;
      if (!more) break;
      value = 2 * value + bit(true);
      direct += 17; // ADC HL,HL.
      if (!odd) {
        direct += value > 65535 ? 13 : 8;
        if (value > 65535) {
          // The standard encoder writes 34 ones; the Z80 exits after 33.
          if (value !== 131071 || !nextBit() || cursor !== packed.length || (tag & ((1 << available) - 1))) {
            throw new Error("Invalid Pletter terminator or padding");
          }
          return { packedBytes: cursor, outputBytes, direct: direct + 27, mode, literals, matches, extended };
        }
      }
      odd = !odd;
    }
    const length = value + 1;
    direct += 7 + 5 + 8 + 7 + 8 + 10; // INC HL through BIT 7,C.
    let offset = byte();
    if (offset & 128) {
      direct += 8 + 10; // JR Z (not taken), JP (IX).
      extended++;
      if (mode > 1) {
        let high = 0;
        for (let i = 1; i < mode; i++) {
          high = high * 2 + bit();
          direct += 18 + 10 + 11; // CALL getbitrlb, RL B, RET.
        }
        const extra = bit();
        direct += extra ? 8 + 5 + 5 + 10 : 13;
        offset += (high + extra) * 256 - extra * 128;
      }
    } else {
      direct += 13;
    }
    if (++offset > outputBytes) throw new Error("Invalid Pletter offset");
    emit(length);
    matches++;
    // Offset setup, fixed CPI/JP copy iteration, restore destination/source.
    direct += (7 + 12 + 5 + 12 + 5 + 5 + 5 + 17 + 11 + 10 + 5)
      + length * (12 + 8 + 14 + 5 + 14 + 15 + 12 + 15 + 14 + 5 + 14 + 7 + 10 + 12 + 11 + 18 + 11)
      + (10 + 5 + 11 + 11);
  }
}
