#!/usr/bin/env node
// A named timer must advance whichever frame-handler shape the program gets.
// With controllers and no sound, hook or frame counter, the compact controller
// handler was selected and carried no timer update: the timer never fired.
import assert from "node:assert/strict";
import { PROFILES, INPUT, requireBios, makeTemp, build, boot, runFrames, peek } from "./machine-test-support.mjs";

if (!requireBios("timer with compact controller handler")) process.exit(0);
const temp = makeTemp("amy-timer-compact");
const source = (reads) => `
project "TIMER COMPACT"
memory "colecovision_legacy_sdcc"
u8 Fired = 0
u8 Seen = 0
timer Beat every 30 ticks

sub start:
  text screen
  screen on
  start timer Beat
  do
    wait
    if timer Beat then Fired = Fired + 1
${reads}
  loop
end sub
`;
try {
  for (const [name, reads] of [
    ["two segments", "    if joypad(1).left then Seen = 1\n    if joypad(1).fire then Seen = 2"],
    ["one segment", "    if joypad(1).left then Seen = 1"]
  ]) {
    for (const profile of PROFILES) {
      const built = build(temp.dir, "timer", source(reads), { profile });
      const core = await boot(built);
      try {
        runFrames(core, 20);
        core.setControllerMask(0, INPUT.LEFT);
        runFrames(core, 185);
        const fired = peek(core, built, "Fired");
        assert.ok(fired >= 6 && fired <= 7, `${name}, ${profile}: a 30-tick timer fires 6 times in about 200 frames, got ${fired}`);
        assert.equal(peek(core, built, "Seen"), 1, `${name}, ${profile}: controllers still decoded`);
      } finally {
        core.destroy();
      }
    }
  }
  console.log("timer with compact controller handler: PASS");
} finally {
  temp.cleanup();
}
