#!/usr/bin/env node
// A VBlank that arrives while the $701F marker is set is deferred: the handler returns without
// reading the VDP status. Until now AMY_RELEASE_VDP_GUARD only acknowledged it, so that frame's
// service (controllers, sound, timers, frame counter) never ran: one frame in which the music
// did not advance, 17 to 25 cycle offsets wide per guarded statement.
// Now the release routine enters the generated handler when that handler cannot touch the VDP
// (no `on vblank` hook, no 120-colour service). This test moves each statement one CPU cycle at a
// time across the VBlank and requires, at every offset, that the frame counter (advanced by the
// frame service) equals the number of VBlanks the emulator clock says have happened.
// With a hook the old behaviour is kept on purpose (the release point of a guarded transfer lies
// between the address bytes and the data); the second half pins that choice.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sweepStatement, reportSweep, compileAmy, root } from "./nmi-race-support.mjs";

const FRAME_CYCLES = 59736;      // NTSC, this core: 262 lines of 228 cycles

function frameServiceCheck(core, symbols, info) {
  if (!info) return null;                       // undisturbed reference run
  const elapsed = info.atRaceG2 - info.loadedAt;
  // VBlanks at loopToNmi, loopToNmi + FRAME, ... RaceG2 is reached right after a `wait` returns,
  // a few hundred cycles after a VBlank: never near the boundary.
  const expected = elapsed < info.loopToNmi ? 0 : 1 + Math.floor((elapsed - info.loopToNmi) / FRAME_CYCLES);
  const distance = (elapsed - info.loopToNmi) % FRAME_CYCLES;
  if (distance > FRAME_CYCLES - 3000) return `test cannot decide: RaceG2 reached ${FRAME_CYCLES - distance} cycles before a VBlank`;
  const seen = info.atEnd;
  return seen === expected ? null : `frame service ran ${seen} time(s) for ${expected} VBlank(s)`;
}

// The delay loop is entered right after `wait`; the counter is cleared there by the program.
const source = (stmt, extra = "") => `data Two bytes $48,$49
u16 D = 1
u16 Seen = 0
u16 Base = 0
${extra}
text screen
screen on
GL:
wait
Base = frame
asm {
RaceDly0:
    ld bc,(AMY_UVAR_D)
RaceDly:
    dec bc
    ld a,b
    or c
    jr nz,RaceDly
RacePad:
${"    nop\n".repeat(16)}RaceG0:
}
${stmt}
asm {
RaceG1:
}
wait
asm {
RaceG2:
}
Seen = frame - Base
GEnd:
goto GEnd
`;

const probe = (core, symbols) => {
  const counter = core.readRam(symbols.AMY_FRAME_COUNTER, 2);
  const base = core.readRam(symbols.AMY_UVAR_Base, 2);
  return ((counter[0] | (counter[1] << 8)) - (base[0] | (base[1] << 8))) & 0xFFFF;
};

const cases = [
  { name: "print at (address under the marker, data after)", stmt: 'print at 1,1, "HI"' },
  { name: "put char (marker held across the byte)", stmt: "put char 72 at 1,1" },
  { name: "backdrop (register write)", stmt: "backdrop 4" },
  { name: "fill row", stmt: "fill row 1 from 1 count 2 with $48" },
  { name: "display off (R1 write)", stmt: "display off" }
];
// Handler shapes: frame counter alone (acknowledge-only handler), the full handler with
// controllers.
// A third: sound table and frame counter without controllers, the shape whose handler does
// not save the alternate register set.
const shapes = [
  { label: "counter-only handler", extra: "" },
  { label: "full handler", extra: "u8 Pad = 0", tail: true },
  { label: "sound handler", extra: "", sound: true },
  // A program that uses `update sprites` used to take AMY_RELEASE_VDP_GUARD from the library
  // include, which was not routed: 74 of 630 offsets of `print at` and 94 of 720 of `put char`
  // lost the frame service. Two statements are enough to pin it.
  { label: "program with update sprites", extra: "", sprites: true, cases: 2 }
];

let runs = 0;
for (const shape of shapes) {
  for (const spec of cases.slice(0, shape.cases || cases.length)) {
    let text = source(spec.stmt, shape.extra);
    if (shape.sprites) {
      text = text.replace("text screen\nscreen on", "text screen\nsprites 8x8\nset sprite count 1\nset sprite 0 to 40, 40, 0, 15\nscreen on")
        .replace("GEnd:\ngoto GEnd", "GEnd:\nupdate sprites\ngoto GEnd");
    }
    if (shape.tail) text = text.replace("GEnd:\ngoto GEnd", "GEnd:\nif joypad(1).fire then Pad = 1\ngoto GEnd");
    if (shape.sound) {
      text = text.replace("text screen\nscreen on", "text screen\nset sound table RaceSounds areas 1\nplay sound 1\nscreen on")
        + "\nasm {\nRaceSounds:\n    dw RaceTone,$702B\nRaceTone:\n    db $40,$60,$30,100,$50\n}\n";
    }
    const result = await sweepStatement({
      name: `${shape.label}-${spec.name}`.replace(/[^a-z0-9]+/gi, "-"),
      source: text, probe, check: frameServiceCheck
    });
    console.log(reportSweep(result));
    assert.equal(result.corrupted, 0, `${shape.label}, ${spec.name}: ${result.corrupted} of ${result.runs} runs lost or corrupted\n${result.examples.join("\n")}`);
    runs += result.runs;
  }
}

// Shape of the generated code: handler entered from the release routine without a hook, plain
// acknowledge with one.
const temp = mkdtempSync(join(tmpdir(), "amy-deferred-"));
try {
  const build = (name, text) => {
    writeFileSync(join(temp, `${name}.alexis`), text);
    const out = compileAmy(join(temp, `${name}.alexis`), join(temp, `${name}.rom`), join(temp, `${name}.sym`), { extraArgs: ["--asm", join(temp, `${name}.asm`)] });
    return readFileSync(join(temp, `${name}.asm`), "utf8");
  };
  const release = (asm) => asm.match(/AMY_RELEASE_VDP_GUARD:[\s\S]*?\n\s*\n/)?.[0] || "";
  const withSprites = build("sprites", source('print at 1,1, "HI"').replace("GEnd:\ngoto GEnd", "GEnd:\nupdate sprites\ngoto GEnd"));
  assert.match(release(withSprites), /jp Nmi\b/, "a program with update sprites gets the routed release routine too");
  assert.doesNotMatch(withSprites, /include "src\/alexis_lib\/coleco_vdp_guard\.asm"/, "the unrouted library copy must not be included beside it");
  const plain = release(build("plain", source('print at 1,1, "HI"')));
  assert.match(plain, /jp Nmi\b/, "without a hook the release routine must enter the frame handler");
  assert.doesNotMatch(plain, /in a,\(VDP_CTRL_PORT\)/, "without a hook the release routine must not read the status itself");
  const hooked = release(build("hooked", source('print at 1,1, "HI"', "on vblank Tick") + "\nsub Tick:\n  Seen += 1\nend sub\n"));
  assert.doesNotMatch(hooked, /jp Nmi\b/, "with an on vblank hook the release routine must keep the plain acknowledge");
  assert.match(hooked, /in a,\(VDP_CTRL_PORT\)/);
  const raw = release(build("raw", `u8 T = 0
on nmi Mine raw
text screen
screen on
L:
asm {
    halt
}
display off
display on
goto L
sub Mine:
  asm {
    push af
    ld a,($701F)
    cp $A5
    jr z,MineSkip
    in a,($BF)
MineSkip:
    pop af
  }
end sub
`));
  if (raw) assert.doesNotMatch(raw, /jp Nmi\b/, "with an owned NMI handler there is no Nmi to enter");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`deferred VBlank frame service: PASS (${shapes.length} handler shapes, ${cases.length} statements, ${runs} runs, every cycle offset across the VBlank)`);
void root;
