import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GearcolecoTestCore,
  GEARCOLECO_TEST_REGION,
  GEARCOLECO_VIDEO_CHIP
} from "../studio/core/gearcolecoTestCore.js";

const bios = readFileSync(process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS
  || new URL("../studio/bios/colecovision.rom", import.meta.url));
const rom = new Uint8Array(8192);
rom.set([0x55, 0xaa]);
rom.set([0x24, 0x80], 10);
rom.set([0xf3, 0x18, 0xfe], 0x24); // DI; JR to itself

for (const region of [GEARCOLECO_TEST_REGION.NTSC, GEARCOLECO_TEST_REGION.PAL]) {
  for (const [chip, model] of [["TMS9918A", GEARCOLECO_VIDEO_CHIP.TMS9918A], ["F18A", GEARCOLECO_VIDEO_CHIP.F18A]]) {
    const core = await GearcolecoTestCore.create();
    try {
      core.loadBios(bios);
      core.setVideoChip(model);
      core.loadRom(rom, { region });
      for (let frame = 0; frame < 3; frame++) core.runFrame();
      const write = (address, bytes) => {
        core.debugAdamPortOut(0xbf, address & 0xff);
        core.debugAdamPortOut(0xbf, 0x40 | (address >> 8));
        for (const byte of bytes) core.debugAdamPortOut(0xbe, byte);
      };
      core.writeVdpRegister(1, 0);
      core.writeVdpRegister(0, 2);
      core.writeVdpRegister(2, 6);
      core.writeVdpRegister(3, 0x80);
      core.writeVdpRegister(4, 0);
      core.writeVdpRegister(5, 0x36);
      core.writeVdpRegister(7, 4);
      write(0x0000, Array(8).fill(0));
      write(0x0040, Array(8).fill(0xff));
      write(0x1800, Array(32).fill(8));
      write(0x1b00, [0xd0]);
      write(0x2000, Array(8).fill(0xf4));
      write(0x2040, Array(8).fill(0xf4));
      core.writeVdpRegister(1, 0x40);
      const pixel = () => {
        core.runFrame();
        core.runFrame();
        const { pixels, width } = core.getFramebufferView();
        return pixels[4 * width + 12];
      };
      assert.equal(core.getGraphics2PatternMask(), true, "hardware behavior is the default");
      const masked = pixel();
      core.setGraphics2PatternMask(false);
      assert.equal(core.getGraphics2PatternMask(), false);
      const unmasked = pixel();
      assert.notEqual(masked, unmasked, "R3=$80 chooses pattern 0 instead of pattern 8");
      core.setGraphics2PatternMask(true);
      assert.equal(pixel(), masked);
      core.writeVdpRegister(3, 0xff);
      assert.equal(pixel(), unmasked, "R3=$FF restores all five pattern bits");
      console.log(`PASS ${core.getRegionName()} ${chip}: masked, unmasked and full R3 pattern selection`);
    } finally {
      core.destroy();
    }
  }
}
