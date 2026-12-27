#!/usr/bin/env node
// Beginner hints: every listed first-day mistake must report its stable code
// on the right line, in plain words, with a "did you mean" correction that
// compiles when it replaces the offending line.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BEGINNER_ERROR_CASES } from "./lib/beginner-mistake-cases.mjs";
import { DIAGNOSTIC_CATALOG } from "../studio/core/compiler/diagnosticCatalog.js";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-beginner-hints-"));

function compile(name, source) {
  const file = join(temp, `${name}.alexis`);
  const report = join(temp, `${name}.json`);
  writeFileSync(file, source);
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(root, "tools/amyc.mjs"), file, "--report-json", report], { cwd: root });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("close", (status) => {
      let build = null;
      try { build = JSON.parse(readFileSync(report, "utf8")); } catch { build = null; }
      done({ status, output, build });
    });
  });
}

// Apply the correction exactly as the hint prints it.
export function applyCorrection(source, diagnostic, fixups = [], insertAfterLine = 0) {
  let lines = source.split("\n");
  const at = diagnostic.line - 1;
  if (diagnostic.insert) {
    if (insertAfterLine) lines.splice(insertAfterLine, 0, diagnostic.example);
    else lines.push(diagnostic.example);
  } else if (diagnostic.example != null) {
    lines.splice(at, 1, diagnostic.example, ...(diagnostic.also ? String(diagnostic.also).split("\n") : []));
  } else if (diagnostic.declare) {
    lines.splice(at, 1);
  }
  let text = lines.join("\n");
  for (const [from, to] of fixups) text = text.replace(from, to);
  if (diagnostic.declare) text = `${diagnostic.declare}\n${text}`;
  if (diagnostic.append) text = `${text}\n${diagnostic.append}\n`;
  return text;
}

async function pool(items, size, worker) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await worker(queue.shift());
  }));
}

try {
  const codes = new Set(DIAGNOSTIC_CATALOG.map((entry) => entry.code));
  assert.equal(codes.size, DIAGNOSTIC_CATALOG.length, "diagnostic codes must be unique");
  const ids = new Set(BEGINNER_ERROR_CASES.map((entry) => entry.id));
  assert.equal(ids.size, BEGINNER_ERROR_CASES.length, "case ids must be unique");
  assert.ok(BEGINNER_ERROR_CASES.length >= 30, "the task asks for 30 or more beginner mistakes");

  let corrected = 0;
  const failures = [];
  await pool(BEGINNER_ERROR_CASES, 3, async (entry) => {
    try {
      await checkCase(entry);
    } catch (error) {
      failures.push(error.message);
    }
  });
  async function checkCase(entry) {
    const result = await compile(entry.id, entry.source);
    assert.equal(result.status, 1, `${entry.id}: the mistake must stop the build\n${result.output}`);
    const diagnostic = result.build?.diagnostics?.[0];
    assert.ok(diagnostic, `${entry.id}: the JSON report must carry the diagnostic\n${result.output}`);
    assert.equal(diagnostic.severity, "error", entry.id);
    assert.equal(diagnostic.code, entry.code, `${entry.id}: expected ${entry.code}\n${result.output}`);
    assert.equal(diagnostic.voice, "hint", entry.id);
    assert.ok([entry.line, ...(entry.lineAlternatives || [])].includes(diagnostic.line),
      `${entry.id}: expected line ${entry.line}, got ${diagnostic.line}\n${result.output}`);
    assert.match(result.output, new RegExp(`Line ${diagnostic.line}:`), `${entry.id}: the console message must name the line`);
    assert.match(result.output, new RegExp(`Hint ${entry.code}: \\S`), `${entry.id}: the console message must carry the hint`);
    assert.ok(codes.has(diagnostic.code), `${entry.id}: ${diagnostic.code} is not in the catalogue`);
    assert.ok(diagnostic.hint.length > 20 && !/\bR1\b|\bNMI\b|\bVRAM\b|\bregister\b/.test(diagnostic.hint.replace(/"[^"]*"/g, "")),
      `${entry.id}: a beginner hint must not use machine words: ${diagnostic.hint}`);
    if (entry.noFix) return;
    assert.ok(diagnostic.example || diagnostic.declare, `${entry.id}: the hint must offer a line to copy\n${result.output}`);
    if (diagnostic.example) assert.match(result.output, /Did you mean:/, entry.id);
    const fixedSource = applyCorrection(entry.source, diagnostic, entry.fixups, entry.insertAfterLine);
    const fixed = await compile(`${entry.id}-fixed`, fixedSource);
    assert.equal(fixed.status, 0, `${entry.id}: the suggested correction must compile.\n--- corrected source ---\n${fixedSource}\n--- compiler ---\n${fixed.output}`);
    corrected += 1;
  }
  assert.equal(failures.length, 0, `${failures.length} case(s) failed:\n\n${failures.join("\n\n")}`);
  console.log(`Beginner hints: PASS (${BEGINNER_ERROR_CASES.length} mistakes with code, line and plain words; ${corrected} suggested corrections compiled)`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
