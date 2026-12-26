#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeTypedSp0256Speech, formatTypedSp0256Source } from "../studio/core/typedSp0256Speech.js";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const phrase = encodeTypedSp0256Speech("Hello, player!");
assert.deepEqual([...phrase], [0x1B, 0x0F, 0x2D, 0x35, 4, 9, 0x2D, 0x14, 0x33, 0xFF]);
assert.deepEqual([...encodeTypedSp0256Speech("ka 'zuu^7", { mode: "syllables" })],
  [0x2A, 0x18, 2, 0x2B, 0x1F, 0x1F, 0xFF]);
assert.throws(() => encodeTypedSp0256Speech("[WAT]"), /No SP0256 pronunciation/);
assert.throws(() => encodeTypedSp0256Speech("..."), /spoken sound/);
assert.throws(() => formatTypedSp0256Source("invalid label", phrase), /identifier/);

const root = join(import.meta.dirname, "..");
const bios = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(bios)) {
  console.log("SP0256 typed encoding passed. Playback SKIP (set AMY_COLECO_BIOS or COLECO_BIOS).");
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), "amy-typed-sp0256-"));
try {
  const source = join(work, "module.amy");
  const rom = join(work, "module.rom");
  const sym = join(work, "module.sym");
  const generated = formatTypedSp0256Source("Probe", phrase);
  writeFileSync(source, `u8 Detected = 0, Phase = 0
screen on
wait 120 frames
voice detect into Detected
Phase = 1
${generated.routine}
Phase = 2
loop forever
${generated.source}
`);
  for (const opt of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source, "--opt", opt,
      "--output", rom, "--symbols", sym], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
    const listing = readFileSync(sym, "utf8");
    const address = (name) => Number.parseInt(listing.match(new RegExp(`^AMY_UVAR_${name}:\\s+equ\\s+\\$([0-9a-f]+)`, "im"))[1], 16);
    for (const region of opt === "off" ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
      for (const [profile, expected] of [["absent", 0], ["lundy", 1], ["eve", 2]]) {
        const core = await GearcolecoTestCore.create({ seed: 0x53503235 });
        try {
          core.loadBios(readFileSync(bios));
          core.loadRom(readFileSync(rom), { region });
          core.setVoiceModuleProfile(profile);
          let audible = 0, returned = 0;
          for (let frame = 1; frame < 420; frame++) {
            core.runFrame();
            const phase = core.readRam(address("Phase"), 1)[0];
            if (phase && core.getAudioFrame().samples.some((value) => Math.abs(value) > 64)) audible++;
            if (phase === 2 && !returned) returned = frame;
            if (returned && frame >= returned + 35) break;
          }
          assert.ok(returned, `${profile}: typed speech never returned`);
          assert.equal(core.readRam(address("Detected"), 1)[0], expected);
          if (expected) assert.ok(audible > 16, `${profile}: only ${audible} audible frames`);
          else assert.equal(audible, 0, "module absent must remain silent");
          console.log(`${opt} ${region === Region.NTSC ? "NTSC" : "PAL"} ${profile}: ${audible} audible frames, returned`);
        } finally {
          core.destroy();
        }
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
