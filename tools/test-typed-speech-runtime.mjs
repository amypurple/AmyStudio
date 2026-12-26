#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { synthesizeTypedSpeech } from "../studio/core/typedSpeech.js";
import { samplesToDsound } from "../studio/core/wavToDsound.js";
import { samplesToThreeChannelPcm } from "../studio/core/colecoThreeChannelPcm.js";
import { encodeVoxPcmSegments, voxPcmSequenceAsm } from "../studio/core/colecoVoxPcm.js";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const input = "HELLO, [P L EY1 ER]!";
const speech = synthesizeTypedSpeech(input);
assert.deepEqual(synthesizeTypedSpeech(input), speech);
assert.equal(speech.sampleRate, 16000);
assert.ok(speech.samples.length > 8000 && speech.samples.length < 32000);
assert.notDeepEqual(synthesizeTypedSpeech(input, { mood: "angry" }).samples, speech.samples);
assert.ok(synthesizeTypedSpeech("ka 'zuu^7-zuu", { mode: "syllables" }).samples.some((value) => Math.abs(value) > 0.5));
assert.ok(speech.samples.every((value) => Number.isFinite(value) && Math.abs(value) <= 1));
assert.equal(Math.abs(speech.samples[0]), 0);
assert.ok(Math.abs(speech.samples.at(-1)) === 0);
assert.throws(() => synthesizeTypedSpeech("UNKNOWNWORD"), /Unknown word/);
assert.throws(() => synthesizeTypedSpeech("[ZZZ]"), /Unknown phoneme/);
assert.throws(() => synthesizeTypedSpeech("...?"), /spoken sound/);
assert.throws(() => synthesizeTypedSpeech("HELLO ".repeat(20)), /six seconds/);

const root = join(import.meta.dirname, "..");
const bios = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
const step = 20;
const dsound = samplesToDsound(speech.samples, speech.sampleRate, { label: "Phrase", step });
const tri = samplesToThreeChannelPcm(speech.samples, speech.sampleRate, { label: "Phrase" });
const vox = encodeVoxPcmSegments(speech.samples, speech.sampleRate, { labelPrefix: "Part" });
assert.ok(dsound.bytes.length && tri.bytes.length && vox.parts.length);
if (!existsSync(bios)) {
  console.log("Typed speech and three encoders passed. Playback SKIP (set AMY_COLECO_BIOS or COLECO_BIOS).");
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), "amy-typed-speech-"));
try {
  const partLines = vox.parts.map((part, i) => {
    const path = `typed-${i}.voxpcm`;
    writeFileSync(join(work, path), part.bytes);
    return `asset ${part.label} from "@project/${path}"`;
  });
  const table = voxPcmSequenceAsm("Phrase", vox.parts, { loop: false });
  const fixtures = [
    ["dsound", `play dsound Phrase step ${step}`, dsound.alexisSource, ""],
    ["tripcm", "play tripcm Phrase", tri.alexisSource, ""],
    ["voxpcm", "play voxpcm Phrase", `asm {\n${table}\n}`, partLines.join("\n")]
  ];
  for (const [kind, call, data, declarations] of fixtures) {
    const source = join(work, "speech.amy");
    const rom = join(work, "speech.rom");
    const symbols = join(work, "speech.sym");
    writeFileSync(source, `u8 Progress = 0\n${declarations}\nscreen on\nProgress = 1\n${call}\nProgress = 2\nloop forever\n${data}\n`);
    const result = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source,
      "--project-dir", work, "--opt", "off", "--output", rom, "--symbols", symbols], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
    const address = Number.parseInt(readFileSync(symbols, "utf8").match(/^AMY_UVAR_Progress:\s+equ\s+\$([0-9a-f]+)/im)[1], 16);
    for (const region of [Region.NTSC, Region.PAL]) {
      const measured = new Map();
      for (const profile of ["absent", "lundy", "eve"]) {
        const core = await GearcolecoTestCore.create({ seed: 0x53504545 });
        try {
          core.loadBios(readFileSync(bios));
          core.loadRom(readFileSync(rom), { region });
          core.setVoiceModuleProfile(profile);
          let audible = 0;
          let completed = false;
          for (let frame = 0; frame < 240; frame++) {
            core.runFrame();
            const progress = core.readRam(address, 1)[0];
            if (progress === 2) { completed = true; break; }
            if (progress === 1 && core.getAudioFrame().samples.some((value) => Math.abs(value) > 64)) audible++;
          }
          assert.ok(completed && audible > 18, `${kind} produced ${audible} audible frames; returned: ${completed}`);
          measured.set(profile, audible);
        } finally {
          core.destroy();
        }
      }
      assert.equal(new Set(measured.values()).size, 1, "PSG playback should be independent of the external module profile");
      console.log(`${kind} ${region === Region.NTSC ? "NTSC" : "PAL"}: ${measured.get("absent")} audible frames with either module or absent`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
