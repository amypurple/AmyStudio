#!/usr/bin/env node
import assert from "node:assert/strict";
import { handleSoundSpinnerStatement } from "../studio/core/compiler/soundSpinnerStatementHelpers.js";

let labelCounter = 0;
const result = handleSoundSpinnerStatement({
  line: "play dsound VoiceData step 6",
  rawLine: "play dsound VoiceData step 6",
  emitLoadInt8Into: () => null,
  emitLoadInt8ValueInto: () => null,
  emitLoadInt16IntoHL: () => null,
  tryEvaluateCompileTimeNumericExpression: (token) => /^\d+$/.test(token) ? Number(token) : null,
  normalizeExpression: (value) => String(value),
  makeGeneratedLabel: (prefix) => `AMY_${prefix}_${labelCounter++}`,
  resolveAddressSymbol: (name) => `AMY_UDATA_${name}`
});

assert.equal(result.ok, true);
assert.equal(result.handled, true);
const asm = result.lines.join("\n");
// The playback runs inside the managed wrapper (formerly a 50-byte inline copy that read the VDP
// status after re-enabling the interrupt and so dropped a pending VBlank's frame service).
assert.match(asm, /call AMY_VRAM_BEGIN/);
assert.match(asm, /ld hl,AMY_UDATA_VoiceData/);
assert.match(asm, /ld c,6/);
assert.match(asm, /call AMY_PLAY_DSOUND/);
assert.match(asm, /call AMY_VRAM_END/);
assert.doesNotMatch(asm, /READ_REGISTER/, "the VDP status must not be read around the playback");

const playIndex = asm.indexOf("call AMY_PLAY_DSOUND");
assert.ok(asm.indexOf("call AMY_VRAM_BEGIN") < playIndex, "NMI disable must happen before playback");
assert.ok(asm.indexOf("call AMY_VRAM_END", playIndex) > playIndex, "NMI state restore must happen after playback");

console.log("dsound NMI protection codegen: PASS");
