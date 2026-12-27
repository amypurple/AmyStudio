// Shared helpers for the machine-level ("pro floor") tests: build an Amy
// source with tools/amyc.mjs, run it in the GearColeco test core with the real
// OS7 BIOS and NTSC forced, and measure CPU cycles with the emulator's clock.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  GearcolecoTestCore,
  GEARCOLECO_TEST_INPUT,
  GEARCOLECO_TEST_REGION
} from "../studio/core/gearcolecoTestCore.js";

export const root = resolve(import.meta.dirname, "..");
export const biosPath = process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS || join(root, "studio/bios/colecovision.rom");
export const INPUT = GEARCOLECO_TEST_INPUT;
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

// Runs the compiler. Returns { status, output, asm, rom, symbols } and never throws on a failed build.
export function compile(dir, name, source, { profile = "balanced" } = {}) {
  const sourcePath = join(dir, `${name}.alexis`);
  const asmPath = join(dir, `${name}.${profile}.asm`);
  const romPath = join(dir, `${name}.${profile}.rom`);
  const symPath = join(dir, `${name}.${profile}.sym`);
  writeFileSync(sourcePath, source);
  const run = spawnSync(process.execPath, [
    "tools/amyc.mjs", sourcePath, "--asm", asmPath, "--rom", romPath, "--symbols", symPath, "--opt", profile
  ], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const output = `${run.stdout || ""}${run.stderr || ""}`;
  const ok = run.status === 0;
  const symbols = new Map();
  if (ok) {
    for (const line of readFileSync(symPath, "utf8").split(/\r?\n/)) {
      const match = line.match(/^(\S+):\s+equ\s+\$([0-9A-Fa-f]+)/i);
      if (match) symbols.set(match[1], Number.parseInt(match[2], 16));
    }
  }
  return {
    status: run.status,
    ok,
    output,
    notes: output.split(/\r?\n/).filter((line) => line.startsWith("NOTE ")),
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

export async function boot(built, { seed = 0x5052 } = {}) {
  const core = await GearcolecoTestCore.create({ seed });
  core.loadBios(new Uint8Array(readFileSync(biosPath)));
  core.loadRom(built.rom, { region: GEARCOLECO_TEST_REGION.NTSC });
  assert.equal(core.getRegionName(), "NTSC", "tests force NTSC");
  return core;
}

export function runFrames(core, count) {
  for (let frame = 0; frame < count; frame += 1) core.runFrame();
}

export function peek(core, built, symbol) {
  return core.readRam(addressOf(built, symbol), 1)[0];
}

function runTo(core, address, maxFrames = 600) {
  core.setExecuteBreakpoint(address);
  let hit = false;
  for (let frame = 0; frame < maxFrames && !hit; frame += 1) hit = core.runFrame().breakpointHit;
  core.clearAllBreakpoints();
  assert.ok(hit, `execution never reached $${address.toString(16)}`);
}

// Cycles from the instruction at `from` to the instruction at `to`, both by symbol.
export function cyclesBetween(core, built, from, to) {
  if (core.getPc() !== addressOf(built, from)) runTo(core, addressOf(built, from));
  const target = addressOf(built, to);
  const start = core.getMasterClockCycles();
  let steps = 0;
  while (core.getPc() !== target) {
    const step = core.stepInstruction();
    assert.ok(!step.interruptType, `an interrupt arrived between ${from} and ${to}; measure after a frame wait`);
    assert.ok(++steps < 500000, `${to} not reached from ${from}`);
  }
  return Number(core.getMasterClockCycles() - start);
}

// Cycles of one whole call: from the routine's first instruction until its own return.
export function cyclesForCall(core, built, symbol) {
  runTo(core, addressOf(built, symbol));
  const entrySp = core.getSp();
  const start = core.getMasterClockCycles();
  let steps = 0;
  do {
    core.stepInstruction();
    assert.ok(++steps < 500000, `${symbol} did not return`);
  } while (core.getSp() <= entrySp);
  return Number(core.getMasterClockCycles() - start);
}

export function audioRms(core, frames) {
  let sum = 0;
  let count = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    core.runFrame();
    const audio = core.getAudioFrame();
    for (let index = 0; index < audio.samples.length; index += 2) {
      sum += audio.samples[index] * audio.samples[index];
      count += 1;
    }
  }
  return count ? Math.sqrt(sum / count) : 0;
}

// Bytes of the code between two labels of the built ROM.
export function bytesBetween(built, from, to) {
  return addressOf(built, to) - addressOf(built, from);
}

// The first `count` instruction lines after a label in the generated listing.
export function listingAfter(built, label, count = 12) {
  const lines = built.asm.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `${label}:`);
  assert.ok(start >= 0, `label ${label} missing from the listing`);
  return lines.slice(start + 1).map((line) => line.trim())
    .filter((line) => line && !line.startsWith(";") && !/^\.?AMY_(?:OPTIMIZER_TIMING|USER_ASM)_[A-Z0-9_]*:$/.test(line))
    .slice(0, count);
}
