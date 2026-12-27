// `pump pcm [N]` and `pcm manual`: the programmer decides when the DAC is fed.
//
// By default every `wait` pumps the playing clip. `pcm manual` keeps `wait` plain, and
// `pump pcm N` plays up to N byte pairs (two samples each) now, ending early at the next VBlank
// NMI or at the end of the clip. The statement has no NO_NMI test, so it also works inside the
// VBlank hook. `play pcm` in the hook stays a compile-time error.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { requireBios, makeTemp, build, expectRefused, boot, measure, addressOf, runFrames, runTo } from "./raw-form-test-support.mjs";

if (!requireBios("test-pump-pcm")) process.exit(0);
const temp = makeTemp("amy-pump-pcm");
const options = { extraArgs: ["--project-dir", temp.dir] };
const word = (core, built, symbol) => { const bytes = core.readRam(addressOf(built, symbol), 2); return bytes[0] + bytes[1] * 256; };
const waitRoutine = (built) => {
  const lines = built.asm.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === "AMY_WAIT_FRAMES_SAFE_NMI_ON:");
  return lines.slice(start, start + 12).join("\n");
};

try {
  writeFileSync(join(temp.dir, "tone.pcm4"), Uint8Array.from({ length: 800 }, (_, index) => 0x10 | (index & 15)));
  const head = 'asset Clip from "@project/tone.pcm4"\nu8 Loops = 0\nu8 N = 4\n';

  // 1. Default: wait pumps. pcm manual: it does not.
  const automatic = build(temp.dir, "automatic", `${head}text screen\nscreen on\nplay pcm Clip\nL:\nwait\nLoops = Loops + 1\ngoto L\n`, options);
  const manual = build(temp.dir, "manual", `${head}pcm manual\ntext screen\nscreen on\nplay pcm Clip\nL:\nwait\nLoops = Loops + 1\ngoto L\n`, options);
  assert.match(waitRoutine(automatic), /call AMY_PCM_FRAME/, "default: wait calls the pump");
  assert.equal(/AMY_PCM_FRAME/.test(waitRoutine(manual)), false, "pcm manual: wait does not call the pump");
  {
    const core = await boot(automatic);
    runFrames(core, 12);
    assert.ok(word(core, automatic, "AMY_PCM_REMAINING") < 800, "default: the clip advances during wait");
    core.destroy();
  }
  {
    const core = await boot(manual);
    runFrames(core, 12);
    assert.equal(word(core, manual, "AMY_PCM_REMAINING"), 800, "pcm manual: wait leaves the clip where it is");
    core.destroy();
  }

  // 2. pump pcm N: exactly N byte pairs, a fixed cost per pair.
  const counted = build(temp.dir, "counted", `${head}pcm manual
text screen
screen on
play pcm Clip
wait
asm {
P0:
}
pump pcm 8
asm {
P1:
}
pump pcm N
asm {
P2:
}
pump pcm 16
asm {
P3:
}
L:
wait
pump pcm 32
Loops = Loops + 1
goto L
`, options);
  {
    const core = await boot(counted);
    runTo(core, addressOf(counted, "P0"));
    assert.equal(word(core, counted, "AMY_PCM_REMAINING"), 800);
    const eight = measure(core, counted, "P0", "P1");
    assert.equal(word(core, counted, "AMY_PCM_REMAINING"), 792, "pump pcm 8 plays 8 byte pairs");
    const four = measure(core, counted, "P1", "P2");
    assert.equal(word(core, counted, "AMY_PCM_REMAINING"), 788, "pump pcm N (N = 4) plays 4 byte pairs");
    const sixteen = measure(core, counted, "P2", "P3");
    assert.equal(word(core, counted, "AMY_PCM_REMAINING"), 772, "pump pcm 16 plays 16 byte pairs");
    const perPair = (sixteen.cycles - eight.cycles) / 8;
    assert.ok(Number.isInteger(perPair) && perPair > 800 && perPair < 1000, `a byte pair costs a fixed number of cycles (${perPair})`);
    assert.ok(eight.cycles - 8 * perPair < 400, `set-up and return of the statement: ${eight.cycles - 8 * perPair} cycles`);
    void four;
    // 3. The loop `wait / pump pcm` still runs once per frame, and the clip ends.
    runFrames(core, 2);
    const loopsBefore = core.readRam(addressOf(counted, "Loops"), 1)[0];
    runFrames(core, 20);
    const loops = (core.readRam(addressOf(counted, "Loops"), 1)[0] - loopsBefore) & 255;
    assert.ok(loops >= 19 && loops <= 21, `wait after a pump still waits one frame (${loops} loops in 20 frames)`);
    runFrames(core, 60);
    assert.equal(word(core, counted, "AMY_PCM_REMAINING"), 0, "the clip plays to its end through pump pcm alone");
    core.destroy();
    console.log(`pump pcm: ${perPair} cycles a byte pair, ${eight.cycles - 8 * perPair} cycles of set-up`);
  }

  // 4. Inside the VBlank hook: pump pcm works there; play pcm is refused at compile time.
  const hooked = build(temp.dir, "hooked", `${head}pcm manual
on vblank Feed
text screen
screen on
play pcm Clip
L:
wait
goto L
sub Feed:
  pump pcm 4
  return
end sub
`, options);
  {
    const core = await boot(hooked);
    runFrames(core, 12);
    const left = word(core, hooked, "AMY_PCM_REMAINING");
    runFrames(core, 10);
    const used = left - word(core, hooked, "AMY_PCM_REMAINING");
    assert.ok(used >= 36 && used <= 44, `the hook feeds 4 byte pairs a frame (${used} in 10 frames)`);
    core.destroy();
  }
  expectRefused(temp.dir, "play-in-hook", `${head}on vblank Feed\ntext screen\nscreen on\nL:\nwait\ngoto L\nsub Feed:\n  play pcm Clip\n  return\nend sub\n`, /PCM playback commands must run outside on vblank/);
  expectRefused(temp.dir, "manual-in-sub", `${head}text screen\nscreen on\nL:\nwait\ngoto L\nsub S:\n  pcm manual\nend sub\n`, /pcm manual is a declaration/);
  expectRefused(temp.dir, "pump-no-count", `${head}text screen\nscreen on\npump pcm\nL:\nwait\ngoto L\n`, /needs a count of byte pairs/);
  expectRefused(temp.dir, "pump-range", `${head}text screen\nscreen on\npump pcm 300\nL:\nwait\ngoto L\n`, /byte pairs from 1 to 255/);
  console.log("test-pump-pcm: OK");
} finally {
  temp.cleanup();
}
