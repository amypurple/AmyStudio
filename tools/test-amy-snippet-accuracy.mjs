// Guards what Studio tells people to type. Every autocomplete entry and every
// statement of the language reference goes through the compiler
// (tools/audit-amy-snippets.mjs). Text the compiler names as removed or as
// using a reserved word must not be offered or documented.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const jsonPath = path.join(os.tmpdir(), `amy-snippet-audit-${process.pid}.json`);
const run = spawnSync(process.execPath, ["tools/audit-amy-snippets.mjs", "--json", jsonPath], { cwd: root, encoding: "utf8" });
assert.equal(run.status, 0, run.stderr);
const report = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
fs.rmSync(jsonPath, { force: true });

// The audit compiles each entry alone. These are right in their own setting:
// a function ends with `return Value` on a later line, and `on frame` belongs
// inside a scene.
const inContextOnly = [/^function\b/i, /^on frame\b/i, /^set metasprite\b/i];
const certain = (rows) => rows
  .filter((row) => row.kind === "removed form" || row.kind === "reserved name")
  .filter((row) => !inContextOnly.some((pattern) => pattern.test(row.snippet || row.text)));

const catalog = certain(report.catalog.rejected);
assert.deepEqual(catalog.map((row) => `${row.snippet} -> ${row.log}`), [], "autocomplete offers text the compiler rejects as removed or reserved");
const docs = certain(report.docs.rejected);
assert.deepEqual(docs.map((row) => `line ${row.line}: ${row.text} -> ${row.log}`), [], "the language reference documents text the compiler rejects as removed or reserved");

// Statements the reference documents and that once had no compiler support.
for (const statement of ["halt"]) {
  assert.ok(!report.docs.rejected.some((row) => row.text === statement), `the reference documents '${statement}' and the compiler must accept it`);
}
console.log(`snippet accuracy: ${report.catalog.total} autocomplete entries and ${report.docs.statements} reference statements checked, none removed or reserved: PASS`);
