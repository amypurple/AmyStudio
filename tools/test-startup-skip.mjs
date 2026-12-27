#!/usr/bin/env node
// `startup minimal` and `startup skip <steps>`: the automatic start-up work,
// each step individually or all, with the compiler stating the obligations.
import assert from "node:assert/strict";
import {
  PROFILES, requireBios, makeTemp, build, expectRefused, boot, runFrames, peek,
  addressOf, bytesBetween
} from "./machine-test-support.mjs";

if (!requireBios("startup skip")) process.exit(0);
const temp = makeTemp("amy-startup");

// Without a title screen the program selects a mode that sets its own registers.
const program = (declaration, title = "", mode = "mode 2 screen") => `${title}project "STARTUP"
memory "colecovision_legacy_sdcc"
${declaration}
u8 Cleared
u8 Zero = 0
u8 Three = 3
u8 Ready = 0

sub start:
  asm {
UserCode:
  }
  MODE
  screen on
  Ready = 1
  loop forever
end sub
`.replace("MODE", mode);

function startBlock(built) {
  const lines = built.asm.split(/\r?\n/);
  const from = lines.findIndex((line) => line.trim() === "Start:");
  const to = lines.findIndex((line, index) => index > from && line.trim() === "UserCode:");
  return lines.slice(from + 1, to).map((line) => line.trim()).filter((line) => line && !line.startsWith(";") && !/^\.?AMY_/.test(line)).join(" / ");
}

async function run(built, { prefill = 0xAA } = {}) {
  const core = await boot(built);
  try {
    // RAM as the console leaves it is not zero; make that visible.
    for (const name of ["Cleared", "Zero", "Three"]) core.writeRam(addressOf(built, name), [prefill]);
    const startCycles = core.getMasterClockCycles();
    core.setExecuteBreakpoint(addressOf(built, "UserCode"));
    let hit = false;
    for (let frame = 0; frame < 30 && !hit; frame += 1) hit = core.runFrame().breakpointHit;
    core.clearAllBreakpoints();
    assert.ok(hit, "user code reached");
    const cyclesToUser = Number(core.getMasterClockCycles() - startCycles);
    for (let frame = 0; frame < 60 && peek(core, built, "Ready") !== 1; frame += 1) core.runFrame();
    runFrames(core, 2);
    return {
      cyclesToUser,
      ready: peek(core, built, "Ready"),
      cleared: peek(core, built, "Cleared"),
      zero: peek(core, built, "Zero"),
      three: peek(core, built, "Three"),
      registers: Array.from(core.getVdpRegisters()).slice(0, 7).map((value) => value.toString(16)).join(" ")
    };
  } finally {
    core.destroy();
  }
}

try {
  let numbers;
  for (const profile of PROFILES) {
    const standard = build(temp.dir, "standard", program(""), { profile });
    const minimal = build(temp.dir, "minimal", program("startup minimal"), { profile });
    const full = startBlock(standard);
    assert.match(full, /im 1 \/ ei \/ call TURN_OFF_SOUND \/ call MODE_1 \/ xor a \/ ld hl,AMY_RAM_BASE/, `${profile}: default start-up unchanged: ${full}`);
    const lean = startBlock(minimal);
    assert.doesNotMatch(lean, /im 1|\bei\b|TURN_OFF_SOUND|MODE_1|AMY_RAM_BASE/, `${profile}: startup minimal emits none of the four steps: ${lean}`);
    assert.match(lean, /ld a,\$03 \/ ld \(\$[0-9A-F]{4}\),a/, `${profile}: a declared non-zero initial value is still applied: ${lean}`);
    assert.ok(minimal.notes.some((note) => /^NOTE line \d+: startup skips interrupts, sound, video, ram\./.test(note)
      && /OS7 enters a cartridge that has no title screen without touching the sound chip/.test(note)
      && /select a mode that sets its own registers/.test(note)
      && /program variables are not cleared/.test(note)), `${profile}: the note states each obligation: ${minimal.output}`);

    const a = await run(standard);
    const b = await run(minimal);
    for (const [name, result] of [["default", a], ["minimal", b]]) {
      assert.equal(result.ready, 1, `${profile} ${name}: program ran`);
      assert.equal(result.registers, "2 e2 6 ff 3 36 7", `${profile} ${name}: mode 2 registers, display and interrupt on`);
      assert.equal(result.three, 3, `${profile} ${name}: non-zero initial value applied`);
    }
    assert.equal(a.cleared, 0, `${profile}: default start-up clears variables`);
    assert.equal(a.zero, 0, `${profile}: default start-up clears variables`);
    assert.equal(b.cleared, 0xAA, `${profile}: with 'ram' skipped a variable keeps what was in RAM`);
    assert.equal(b.zero, 0xAA, `${profile}: ... and so does one declared '= 0', as the note says`);
    assert.ok(b.cyclesToUser < a.cyclesToUser, `${profile}: user code starts earlier`);
    if (profile === "balanced") {
      numbers = {
        defaultBytes: bytesBetween(standard, "Start", "UserCode"),
        minimalBytes: bytesBetween(minimal, "Start", "UserCode"),
        defaultCycles: a.cyclesToUser,
        minimalCycles: b.cyclesToUser,
        defaultRom: standard.rom.length,
        minimalRom: minimal.rom.length
      };
    }
  }

  // Each step on its own.
  const steps = {
    interrupts: /im 1|\bei\b/,
    sound: /TURN_OFF_SOUND/,
    video: /MODE_1/,
    ram: /AMY_RAM_BASE/
  };
  const perStep = {};
  const reference = build(temp.dir, "reference", program(""));
  for (const [step, pattern] of Object.entries(steps)) {
    const built = build(temp.dir, `skip-${step}`, program(`startup skip ${step}`));
    const block = startBlock(built);
    assert.doesNotMatch(block, pattern, `skip ${step}: step removed: ${block}`);
    for (const [other, otherPattern] of Object.entries(steps)) {
      if (other !== step) assert.match(block, otherPattern, `skip ${step}: ${other} kept: ${block}`);
    }
    const result = await run(built);
    assert.equal(result.registers, "2 e2 6 ff 3 36 7", `skip ${step}: program still works`);
    perStep[step] = {
      bytes: reference.rom.length - built.rom.length,
      cycles: (await run(reference)).cyclesToUser - result.cyclesToUser
    };
  }
  const two = build(temp.dir, "two", program("startup skip sound, video"));
  assert.doesNotMatch(startBlock(two), /TURN_OFF_SOUND|MODE_1/, "a list skips several steps");
  assert.match(startBlock(two), /im 1 \/ ei \/ xor a \/ ld hl,AMY_RAM_BASE/, "... and keeps the others");

  // With an OS7 title screen the console has already done the sound and video work.
  const titled = build(temp.dir, "titled", program("startup skip sound, video", 'cartridge "STARTUP TEST/AMY STUDIO/2026"\n'));
  assert.ok(titled.notes.some((note) => /the OS7 title screen has already silenced the sound chip/.test(note)
    && /register 1 = \$80/.test(note)), titled.output);

  // After an OS7 title screen, 'text screen' works with every step skipped: the picture has lit pixels.
  {
    const titledText = build(temp.dir, "titled-text", program("startup minimal", 'cartridge "STARTUP TEST/AMY STUDIO/2026"\n', 'text screen\n  print at 2,2, "READY"'));
    const core = await boot(titledText);
    try {
      for (let frame = 0; frame < 1200 && peek(core, titledText, "Ready") !== 1; frame += 1) core.runFrame();
      runFrames(core, 3);
      assert.equal(peek(core, titledText, "Ready"), 1, "titled program ran");
      assert.equal(String.fromCharCode(...core.readVram(0x1800 + 2 * 32 + 2, 5)), "READY", "text in the name table");
      const pattern = core.readVram(0x52 * 8, 8);
      assert.ok(pattern.some((value) => value !== 0), "the font was loaded where register 4 points");
      assert.equal(Array.from(core.getVdpRegisters()).slice(0, 7).map((value) => value.toString(16)).join(" "), "0 e2 6 80 0 36 7", "coherent mode 1 registers");
    } finally {
      core.destroy();
    }
  }
  // Without a title screen the same statement is refused: measured, it leaves a blank screen.
  expectRefused(temp.dir, "text-no-title", program("startup skip video", "", 'text screen'),
    /'text screen' cannot be used with 'startup skip video' in a cartridge that has no title screen/);
  expectRefused(temp.dir, "unknown", `project "X"\nmemory "colecovision_legacy_sdcc"\nstartup skip stack\nsub start:\nend sub\n`,
    /Line 3: unknown start-up step 'stack'; the steps that can be skipped are interrupts, sound, video and ram/);
  expectRefused(temp.dir, "spinner", `project "X"\nmemory "colecovision_legacy_sdcc"\nstartup minimal\ni8 S = 0\nsub start:\n  mode 2 screen\n  screen on\n  enable spinner\n  S = spinner(1)\nend sub\n`,
    /startup skip interrupts cannot be combined with the spinner/);
  expectRefused(temp.dir, "late", `project "X"\nmemory "colecovision_legacy_sdcc"\nsub start:\n  startup minimal\nend sub\n`,
    /whole-program declaration and must be written at top level/);

  console.log(`start-up: default ${numbers.defaultBytes} bytes and ${numbers.defaultCycles} cycles before user code; startup minimal ${numbers.minimalBytes} bytes and ${numbers.minimalCycles} cycles (ROM ${numbers.defaultRom} -> ${numbers.minimalRom})`);
  console.log(`start-up, one step skipped: ${Object.entries(perStep).map(([step, value]) => `${step} -${value.bytes} bytes / -${value.cycles} cycles`).join("; ")}`);
  console.log("startup skip: PASS");
} finally {
  temp.cleanup();
}
