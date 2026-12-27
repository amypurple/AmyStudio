#!/usr/bin/env node
// Guards are omitted in start-up code only while nothing can have turned NMI on. This checks both
// directions: no guard in plain start-up code (so small programs keep their size), and a guard as
// soon as a line could run with NMI on.
import assert from "node:assert/strict";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

function compile(lines) {
  const result = transpileAmyForTest(lines.join("\n"));
  assert.equal(result.ok, true, result.log);
  return result.asmBody;
}
const guarded = /AMY_VDP_REG_GUARD|AMY_VDP_WRITE_REG|AMY_VRAM_WRITE|AMY_VRAM_FILL|AMY_PUT_AT_NMI|AMY_SCREEN_ON_NMI_ANY|AMY_VRAM_BEGIN/;
const tail = ["Hold:", "goto Hold"];

// Unguarded: straight-line start-up, a loop whose body is safe, a call to a routine that cannot enable NMI.
assert.doesNotMatch(compile(["u8 I = 0", "text screen", "backdrop dark blue", 'print at 1,1, "HI"', "cls", "screen on", ...tail]), guarded, "straight-line start-up");
assert.doesNotMatch(compile(["u8 I = 0", "text screen", "for I = 0 to 3", '  print at 1,I, "ROW"', "next", "screen on", ...tail]), guarded, "safe loop");
// A call to a routine that cannot enable NMI keeps the prefix: the `screen on` after it is the plain one.
// (The routine's own statements are compiled guarded: it may be called again with NMI on.)
const safeCall = compile(["text screen", "DrawTitle", "screen on", ...tail, "sub DrawTitle:", "  backdrop dark blue", "end sub"]);
assert.match(safeCall, /call AMY_SCREEN_ON_NMI\b(?!_ANY)/, "screen on after a safe routine call is not the state-testing form");
assert.doesNotMatch(safeCall, /AMY_SCREEN_ON_NMI_ANY/, "call to a safe routine");
assert.doesNotMatch(compile(["u8 I = 0", "sub start:", "  text screen", '  print at 1,1, "HI"', "  screen on", "  while 1", "    wait", "  end while", "end sub"]), guarded, "explicit sub start");

// Guarded: anything that may run with NMI on.
const afterScreenOn = compile(["text screen", "screen on", 'print at 1,1, "HI"', "backdrop 4", ...tail]);
assert.match(afterScreenOn, /(?:call|jp) AMY_VRAM_WRITE/, "print after screen on");
assert.match(afterScreenOn, /(?:call|jp) AMY_VDP_WRITE_REG/, "backdrop after screen on");
assert.match(compile(["text screen", "TurnOn", "backdrop 4", ...tail, "sub TurnOn:", "  nmi on", "end sub"]), /(?:call|jp) AMY_VDP_WRITE_REG/, "after a call to a routine that enables NMI");
assert.match(compile(["u8 I = 0", "text screen", "for I = 0 to 3", "  backdrop 4", "  nmi on", "next", ...tail]), /(?:call|jp) AMY_VDP_WRITE_REG/, "loop whose later line enables NMI");
assert.match(compile(["text screen", "asm {", "    nop", "}", "backdrop 4", ...tail]), /(?:call|jp) AMY_VDP_WRITE_REG/, "after inline ASM");
assert.match(compile(["text screen", "Top:", "backdrop 4", "nmi on", "goto Top"]), /(?:call|jp) AMY_VDP_WRITE_REG/, "after a label that later code jumps to");
assert.match(compile(["text screen", "Draw", "screen on", "Draw", ...tail, "sub Draw:", '  print at 1,1, "HI"', "end sub"]).split("AMY_UPROC_Draw:")[1] || "", /(?:call|jp) AMY_VRAM_WRITE/, "a routine's own statements are guarded (it may be called with NMI on)");
console.log("start-up NMI prefix: PASS (no guard in plain start-up code, guard wherever NMI may be on)");
