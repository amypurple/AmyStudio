// Game starter template: the generated file is current, the project compiles,
// the hero is drawn with every colour of its artwork, and the joystick moves it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import { createProjectFromTemplate } from "../studio/core/newProjectTemplates.js";
import { collectObjectAssets, insertLinesAtCaret, objectUsageLines } from "../studio/core/assetHub.js";
import * as composer from "../studio/object-composer/core.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const check = spawnSync(process.execPath, ["tools/build-starter-game-template.mjs", "--check"], { cwd: root, encoding: "utf8" });
assert.equal(check.status, 0, check.stdout + check.stderr);

const project = createProjectFromTemplate({ version: 2, sourceLang: "amy", projectFiles: [] }, { templateId: "starter", projectName: "Starter" });
const [hero] = collectObjectAssets(project);
assert.equal(hero.name, "Hero");
assert.equal(hero.inSource, true, "the Assets panel sees the hero's data in the source");
assert.equal(composer.scanlineReport(hero.model).ok, true, "the hero stays within four sprites per scanline");
assert.deepEqual(objectUsageLines(hero.model), ["LoadHeroGraphics", "draw object Hero frame 0 at 14,10 using sprite 0", "update sprites"]);
assert.deepEqual(insertLinesAtCaret("a\n  b\nc", 5, ["x", "y"]), { text: "a\n  x\n  y\n  b\nc", caret: 10 });

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-starter-"));
const sourcePath = path.join(temp, "starter.alexis");
const romPath = path.join(temp, "starter.rom");
fs.writeFileSync(sourcePath, project.sourceText);
const build = spawnSync(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--asm", path.join(temp, "starter.asm")], { cwd: root, encoding: "utf8" });
assert.equal(build.status, 0, build.stdout + build.stderr);

const biosPath = process.env.AMY_COLECO_BIOS || path.join(root, "studio/bios/colecovision.rom");
if (fs.existsSync(biosPath)) {
  const core = await GearcolecoTestCore.create({ seed: 0x535452 });
  try {
    core.loadBios(fs.readFileSync(biosPath));
    core.loadRom(fs.readFileSync(romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
    for (let frame = 0; frame < 30; frame += 1) core.runFrame();
    const nearest = (pixel) => composer.nearestPaletteIndex(((pixel >> 11) & 31) * 255 / 31, ((pixel >> 5) & 63) * 255 / 63, (pixel & 31) * 255 / 31);
    const picture = () => { const screen = core.getFramebuffer(); return { screen, offsetX: (screen.width - 256) >> 1, offsetY: (screen.height - 192) >> 1 }; };
    const asm = fs.readFileSync(path.join(temp, "starter.asm"), "utf8");
    const variable = (name) => core.readRam(Number.parseInt(asm.match(new RegExp(`^AMY_UVAR_${name}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})`, "m"))[1], 16), 1)[0];
    // The picture on screen equals the composer's preview of the frame shown.
    const { screen, offsetX, offsetY } = picture();
    const pose = variable("Pose");
    const expected = composer.renderFrame(hero.model, hero.model.frames[pose]);
    const colors = new Set();
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const wanted = expected.pixels[(y + composer.STAGE_MARGIN) * expected.width + x + composer.STAGE_MARGIN] || 1;
        const actual = nearest(screen.pixels[(variable("Y") * 8 + y + offsetY) * screen.width + variable("X") * 8 + x + offsetX]);
        assert.equal(actual, wanted, `hero pixel ${x},${y}`);
        colors.add(actual);
      }
    }
    assert.equal(colors.size, 4, "blue body, white eyes, black pupils and red feet: more than the two colours a tile row holds");
    const startX = variable("X");
    core.setControllerMask(0, 1 << 2);
    for (let frame = 0; frame < 24; frame += 1) core.runFrame();
    assert.ok(variable("X") < startX, "holding left walks the hero left");
  } finally {
    core.destroy();
  }
}
fs.rmSync(temp, { recursive: true, force: true });
console.log("game starter template (current, compiles, drawn in full colour, walks): PASS");
