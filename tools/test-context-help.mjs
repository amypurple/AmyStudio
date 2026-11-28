// Context help: the statement under the cursor finds its catalog entry.
import assert from "node:assert/strict";
import { AMY_AUTOCOMPLETE } from "../studio/core/editor/autocompleteCatalog.js";
import { buildHelpIndex, findContextHelp, lineAndWordAt, stripAmyComment } from "../studio/core/editor/contextHelp.js";

const index = buildHelpIndex(AMY_AUTOCOMPLETE);
const top = (line, caretWord = "") => findContextHelp(line, index, { caretWord })[0];

assert.match(top("  draw object Boss frame Step at BX,BY using sprite 8").syntax, /^draw object \w+ frame \w+ at /);
assert.match(top("erase object Boss at BX,BY with 32 using sprite 8").syntax, /^erase object /);
assert.match(top("ay tone 1, hz 220").syntax, /^ay tone 0, hz 440$/);
assert.match(top("ay volume 2, Loud").syntax, /^ay volume /);
assert.match(top('memory "colecovision-sgm"').syntax, /^memory "colecovision-sgm"$/);
assert.match(top("set sprite 3 to PlayerY,PlayerX,4,15").syntax, /^set sprite \d+ to /);
assert.match(top("  update sprites").syntax, /^update sprites/);
assert.match(top("if joypad(1).left then PlayerX -= 1", "joypad").syntax, /joypad\(1\)\.left/);
assert.equal(top("update sprites ' draw object later").syntax.startsWith("update sprites"), true, "a comment does not change the match");
assert.equal(top("PlayerX = PlayerX + 1"), undefined, "plain arithmetic on user variables has no statement to explain");
assert.equal(top(""), undefined);
assert.equal(top("' draw object Boss at 1,1"), undefined, "a comment line asks for nothing");
assert.equal(top("draw object Boss at 1,1").docQuery, "draw object");
assert.ok(findContextHelp("draw object Spark frame S to Y,X using sprite 6", index).length >= 2, "both placement forms are offered");
assert.match(findContextHelp("draw object Spark frame S to Y,X using sprite 6", index)[0].syntax, / to Y,X /, "the form the line spells out comes first");

assert.equal(stripAmyComment('print at 1,1,"IT\'S" \' note'), 'print at 1,1,"IT\'S" ');
assert.deepEqual(lineAndWordAt("cls\nupdate sprites\nwait", 8), { line: "update sprites", caretWord: "update" });
assert.deepEqual(lineAndWordAt("cls", 99), { line: "cls", caretWord: "cls" });

// Every catalog entry must be findable from its own text.
let unreachable = 0;
for (const item of AMY_AUTOCOMPLETE) {
  const found = findContextHelp(item.snippet, index, { limit: 400 });
  if (!found.length) continue; // entries made only of placeholders or symbols
  if (!found.some((result) => result.syntax === item.snippet)) unreachable += 1;
}
assert.equal(unreachable, 0, "each catalog entry is reachable by typing it");
console.log(`context help (${index.entries.length} catalog entries): PASS`);
