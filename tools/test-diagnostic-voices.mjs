#!/usr/bin/env node
// Two voices (beginner hints, machine notes), stable codes, and the three ways
// to silence one coded warning: on a line, for the project, from the CLI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";
import { DIAGNOSTIC_CATALOG, getDiagnosticInfo, readQuietDirectives } from "../studio/core/compiler/diagnostics.js";

const root = resolve(import.meta.dirname, "..");
const codesOf = (result) => (result.diagnostics || []).map((entry) => entry.code);
const build = (source, options = {}) => {
  const result = transpileAmyForTest(source, options);
  assert.equal(result.ok, true, result.log);
  return result;
};

// --- catalogue ---------------------------------------------------------------
for (const entry of DIAGNOSTIC_CATALOG) {
  assert.match(entry.code, /^[BM][0-9]{3}$/, `bad code ${entry.code}`);
  assert.equal(entry.voice, entry.code.startsWith("B") ? "hint" : "note", `${entry.code}: B codes are hints, M codes are notes`);
  assert.ok(["beginner", "game", "machine"].includes(entry.level), `${entry.code}: level`);
  assert.ok(entry.title.length > 8, `${entry.code}: title`);
}
assert.equal(new Set(DIAGNOSTIC_CATALOG.map((entry) => entry.code)).size, DIAGNOSTIC_CATALOG.length);
assert.equal(getDiagnosticInfo("m102").voice, "note");

// --- the hide, upload, show idiom is silent ------------------------------------
const tiles = "data Tiles bytes\n  1,2,3,4,5,6,7,8\nend data\n";
const hideUploadShow = build(`${tiles}text screen\nscreen on\ndisplay off\ndefine chars Tiles at 65\nprint at 4,4, "READY"\ndisplay on\nloop forever\n`);
assert.deepEqual(codesOf(hideUploadShow), [], `hide-upload-show must not warn: ${hideUploadShow.warnings.join(" | ")}`);
assert.doesNotMatch(hideUploadShow.log, /supersedes|Warnings:|Hints:/);

// The same pair with nothing between them is a leftover and is reported,
// as a machine note with a stable code and the line of the later statement.
const leftover = build("text screen\nscreen on\ndisplay off\ndisplay on\nloop forever\n");
assert.ok(codesOf(leftover).includes("M103"), leftover.warnings.join(" | "));
const superseded = leftover.diagnostics.find((entry) => entry.code === "M103");
assert.equal(superseded.voice, "note");
assert.equal(superseded.line, 4);
assert.match(superseded.message, /"display on" \(line 4\) replaces "display off" \(line 3\)/);
assert.match(superseded.detail, /supersedes earlier display off/, "the original wording is kept as the machine detail");

// A deliberate display off with the interrupt running: no "prefer screen off".
assert.ok(!codesOf(hideUploadShow).includes("M102"));
assert.ok(codesOf(leftover).includes("M102"), "display off with nothing uploaded still gets its note");

// display on after a mode statement leaves the interrupt off: note M101, on the right line.
const displayOnOnly = build(`${tiles}text screen\ndisplay off\ndefine chars Tiles at 65\ndisplay on\nloop forever\n`);
const interruptOff = displayOnOnly.diagnostics.find((entry) => entry.code === "M101");
assert.ok(interruptOff, displayOnOnly.warnings.join(" | "));
assert.equal(interruptOff.line, 7);
assert.match(interruptOff.message, /leaves the VBlank interrupt off/);

// --- "R1 modifiers" becomes a plain hint -------------------------------------
const modeLast = build("screen on\nscreen off\ntile screen\nscreen on\nloop forever\n");
assert.deepEqual(codesOf(modeLast), ["B209"], modeLast.warnings.join(" | "));
const undone = modeLast.diagnostics[0];
assert.equal(undone.voice, "hint");
assert.equal(undone.line, 3);
assert.doesNotMatch(undone.message, /\bR1\b|register|baseline|modifier/i, "plain words only");
assert.match(undone.message, /screen on \(line 1\), screen off \(line 2\)/);
assert.match(undone.detail, /VDP register 1/, "the machine wording stays available as detail");

// --- every warning string ends with its code ----------------------------------
for (const result of [leftover, displayOnOnly, modeLast]) {
  for (const warning of result.warnings) assert.match(warning, / \[[BM][0-9]{3}\]$/, warning);
}

// --- silencing: one line -------------------------------------------------------
const quietLine = build("text screen\nscreen on\ndisplay off ' quiet M102\ndisplay on   ' quiet M103\nloop forever\n");
assert.deepEqual(codesOf(quietLine), [], quietLine.warnings.join(" | "));
const quietAbove = build("text screen\nscreen on\ndisplay off ' quiet M102\n' quiet M103\ndisplay on\nloop forever\n");
assert.deepEqual(codesOf(quietAbove), [], "a comment-only quiet line applies to the next statement");
const quietOther = build("text screen\nscreen on\ndisplay off ' quiet M103\ndisplay on\nloop forever\n");
assert.ok(codesOf(quietOther).includes("M103") && codesOf(quietOther).includes("M102"), "a quiet for another code or line changes nothing");
const quietAll = build("text screen\nscreen on\ndisplay off ' quiet all\ndisplay on   ' quiet all\nloop forever\n");
assert.deepEqual(codesOf(quietAll), []);

// --- silencing: the project, in the source -------------------------------------
const quietProject = build("quiet M102, M103\ntext screen\nscreen on\ndisplay off\ndisplay on\nloop forever\n");
assert.deepEqual(codesOf(quietProject), []);
const notesOff = build("notes off\nscreen on\nscreen off\ntile screen\ndisplay off\ndisplay on\nscreen on\nloop forever\n");
assert.ok(notesOff.diagnostics.every((entry) => entry.voice === "hint"), "notes off keeps beginner hints");
assert.ok(codesOf(notesOff).includes("B209"));
const hintsOff = build("hints off\nscreen on\nscreen off\ntile screen\nscreen on\nprint at 0,0, \"EDGE\"\nloop forever\n");
assert.ok(!codesOf(hintsOff).some((code) => code.startsWith("B")), hintsOff.warnings.join(" | "));

// The directive lines emit nothing and do not move line numbers.
const plainSource = "text screen\nscreen on\ndisplay off\ndisplay on\nloop forever\n";
assert.equal(build(`quiet M102, M103\n${plainSource}`).asmBody, build(`\n${plainSource}`).asmBody, "quiet must not change generated code");
assert.equal(build(`hints off\nnotes off\n${plainSource}`).asmBody, build(`\n\n${plainSource}`).asmBody);
assert.equal(readQuietDirectives("quiet M102\nwait\n").source, "\nwait\n", "the directive line is blanked, not removed");
assert.equal(readQuietDirectives("asm {\n  quiet M102\n}\n").source, "asm {\n  quiet M102\n}\n", "inline ASM is left alone");
const stillNumbered = transpileAmyForTest("quiet M102\ntext screen\nscreen on\nprint \"HI\"\n");
assert.equal(stillNumbered.ok, false);
assert.match(stillNumbered.log, /^Line 4: /, "line numbers still match the editor after a quiet line");

// --- silencing: the caller (CLI flags arrive as diagnosticOptions) --------------
const viaOptions = build(plainSource, { diagnosticOptions: { quiet: ["M102", "m103"] } });
assert.deepEqual(codesOf(viaOptions), []);
assert.ok(build(plainSource, { diagnosticOptions: { notes: false } }).diagnostics.every((entry) => entry.voice !== "note"));

// --- errors cannot be silenced ---------------------------------------------------
const stillAnError = transpileAmyForTest("quiet B101\nhints off\ntext screen\nprint \"HI\" ' quiet B101\n");
assert.equal(stillAnError.ok, false);
assert.match(stillAnError.log, /Hint B101/);

// --- CLI: HINT / WARN prefixes, flags, JSON report -------------------------------
const temp = mkdtempSync(join(tmpdir(), "amy-voices-"));
try {
  const file = join(temp, "voices.alexis");
  const report = join(temp, "voices.json");
  writeFileSync(file, "screen on\nscreen off\ntile screen\ndisplay off\ndisplay on\nscreen on\nprint at 0,0, \"EDGE\"\nloop forever\n");
  const run = (...flags) => spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), file, "--output", join(temp, `v${flags.length}${flags.join("").replace(/\W/g, "")}.rom`), "--report-json", report, ...flags], { cwd: root, encoding: "utf8" });
  const plain = run();
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stderr, /^HINT line 3: .*\[B209\]$/m);
  assert.match(plain.stderr, /^HINT line 7: .*\[B206\]\n {5}Did you mean: {3}print at 2,0, "EDGE"$/m);
  assert.match(plain.stderr, /^WARN line 5: .*\[M103\]$/m);
  const json = JSON.parse(readFileSync(report, "utf8"));
  const b206 = json.diagnostics.find((entry) => entry.code === "B206");
  assert.deepEqual({ line: b206.line, voice: b206.voice, level: b206.level, severity: b206.severity, example: b206.example },
    { line: 7, voice: "hint", level: "game", severity: "warning", example: 'print at 2,0, "EDGE"' });
  const plainRom = readFileSync(join(temp, "v0.rom"));

  const quiet = run("--quiet", "B206,M103", "--quiet", "M102");
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.doesNotMatch(quiet.stderr, /B206|M103|M102/);
  assert.match(quiet.stderr, /B209/);
  assert.deepEqual(readFileSync(join(temp, "v4quietB206M103quietM102.rom")), plainRom, "silencing a warning must not change the ROM");

  const noHints = run("--no-hints");
  assert.doesNotMatch(noHints.stderr, /^HINT/m);
  assert.match(noHints.stderr, /^WARN/m);
  const noNotes = run("--no-notes");
  assert.doesNotMatch(noNotes.stderr, /^WARN/m);
  assert.match(noNotes.stderr, /^HINT/m);
  const bad = run("--quiet", "everything");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--quiet expects a diagnostic code/);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

console.log(`Diagnostic voices: PASS (${DIAGNOSTIC_CATALOG.length} stable codes; line, project and CLI silencing; hide-upload-show stays silent)`);
