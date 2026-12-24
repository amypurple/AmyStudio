import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS
  || new URL("../studio/bios/colecovision.rom", import.meta.url);
if (!existsSync(biosPath)) {
  console.log("SKIP Gearcoleco VDP register access: set AMY_COLECO_BIOS or COLECO_BIOS to a ColecoVision OS7 dump.");
  process.exit(0);
}
const bios = readFileSync(biosPath);
const rom = new Uint8Array(8192);
rom.set([0x55, 0xaa]);

for (const region of [GEARCOLECO_TEST_REGION.NTSC, GEARCOLECO_TEST_REGION.PAL]) {
  const core = await GearcolecoTestCore.create({ seed: 0x564450 });
  try {
    core.loadBios(bios);
    core.loadRom(rom, { region });
    const initial = core.getVdpRegisters();
    core.debugAdamPortOut(0xbf, 0x44);
    core.writeVdpRegister(3, 0x9f);
    core.writeVdpRegister(4, 0xff);
    assert.equal(core.readVdpRegister(3), 0x9f, "R3 survives a pre-existing partial control write");
    assert.equal(core.readVdpRegister(4), 0x07, "the TMS9918A applies its R4 mask");
    const expected = initial.slice();
    expected[3] = 0x9f;
    expected[4] = 0x07;
    assert.deepEqual(core.getVdpRegisters(), expected);
    assert.throws(() => core.readVdpRegister(8), RangeError);
    assert.throws(() => core.writeVdpRegister(-1, 0), RangeError);
    assert.throws(() => core.writeVdpRegister(3, 256), RangeError);
    assert.throws(() => core.writeVdpRegister(3, 0.5), RangeError);
    assert.deepEqual(core.getVdpRegisters(), expected);
    console.log("Gearcoleco VDP register access PASS (" + core.getRegionName() + ")");
  } finally {
    core.destroy();
  }
}
