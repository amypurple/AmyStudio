#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION as Region } from "../studio/core/gearcolecoTestCore.js";

const root = resolve(import.meta.dirname, "..");
const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
if (!existsSync(biosPath)) {
  console.log("SKIP sampled voice runtime: set AMY_COLECO_BIOS or COLECO_BIOS.");
  process.exit(0);
}
const work = mkdtempSync(join(tmpdir(), "amy-sampled-voice-"));
const program = [
  "u8 Phase = 0", "u8 VoiceStage = 0",
  'voice bank Probe from "@project/voice-bank.inc" lines "@project/voice-lines.inc"',
  "set sound table Songs areas 2", "screen on", "wait 2 frames", "play song TestTune",
  "say Slow stage 0", "Phase = 1",
  "WaitSlow:", "wait", "if voice playing then goto WaitSlow",
  "say Fast stage 0", "Phase = 2",
  "WaitFast:", "wait", "if voice playing then goto WaitFast",
  "VoiceStage = 4", "if Phase = 2 then say Joined stage VoiceStage", "Phase = 3",
  "WaitJoined:", "wait", "if voice playing then goto WaitJoined",
  "Phase = 4", "say Joined stage 3", "wait 1 frame", "stop pcm",
  "Phase = 5", "loop forever",
  "asm {", "Songs:", "dw ToneOne,$702B,ToneTwo,$7035", "dw 0", "TestTune:",
  "dw 240", "db $41,2", "dw 0",
  "ToneOne:", "db $40,$B4,$40,120,$50",
  "ToneTwo:", "db $80,$E0,$50,120,$90", "}", ""
].join("\n");
const sample = (first, second) => Array.from({ length: 400 }, (_, index) => index % 2 ? first : second);
const bytes = (values) => Array.from({ length: Math.ceil(values.length / 16) }, (_, index) =>
  "db " + values.slice(index * 16, index * 16 + 16).join(","));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

try {
  const source = join(work, "voice.amy");
  const lineAsset = join(work, "voice-lines.inc");
  writeFileSync(join(work, "voice-bank.inc"),
    ["VoiceTable:", "dw Blob,400,20,360,Other,400,24,356", "Blob:",
      ...bytes(sample(0x98, 0x67)), "Other:", ...bytes(sample(0xA5, 0x6C))].join("\n"));
  const lines = ["Slow: db 0,0,0,255", "Fast: db 0,14,0,255", "Joined: db 0,5,66,1,133,0,255"].join("\n");
  writeFileSync(lineAsset, lines);
  writeFileSync(source, program);
  for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
    const rom = join(work, "voice.rom");
    const sym = join(work, "voice.sym");
    const args = [join(root, "tools/amyc.mjs"), source, "--project-dir", work,
      "--opt", profile, "--output", rom, "--symbols", sym];
    const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
    const listing = readFileSync(sym, "utf8");
    const address = (label) => {
      const match = listing.match(new RegExp("^" + label + ":\\s+equ\\s+\\$([0-9a-f]+)", "im"));
      assert.ok(match, label);
      return Number.parseInt(match[1], 16);
    };
    for (const region of profile === "off" ? [Region.NTSC, Region.PAL] : [Region.NTSC]) {
      const core = await GearcolecoTestCore.create({ seed: 0x564F4943 });
      try {
        core.loadBios(readFileSync(biosPath));
        core.loadRom(readFileSync(rom), { region });
        const pair = address("AMY_SAMPLE_VOICE_PAIR");
        const phase = address("AMY_UVAR_Phase");
        const pointer = address("AMY_PCM_POINTER");
        const voice = address("AMY_SAMPLE_VOICE_LINE");
        const remaining = address("AMY_PCM_REMAINING");
        const gap = address("AMY_SAMPLE_VOICE_GAP");
        const bias = address("AMY_SAMPLE_VOICE_BIAS");
        const counter = address("AMY_MUSIC_COUNTER");
        const secondClip = address("AMY_SAMPLE_VOICE_CLIP_1");
        const word = (where) => {
          const value = core.readRam(where, 2);
          return value[0] | value[1] << 8;
        };
        const timings = [[], []];
        const counters = new Set();
        const audibleFrames = new Set();
        let finished = false;
        let joinedSecond = false;
        let joinedGap = false;
        let lastClock = null;
        let lastPhase = null;
        core.setExecuteBreakpoint(pair);
        for (let event = 0, frame = 0; event < 8000 && frame < 180; event += 1) {
          const run = core.runFrame();
          const current = core.readRam(phase, 1)[0];
          if (current === 5) {
            finished = true;
            break;
          }
          if (run.breakpointHit && run.pc === pair) {
            const clock = core.getMasterClockCycles();
            if ((current === 1 || current === 2) && current === lastPhase && lastClock !== null) {
              timings[current - 1].push(clock - lastClock);
            }
            if (current === 3) {
              assert.equal(core.readRam(bias, 1)[0], 2, "stage 4 attenuation table");
              const at = word(pointer);
              if (at >= secondClip && at < secondClip + 400) joinedSecond = true;
            }
            if (current >= 1 && current <= 3) {
              assert.equal(core.readRam(0x702b, 1)[0] & 63, 1, "tone 1 dropped during speech");
              assert.equal(core.readRam(0x7035, 1)[0] & 63, 2, "tone 2 dropped during speech");
              counters.add(word(counter));
            }
            lastClock = clock;
            lastPhase = current;
          } else {
            frame += 1;
            lastClock = null;
            if (current === 3 && word(voice) && !word(remaining) && core.readRam(gap, 1)[0]) joinedGap = true;
            if (current && core.getAudioFrame().samples.some((sample) => Math.abs(sample) > 24)) audibleFrames.add(frame);
          }
        }
        assert.ok(finished, "Voice sequence did not complete");
        assert.equal(word(voice), 0, "stop pcm must cancel the sequence too");
        assert.equal(word(remaining), 0);
        assert.ok(joinedSecond && joinedGap, "second syllable and its frame gap were not observed");
        assert.ok(counters.size > 4, "OS7 music schedule did not advance during voice playback");
        assert.ok(audibleFrames.size > 3, "No audible PSG frames");
        assert.ok(timings.every((values) => values.length > 100), "Insufficient sample intervals");
        const [slow, fast] = timings.map(median);
        assert.ok(slow > fast * 1.5, "Pitch steps must change the sample clock");
        assert.ok(slow >= 1180 && slow <= 1220 && fast >= 510 && fast <= 540, "Sample rates drifted from the prototype delays");
        console.log(profile + " " + core.getRegionName() + ": " + slow + "/" + fast +
          " T-states per packed byte, voice sequence and music passed");
      } finally {
        core.destroy();
      }
    }
  }

  writeFileSync(lineAsset, lines.replace("Slow: db 0,", "Slow: db 2,"));
  const malformed = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), source,
    "--project-dir", work, "--opt", "off"], { cwd: root, encoding: "utf8" });
  assert.notEqual(malformed.status, 0);
  assert.match(malformed.stdout + malformed.stderr, /invalid clip or pitch at event 1/);
} finally {
  rmSync(work, { recursive: true, force: true });
}
