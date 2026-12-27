#!/usr/bin/env node
// `service vblank` and `service sound`: the frame services run on demand, for
// programs that keep the VDP interrupt off through a timed section.
import assert from "node:assert/strict";
import {
  PROFILES, INPUT, requireBios, makeTemp, build, compile, boot, runFrames, peek,
  cyclesForCall, audioRms
} from "./machine-test-support.mjs";

if (!requireBios("service vblank")) process.exit(0);
const temp = makeTemp("amy-service-vblank");

const soundData = `
asm {
SoundTable:
    dw Tone1,$702B
Tone1:
    db $40,$60,$30,100,$50
}
`;
// The interrupt is never turned on. SERVICE is replaced per variant.
const program = (service) => `
project "SERVICE"
memory "colecovision_legacy_sdcc"
u8 Loops = 0
u8 Beats = 0
u8 Held = 0
u16 Seen = 0
timer Beat every 10 ticks

sub start:
  text screen
  set sound table SoundTable areas 2
  screen on no nmi
  play sound 1
  start timer Beat
  do
    wait
${service ? `    ${service}\n` : ""}    if timer Beat then Beats = Beats + 1
    if joypad(1).left then Held = Held + 1
    Seen = frame
    Loops = Loops + 1
  loop
end sub
${soundData}`;

async function run(built) {
  const core = await boot(built);
  try {
    runFrames(core, 8);
    core.setControllerMask(0, INPUT.LEFT);
    const rms = audioRms(core, 60);
    runFrames(core, 40);
    return {
      rms,
      loops: peek(core, built, "Loops"),
      beats: peek(core, built, "Beats"),
      held: peek(core, built, "Held"),
      seen: peek(core, built, "Seen")
    };
  } finally {
    core.destroy();
  }
}

try {
  // Without any service: silent, timers frozen, input stale. This is today's behaviour with NMI off.
  const none = build(temp.dir, "none", program(""));
  const noneRun = await run(none);
  assert.ok(noneRun.loops >= 90, "the loop itself runs (wait polls the VDP when NMI is off)");
  assert.equal(noneRun.beats, 0, "no service: timers do not advance");
  assert.equal(noneRun.held, 0, "no service: joypad() does not change");
  assert.equal(noneRun.seen, 0, "no service: frame does not advance");
  assert.ok(noneRun.rms < 50, `no service: silence (rms ${noneRun.rms.toFixed(0)})`);

  let vblankCycles;
  let soundCycles;
  let vblankRun;
  for (const profile of PROFILES) {
    const full = build(temp.dir, "vblank", program("service vblank"), { profile });
    assert.match(full.asm, /AMY_SERVICE_VBLANK:\s+call AMY_POLL_CONTROLLERS[\s\S]*?AMY_FRAME_COUNTER[\s\S]*?AMY_TIMER_DONE_SVC_00:[\s\S]*?call PLAY_SOUNDS\s+call UPDATE_SOUND_ADDR/,
      `${profile}: service vblank runs controllers, frame counter, timers, then sound`);
    assert.equal(full.notes.length, 0, `${profile}: no note when the interrupt is off at the call: ${full.output}`);
    const result = await run(full);
    assert.ok(result.loops >= 90, `${profile}: loop runs`);
    assert.ok(result.beats >= 9 && result.beats <= 11, `${profile}: timer ticked once per service (${result.beats})`);
    assert.ok(result.held >= 90, `${profile}: controllers refreshed (${result.held})`);
    assert.ok(result.seen >= 90, `${profile}: frame counter advanced (${result.seen})`);
    assert.ok(result.rms > 300, `${profile}: the tone is audible (rms ${result.rms.toFixed(0)})`);

    const only = build(temp.dir, "sound", program("service sound"), { profile });
    assert.match(only.asm, /AMY_SERVICE_SOUND:[\s\S]*?call PLAY_SOUNDS\s+call UPDATE_SOUND_ADDR/, `${profile}: service sound`);
    assert.doesNotMatch(only.asm, /AMY_SERVICE_VBLANK|AMY_POLL_CONTROLLERS/, `${profile}: service sound links nothing else`);
    const soundRun = await run(only);
    assert.ok(soundRun.rms > 300, `${profile}: service sound alone is audible (rms ${soundRun.rms.toFixed(0)})`);
    assert.equal(soundRun.beats, 0, `${profile}: service sound does not advance timers`);
    assert.equal(soundRun.held, 0, `${profile}: service sound does not poll controllers`);

    if (profile === "balanced") {
      vblankRun = result;
      const core = await boot(full);
      try {
        runFrames(core, 12);
        vblankCycles = cyclesForCall(core, full, "AMY_SERVICE_VBLANK");
      } finally {
        core.destroy();
      }
      const soundCore = await boot(only);
      try {
        runFrames(soundCore, 12);
        soundCycles = cyclesForCall(soundCore, only, "AMY_SERVICE_SOUND");
      } finally {
        soundCore.destroy();
      }
    }
  }

  // Both statements in one program share the sound part.
  const both = build(temp.dir, "both", program("service vblank").replace("    Loops = Loops + 1", "    if Loops = 200 then service sound\n    Loops = Loops + 1"));
  assert.equal((both.asm.match(/call PLAY_SOUNDS/g) || []).length, 2,
    "one copy in the generated handler, one shared by the two service statements");
  assert.match(both.asm, /AMY_SERVICE_VBLANK:[\s\S]*?AMY_SERVICE_SOUND:/, "service vblank falls into service sound");

  // With the interrupt turned on earlier in the same routine, the statement is noted.
  const doubled = compile(temp.dir, "doubled", program("service vblank").replace("screen on no nmi", "screen on"));
  assert.equal(doubled.status, 0, doubled.output);
  assert.ok(doubled.notes.some((note) => /'service vblank' runs work that the frame handler also does/.test(note)), doubled.output);

  console.log(`service vblank: ${vblankCycles} cycles (one pad segment + frame counter + one timer + one playing tone); service sound: ${soundCycles} cycles`);
  console.log(`service vblank with NMI never on: ${vblankRun.loops} loops, ${vblankRun.beats} timer beats, ${vblankRun.held} held frames, audio rms ${vblankRun.rms.toFixed(0)} (none: ${noneRun.rms.toFixed(0)})`);
  console.log("service vblank and service sound: PASS");
} finally {
  temp.cleanup();
}
