#!/usr/bin/env node
// `on vblank Hook saving <registers>`: the hook with a chosen register save
// set. The default form is unchanged; this one saves only what is listed,
// plus what the handler's own services need.
import assert from "node:assert/strict";
import {
  PROFILES, INPUT, requireBios, makeTemp, build, expectRefused, boot, runFrames, peek,
  cyclesBetween, cyclesForCall, audioRms
} from "./machine-test-support.mjs";

if (!requireBios("on vblank saving")) process.exit(0);
const temp = makeTemp("amy-hook-saving");

const hookOnly = (declaration) => `
project "HOOK"
memory "colecovision_legacy_sdcc"
u8 Tick = 0
${declaration}

sub start:
  text screen
  screen on
  asm {
    ; the main program keeps live values in every register pair it owns
    ld bc,$1234
    ld de,$5678
    ld ix,$9ABC
    ld iy,$DEF0
    exx
    ld bc,$1111
    ld de,$2222
    ld hl,$3333
    exx
SpinMain:
    jr SpinMain
  }
end sub

sub Raster:
  asm {
HookEntry:
    ld hl,amy(Tick)
    inc (hl)
  }
end sub
`;

// Hook + sound + controllers: the handler adds what its services need.
const withServices = `
project "HOOK SERVICES"
memory "colecovision_legacy_sdcc"
u8 Tick = 0
u8 Held = 0
on vblank Raster saving af, hl

sub start:
  text screen
  set sound table SoundTable areas 2
  screen on
  play sound 1
  do
    wait
    if joypad(1).left then Held = Held + 1
  loop
end sub

sub Raster:
  asm {
HookEntry:
    ld hl,amy(Tick)
    inc (hl)
  }
end sub

asm {
SoundTable:
    dw Tone1,$702B
Tone1:
    db $40,$60,$30,100,$50
}
`;

function handlerText(built) {
  const start = built.asm.indexOf("\nNmi:");
  const end = built.asm.indexOf("\n\n", start);
  return built.asm.slice(start, end);
}

async function timings(built) {
  const core = await boot(built);
  try {
    runFrames(core, 10);
    const entry = cyclesBetween(core, built, "Nmi", "HookEntry");
    const whole = cyclesForCall(core, built, "Nmi");
    runFrames(core, 60);
    return { entry, whole, tick: peek(core, built, "Tick"), cpu: core.getCpuState() };
  } finally {
    core.destroy();
  }
}

try {
  const results = {};
  for (const profile of PROFILES) {
    const standard = build(temp.dir, "standard", hookOnly("on vblank Raster"), { profile });
    const lean = build(temp.dir, "lean", hookOnly("on vblank Raster saving af, hl"), { profile });
    const everything = build(temp.dir, "everything", hookOnly("on vblank Raster saving af, bc, de, hl, ix, iy, alt"), { profile });

    // Default form: the historical wrapper, byte for byte the same shape.
    assert.match(handlerText(standard), /push bc\s+push de\s+push hl\s+push ix\s+push iy\s+ex af,af'\s+push af\s+exx\s+push bc\s+push de\s+push hl\s+ld a,\(NO_NMI\)/,
      `${profile}: the default hook keeps the full save and the re-entry guard`);
    // Lean form: exactly the listed registers.
    assert.equal(handlerText(lean).replace(/\s+/g, " ").trim(),
      "Nmi: push af in a,(VDP_CTRL_PORT) push hl call AMY_UPROC_Raster pop hl pop af ret",
      `${profile}: 'saving af, hl' saves AF and HL and nothing else`);
    assert.match(lean.asm, /; amy: this handler saves AF HL\./, `${profile}: receipt in the listing`);
    assert.ok(lean.notes.some((note) => /on vblank Raster saving af, hl \(line 5\)/.test(note) && /no re-entry guard/.test(note)), `${profile}: note printed`);
    assert.match(handlerText(everything), /push bc\s+push de\s+push hl\s+push ix\s+push iy\s+ex af,af'\s+push af\s+exx\s+push bc\s+push de\s+push hl\s+call AMY_UPROC_Raster/,
      `${profile}: the full list saves both register sets`);
    assert.doesNotMatch(handlerText(everything), /NO_NMI/, `${profile}: no re-entry guard in the saving form`);

    const a = await timings(standard);
    const b = await timings(lean);
    const c = await timings(everything);
    for (const [name, run] of [["default", a], ["lean", b], ["full list", c]]) {
      assert.ok(run.tick >= 60, `${profile} ${name}: the hook ran every frame (${run.tick})`);
      // The interrupted program still sees its own registers.
      assert.equal(run.cpu.bc, 0x1234, `${profile} ${name}: BC preserved`);
      assert.equal(run.cpu.de, 0x5678, `${profile} ${name}: DE preserved`);
      assert.equal(run.cpu.ix, 0x9ABC, `${profile} ${name}: IX preserved`);
      assert.equal(run.cpu.iy, 0xDEF0, `${profile} ${name}: IY preserved`);
      assert.equal(run.cpu.bc2, 0x1111, `${profile} ${name}: BC' preserved`);
      assert.equal(run.cpu.hl2, 0x3333, `${profile} ${name}: HL' preserved`);
    }
    assert.ok(b.entry < a.entry && b.whole < a.whole, `${profile}: lean form is faster`);
    if (profile === "balanced") {
      results.standard = { ...a, bytes: standard.rom.length };
      results.lean = { ...b, bytes: lean.rom.length };
      results.everything = { ...c, bytes: everything.rom.length };
    }
  }
  assert.equal(results.standard.entry, 251, "default hook: 251 cycles from Nmi to the hook (the audit's figure)");
  assert.ok(results.lean.entry <= 60, `lean hook reaches the hook in ${results.lean.entry} cycles`);

  // With services, the handler widens the set by itself and says so.
  const services = build(temp.dir, "services", withServices);
  assert.match(services.asm, /; amy: this handler saves AF BC DE HL IX IY \(its own services need AF BC DE HL IX IY\)\./, "receipt lists what the services added");
  assert.match(handlerText(services), /ld a,\(NO_NMI\)/, "with services the NO_NMI suspension is kept");
  assert.doesNotMatch(handlerText(services), /exx|ex af,af'/, "no alternate set: neither the hook nor these services use it");
  const core = await boot(services);
  let servicesWhole;
  try {
    runFrames(core, 10);
    core.setControllerMask(0, INPUT.LEFT);
    const rms = audioRms(core, 40);
    assert.ok(rms > 300, `sound still plays (rms ${rms.toFixed(0)})`);
    assert.ok(peek(core, services, "Held") >= 30, "controllers still refreshed");
    assert.ok(peek(core, services, "Tick") >= 40, "hook still runs");
    servicesWhole = cyclesForCall(core, services, "Nmi");
  } finally {
    core.destroy();
  }
  const servicesDefault = build(temp.dir, "services-default", withServices.replace(" saving af, hl", ""));
  const defaultCore = await boot(servicesDefault);
  let servicesDefaultWhole;
  try {
    runFrames(defaultCore, 10);
    defaultCore.setControllerMask(0, INPUT.LEFT);
    runFrames(defaultCore, 40);
    servicesDefaultWhole = cyclesForCall(defaultCore, servicesDefault, "Nmi");
  } finally {
    defaultCore.destroy();
  }

  expectRefused(temp.dir, "bad-register", `project "X"\nmemory "colecovision_legacy_sdcc"\non vblank T saving af, sp\nsub start:\nend sub\nsub T:\nend sub\n`,
    /Line 3: on vblank T saving: unknown register 'sp' in the saving list; use af, bc, de, hl, ix, iy or alt/);
  expectRefused(temp.dir, "missing-sub", `project "X"\nmemory "colecovision_legacy_sdcc"\non vblank Nowhere saving af\nsub start:\nend sub\n`,
    /hook target 'Nowhere' was not found/);

  const row = (name, r) => `${name}: ${r.entry} cycles to the hook, ${r.whole} per frame, ROM ${r.bytes} bytes`;
  console.log(`hook only. ${row("default", results.standard)}; ${row("saving af, hl", results.lean)}; ${row("saving everything", results.everything)}`);
  console.log(`hook + sound + one pad: default ${servicesDefaultWhole} cycles per frame, 'saving af, hl' ${servicesWhole}`);
  console.log("on vblank saving: PASS");
} finally {
  temp.cleanup();
}
