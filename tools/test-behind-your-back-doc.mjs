#!/usr/bin/env node
// Keeps docs/amy-behind-your-back.md honest. Every section of the page shows a
// small program and names the routines Amy adds for it:
//   <!-- fixture: name -->  followed by a ```basic block
//   <!-- check: name has SYMBOL, SYMBOL -->     must be used in the listing
//   <!-- check: name lacks SYMBOL, SYMBOL -->   must not be (the take-over worked)
// The test compiles each fixture and reads the generated listing. A routine
// that is renamed or no longer linked fails here, so the page gets updated.
// It also checks that every AMY_* name in the page exists in the runtime or
// in one of the listings and that the page links to the raw forms reference.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";
import { generateAsm } from "../studio/core/project.js";

const root = resolve(import.meta.dirname, "..");
const page = readFileSync(join(root, "docs/amy-behind-your-back.md"), "utf8").replace(/\r\n/g, "\n");

const fixtures = new Map();
for (const match of page.matchAll(/<!-- fixture: ([a-z0-9-]+) -->\s*```basic\n([\s\S]*?)```/g)) {
  assert.ok(!fixtures.has(match[1]), `fixture ${match[1]} is defined twice`);
  fixtures.set(match[1], match[2]);
}
assert.ok(fixtures.size >= 12, `expected a fixture per section, found ${fixtures.size}`);

const listings = new Map();
function listingFor(name) {
  if (listings.has(name)) return listings.get(name);
  const source = fixtures.get(name);
  assert.ok(source, `check refers to an unknown fixture: ${name}`);
  const transpiled = transpileAmyForTest(source);
  assert.equal(transpiled.ok, true, `fixture ${name} does not compile: ${transpiled.log}`);
  const project = { sourceLang: "amy", sourceText: source, memoryProfile: "colecovision_legacy_sdcc", projectFiles: [] };
  const asm = generateAsm(project, transpiled.asmBody, transpiled.assets || [], transpiled.metadata || {});
  // Uses only: an EQU line declares a BIOS address whether or not it is called.
  const used = asm.split(/\r?\n/).filter((line) => !/\bEQU\b/i.test(line)).map((line) => line.replace(/;.*$/, "")).join("\n");
  listings.set(name, used);
  return used;
}
const uses = (listing, symbol) => new RegExp(`(?:^|[^A-Za-z0-9_])${symbol}(?:[^A-Za-z0-9_]|$)`, "m").test(listing);

let checks = 0;
const checked = new Set();
for (const match of page.matchAll(/<!-- check: ([a-z0-9-]+) (has|lacks) ([^>]+?) -->/g)) {
  const [, name, mode, list] = match;
  const listing = listingFor(name);
  for (const symbol of list.split(",").map((entry) => entry.trim()).filter(Boolean)) {
    if (mode === "has") assert.ok(uses(listing, symbol), `fixture ${name}: the listing no longer uses ${symbol}; update docs/amy-behind-your-back.md`);
    else assert.ok(!uses(listing, symbol), `fixture ${name}: the listing uses ${symbol}, but the page says taking over removes it`);
    checks += 1;
  }
  checked.add(name);
}
for (const name of fixtures.keys()) assert.ok(checked.has(name), `fixture ${name} has no check line`);

// Every Amy runtime name the page mentions must still exist somewhere.
const runtime = [
  ...readdirSync(join(root, "src/alexis_lib")).filter((file) => file.endsWith(".asm")).map((file) => readFileSync(join(root, "src/alexis_lib", file), "utf8")),
  readFileSync(join(root, "studio/core/project.js"), "utf8"),
  ...listings.values()
].join("\n");
const named = new Set([...page.matchAll(/`(AMY_[A-Z0-9_]+)`/g)].map((match) => match[1]));
assert.ok(named.size >= 8, "the page should name the routines it describes");
for (const symbol of named) assert.ok(runtime.includes(symbol), `docs/amy-behind-your-back.md names ${symbol}, which no longer exists in the runtime`);

// Each number carries its source, and the take-over forms have a reference.
assert.match(page, /\[Raw statement forms\]\(amy-language.md#raw-statement-forms\)/);
assert.doesNotMatch(page, /\*Placeholder: pro NMI control\*/i, "pro NMI control has landed: name the forms, not a placeholder");
for (const form of ["startup minimal", "on nmi Sub raw", "on vblank Sub saving", "controllers manual", "poll controllers", "service vblank", "vdp register N = Value", "poll vdp status"]) {
  assert.ok(page.includes(form), `the page must name the machine-level form: ${form}`);
}
for (const row of page.split("\n").filter((line) => /^\|/.test(line) && /\d[\d,]* (?:cycles|bytes)/.test(line) && !/^\| (?:Mark|What|When)/.test(line))) {
  if (/Handler shape|acknowledge|compact|hook only|full \(label|\| full \|/.test(row)) continue; // the frame handler table cites GI in its lead-in
  assert.match(row, /\bGI\b|\bTA\b|\bRP\b|\bPN\b|\bhere\b|\bread\b/, `a cost row has no source mark: ${row}`);
}

console.log(`Behind-your-back page: PASS (${fixtures.size} fixtures compiled, ${checks} symbol checks, ${named.size} runtime names verified)`);
