// Known display-off windows: ordinary statements use exact fast twins of the OS7 transfers.
//
// Where the compiler has proved, from straight-line code, that the display is blanked and the
// VBlank NMI is off, `copy`, `fill`, `print`, `put ... count`, `define chars/colors`, `cls` and
// `copy vram ... to` go through AMY_FAST_* instead of OS7 WRITE_VRAM / FILL_VRAM / READ_VRAM.
//
// The proof that nothing but speed changes: the complete list of VDP port accesses (control
// writes, data writes, data reads, status reads, with their values and their order) is identical
// to the list of the same program compiled the old way; so are VRAM, the VDP registers and the
// RAM the statements read into. The old way is obtained from the same compiler by a label inside
// the window, which ends the proof and brings back the OS7 calls.
import assert from "node:assert/strict";
import { requireBios, makeTemp, build, boot, traceVdpPorts, settle, vramDigest, addressOf, PROFILES } from "./raw-form-test-support.mjs";

if (!requireBios("test-display-off-window")) process.exit(0);
const temp = makeTemp("amy-display-off");
const bytes = (count, seed) => Array.from({ length: count }, (_, index) => (index * seed + (index >> 4)) & 255).join(",");
const windowProgram = (breakProof) => `data Small bytes ${bytes(16, 7)}
data Page bytes ${bytes(256, 13)}
data Big bytes ${bytes(300, 29)}
u8 V = 123
u8 C8 = 255
u16 N = 257
u8 Buf[40]
text screen
screen on
wait
screen off
${breakProof ? "ProofEndsHere:" : ""}
asm {
W0:
}
cls
copy Small count 16 to vram.name + 32
copy Page count 256 to vram.pattern + 1024
copy Big count 300 to vram.pattern + 1536
copy Big count C8 to vram.name + 64
copy Big count N to vram.pattern + 2048
fill $41 count 1 to vram.name + 400
fill $42 count 256 to vram.name + 420
fill $43 count 700 to vram.color
print at 1,12, "DISPLAY OFF"
print at 1,13, V
put Small count 16 at 2,14
define chars Small at 200 count 2
copy vram.name + 32 count 16 to Buf
copy vram.pattern + 1024 count 24 to Buf + 16
asm {
W1:
}
screen on
Done:
goto Done
`;
const listed = (built, from, to) => {
  const lines = built.asm.split(/\r?\n/);
  return lines.slice(lines.findIndex((line) => line.trim() === `${from}:`), lines.findIndex((line) => line.trim() === `${to}:`)).join("\n");
};
const OS7 = /call (?:WRITE_VRAM|FILL_VRAM|READ_VRAM|AMY_COPY_BYTES_TO_VRAM|AMY_GET_VRAM|AMY_PUT_AT|AMY_DEFINE_MODE2_THIRDS)\b/;

try {
  // 1. Same port traffic, same result, fewer cycles.
  const fast = build(temp.dir, "fast", windowProgram(false));
  const os7 = build(temp.dir, "os7", windowProgram(true));
  assert.equal(OS7.test(listed(fast, "W0", "W1")), false, "inside the window every transfer uses a fast twin");
  assert.match(listed(fast, "W0", "W1"), /call AMY_FAST_WRITE[\s\S]*call AMY_FAST_FILL[\s\S]*call AMY_FAST_READ/);
  assert.equal(/AMY_FAST_/.test(listed(os7, "W0", "W1")), false, "a label inside the window ends the proof: OS7 calls");
  const run = async (built) => {
    const core = await boot(built);
    const traced = traceVdpPorts(core, built, "W0", "W1");
    settle(core);
    const state = { vram: vramDigest(core), registers: [...core.getVdpRegisters()].join(","), buffer: [...core.readRam(addressOf(built, "Buf"), 40)].join(",") };
    core.destroy();
    return { ...traced, ...state };
  };
  const fastRun = await run(fast);
  const os7Run = await run(os7);
  assert.equal(fastRun.trace.length, os7Run.trace.length, `same number of VDP port accesses (${os7Run.trace.length})`);
  const firstDifference = fastRun.trace.findIndex((entry, index) => entry !== os7Run.trace[index]);
  assert.equal(firstDifference, -1, firstDifference < 0 ? "" : `VDP access ${firstDifference}: ${fastRun.trace[firstDifference]} against ${os7Run.trace[firstDifference]}`);
  assert.ok(fastRun.trace.filter((entry) => entry === "r BF").length >= 3, "the status reads of OS7 FILL_VRAM are part of the comparison");
  assert.equal(fastRun.vram, os7Run.vram, "same VRAM");
  assert.equal(fastRun.registers, os7Run.registers, "same VDP registers");
  assert.equal(fastRun.buffer, os7Run.buffer, "same bytes read back into RAM");
  assert.equal(fastRun.dropped, 0, "no dropped VRAM access with the display off");
  assert.ok(fastRun.cycles < os7Run.cycles * 0.7, `window: ${fastRun.cycles} cycles against ${os7Run.cycles}`);
  for (const profile of PROFILES.filter((name) => name !== "balanced")) {
    const built = build(temp.dir, `fast-${profile}`, windowProgram(false), { profile });
    const result = await run(built);
    assert.equal(result.trace.join("|"), os7Run.trace.join("|"), `${profile}: same VDP port traffic as the OS7 build`);
    assert.equal(result.vram, os7Run.vram, `${profile}: same VRAM`);
  }

  // 2. Where the proof holds, and where it does not.
  const scope = build(temp.dir, "scope", `data Small bytes ${bytes(16, 7)}
u8 I = 0
u8 Flag = 1
text screen
asm {
A0:
}
copy Small count 16 to vram.name + 32
asm {
A1:
}
screen on
wait
display off
asm {
B0:
}
copy Small count 16 to vram.name + 64
asm {
B1:
}
nmi off
asm {
C0:
}
copy Small count 16 to vram.name + 96
for I = 0 to 3
  put Small count 16 at 0,I
next
asm {
C1:
}
Helper
asm {
D0:
}
copy Small count 16 to vram.name + 128
asm {
D1:
}
nmi on
display on
wait
screen off
for I = 0 to 1
asm {
E0:
}
  copy Small count 16 to vram.name + 160
asm {
E1:
}
  screen on
  screen off
next
screen on
wait
if Flag = 1 then
  screen off
asm {
F0:
}
  copy Small count 16 to vram.name + 192
asm {
F1:
}
  screen on
end if
Done:
goto Done
sub Helper:
asm {
G0:
}
  copy Small count 16 to vram.name + 224
asm {
G1:
}
  return
end sub
`);
  const twin = (from, to) => /AMY_FAST_/.test(listed(scope, from, to));
  assert.equal(twin("A0", "A1"), true, "start-up code: the display has not been turned on yet");
  assert.equal(twin("B0", "B1"), false, "display off with NMI on: the guarded form stays");
  assert.match(listed(scope, "B0", "B1"), /AMY_VRAM_BEGIN/);
  assert.equal(twin("C0", "C1"), true, "display off and nmi off, including a loop whose body is safe");
  assert.equal(twin("D0", "D1"), false, "after a call the display state is not proved");
  assert.equal(twin("E0", "E1"), false, "inline ASM and a loop that turns the display on end the proof");
  assert.equal(twin("F0", "F1"), false, "screen off under an if does not open a window");
  assert.equal(twin("G0", "G1"), false, "a routine called from the window is compiled the ordinary way");

  console.log(`test-display-off-window: OK (${os7Run.trace.length} VDP port accesses identical; window ${os7Run.cycles} -> ${fastRun.cycles} cycles)`);
} finally {
  temp.cleanup();
}
