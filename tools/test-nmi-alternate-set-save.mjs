#!/usr/bin/env node
// The full frame handler saves the alternate register set only when something
// between the save and the music/sound update can use it (120 colours,
// controller decoder, user hook, voice queue). With a sound table and no
// controllers it used to save and restore AF', BC', DE', HL' around nothing.
import assert from "node:assert/strict";
import { PROFILES, INPUT, requireBios, makeTemp, build, boot, runFrames, peek, cyclesForCall, audioRms } from "./machine-test-support.mjs";

if (!requireBios("NMI alternate set save")) process.exit(0);
const temp = makeTemp("amy-nmi-alt");
const sound = `
asm {
SoundTable:
    dw Tone1,$702B
Tone1:
    db $40,$60,$30,100,$50
}
`;
const soundOnly = `
project "ALT SOUND ONLY"
memory "colecovision_legacy_sdcc"
u8 Loops = 0
timer Beat every 10 ticks
u8 Beats = 0
sub start:
  text screen
  set sound table SoundTable areas 2
  screen on
  play sound 1
  start timer Beat
  asm {
    exx
    ld bc,$1111
    ld de,$2222
    ld hl,$3333
    exx
    ex af,af'
    ld a,$5A
    ex af,af'
  }
  do
    wait
    if timer Beat then Beats = Beats + 1
    Loops = Loops + 1
  loop
end sub
${sound}`;
const withPad = soundOnly.replace("    Loops = Loops + 1", "    if joypad(2).fire then Loops = Loops + 1");

function handler(built) {
  const start = built.asm.indexOf("\nNmi:");
  return built.asm.slice(start, built.asm.indexOf("\n\n", start));
}

try {
  let cycles;
  for (const profile of PROFILES) {
    const lean = build(temp.dir, "sound-only", soundOnly, { profile });
    assert.doesNotMatch(handler(lean), /exx|ex af,af'/, `${profile}: no alternate-set save when nothing can use it`);
    assert.match(handler(lean), /push ix\s+push iy\s+ld a,\(/, `${profile}: main set, IX and IY still saved`);
    const pad = build(temp.dir, "with-pad", withPad, { profile });
    assert.match(handler(pad), /ex af,af'\s+push af\s+exx\s+push bc\s+push de\s+push hl\s+call UPDATE_CONTROLLERS/, `${profile}: the controller decoder keeps the alternate-set save`);
    const core = await boot(lean);
    try {
      runFrames(core, 8);
      const rms = audioRms(core, 50);
      runFrames(core, 50);
      const cpu = core.getCpuState();
      assert.ok(rms > 300, `${profile}: sound still plays (rms ${rms.toFixed(0)})`);
      assert.ok(peek(core, lean, "Beats") >= 9, `${profile}: timers still advance`);
      assert.equal(cpu.bc2, 0x1111, `${profile}: BC' untouched by the handler`);
      assert.equal(cpu.de2, 0x2222, `${profile}: DE' untouched by the handler`);
      assert.equal(cpu.hl2, 0x3333, `${profile}: HL' untouched by the handler`);
      assert.equal(cpu.af2 >> 8, 0x5A, `${profile}: A' untouched by the handler`);
      if (profile === "balanced") cycles = cyclesForCall(core, lean, "Nmi");
    } finally {
      core.destroy();
    }
  }
  console.log(`full handler, sound table + one timer, no controllers: ${cycles} cycles per frame`);
  console.log("NMI alternate set save: PASS");
} finally {
  temp.cleanup();
}
