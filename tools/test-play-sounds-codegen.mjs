#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "amy-play-sounds-"));

function compile(name, statement, expectSuccess = true) {
  const source = join(temp, `${name}.alexis`);
  const asm = join(temp, `${name}.asm`);
  writeFileSync(source, `project "${name}"\nmemory "colecovision_legacy_sdcc"\n${statement}\n`);
  const result = spawnSync(process.execPath, [join(root, "tools", "amyc.mjs"), source, "--asm", asm, "--opt", "balanced"], {
    cwd: root,
    encoding: "utf8"
  });
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  if (!expectSuccess) {
    assert.notEqual(result.status, 0, `${name} should be rejected`);
    return output;
  }
  assert.equal(result.status, 0, `${name} should compile:\n${output}`);
  return readFileSync(asm, "utf8");
}

try {
  const asm = compile("play-sounds-list", "play sounds 5, 6, 7");
  assert.equal((asm.match(/call AMY_PLAY_SOUND/gi) || []).length, 3);
  assert.match(asm, /ld b,5[\s\S]*call AMY_PLAY_SOUND[\s\S]*ld b,6[\s\S]*call AMY_PLAY_SOUND[\s\S]*ld b,7/i);

  const expressionAsm = compile("play-sounds-expressions", "play sounds 1 + 1, random(3, 4)");
  assert.match(expressionAsm, /call AMY_PLAY_SOUND/i);
  assert.match(expressionAsm, /dec a\s+cp 61\s+call c,AMY_PLAY_SOUND/i);

  compile("play-sound-max-index", "play sound 61");
  assert.match(compile("play-sound-special-effect-rejected", "play sound 62", false), /1\.\.61.*special effect/i);
  assert.match(compile("play-sounds-special-effect-rejected", "play sounds 1, 60 + 2", false), /1\.\.61/i);
  assert.match(compile("stop-sound-special-effect-rejected", "stop sound 62", false), /1\.\.61/i);
  assert.match(compile("play-sound-runtime-boundary", "u8 Slot = 62\nplay sound Slot"),
    /dec a\s+cp 61\s+call c,AMY_PLAY_SOUND/i);
  assert.match(compile("stop-sound-runtime-boundary", "u8 Slot = 62\nstop sound Slot"),
    /dec a\s+cp 61\s+call c,AMY_STOP_SOUND/i);
  const inlineStopAsm = compile("inline-stop-sound", "u8 X = 1\nif X then stop sound 1");
  assert.match(inlineStopAsm, /call AMY_STOP_SOUND/i);
  assert.match(compile("play-sound-sentinel-rejected", "play sound 63", false), /1\.\.61.*reserved/i);
  assert.match(compile("play-sounds-sentinel-rejected", "play sounds 1, 63", false), /1\.\.61.*reserved/i);
  assert.match(compile("stop-sound-sentinel-rejected", "stop sound 63", false), /1\.\.61.*reserved/i);
  assert.match(compile("play-sound-zero-rejected", "play sound 0", false), /1\.\.61/i);

  assert.match(compile("play-sound-list-rejected", "play sound 5, 6, 7", false), /use play sounds/i);
  assert.match(compile("play-sounds-single-rejected", "play sounds 5", false), /at least two/i);
  console.log("play sounds codegen: PASS");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
