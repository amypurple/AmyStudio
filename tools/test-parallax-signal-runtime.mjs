import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_INPUT, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { addressOf, biosPath, build, makeTemp, requireBios, root } from "./raw-form-test-support.mjs";

if (!requireBios("test-parallax-signal-runtime")) process.exit(0);
const source = readFileSync(join(root, "studio/examples-src/parallax-signal.alexis"), "utf8");
assert.doesNotMatch(source, /^\s*(?:asm|include asm|call asm)\b/im);
const bios = readFileSync(biosPath);
const temp = makeTemp("amy-parallax-signal");
try {
  const demo = build(temp.dir, "parallax-signal", source);
  const address = (name) => addressOf(demo, name);
  for (const region of ["NTSC", "PAL"]) {
    const core = await GearcolecoTestCore.create({ seed: 0x50415241 });
    try {
      core.loadBios(bios);
      core.loadRom(demo.rom, { region: GEARCOLECO_TEST_REGION[region] });
      core.setAccurateVdpTiming(true);
      assert.equal(core.getRegionName(), region);
      const word = (name) => {
        const bytes = core.readRam(address(name), 2);
        return bytes[0] + 256 * bytes[1];
      };
      const remaining = () => word("AMY_PCM_REMAINING");
      const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
      const paletteBands = [128 * 8, 132 * 8];
      const tileDigests = new Map(paletteBands.map((base) => [base, new Set()]));
      for (let frame = 0; frame < 20; frame++) core.runFrame();
      assert.equal(remaining(), 0);
      const cameraStart = word("Camera");
      core.setControllerMask(0, GEARCOLECO_TEST_INPUT.FIRE_LEFT);
      for (let frame = 0; frame < 5 && !remaining(); frame++) core.runFrame();
      core.setControllerMask(0, 0);
      assert.ok(remaining() > 0 && remaining() <= 512, "FIRE must start the PCM clip");

      const volumes = [];
      const pcmWrites = [];
      const firstRemaining = remaining();
      let lastRemaining = firstRemaining;
      let overlappingFrames = 0;
      const frameImages = new Set();
      // Observe real PSG writes while stepping complete frames. Music levels come
      // from the OS7 NMI. Tone 3 sample levels come from the generated PCM player.
      for (let frame = 0; frame < 8 && remaining(); frame++) {
        core.setExecuteBreakpoint(address("Nmi"));
        try {
          assert.ok(core.runFrame().breakpointHit || core.runFrame().breakpointHit, "VBlank must reach NMI");
        } finally {
          core.clearAllBreakpoints();
        }
        const sp = core.getSp();
        const music = new Map();
        core.stepInstruction();
        for (let step = 0; core.getSp() <= sp - 2 || core.getPc() < 0x2000; step++) {
          assert.ok(step < 100000, "VBlank service returned");
          const pc = core.getPc();
          if (pc < 0x2000 && bios[pc] === 0xd3 && bios[pc + 1] === 0xff) {
            const value = core.getCpuState().af >> 8;
            if ((value & 0xf0) === 0x90 || (value & 0xf0) === 0xb0) music.set(value & 0xf0, value & 15);
          }
          core.stepInstruction();
        }
        assert.ok(music.has(0x90) && music.get(0x90) < 15, "lead voice audible during PCM");
        assert.ok(music.has(0xb0) && music.get(0xb0) < 15, "bass voice audible during PCM");
        volumes.push([...music.values()]);
        const pcmStart = address("AMY_PCM_PAIR");
        const pcmEnd = address("AMY_PCM_FRAME_READY");
        for (let step = 0; step < 6000 && pcmWrites.length < 32; step++) {
          const pc = core.getPc();
          if (pc >= pcmStart && pc < pcmEnd && demo.rom[pc - 0x8000] === 0xd3 && demo.rom[pc - 0x7fff] === 0xff) {
            const value = core.getCpuState().af >> 8;
            assert.equal(value & 0xf0, 0xd0, "PCM uses the third volume register");
            pcmWrites.push(value & 15);
          }
          core.stepInstruction();
        }
        for (const [base, digests] of tileDigests) digests.add(digest(core.readVram(base, 32)));
        const pixels = core.getFramebuffer().pixels;
        frameImages.add(digest(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)));
        lastRemaining = remaining();
        overlappingFrames++;
      }
      assert.ok(overlappingFrames >= 4 && lastRemaining < firstRemaining);
      assert.ok(word("Camera") > cameraStart + 3);
      assert.equal(core.readRam(address("AMY_SCROLL_0_POS"), 1)[0], (word("Camera") >> 1) & 31);
      assert.equal(core.readRam(address("AMY_SCROLL_1_POS"), 1)[0], word("Camera") & 31);
      assert.ok([...tileDigests.values()].every((digests) => digests.size >= 3), "both strips upload new pixels during PCM");
      assert.ok(frameImages.size >= 3, "the visible picture continues scrolling");
      assert.ok(pcmWrites.length >= 8 && new Set(pcmWrites).size >= 2, "audible PCM samples written to the PSG");
      const signalCell = () => core.readVram(0x1800 + 21 * 32 + 10, 1)[0];
      assert.equal(signalCell(), 42, "signal indicator lights on FIRE");
      for (let frame = 0; frame < 40 && remaining(); frame++) core.runFrame();
      assert.equal(remaining(), 0, "sample ends without interrupting the main loop");
      for (let frame = 0; frame < 28; frame++) core.runFrame();
      assert.equal(signalCell(), 46, "signal indicator returns to idle");
      core.setControllerMask(0, GEARCOLECO_TEST_INPUT.FIRE_RIGHT);
      for (let frame = 0; frame < 5 && !remaining(); frame++) core.runFrame();
      core.setControllerMask(0, 0);
      assert.ok(remaining() > 0, "right fire also starts PCM");
      core.runFrame();
      assert.equal(signalCell(), 42, "right fire also lights the indicator");
      assert.equal(core.getDroppedVramAccesses(), 0);
      console.log(JSON.stringify({ region, romBytes: demo.rom.length, overlappingFrames, firstRemaining,
        lastRemaining, vramPhases: [...tileDigests.values()].map(set => set.size), visibleFrames: frameImages.size,
        leadAndBassVolume: volumes[0], pcmWrites: pcmWrites.length, droppedVdpAccesses: 0 }));
    } finally {
      core.destroy();
    }
  }
} finally {
  temp.cleanup();
}
