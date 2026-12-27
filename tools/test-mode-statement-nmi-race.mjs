#!/usr/bin/env node
// Mode statements write up to eight VDP registers through OS7 and fill tables. Executed with the
// VBlank NMI on, the handler's status read could split one of those register writes: measured
// before this repair, `mode 2 screen` lost register 0 in 25 consecutive cycle offsets.
// Every mode statement leaves the interrupt off, so where it may be on the compiler now turns it
// off first with one guarded write. In start-up code (interrupt known off) nothing is added.
// Each statement is moved one CPU cycle at a time across the VBlank; VRAM and the VDP registers
// must end up exactly as in an undisturbed run.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sweepStatement, reportSweep, compileAmy } from "./nmi-race-support.mjs";

// The first 700 cycles hold the guarded write and the first register writes of every mode routine;
// `mode 2 screen` is short enough to be swept whole.
const cases = [
  { name: "mode 2 screen", stmt: "mode 2 screen" },
  { name: "text screen", stmt: "text screen", window: [-60, 700] },
  { name: "tile screen", stmt: "tile screen", window: [-60, 700] },
  { name: "picture screen", stmt: "picture screen", window: [-60, 700] },
  { name: "bitmap screen", stmt: "bitmap screen", window: [-60, 700] },
  { name: "multicolor screen", stmt: "multicolor screen", window: [-60, 700] },
  { name: "graphics mode 1 text", stmt: "graphics mode 1 text", window: [-60, 700] }
];
const only = process.argv[2] ? new RegExp(process.argv[2], "i") : null;

let runs = 0;
for (const spec of cases) {
  if (only && !only.test(spec.name)) continue;
  const result = await sweepStatement({ ...spec, name: spec.name.replace(/[^a-z0-9]+/gi, "-"), settleFrames: 1 });
  console.log(reportSweep(result));
  assert.equal(result.corrupted, 0, `${spec.name}: ${result.corrupted} of ${result.runs} runs corrupted\n${result.examples.join("\n")}`);
  assert.ok(result.runs >= 108, `${spec.name}: only ${result.runs} runs`);
  runs += result.runs;
}

const temp = mkdtempSync(join(tmpdir(), "amy-mode-race-"));
try {
  const build = (name, text) => {
    writeFileSync(join(temp, `${name}.alexis`), text);
    compileAmy(join(temp, `${name}.alexis`), join(temp, `${name}.rom`), join(temp, `${name}.sym`), { extraArgs: ["--asm", join(temp, `${name}.asm`)] });
    return readFileSync(join(temp, `${name}.asm`), "utf8");
  };
  // Start-up code and an explicit batch: nothing added.
  const startup = build("startup", "tile screen\nscreen on\nAgain:\nwait\nscreen off\ntext screen\nscreen on\ngoto Again\n");
  assert.doesNotMatch(startup, /call AMY_DISABLE_NMI\s+(?:push ix\s+push iy\s+)?call AMY_SET_GRAPHICS_MODE/, "interrupt known off: no extra write before the mode statement");
  // Declarations and a sound table set-up before the first mode statement do not end the
  // start-up prefix; a statement that could turn the interrupt on does.
  const declared = build("declared", "record Foe:\n  u8 X\n  u8 Y\nend record\nFoe Foes[4]\nfixed32 Speed = 1.5\ntimer Beat every 30 ticks\nset sound table Sounds areas 2\ntext screen\nscreen on\nAgain:\ngoto Again\nasm {\nSounds:\n    dw Tone,$702B\nTone:\n    db $40,$60,$30,100,$50\n}\n");
  assert.doesNotMatch(declared, /call AMY_DISABLE_NMI/, "declarations and 'set sound table' must not end the start-up prefix");
  const notSafe = build("notsafe", "u8 V = 0\nshow coleco options\ntext screen\nscreen on\nAgain:\ngoto Again\n");
  assert.match(notSafe, /call AMY_DISABLE_NMI\s+(?:push ix\s+push iy\s+)?call AMY_SET_GRAPHICS_MODE1_TEXT/, "after a statement that can turn the interrupt on, the mode statement is guarded");
  // Interrupt possibly on: one guarded write first.
  const live = build("live", "text screen\nscreen on\nAgain:\nwait\ntile screen\nscreen on\ngoto Again\n");
  assert.match(live, /call AMY_DISABLE_NMI\s+(?:push ix\s+push iy\s+)?call AMY_SET_GRAPHICS_MODE2_TEXT/, "interrupt possibly on: the mode statement starts by turning it off");
  assert.match(live, /AMY_DISABLE_NMI:[\s\S]*?jp AMY_VDP_WRITE_REG/, "that write is the guarded one");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`mode statement NMI race: PASS (${cases.length} statements, ${runs} runs, every cycle offset across the VBlank)`);
