import assert from "node:assert/strict";
import { codecDecodeTimingSortKey, estimateCodecDecodeTiming as estimate } from "../studio/core/codecDecodeTiming.js";
import { evaluatePictureCompressionCandidates } from "../studio/core/pictureCompressionReport.js";
import { compressBytes, decompressBytes } from "../studio/core/compression.js";

const repeat = Uint8Array.of(0x80, 0x7f, 0xff);
const ordered = [{}, { z80DecodeTiming: { ram: { totalCycles: 80 } } }, { z80DecodeTiming: { ram: { totalCycles: 30 } } }];
ordered.sort((a, b) => codecDecodeTimingSortKey(a, "ram") - codecDecodeTimingSortKey(b, "ram"));
assert.deepEqual(ordered.map((item) => codecDecodeTimingSortKey(item, "ram")), [30, 80, Infinity]);
for (const [path, cycles] of [["direct", 289], ["ram", 192], ["ram-upload", 504]]) {
  const result = estimate("mdkrle", repeat, { path, outputBytes: 1 });
  assert.equal(result.cycles, cycles);
  assert.equal(result.stagingBytes, path === "ram-upload" ? 1 : 0);
}
assert.equal(estimate("raw", repeat, { path: "ram" }), null);
assert.throws(() => estimate("mdkrle", repeat, { outputBytes: 2 }), /length/);
assert.throws(() => estimate("mdkrle", Uint8Array.of(0x03, 0x00)), /Truncated/);
assert.throws(() => estimate("mdkrle", Uint8Array.of(0xff, 0x00)), /after/);
const oversized = Uint8Array.from([...Array.from({ length: 49 }, () => [0xfe, 0]).flat(), 0xff]);
assert.equal(estimate("mdkrle", oversized), null);
const table = Uint8Array.from({ length: 6144 }, (_, index) => index >> 6);
const [candidate, raw] = await evaluatePictureCompressionCandidates(
  { pattern: table, color: table }, { codecs: ["mdkrle", "raw"], compressBytes, decompressBytes });
assert.equal(candidate.verified, true);
assert.equal(candidate.z80DecodeTiming["ram-upload"].stagingBytes, 6144);
assert.equal(candidate.z80DecodeTiming.direct.totalCycles, 2 * candidate.z80DecodeTiming.direct.patternCycles);
assert.equal(candidate.z80DecodeTiming["ram-upload"].totalCycles - candidate.z80DecodeTiming.ram.totalCycles, 481080);
assert.deepEqual(raw.z80DecodeTiming, {});
const sample = Uint8Array.from({ length: 512 }, (_, index) => index % 11);
for (const id of ["amyz", "dan1", "dan2", "dan3", "msc1", "nibble", "lzf", "bitbuster", "aplib", "pletter", "megalz", "exomizer", "upkr", "zx0", "zx1", "zx2", "zx7"]) {
  const packed = await compressBytes(id, sample);
  for (const path of ["direct", "ram", "ram-upload"]) {
    const result = estimate(id, packed, { path, outputBytes: sample.length });
    assert.ok(Number.isSafeInteger(result?.cycles) && result.cycles > 0, `${id}/${path}: missing cycle estimate`);
  }
}
const packedAmyz = await compressBytes("amyz", sample);
const tiny = await compressBytes("amyz", sample, { tiny: true });
for (const path of ["direct", "ram", "ram-upload"]) {
  assert.ok(estimate("amyzfast", packedAmyz, { path, outputBytes: sample.length })?.cycles > 0);
  assert.ok(estimate("amyzshared", packedAmyz.subarray(15), {
    path, table: packedAmyz.subarray(0, 15), outputBytes: sample.length
  })?.cycles > 0);
  assert.ok(estimate("amyzt", tiny, { path, outputBytes: sample.length })?.cycles > 0);
}
assert.equal(estimate("amyzt", tiny, { path: "ram-upload" }).cycles - estimate("amyzt", tiny, { path: "ram" }).cycles, 20254);
console.log("Codec decode timing API: PASS");
