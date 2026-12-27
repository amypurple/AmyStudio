#!/usr/bin/env node
// `controllers manual` + `poll controllers`, and what happens to joypad()
// when nothing can refresh it.
import assert from "node:assert/strict";
import {
  PROFILES, INPUT, requireBios, makeTemp, build, compile, expectRefused, boot, runFrames, peek,
  cyclesForCall
} from "./machine-test-support.mjs";

if (!requireBios("controllers manual / poll")) process.exit(0);
const temp = makeTemp("amy-controllers-manual");

const header = (name) => `project "${name}"\nmemory "colecovision_legacy_sdcc"\n`;
const body = `
u8 Held = 0
u8 Presses = 0
u8 Loops = 0

sub start:
  text screen
  screen on
  do
    wait
    POLL
    if joypad(1).left then Held = Held + 1
    if joypad(1).left.pressed then Presses = Presses + 1
    Loops = Loops + 1
  loop
end sub
`;
// Default: the frame handler polls and decodes every frame.
const automatic = header("AUTO") + body.replace("    POLL\n", "");
// Manual: the handler does not; the program polls when it chooses.
const manual = header("MANUAL") + "controllers manual\n" + body.replace("POLL", "poll controllers");
// Both pads and the keypad: the general decoder.
const manualGeneral = header("MANUAL GENERAL") + "controllers manual\n" + `
u8 Held = 0
u8 Key = 0
u8 Loops = 0
sub start:
  text screen
  screen on
  do
    wait
    poll controllers
    if joypad(2).fire then Held = Held + 1
    Key = keypad(1)
    Loops = Loops + 1
  loop
end sub
`;
// NMI never on, automatic mode, on-demand poll: the "raster split" case of the audit.
const nmiOffPolled = header("NMI OFF POLLED") + `
u8 Held = 0
u8 Loops = 0
sub start:
  text screen
  screen on no nmi
  do
    wait
    poll controllers
    if joypad(1).fire then Held = Held + 1
    Loops = Loops + 1
  loop
end sub
`;
const nmiOffStale = nmiOffPolled.replace("    poll controllers\n", "");

async function measure(built, mask, { frames = 120, nmi = true } = {}) {
  const core = await boot(built);
  try {
    runFrames(core, 20);
    core.setControllerMask(0, mask);
    core.setControllerMask(1, mask);
    runFrames(core, frames);
    return {
      held: peek(core, built, "Held"),
      presses: built.symbols.has("AMY_UVAR_Presses") ? peek(core, built, "Presses") : null,
      loops: peek(core, built, "Loops"),
      nmi: nmi && built.symbols.has("Nmi") ? cyclesForCall(core, built, "Nmi") : null
    };
  } finally {
    core.destroy();
  }
}

try {
  let autoNmi;
  let manualNmi;
  let pollCycles;
  let autoBytes;
  let manualBytes;
  for (const profile of PROFILES) {
    const auto = build(temp.dir, "auto", automatic, { profile });
    const man = build(temp.dir, "manual", manual, { profile });
    assert.match(auto.asm, /Nmi:[\s\S]*?DECODE_CONTROLLER[\s\S]*?\n\s*ret\b/, `${profile}: the default handler decodes the controller`);
    const manualHandler = man.asm.slice(man.asm.indexOf("\nNmi:"), man.asm.indexOf("AMY_POLL_CONTROLLERS:"));
    assert.doesNotMatch(manualHandler, /CONTROLLER|JOYPAD/, `${profile}: with controllers manual the handler touches no controller`);
    assert.match(man.asm, /AMY_POLL_CONTROLLERS:[\s\S]*?JOYPAD_PRESSED_1[\s\S]*?\n\s*ret\b/, `${profile}: the poll latches the edges itself`);
    assert.doesNotMatch(man.asm, /AMY_WAIT_FRAMES_WITH_PRESSED/, `${profile}: wait does not latch edges a second time`);
    assert.ok(man.notes.some((note) => /controllers manual: the frame handler no longer polls/.test(note)), `${profile}: note printed`);

    const a = await measure(auto, INPUT.LEFT);
    const m = await measure(man, INPUT.LEFT);
    assert.ok(a.held >= 100 && m.held >= 100, `${profile}: both see the held direction (auto ${a.held}, manual ${m.held})`);
    assert.equal(a.presses, 1, `${profile}: automatic mode sees one press edge`);
    assert.equal(m.presses, 1, `${profile}: manual mode sees one press edge`);
    assert.ok(m.nmi < a.nmi, `${profile}: the manual handler is shorter (${m.nmi} against ${a.nmi})`);
    if (profile === "balanced") {
      autoNmi = a.nmi;
      manualNmi = m.nmi;
      autoBytes = auto.rom.length;
      manualBytes = man.rom.length;
      const core = await boot(man);
      try {
        runFrames(core, 20);
        pollCycles = cyclesForCall(core, man, "AMY_POLL_CONTROLLERS");
      } finally {
        core.destroy();
      }
    }
  }

  const general = build(temp.dir, "general", manualGeneral);
  assert.match(general.asm, /AMY_POLL_CONTROLLERS:\s+call UPDATE_CONTROLLERS[\s\S]*?call AMY_DECODE_CONTROLLERS/, "general decoder used for pad 2 + keypad");
  const generalCore = await boot(general);
  let generalPoll;
  try {
    runFrames(generalCore, 20);
    generalCore.setControllerMask(1, INPUT.FIRE_LEFT);
    generalCore.setControllerMask(0, INPUT.KEYPAD_5);
    runFrames(generalCore, 60);
    assert.ok(peek(generalCore, general, "Held") >= 50, "pad 2 fire seen through the on-demand poll");
    assert.equal(peek(generalCore, general, "Key"), 5, "keypad 1 decoded through the on-demand poll");
    generalPoll = cyclesForCall(generalCore, general, "AMY_POLL_CONTROLLERS");
  } finally {
    generalCore.destroy();
  }

  // NMI never enabled. Without a poll the read is stale, and the compiler now says so.
  const stale = build(temp.dir, "stale", nmiOffStale);
  // (Reported in the beginner voice, code B210; the machine wording is the diagnostic's detail.)
  assert.ok(stale.output.split(/\r?\n/).some((line) => /^HINT line 11: .*it will never change.*\[B210\]/.test(line)),
    `stale read must be reported with its line: ${stale.output}`);
  const staleRun = await measure(stale, INPUT.FIRE_LEFT, { nmi: false });
  assert.equal(staleRun.held, 0, "documented behaviour: with NMI off and no poll, joypad() does not change");
  const polled = build(temp.dir, "polled", nmiOffPolled);
  assert.equal(polled.warnings.length, 0, `no warning once the program polls: ${polled.output}`);
  assert.equal(polled.notes.length, 0, `no note when the interrupt is not on at the poll: ${polled.output}`);
  const polledRun = await measure(polled, INPUT.FIRE_LEFT, { nmi: false });
  assert.ok(polledRun.held >= 100, `poll controllers makes joypad() work with NMI off (${polledRun.held})`);

  // Refusals.
  expectRefused(temp.dir, "no-poll", header("X") + "controllers manual\nu8 A = 0\nsub start:\n  text screen\n  screen on\n  do\n    wait\n    if joypad(1).fire then A = 1\n  loop\nend sub\n",
    /controllers manual: nothing in this program polls the controllers/);
  expectRefused(temp.dir, "blocking", header("X") + "controllers manual\nsub start:\n  text screen\n  screen on\n  poll controllers\n  wait fire\n  loop forever\nend sub\n",
    /Line 8: 'wait fire' waits for input inside one statement/);
  expectRefused(temp.dir, "nested", header("X") + "sub start:\n  controllers manual\nend sub\n",
    /whole-program declaration and must be written at top level/);
  // A blocking wait is accepted when a frame hook polls.
  const hooked = build(temp.dir, "hooked", header("HOOKED") + "controllers manual\non vblank Pads\nu8 Done = 0\nsub start:\n  text screen\n  screen on\n  wait fire\n  Done = 1\n  loop forever\nend sub\nsub Pads:\n  poll controllers\nend sub\n");
  const hookedCore = await boot(hooked);
  try {
    runFrames(hookedCore, 30);
    assert.equal(peek(hookedCore, hooked, "Done"), 0, "wait fire is waiting");
    hookedCore.setControllerMask(0, INPUT.FIRE_LEFT);
    runFrames(hookedCore, 30);
    assert.equal(peek(hookedCore, hooked, "Done"), 1, "wait fire returns when the hook polls");
  } finally {
    hookedCore.destroy();
  }
  // Note when a poll duplicates the handler's work with the interrupt on.
  const doubled = compile(temp.dir, "doubled", header("DOUBLED") + "u8 A = 0\nsub start:\n  text screen\n  screen on\n  poll controllers\n  if joypad(1).fire then A = 1\n  loop forever\nend sub\n");
  assert.equal(doubled.status, 0, doubled.output);
  assert.ok(doubled.notes.some((note) => /line 7: 'poll controllers' runs work that the frame handler also does/.test(note)), doubled.output);

  console.log(`controllers: handler ${autoNmi} cycles/frame automatic, ${manualNmi} manual; poll controllers ${pollCycles} cycles (one pad, one segment), ${generalPoll} cycles (general decoder)`);
  console.log(`controllers: ROM ${autoBytes} bytes automatic, ${manualBytes} bytes manual (same program)`);
  console.log("controllers manual and poll: PASS");
} finally {
  temp.cleanup();
}
