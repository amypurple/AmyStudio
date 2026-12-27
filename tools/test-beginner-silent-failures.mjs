#!/usr/bin/env node
// Mistakes that compile and then fail silently on the console. Each one must
// produce a beginner hint at compile time, from the source alone: the checks
// generate no code, so the build is byte-identical with the hint on or off.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";
import { lintAmySource } from "../studio/core/compiler/sourceLint.js";
import { getDiagnosticInfo } from "../studio/core/compiler/diagnosticCatalog.js";
import { BEGINNER_CLEAN_CASES, BEGINNER_SILENT_CASES } from "./lib/beginner-mistake-cases.mjs";

const root = resolve(import.meta.dirname, "..");

for (const entry of BEGINNER_SILENT_CASES) {
  const result = transpileAmyForTest(entry.source);
  assert.equal(result.ok, true, `${entry.id}: ${result.log}`);
  const hint = result.diagnostics.find((candidate) => candidate.code === entry.code);
  assert.ok(hint, `${entry.id}: expected ${entry.code}, got ${result.warnings.join(" | ") || "nothing"}`);
  assert.equal(hint.line, entry.line, `${entry.id}: line`);
  assert.equal(hint.voice, "hint");
  assert.equal(hint.severity, "warning");
  assert.equal(getDiagnosticInfo(hint.code).severity, "warning");
  assert.doesNotMatch(hint.message.replace(/"[^"]*"/g, ""), /\bR1\b|\bNMI\b|\bVRAM\b|\bVDP\b|name table/i, `${entry.id}: plain words only: ${hint.message}`);
  assert.ok(hint.detail && hint.detail.length > 20, `${entry.id}: a machine detail accompanies the hint`);
  assert.ok(hint.example, `${entry.id}: the hint offers a line to copy`);
  assert.match(result.log, new RegExp(`\\n\\nHints:\\n- line ${entry.line}: `), `${entry.id}: the Studio log lists the hint`);

  // No code is generated for a check: the listing is the same with hints off.
  const silent = transpileAmyForTest(entry.source, { diagnosticOptions: { hints: false } });
  assert.equal(silent.asmBody, result.asmBody, `${entry.id}: the hint must not change generated code`);
  assert.ok(!silent.diagnostics.some((candidate) => candidate.code === entry.code));
  const quietLine = entry.source.split("\n").map((line, index) => (index === entry.line - 1 ? `${line} ' quiet ${entry.code}` : line)).join("\n");
  const quiet = transpileAmyForTest(quietLine);
  assert.ok(!quiet.diagnostics.some((candidate) => candidate.code === entry.code), `${entry.id}: ' quiet ${entry.code} silences the line`);

  // The suggested line, put in place, removes the hint (B205 and B202 add a line).
  const lines = entry.source.split("\n");
  if (entry.code === "B205") lines.splice(entry.line, 0, hint.example);
  else if (entry.code === "B202") lines.splice(lines.length - 1, 0, hint.example);
  else if (entry.code === "B209") lines.splice(0, 2);
  else lines[entry.line - 1] = hint.example;
  const fixed = transpileAmyForTest(lines.join("\n"));
  assert.equal(fixed.ok, true, `${entry.id}: the suggested line must compile: ${hint.example}\n${fixed.log}`);
  assert.ok(!fixed.diagnostics.some((candidate) => candidate.code === entry.code), `${entry.id}: the suggested line must clear the hint: ${hint.example}`);
}

for (const entry of BEGINNER_CLEAN_CASES) {
  const result = transpileAmyForTest(entry.source);
  assert.equal(result.ok, true, `${entry.id}: ${result.log}`);
  assert.deepEqual(result.diagnostics.filter((candidate) => candidate.voice === "hint").map((candidate) => candidate.code), [], `${entry.id}: a correct program gets no hint`);
}

// B206 is reported once per program, however many lines are affected.
const manyEdges = lintAmySource('text screen\nscreen on\nprint at 0,1, "A"\nprint at 1,2, "B"\nprint at 31,3, "C"\n');
assert.deepEqual(manyEdges.filter((hint) => hint.code === "B206").map((hint) => hint.line), [3]);
assert.match(manyEdges[0].message, /2 more lines in this program do the same: 4, 5\./);

// Programmers who took the timing over are left alone by the loop check.
for (const marker of ["nmi off", "screen on no nmi", "on vblank Tick"]) {
  const source = `u8 X\nsub Tick:\nend sub\ntext screen\n${marker}\nscreen on\nMain:\n  X += 1\n  print at 2,2, X\n  goto Main\n`;
  assert.ok(!lintAmySource(source).some((hint) => hint.code === "B205"), `${marker}: no loop hint`);
}
// A loop that leaves through a goto may wait elsewhere: no guess.
assert.ok(!lintAmySource("text screen\nscreen on\nMain:\n  print at 2,2, \"A\"\n  if joypad(1).fire then goto Other\n  goto Main\nOther:\n  wait\n  goto Main\n").some((hint) => hint.code === "B205"));

// Shipped examples: the checks that claim certainty must not fire on working
// programs. (B203 and B206 do fire there; those findings are real and are
// listed in docs/amy-diagnostics.md.)
const examplesDir = join(root, "studio/examples-src");
const certain = new Set(["B201", "B202", "B204", "B205", "B207", "B208"]);
let scanned = 0;
for (const name of readdirSync(examplesDir).filter((file) => file.endsWith(".alexis"))) {
  const hints = lintAmySource(readFileSync(join(examplesDir, name), "utf8"));
  const wrong = hints.filter((hint) => certain.has(hint.code));
  assert.deepEqual(wrong.map((hint) => `${hint.code} line ${hint.line}`), [], `${name}: unexpected hint on a shipped example`);
  scanned += 1;
}
assert.ok(scanned > 800, "the example corpus was not found");

console.log(`Beginner silent failures: PASS (${BEGINNER_SILENT_CASES.length} caught at compile time with no generated code; ${BEGINNER_CLEAN_CASES.length} correct programs and ${scanned} shipped examples stay quiet)`);
