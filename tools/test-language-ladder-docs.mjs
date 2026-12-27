#!/usr/bin/env node
// docs/amy-language.md: each statement family opens with the three-rung box
// (beginner / game / machine), the raw forms are documented, the machine-level
// forms are named on the Machine rung, and the reference text for beep, psg, at/align and
// data-block sound tables compiles as written.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

const root = resolve(import.meta.dirname, "..");
const page = readFileSync(join(root, "docs/amy-language.md"), "utf8").replace(/\r\n/g, "\n");

const FAMILIES = ["Variables and Declarations", "Screen / Graphics / VDP", "Text Output", "Sprites", "Input",
  "Sound and Music", "Timing", "Data and ROM Assets", "Inline ASM"];
for (const family of FAMILIES) {
  const start = page.indexOf(`\n## ${family}\n`);
  assert.ok(start >= 0, `family heading missing: ${family}`);
  const next = page.indexOf("\n## ", start + 4);
  const section = page.slice(start, next < 0 ? undefined : next);
  const box = section.match(/> \*\*Which form is for you\?\*\*\n>\n((?:> .*\n|>\n)+)/);
  assert.ok(box && section.indexOf(box[0]) < 600, `${family}: the ladder box must open the section`);
  for (const rung of ["Beginner", "Game", "Machine"]) assert.match(box[1], new RegExp(`^> \\| ${rung} \\| .+ \\| .+ \\|$`, "m"), `${family}: ${rung} rung`);
}
assert.match(page, /\n## Three rungs: beginner, game, machine\n/);
assert.match(page, /\n### Raw statement forms\n/);
assert.doesNotMatch(page, /\*Placeholder: raw forms/i);
// Pro NMI control has landed: its forms are named on the Machine rung, not as a placeholder.
assert.equal((page.match(/\*Placeholder: pro NMI control/g) || []).length, 0, "pro NMI control is no longer a placeholder");
for (const [family, form] of [["Screen / Graphics / VDP", "vdp register N = Value"], ["Input", "controllers manual"], ["Timing", "on nmi Sub raw"]]) {
  const start = page.indexOf(`\n## ${family}\n`);
  assert.ok(page.slice(start, start + 2500).includes(form), `${family}: the Machine rung must name ${form}`);
}
assert.match(page, /\n## Machine-Level Control\n/);
for (const link of ["amy-first-hour.md", "amy-diagnostics.md", "amy-behind-your-back.md"]) assert.ok(page.includes(`(${link})`), `link to ${link}`);

// The statements named on the beginner rung are real: each compiles.
const compiles = (source, label) => {
  const result = transpileAmyForTest(source);
  assert.equal(result.ok, true, `${label} does not compile:\n${source}\n${result.log}`);
  return result;
};
const blockAfter = (heading) => {
  const at = page.indexOf(heading);
  assert.ok(at >= 0, `missing heading: ${heading}`);
  return page.slice(at).match(/```basic\n([\s\S]*?)```/)[1];
};
const head = "text screen\nscreen on\n";
compiles(`u16 Pitch = 300\n${head}${blockAfter("### A first sound: `beep`")}`, "beep block");
compiles(`${head}${blockAfter("### Direct sound chip control: `psg`")}`, "psg block");
compiles(`${head}${blockAfter("### Sound tables as data blocks")}`, "sound table block");
const placed = compiles(`${blockAfter("#### Placing a variable: `at` and `align`")}${head}`, "at/align block");
assert.match(placed.asmBody, /AMY_UVAR_Ring\s+EQU\s+\$7100\b/i, "the page says Ring is aligned to a 256-byte boundary");
assert.match(placed.asmBody, /AMY_UVAR_State\s+EQU\s+\$7300\b/i);

// The order rule the page describes, and the message it promises.
const wrongOrder = transpileAmyForTest(`u8 State at $7300\nu8 Ring[32] align 256\n${head}`);
assert.equal(wrongOrder.ok, false);
assert.match(wrongOrder.log, /^Line 2: Out of user RAM while allocating Ring/);
assert.match(wrongOrder.log, /Hint B133: This is about order, not about memory being full\. "u8 State at \$7300" \(line 1\)/);
assert.match(wrongOrder.log, /move this line above line 1/);
assert.match(wrongOrder.log, /Put this line at the top of the program: {3}u8 Ring\[32\] align 256/);
// A real shortage of RAM keeps its plain message.
const reallyFull = transpileAmyForTest(`u8 Big[2000]\n${head}`);
assert.equal(reallyFull.ok, false);
assert.doesNotMatch(reallyFull.log, /B133/);

console.log(`Language reference ladder: PASS (${FAMILIES.length} families with three rungs; beep, psg, at/align and sound-table text compiles)`);
