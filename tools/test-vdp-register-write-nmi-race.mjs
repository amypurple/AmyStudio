#!/usr/bin/env node
// A VDP register write is two control-port bytes. If the VBlank NMI is accepted between them, the
// handler's status read resets the VDP latch: the write is lost and the second byte is taken as the
// first byte of the next VDP access. Before the repair this lost `nmi off`, `display off`,
// `screen off` and `backdrop`, and made `copy ... to vram` (through AMY_VRAM_BEGIN) land at a wrong
// address, in 25 consecutive cycle offsets each.
// Each statement is moved one CPU cycle at a time across the VBlank; VRAM and the VDP registers must
// end up exactly as in an undisturbed run.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sweepStatement, reportSweep, compileAmy, loadSymbols, bootRom, runTo } from "./nmi-race-support.mjs";

const follow = "\nput char 72 at 1,1";   // exposes a control byte left in the latch by a lost write
const cases = [
  { name: "copy to vram (AMY_VRAM_BEGIN)", stmt: "copy Two count 2 to vram.name + 33" },
  { name: "nmi off", stmt: "nmi off" },
  { name: "nmi on", stmt: `nmi on${follow}` },
  { name: "display off", stmt: "display off" },
  { name: "display on", pre: "display off", stmt: `display on${follow}` },
  { name: "screen off", stmt: "screen off" },
  { name: "screen on", stmt: `screen on${follow}` },
  { name: "backdrop", stmt: "backdrop 4" },
  { name: "sprites 8x8", stmt: `sprites 8x8${follow}` },
  { name: "set sprite pattern table", stmt: "set sprite pattern table vram.pattern" }
];

let runs = 0;
for (const spec of cases) {
  const result = await sweepStatement({ ...spec, name: spec.name.replace(/[^a-z0-9]+/gi, "-") });
  console.log(reportSweep(result));
  assert.equal(result.corrupted, 0, `${spec.name}: ${result.corrupted} of ${result.runs} runs corrupted\n${result.examples.join("\n")}`);
  assert.ok(result.runs >= 108, `${spec.name}: only ${result.runs} runs`);
  runs += result.runs;
}

// The guard must not swallow a VBlank that became pending during an `nmi off` batch: turning NMI
// back on has to deliver it at once, with its frame service (here an `on vblank` hook).
// `screen on` is compiled where the NMI state is unknown, so it takes the state-testing helper.
const temp = mkdtempSync(join(tmpdir(), "amy-nmi-pending-"));
try {
  const source = `u8 Ticks = 0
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
nmi on
asm {
PendG1:
}
wait
screen off
Ticks = 0
for N = 0 to 6000
next
screen on
asm {
PendG2:
}
goto Again

sub Tick:
  Ticks += 1
end sub
`;
  writeFileSync(join(temp, "pend.alexis"), source);
  compileAmy(join(temp, "pend.alexis"), join(temp, "pend.rom"), join(temp, "pend.sym"));
  const symbols = loadSymbols(join(temp, "pend.sym"));
  const core = await bootRom(new Uint8Array(readFileSync(join(temp, "pend.rom"))));
  try {
    for (const label of ["PendG1", "PendG2", "PendG1", "PendG2"]) {
      assert.ok(runTo(core, symbols[label], 60), `pending VBlank: ${label} not reached`);
      assert.equal(core.readRam(symbols.AMY_UVAR_Ticks, 1)[0], 1, `pending VBlank: the frame service did not run right after NMI was re-enabled (${label})`);
    }
  } finally {
    core.destroy();
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("pending VBlank after nmi on / screen on: delivered with its frame service");
console.log(`VDP register write NMI race: PASS (${cases.length} statements, ${runs} runs, every cycle offset across the VBlank)`);
