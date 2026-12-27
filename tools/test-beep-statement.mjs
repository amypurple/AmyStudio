#!/usr/bin/env node
// beep: the first sound. One statement, no sound table, no data, no inline ASM.
//   beep                          short tone (880 Hz, 6 frames)
//   beep hz 440                   constant frequency, converted at compile time
//   beep Period                   SN76489 tone period, 1..1023 (may be a variable)
//   beep ... for N frames         length (60 frames = 1 second on NTSC)
// It is psg tone 0 + psg volume 0 + wait N frames + psg volume 0, 15: no new
// runtime routine. Next to the OS7 sound engine it is refused at compile time,
// because the engine silences the channel within a frame (measured below).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

const root = resolve(import.meta.dirname, "..");
const body = (source) => {
  const result = transpileAmyForTest(source);
  assert.equal(result.ok, true, result.log);
  return result.asmBody;
};
const reject = (source, pattern) => {
  const result = transpileAmyForTest(source);
  assert.equal(result.ok, false, `expected a compile error for:\n${source}`);
  assert.match(result.log, pattern);
  return result;
};
const HEAD = "text screen\nscreen on\n";

// --- beep is exactly its four statements ----------------------------------------
const spelled = (period, frames) => `${HEAD}psg tone 0, ${period}\npsg volume 0, 2\nwait ${frames} frames\npsg volume 0, 15\nloop forever\n`;
assert.equal(body(`${HEAD}beep\n\n\n\nloop forever\n`), body(spelled(127, 6)), "beep = 880 Hz for 6 frames");
assert.equal(body(`${HEAD}beep hz 440\n\n\n\nloop forever\n`), body(spelled(254, 6)), "440 Hz is period 254");
assert.equal(body(`${HEAD}beep hz 440 for 30 frames\n\n\n\nloop forever\n`), body(spelled(254, 30)));
assert.equal(body(`${HEAD}beep 500 for 1 frame\n\n\n\nloop forever\n`), body(spelled(500, 1)));
assert.equal(body(`${HEAD}beep for 12 frames\n\n\n\nloop forever\n`), body(spelled(127, 12)));
assert.equal(body(`u16 Pitch = 300\nu8 Length = 4\n${HEAD}beep Pitch for Length frames\n\n\n\nloop forever\n`),
  body(`u16 Pitch = 300\nu8 Length = 4\n${spelled("Pitch", "Length")}`), "period and length may be variables");
const listing = body(`${HEAD}beep\nloop forever\n`);
assert.match(listing, /call AMY_PSG_TONE[\s\S]*call AMY_PSG_VOLUME[\s\S]*call AMY_WAIT_FRAMES_SAFE[\s\S]*call AMY_PSG_VOLUME/);
assert.doesNotMatch(listing, /SOUND_TABLE|PLAY_SOUNDS|AMY_SOUND_/i, "beep must not bring in the OS7 sound service");

// --- after an inline if ----------------------------------------------------------
assert.match(body(`${HEAD}Again:\n  wait\n  if joypad(1).fire.pressed then beep hz 660\n  goto Again\n`), /call AMY_PSG_TONE/);

// --- clear messages ----------------------------------------------------------------
reject(`${HEAD}beep hz 20\n`, /Line 3: beep hz takes a constant frequency from 110 to 20000 hertz/);
reject(`u8 F = 4\n${HEAD}beep hz F\n`, /beep hz takes a constant frequency/);
reject(`${HEAD}beep 2000\n`, /beep takes a tone period from 1 \(highest\) to 1023 \(lowest\)/);
reject(`${HEAD}beep for 0 frames\n`, /whole number of frames from 1 to 65535/);

// --- next to the OS7 sound engine: refused, with both lines named ---------------
const table = "loop forever\ndata Sounds words\n  @Ping, $702B\nend data\ndata Ping bytes $40,$FE,$00,$20,$50\n";
const refused = reject(`${HEAD}set sound table Sounds\nplay sound 1\nbeep\n${table}`,
  /Line 5: beep cannot be heard in a program that uses the OS7 sound engine \("set sound table Sounds" on line 3\)/);
assert.match(refused.log, /Hint B134: .*play sound/);
assert.match(refused.log, /Did you mean: {3}play sound 1/);
assert.equal(refused.diagnostics[0].code, "B134");
reject(`${HEAD}play song Tune\nbeep\n`, /"play song Tune" on line 3/);

// --- a program that already owns the name keeps its meaning ---------------------
const ownSub = `sub Beep:\n  wait 3 frames\nend sub\n${HEAD}Beep\nloop forever\n`;
assert.doesNotMatch(body(ownSub), /AMY_PSG_TONE/, "a user sub called Beep is still a sub call");
assert.match(body(ownSub), /ld hl,3\s+call AMY_WAIT_FRAMES_SAFE/, "the sub body (wait 3 frames) is what runs");
assert.doesNotMatch(body(`${HEAD}Beep:\n  wait\n  goto Beep\n`), /AMY_PSG_TONE/, "a label called Beep is still a label");

// --- play sound with no table: a hint that names beep ---------------------------
const silent = transpileAmyForTest(`${HEAD}Again:\n  wait\n  if joypad(1).fire then play sound 1\n  goto Again\n`);
assert.equal(silent.ok, true, silent.log);
const hint = silent.diagnostics.find((entry) => entry.code === "B201");
assert.ok(hint, "play sound without a sound table must be reported");
assert.equal(hint.line, 5);
assert.match(hint.message, /"play sound 1" will be silent: the program has no sound table/);
assert.equal(hint.example, "beep");
assert.ok(!transpileAmyForTest(`${HEAD}set sound table Sounds\nplay sound 1\n${table}`).diagnostics.some((entry) => entry.code === "B201"));

// --- on the console: audible, for the stated time, then silent ------------------
const biosPath = [process.env.AMY_COLECO_BIOS, resolve(root, "studio/bios/colecovision.rom")].find((candidate) => candidate && existsSync(candidate));
if (!biosPath) {
  console.log("beep statement: PASS (codegen and diagnostics; runtime part SKIPPED, no ColecoVision BIOS)");
} else {
  const { GearcolecoTestCore, GEARCOLECO_TEST_REGION } = await import("../studio/core/gearcolecoTestCore.js");
  const temp = mkdtempSync(join(tmpdir(), "amy-beep-"));
  try {
    const audible = async (name, source, frames) => {
      const file = join(temp, `${name}.alexis`);
      const rom = join(temp, `${name}.rom`);
      writeFileSync(file, source);
      const built = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), file, "--output", rom], { cwd: root, encoding: "utf8" });
      assert.equal(built.status, 0, built.stderr || built.stdout);
      const core = await GearcolecoTestCore.create({ seed: 1 });
      core.loadBios(new Uint8Array(readFileSync(biosPath)));
      core.loadRom(new Uint8Array(readFileSync(rom)), { region: GEARCOLECO_TEST_REGION.NTSC });
      let trace = "";
      for (let frame = 0; frame < frames; frame += 1) {
        core.runFrame();
        const { samples } = core.getAudioFrame();
        let sum = 0;
        for (let index = 0; index < samples.length; index += 2) sum += samples[index] * samples[index];
        trace += Math.sqrt(sum / Math.max(1, samples.length / 2)) > 300 ? "#" : ".";
      }
      return { trace, bytes: readFileSync(rom).length };
    };
    const count = (trace) => trace.replace(/\./g, "").length;

    const plain = await audible("beep", `${HEAD}wait 30 frames\nbeep\nwait 40 frames\nbeep hz 440 for 20 frames\nloop forever\n`, 140);
    const bursts = plain.trace.match(/#+/g) || [];
    assert.equal(bursts.length, 2, `two beeps, got ${plain.trace}`);
    assert.ok(bursts[0].length >= 6 && bursts[0].length <= 8, `beep lasts about 6 frames, got ${bursts[0].length}`);
    assert.ok(bursts[1].length >= 20 && bursts[1].length <= 22, `for 20 frames lasts about 20 frames, got ${bursts[1].length}`);
    assert.match(plain.trace, /\.{20}$/, "silent after the last beep");

    // The measurement behind B134: with a sound table installed, a tone written
    // straight to the chip is cut by the OS7 engine within two frames.
    const cut = await audible("cut", `${HEAD}set sound table Sounds\nwait 30 frames\npsg tone 0, 127\npsg volume 0, 2\nwait 20 frames\npsg volume 0, 15\n${table}`, 90);
    assert.ok(count(cut.trace) <= 3, `OS7 engine should cut a direct tone at once, got ${cut.trace}`);

    console.log(`beep statement: PASS (${bursts[0].length} and ${bursts[1].length} audible frames; ${plain.bytes}-byte ROM; a direct tone next to the OS7 engine lasts ${count(cut.trace)} frame(s))`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
