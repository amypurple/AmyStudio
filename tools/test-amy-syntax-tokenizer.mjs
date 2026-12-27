import assert from "node:assert/strict";
import { tokenizeAmyLine, tokenizeAmySource } from "../studio/core/editor/amySyntaxTokenizer.js";
import { AMY_AUTOCOMPLETE, isAutocompleteSourceTypeName } from "../studio/core/editor/autocompleteCatalog.js";

const compact = (tokens) => tokens.map(({ type, text }) => [type, text]);

assert.deepEqual(compact(tokenizeAmyLine("u8 X = $2A").tokens), [
  ["type", "u8"],
  ["plain", " "],
  ["identifier", "X"],
  ["plain", " "],
  ["operator", "="],
  ["plain", " "],
  ["number", "$2A"]
]);

assert.deepEqual(compact(tokenizeAmyLine("print \"Amy\" ' note").tokens), [
  ["keyword", "print"],
  ["plain", " "],
  ["string", "\"Amy\""],
  ["plain", " "],
  ["comment", "' note"]
]);

const asm = tokenizeAmySource("asm {\n  ld a,$20\n}\nprint whole X");
assert.equal(asm[0].at(-1).type, "asm");
assert.equal(asm[1][0].type, "asm");
assert.equal(asm[2][0].type, "asm");
assert.deepEqual(compact(asm[3]), [
  ["keyword", "print"],
  ["plain", " "],
  ["builtin", "whole"],
  ["plain", " "],
  ["identifier", "X"]
]);

assert.equal(tokenizeAmyLine("ifdef DEBUG").tokens[0].type, "directive");
assert.equal(tokenizeAmyLine("fixed Speed = 1.25").tokens[0].type, "type");
for (const word of ["picture", "codec", "vpoke", "choose", "sprite16"]) {
  assert.notEqual(tokenizeAmyLine(word).tokens[0].type, "identifier", word + " should be colored");
}
assert.equal(tokenizeAmyLine("if X <= -1 then").tokens.map((token) => token.text).join(""), "if X <= -1 then");
assert.equal(tokenizeAmyLine('project "My Game"').tokens[0].type, "directive");
assert.equal(tokenizeAmyLine('cartridge "GAME/AMY/2026"').tokens[0].type, "directive");
assert.equal(tokenizeAmyLine('memory "colecovision_legacy_sdcc"').tokens[0].type, "directive");
assert.equal(tokenizeAmyLine("wait 25 frames").tokens.at(-1).type, "unit");
assert.equal(tokenizeAmyLine("put Frames frame size 4,4 at X,Y").tokens.find((token) => token.text === "frame").type, "keyword");
assert.equal(tokenizeAmyLine("move sprite 0 wait 3 frames").tokens.at(-1).type, "unit");
assert.equal(tokenizeAmyLine("u8 Project = 0").tokens[2].type, "identifier");
assert.equal(tokenizeAmyLine("Project = 1").tokens[0].type, "identifier");
assert.equal(tokenizeAmyLine("u8 Color = 0").tokens[2].type, "identifier");
assert.equal(tokenizeAmyLine("Value = Values[Index + 1]").tokens.find((token) => token.text.includes("[")).type, "operator");

const pictureTokens = tokenizeAmySource("picture Title:\n  pattern TitlePattern\n  color TitleColor\n  name TitleName\nend picture");
assert.equal(pictureTokens[1].find((token) => token.text === "pattern").type, "vdp");
assert.equal(pictureTokens[2].find((token) => token.text === "color").type, "vdp");
assert.equal(pictureTokens[3].find((token) => token.text === "name").type, "vdp");
assert.equal(tokenizeAmyLine("copy Data to vram.pattern").tokens.at(-1).type, "vdp");
assert.equal(tokenizeAmyLine("Player.Color = 1").tokens.find((token) => token.text === "Color").type, "identifier");

const identifierLegalWords = [
  "Count", "Str", "Whole", "Peek", "Line", "Circle", "Plot", "Pset", "Set", "From",
  "By", "At", "With", "Between", "Pause", "Repeat", "Ref", "Raw", "Forever", "Into",
  "Cursor", "Sleep", "Let", "Var", "Dim", "Ram", "Local", "Endif", "Wend",
  "Boolean", "Float", "Byte", "Word", "Sbyte", "Label", "Default"
];
for (const name of identifierLegalWords) {
  const declaration = tokenizeAmyLine(`u8 ${name} = 0`).tokens.find((token) => token.text === name);
  const assignment = tokenizeAmyLine(`${name} = 1`).tokens.find((token) => token.text === name);
  assert.equal(declaration?.type, "identifier", `${name} declaration must stay neutral`);
  assert.equal(assignment?.type, "identifier", `${name} assignment must stay neutral`);
  const expression = tokenizeAmyLine(`Value = ${name} + 1`).tokens.find((token) => token.text === name);
  assert.equal(expression?.type, "identifier", `${name} expression use must stay neutral`);
}

for (const removed of ["let", "var", "dim", "ram", "local", "endif", "wend", "label", "default"]) {
  assert.equal(
    AMY_AUTOCOMPLETE.some(({ snippet }) => new RegExp(`^${removed}\\b`, "i").test(snippet)),
    false,
    `${removed} must not appear in Amy autocomplete`
  );
}
assert.equal(tokenizeAmyLine("load default ascii").tokens.find((token) => token.text === "default")?.type, "keyword");
assert.equal(tokenizeAmyLine("set default name table vram $1800").tokens.find((token) => token.text === "default")?.type, "keyword");
for (const removedType of ["boolean", "float", "byte", "word", "sbyte"]) {
  assert.equal(isAutocompleteSourceTypeName(removedType), false, `${removedType} must not be an autocomplete source type`);
}
for (const snippet of ["u8 Counter = 0, Limit = 10", "u8 Stars[32]", "u16 Score = 0, HighScore = 0", "fixed Velocity = 0.5"]) {
  const item = AMY_AUTOCOMPLETE.find((entry) => entry.snippet === snippet);
  assert.match(item?.detail || "", /top[- ]level|source location/i, `${snippet} must explain automatic scope`);
}

assert.equal(tokenizeAmyLine("peek(Address)").tokens[0].type, "builtin");
assert.equal(tokenizeAmyLine("count(Actors)").tokens[0].type, "builtin");
for (const source of [
  "copy Data count 8 to vram.name",
  "data Blank bytes $20 count 32",
  "$20 count 32",
  "define chars Digits at 48 count 10",
  "fill $20 count 8 to vram.name",
  "merge Pattern count 8 to vram.pattern mask $F0 xor $0F",
  "put Row count 8 at 0,10",
  "read vram vram.name count 64 into Buffer",
  "reflect pattern 0 to 16 count 1 vertical",
  "reverse array Board from 2 count 6",
  "rotate pattern 17 to 18 count 1 90",
  "set sprite count 1",
  "set text colors cyan at 6 count 2",
  "clear sprites from 4 count 4",
  "update sprites from 0 count 4",
  "RowBuffer = get count 8 at 0,10"
]) {
  assert.equal(tokenizeAmyLine(source).tokens.find((token) => token.text === "count")?.type, "keyword", source);
}
assert.equal(tokenizeAmyLine("backdrop sky blue").tokens[0].type, "keyword");
assert.equal(tokenizeAmyLine("timer Blink every 5 ticks").tokens[0].type, "keyword");
assert.equal(tokenizeAmyLine("timer Blink every 5 ticks").tokens.at(-1).type, "unit");
assert.equal(tokenizeAmyLine("timer Blink every 1 tick").tokens.at(-1).type, "unit");
assert.equal(tokenizeAmyLine("for each Fly, I in Flies").tokens.find((token) => token.text === "each").type, "keyword");
assert.equal(tokenizeAmyLine("for each Fly, I in Flies").tokens.find((token) => token.text === "in").type, "keyword");
assert.equal(tokenizeAmyLine("delay 100 cycles").tokens.at(-1).type, "identifier");
assert.equal(tokenizeAmyLine("Sprites = Color + 1").tokens.find((token) => token.text === "Color").type, "identifier");
assert.equal(tokenizeAmyLine("set sprite 0 color 15").tokens.find((token) => token.text === "color").type, "vdp");
for (const state of ["on", "off"]) {
  assert.equal(tokenizeAmyLine("nmi " + state).tokens.find((token) => token.text === state).type, "vdp");
}
assert.equal(tokenizeAmyLine("u8 Off = 0").tokens.find((token) => token.text === "Off").type, "identifier");
assert.equal(tokenizeAmyLine("On = 1").tokens.find((token) => token.text === "On").type, "identifier");

for (const [source, words, type] of [
  ["tile screen", ["tile", "screen"], "vdp"],
  ["sprites simple", ["sprites", "simple"], "vdp"],
  ["pause until press and release", ["pause", "until", "press", "and", "release"], "keyword"],
  ["end picture", ["end", "picture"], "keyword"],
  ["end sub", ["end", "sub"], "keyword"],
  ["state machine BossBehavior:", ["state", "machine"], "keyword"],
  ["end state machine", ["end", "state", "machine"], "keyword"],
  ["end overlay", ["end", "overlay"], "keyword"]
]) {
  const tokens = tokenizeAmyLine(source).tokens;
  for (const word of words) assert.equal(tokens.find((token) => token.text === word)?.type, type, source + ": " + word);
}
assert.equal(tokenizeAmyLine("dispatch BossState using BossBehavior").tokens.find((token) => token.text === "dispatch")?.type, "keyword");
assert.equal(tokenizeAmyLine("dispatch BossState using BossBehavior").tokens.find((token) => token.text === "using")?.type, "keyword");
assert.equal(tokenizeAmyLine("Sleeping calls BossSleep").tokens.find((token) => token.text === "calls")?.type, "keyword");
assert.equal(tokenizeAmyLine("overlay SceneRam").tokens.find((token) => token.text === "overlay")?.type, "keyword");
const menuTokens = tokenizeAmyLine("choose menu 1 to 4 into Choice cursor $3E at 6,9 step 2 sleep after 10 seconds").tokens;
for (const word of ["choose", "menu", "into", "cursor", "at", "step", "sleep", "after"]) {
  assert.equal(menuTokens.find((token) => token.text === word)?.type, "keyword", `choose menu: ${word}`);
}
assert.equal(menuTokens.find((token) => token.text === "seconds")?.type, "unit", "choose menu: seconds");
const spriteMenuTokens = tokenizeAmyLine("choose menu 1 to 4 into Choice cursor sprite 0 at 48,71 step 16").tokens;
for (const word of ["into", "cursor", "at", "step"]) {
  assert.equal(spriteMenuTokens.find((token) => token.text === word)?.type, "keyword", `sprite menu: ${word}`);
}
for (const mode of ["8x8", "16x16"]) {
  const tokens = tokenizeAmyLine("sprites " + mode).tokens;
  assert.equal(tokens.find((token) => token.text === "sprites")?.type, "vdp");
  assert.equal(tokens.find((token) => token.text === mode)?.type, "number");
  assert.equal(tokens.some((token) => token.text.toLowerCase() === "x" + mode.split("x")[1]), false);
}
for (const name of ["Frames", "To", "Count", "Line", "Color", "Pattern", "Press", "Release", "Simple", "Double"]) {
  const tokens = tokenizeAmyLine("u8 " + name + " = 0").tokens;
  assert.equal(tokens.find((token) => token.text === name)?.type, "identifier", name + " must stay neutral");
}

for (const [source, expected] of [
  ["fill array Tiles repeating Pattern count 32", ["array", "repeating"]],
  ["fill record array Actors field State with 0", ["record", "array", "field"]],
  ["shift array SnakeX down 1", ["array", "down"]],
  ["reverse array Board from 2 count 6", ["array", "from"]],
  ["data Lookup bytes 1,2,3", ["bytes"]],
  ["data Levels words = @Level0", ["words"]],
  ["put char $41 at 8,8", ["char"]],
  ["FrameBuffer = get frame size 8,8 at 0,0", ["get", "frame", "size"]],
  ["put FrameBuf centered at 20", ["centered"]],
  ["if tiles under box X,Y size 2,2 contain hazard goto Hurt", ["tiles", "under", "contain"]],
  ["if box X,Y size 2,2 collides with box A,B size 2,2 goto Hit", ["box", "collides"]],
  ["reflect pattern 0 to 16 count 1 vertical", ["reflect", "pattern", "vertical"]],
  ["rotate pattern 17 to 18 count 1 90", ["rotate", "pattern"]],
  ["set sprite 0 pattern bit 1 on", ["pattern", "bit"]],
  ["sprites flicker on", ["sprites", "flicker", "on"]],
  ["sprites stable 0 to 2", ["sprites", "stable"]],
  ["data PlayerMeta metasprite layers 3", ["data", "metasprite", "layers"]],
  ["set metasprite PlayerMeta frame Frame to Y,X using sprite 0", ["set", "metasprite", "frame", "to", "using", "sprite"]],
  ["if joypad(1).fire.pressed then", ["pressed"]],
  ["if joypad(1).fire.released then", ["released"]],
  ["debug breakpoint \"loop\"", ["debug", "breakpoint"]],
  ["test checkpoint \"ready\"", ["test", "checkpoint"]],
  ["on vblank GameTick", ["vblank"]],
  ["on vblank GameTick saving af, bc, hl", ["vblank", "saving", "af", "bc", "hl"]],
  ["on nmi MyHandler raw", ["on", "nmi", "raw"]],
  ["controllers manual", ["controllers", "manual"]],
  ["poll controllers", ["poll", "controllers"]],
  ["service vblank", ["service", "vblank"]],
  ["service sound", ["service", "sound"]],
  ["startup minimal", ["startup", "minimal"]],
  ["startup skip sound, video, ram", ["startup", "skip", "sound", "video", "ram"]],
  ["vdp register 7 = $F4 direct", ["vdp", "register", "direct"]],
  ["poll vdp status into Flags", ["poll", "vdp", "status", "into"]],
  ["scene Menu uses SceneRam.Menu", ["uses"]],
  ["load default ascii bold italic", ["ascii", "bold", "italic"]],
  ["start timer DoorTimer", ["start", "timer"]],
  ["play sounds 1,2", ["sounds"]],
  ["vpeek vram.name into Value", ["into"]],
  ["read vram vram.name count 64 into Buffer", ["into"]],
  ["fill row 12 from 0 count 32 with $2D", ["from"]],
  ["copy Charset + Offset count 8 to vram.pattern + 128", ["offset"]],
  ["hitbox PlayerHitbox = 3,5 size 10,9", ["size"]],
  ["if sprite 0 hitbox A collides with sprite 1 hitbox B goto Hit", ["collides"]],
  ["find tile coin under box X,Y size 16,16 into HitX,HitY", ["tile", "under", "size", "into"]],
  ["toggle sprite 0 pattern bit 0", ["pattern", "bit"]],
  ["if not bit 0 of Flags goto Label", ["bit", "of"]],
  ["load mode 2 text colors ColorTable", ["colors"]],
  ["120 colors on", ["colors"]],
  ["wipe screen down", ["down"]],
  ["if timer EnemyTimer then MoveEnemy", ["timer"]]
]) {
  const tokens = tokenizeAmyLine(source).tokens;
  for (const word of expected) {
    assert.notEqual(tokens.find((token) => token.text.toLowerCase() === word)?.type, "identifier", `${source}: ${word}`);
  }
}
console.log("Amy syntax tokenizer: PASS");
