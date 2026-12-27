#!/usr/bin/env node
// Text statements that set a VRAM address and had no protection at cd3b01a: an NMI accepted
// between the two address bytes sent the data somewhere else (for `print at 1,1,"HI"` into the
// pattern table at $0158). 17 to 25 consecutive cycle offsets each.
// Each statement is moved one CPU cycle at a time across the VBlank; VRAM and the VDP registers
// must end up exactly as in an undisturbed run, and the undisturbed run must be right.
import assert from "node:assert/strict";
import { sweepStatement, reportSweep } from "./nmi-race-support.mjs";

const HI = [0x48, 0x49];
const writingHook = {
  decl: "on vblank Tick",
  subs: "sub Tick:\n  put char $58 at 2,2\nend sub",
  stmt: 'print at 1,1, "HI"',
  expectVram: [[0x1821, HI], [0x1842, [0x58]]]
};
const cases = [
  { name: "print at (literal)", stmt: 'print at 1,1, "HI"', expectVram: [[0x1821, HI]] },
  { ...writingHook, name: "print with VRAM-writing VBlank hook (Off)", opt: "off" },
  { ...writingHook, name: "print with VRAM-writing VBlank hook (Balanced)", opt: "balanced" },
  { name: "print at (u8 value)", decl: "u8 V = 42", stmt: "print V at 1,1", expectVram: [[0x1821, [0x30, 0x34, 0x32]]] },
  { name: "put count", stmt: "put Two count 2 at 1,1", expectVram: [[0x1821, HI]] },
  { name: "put frame", stmt: "put Two frame size 2,1 at 3,2", expectVram: [[0x1843, HI]] },
  { name: "fill row", stmt: "fill row 1 from 1 count 2 with $48", expectVram: [[0x1821, [0x48, 0x48]]] }
];

let runs = 0;
for (const spec of cases) {
  const result = await sweepStatement({ ...spec, name: spec.name.replace(/[^a-z0-9]+/gi, "-") });
  console.log(reportSweep(result));
  assert.equal(result.corrupted, 0, `${spec.name}: ${result.corrupted} of ${result.runs} runs corrupted\n${result.examples.join("\n")}`);
  assert.ok(result.runs >= 108, `${spec.name}: only ${result.runs} runs`);
  runs += result.runs;
}
console.log(`VRAM text statement NMI race: PASS (${cases.length} statements, ${runs} runs, every cycle offset across the VBlank)`);
