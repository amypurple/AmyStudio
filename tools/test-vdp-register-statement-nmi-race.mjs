#!/usr/bin/env node
// `vdp register N = Value` (the OS7 form, without `direct`) where the VBlank NMI may be enabled.
// OS7 WRITE_REGISTER sends two control-port bytes; a handler that reads the VDP status between
// them loses the write. The statement therefore goes through the guarded writer there, keeps the
// OS7 copies of registers 0 and 1 itself, and stays the plain 6-byte OS7 call where the interrupt
// is known to be off. `direct` is two bare port writes by contract and is not guarded: its window
// is measured here and reported, not asserted away.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sweepStatement, reportSweep, compileAmy, loadSymbols, bootRom, runTo } from "./nmi-race-support.mjs";

const follow = "\nput char 72 at 1,1";   // exposes a control byte left in the latch by a lost write
const copies = (r0, r1) => (core) => {
  const [a, b] = core.readRam(0x73C3, 2);
  return a === r0 && b === r1 ? null : `OS7 register copies are $${a.toString(16)},$${b.toString(16)} (expected $${r0.toString(16)},$${r1.toString(16)})`;
};
const cases = [
  { name: "register 7 constant", stmt: "vdp register 7 = $F4" },
  { name: "register 7 variable", decl: "u8 V = $F5", stmt: "vdp register 7 = V" },
  { name: "register 7 beside backdrop", pre: "backdrop 3", stmt: "vdp register 7 = $F4" },
  { name: "register 0", stmt: `vdp register 0 = 0${follow}`, check: copies(0x00, 0xE2) },
  { name: "register 1, interrupt stays on", stmt: `vdp register 1 = $E2${follow}`, check: copies(0x00, 0xE2) },
  { name: "register 1, interrupt turned off", stmt: `vdp register 1 = $C0${follow}`, check: copies(0x00, 0xC0) },
  { name: "register 1 from a variable", decl: "u8 V = $E2", stmt: `vdp register 1 = V${follow}`, check: copies(0x00, 0xE2) }
];

let runs = 0;
for (const spec of cases) {
  const result = await sweepStatement({ ...spec, name: spec.name.replace(/[^a-z0-9]+/gi, "-") });
  console.log(reportSweep(result));
  assert.equal(result.corrupted, 0, `${spec.name}: ${result.corrupted} of ${result.runs} runs corrupted\n${result.examples.join("\n")}`);
  assert.ok(result.runs >= 108, `${spec.name}: only ${result.runs} runs`);
  runs += result.runs;
}

// `direct`: the programmer's responsibility. The window exists and is reported.
const direct = await sweepStatement({ name: "register-7-direct", stmt: `vdp register 7 = $F4 direct${follow}` });
console.log(`${reportSweep(direct).split("\n")[0]} (direct is not guarded, by contract)`);
assert.ok(direct.corrupted > 0, "vdp register ... direct was expected to stay two bare port writes; if it is now guarded, update the reference");

const temp = mkdtempSync(join(tmpdir(), "amy-vdpreg-"));
try {
  const build = (name, text, extraArgs = []) => {
    writeFileSync(join(temp, `${name}.alexis`), text);
    compileAmy(join(temp, `${name}.alexis`), join(temp, `${name}.rom`), join(temp, `${name}.sym`), { extraArgs: ["--asm", join(temp, `${name}.asm`), ...extraArgs] });
    return { asm: readFileSync(join(temp, `${name}.asm`), "utf8"), rom: new Uint8Array(readFileSync(join(temp, `${name}.rom`))), symbols: loadSymbols(join(temp, `${name}.sym`)) };
  };
  const userCode = (asm) => asm.slice(asm.indexOf("; --- User code ---") >= 0 ? asm.indexOf("; --- User code ---") : 0);

  // Interrupt known off (start-up code, nmi off batch): the plain OS7 call.
  const off = build("off", `text screen
vdp register 7 = $F4
screen on
Again:
wait
nmi off
vdp register 7 = $F5
nmi on
goto Again
`);
  // (The guard itself is linked here for `nmi off`, which runs with the interrupt on.)
  const startupOnly = build("startup", "text screen\nvdp register 7 = $F4\nscreen on\nAgain:\ngoto Again\n");
  assert.doesNotMatch(startupOnly.asm, /AMY_VDP_WRITE_REG|AMY_RELEASE_VDP_GUARD|\$701F/, "start-up code only: no guard code may be linked");
  assert.equal((off.asm.match(/ld bc,\$07F[45]\s+call WRITE_REGISTER/g) || []).length, 2, "interrupt known off: both writes must be the plain OS7 call");

  // Interrupt possibly on: guarded writer.
  const on = build("on", `text screen
screen on
Again:
wait
vdp register 7 = $F4
goto Again
`);
  assert.match(on.asm, /ld bc,\$07F4\s+call AMY_VDP_WRITE_REG/, "interrupt possibly on: the guarded writer");

  // A register 1 write that turns the interrupt on ends an explicit `nmi off` batch.
  const batch = build("batch", `text screen
screen on
Again:
wait
nmi off
vdp register 1 = $E0
print at 1,1, "HI"
goto Again
`);
  assert.match(batch.asm, /AMY_PUT_CHAR_AT|AMY_VRAM_WRITE|AMY_PUT_AT_NMI|\$701F/, "after 'vdp register 1' turned the interrupt on, print must be guarded again");

  // Turning the interrupt on through register 1 where the compiler cannot know its state: a
  // VBlank that became pending while it was off is delivered at once, with its on vblank hook.
  const pending = build("pending", `u8 Ticks = 0
u16 N = 0
on vblank Tick
text screen
screen on
Again:
wait
nmi off
Ticks = 0
for N = 0 to 6000
next
TurnOn
asm {
PendG1:
}
goto Again

sub TurnOn:
  vdp register 1 = $E0
end sub

sub Tick:
  Ticks += 1
end sub
`);
  const core = await bootRom(pending.rom);
  try {
    for (let pass = 0; pass < 3; pass += 1) {
      assert.ok(runTo(core, pending.symbols.PendG1, 60), "pending VBlank: PendG1 not reached");
      assert.equal(core.readRam(pending.symbols.AMY_UVAR_Ticks, 1)[0], 1, "pending VBlank: the hook did not run right after register 1 turned the interrupt on");
    }
  } finally {
    core.destroy();
  }

  // Owned NMI handler that never reads the marker: nothing is compiled with it.
  const rawSource = (handlerBody) => `u8 V = 0
on nmi Mine raw
text screen
screen on
Again:
asm {
    halt
}
V = V + 1
print at 2,2, "HI"
fill row 4 from 1 count 2 with $48
vdp register 7 = $F4
backdrop 4
goto Again

sub Mine:
  asm {
${handlerBody}
  }
end sub
`;
  const unread = build("unread", rawSource("    push af\n    in a,(VDP_CTRL_PORT)\n    pop af"));
  assert.doesNotMatch(unread.asm, /\$701F|AMY_VDP_WRITE_REG|AMY_RELEASE_VDP_GUARD|AMY_VRAM_SET_WRITE_ADDR/, "owned handler without a marker reader: no marker code may be emitted or linked");
  const read = build("read", rawSource("    push af\n    ld a,($701F)\n    cp $A5\n    jr nz,MineRead\n    ld a,1\n    ld (VDP_GUARD_PENDING),a\n    pop af\n    ret\nMineRead:\n    in a,(VDP_CTRL_PORT)\n    pop af"));
  assert.match(read.asm, /call AMY_VDP_WRITE_REG/, "owned handler that reads the marker: register statements stay guarded");
  assert.match(read.asm, /AMY_RELEASE_VDP_GUARD:/, "owned handler that reads the marker: release routine linked");
  assert.doesNotMatch(read.asm.match(/AMY_RELEASE_VDP_GUARD:[\s\S]*?\n\s*\n/)[0], /jp Nmi\b/, "owned handler: the release routine acknowledges, it cannot enter a generated handler");
  // That protocol works: 600 frames, the program keeps running and every frame is acknowledged.
  const rawCore = await bootRom(read.rom);
  try {
    for (let frame = 0; frame < 60; frame += 1) rawCore.runFrame();
    const before = rawCore.readRam(read.symbols.AMY_UVAR_V, 1)[0];
    for (let frame = 0; frame < 100; frame += 1) rawCore.runFrame();
    const after = rawCore.readRam(read.symbols.AMY_UVAR_V, 1)[0];
    assert.equal((after - before) & 0xFF, 100, "owned handler honouring the marker: the main loop must advance once per frame");
    assert.equal(rawCore.getVdpRegisters()[7], 4, "owned handler honouring the marker: register 7 must hold the backdrop");
  } finally {
    rawCore.destroy();
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`vdp register statement NMI race: PASS (${cases.length} guarded cases, ${runs} runs, every cycle offset across the VBlank; direct: ${direct.corrupted} of ${direct.runs} corrupted, as documented)`);
