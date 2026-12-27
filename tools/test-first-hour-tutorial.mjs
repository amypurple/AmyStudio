#!/usr/bin/env node
// docs/amy-first-hour.md: every ```basic block is a complete program and must
// build with no hint and no note. The final game is then played in the
// emulator: the ship moves, stars are caught, the score goes up, and each
// catch is heard.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const page = readFileSync(join(root, "docs/amy-first-hour.md"), "utf8").replace(/\r\n/g, "\n");
const programs = [...page.matchAll(/```basic\n([\s\S]*?)```/g)].map((match) => match[1]);
assert.equal(programs.length, 5, "the tutorial has five programs");
assert.doesNotMatch(page, /asm\s*\{|nmi off|vram\.name|\bNMI\b|\bVDP\b/, "the first hour must not need inline ASM or interrupt control");

const temp = mkdtempSync(join(tmpdir(), "amy-first-hour-"));
try {
  const roms = programs.map((source, index) => {
    const file = join(temp, `step${index + 1}.alexis`);
    const rom = join(temp, `step${index + 1}.rom`);
    writeFileSync(file, source);
    const built = spawnSync(process.execPath, [join(root, "tools/amyc.mjs"), file, "--output", rom], { cwd: root, encoding: "utf8" });
    assert.equal(built.status, 0, `program ${index + 1} does not build:\n${built.stderr}${built.stdout}`);
    assert.doesNotMatch(built.stderr, /^(?:HINT|WARN)/m, `program ${index + 1} must build without a hint or a note:\n${built.stderr}`);
    return rom;
  });
  assert.ok(readFileSync(roms[0]).length < 256, "hello stays tiny");

  const biosPath = [process.env.AMY_COLECO_BIOS, resolve(root, "studio/bios/colecovision.rom")].find((candidate) => candidate && existsSync(candidate));
  if (!biosPath) {
    console.log("First-hour tutorial: PASS (5 programs build cleanly; play-through SKIPPED, no ColecoVision BIOS)");
  } else {
    const { GearcolecoTestCore, GEARCOLECO_TEST_INPUT: INPUT, GEARCOLECO_TEST_REGION } = await import("../studio/core/gearcolecoTestCore.js");
    const core = await GearcolecoTestCore.create({ seed: 1 });
    core.loadBios(new Uint8Array(readFileSync(biosPath)));
    core.loadRom(new Uint8Array(readFileSync(roms[4])), { region: GEARCOLECO_TEST_REGION.NTSC });
    let audible = 0;
    const shipColumns = new Set();
    for (let frame = 0; frame < 3000; frame += 1) {
      core.setControllerMask(0, Math.floor(frame / 110) % 2 ? INPUT.LEFT : INPUT.RIGHT);
      core.runFrame();
      const { samples } = core.getAudioFrame();
      let sum = 0;
      for (let index = 0; index < samples.length; index += 2) sum += samples[index] * samples[index];
      if (Math.sqrt(sum / Math.max(1, samples.length / 2)) > 300) audible += 1;
      shipColumns.add(core.readVram(0x1B00, 2)[1]);
    }
    const topRow = String.fromCharCode(...core.readVram(0x1800, 32));
    const score = Number(topRow.match(/SCORE\s+(\d+)/)?.[1] || 0);
    assert.ok(shipColumns.size > 20, "the ship moves with the joystick");
    assert.ok(score >= 30 && score % 10 === 0, `stars are caught and scored, top row: ${JSON.stringify(topRow)}`);
    assert.ok(audible >= (score / 10) * 5, `each catch is heard: ${audible} audible frames for ${score / 10} catches`);
    console.log(`First-hour tutorial: PASS (5 programs build cleanly; final game played 3000 frames: score ${score}, ${audible} audible frames)`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
