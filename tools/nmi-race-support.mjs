// Shared harness for the "VBlank NMI lands inside a statement" regression tests.
//
// One program per case: `wait`, a RAM-controlled coarse delay (30 cycles per turn), a 16-byte pad
// that is patched in the ROM image to give every 1-cycle step, then the statement between the
// labels RaceG0 and RaceG1. The statement start is moved one CPU cycle at a time across the next
// VBlank, so the NMI is accepted at every instruction boundary of the statement.
//
// After each run the whole VRAM and the eight VDP registers are compared with an undisturbed run
// of the same program (NMI far from the statement). Any difference is a corruption.
//
// GearColeco test core, real OS7, NTSC forced, accurate VDP timing on.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

export const root = resolve(import.meta.dirname, "..");

export function biosBytes() {
  const candidates = [process.env.AMY_COLECO_BIOS, process.env.COLECO_BIOS, join(root, "studio", "bios", "colecovision.rom")].filter(Boolean);
  const found = candidates.find((path) => existsSync(path));
  assert.ok(found, `ColecoVision BIOS not found (${candidates.join(", ")})`);
  return new Uint8Array(readFileSync(found));
}

export function loadSymbols(path) {
  const symbols = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^([\w.]+):?\s+equ\s+\$([0-9A-F]+)/i);
    if (match) symbols[match[1]] = Number.parseInt(match[2], 16);
  }
  return symbols;
}

export function compileAmy(sourcePath, romPath, symPath, { opt = "balanced", extraArgs = [] } = {}) {
  const build = spawnSync(process.execPath, [
    "tools/amyc.mjs", sourcePath, "--output", romPath, "--symbols", symPath, "--opt", opt, ...extraArgs
  ], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  assert.equal(build.status, 0, `${opt}: ${build.error?.stack || ""}${build.stdout || ""}${build.stderr || ""}`);
  return build;
}

export async function bootRom(rom, { seed = 0x52414345 } = {}) {
  const core = await GearcolecoTestCore.create({ seed });
  core.loadBios(biosBytes());
  core.loadRom(rom, { region: GEARCOLECO_TEST_REGION.NTSC });
  core.setAccurateVdpTiming(true);
  return core;
}

export function runTo(core, address, maxFrames = 400) {
  core.setExecuteBreakpoint(address);
  try {
    for (let frame = 0; frame < maxFrames; frame += 1) {
      const result = core.runFrame();
      if (result.breakpointHit && result.pc === address) return true;
    }
    return false;
  } finally {
    core.clearExecuteBreakpoint(address);
  }
}

const PAD_BYTES = 16;
const PAD_BASE_CYCLES = 24;
const TURN_CYCLES = 30;                                 // dec bc / ld a,b / or c / jr nz
// 5a + 7b = cycles, fewest bytes (nop = 5 cycles, inc de = 7 cycles in this core: M1 wait included).
function padFor(cycles) {
  let best = null;
  for (let b = 0; b * 7 <= cycles; b += 1) {
    const rest = cycles - b * 7;
    if (rest % 5) continue;
    const a = rest / 5;
    if (!best || a + b < best.a + best.b) best = { a, b };
  }
  assert.ok(best && best.a + best.b <= PAD_BYTES - 2, `no pad for ${cycles} cycles`);
  const bytes = new Uint8Array(PAD_BYTES);
  bytes.fill(0x00, 0, best.a);
  bytes.fill(0x13, best.a, best.a + best.b);
  bytes[best.a + best.b] = 0x18;                         // jr RaceG0 (constant 13 cycles)
  bytes[best.a + best.b + 1] = PAD_BYTES - (best.a + best.b) - 2;
  return bytes;
}

export function raceSource({ decl = "", pre = "", stmt, subs = "", screenOn = "screen on" }) {
  return `data Two bytes $48,$49
u16 D = 1
${decl}
text screen
${pre}
${screenOn}
GL:
wait
asm {
RaceDly0:
    ld bc,(AMY_UVAR_D)
RaceDly:
    dec bc
    ld a,b
    or c
    jr nz,RaceDly
RacePad:
${"    nop\n".repeat(PAD_BYTES)}RaceG0:
}
${stmt}
asm {
RaceG1:
}
wait
asm {
RaceG2:
}
GEnd:
goto GEnd
${subs}
`;
}

// Sweep one statement. Returns { runs, corrupted, examples, offsets, statementCycles, bytes }.
//   window: [first, last] cycles after RaceG0 at which the VBlank must fall (default: the whole
//           statement plus a margin on both sides). Long statements pass a window around the
//           part under test.
//   settleFrames: frames to run after the statement before the comparison.
export async function sweepStatement(spec) {
  const { name = "race", opt = "balanced", settleFrames = 2, ignoreVram = null } = spec;
  const temp = mkdtempSync(join(tmpdir(), "amy-nmi-race-"));
  try {
    const sourcePath = join(temp, `${name}.alexis`);
    const romPath = join(temp, `${name}.rom`);
    const symPath = join(temp, `${name}.sym`);
    writeFileSync(sourcePath, spec.source || raceSource(spec));
    compileAmy(sourcePath, romPath, symPath, { opt });
    const symbols = loadSymbols(symPath);
    for (const label of ["RaceDly0", "RacePad", "RaceG0", "RaceG1", "RaceG2", "AMY_UVAR_D", "Nmi"]) {
      assert.ok(symbols[label] !== undefined, `${name}: missing symbol ${label}`);
    }
    const romBase = new Uint8Array(readFileSync(romPath));
    const padOffset = symbols.RacePad - 0x8000;
    assert.deepEqual([...romBase.slice(padOffset, padOffset + PAD_BYTES)], new Array(PAD_BYTES).fill(0), `${name}: pad not found in ROM`);

    // `info` is handed to spec.check as its third argument: the master clock at RaceG2 and at
    // the last state load, and the cycles from the delay-loop entry to the first VBlank. A check
    // can tell from it how many VBlanks the run has seen, whatever the handler did with them.
    const info = { loadedAt: 0, atRaceG2: 0, loopToNmi: 0 };
    const final = (core) => {
      const reached = runTo(core, symbols.RaceG2, 20);
      info.atRaceG2 = core.getMasterClockCycles();
      info.atEnd = spec.probe ? spec.probe(core, symbols) : null;
      for (let frame = 0; frame < settleFrames; frame += 1) core.runFrame();
      const vram = core.readVram(0, 0x4000).slice();
      if (ignoreVram) for (const [from, to] of ignoreVram) vram.fill(0, from, to);
      return { reached, vram, registers: [...core.getVdpRegisters()].slice(0, 8) };
    };
    const setDelay = (core, delay) => core.writeRam(symbols.AMY_UVAR_D, [delay & 255, delay >> 8]);

    let reference = null;
    let statementCycles = 0;
    let centre = 0;
    let runs = 0;
    let corrupted = 0;
    const examples = [];
    const starts = new Set();
    let before = 0;
    let vblankAt = null;

    for (let fine = 0; fine < TURN_CYCLES; fine += 1) {
      const rom = romBase.slice();
      rom.set(padFor(PAD_BASE_CYCLES + fine), padOffset);
      const core = await bootRom(rom);
      try {
        assert.ok(runTo(core, symbols.RaceDly0), `${name}: program did not reach the delay loop`);
        const snapshot = core.saveState();
        const startFrom = (delay) => {
          // The master clock is not part of the save state: always work with differences.
          core.loadState(snapshot);
          setDelay(core, delay);
          const loaded = core.getMasterClockCycles();
          info.loadedAt = loaded;
          assert.ok(runTo(core, symbols.RaceG0, 10), `${name}: statement not reached`);
          const now = core.getMasterClockCycles();
          return { t0: now, sinceLoop: now - loaded };
        };
        if (fine === 0) {
          // Undisturbed run: the statement starts right after `wait`, a full frame before the next VBlank.
          const { t0 } = startFrom(1);
          assert.ok(runTo(core, symbols.RaceG1, 400), `${name}: statement did not finish`);
          statementCycles = core.getMasterClockCycles() - t0;
          reference = final(core);
          assert.ok(reference.reached, `${name}: reference run did not reach the end`);
          // The undisturbed run must itself be right (a reference can otherwise hide a broken statement).
          for (const [address, bytes] of spec.expectVram || []) {
            assert.deepEqual([...reference.vram.slice(address, address + bytes.length)], bytes, `${name}: undisturbed run wrote the wrong bytes at VRAM $${address.toString(16)}`);
          }
          if (spec.check) assert.equal(spec.check(core, symbols, null), null, `${name}: undisturbed run failed its own check`);
          // Where is the VBlank? Time from the delay-loop entry to the NMI with a very long delay.
          core.loadState(snapshot);
          setDelay(core, 0xFFFF);
          const tLoop = core.getMasterClockCycles();
          assert.ok(runTo(core, symbols.Nmi, 10), `${name}: no NMI seen`);
          const loopToNmi = core.getMasterClockCycles() - tLoop;
          info.loopToNmi = loopToNmi;
          const tA = startFrom(1).sinceLoop;
          const tB = startFrom(101).sinceLoop;
          const perTurn = (tB - tA) / 100;
          assert.equal(perTurn, TURN_CYCLES, `${name}: delay loop is ${perTurn} cycles per turn, expected ${TURN_CYCLES}`);
          centre = Math.round(1 + (loopToNmi - tA) / perTurn);
          vblankAt = { tLoop: loopToNmi, tA };
        }
        const [first, last] = spec.window || [-60, statementCycles + 60];
        // The statement starts (centre - delay) * 30 cycles before the VBlank (within one turn).
        const dMin = centre - Math.ceil(last / TURN_CYCLES) - 2;
        const dMax = centre - Math.floor(first / TURN_CYCLES) + 2;
        for (let delay = dMin; delay <= dMax; delay += 1) {
          const { t0, sinceLoop } = startFrom(delay);
          let startKey = sinceLoop;
          core.setExecuteBreakpoint(symbols.Nmi);
          core.setExecuteBreakpoint(symbols.RaceG1);
          let nmiAfter = null;
          let finished = false;
          for (let frame = 0; frame < 60 && !finished; frame += 1) {
            const result = core.runFrame();
            if (!result.breakpointHit) continue;
            if (result.pc === symbols.Nmi && nmiAfter === null) nmiAfter = core.getMasterClockCycles() - t0;
            if (result.pc === symbols.RaceG1) finished = true;
          }
          core.clearAllBreakpoints();
          // Runs where the VBlank fell before the statement started (the NMI ran inside the delay
          // loop) are kept as controls but are not part of the contiguous offset range.
          if (nmiAfter !== null && nmiAfter < 30000) starts.add(startKey);
          else before += 1;
          const state = final(core);
          runs += 1;
          let problem = null;
          if (!finished) problem = "statement did not finish";
          else if (!state.reached) problem = "the following wait did not return within 20 frames";
          else {
            const registerIndex = state.registers.findIndex((value, index) => value !== reference.registers[index]);
            if (registerIndex >= 0) {
              problem = `VDP R${registerIndex} = $${state.registers[registerIndex].toString(16)} (expected $${reference.registers[registerIndex].toString(16)})`;
            } else {
              for (let address = 0; address < 0x4000; address += 1) {
                if (state.vram[address] !== reference.vram[address]) {
                  problem = `VRAM $${address.toString(16)} = $${state.vram[address].toString(16)} (expected $${reference.vram[address].toString(16)})`;
                  break;
                }
              }
            }
          }
          if (!problem && spec.check) problem = spec.check(core, symbols, { ...info });
          if (problem) {
            corrupted += 1;
            if (examples.length < 4) examples.push(`pad ${fine}, delay ${delay}: NMI accepted ${nmiAfter} cycles after the statement began: ${problem}`);
          }
        }
      } finally {
        core.destroy();
      }
    }
    // Every 1-cycle start offset must have been visited between the extremes, and the sweep must
    // have gone past both ends of the window (VBlank before the statement at one end).
    const sorted = [...starts].sort((a, b) => a - b);
    const gaps = sorted.filter((value, index) => index && value - sorted[index - 1] !== 1);
    assert.equal(gaps.length, 0, `${name}: the sweep did not cover every cycle offset (gap before ${gaps.join(", ")}; range ${sorted[0]}..${sorted.at(-1)})`);
    assert.ok(before > 0, `${name}: the sweep never moved the statement past the VBlank`);
    return { name, runs, corrupted, examples, offsets: sorted.length, statementCycles, symbols, vblankAt };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function reportSweep(result) {
  const line = `${result.name}: ${result.runs} runs, one per cycle offset over ${result.offsets} cycles (statement ${result.statementCycles} cycles), ${result.corrupted} corrupted`;
  return [line, ...result.examples.map((text) => `    ${text}`)].join("\n");
}
