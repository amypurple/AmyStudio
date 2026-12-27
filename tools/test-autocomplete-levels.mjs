#!/usr/bin/env node
// Autocomplete and F1 help: the entries for beep, psg, data-block sound tables,
// at/align and the quiet directives exist, read well, and every catalogue
// entry carries a level tag (beginner / game / machine) that the context help
// passes on to the editor.
import assert from "node:assert/strict";
import { AMY_AUTOCOMPLETE, AUTOCOMPLETE_LEVELS, autocompleteLevel } from "../studio/core/editor/autocompleteCatalog.js";
import { buildHelpIndex, findContextHelp } from "../studio/core/editor/contextHelp.js";
import { DOCS } from "../studio/core/docsUi.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const bySnippet = new Map(AMY_AUTOCOMPLETE.map((item) => [item.snippet, item]));
for (const item of AMY_AUTOCOMPLETE) assert.ok(AUTOCOMPLETE_LEVELS.includes(item.level), `${item.snippet}: level ${item.level}`);

const EXPECTED = {
  "beep": "beginner", "beep hz 440": "beginner", "beep hz 880 for 20 frames": "beginner", "beep Period for Length frames": "beginner",
  "text screen": "beginner", "screen on": "beginner", "wait": "beginner", "update sprites": "beginner",
  "if joypad(1).left then": "beginner", "quiet B206": "beginner", "hints off": "beginner",
  "play sound 1": "game", "data GameSounds words": "game", "sprites flicker on": "game",
  "psg tone Channel, Period": "machine", "psg volume Channel, Attenuation": "machine", "psg noise Mode, Rate": "machine",
  "u8 State at $7300": "machine", "u8 Ring[32] align 256": "machine", "notes off": "machine",
  "display off": "machine", "nmi off": "machine",
  // Machine-level forms and raw forms: the Machine rung and the floor under it.
  "on nmi MyHandler raw": "machine", "controllers manual": "machine", "poll controllers": "machine", "service vblank": "machine",
  "startup minimal": "machine", "vdp register 7 = $F4": "machine", "poll vdp status": "machine",
  "raw copy Source count 32 to vram.name + 64": "machine", "raw put char 65 at 3,2": "machine", "raw print at 1,1, \"TEXT\"": "machine",
  "raw update sprites": "machine", "raw update sprites paced": "machine", "raw define chars Tiles at 128 count 4": "machine",
  "raw flush vram": "machine", "raw draw columns View with variants WallColors": "machine", "raw vdp register 7 = Colour": "machine",
  "guard off": "machine", "guard on": "machine", "pcm manual": "machine", "pump pcm 24": "machine"
};
for (const item of AMY_AUTOCOMPLETE) if (/^raw\s/.test(item.snippet)) assert.equal(item.level, "machine", `${item.snippet}: every raw entry is on the Machine rung`);
assert.equal(autocompleteLevel("ufixed Lsb = raw $0001"), "game", "the literal prefix raw is not a raw statement");
for (const [snippet, level] of Object.entries(EXPECTED)) {
  const item = bySnippet.get(snippet);
  assert.ok(item, `autocomplete entry missing: ${snippet}`);
  assert.equal(item.level, level, `${snippet}: level`);
  assert.ok(item.detail.length > 15, `${snippet}: hover text`);
}
assert.match(bySnippet.get("beep").detail, /no sound table/);
assert.match(bySnippet.get("psg volume Channel, Attenuation").detail, /0 is loudest and 15 is silent/);
assert.equal(autocompleteLevel("vpoke vram.name + 5, 65"), "machine");
assert.equal(autocompleteLevel("asm {"), "machine");
const counts = Object.fromEntries(AUTOCOMPLETE_LEVELS.map((level) => [level, AMY_AUTOCOMPLETE.filter((item) => item.level === level).length]));
assert.ok(counts.beginner >= 25 && counts.beginner <= 60, `the beginner rung stays small: ${counts.beginner}`);
assert.ok(counts.machine >= 40, `machine entries: ${counts.machine}`);

// F1 / hover help on a line finds the new statements and carries the level.
const index = buildHelpIndex(AMY_AUTOCOMPLETE);
const beepHelp = findContextHelp("  beep hz 660 for 30 frames", index, { caretWord: "beep" });
assert.ok(beepHelp.length && /^beep/.test(beepHelp[0].syntax), "help for a beep line");
assert.equal(beepHelp[0].level, "beginner");
const psgHelp = findContextHelp("psg tone 0, 254", index, { caretWord: "psg" });
assert.equal(psgHelp[0].syntax, "psg tone Channel, Period");
assert.equal(psgHelp[0].level, "machine");
assert.ok(findContextHelp("quiet B205", index, { caretWord: "quiet" }).length, "help for quiet");

// The new pages are in the Studio documentation list and exist.
for (const id of ["first-hour", "diagnostics", "behind-your-back"]) {
  const doc = DOCS.find((entry) => entry.id === id);
  assert.ok(doc, `Studio docs list is missing ${id}`);
  assert.ok(existsSync(resolve(import.meta.dirname, "../studio", doc.path)), `${doc.path} does not exist`);
}
console.log(`Autocomplete levels: PASS (${AMY_AUTOCOMPLETE.length} entries: ${counts.beginner} beginner, ${counts.game} game, ${counts.machine} machine)`);
