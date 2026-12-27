import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { GearcolecoTestCore } from "../studio/core/gearcolecoTestCore.js";

const [legacy, versionArg, romPath] = process.argv.slice(2);
const version = Number(versionArg);
if (!legacy || !Number.isInteger(version) || version < 109 || version > 114 || !romPath) {
  console.error("Usage: node tools/test-gearcoleco-legacy-state.mjs <old loader.js> <109–114> <ROM>");
  process.exit(2);
}
const moduleUrl = pathToFileURL(resolve(legacy));
const os7 = readFileSync(process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS
  || new URL("../studio/bios/colecovision.rom", import.meta.url));
const rom = readFileSync(romPath);

const legacyCore = await GearcolecoTestCore.create({ seed: 1, moduleUrl });
const currentCore = await GearcolecoTestCore.create({ seed: 1 });
try {
  for (const core of [legacyCore, currentCore]) {
    core.loadBios(os7);
    core.loadRom(rom, { region: 0 });
  }
  if (version < 113) {
    currentCore.setPsgModel("blargg");
    currentCore.setMidLineRegisterEffects(false);
  }
  for (let frame = 0; frame < 10; ++frame) legacyCore.runFrame();
  currentCore.loadState(legacyCore.saveState());
  for (let frame = 0; frame < 8; ++frame) {
    legacyCore.runFrame();
    currentCore.runFrame();
    assert.equal(currentCore.getCpuState().pc, legacyCore.getCpuState().pc);
    const currentAudio = currentCore.getAudioFrame().samples;
    const legacyAudio = legacyCore.getAudioFrame().samples;
    if (version >= 112) {
      assert.deepEqual(currentAudio, legacyAudio);
    } else {
      // The older cores used a lower-precision Blip_Buffer resampling ratio.
      assert.ok(Math.abs(currentAudio.length - legacyAudio.length) <= 4);
    }
    assert.deepEqual(currentCore.getFramebufferView().pixels, legacyCore.getFramebufferView().pixels);
  }

  // The ADAM state blocks can be exercised without an EOS or SmartWriter dump.
  const firmware = {
    os7,
    eos: new Uint8Array(8192).fill(0x76),
    smartwriter: new Uint8Array(32768).fill(0x76)
  };
  for (const core of [legacyCore, currentCore]) {
    core.loadAdamFirmware(firmware);
    core.startAdam({ cartridge: false });
  }
  legacyCore.setAdamSerialProfile("eve");
  legacyCore.setAdamSerialCarrier(true);
  if (version >= 110) {
    legacyCore.setAdamSoundExpansion("sgm");
    legacyCore.debugAdamPortOut(0x50, 9);
    legacyCore.debugAdamPortOut(0x51, 7);
  }
  legacyCore.injectAdamSerialReceive(Uint8Array.of(0x52, 0x58));
  legacyCore.debugAdamPortOut(0x44, 0x54);
  currentCore.loadState(legacyCore.saveState());
  const pendingTx = legacyCore.readAdamSerialTransmit();
  const migrated = currentCore.saveState();

  const checkAdam = () => {
    assert.equal(currentCore.debugAdamPortIn(0x44), 0x52);
    assert.equal(currentCore.debugAdamPortIn(0x44), 0x58);
    assert.deepEqual(currentCore.readAdamSerialTransmit(), pendingTx);
    assert.equal(currentCore.debugAdamPortIn(0x52), version >= 110 ? 7 : 0xff);
  };
  checkAdam();
  currentCore.loadState(migrated);
  checkAdam();
  console.log(`PASS v${version} ColecoVision replay and ADAM serial/sound migration and round trip`);
} finally {
  currentCore.destroy();
  legacyCore.destroy();
}
