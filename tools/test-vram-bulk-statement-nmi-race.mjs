#!/usr/bin/env node
// Bulk and read statements that set a VRAM address and had no protection at cd3b01a (see
// test-vram-statement-nmi-race.mjs). The long ones are swept across their address set-up.
// The read statements are checked in RAM: a split address pair made them read the wrong cells.
// Also checks that where NMI is known to be off the statements keep the plain OS7 calls.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sweepStatement, reportSweep, compileAmy } from "./nmi-race-support.mjs";

const readsHi = (core, symbols) => {
  const bytes = [...core.readRam(symbols.AMY_UVAR_Buf, 2)];
  return bytes[0] === 0x48 && bytes[1] === 0x49 ? null : `Buf = ${bytes.map((value) => `$${value.toString(16)}`).join(",")} (expected $48,$49)`;
};
const cases = [
  { name: "cls", pre: 'print at 1,1, "HI"', stmt: "cls", window: [-40, 400], expectVram: [[0x1821, [0x20, 0x20]]] },
  { name: "define chars", decl: "data Tile8 bytes 1,2,3,4,5,6,7,8", stmt: "define chars Tile8 at 65 count 1", window: [-40, 700], expectVram: [[65 * 8, [1, 2, 3, 4, 5, 6, 7, 8]]] },
  { name: "set text colors", stmt: "set text colors white on blue", window: [-40, 600], expectVram: [[0x2000, [0xF4, 0xF4]]] },
  { name: "load default ascii", stmt: "load default ascii", window: [-40, 400] },
  { name: "get count", decl: "u8 Buf[4]", pre: 'print at 1,1, "HI"', stmt: "get count 2 at 1,1 into Buf", check: readsHi },
  { name: "copy vram to RAM", decl: "u8 Buf[4]", pre: 'print at 1,1, "HI"', stmt: "copy vram.name + 33 count 2 to Buf", check: readsHi }
];

let runs = 0;
for (const spec of cases) {
  const result = await sweepStatement({ ...spec, name: spec.name.replace(/[^a-z0-9]+/gi, "-") });
  console.log(reportSweep(result));
  assert.equal(result.corrupted, 0, `${spec.name}: ${result.corrupted} of ${result.runs} runs corrupted\n${result.examples.join("\n")}`);
  assert.ok(result.runs >= 108, `${spec.name}: only ${result.runs} runs`);
  runs += result.runs;
}

// No guard where NMI cannot be on: the start-up prefix and an explicit `nmi off` batch.
const temp = mkdtempSync(join(tmpdir(), "amy-vram-guard-policy-"));
try {
  const build = (name, source) => {
    writeFileSync(join(temp, `${name}.alexis`), source);
    compileAmy(join(temp, `${name}.alexis`), join(temp, `${name}.rom`), join(temp, `${name}.sym`), { extraArgs: ["--asm", join(temp, `${name}.asm`)] });
    return readFileSync(join(temp, `${name}.asm`), "utf8");
  };
  const guardNames = /\bAMY_(?:VRAM_WRITE|VRAM_FILL|PUT_AT_NMI|RELEASE_VDP_GUARD|VDP_WRITE_REG|VRAM_SET_WRITE_ADDR)\b/;
  const startup = build("startup", 'data Two bytes $48,$49\ntext screen\ncls\nprint at 1,1, "HI"\nput Two count 2 at 1,2\nfill row 3 from 1 count 2 with $48\nscreen on\nHold:\ngoto Hold\n');
  assert.doesNotMatch(startup, guardNames, "start-up code before the first screen on must not link any guard");
  const batch = build("batch", 'data Two bytes $48,$49\ntext screen\nscreen on\nAgain:\nwait\nnmi off\nprint at 1,1, "HI"\nput Two count 2 at 1,2\ncls\nnmi on\ngoto Again\n');
  assert.doesNotMatch(batch, /\bAMY_(?:VRAM_WRITE|VRAM_FILL|PUT_AT_NMI|VRAM_SET_WRITE_ADDR)\b/, "statements inside an nmi off batch must keep the plain OS7 calls");
  const live = build("live", 'text screen\nscreen on\nAgain:\nwait\nprint at 1,1, "HI"\ngoto Again\n');
  assert.match(live, /call AMY_VRAM_WRITE\b/, "print at with NMI on must use the guarded writer");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`VRAM bulk statement NMI race: PASS (${cases.length} statements, ${runs} runs; no guard where NMI is known off)`);
