#!/usr/bin/env node
// Sound tables and their data as Amy `data` blocks: no `asm { }` needed.
// `set sound table Name` accepts a `data Name words` block of
// `@Sound, Area` pairs, and the ROM is the same bytes as with the classic
// `asm { Name: dw ... db ... }` form.
//
// Five shipped examples were converted with tools/asm-data-to-amy.mjs; each
// must build the same ROM as its unconverted source.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { convertAsmDataBlocks } from "./asm-data-to-amy.mjs";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-sound-data-"));
const build = (name, source) => {
  const file = join(temp, `${name}.alexis`);
  const rom = join(temp, `${name}.rom`);
  writeFileSync(file, source);
  const built = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), file, "--output", rom], { cwd: root, encoding: "utf8" });
  assert.equal(built.status, 0, `${name}: ${built.stderr}${built.stdout}`);
  return readFileSync(rom);
};

// The five converted examples. Their sources as they were before the conversion (asm { } form,
// commit cd3b01a) are kept in tools/fixtures/sound-table-asm-form/: both forms are built with
// this compiler and must give the same ROM. (The first version of this test pinned the cd3b01a
// ROM hashes; those changed, for both forms alike, when the VDP guards were repaired.)
const CONVERTED_EXAMPLES = ["wav-spectral-sfx-demo", "hello-world-spectral", "happy-birthday-sound-demo", "goblin", "xb-to-amy-demo"];

try {
  // --- the two spellings build the same ROM -------------------------------------
  const head = 'text screen\nprint at 8,10, "FIRE = PING"\nset sound table GameSounds\nscreen on\nAgain:\n  wait\n  if joypad(1).fire.pressed then play sound 1\n  goto Again\n\n';
  const asmForm = `${head}asm {\n; two sounds\nGameSounds:\n    dw Ping,$702B\n    dw Bass,$7035\nPing:\n    db $40,$FE,$00,$20\n    db $50\nBass:\n    db $80,$56,$23,$10,$90\n}\n`;
  const dataForm = `${head}data GameSounds words\n  @Ping, $702B\n  @Bass, $7035\nend data\n\ndata Ping bytes $40,$FE,$00,$20,$50\ndata Bass bytes $80,$56,$23,$10,$90\n`;
  const asmRom = build("asm-form", asmForm);
  assert.deepEqual(build("data-form", dataForm), asmRom, "a data-block sound table must build the same ROM as the asm form");

  // --- the converter -------------------------------------------------------------
  const converted = convertAsmDataBlocks(asmForm);
  assert.equal(converted.converted, 1);
  assert.doesNotMatch(converted.source, /asm\s*\{/);
  assert.match(converted.source, /^' two sounds\ndata GameSounds words\n  @Ping, \$702B\n  @Bass, \$7035\nend data$/m);
  assert.match(converted.source, /^data Ping bytes\n  \$40,\$FE,\$00,\$20\n  \$50\nend data$/m);
  assert.deepEqual(build("converted", converted.source), asmRom, "the converter must not change the ROM");
  // Anything that is not plain data stays assembly.
  for (const body of ["Go:\n    ld a,1\n    ret", "Text:\n    db \"HI\",0", "Mixed:\n    db 1\n    dw 2", "    db 1,2,3", "T:\n    dw Other+2"]) {
    const kept = convertAsmDataBlocks(`wait\nasm {\n${body}\n}\n`);
    assert.equal(kept.converted, 0, `must be left alone:\n${body}`);
    assert.match(kept.source, /asm \{/);
  }

  // --- five shipped examples: no assembly left, ROM unchanged ---------------------
  for (const name of CONVERTED_EXAMPLES) {
    const source = readFileSync(join(root, "studio/examples-src", `${name}.alexis`), "utf8");
    assert.doesNotMatch(source, /^\s*asm\s*\{/m, `${name}: still has an asm { } block`);
    assert.match(source, /^data \w+ words$/m, `${name}: the sound table is a data block`);
    const original = readFileSync(join(root, "tools/fixtures/sound-table-asm-form", `${name}.alexis`), "utf8");
    assert.match(original, /^\s*asm\s*\{/m, `${name}: the fixture must be the asm { } form`);
    const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
    assert.equal(hash(build(name, source)), hash(build(`${name}-asm-form`, original)), `${name}: the data-block source builds a different ROM from its asm { } original`);
  }
  console.log(`Sound tables as data blocks: PASS (asm and data forms identical; ${CONVERTED_EXAMPLES.length} converted examples build the same ROM as their asm { } originals)`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
