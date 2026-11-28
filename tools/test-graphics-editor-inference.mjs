#!/usr/bin/env node
// Checks that "Scan/init editors.json" understands what a program uploads to
// the VDP, and that it keeps doing so across the whole example library.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateConstantText, inferGraphicsEditorsFromSource, mergeInferredEditors } from "../studio/core/graphicsEditorInference.js";
import { parseGraphicsEditorsConfig } from "../studio/core/graphicsEditorMetadata.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

assert.equal(evaluateConstantText("1024"), 1024);
assert.equal(evaluateConstantText("$400 + 8 * 3"), 1048);
assert.equal(evaluateConstantText("Base * 8", new Map([["base", 128]])), 1024);
assert.equal(evaluateConstantText("X * 8"), null, "run-time values are unknown, not zero");

const source = [
  'project "Inference"',
  "const FirstTile = 128",
  'asset TitlePat from "title.pattern.zx0" codec zx0',
  'asset TitleCol from "title.color.zx0" codec zx0',
  'asset LevelMap from "level1.bin" codec raw',
  "data TilePat bytes",
  "  $FF,$81,$81,$81,$81,$81,$81,$FF",
  "  0 count 8",
  "end data",
  "data TileCol bytes",
  "  $F1 count 16",
  "end data",
  "data Hero sprite16",
  ...Array.from({ length: 16 }, () => '  "XXXXXXXXXXXXXXXX"'),
  "end data",
  "data Hud bytes",
  "  32 count 64",
  "end data",
  "data Packed bytes = 1,2,3",
  "sub Setup()",
  "  sprites 16x16",
  "  copy TilePat count 16 to vram.pattern + FirstTile * 8   ' third 0",
  "  copy TilePat count 16 to vram.pattern + 2048 + FirstTile * 8",
  "  copy TileCol count 16 to vram.color + FirstTile * 8",
  "  copy Hero count 32 to vram.spr_pat + 32",
  "  copy Hud count 64 to vram.name + 704",
  "  copy LevelMap count 768 to vram.name",
  "  decompress zx0 TitlePat to vram.pattern",
  "  decompress zx0 TitleCol to vram.color",
  "  decompress zx0 Packed to vram.pattern + 512",
  "  copy Buffer count 8 to vram.pattern + Slot * 8",
  "end sub"
].join("\r\n");

const result = inferGraphicsEditorsFromSource(source, { files: [{ name: "level1.bin", length: 768 }] });
const byName = Object.fromEntries(result.editors.map((editor) => [editor.name, editor]));

const tiles = byName["Tile Tiles"];
assert.ok(tiles, "tile upload becomes a charset editor: " + Object.keys(byName).join(", "));
assert.equal(tiles.kind, "charset");
assert.deepEqual(tiles.pattern, { from: "inline", name: "TilePat" });
assert.deepEqual(tiles.color, { from: "inline", name: "TileCol" }, "colour paired by VRAM offset");
assert.equal(tiles.baseTile, 128, "offset FirstTile * 8 means first tile 128");
assert.equal(tiles.tileCount, 2);
assert.match(tiles.notes, /line 37 .*line 39/);
assert.equal(result.editors.filter((editor) => editor.pattern?.name === "TilePat" && editor.kind === "charset").length, 1,
  "the same tiles uploaded to another screen third do not create a second editor");

const sprites = byName["Hero Sprites"];
assert.equal(sprites.kind, "sprite-patterns");
assert.deepEqual(sprites.spriteSize, [16, 16]);
assert.equal(sprites.basePattern, 4);
assert.equal(sprites.spriteCount, 1);

const hud = byName["Hud Map"];
assert.deepEqual(hud.canvas, [32, 2]);
assert.deepEqual(hud.screenAt, [0, 22], "name-table offset 704 is row 22");
assert.deepEqual(hud.entries, ["Hud"]);
assert.deepEqual(hud.pattern, { from: "inline", name: "TilePat" }, "maps preview with the tiles the program uploads");

const level = byName["Level1 Map"];
assert.deepEqual(level.canvas, [32, 24]);
assert.deepEqual(level.source, { from: "file", name: "level1.bin" });

const title = result.editors.find((editor) => editor.pattern?.name === "title.pattern.zx0");
assert.ok(title, "asset uploads map to project files");
assert.deepEqual(title.color, { from: "file", name: "title.color.zx0" });

const reasons = result.skipped.map((item) => item.reason).join("\n");
assert.match(reasons, /compressed data typed into the source/);
assert.match(reasons, /not a data block or an asset|computed at run time/);

// The proposal must be a valid editors.json.
const config = parseGraphicsEditorsConfig({ path: "editors.json" }, new TextEncoder().encode(JSON.stringify({ version: 1, editors: result.editors })));
assert.equal(config.editors.length, result.editors.length);

// Scanning twice adds nothing.
assert.equal(mergeInferredEditors(result.editors, inferGraphicsEditorsFromSource(source).editors.filter((editor) => byName[editor.name])).length, 0);

// Whole example library: every proposal validates, and coverage stays high.
const dir = path.join(root, "studio", "examples-src");
let withUploads = 0;
let covered = 0;
let editors = 0;
for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".alexis"))) {
  const text = fs.readFileSync(path.join(dir, file), "utf8");
  const inferred = inferGraphicsEditorsFromSource(text);
  if (!inferred.scan.uploads.some((upload) => upload.region !== "sprite-attribute")) continue;
  withUploads += 1;
  if (!inferred.editors.length) continue;
  covered += 1;
  editors += inferred.editors.length;
  parseGraphicsEditorsConfig({ path: "editors.json" }, new TextEncoder().encode(JSON.stringify({ version: 1, editors: inferred.editors })));
}
const percent = Math.round((covered / Math.max(1, withUploads)) * 1000) / 10;
assert.ok(percent >= 90, "coverage dropped to " + percent + "%");
console.log("PASS: graphics editor inference (" + covered + "/" + withUploads + " example programs with VDP uploads get editors, " + percent + "%; " + editors + " editors proposed, all valid)");
