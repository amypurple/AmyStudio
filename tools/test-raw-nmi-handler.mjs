#!/usr/bin/env node
// `on nmi SubName raw`: the programmer's routine is the NMI handler. No
// wrapper is generated; the compiler says what is thereby off and refuses
// the combinations that cannot work.
import assert from "node:assert/strict";
import {
  PROFILES, INPUT, requireBios, makeTemp, build, expectRefused, boot, runFrames, peek,
  cyclesForCall, audioRms
} from "./machine-test-support.mjs";

if (!requireBios("on nmi raw")) process.exit(0);
const temp = makeTemp("amy-raw-nmi");
const header = (name) => `project "${name}"\nmemory "colecovision_legacy_sdcc"\n`;

const minimal = header("RAW MINIMAL") + `
u8 Tick = 0
u8 Loops = 0
on nmi Handler raw

sub start:
  text screen
  screen on
  do
    halt
    Loops = Loops + 1
  loop
end sub

sub Handler:
  asm {
    push af
    in a,(VDP_CTRL_PORT)       ; acknowledge, or no further NMI arrives
    ld a,(amy(Tick))
    inc a
    ld (amy(Tick)),a
    pop af
  }
end sub
`;
const generated = minimal.replace("on nmi Handler raw", "on vblank Handler").replace("    push af\n    in a,(VDP_CTRL_PORT)       ; acknowledge, or no further NMI arrives\n", "    push af\n");

// The handler runs the standard services itself; the main loop uses wait, edges and a timer.
const serviced = header("RAW SERVICED") + `
u8 Loops = 0
u8 Held = 0
u8 Presses = 0
u8 Beats = 0
timer Beat every 10 ticks
on nmi Handler raw

sub start:
  text screen
  set sound table SoundTable areas 2
  screen on
  play sound 1
  start timer Beat
  do
    wait
    if joypad(1).left then Held = Held + 1
    if joypad(1).left.pressed then Presses = Presses + 1
    if timer Beat then Beats = Beats + 1
    Loops = Loops + 1
  loop
end sub

sub Handler:
  asm {
    push af
    in a,(VDP_CTRL_PORT)
    ld (NMI_FLAG),a            ; lets 'wait' see the frame
    push bc
    push de
    push hl
    push ix
    push iy
  }
  service vblank
  asm {
    pop iy
    pop ix
    pop hl
    pop de
    pop bc
    pop af
  }
end sub

asm {
SoundTable:
    dw Tone1,$702B
Tone1:
    db $40,$60,$30,100,$50
}
`;

const refuse = (name, source, pattern) => expectRefused(temp.dir, name, header("X") + source, pattern);
const rawHandler = "sub Handler:\n  asm {\n    push af\n    in a,(VDP_CTRL_PORT)\n    pop af\n  }\nend sub\n";

try {
  let rawCycles;
  let generatedCycles;
  let rawBytes;
  let generatedBytes;
  for (const profile of PROFILES) {
    const raw = build(temp.dir, "minimal", minimal, { profile });
    assert.match(raw.asm, /jp AMY_UPROC_Handler ; NMI vector: on nmi Handler raw/, `${profile}: the vector jumps to the sub`);
    assert.doesNotMatch(raw.asm, /^Nmi:/m, `${profile}: no generated handler`);
    assert.doesNotMatch(raw.asm, /NO_NMI\)/, `${profile}: no NO_NMI start-up code when nothing uses it`);
    assert.equal(raw.rom[0x21], 0xC3, `${profile}: $8021 holds a jump`);
    assert.equal(raw.rom[0x22] | (raw.rom[0x23] << 8), raw.symbols.get("AMY_UPROC_Handler"), `${profile}: ... to the handler`);
    assert.ok(raw.notes.some((note) => /on nmi Handler raw \(line 6\)/.test(note)
      && /no generated wrapper, no register saving, no VDP status read/.test(note)
      && /Automatic services now off: controller refresh, frame counter, timers, music and sound updates, VDP guard deferral, the NO_NMI gate/.test(note)),
      `${profile}: the note lists what is off: ${raw.output}`);
    const core = await boot(raw);
    try {
      runFrames(core, 100);
      const tick = peek(core, raw, "Tick");
      const loops = peek(core, raw, "Loops");
      assert.ok(tick >= 95, `${profile}: handler ran every frame (${tick})`);
      assert.ok(Math.abs(tick - loops) <= 1, `${profile}: halt resumes once per handler return (${loops} loops, ${tick} ticks)`);
      if (profile === "balanced") {
        rawCycles = cyclesForCall(core, raw, "AMY_UPROC_Handler");
        rawBytes = raw.rom.length;
      }
    } finally {
      core.destroy();
    }
  }
  {
    const wrapped = build(temp.dir, "generated", generated);
    const core = await boot(wrapped);
    try {
      runFrames(core, 20);
      generatedCycles = cyclesForCall(core, wrapped, "Nmi");
      generatedBytes = wrapped.rom.length;
    } finally {
      core.destroy();
    }
  }
  assert.ok(rawCycles < generatedCycles / 4, `raw handler ${rawCycles} cycles against ${generatedCycles} through the generated wrapper`);

  // Services called by the handler.
  let servicedCycles;
  for (const profile of PROFILES) {
    const built = build(temp.dir, "serviced", serviced, { profile });
    assert.doesNotMatch(built.asm, /^Nmi:/m, `${profile}: no generated handler`);
    assert.doesNotMatch(built.asm, /AMY_WAIT_FRAMES_WITH_PRESSED/, `${profile}: edges are latched by the poll, not by wait`);
    assert.ok(built.notes.some((note) => /This program runs them itself: sound and music by 'service vblank'; timers by 'service vblank'; controllers by 'service vblank' \(which also latches \.pressed\/\.released\)/.test(note)),
      `${profile}: the note says which statement covers which service: ${built.output}`);
    assert.ok(built.notes.some((note) => /wait works only because your handler stores into NMI_FLAG/.test(note)), `${profile}: wait caveat`);
    const core = await boot(built);
    try {
      runFrames(core, 10);
      core.setControllerMask(0, INPUT.LEFT);
      const rms = audioRms(core, 50);
      runFrames(core, 50);
      assert.ok(rms > 300, `${profile}: sound plays from the owned handler (rms ${rms.toFixed(0)})`);
      assert.ok(peek(core, built, "Loops") >= 100, `${profile}: wait paces the loop (${peek(core, built, "Loops")})`);
      assert.ok(peek(core, built, "Held") >= 95, `${profile}: controllers refreshed`);
      assert.equal(peek(core, built, "Presses"), 1, `${profile}: exactly one press edge`);
      assert.ok(peek(core, built, "Beats") >= 9, `${profile}: timer advanced (${peek(core, built, "Beats")})`);
      if (profile === "balanced") servicedCycles = cyclesForCall(core, built, "AMY_UPROC_Handler");
    } finally {
      core.destroy();
    }
  }

  // Combinations that cannot work.
  refuse("no-raw-word", "on nmi Handler\nsub start:\nend sub\n" + rawHandler, /Line 3: Expected 'on nmi SubName raw'/);
  refuse("with-vblank", "on nmi Handler raw\non vblank Tick\nsub start:\nend sub\nsub Tick:\nend sub\n" + rawHandler,
    /on nmi Handler raw cannot be combined with 'on vblank Tick'/);
  refuse("missing", "on nmi Nowhere raw\nsub start:\nend sub\n", /'Nowhere' was not found as a parameterless sub/);
  refuse("locals", "on nmi Handler raw\nsub start:\nend sub\nsub Handler:\n  u8 Local = 1\n  asm {\n    push af\n    in a,(VDP_CTRL_PORT)\n    pop af\n  }\nend sub\n",
    /the handler cannot declare local variables/);
  refuse("timer", "timer T every 5 ticks\non nmi Handler raw\nsub start:\n  start timer T\nend sub\n" + rawHandler,
    /timers advance only in the generated frame handler.*Run 'service vblank' once per frame/);
  refuse("sound", "on nmi Handler raw\nsub start:\n  play sound 1\nend sub\n" + rawHandler,
    /sound and music are played by the generated frame handler.*Run 'service sound'/);
  refuse("joypad", "u8 A = 0\non nmi Handler raw\nsub start:\n  if joypad(1).fire then A = 1\nend sub\n" + rawHandler,
    /joypad\(\), keypad\(\) and the input waits read values that only the generated frame handler refreshed. Run 'poll controllers'/);
  refuse("wait", "on nmi Handler raw\nsub start:\n  text screen\n  screen on\n  wait\nend sub\n" + rawHandler,
    /Line 7: 'wait' sees a new frame through NMI_FLAG.*or use 'halt'/);
  refuse("blocking", "on nmi Handler raw\nsub start:\n  text screen\n  screen on\n  poll controllers\n  wait fire\nend sub\n" + rawHandler,
    /Line 8: 'wait fire' waits for input inside one statement, so the controllers must be polled from the NMI handler/);
  refuse("frame", "u16 F = 0\non nmi Handler raw\nsub start:\n  F = frame\nend sub\n" + rawHandler,
    /the frame counter advances only in the generated frame handler/);

  console.log(`raw handler (acknowledge + one counter): ${rawCycles} cycles per frame, ROM ${rawBytes} bytes; same work as an 'on vblank' hook: ${generatedCycles} cycles, ROM ${generatedBytes} bytes`);
  console.log(`raw handler calling 'service vblank' (sound, timer, one pad): ${servicedCycles} cycles per frame`);
  console.log("on nmi raw: PASS");
} finally {
  temp.cleanup();
}
