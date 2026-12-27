// `raw decompress <codec> Name to vram.*`: the decoder with no managed VRAM wrapper.
//
// A decompression routine does not need to toggle the interrupt. Its only constraint is to run
// entirely in a window the programmer owns: NMI off (or code that the NMI cannot interrupt), and
// the vertical blank or a blanked display if the decoder writes faster than the active display
// allows. For every codec of the Studio catalogue, plus RLE:
//   - inside a routine that the compiler cannot see as "NMI off", the guarded statement gets the
//     wrapper and the raw one does not;
//   - called with the screen off (display blanked, NMI off), both leave the same VRAM, equal to
//     the original bytes, and no VRAM access is dropped;
//   - the raw call is cheaper by the wrapper (about 500 cycles).
// And once, with NMI on: a small raw decompress right after `wait` fits in the vertical blank,
// writes the right bytes, and the frame hook still runs every frame.
import assert from "node:assert/strict";
import { compressBytes, getCompressionCatalog } from "../studio/core/compression.js";
import { requireBios, makeTemp, build, boot, measure, settle, addressOf, vram, runFrames } from "./raw-form-test-support.mjs";

if (!requireBios("test-raw-decompress-codecs")) process.exit(0);
const temp = makeTemp("amy-raw-decompress");
const amyNames = { bitbuster12: "bitbuster" };
// 256 bytes with runs, repeats and literals, so every codec has matches and literals to decode.
const original = Uint8Array.from({ length: 256 }, (_, index) => (index < 64 ? 0x20 : index < 128 ? 65 + (index & 7) : index < 192 ? (index * 7) & 255 : 65 + ((index >> 2) & 3)));
const data = (name, bytes) => {
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += 16) rows.push(`  ${[...bytes.subarray(offset, offset + 16)].map((value) => `$${value.toString(16).padStart(2, "0")}`).join(",")}`);
  return `data ${name} bytes\n${rows.join("\n")}\nend data`;
};
// One program per codec: the guarded statement in one routine, the raw one in another.
const program = (codec, packed) => `text screen
screen on
wait
screen off
LoadGuarded
LoadRaw
screen on
Done:
goto Done
sub LoadGuarded:
asm {
D0:
}
  decompress ${codec} Packed to vram.name
asm {
D1:
}
  return
end sub
sub LoadRaw:
asm {
D2:
}
  raw decompress ${codec} Packed to vram.name + 384
asm {
D3:
}
  return
end sub
${packed}
`;
const siteOf = (built, from, to) => {
  const lines = built.asm.split(/\r?\n/);
  return lines.slice(lines.findIndex((line) => line.trim() === `${from}:`), lines.findIndex((line) => line.trim() === `${to}:`)).join("\n");
};

const rows = [];
try {
  const codecs = getCompressionCatalog().map(({ codecId }) => codecId).filter((codecId) => codecId !== "raw");
  const cases = [];
  for (const codecId of codecs) cases.push({ codec: amyNames[codecId] ?? codecId, packed: data("Packed", new Uint8Array(await compressBytes(codecId, original))), expected: [...original] });
  // RLE has no packer in the catalogue: 5 x $41, end mark (the stream used by the guard inventory).
  cases.push({ codec: "rle", packed: "asm {\nAMY_UDATA_Packed:\nPacked:\n    db $85,$41,$FF\n}", expected: [0x41, 0x41, 0x41, 0x41, 0x41], source: "Packed" });

  for (const item of cases) {
    const built = build(temp.dir, item.codec, program(item.codec, item.packed));
    const core = await boot(built);
    const guardedRun = measure(core, built, "D0", "D1");
    const rawRun = measure(core, built, "D2", "D3");
    settle(core);
    const guarded = { cycles: guardedRun.cycles, dropped: guardedRun.dropped, bytes: vram(core, 0x1800, item.expected.length), site: siteOf(built, "D0", "D1") };
    const raw = { cycles: rawRun.cycles, dropped: rawRun.dropped, bytes: vram(core, 0x1800 + 384, item.expected.length), site: siteOf(built, "D2", "D3") };
    core.destroy();
    assert.match(guarded.site, /AMY_VRAM_BEGIN/, `${item.codec}: the guarded statement in a routine has the wrapper`);
    assert.equal(/AMY_VRAM_BEGIN|AMY_VRAM_END|NO_NMI|\$701F/.test(raw.site), false, `${item.codec}: the raw statement has no wrapper and no marker`);
    assert.equal(raw.bytes.join(","), item.expected.join(","), `${item.codec}: raw decompress writes the original bytes`);
    assert.equal(guarded.bytes.join(","), item.expected.join(","), `${item.codec}: guarded decompress writes the original bytes`);
    assert.equal(raw.dropped + guarded.dropped, 0, `${item.codec}: no dropped VRAM access with the screen off`);
    const saved = guarded.cycles - raw.cycles;
    assert.ok(saved >= 400 && saved <= 600, `${item.codec}: raw saves the wrapper (${saved} cycles)`);
    rows.push({ codec: item.codec, guarded: guarded.cycles, raw: raw.cycles, saved });
  }

  // NMI on, inside the vertical blank.
  {
    const packed = data("Packed", new Uint8Array(await compressBytes("zx0", original.subarray(64, 104))));
    const built = build(temp.dir, "blank", `u8 Ticks = 0
u8 Loops = 0
on vblank Tick
text screen
screen on
Again:
wait
asm {
D0:
}
raw decompress zx0 Packed to vram.name + 64
asm {
D1:
}
Loops = Loops + 1
goto Again
sub Tick:
  Ticks = Ticks + 1
  return
end sub
${packed}
`);
    const core = await boot(built);
    const measured = measure(core, built, "D0", "D1");
    settle(core);
    assert.deepEqual(vram(core, 0x1840, 40), [...original.subarray(64, 104)], "raw decompress in the blank with NMI on writes the original bytes");
    assert.ok(measured.cycles < 14000, `the decode (${measured.cycles} cycles) fits in the 15,960-cycle vertical blank after the frame service`);
    assert.equal(measured.dropped, 0, "no dropped VRAM access in the blank");
    const read = (name) => core.readRam(addressOf(built, name), 1)[0];
    const before = [read("Ticks"), read("Loops")];
    runFrames(core, 20);
    const ticks = (read("Ticks") - before[0]) & 255;
    const loops = (read("Loops") - before[1]) & 255;
    // runFrames stops on the emulator's frame boundary, not on the NMI: allow one frame either way.
    assert.ok(ticks >= 19 && ticks <= 21, `the frame hook ran every frame (${ticks} in 20 frames)`);
    assert.ok(Math.abs(ticks - loops) <= 1, `one decode per frame, none skipped (${loops} decodes, ${ticks} hooks)`);
    assert.deepEqual(vram(core, 0x1840, 40), [...original.subarray(64, 104)], "still the original bytes after 20 more decodes");
    core.destroy();
    rows.push({ codec: "zx0, 40 bytes, NMI on, in the blank", guarded: "-", raw: measured.cycles, saved: "-" });
  }
  if (process.argv.includes("--table")) {
    console.log("| Codec (256 bytes to the name table) | Guarded cycles | `raw` cycles | Saved |");
    console.log("|---|---:|---:|---:|");
    for (const row of rows) console.log(`| ${row.codec} | ${row.guarded.toLocaleString("en-CA")} | ${row.raw.toLocaleString("en-CA")} | ${row.saved} |`);
  }
  console.log(`test-raw-decompress-codecs: ${cases.length} codecs OK`);
} finally {
  temp.cleanup();
}
