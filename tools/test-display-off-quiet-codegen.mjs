#!/usr/bin/env node
import assert from "node:assert/strict";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

const source = [
  'cartridge "QUIET/DISPLAY/2026"',
  "display off quiet",
  "loop forever",
].join("\n");
const result = transpileAmyForTest(source);
assert.equal(result.ok, true, result.log);
// At the first line of a program NMI is still off, so the register write needs no guard.
assert.match(result.asmBody, /call AMY_MUTE_ALL[\s\S]*and \$BF[\s\S]*call WRITE_REGISTER/);
// Where NMI may be on, the two control bytes go through the guarded writer.
const guarded = transpileAmyForTest(['cartridge "QUIET/DISPLAY/2026"', "text screen", "screen on", "Again:", "display off quiet", "goto Again"].join("\n"));
assert.equal(guarded.ok, true, guarded.log);
assert.match(guarded.asmBody, /call AMY_MUTE_ALL[\s\S]*and \$BF[\s\S]*call AMY_VDP_WRITE_REG/);
assert.match(guarded.asmBody, /AMY_VDP_REG_GUARD EQU 1/);
console.log("display off quiet codegen: PASS");
