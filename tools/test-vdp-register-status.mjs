#!/usr/bin/env node
// `vdp register N = Value [direct]` and `poll vdp status [into Var]`.
// Checks code shape in all optimizer profiles, the shadow copies, what a
// status read clears, and reports bytes and cycles against the old bridge
// (`call asm WRITE_REGISTER with ...`).
import assert from "node:assert/strict";
import {
  PROFILES, requireBios, makeTemp, build, expectRefused, boot, runFrames, peek,
  cyclesBetween, bytesBetween, listingAfter
} from "./machine-test-support.mjs";

if (!requireBios("vdp register / status")) process.exit(0);
const temp = makeTemp("amy-vdp-register");

const shapes = `
project "VDP REGISTER SHAPES"
memory "colecovision_legacy_sdcc"
u8 V = 5
u8 S = 0
u8 Done = 0
const Dark = $F1

sub start:
  text screen
  screen on no nmi
  asm {
BridgeBegin:
  }
  call asm WRITE_REGISTER with b = 7, c = $F4
  asm {
BiosConst:
  }
  vdp register 7 = $F4
  asm {
BiosVar:
  }
  vdp register 7 = V
  asm {
DirectConst:
  }
  vdp register 7 = $F6 direct
  asm {
DirectVar:
  }
  vdp register 7 = V direct
  asm {
DirectR1:
  }
  vdp register 1 = $C2 direct
  asm {
BiosR0:
  }
  vdp register 0 = 0
  asm {
StatusInto:
  }
  poll vdp status into S
  asm {
StatusBare:
  }
  poll vdp status
  asm {
ShapesEnd:
  }
  if V = 5 then vdp register 7 = Dark
  Done = 1
  loop forever
end sub
`;

const shadowed = `
project "VDP REGISTER SHADOW"
memory "colecovision_legacy_sdcc"
u8 Done = 0

sub start:
  text screen
  backdrop 4
  screen on no nmi
  asm {
WithShadow:
  }
  vdp register 7 = $0E
  asm {
WithShadowDirect:
  }
  vdp register 7 = $0D direct
  asm {
WithShadowEnd:
  }
  Done = 1
  loop forever
end sub
`;

const status = `
project "VDP STATUS READ"
memory "colecovision_legacy_sdcc"
u8 First = 0
u8 Second = 0
u8 Done = 0
u8 I = 0
data Solid bytes $FF,$FF,$FF,$FF,$FF,$FF,$FF,$FF

sub start:
  tile screen
  sprites 8x8
  copy Solid count 8 to vram.spr_pat
  set sprite count 6
  for I = 0 to 5
    set sprite I to 40, I * 4, 0, 15     ' six solid sprites on the same lines, overlapping
  next
  update sprites
  screen on no nmi
  poll vdp status
  wait 2 frames                          ' with NMI off, wait polls the status itself
  asm {
    ld bc,$3000                          ; let more than one whole frame go by untouched
StatusDelay:
    dec bc
    ld a,b
    or c
    jr nz,StatusDelay
  }
  poll vdp status into First
  poll vdp status into Second
  Done = 1
  loop forever
end sub
`;

try {
  for (const profile of PROFILES) {
    const built = build(temp.dir, "shapes", shapes, { profile });
    assert.deepEqual(listingAfter(built, "BiosConst", 2), ["ld bc,$07F4", "call WRITE_REGISTER"],
      `${profile}: a constant register write is one immediate load and the BIOS call`);
    assert.deepEqual(listingAfter(built, "DirectConst", 4),
      ["ld a,$F6", "out (VDP_CTRL_PORT),a", "ld a,$87", "out (VDP_CTRL_PORT),a"],
      `${profile}: the direct form is two port writes and nothing else`);
    assert.deepEqual(listingAfter(built, "DirectR1", 5),
      ["ld a,$C2", "ld (VDP_R1_SHADOW),a", "out (VDP_CTRL_PORT),a", "ld a,$81", "out (VDP_CTRL_PORT),a"],
      `${profile}: a direct write to register 1 keeps the OS7 copy at $73C4`);
    assert.deepEqual(listingAfter(built, "StatusBare", 1), ["in a,(VDP_CTRL_PORT)"], `${profile}: bare status read`);
    assert.doesNotMatch(built.asm, /AMY_VDP_R7_SHADOW/, `${profile}: no register 7 shadow in a program that has no backdrop statement`);
    assert.equal(bytesBetween(built, "BiosConst", "BiosVar"), 6, `${profile}: constant BIOS form is 6 bytes`);
    assert.equal(bytesBetween(built, "DirectConst", "DirectVar"), 8, `${profile}: constant direct form is 8 bytes`);
    assert.equal(bytesBetween(built, "StatusBare", "ShapesEnd"), 2, `${profile}: bare status read is 2 bytes`);

    const core = await boot(built);
    try {
      for (let frame = 0; frame < 30 && peek(core, built, "Done") !== 1; frame += 1) core.runFrame();
      assert.equal(peek(core, built, "Done"), 1, `${profile}: program completed`);
      assert.equal(core.readVdpRegister(7), 0xF1, `${profile}: inline form after 'then' wrote register 7`);
      assert.equal(core.readVdpRegister(1), 0xC2, `${profile}: register 1 written`);
      assert.equal(core.readRam(0x73C4, 1)[0], 0xC2, `${profile}: register 1 copy coherent after a direct write`);
      assert.equal(core.readRam(0x73C3, 1)[0], 0x00, `${profile}: register 0 copy maintained by the BIOS form`);
    } finally {
      core.destroy();
    }
  }

  const built = build(temp.dir, "shapes", shapes);
  const core = await boot(built);
  let bridge;
  let biosConst;
  let directConst;
  let directVar;
  let statusInto;
  try {
    bridge = cyclesBetween(core, built, "BridgeBegin", "BiosConst");
    biosConst = cyclesBetween(core, built, "BiosConst", "BiosVar");
    cyclesBetween(core, built, "BiosVar", "DirectConst");
    directConst = cyclesBetween(core, built, "DirectConst", "DirectVar");
    directVar = cyclesBetween(core, built, "DirectVar", "DirectR1");
    cyclesBetween(core, built, "DirectR1", "BiosR0");
    cyclesBetween(core, built, "BiosR0", "StatusInto");
    statusInto = cyclesBetween(core, built, "StatusInto", "StatusBare");
  } finally {
    core.destroy();
  }
  const bridgeBytes = bytesBetween(built, "BridgeBegin", "BiosConst");
  assert.ok(biosConst < bridge, "the statement is faster than the BIOS bridge");
  assert.ok(directConst <= 60, `direct constant write stays under 60 cycles, measured ${directConst}`);
  assert.ok(bridgeBytes > 6, "the statement is smaller than the bridge");

  for (const profile of PROFILES) {
    const withShadow = build(temp.dir, "shadowed", shadowed, { profile });
    assert.deepEqual(listingAfter(withShadow, "WithShadow", 5),
      ["ld a,$0E", "ld (AMY_VDP_R7_SHADOW),a", "ld c,a", "ld b,7", "call WRITE_REGISTER"],
      `${profile}: with a backdrop statement in the program, register 7 keeps Amy's shadow`);
    const shadowCore = await boot(withShadow);
    try {
      for (let frame = 0; frame < 30 && peek(shadowCore, withShadow, "Done") !== 1; frame += 1) shadowCore.runFrame();
      assert.equal(shadowCore.readVdpRegister(7), 0x0D, `${profile}: register 7 value`);
      assert.equal(shadowCore.readRam(withShadow.symbols.get("AMY_VDP_R7_SHADOW"), 1)[0], 0x0D, `${profile}: register 7 shadow coherent`);
    } finally {
      shadowCore.destroy();
    }
  }

  // What a status read does: it returns and clears the frame flag (bit 7),
  // the fifth-sprite flag (bit 6) and the coincidence flag (bit 5).
  const statusBuilt = build(temp.dir, "status", status);
  const statusCore = await boot(statusBuilt);
  let first;
  let second;
  try {
    for (let frame = 0; frame < 60 && peek(statusCore, statusBuilt, "Done") !== 1; frame += 1) statusCore.runFrame();
    assert.equal(peek(statusCore, statusBuilt, "Done"), 1, "status program completed");
    first = peek(statusCore, statusBuilt, "First");
    second = peek(statusCore, statusBuilt, "Second");
  } finally {
    statusCore.destroy();
  }
  assert.equal(first & 0x80, 0x80, `first read sees the frame flag, got $${first.toString(16)}`);
  assert.equal(first & 0x40, 0x40, `first read sees the fifth-sprite flag, got $${first.toString(16)}`);
  assert.equal(first & 0x20, 0x20, `first read sees the coincidence flag, got $${first.toString(16)}`);
  assert.equal(second & 0xE0, 0x00, `a read clears all three flags; the next read got $${second.toString(16)}`);

  expectRefused(temp.dir, "bad-register", `project "X"\nmemory "colecovision_legacy_sdcc"\nsub start:\n  vdp register 8 = 1\nend sub\n`,
    /Line 4: vdp register needs a constant register number 0\.\.7/);
  expectRefused(temp.dir, "bad-value", `project "X"\nmemory "colecovision_legacy_sdcc"\nsub start:\n  vdp register 7 = 256\nend sub\n`,
    /Line 4: vdp register value must fit in one byte/);

  console.log(`vdp register: bridge ${bridgeBytes} bytes / ${bridge} cycles; statement 6 bytes / ${biosConst} cycles; direct 8 bytes / ${directConst} cycles (variable: ${directVar}); poll vdp status into: 5 bytes / ${statusInto} cycles`);
  console.log(`vdp status: first read $${first.toString(16)}, next read $${second.toString(16)}`);
  console.log("vdp register and status: PASS");
} finally {
  temp.cleanup();
}
