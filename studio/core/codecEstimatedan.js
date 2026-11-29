// Instruction-path model for src/compression/dan{1,2,3}_vram.asm.
// Scope: benchmark-zx1-ram-vram's blanked ColecoVision SGM direct path.
export function estimateDanDecodeCycles(codec, packed) {
  if (!(packed instanceof Uint8Array)) throw new TypeError("Expected packed bytes");
  if (!["dan1", "dan2", "dan3"].includes(codec)) throw new RangeError("Unknown DAN codec");
  const dan1 = codec === "dan1";
  const dan3 = codec === "dan3";
  let pos = 0, mask = 0, control = 0, outputBytes = 0, matchBytes = 0, matches = 0;
  // LD HL, LD DE, CALL; decoder LD A and VRAM address setup.
  // All costs below include one ColecoVision M1 wait per opcode fetch.
  let direct = 40 + 8 + 56;
  function take(count) {
    if (pos + count > packed.length) throw new RangeError("Truncated DAN stream");
    const first = packed[pos];
    pos += count;
    return first;
  }
  function bit() {
    // CALL + ADD A,A + RET NZ; a control-byte refill adds 25 cycles.
    direct += 35;
    if (!mask) {
      control = take(1);
      mask = 0x80;
      direct += 25;
    }
    const value = (control & mask) !== 0;
    mask >>= 1;
    return Number(value);
  }
  function shiftedBits(width) {
    // CALL getbite (or its fall-through equivalent), RL E, RET per bit.
    let value = 0;
    for (let i = 0; i < width; i++) {
      direct += 39;
      value = value * 2 + bit();
    }
    return value;
  }
  function grow(count) {
    outputBytes += count;
    if (outputBytes > 6144) throw new RangeError("DAN output exceeds benchmark bound");
  }
  function literals(count) {
    grow(count);
    take(count);
    if (dan1) direct += 18 + 8 + 44 * count - 7; // CALL, OUTI / INC DE / RET Z / JR
    else if (dan3) direct += 8 + 38 * count - 5; // OUTI / INC DE / JR NZ
    else direct += 33; // DAN2 always copies one literal here.
  }
  function single() {
    direct += dan1 ? 21 : dan3 ? 8 : 0;
    literals(1);
  }
  function wideOffset(high) {
    const low = take(1);
    const bias = dan3 ? 32 : 18;
    // JR taken and JR not taken plus INC D have equal cost with M1 waits.
    direct += 69;
    return high * 256 + low + bias;
  }
  let highWidth = 4;
  if (!dan1) {
    direct += 17 + 16; // PUSH IX, LD IX
    if (dan3) direct += 29; // CALL/RET for address setup
    let extra = 0;
    while (bit()) {
      if (++extra > (dan3 ? 7 : 4)) throw new RangeError("Invalid DAN offset header");
      direct += dan3 ? 49 : 57;
    }
    direct += dan3 ? 44 : 13;
    highWidth = extra + (dan3 ? 1 : 2);
  }
  single();
  for (;;) {
    if (bit()) {
      direct += 13;
      single();
      continue;
    }
    direct += 8 + 12 + 11 + 5; // JR, PUSH DE, LD DE, LD B
    const marker = dan3 ? 7 : 16;
    let zeros = 0;
    while (zeros < marker && !bit()) {
      zeros++;
      direct += (dan1 ? 44 : 36) - (zeros === marker ? (dan1 ? 8 : 5) : 0);
    }
    if (zeros === marker) {
      direct += 11; // POP DE
      if (codec === "dan2") {
        direct += 27;
        break;
      }
      if (!bit()) {
        direct += dan1 ? 12 : 35;
        break;
      }
      if (dan1) {
        direct += 6 + 8;
        literals(26);
        direct += 8 + 5;
        // DAN1's counter is also the first byte of this literal block.
        if (pos === packed.length) throw new RangeError("Truncated DAN stream");
        literals(packed[pos] + 1);
      } else {
        direct += 13 + 8 + 7 + 5 + 13;
        literals(take(1) + 1);
      }
      continue;
    }
    direct += 18; // INC B / JR C on the terminating one
    let count, offset;
    if (dan3) {
      count = 2 ** (zeros + 1) + shiftedBits(zeros + 1) - 1;
      direct += 5 + 14 * zeros + 9 + 5 + 23 + 5;
      if (count === 1) {
        direct += 13;
        if (bit()) {
          direct += 8 + 5;
          offset = shiftedBits(1) + 1;
        } else {
          direct += 13;
          offset = 0;
        }
      } else {
        direct += 8 + 5;
        if (!bit()) {
          direct += 13;
          offset = wideOffset(0);
        } else {
          direct += 8;
          if (!bit()) {
            direct += 13 + 13;
            offset = shiftedBits(5);
          } else {
            direct += 8 + 10 + 5 + 5;
            offset = wideOffset(shiftedBits(highWidth) + 1);
          }
        }
      }
    } else {
      count = 2 ** zeros + shiftedBits(zeros);
      direct += 24 * zeros + 9 + 23;
      // Offset tier dispatch: LD D, EX AF, LD A,B, OR A, JR/LD A,
      // OR C, LD E,A, EX AF, DEC/JR (once or twice), optionally LD E,D.
      direct += 43 + (count < 256 ? 13 : 16);
      if (count >= 3) {
        direct += 8 + 5 + 8 + 5;
        if (bit()) {
          direct += 8 + (dan1 ? 0 : 10) + 5 + 5 + 13;
          offset = wideOffset(shiftedBits(highWidth) + 1);
        } else direct += 13;
      } else direct += count === 1 ? 13 : 8 + 5 + 13;
      if (offset === undefined && count >= 2) {
        if (bit()) {
          direct += 8;
          offset = wideOffset(0);
        } else direct += 13;
      }
      if (offset === undefined) {
        if (bit()) {
          direct += 8 + 5 + 5 + 13;
          offset = shiftedBits(4) + 2;
        } else {
          direct += 13 + 10;
          offset = bit();
        }
      }
    }
    if (offset >= outputBytes) throw new RangeError("DAN match precedes output");
    grow(count);
    matchBytes += count;
    matches++;
    // Copy loop: 200 per byte including M1 waits. The net fixed cost
    // of 99 includes a -13 per-match benchmark correction.
    direct += 99 + 200 * count;
  }
  // The DAN2 encoder writes one extra zero bit the Z80 never fetches.
  const pad = codec === "dan2" && mask === 0 && packed[pos] === 0 ? 1 : 0;
  if (pos + pad !== packed.length) throw new RangeError("Trailing DAN bytes");
  return { outputBytes, packedBytes: packed.length, consumedBytes: pos, direct, matchBytes, matches };
}
