import { estimateOs7VramUploadCycles } from "./mdkRleDecodeEstimate.js";

const MAX_OUTPUT = 6144;
const CALL_WRAPPER = 40; // LD HL,nn; LD DE,nn; CALL.
const STREAM_INIT = 11 + 12 + 8; // Last offset = 1, bit sentinel = $80.

// Self-contained AMYZ: 15 width+1 bytes and a nonempty token stream.
// These costs are for the benchmark's exact ROM and SGM RAM routines.
export function estimateAmyzStandardDecodeCycles(packed) {
  if (!(packed instanceof Uint8Array) || packed.length < 16) {
    throw new RangeError("Expected a self-contained AMYZ byte stream");
  }
  return estimate(packed.subarray(15), packed.subarray(0, 15), "standard");
}

// A standalone Shared call accounts for the external table once per result.
export function estimateAmyzSharedDecodeCycles(stream, table) {
  return estimate(stream, table, "shared");
}

export function estimateAmyzTinyDirectCycles(stream) {
  return estimate(stream, Uint8Array.from({ length: 15 }, (_, i) => i + 1), "tiny");
}

function estimate(packed, table, variant) {
  if (!(packed instanceof Uint8Array) || !packed.length || packed.length > 8192) {
    throw new RangeError("Expected a bounded AMYZ token stream");
  }
  if (!(table instanceof Uint8Array) || table.length !== 15) throw new RangeError("Expected a 15-byte AMYZ table");
  const widths = Uint8Array.from(table);
  for (let i = 0; i < widths.length; i++) {
    if (widths[i] < 1 || widths[i] > 16) throw new Error("Invalid AMYZ width byte");
    widths[i]--;
  }
  const standard = variant === "standard";
  const tiny = variant === "tiny";
  let cursor = 0;
  let outputBytes = 0;
  let tag = 0;
  let mask = 0;
  let offset = 1;
  let state = "literal";
  let common = 0;
  let ram = CALL_WRAPPER + STREAM_INIT;
  let direct = CALL_WRAPPER + STREAM_INIT;
  if (standard) direct += 17 + 12 + 16 + 11 + 12; // Locate table via IX.
  if (variant === "shared") direct += 11 + 17; // Set AMY_BUFFER32 to the table.
  const paths = { literals: 0, repeat: 0, newOffset: 0, refills: 0 };
  const bit = () => {
    common += 35;
    if (!mask) {
      if (cursor >= packed.length) throw new Error("Truncated AMYZ bit stream");
      tag = packed[cursor++];
      mask = 128;
      common += 25;
      paths.refills++;
    }
    const value = Number(Boolean(tag & mask));
    mask >>= 1;
    return value;
  };
  const bits = (width) => {
    let value = 0;
    for (let i = 0; i < width; i++) value = 2 * value + bit();
    return value;
  };
  const gamma = () => {
    common += 18 + 11 + 12; // CALL, LD BC, final taken RET C.
    let value = 1;
    while (!bit()) {
      common += 6 + 10 + 10 + 13;
      value = 2 * value + bit();
      if (value > MAX_OUTPUT) throw new Error("AMYZ gamma exceeds benchmark bounds");
    }
    return value;
  };
  const emit = (length) => {
    outputBytes += length;
    if (outputBytes > MAX_OUTPUT) throw new Error("AMYZ output exceeds benchmark bounds");
    ram += 23 * length - 5; // LDIR, including the non-repeating final iteration.
  };
  while (true) {
    if (state === "literal") {
      const length = gamma();
      cursor += length;
      if (cursor > packed.length) throw new Error("Truncated AMYZ literals");
      emit(length);
      // VRAM addressing and page setup, then OUTI/INC DE/JR with page exits.
      direct += (5 + 5 + 12 + 5 + 8 + 12 + 5 + 5 + 5 + 13 + 5 + 5 + 8)
        + 38 * length + 13 * Math.ceil(length / 256);
      paths.literals++;
      const newOffset = bit();
      common += newOffset ? 13 : 8;
      state = newOffset ? "newOffset" : "repeat";
      continue;
    }
    let length;
    if (state === "repeat") {
      length = gamma();
      paths.repeat++;
    } else {
      common += 11 + 8 + 4 * 10 + 3 * 13 + 8 + 5 + 10;
      const index = bits(4);
      if (index === 15) {
        if (cursor !== packed.length) throw new Error("Bytes after AMYZ terminator");
        ram += common + 12;
        direct += common + (standard ? 8 + 16 + 11 : 12);
        const packedBytes = cursor + (tiny ? 0 : 15);
        if (tiny) return { packedBytes, outputBytes, direct, paths };
        const upload = estimateOs7VramUploadCycles(outputBytes);
        return { packedBytes, outputBytes, direct, ram, upload, ramUpload: ram + upload, paths };
      }
      if (tiny) {
        common += 6 + 12 + 5 + 11 + 13 + 9;
        common += 39 * index;
        offset = 2 ** index + bits(index);
        common += 7 + 5 + 20 + 5;
      } else {
        ram += 6 + 12 + 12 + 11 + 11; // Untaken RET NZ and table setup.
        direct += standard ? 13 + 12 + 12 + 17 + 11 + 11 : 6 + 12 + 12 + 17 + 11;
        offset = 1;
        for (let j = 0; j < index; j++) {
          common += (8 + 7 + 5 + 8 + 12 + 11 + 13 + 9 + 12 + 5 + 11 + 13) + 26 * widths[j];
          offset += 2 ** widths[j];
        }
        common += (8 + 7 + 5 + 13) + (11 + 12 + 11 + 13 + 9);
        common += 39 * widths[index]; // CCF, RL E, RL D, DJNZ.
        offset += bits(widths[index]);
        common += 20 + 12 + 7 + 20 + 11 + 11 + 12;
      }
      length = gamma() + 1;
      common += 7 + 13; // INC BC; JR copy.
      paths.newOffset++;
    }
    if (offset > outputBytes) throw new Error("Invalid AMYZ match offset");
    emit(length);
    common += 20 + 12 + 12 + 11 + 20; // Match source and restore stream.
    direct += 30 + 195 * length - 5;
    const newOffset = bit();
    common += newOffset ? 8 : 13;
    state = newOffset ? "newOffset" : "literal";
  }
}
