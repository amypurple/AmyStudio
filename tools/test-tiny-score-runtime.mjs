#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const python = process.env.PYTHON || "python";
const encoder = [join(root, "tools/audio/tinymusic.py")];
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
const score = [
  "table ScoreTable",
  "inst lead atn=2",
  "inst warm atn=6 step=1 vals=3 per=2 first=2 vib=tail",
  "inst tail atn=9",
  "inst bright atn=4 vib=warm",
  "bassenv b 2 3 4",
  "drum K 5@2 5@4 5@7",
  "tiny Lead ch=1 tempo=4 bar=4",
  "  @bright A3:2~1",
  "  C4+E4:2 |",
  "echo Echo ch=2 of=Lead delay=1 map=bright:warm",
  "tiny Answer ch=1 tempo=4",
  "  @lead F4>G4:2 A4:2",
  "pitch Clock step=4 bar=4",
  "  A1:2 C2:2 |",
  "noise Drums step=4",
  "  drums K...",
  "  bass ..b.",
  "song TestLoop barframes=16",
  "  row 1b Drums Clock Echo Lead",
  "  mark",
  "  row 1b Drums Clock Echo Answer",
  "  loop",
  "song TestStop barframes=16",
  "  row 1b Lead",
  "  stop",
  "effects",
  "effect Bleep tone3",
  "  tone C4 atn=2 f=6",
  ""
].join("\n");

function command(executable, args, cwd = root) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
  return result.stdout;
}

const work = mkdtempSync(join(tmpdir(), "amy-tiny-score-"));
try {
  const scorePath = join(work, "score.txt");
  const modelPath = join(work, "model.json");
  const musicPath = join(work, "music.alexis");
  writeFileSync(scorePath, score);
  command(python, ["-B", ...encoder, scorePath, "-o", musicPath, "--model", modelPath]);
  const music = readFileSync(musicPath, "utf8");
  const model = JSON.parse(readFileSync(modelPath, "utf8"));
  assert.match(music, /const SndAreas = 8/);
  assert.match(music, /dw SfxBleep,\$7071/);
  assert.match(music, /dw TestLoopLoop/);
  assert.match(music, /TestStop:\s*dw 16\s*db \$04\s*dw 1\s*db \$[0-9A-F]{2}\s*dw 0/);
  assert.equal(model.TestLoop.total, 32);
  assert.equal(model.TestLoop.loop_start, 16);
  assert.equal(model.TestLoop.frames.length, 63);
  assert.equal(model.TestStop.frames.length, 15);
  assert.equal(model.TestStop.loop_start, null);

  const invalidScore = join(work, "bad.txt");
  for (const [bad, diagnostic] of [
    [score.replace("Lead ch=1", "Lead ch=3"), /ch=1 or 2/],
    [score.replace("delay=1", "delay=4"), /delay must be smaller/],
    [score.replace("row 1b Drums Clock Echo Lead", "row 0b Drums Clock Echo Lead"), /row length must be/],
    [score.replace("row 1b Drums Clock Echo Lead", "row 32768f Drums Clock Echo Lead"), /row length must be/],
    [score.replace("row 1b Drums Clock Echo Lead", "row 1b Drums Lead Answer"), /different channels/],
    [score.replace("5@2", "8@2"), /noise control outside/]
  ]) {
    writeFileSync(invalidScore, bad);
    const invoked = spawnSync(python, ["-B", ...encoder, invalidScore], { cwd: root, encoding: "utf8" });
    assert.equal(invoked.status, 2, invoked.stdout + invoked.stderr);
    assert.match(invoked.stderr, diagnostic);
    assert.doesNotMatch(invoked.stderr, /Traceback/);
  }

  if (process.env.AMY_UNDERFOOT_SCORE) {
    command(python, ["-B", ...encoder, process.env.AMY_UNDERFOOT_SCORE,
      "-o", join(work, "underfoot.alexis"), "--model", join(work, "underfoot.json")]);
    const original = JSON.parse(readFileSync(join(work, "underfoot.json"), "utf8"));
    assert.equal(original.TitleSong.bytes, 2477);
    assert.equal(original.TitleSong.total, 3360);
    assert.equal(original.TitleSong.loop_start, 384);
    assert.equal(original.AmbSong.total, 1536);
  }
  if (!existsSync(biosPath)) {
    console.log("Tiny Sound score encoding passed. SKIP playback: set AMY_COLECO_BIOS or COLECO_BIOS.");
  } else {
    const source = join(work, "main.alexis");
    writeFileSync(source, [
      "u8 Stage = 0",
      "set sound table ScoreTable areas SndAreas", "screen on", "wait 2 frames",
      "play song TestLoop", "Stage = 1", "wait 54 frames", "stop song",
      "play song TestStop", "play sound SndBleep", "Stage = 2", "wait 24 frames",
      "Stage = 3", "loop forever", ""
    ].join("\n") + music);
    const romPath = join(work, "score.rom");
    const symPath = join(work, "score.sym");
    for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
      command(process.execPath, [join(root, "tools/amyc.mjs"), source, "--project-dir", work,
        "--opt", profile, "--output", romPath, "--symbols", symPath]);
      const symbols = readFileSync(symPath, "utf8");
      const stage = Number.parseInt(symbols.match(/^AMY_UVAR_Stage:\s+equ\s+\$([0-9a-f]+)/im)?.[1], 16);
      assert.ok(Number.isInteger(stage));
      const address = (name) =>
        Number.parseInt(symbols.match(new RegExp("^" + name + ":\\s+equ\\s+\\$([0-9a-f]+)", "im"))?.[1], 16);
      const slot = address("AMY_TINYSOUND_SLOT_1");
      const answerStart = address("MpAnswer") + 4;
      const introStart = address("MpLead") + 4;
      assert.ok([slot, answerStart, introStart].every(Number.isInteger), "Missing Tiny runtime symbols");
      for (const region of profile === "off" ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
        const core = await GearcolecoTestCore.create({ seed: 0x54494e59 });
        try {
          core.loadBios(readFileSync(biosPath));
          core.loadRom(readFileSync(romPath), { region });
          const intro = model._ids.Lead;
          const answer = model._ids.Answer;
          const activeIds = [];
          let audible = 0;
          let effect = false;
          let observedOneShot = false;
          for (let frame = 0; frame < 180 && core.readRam(stage, 1)[0] !== 3; frame += 1) {
            core.runFrame();
            const voice = core.readRam(0x7049, 1)[0];
            const effectSlot = core.readRam(0x7071, 1)[0];
            const phase = core.readRam(stage, 1)[0];
            if (phase === 1) {
              if ((voice & 63) === 62) {
                const pointer = core.readRam(slot, 2);
                const activePointer = pointer[0] + (pointer[1] << 8);
                activeIds.push(activePointer === answerStart ? answer : activePointer === introStart ? intro : -1);
              }
              if (core.getAudioFrame().samples.some((sample) => Math.abs(sample) > 24)) audible += 1;
            } else if (phase === 2) {
              observedOneShot ||= (voice & 63) === 62;
              effect ||= (effectSlot & 63) === model._fx.SndBleep.id;
            }
          }
          assert.equal(core.readRam(stage, 1)[0], 3, "Playback schedule did not complete");
          assert.ok(audible >= 30, "Sound was not audible through the loop");
          assert.ok(activeIds.includes(intro) && activeIds.includes(answer), "Intro and answer patterns did not play");
          assert.ok(activeIds.slice(activeIds.indexOf(answer)).every((id) => id === answer), "Loop replayed the intro");
          assert.ok(effect, "Tone 3 effect never owned the eighth sound area");
          assert.ok(observedOneShot, "Finite schedule never played");
          assert.equal(core.readRam(0x7049, 1)[0], 255, "Finite schedule did not release Tiny channel 1");
          console.log(profile + " " + core.getRegionName() + ": loop, stop and concurrent tone-3 effect passed");
        } finally {
          core.destroy();
        }
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
