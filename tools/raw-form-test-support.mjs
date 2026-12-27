// Shared helpers for the raw-form tests: build an Amy source with tools/amyc.mjs, run it in the
// GearColeco test core (real OS7 BIOS, NTSC forced, accurate VDP timing on) and measure CPU
// cycles and dropped VRAM accesses between two labels.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

export const root = resolve(import.meta.dirname, "..");
export const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
export const PROFILES = ["off", "safe", "balanced", "aggressive", "experimental"];

export function requireBios(testName) {
  if (existsSync(biosPath)) return true;
  console.log(`SKIP ${testName}: set AMY_COLECO_BIOS or COLECO_BIOS.`);
  return false;
}

export function makeTemp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), `${prefix}-`));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// Runs the compiler; never throws on a failed build.
export function compile(dir, name, source, { profile = "balanced", extraArgs = [] } = {}) {
  const sourcePath = join(dir, `${name}.alexis`);
  const asmPath = join(dir, `${name}.${profile}.asm`);
  const romPath = join(dir, `${name}.${profile}.rom`);
  const symPath = join(dir, `${name}.${profile}.sym`);
  writeFileSync(sourcePath, source);
  const run = spawnSync(process.execPath, [
    "tools/amyc.mjs", sourcePath, "--asm", asmPath, "--rom", romPath, "--symbols", symPath, "--opt", profile, ...extraArgs
  ], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const output = `${run.stdout || ""}${run.stderr || ""}`;
  const ok = run.status === 0;
  const symbols = new Map();
  if (ok) {
    for (const line of readFileSync(symPath, "utf8").split(/\r?\n/)) {
      const match = line.match(/^(\S+?):?\s+equ\s+\$([0-9A-Fa-f]+)/i);
      if (match) symbols.set(match[1], Number.parseInt(match[2], 16));
    }
  }
  return {
    status: run.status, ok, output, sourcePath, asmPath, romPath, symPath,
    warnings: output.split(/\r?\n/).filter((line) => line.startsWith("WARN ")),
    asm: ok ? readFileSync(asmPath, "utf8") : "",
    rom: ok ? new Uint8Array(readFileSync(romPath)) : null,
    symbols
  };
}

export function build(dir, name, source, options) {
  const result = compile(dir, name, source, options);
  assert.equal(result.status, 0, `${name} (${options?.profile || "balanced"}) failed to build:\n${result.output}`);
  return result;
}

export function expectRefused(dir, name, source, pattern) {
  const result = compile(dir, name, source);
  assert.notEqual(result.status, 0, `${name} should have been refused but built`);
  assert.match(result.output, pattern, `${name}: refusal message`);
  return result;
}

export function addressOf(built, symbol) {
  const address = built.symbols.get(symbol) ?? built.symbols.get(`AMY_UVAR_${symbol}`) ?? built.symbols.get(`AMY_UPROC_${symbol}`);
  assert.ok(Number.isInteger(address), `missing symbol ${symbol}`);
  return address;
}

export async function boot(built, { seed = 0x5241, accurate = true } = {}) {
  const core = await GearcolecoTestCore.create({ seed });
  core.loadBios(new Uint8Array(readFileSync(biosPath)));
  core.loadRom(built.rom, { region: GEARCOLECO_TEST_REGION.NTSC });
  assert.equal(core.getRegionName(), "NTSC", "tests force NTSC");
  core.setAccurateVdpTiming(accurate);
  return core;
}

export function runFrames(core, count) {
  for (let frame = 0; frame < count; frame += 1) core.runFrame();
}

export function runTo(core, address, maxFrames = 600) {
  core.setExecuteBreakpoint(address);
  let hit = false;
  for (let frame = 0; frame < maxFrames && !hit; frame += 1) {
    const result = core.runFrame();
    hit = result.breakpointHit && core.getPc() === address;
  }
  core.clearAllBreakpoints();
  assert.ok(hit, `execution never reached $${address.toString(16)}`);
}

// Runs from label `from` to label `to` one instruction at a time. Returns the cycles, the
// VRAM accesses the VDP model dropped on the way, and whether an interrupt arrived.
export function measure(core, built, from, to, { allowInterrupt = false } = {}) {
  if (core.getPc() !== addressOf(built, from)) runTo(core, addressOf(built, from));
  const target = addressOf(built, to);
  const droppedBefore = core.getDroppedVramAccesses();
  const start = core.getMasterClockCycles();
  let steps = 0;
  let interrupts = 0;
  while (core.getPc() !== target) {
    const step = core.stepInstruction();
    if (step.interruptType) interrupts += 1;
    assert.ok(++steps < 2000000, `${to} not reached from ${from}`);
  }
  if (!allowInterrupt) assert.equal(interrupts, 0, `an interrupt arrived between ${from} and ${to}`);
  return { cycles: Number(core.getMasterClockCycles() - start), dropped: core.getDroppedVramAccesses() - droppedBefore, interrupts };
}

// The VDP model commits a write at its next access window: let the last byte land before
// reading VRAM back.
export function settle(core) {
  for (let step = 0; step < 64; step += 1) core.stepInstruction();
}

// Cycles and dropped VRAM accesses of one whole call: from the routine's first instruction until
// its own return. Runs the program up to the next time the routine is entered.
export function measureCall(core, built, symbol) {
  runTo(core, addressOf(built, symbol));
  const entrySp = core.getSp();
  const droppedBefore = core.getDroppedVramAccesses();
  const start = core.getMasterClockCycles();
  let steps = 0;
  do {
    core.stepInstruction();
    assert.ok(++steps < 2000000, `${symbol} did not return`);
  } while (core.getSp() <= entrySp);
  return { cycles: Number(core.getMasterClockCycles() - start), dropped: core.getDroppedVramAccesses() - droppedBefore };
}

// Every VDP port access between two labels, in order: "w BE 41" (data write), "w BF 00"
// (control write), "r BE" / "r BF" (reads; BF is the status). Decoded from the instruction about
// to run, so the list does not depend on timing. Returns { trace, cycles, dropped }.
export function traceVdpPorts(core, built, from, to) {
  if (core.getPc() !== addressOf(built, from)) runTo(core, addressOf(built, from));
  const bios = readFileSync(biosPath);
  const peek = (address) => (address >= 0x8000 ? built.rom[address - 0x8000] ?? 0xFF
    : address < 0x2000 ? bios[address]
      : core.readRam(address, 1)[0]);
  const hex = (value) => value.toString(16).toUpperCase().padStart(2, "0");
  const target = addressOf(built, to);
  const trace = [];
  const droppedBefore = core.getDroppedVramAccesses();
  const start = core.getMasterClockCycles();
  let steps = 0;
  while (core.getPc() !== target) {
    const before = core.getCpuState();
    const pc = before.pc;
    const op = peek(pc);
    const op2 = peek((pc + 1) & 0xFFFF);
    const step = core.stepInstruction();
    assert.ok(!step.interruptType, `an interrupt arrived between ${from} and ${to}`);
    assert.ok(++steps < 3000000, `${to} not reached from ${from}`);
    const vdp = (port) => port === 0xBE || port === 0xBF;
    if (op === 0xD3 && vdp(op2)) trace.push(`w ${hex(op2)} ${hex(before.af >> 8)}`);
    else if (op === 0xDB && vdp(op2)) trace.push(`r ${hex(op2)}`);
    else if (op === 0xED && vdp(before.bc & 255)) {
      const port = hex(before.bc & 255);
      const moved = () => { const after = core.getCpuState(); return (((before.bc >> 8) - (after.bc >> 8)) & 255) || 256; };
      if (op2 === 0xA3 || op2 === 0xB3) { const count = moved(); for (let index = 0; index < count; index += 1) trace.push(`w ${port} ${hex(peek((before.hl + index) & 0xFFFF))}`); }
      else if (op2 === 0xA2 || op2 === 0xB2) { const count = moved(); for (let index = 0; index < count; index += 1) trace.push(`r ${port}`); }
      else if ((op2 & 0xC7) === 0x41) { const reg = (op2 >> 3) & 7; const value = [before.bc >> 8, before.bc & 255, before.de >> 8, before.de & 255, before.hl >> 8, before.hl & 255, 0, before.af >> 8][reg]; trace.push(`w ${port} ${hex(value)}`); }
      else if ((op2 & 0xC7) === 0x40) trace.push(`r ${port}`);
    }
  }
  return { trace, cycles: Number(core.getMasterClockCycles() - start), dropped: core.getDroppedVramAccesses() - droppedBefore };
}

export function bytesBetween(built, from, to) {
  return addressOf(built, to) - addressOf(built, from);
}

export function vram(core, address, size) {
  return [...core.readVram(address, size)];
}

// Short digest of a VRAM range, for comparisons whose failure message must stay readable.
export function vramDigest(core, address = 0, size = 0x4000) {
  return createHash("sha256").update(core.readVram(address, size)).digest("hex").slice(0, 16);
}

// First address at which two VRAM dumps differ, as text.
export function firstVramDifference(a, b) {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return `$${index.toString(16).toUpperCase().padStart(4, "0")}: ${a[index]} against ${b[index]}`;
  }
  return "none";
}

// Raster positions for active-display runs: delay-loop turns of 30 cycles after the frame wait.
// Nine consecutive turns span 270 cycles, more than one scanline (about 228 cycles in the emulator;
// real hardware measured between 227 and 228, calibration in progress), so every phase of a line
// is visited in 30-cycle steps; all of them fall between scanlines 50 and 130 of the picture.
export const ACTIVE_DISPLAY_DELAYS = [900, 1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507, 1508];

// Runs an activeDisplay program once per delay. Returns [{ delay, cycles, dropped, core }].
export async function sweepActiveDisplay(built, inspect, delays = ACTIVE_DISPLAY_DELAYS) {
  const results = [];
  for (const delay of delays) {
    const core = await boot(built);
    runTo(core, addressOf(built, "RawDelay0"));
    core.writeRam(addressOf(built, "D"), new Uint8Array([delay & 255, delay >> 8]));
    const measured = measure(core, built, "G0", "G1");
    settle(core);
    results.push({ delay, ...measured, value: inspect ? inspect(core) : null });
    core.destroy();
  }
  return results;
}

// A program that runs `statement` between the labels G0 and G1 right after a frame wait (inside
// the vertical blank) or, with activeDisplay, after a delay loop of D turns (30 cycles each) that
// the test writes into RAM, i.e. somewhere in the picture.
export function statementProgram({ declarations = "", setup = "", statement, activeDisplay = false, screen = "text screen", after = "" }) {
  return `data Two bytes $48,$49
data Row32 bytes ${Array.from({ length: 32 }, (_, index) => 64 + index).join(",")}
data Tile8 bytes 1,2,3,4,5,6,7,8
u16 D = 1
${declarations}
${screen}
${setup}
screen on
wait
wait
${activeDisplay ? `asm {
RawDelay0:
    ld bc,(AMY_UVAR_D)
RawDelay:
    dec bc
    ld a,b
    or c
    jr nz,RawDelay
}` : ""}
asm {
G0:
}
${statement}
asm {
G1:
}
${after}
Done:
goto Done
`;
}
