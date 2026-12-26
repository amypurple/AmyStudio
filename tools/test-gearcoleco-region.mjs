import assert from "node:assert/strict";
import {
  detectColecoRegionFromBios,
  GearcolecoTestCore,
  GEARCOLECO_TEST_REGION
} from "../studio/core/gearcolecoTestCore.js";

const bios = new Uint8Array(8192);
bios[0x69] = 0x3C;
assert.equal(detectColecoRegionFromBios(bios), GEARCOLECO_TEST_REGION.NTSC);

bios[0x69] = 0x32;
assert.equal(detectColecoRegionFromBios(bios), GEARCOLECO_TEST_REGION.PAL);

bios[0x69] = 0x00;
assert.equal(detectColecoRegionFromBios(bios), GEARCOLECO_TEST_REGION.NTSC);

console.log("GearColeco BIOS region detection: PASS");

const rom = new Uint8Array(0x8000);
rom.set([0x55, 0xaa]);
const core = await GearcolecoTestCore.create({ seed: 0x5245474e });
try {
  for (const [biosByte, setting, name, hz, source] of [
    [0x32, GEARCOLECO_TEST_REGION.AUTO, "PAL", 50, "BIOS auto-detect"],
    [0x3c, GEARCOLECO_TEST_REGION.AUTO, "NTSC", 60, "BIOS auto-detect"],
    [0x32, GEARCOLECO_TEST_REGION.NTSC, "NTSC", 60, "explicit override"],
    [0x3c, GEARCOLECO_TEST_REGION.PAL, "PAL", 50, "explicit override"]
  ]) {
    bios[0x69] = biosByte;
    core.loadBios(bios);
    const reports = [];
    assert.equal(core.loadRom(rom, { region: setting, reportRegion: (message) => reports.push(message) }), true);
    assert.equal(core.getRegionName(), name);
    assert.equal(core.getFramesPerSecond(), hz);
    assert.deepEqual(reports, [`GearColeco region: ${name} (${hz} Hz, ${source})`]);
    console.log(reports[0]);
  }
} finally {
  core.destroy();
}
