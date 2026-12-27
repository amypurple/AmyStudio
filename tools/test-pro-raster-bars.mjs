#!/usr/bin/env node
// The machine-level demonstration (studio/examples-src/pro-raster-bars.alexis):
// one backdrop write per scanline, cycle-exact, with OS7 music and the
// joystick still served. Measured with the emulator clock, NTSC.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PROFILES, INPUT, root, requireBios, makeTemp, build, boot, runFrames, peek, addressOf, audioRms
} from "./machine-test-support.mjs";

if (!requireBios("pro raster bars")) process.exit(0);
const temp = makeTemp("amy-raster-bars");
const source = readFileSync(join(root, "studio/examples-src/pro-raster-bars.alexis"), "utf8");
const LINES = 160;
const CYCLES_PER_LINE = 228;
const NTSC_FRAME = 59736;

// Single-steps `frames` frames and records when the line loop writes.
function trace(core, built, frames) {
  const handler = addressOf(built, "OnVbl");
  const lineWrite = built.symbols.get("BarsLine");
  core.setExecuteBreakpoint(handler);
  while (!core.runFrame().breakpointHit) { /* run to the next NMI */ }
  core.clearAllBreakpoints();
  const result = { first: [], spacing: new Set(), perFrame: [], between: [] };
  let entry = core.getMasterClockCycles();
  let last = null;
  let count = 0;
  let seen = 0;
  core.stepInstruction();
  while (seen < frames) {
    const pc = core.getPc();
    const now = core.getMasterClockCycles();
    if (pc === handler) {
      result.perFrame.push(count);
      result.between.push(Number(now - entry));
      entry = now;
      last = null;
      count = 0;
      seen += 1;
    } else if (pc === lineWrite) {
      if (last === null) result.first.push(Number(now - entry));
      else result.spacing.add(Number(now - last));
      last = now;
      count += 1;
    }
    core.stepInstruction();
  }
  return result;
}

try {
  let report;
  for (const profile of PROFILES) {
    const built = build(temp.dir, "bars", source, { profile });
    assert.doesNotMatch(built.asm, /^Nmi:/m, `${profile}: no generated handler`);
    const core = await boot(built);
    try {
      runFrames(core, 30);
      const rms = audioRms(core, 60);
      assert.ok(rms > 300, `${profile}: music plays from 'service sound' (rms ${rms.toFixed(0)})`);
      const timing = trace(core, built, profile === "balanced" ? 24 : 6);
      assert.ok(timing.perFrame.every((count) => count === LINES), `${profile}: ${LINES} line writes in every frame: ${timing.perFrame.join(",")}`);
      assert.deepEqual([...timing.spacing], [CYCLES_PER_LINE], `${profile}: every line write is ${CYCLES_PER_LINE} cycles after the previous one`);
      assert.equal(Math.max(...timing.first) - Math.min(...timing.first), 0, `${profile}: the first write is at a fixed distance from the handler entry: ${timing.first.join(",")}`);
      // 70 blank lines after VBlank starts, minus the 25 cycles between the interrupt and the render point of a line:
      // the first write must fall in the last blank line or before the render point of line 0.
      const offset = timing.first[0];
      assert.ok(offset > 69 * CYCLES_PER_LINE - 25 && offset < 70 * CYCLES_PER_LINE - 25 - 8,
        `${profile}: first write ${offset} cycles after the handler entry, inside the window before line 0 is drawn`);
      assert.ok(timing.between.every((cycles) => Math.abs(cycles - NTSC_FRAME) <= 8), `${profile}: handler entries one NTSC frame apart, within the HALT step: ${timing.between.join(",")}`);
      // Controllers are polled by the program: UP raises the speed, once per press.
      const before = peek(core, built, "Speed");
      core.setControllerMask(0, INPUT.UP);
      runFrames(core, 10);
      core.setControllerMask(0, 0);
      runFrames(core, 4);
      assert.equal(peek(core, built, "Speed"), before + 1, `${profile}: one press, one step`);
      if (profile === "balanced") report = { offset, between: timing.between, bytes: built.rom.length };
    } finally {
      core.destroy();
    }
  }
  console.log(`raster bars: ${LINES} writes per frame, ${CYCLES_PER_LINE} cycles apart, first write ${report.offset} cycles after the handler entry in every frame; handler entries ${Math.min(...report.between)}..${Math.max(...report.between)} cycles apart; ROM ${report.bytes} bytes`);
  console.log("pro raster bars: PASS");
} finally {
  temp.cleanup();
}
