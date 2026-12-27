import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const bios = readFileSync(process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS
  || new URL("../studio/bios/colecovision.rom", import.meta.url));
const rom = new Uint8Array(0x4000).fill(0xff);
rom.fill(0, 0, 0x24);
rom.set([0x55, 0xaa], 0);
rom.set([0x24, 0x80], 10);
const write = (value, register) => [0x3e, value, 0xd3, 0xbf, 0x3e, 0x80 | register, 0xd3, 0xbf];
const init = [0xf3, ...write(0x50, 1)];
// The loop is 228 cycles. Two backdrop writes run on every scanline,
// including both border areas, without relying on the BIOS NMI.
const loop = [...write(0xf4, 7), ...Array(19).fill(0), ...write(0xf8, 7), ...Array(17).fill(0)];
rom.set([...init, ...loop, 0x18, (-loop.length - 2) & 255], 0x24);

for (const [label, region, rows] of [
  ["NTSC", GEARCOLECO_TEST_REGION.NTSC, 24],
  ["PAL", GEARCOLECO_TEST_REGION.PAL, 48]
]) {
  const core = await GearcolecoTestCore.create();
  try {
    core.loadBios(bios);
    core.loadRom(rom, { region });
    for (let frame = 0; frame < 3; frame++) core.runFrame();
    const previousActive = core.getFramebufferView().pixels.slice();
    core.runFrame();
    const { width, height, pixels } = core.getVerticalOverscanView();
    assert.equal(width, 256);
    assert.equal(height, 192 + 2 * rows);
    const row = y => pixels.slice(y * width, (y + 1) * width);
    assert.equal(new Set(row(0)).size, 2, "upper border must show both timed colors");
    assert.equal(new Set(row(height - 1)).size, 2, "lower border must show both timed colors");
    const active = core.getFramebufferView();
    assert.equal(active.height, 192);
    assert.ok(pixels.subarray(rows * width, (rows + 192) * width)
      .every((pixel, index) => pixel === previousActive[index]), "the center must be the same frame as the borders");
    const state = core.saveState();
    const saved = pixels.slice();
    core.runFrame();
    const next = core.getVerticalOverscanView().pixels.slice();
    core.setMidLineRegisterEffects(false);
    core.runFrame();
    core.runFrame();
    assert.equal(new Set(core.getVerticalOverscanView().pixels.slice(0, width)).size, 1);
    core.setMidLineRegisterEffects(true);
    core.loadState(state);
    assert.ok(core.getVerticalOverscanView().pixels.every((pixel, index) => pixel === saved[index]));
    core.runFrame();
    assert.ok(core.getVerticalOverscanView().pixels.every((pixel, index) => pixel === next[index]));
    console.log(`PASS ${label}: ${width}×${height}, timed R7 transitions in both borders, active pixels and rewind verified`);
  } finally {
    core.destroy();
  }
}
