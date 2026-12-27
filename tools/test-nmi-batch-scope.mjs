#!/usr/bin/env node
// The `nmi off` VRAM batch is lexical. Three defects at cd3b01a:
//   1. the flag leaked into the next sub in the file: a sub called with NMI on lost its wrapper;
//   2. `screen off`, which also disables NMI, did not open a batch;
//   3. reflect / rotate / enlarge pattern ignored the batch.
import assert from "node:assert/strict";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

function compile(lines) {
  const result = transpileAmyForTest(lines.join("\n"));
  assert.equal(result.ok, true, result.log);
  return result.asmBody;
}
function routine(asm, label) {
  const start = asm.indexOf(`${label}:`);
  assert.ok(start >= 0, `missing ${label}`);
  const end = asm.indexOf("\n    ret", start);
  return asm.slice(start, end < 0 ? undefined : end);
}

// 1. The batch ends with the routine.
const leak = compile([
  "data Tiles bytes 1,2,3,4,5,6,7,8",
  "text screen", "screen on",
  "LoadB", "LoadA", "nmi on", "LoadB",
  "EndL:", "goto EndL",
  "sub LoadA:", "  nmi off", "  copy Tiles count 8 to vram.name", "  return", "end sub",
  "sub LoadB:", "  copy Tiles count 8 to vram.name + 32", "  return", "end sub"
]);
assert.equal(leak.match(/call AMY_VRAM_BEGIN/g)?.length, 1, "only the copy outside the batch is wrapped (LoadA's copy is inside it)");
assert.match(routine(leak, "AMY_UPROC_LoadB"), /call AMY_VRAM_BEGIN[\s\S]*call AMY_VRAM_END/, "a later sub, called with NMI on, must keep its wrapper");

// 2. screen off opens a batch; screen on closes it.
const screen = compile([
  "data Tiles bytes 1,2,3,4,5,6,7,8",
  "text screen", "screen on",
  "Again:", "wait",
  "screen off", "copy Tiles count 8 to vram.name", "screen on",
  "asm {", "AfterBatch:", "}",
  "copy Tiles count 8 to vram.name + 32",
  "goto Again"
]);
const [inBatch, afterBatch] = screen.split("AfterBatch:");
assert.doesNotMatch(inBatch.slice(inBatch.indexOf("AMY_ULBL_Again:")), /AMY_VRAM_BEGIN/, "copy after screen off must not be wrapped");
assert.match(afterBatch, /call AMY_VRAM_BEGIN[\s\S]*call AMY_VRAM_END/, "copy after screen on must be wrapped again");

// 3. Pattern transforms follow the same rule.
for (const statement of [
  "reflect pattern 65 to 66 count 1 horizontal",
  "rotate pattern 65 to 66 count 1 90",
  "enlarge pattern 65 to 68 count 1"
]) {
  const transform = compile([
    "text screen", "screen on",
    "Again:", "wait",
    "nmi off", statement, "nmi on",
    "asm {", "AfterBatch:", "}",
    statement,
    "goto Again"
  ]);
  const [batch, after] = transform.split("AfterBatch:");
  assert.doesNotMatch(batch.slice(batch.indexOf("AMY_ULBL_Again:")), /AMY_VRAM_BEGIN/, `${statement}: wrapped inside nmi off`);
  assert.match(after, /call AMY_VRAM_BEGIN[\s\S]*call AMY_VRAM_END/, `${statement}: not wrapped outside the batch`);
}
console.log("nmi off batch scope: PASS (ends with the routine, screen off opens it, pattern transforms follow it)");
