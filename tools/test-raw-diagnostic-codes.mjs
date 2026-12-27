#!/usr/bin/env node
// Raw forms in the diagnostics layer:
// - the note M207 (raw statements and guard off regions) and M208 (pcm manual) have a code, a
//   line, the machine voice, and are silenced in the five usual ways without changing the code;
// - the refusals carry M307 to M313;
// - the beginner voice has B211 for the one hazard the source shows by itself (protection off
//   and nothing that makes a safe moment), with the machine wording as its detail;
// - beginner timing advice (B202, B205) is not given to a program that uses raw forms.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";
import { getDiagnosticInfo, machineErrorCode } from "../studio/core/compiler/diagnostics.js";

const root = resolve(import.meta.dirname, "..");
const codesOf = (result) => (result.diagnostics || []).map((entry) => entry.code);

// --- catalogue -------------------------------------------------------------------
for (const code of ["M207", "M208"]) {
  const info = getDiagnosticInfo(code);
  assert.deepEqual([info?.voice, info?.level, info?.severity], ["note", "machine", "note"], code);
}
for (const code of ["M307", "M308", "M309", "M310", "M311", "M312", "M313"]) {
  assert.equal(getDiagnosticInfo(code)?.severity, "error", code);
}
assert.deepEqual([getDiagnosticInfo("B211").voice, getDiagnosticInfo("B211").level, getDiagnosticInfo("B211").severity], ["hint", "beginner", "warning"]);

// --- the shipped example: one note, nothing uncatalogued, no beginner timing advice -----
const example = transpileAmyForTest(readFileSync(join(root, "studio/examples-src/pro-raw-vblank-upload.alexis"), "utf8"));
assert.equal(example.ok, true, example.log);
assert.deepEqual(codesOf(example), ["M207"], example.log);
assert.match(example.diagnostics[0].message, /5 raw statement\(s\) with unpaced data bytes \(lines 56, 57, 61, 62, 63\); 1 guard off region\(s\) \(from line 44\)/);

// --- M207: code, line, silencing ----------------------------------------------------
const program = `u8 V = 0
text screen
screen on
do
  wait
  V = V + 1
  raw vpoke vram.name + 5, V
  raw print at 2,2, V paced
loop
`;
const noted = transpileAmyForTest(program);
assert.equal(noted.ok, true, noted.log);
const m207 = noted.diagnostics.find((entry) => entry.code === "M207");
assert.deepEqual([m207?.severity, m207?.voice, m207?.level, m207?.line], ["note", "note", "machine", 7], noted.log);
assert.match(m207.message, /^raw forms: 1 raw statement\(s\) with unpaced data bytes \(line 7\); 1 raw \.\.\. paced statement\(s\) \(line 8\)\./);
assert.deepEqual(codesOf(noted), ["M207"], "a program that waits before its raw lines gets the note and no hint");
assert.match(noted.log, /\n\nNotes:\n- line 7: raw forms: .*\[M207\]/);
assert.deepEqual(noted.warnings, []);
for (const [label, source, options] of [
  ["line comment", program.replace("raw vpoke vram.name + 5, V", "raw vpoke vram.name + 5, V   ' quiet M207"), {}],
  ["project statement", `quiet M207\n${program}`, {}],
  ["notes off", `notes off\n${program}`, {}],
  ["--quiet", program, { diagnosticOptions: { quiet: ["M207"] } }],
  ["--no-notes", program, { diagnosticOptions: { notes: false } }]
]) {
  const silenced = transpileAmyForTest(source, options);
  assert.equal(silenced.ok, true, `${label}: ${silenced.log}`);
  assert.deepEqual(codesOf(silenced), [], `${label}: M207 must be silenced`);
  assert.doesNotMatch(silenced.log, /Notes:/, label);
  assert.equal(silenced.asmBody, noted.asmBody, `${label}: silencing must not change the generated code`);
}
assert.deepEqual(codesOf(transpileAmyForTest(`hints off\n${program}`)), ["M207"], "the beginner switch does not silence a machine note");

// A guard off region alone, and raw vdp register (not counted as a data statement, still raw).
const region = transpileAmyForTest("text screen\nscreen on\ndo\n  wait\n  Draw\nloop\nsub Draw:\n  guard off\n  print at 2,2, \"HI\"\nend sub\n");
assert.deepEqual(region.diagnostics.map((entry) => [entry.code, entry.line]), [["M207", 8]], region.log);
assert.match(region.diagnostics[0].message, /1 guard off region\(s\) \(from line 8\), compiled as raw \.\.\. paced/);

// --- M208: pcm manual ------------------------------------------------------------------
const pcm = transpileAmyForTest("pcm manual\ntext screen\nscreen on\ndo\n  wait\n  pump pcm 4\nloop\n");
if (pcm.ok) {
  const m208 = pcm.diagnostics.find((entry) => entry.code === "M208");
  assert.deepEqual([m208?.severity, m208?.line], ["note", 1], pcm.log);
  assert.deepEqual(codesOf(transpileAmyForTest("pcm manual ' quiet M208\ntext screen\nscreen on\ndo\n  wait\n  pump pcm 4\nloop\n")).includes("M208"), false);
} else assert.fail(`pcm manual program: ${pcm.log}`);

// --- refusals carry M3xx ------------------------------------------------------------------
const refusals = [
  ["M307", "data F bytes 1,2,3,4\ntext screen\nraw put F frame size 2,2 at 3,2\nscreen on\n"],
  ["M308", "text screen\nscreen on\nraw put char 65 at 40,2\n"],
  ["M308", "text screen\nscreen on\nraw fill 1 count 20000 to vram.name\n"],
  ["M309", "text screen\nsprites flicker on\nset sprite count 2\nraw update sprites\nscreen on\n"],
  ["M310", "text screen\nscreen on\nraw vdp register 7 = 1 paced\n"],
  ["M310", "u8 V = 0\ntext screen\nscreen on\nraw vpoke vram.name + 5, V paced after 4\n"],
  ["M312", "text screen\nscreen on\nsub A:\n  pcm manual\nend sub\n"],
  ["M312", "pcm manual\ntext screen\nscreen on\npump pcm\n"],
  ["M313", "text screen\nscreen on\nasm {\n  cond 0\n  db 1\n  endc\n}\n"]
];
for (const [code, source] of refusals) {
  const result = transpileAmyForTest(source);
  assert.equal(result.ok, false, `${code}: expected a refusal for:\n${source}`);
  assert.equal(result.diagnostics?.[0]?.code, code, `${code}: got ${result.diagnostics?.[0]?.code}: ${result.log}`);
  assert.deepEqual([result.diagnostics[0].severity, result.diagnostics[0].voice, result.diagnostics[0].level], ["error", "note", "machine"]);
  assert.ok(result.log.endsWith(`[${code}]`), result.log);
  assert.doesNotMatch(result.log, /\u0001/, "the raw marker never shows in a message");
}
assert.equal(machineErrorCode("Use either draw columns or raw draw columns in one cartridge, not both."), "M311");
assert.equal(machineErrorCode("Line 3: unknown statement: raw"), null);

// --- B211: protection off and nothing that makes a safe moment ----------------------------
const unsafe = transpileAmyForTest("u8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  raw print at 2,2, X\n  goto Again\n");
assert.equal(unsafe.ok, true, unsafe.log);
const b211 = unsafe.diagnostics.find((entry) => entry.code === "B211");
assert.deepEqual([b211?.voice, b211?.level, b211?.line, b211?.example], ["hint", "beginner", 6, "print at 2,2, X"], unsafe.log);
assert.match(b211.detail, /\$701F marker/);
assert.deepEqual(codesOf(unsafe).sort(), ["B211", "M207"], "the hint in plain words and the note in machine words; no B205 beside them");
for (const [label, source, options, left] of [
  ["line comment", "u8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  raw print at 2,2, X ' quiet B211\n  goto Again\n", {}, ["M207"]],
  ["hints off", "hints off\nu8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  raw print at 2,2, X\n  goto Again\n", {}, ["M207"]],
  ["--no-hints", "u8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  raw print at 2,2, X\n  goto Again\n", { diagnosticOptions: { hints: false } }, ["M207"]],
  ["--quiet both", "u8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  raw print at 2,2, X\n  goto Again\n", { diagnosticOptions: { quiet: ["B211", "M207"] } }, []]
]) {
  const silenced = transpileAmyForTest(source, options);
  assert.deepEqual(codesOf(silenced).sort(), left, `${label}: ${silenced.log}`);
  assert.equal(silenced.asmBody, unsafe.asmBody, `${label}: silencing must not change the generated code`);
}
const unsafeRegion = transpileAmyForTest("guard off\nu8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  print at 2,2, X\n  goto Again\n");
assert.deepEqual([unsafeRegion.diagnostics.find((entry) => entry.code === "B211")?.line, codesOf(unsafeRegion).includes("B205")], [1, false], unsafeRegion.log);
// Not given when the program makes a window: a wait, a hook, nmi off, the display off.
for (const safe of [
  "u8 X = 0\ntext screen\nscreen on\nAgain:\n  wait\n  raw print at 2,2, X\n  goto Again\n",
  "u8 X = 0\non vblank Up\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  goto Again\nsub Up:\n  raw print at 2,2, X\nend sub\n",
  "u8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  nmi off\n  raw print at 2,2, X\n  nmi on\n  goto Again\n"
]) {
  const result = transpileAmyForTest(safe);
  assert.equal(result.ok, true, result.log);
  assert.ok(!codesOf(result).includes("B211"), `B211 on a program that makes a window:\n${safe}\n${result.log}`);
  assert.ok(!codesOf(result).includes("B205") && !codesOf(result).includes("B202"), result.log);
}
// The same loop without raw keeps its beginner advice (B205), so nothing was lost for beginners.
const plain = transpileAmyForTest("u8 X = 0\ntext screen\nscreen on\nAgain:\n  X = X + 1\n  print at 2,2, X\n  goto Again\n");
assert.ok(codesOf(plain).includes("B205"), plain.log);
// An identifier named Raw is not a raw form.
assert.deepEqual(codesOf(transpileAmyForTest("u8 Raw = 1\ntext screen\nscreen on\ndo\n  wait\n  Raw = Raw + 1\n  print at 2,2, Raw\nloop\n")), []);

console.log("raw diagnostic codes: PASS (2 notes, 9 refusals, B211, 5 ways to silence a note)");
