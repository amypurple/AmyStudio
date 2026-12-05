import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const compiler = process.env.AMY_VSCODE_COMPILER
  ? resolve(process.env.AMY_VSCODE_COMPILER)
  : resolve(root, "toolchain", "tools", "amyc.mjs");

assert.ok(existsSync(compiler), `Missing staged compiler: ${compiler}`);
const version = JSON.parse(readFileSync(resolve(root, "toolchain", "VERSION.json"), "utf8"));
assert.match(version.version || "", /^\d+\.\d+\.\d+$/, "Staged toolchain must carry its package version");
assert.equal(version.label, `amy-studio-vscode-${version.version}`, "Staged toolchain label must identify its version");
const zx0Module = resolve(root, "toolchain", "studio", "vendor", "retrocompress-lite", "js", "codecs", "zx0.js");
const amyzModule = resolve(root, "toolchain", "studio", "vendor", "retrocompress-lite", "js", "codecs", "amyz.js");
const compressionModule = resolve(root, "toolchain", "studio", "core", "compression.js");
const soundNotesModule = resolve(root, "toolchain", "studio", "core", "colecoSoundNotes.js");
assert.ok(existsSync(zx0Module), `Missing staged host-side ZX0 compressor: ${zx0Module}`);
assert.ok(existsSync(amyzModule), `Missing staged host-side AMYZ compressor: ${amyzModule}`);
assert.ok(existsSync(compressionModule), `Missing staged build-side compression module: ${compressionModule}`);
assert.ok(existsSync(soundNotesModule), `Missing staged build-side sound module: ${soundNotesModule}`);
assert.ok(existsSync(resolve(root, "toolchain", "include", "fujinet_mailbox.inc")), "Missing staged FujiNet mailbox include");
const { ZX0Codec } = await import(pathToFileURL(zx0Module).href);
const zx0 = new ZX0Codec();
const zx0Input = Uint8Array.from({ length: 320 }, (_, index) => (index >> 3) & 0x0F);
const zx0Packed = await zx0.compress(zx0Input);
assert.deepEqual([...await zx0.decompress(zx0Packed)], [...zx0Input], "Staged ZX0 compressor round trip");
const { AMYZCodec } = await import(pathToFileURL(amyzModule).href);
const amyz = new AMYZCodec();
const amyzInput = Uint8Array.from({ length: 768 }, (_, index) => ((index >> 4) ^ index) & 0x3F);
const amyzPacked = await amyz.compress(amyzInput);
assert.deepEqual([...await amyz.decompress(amyzPacked)], [...amyzInput], "Staged AMYZ compressor round trip");

function compile(name, source, expected = {}) {
  const directory = mkdtempSync(resolve(tmpdir(), "amy-vscode-test-"));
  const input = resolve(directory, "main.alexis");
  writeFileSync(input, source, "utf8");
  const result = spawnSync(process.execPath, [
    compiler,
    input,
    "--opt", "balanced",
    "--asm", resolve(directory, "main.asm"),
    "--rom", resolve(directory, "main.rom"),
  ], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const message = `${result.stdout}\n${result.stderr}`;
  const report = { ok: result.status === 0, message };
  rmSync(directory, { recursive: true, force: true });
  if (expected.error) {
    assert.equal(report.ok, false, `${name}: expected a diagnostic`);
    assert.match(report.message, expected.error, `${name}: wrong diagnostic`);
  } else {
    assert.equal(report.ok, true, `${name}: ${report.message}`);
  }
}

compile("AMYZ direct to VRAM", `
data Packed bytes = ${Array.from(amyzPacked).join(",")}
  screen off
  decompress amyz Packed to vram.pattern
  loop forever
`);

compile("digits expression concatenation", `
u8 Lv = 1
  text screen
  print at 2,5, "L " + digits$(Lv + 1, 2)
`);

compile("plain str is unpadded", `
u16 W = 20
  text screen
  print at 2,5, "A" + str$(W) + "B"
`);

compile("word table with u16 index", `
u16 J = 129
u16 W = 0
  W = Tab[J]
data Tab words = 0,1,2,3,4,5,6,7,8,9
`);

compile("u32 plus named constant", `
const Funeral = 10
u32 Fe = 24980
  Fe = Fe + Funeral
`);

compile("FujiNet cartridge target", `
memory "colecovision-fujinet"
u8 Present = 0
asm {
  call FN_PRESENT
}
include "include/fujinet_mailbox.inc"
`);

compile("late global diagnostic", `
sub CheckValue()
  Value = 1
end sub
u8 Value = 0
  call CheckValue()
`, { error: /Value.*declared.*after|global.*Value/i });

console.log("VS Code bundled Amy compiler: PASS (current regression contracts)");
