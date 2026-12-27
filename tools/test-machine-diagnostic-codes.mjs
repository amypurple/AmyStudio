#!/usr/bin/env node
// The machine-level forms speak through the same diagnostics layer as everything else:
// - their notes have stable M2xx codes, a line, the machine voice, and can be silenced on a line,
//   for the project and from the command line, with no change to the ROM;
// - their refusals carry M3xx codes;
// - the one beginner-relevant warning they added (a joystick that nothing refreshes) is a
//   B-voice hint with the machine wording as its detail;
// - beginner advice about waiting and switching the screen on is not given to a program that owns
//   its frame timing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";
import { DIAGNOSTIC_CATALOG, getDiagnosticInfo, machineErrorCode } from "../studio/core/compiler/diagnostics.js";

const root = resolve(import.meta.dirname, "..");
const codesOf = (result) => (result.diagnostics || []).map((entry) => entry.code);

// --- catalogue -----------------------------------------------------------------
for (const code of ["M201", "M202", "M203", "M204", "M205", "M206"]) {
  const info = getDiagnosticInfo(code);
  assert.deepEqual([info?.voice, info?.level, info?.severity], ["note", "machine", "note"], code);
}
for (const code of ["M301", "M302", "M303", "M304", "M305", "M306"]) {
  assert.equal(getDiagnosticInfo(code)?.severity, "error", code);
}
assert.deepEqual([getDiagnosticInfo("B210").voice, getDiagnosticInfo("B210").severity], ["hint", "warning"]);
assert.ok(DIAGNOSTIC_CATALOG.length >= 69);

// --- every shipped machine-level example: all messages catalogued ----------------
const examples = readdirSync(join(root, "studio/examples-src")).filter((name) => /^pro-.*\.alexis$/.test(name));
assert.ok(examples.length >= 7, "the machine-level examples are present");
const seen = new Set();
for (const name of examples) {
  const result = transpileAmyForTest(readFileSync(join(root, "studio/examples-src", name), "utf8"));
  assert.equal(result.ok, true, `${name}: ${result.log}`);
  for (const entry of result.diagnostics || []) {
    assert.ok(!["M199", "M299"].includes(entry.code), `${name}: uncatalogued message: ${entry.message}`);
    assert.ok(!["B202", "B205"].includes(entry.code), `${name}: beginner timing advice on a machine-level example: ${entry.message}`);
    seen.add(entry.code);
  }
  // Notes are also returned as text, each ending in its code.
  for (const note of result.notes || []) assert.match(note, /\[M2\d\d\]$/, `${name}: ${note}`);
}
for (const code of ["M201", "M202", "M203", "M204"]) assert.ok(seen.has(code), `no shipped example produces ${code}`);

// --- notes: code, line, silencing ------------------------------------------------
const manual = `controllers manual
u8 X = 5
text screen
screen on
do
  wait
  poll controllers
  if joypad(1).left then X = X - 1
loop
`;
const noted = transpileAmyForTest(manual);
assert.equal(noted.ok, true, noted.log);
const m204 = noted.diagnostics.find((entry) => entry.code === "M204");
assert.deepEqual([m204?.severity, m204?.voice, m204?.level, m204?.line], ["note", "note", "machine", 1]);
assert.match(noted.log, /\n\nNotes:\n- line 1: controllers manual: .*\[M204\]/);
assert.doesNotMatch(noted.log, /Warnings:/, "a note is not a warning");
assert.deepEqual(noted.warnings, []);
for (const [label, source, options] of [
  ["line comment", manual.replace("controllers manual", "controllers manual   ' quiet M204"), {}],
  ["project statement", `quiet M204\n${manual}`, {}],
  ["notes off", `notes off\n${manual}`, {}],
  ["--quiet", manual, { diagnosticOptions: { quiet: ["M204"] } }],
  ["--no-notes", manual, { diagnosticOptions: { notes: false } }]
]) {
  const silenced = transpileAmyForTest(source, options);
  assert.equal(silenced.ok, true, `${label}: ${silenced.log}`);
  assert.deepEqual(codesOf(silenced), [], `${label}: M204 must be silenced`);
  assert.doesNotMatch(silenced.log, /Notes:/, label);
  assert.equal(silenced.asmBody, noted.asmBody, `${label}: silencing must not change the generated code`);
}
// The beginner voice does not silence a machine note.
assert.deepEqual(codesOf(transpileAmyForTest(`hints off\n${manual}`)), ["M204"]);

const rawProgram = `on nmi Mine raw
u8 T = 0
text screen
screen on
do
  asm {
    halt
  }
  T = T + 1
loop
sub Mine:
  asm {
    push af
    in a,(VDP_CTRL_PORT)
    pop af
  }
end sub
`;
const raw = transpileAmyForTest(rawProgram);
assert.equal(raw.ok, true, raw.log);
assert.deepEqual(raw.diagnostics.map((entry) => [entry.code, entry.line]), [["M202", 1]]);
assert.match(raw.diagnostics[0].message, /nothing in this source reads the VDP guard marker/);
assert.deepEqual(codesOf(transpileAmyForTest(rawProgram.replace("on nmi Mine raw", "on nmi Mine raw ' quiet M202"))), []);

const saving = transpileAmyForTest(`u8 T = 0
on vblank Tick saving af, hl
text screen
screen on
do
  wait
loop
sub Tick:
  T = T + 1
end sub
`);
assert.deepEqual(saving.diagnostics.map((entry) => [entry.code, entry.line]), [["M203", 2]], saving.log);

const skipping = transpileAmyForTest("startup skip ram\nu8 T\nT = 1\nmode 2 screen\nscreen on\ndo\n  wait\nloop\n");
assert.deepEqual(skipping.diagnostics.map((entry) => [entry.code, entry.line]), [["M201", 1]], skipping.log);

// Services on demand in a routine the compiler cannot see as "interrupt off": M206 names the lines.
const onDemand = transpileAmyForTest(`u8 X = 1
sub start:
  text screen
  screen on no nmi
  do
    wait
    Draw
    service vblank
  loop
end sub
sub Draw:
  print at 2,2, "HI"
  backdrop 4
  if joypad(1).fire then X = 2
end sub
`);
assert.equal(onDemand.ok, true, onDemand.log);
const m206 = onDemand.diagnostics.find((entry) => entry.code === "M206");
assert.ok(m206 && m206.line === 12 && /lines 12, 13/.test(m206.message), onDemand.log);
// The idiom itself (statements after 'screen on no nmi' in the same routine) gets no note.
const idiom = transpileAmyForTest(`u8 X = 1
sub start:
  text screen
  screen on no nmi
  do
    wait
    print at 2,2, "HI"
    backdrop 4
    if joypad(1).fire then X = 2
    service vblank
  loop
end sub
`);
assert.deepEqual(codesOf(idiom), [], idiom.log);
assert.doesNotMatch(idiom.asmBody, /AMY_VDP_WRITE_REG|AMY_VRAM_WRITE\b|AMY_PUT_AT_NMI/, "after 'screen on no nmi' the statements keep their plain OS7 form");

// --- refusals carry M3xx ----------------------------------------------------------
const refusals = [
  ["M301", "startup skip video\ntext screen\nscreen on\n"],
  ["M301", "startup skip everything\ntext screen\n"],
  ["M302", "on nmi Mine\ntext screen\nsub Mine:\nend sub\n"],
  ["M302", "on nmi Mine raw\ntext screen\nscreen on\nplay sound 1\nsub Mine:\nend sub\n"],
  ["M303", "on vblank Tick saving af, zz\ntext screen\nsub Tick:\nend sub\n"],
  ["M304", "controllers manual\nu8 X = 0\ntext screen\nscreen on\nif joypad(1).fire then X = 1\n"],
  ["M305", "text screen\nvdp register 9 = 1\n"],
  ["M305", "text screen\nvdp register 7 = 300\n"],
  ["M306", "text screen\nsub A:\n  controllers manual\nend sub\n"]
];
for (const [code, source] of refusals) {
  const result = transpileAmyForTest(source);
  assert.equal(result.ok, false, `${code}: expected a refusal for:\n${source}`);
  assert.equal(result.diagnostics?.[0]?.code, code, `${code}: got ${result.diagnostics?.[0]?.code}: ${result.log}`);
  assert.deepEqual([result.diagnostics[0].severity, result.diagnostics[0].voice, result.diagnostics[0].level], ["error", "note", "machine"]);
  assert.ok(result.log.endsWith(`[${code}]`), result.log);
  assert.doesNotMatch(result.log, /Hint B\d\d\d/, `${code}: a machine refusal is not explained in the beginner voice`);
}
assert.equal(machineErrorCode("Line 3: unknown statement: prnt"), null);

// --- the joystick that nothing refreshes: beginner voice, machine detail -----------
const stale = transpileAmyForTest("u8 X = 5\ntext screen\ndisplay on\nAgain:\nwait\nif joypad(1).left then X = X - 1\ngoto Again\n");
const b210 = stale.diagnostics.find((entry) => entry.code === "B210");
assert.deepEqual([b210?.voice, b210?.line, b210?.example], ["hint", 6, "screen on"], stale.log);
assert.match(b210.detail, /never turns the VDP interrupt on/);
assert.doesNotMatch(b210.message, /VDP|NMI|interrupt/, "the hint is in plain words");
assert.ok(!codesOf(transpileAmyForTest("u8 X = 5\ntext screen\ndisplay on\nAgain:\nwait\npoll controllers\nif joypad(1).left then X = X - 1\ngoto Again\n")).includes("B210"));

// --- beginner timing advice is not for programs that own the frame ------------------
const drawingLoop = (head, poll) => `${head}u8 X = 5
text screen
screen on
do
${poll}  if joypad(1).left then X = X - 1
  print at 5,5, X
loop
`;
assert.ok(codesOf(transpileAmyForTest(drawingLoop("", ""))).includes("B205"), "a beginner's drawing loop with no wait is still reported");
assert.ok(!codesOf(transpileAmyForTest(drawingLoop("controllers manual\n", "  poll controllers\n"))).includes("B205"), "controllers manual: no B205");
const statusPaced = transpileAmyForTest("u8 S = 0\ntext screen\nvdp register 1 = $C0\ndo\n  poll vdp status into S\n  print at 5,5, S\nloop\n");
assert.equal(statusPaced.ok, true, statusPaced.log);
assert.deepEqual(codesOf(statusPaced).filter((code) => code === "B205" || code === "B202"), [], "status-paced loop with the picture switched on through register 1: no B205, no B202");
const b205 = transpileAmyForTest(drawingLoop("", "")).diagnostics.find((entry) => entry.code === "B205");
assert.doesNotMatch(b205.message, /wrong place/, "print is guarded now: the hint must not promise misplaced text");

// --- command line: NOTE on stdout with its code, JSON report, --no-notes ------------
const temp = mkdtempSync(join(tmpdir(), "amy-machine-codes-"));
try {
  writeFileSync(join(temp, "m.alexis"), manual);
  const run = (extra) => spawnSync(process.execPath, ["tools/amyc.mjs", join(temp, "m.alexis"), "--output", join(temp, "m.rom"), "--report-json", join(temp, "m.json"), ...extra], { cwd: root, encoding: "utf8" });
  const shown = run([]);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /^NOTE line 1: controllers manual: .*\[M204\]$/m);
  assert.doesNotMatch(shown.stderr, /WARN|HINT/);
  const report = JSON.parse(readFileSync(join(temp, "m.json"), "utf8"));
  assert.deepEqual(report.diagnostics.map((entry) => [entry.severity, entry.code, entry.voice, entry.level, entry.line]), [["note", "M204", "note", "machine", 1]]);
  const romShown = readFileSync(join(temp, "m.rom"));
  const quiet = run(["--no-notes"]);
  assert.doesNotMatch(quiet.stdout, /^NOTE/m);
  assert.deepEqual(readFileSync(join(temp, "m.rom")), romShown, "--no-notes must not change the ROM");
  assert.doesNotMatch(run(["--quiet", "M204"]).stdout, /^NOTE/m);
  writeFileSync(join(temp, "r.alexis"), "text screen\nvdp register 9 = 1\n");
  const refused = spawnSync(process.execPath, ["tools/amyc.mjs", join(temp, "r.alexis"), "--output", join(temp, "r.rom"), "--report-json", join(temp, "r.json")], { cwd: root, encoding: "utf8" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /\[M305\]/);
  assert.equal(JSON.parse(readFileSync(join(temp, "r.json"), "utf8")).diagnostics[0].code, "M305");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`machine diagnostic codes: PASS (${examples.length} examples, ${refusals.length} refusals, 5 ways to silence a note)`);
