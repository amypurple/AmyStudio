#!/usr/bin/env node
// Autocomplete ranking: context slots, word matching, project statements,
// placeholders, and a reach measurement against the old "line starts with"
// filter over the whole catalog.
import assert from "node:assert/strict";
import { AMY_AUTOCOMPLETE, autocompleteCommandBias } from "../studio/core/editor/autocompleteCatalog.js";
import { completionContext, extractProjectSymbols, placeholderRanges, projectStatements, rankCompletions, wordMatchDistance } from "../studio/core/editor/autocompleteEngine.js";

const source = [
  'project "Demo"',
  "const MaxLives = 5",
  "u8 PlayerX = 10",
  "u8 PlayerY = 10",
  "u16 Score = 0",
  "u8 Board[64]",
  'asset TitlePat from "title.pattern.zx0" codec zx0',
  "data TilePat bytes",
  "  1,2,3,4,5,6,7,8",
  "  u8 NotAVariable = 3",
  "end data",
  "data Hero object size 2,2 sprites 3",
  "  frame tiles 128,129,130,131 sprites 0,15,5,4",
  "end data",
  "sub LoadGraphics:",
  "end sub",
  "sub DrawHud:",
  "end sub",
  "function Clamp(u8 Value)",
  "end function",
  "sub start:",
  "MainLoop:",
  "end sub"
].join("\r\n");

const symbols = extractProjectSymbols(source);
const kindOf = Object.fromEntries(symbols.map((symbol) => [symbol.name, symbol.kind]));
assert.deepEqual(kindOf, {
  MaxLives: "constant", PlayerX: "variable", PlayerY: "variable", Score: "variable", Board: "variable",
  TitlePat: "asset", TilePat: "data", Hero: "object", LoadGraphics: "sub", DrawHud: "sub", Clamp: "function",
  start: "sub", MainLoop: "label"
}, "lines inside a data block are not declarations");
assert.match(symbols.find((symbol) => symbol.name === "Board").detail, /Array \[64\] of u8/);
assert.match(symbols.find((symbol) => symbol.name === "Hero").detail, /2x2 tiles, 3 sprite layers/);

const rank = (line, extra = {}) => rankCompletions({
  line, word: (/[A-Za-z0-9_$]*$/.exec(line) || [""])[0], catalog: AMY_AUTOCOMPLETE, symbols, commandBias: autocompleteCommandBias, ...extra
});
const names = (line, extra) => rank(line, extra).map((item) => item.snippet);

// Context slots.
assert.deepEqual(names("  gosub "), ["DrawHud", "LoadGraphics", "start"], "after gosub: only subs");
assert.deepEqual(names("  gosub L"), ["LoadGraphics"]);
assert.deepEqual(names("  draw object "), ["Hero"], "after draw object: only objects");
assert.deepEqual(names("  goto "), ["MainLoop"]);
assert.deepEqual(names("  copy T").slice(0, 2), ["TilePat", "TitlePat"], "data before assets for copy");
assert.deepEqual(names("  decompress zx0 ").slice(0, 2), ["TitlePat", "TilePat"], "assets before data for decompress");
assert.deepEqual(names("  copy TilePat count 8 to "), ["vram.pattern", "vram.color", "vram.name", "vram.spr_pat", "vram.spr_attr"]);
assert.deepEqual(names("  copy TilePat count 8 to vram."), ["pattern", "color", "name", "spr_pat", "spr_attr"]);
assert.deepEqual(names("  copy TilePat count 8 to vram.sp"), ["spr_pat", "spr_attr"]);
assert.ok(names("  if joypad(1).").includes("fire.pressed"));
assert.deepEqual(names("  if joypad(1).fire.").length, 0, "nothing invented after a complete member");
assert.deepEqual(names("  Score = Score + M"), ["MaxLives"], "inside a formula: values, never whole statements");
assert.ok(!names("  PlayerX = P").some((name) => name.includes(" ")), "no statements offered after '='");
assert.equal(completionContext("  x = ").value, true);

// Word matching reaches statements by any of their words.
assert.equal(wordMatchDistance("spr col", "if sprite collision then"), 1);
assert.equal(wordMatchDistance("col spr", "if sprite collision then"), -1, "order matters");
const collision = names("spr col");
assert.ok(collision.length && collision.every((name) => /sprite/i.test(name) && /col/i.test(name)), collision.join(" | "));
assert.ok(names("screen").indexOf("screen on") >= 0 && names("screen").indexOf("screen on") < 3, "exact prefix still wins");

// Statements written with the project's names come first.
const drawItems = names("draw");
assert.ok(drawItems.indexOf("draw object Hero frame 0 at 8,8 using sprite 0") <= 1, drawItems.join(" | "));
assert.equal(new Set(drawItems).size, drawItems.length, "no duplicate rows");
assert.ok(projectStatements(symbols).some((item) => item.snippet === "decompress zx0 TitlePat to vram.pattern"));
assert.ok(names("Load").includes("LoadGraphics"), "a parameterless sub can be called by name");

// Placeholders: example names, numbers and strings; project names are kept.
const known = new Set(symbols.map((symbol) => symbol.name.toLowerCase()));
const line = "draw object Hero frame 0 at 8,8 using sprite 0";
assert.deepEqual(placeholderRanges(line, known).map((range) => line.slice(range.start, range.end)), ["0", "8", "8", "0"]);
const text = 'print at 8,8, "HELLO"';
assert.deepEqual(placeholderRanges(text).map((range) => text.slice(range.start, range.end)), ["8", "8", "HELLO"]);
assert.deepEqual(placeholderRanges("screen on"), [], "keywords are never placeholders");

// Reach: how many of the words used inside catalog statements bring up a
// statement containing them when typed alone at the start of a line.
const words = new Set();
for (const item of AMY_AUTOCOMPLETE) {
  for (const word of item.snippet.toLowerCase().split(/[^a-z]+/).filter((part) => part.length >= 4)) words.add(word);
}
let oldReach = 0;
let newReach = 0;
for (const word of words) {
  if (AMY_AUTOCOMPLETE.some((item) => item.snippet.toLowerCase().startsWith(word) && item.snippet.toLowerCase() !== word)) oldReach += 1;
  if (rankCompletions({ line: word, word, catalog: AMY_AUTOCOMPLETE, symbols: [], commandBias: autocompleteCommandBias }).some((item) => item.snippet.toLowerCase().includes(word))) newReach += 1;
}
assert.ok(newReach >= words.size * 0.95, "reach dropped: " + newReach + "/" + words.size);

// Speed: one keystroke over the full catalog and a large symbol table.
const many = Array.from({ length: 800 }, (_, index) => ({ name: "Symbol" + index, kind: "variable", detail: "u8" }));
const started = performance.now();
for (let index = 0; index < 200; index += 1) rankCompletions({ line: "  set spr", word: "spr", catalog: AMY_AUTOCOMPLETE, symbols: many, commandBias: autocompleteCommandBias });
const perKey = (performance.now() - started) / 200;
assert.ok(perKey < 8, "ranking takes " + perKey.toFixed(2) + " ms per keystroke");

console.log("PASS: autocomplete engine (" + words.size + " catalog words: " + oldReach + " reachable by line prefix before, " + newReach + " by word matching now; " + perKey.toFixed(2) + " ms per keystroke over " + AMY_AUTOCOMPLETE.length + " statements + 800 symbols)");
