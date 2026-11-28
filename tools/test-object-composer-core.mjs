// Object Composer end to end: draw an object with the composer core, generate
// Amy, insert it through the tool-bridge block helpers, compile at every
// optimizer profile, run the ROM, and compare the emulator's picture with the
// composer's own preview pixel for pixel.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";
import * as composer from "../studio/object-composer/core.js";
import {
  createToolBridgeClient, createToolBridgeHost, findManagedBlock, listManagedBlocks,
  removeManagedBlock, toolBridgeText, upsertManagedBlock
} from "../studio/core/toolBridge.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-object-composer-"));
const biosPath = process.env.AMY_COLECO_BIOS || path.join(root, "studio/bios/colecovision.rom");

// ---- Drawing rules ----
const model = composer.createObject({ name: "Knight", width: 2, height: 2, layerCount: 2 });
const first = model.frames[0];
assert.equal(composer.paintTilePixel(model, first, 0, 0, 9), true);
assert.equal(composer.tilePixelColor(model, first, 0, 0), 9);
composer.paintTilePixel(model, first, 1, 0, 9);
composer.paintTilePixel(model, first, 2, 0, 4);
assert.equal(composer.tilePixelColor(model, first, 0, 0), 4, "a third colour on one 8x1 row takes the less-used slot: here the two ink pixels");
for (let x = 0; x < 6; x += 1) composer.paintTilePixel(model, first, x, 0, 4);
composer.paintTilePixel(model, first, 7, 0, 9);
assert.equal(composer.tilePixelColor(model, first, 0, 0), 4, "with six ink pixels the third colour goes to the paper instead");
assert.equal(composer.tilePixelColor(model, first, 6, 0), 9, "the row still holds exactly two colours");
for (let x = 0; x < 8; x += 1) composer.paintTilePixel(model, first, x, 0, 0);
composer.paintTilePixel(model, first, 0, 0, 0);
assert.equal(composer.tilePixelColor(model, first, 0, 0), 0, "painting transparent clears the pixel");
assert.equal(composer.paintTilePixel(model, first, 99, 0, 5), false, "outside the tile area nothing changes");

// A shield on the tiles, a face and a plume on two sprite layers.
for (let y = 2; y < 14; y += 1) for (let x = 3; x < 13; x += 1) composer.paintTilePixel(model, first, x, y, y < 8 ? 5 : 4);
for (let y = 4; y < 12; y += 1) composer.paintTilePixel(model, first, 7, y, 15);
const shieldBefore = composer.tilePixelColor(model, first, 4, 4);
assert.equal(composer.floodFill(model, first, "tiles", 15, 15, 12), true);
assert.equal(composer.tilePixelColor(model, first, 14, 14), 12);
assert.equal(composer.tilePixelColor(model, first, 4, 4), shieldBefore, "filling the background recolours the paper, not the drawing");
assert.equal(composer.tilePixelColor(model, first, 7, 5), 15);
first.layers[0].color = 11; first.layers[0].dx = 4; first.layers[0].dy = -10;
for (let y = 0; y < 8; y += 1) for (let x = 2; x < 10; x += 1) composer.paintSpritePixel(first.layers[0], x + 4, y - 10, (x + y) % 3 !== 0);
first.layers[1].color = 8; first.layers[1].dx = -6; first.layers[1].dy = 2;
for (let y = 0; y < 16; y += 1) composer.paintSpritePixel(first.layers[1], -6 + y, 2 + y, true);
const second = composer.cloneFrame(first);
second.layers[0].dy = -12;
second.layers[1].dx = -4;
for (let x = 0; x < 16; x += 1) composer.paintTilePixel(model, second, x, 15, 9);
model.frames.push(second);
model.baseTile = 200;
model.baseSpritePattern = 8;
model.firstSprite = 3;

// ---- Persistence, dedup, checks ----
const restored = composer.deserializeObject(composer.serializeObject(model));
assert.deepEqual(restored, model, "save and load keep every pixel");
assert.throws(() => composer.deserializeObject("{\"format\":\"other\"}"), /not an Object Composer file/);
const tables = composer.exportTables(model);
assert.ok(tables.tiles.length < 8, "tiles shared by both frames are stored once");
assert.equal(tables.patterns.length, 2, "sprite patterns shared by both frames are stored once");
assert.equal(composer.scanlineReport(model).ok, true);
const crowded = composer.createObject({ name: "Crowd", width: 0, height: 0, layerCount: 5 });
assert.equal(composer.scanlineReport(crowded).worst, 5);
assert.equal(composer.scanlineReport(crowded).ok, false, "five layers on one scanline pass the TMS9918A limit");
assert.match(composer.validateObject({ ...model, baseTile: 254 }).problems.join(" "), /pass tile 255/);

const shape = composer.createObject({ name: "Shape", width: 2, height: 1, layerCount: 1 });
composer.paintTilePixel(shape, shape.frames[0], 9, 3, 7);
composer.resizeObject(shape, 3, 2);
assert.equal(composer.tilePixelColor(shape, shape.frames[0], 9, 3), 7, "resizing keeps the cells that still fit");
assert.equal(shape.frames[0].cells.length, 6);
composer.setLayerCount(shape, 3);
assert.equal(shape.frames[0].layers.length, 3);
composer.resizeObject(shape, 0, 0);
assert.throws(() => composer.setLayerCount(shape, 0), /needs tiles, sprite layers, or both/);
assert.match(composer.generateAmy(shape), /data Shape object sprites 3\n {2}frame sprites /, "a sprite-only object has no tile data");
assert.deepEqual(composer.linePixels(0, 0, 3, 1), [[0, 0], [1, 0], [2, 1], [3, 1]]);

// ---- Picture import with automatic sprite overlay ----
{
  const pal = composer.TMS_PALETTE;
  const art = composer.createObject({ name: "Gem", width: 2, height: 2, layerCount: 2 });
  // A 16x16 picture: red body on transparent, a white highlight and a yellow
  // spark that both land on rows which already hold red, so tiles cannot keep them.
  const picture = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) };
  const put = (x, y, index) => { const at = (y * 16 + x) * 4; picture.data.set([...pal[index], 255], at); };
  for (let y = 3; y < 13; y += 1) for (let x = 3; x < 13; x += 1) put(x, y, 8);
  for (let y = 4; y < 7; y += 1) for (let x = 4; x < 7; x += 1) put(x, y, 15);
  put(10, 10, 11); put(11, 10, 11); put(10, 11, 11);
  const report = composer.importPicture(art, art.frames[0], picture);
  assert.equal(report.changed, 9, "six red and three yellow pixels do not fit two colours per 8x1 row");
  assert.equal(report.recovered, 9, "the two sprite layers take them over");
  assert.equal(report.remaining, 0);
  const shown = composer.renderFrame(art, art.frames[0]);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      const at = (y * 16 + x) * 4;
      const wanted = picture.data[at + 3] ? composer.nearestPaletteIndex(picture.data[at], picture.data[at + 1], picture.data[at + 2]) : 0;
      assert.equal(shown.pixels[(y + composer.STAGE_MARGIN) * shown.width + x + composer.STAGE_MARGIN], wanted, `imported pixel ${x},${y}`);
    }
  }
  assert.deepEqual(art.frames[0].layers.map((layer) => layer.color), [8, 11], "most-lost colour first");
  const flat = composer.createObject({ name: "Flat", width: 2, height: 2, layerCount: 0 });
  const withoutSprites = composer.importPicture(flat, flat.frames[0], picture);
  assert.equal(withoutSprites.remaining, 9, "without sprite layers the report says how many pixels changed colour");
  assert.deepEqual(composer.tileSizeForPicture(20, 9), { width: 3, height: 2 });
  assert.deepEqual(composer.tileSizeForPicture(256, 128), { width: 8, height: 4 });

  // Transforms: flipping twice and shifting a full turn restore the frame.
  const before = JSON.stringify(art.frames[0]);
  for (const target of ["tiles", 0]) {
    composer.transformTarget(art, art.frames[0], target, "flip-h");
    assert.notEqual(JSON.stringify(art.frames[0]), before);
    composer.transformTarget(art, art.frames[0], target, "flip-h");
    composer.transformTarget(art, art.frames[0], target, "flip-v");
    composer.transformTarget(art, art.frames[0], target, "flip-v");
    // A sideways shift of tiles moves pixels between 8-pixel colour cells, so
    // it may recolour; only sprite layers are shifted sideways here.
    if (target !== "tiles") for (let step = 0; step < 16; step += 1) composer.transformTarget(art, art.frames[0], target, "right");
    for (let step = 0; step < 16; step += 1) composer.transformTarget(art, art.frames[0], target, "down");
    assert.equal(JSON.stringify(art.frames[0]), before, `${target}: flips and full-turn shifts are lossless`);
  }
  const clipTiles = composer.copyTarget(art, art.frames[0], "tiles");
  const clipSprite = composer.copyTarget(art, art.frames[0], 0);
  art.frames.push(composer.createFrame(art));
  assert.equal(composer.pasteTarget(art, art.frames[1], "tiles", clipTiles), true);
  assert.equal(composer.pasteTarget(art, art.frames[1], 0, clipSprite), true);
  assert.equal(composer.pasteTarget(art, art.frames[1], 1, clipTiles), false, "tiles do not paste into a sprite layer");
  assert.deepEqual(art.frames[1].cells, art.frames[0].cells);
  composer.transformTarget(art, art.frames[1], "tiles", "clear");
  assert.equal(composer.tilePixelGrid(art, art.frames[1]).some((value) => value !== 0), false);
}

// ---- Managed source blocks ----
const amy = composer.generateAmy(model);
const blockId = composer.managedBlockId(model);
const baseSource = `project "Composer Test"\nu8 F = 0\nsub start:\n  loop forever\nend sub\n`;
const inserted = upsertManagedBlock(baseSource, blockId, amy);
assert.equal(inserted.replaced, false);
assert.ok(inserted.text.indexOf("' >>> amy-tool object-composer:Knight") < inserted.text.indexOf("sub start:"), "a new block goes before the first routine");
const again = upsertManagedBlock(inserted.text, blockId, amy);
assert.equal(again.replaced, true);
assert.equal(again.text, inserted.text, "sending the same object twice changes nothing");
assert.deepEqual(listManagedBlocks(again.text), [blockId]);
assert.equal(removeManagedBlock(again.text, blockId).text, baseSource, "removing the block restores the source");
assert.equal(findManagedBlock(baseSource, blockId), null);
assert.throws(() => upsertManagedBlock(baseSource, "bad id", amy), /Invalid managed block id/);
// A second tool's block lands after the first, not inside it (the first block
// contains a routine of its own), and each can be removed without the other.
const two = upsertManagedBlock(inserted.text, "os7-tracker:Sound", "data Song bytes 1,2,3").text;
assert.ok(two.indexOf("' <<< amy-tool object-composer:Knight") < two.indexOf("' >>> amy-tool os7-tracker:Sound"), "blocks do not nest");
assert.ok(two.indexOf("' <<< amy-tool os7-tracker:Sound") < two.indexOf("sub start:"));
assert.deepEqual(listManagedBlocks(removeManagedBlock(two, blockId).text), ["os7-tracker:Sound"]);
assert.equal(removeManagedBlock(removeManagedBlock(two, blockId).text, "os7-tracker:Sound").text, baseSource);
const crlf = upsertManagedBlock(baseSource.replace(/\n/g, "\r\n"), blockId, amy).text;
assert.ok(!/[^\r]\n/.test(crlf), "CRLF sources stay CRLF");

// ---- Bridge protocol (in-memory channel pair) ----
function channelPair() {
  const make = () => ({ listeners: new Set(), peer: null,
    addEventListener(_, listener) { this.listeners.add(listener); },
    removeEventListener(_, listener) { this.listeners.delete(listener); },
    postMessage(data) { const copy = structuredClone(data); queueMicrotask(() => this.peer.listeners.forEach((listener) => listener({ data: copy }))); } });
  const a = make(); const b = make(); a.peer = b; b.peer = a;
  return [a, b];
}
const [hostChannel, clientChannel] = channelPair();
const project = { projectName: "Bridge", sourceText: baseSource, projectFiles: [] };
createToolBridgeHost({
  getProject: () => project,
  applySourceText: (text) => { project.sourceText = text; },
  upsertProjectFile: (entry) => { project.projectFiles = [...project.projectFiles.filter((file) => file.path !== entry.path), entry]; },
  channel: hostChannel
});
const client = createToolBridgeClient({ tool: "Object Composer", channel: clientChannel, timeoutMs: 500 });
assert.equal((await client.hello()).projectName, "Bridge");
const applied = await client.apply({
  blocks: [{ id: blockId, text: amy }],
  files: [{ path: composer.objectFilePath(model), base64: toolBridgeText.toBase64(composer.serializeObject(model)), kind: "asset" }]
});
assert.match(applied.summary, /1 source block \(0 replaced, 1 added\) and 1 project file/);
assert.equal(project.sourceText, inserted.text);
assert.deepEqual((await client.listFiles(".amyobj.json")).files.map((file) => file.path), ["objects/Knight.amyobj.json"]);
const readBack = await client.readFile("objects/Knight.amyobj.json");
assert.deepEqual(composer.deserializeObject(toolBridgeText.fromBase64(readBack.base64)), model, "the drawing round-trips through the project");
await assert.rejects(client.apply({ files: [{ path: "../escape.txt", base64: "QQ==" }] }), /Refused project file path/);
await assert.rejects(client.apply({ blocks: [{ id: "nope", text: "x" }] }), /Invalid managed block id/);
assert.equal(project.sourceText, inserted.text, "a refused request leaves the source untouched");
const lonely = createToolBridgeClient({ tool: "Lonely", channel: channelPair()[0], timeoutMs: 50 });
await assert.rejects(lonely.hello(), /did not answer/);

// ---- Compile, run, and compare pictures ----
const TILE_X = 12;
const TILE_Y = 18; // bottom third of the screen: proves the patterns reach all thirds
const mainProgram = (frame) => `project "Composer Test"
const BACKDROP = 1
  tile screen
  sprites 16x16
  clear sprites
  set sprite count ${model.firstSprite + model.layerCount}
  LoadKnightGraphics
  draw object Knight frame ${frame} at ${TILE_X},${TILE_Y} using sprite ${model.firstSprite}
  update sprites
  screen on
  loop forever
end sub
`;
const nearestPaletteIndex = (rgb565) => {
  const r = ((rgb565 >> 11) & 31) * 255 / 31;
  const g = ((rgb565 >> 5) & 63) * 255 / 63;
  const b = (rgb565 & 31) * 255 / 31;
  let best = 1; let bestDistance = Infinity;
  for (let index = 1; index < 16; index += 1) {
    const [pr, pg, pb] = composer.TMS_PALETTE[index];
    const distance = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = index; }
  }
  return best;
};

const hasBios = fs.existsSync(biosPath);
let comparedPixels = 0;
for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
  for (const frameIndex of [0, 1]) {
    const sourcePath = path.join(temp, `composer-${frameIndex}.alexis`);
    const romPath = path.join(temp, `composer-${frameIndex}-${profile}.rom`);
    fs.writeFileSync(sourcePath, upsertManagedBlock(mainProgram(frameIndex), blockId, amy).text);
    const run = spawnSync(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--opt", profile], { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, `${profile} frame ${frameIndex}: ${run.stdout}${run.stderr}`);
    if (!hasBios) continue;
    const core = await GearcolecoTestCore.create({ seed: 0x434D50 });
    try {
      core.loadBios(fs.readFileSync(biosPath));
      core.loadRom(fs.readFileSync(romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
      for (let frame = 0; frame < 30; frame += 1) core.runFrame();
      const screen = core.getFramebuffer();
      const offsetX = (screen.width - 256) >> 1;
      const offsetY = (screen.height - 192) >> 1;
      const backdrop = nearestPaletteIndex(screen.pixels[0]);
      const expected = composer.renderFrame(model, model.frames[frameIndex]);
      for (let y = 0; y < expected.height; y += 1) {
        for (let x = 0; x < expected.width; x += 1) {
          const screenX = TILE_X * 8 - composer.STAGE_MARGIN + x;
          const screenY = TILE_Y * 8 - composer.STAGE_MARGIN + y;
          if (screenX < 0 || screenY < 0 || screenX > 255 || screenY > 191) continue;
          const actual = nearestPaletteIndex(screen.pixels[(screenY + offsetY) * screen.width + screenX + offsetX]);
          const wanted = expected.pixels[y * expected.width + x] || backdrop;
          assert.equal(actual, wanted, `${profile} frame ${frameIndex}: pixel ${x},${y} of the stage`);
          comparedPixels += 1;
        }
      }
    } finally {
      core.destroy();
    }
  }
}

// ---- The demo program: a complete game loop that moves the object ----
for (const [label, demoModel] of [["tiles and sprites", model], ["sprites only", (() => { const only = composer.createObject({ name: "Spark", width: 0, height: 0, layerCount: 1 }); for (let i = 0; i < 16; i += 1) composer.paintSpritePixel(only.frames[0].layers[0], i, i, true); only.frames.push(composer.cloneFrame(only.frames[0])); only.frames[1].layers[0].dy = -2; return only; })()]]) {
  const sourcePath = path.join(temp, `demo-${demoModel.name}.alexis`);
  const romPath = path.join(temp, `demo-${demoModel.name}.rom`);
  fs.writeFileSync(sourcePath, composer.generateDemoProgram(demoModel));
  const run = spawnSync(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--asm", romPath.replace(/rom$/, "asm")], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, `demo program (${label}): ${run.stdout}${run.stderr}`);
  if (!hasBios) continue;
  const asm = fs.readFileSync(romPath.replace(/rom$/, "asm"), "utf8");
  const addressOf = (name) => Number.parseInt(asm.match(new RegExp(`^AMY_UVAR_${name}\\s+EQU\\s+\\$([0-9A-Fa-f]{4})`, "m"))[1], 16);
  const core = await GearcolecoTestCore.create({ seed: 0x44454D });
  try {
    core.loadBios(fs.readFileSync(biosPath));
    core.loadRom(fs.readFileSync(romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
    for (let frame = 0; frame < 40; frame += 1) core.runFrame();
    const startX = core.readRam(addressOf("X"), 1)[0];
    core.setControllerMask(0, 1 << 3); // right
    for (let frame = 0; frame < 40; frame += 1) core.runFrame();
    core.setControllerMask(0, 0);
    const movedX = core.readRam(addressOf("X"), 1)[0];
    assert.ok(movedX > startX, `demo program (${label}): holding right moves the object (${startX} -> ${movedX})`);
    if (demoModel.width) {
      const nameTable = core.readVram(0x1800, 768);
      const y = core.readRam(addressOf("Y"), 1)[0];
      assert.ok(nameTable[y * 32 + movedX] >= demoModel.baseTile, `demo program (${label}): the tiles are drawn at the new place`);
      assert.equal(nameTable[y * 32 + startX], startX + demoModel.width > movedX ? nameTable[y * 32 + startX] : 32, `demo program (${label}): the old place is erased`);
    }
  } finally {
    core.destroy();
  }
}

fs.rmSync(temp, { recursive: true, force: true });
console.log(hasBios
  ? `object composer core, tool bridge, and ROM picture match (${comparedPixels} pixels): PASS`
  : "object composer core and tool bridge: PASS (ROM picture check skipped: no ColecoVision BIOS, set AMY_COLECO_BIOS)");
