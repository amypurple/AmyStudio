#!/usr/bin/env node
// docs/amy-diagnostics.md lists every stable code exactly once with the
// catalogue's level and title, and documents each way to silence a message.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DIAGNOSTIC_CATALOG } from "../studio/core/compiler/diagnosticCatalog.js";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

const root = resolve(import.meta.dirname, "..");
const page = readFileSync(join(root, "docs/amy-diagnostics.md"), "utf8");
const rows = new Map([...page.matchAll(/^\| ([BM][0-9]{3}) \| (\w+) \| (.+?) \|$/gm)].map((match) => [match[1], { level: match[2], title: match[3] }]));
for (const entry of DIAGNOSTIC_CATALOG) {
  const row = rows.get(entry.code);
  assert.ok(row, `${entry.code} is missing from docs/amy-diagnostics.md`);
  assert.equal(row.level, entry.level, `${entry.code}: level`);
  assert.equal(row.title, entry.title, `${entry.code}: title`);
}
assert.equal(rows.size, DIAGNOSTIC_CATALOG.length, "the page lists a code that is not in the catalogue");
for (const phrase of ["' quiet M102", "quiet B206, M107", "hints off", "notes off", "--quiet", "--no-hints", "--no-notes"]) {
  assert.ok(page.includes(phrase), `the page must document: ${phrase}`);
}
// The samples shown in the page are what the compiler prints.
const sample = transpileAmyForTest('text screen\nscreen on\nprint "HI"\n');
for (const line of sample.log.split("\n")) assert.ok(page.includes(line), `the page's error sample is out of date; the compiler now prints: ${line}`);
// The silencing examples compile and silence.
const quiet = transpileAmyForTest("quiet B206, M107\nhints off\ntext screen\nscreen on\ndisplay off        ' quiet M102\n' quiet B206\nprint at 0,23, \"EDGE TO EDGE\"\nloop forever\n");
assert.equal(quiet.ok, true, quiet.log);
assert.deepEqual(quiet.diagnostics, []);
console.log(`Diagnostics page: PASS (${rows.size} codes match the catalogue)`);
