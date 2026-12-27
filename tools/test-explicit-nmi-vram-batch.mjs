#!/usr/bin/env node
import assert from "node:assert/strict";

import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

function compile(source) {
  const result = transpileAmyForTest(source);
  assert.equal(result.ok, true, result.log);
  return result.asmBody;
}

// Before the first `screen on` NMI is still off (start-up state): no wrapper is needed, and
// none is emitted since the repair of the batch rule (it used to be emitted "just in case").
const startup = compile(`
memory "colecovision_legacy_sdcc"
data Tiles bytes 1,2,3,4,5,6,7,8
tile screen
copy Tiles count 8 to vram.pattern + 1024
screen on
`);
assert.doesNotMatch(startup, /call AMY_VRAM_BEGIN/i);
// The check is about the wrapper (none in start-up code). The transfer itself is OS7 WRITE_VRAM,
// or its exact fast twin where the compiler also knows the display is off (known display-off windows).
assert.match(startup, /call (?:WRITE_VRAM|AMY_FAST_WRITE|AMY_FAST_COPY)\b/i);

// Where NMI may be on, the managed wrapper protects the upload.
const managed = compile(`
memory "colecovision_legacy_sdcc"
data Tiles bytes 1,2,3,4,5,6,7,8
tile screen
screen on
Again:
copy Tiles count 8 to vram.pattern + 1024
goto Again
`);
assert.match(managed, /call AMY_VRAM_BEGIN[\s\S]*call WRITE_VRAM[\s\S]*call AMY_VRAM_END/i);

const explicit = compile(`
memory "colecovision_legacy_sdcc"
data Tiles bytes 1,2,3,4,5,6,7,8
tile screen
nmi off
copy Tiles count 8 to vram.pattern + 1024
nmi on
screen on
`);
assert.doesNotMatch(explicit, /call AMY_VRAM_BEGIN/i);
assert.doesNotMatch(explicit, /call AMY_VRAM_END/i);
assert.match(explicit, /call (?:WRITE_VRAM|AMY_FAST_WRITE|AMY_FAST_COPY)\b/i);   // fast twin when the display is known off as well

const restored = compile(`
memory "colecovision_legacy_sdcc"
data Tiles bytes 1,2,3,4,5,6,7,8
tile screen
nmi off
copy Tiles count 8 to vram.pattern + 1024
nmi on
copy Tiles count 8 to vram.pattern + 2048
screen on
`);
assert.match(restored, /call AMY_ENABLE_NMI[\s\S]*call AMY_VRAM_BEGIN[\s\S]*call WRITE_VRAM[\s\S]*call AMY_VRAM_END/i);

const screenRestored = compile(`
memory "colecovision_legacy_sdcc"
data Tiles bytes 1,2,3,4,5,6,7,8
tile screen
nmi off
copy Tiles count 8 to vram.pattern + 1024
screen on
copy Tiles count 8 to vram.pattern + 2048
`);
assert.match(screenRestored, /call AMY_SCREEN_ON[\s\S]*call AMY_VRAM_BEGIN[\s\S]*call WRITE_VRAM[\s\S]*call AMY_VRAM_END/i);

console.log("explicit NMI VRAM batch tests passed");
