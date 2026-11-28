// Game objects (`data Name object ...`, `draw object`, `erase object`):
// compile at every optimizer profile, run the ROM in the GearColeco test core,
// and check the NAME table and sprite attribute table byte for byte.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-game-object-"));
const biosPath = process.env.AMY_COLECO_BIOS || path.join(root, "studio/bios/colecovision.rom");

function compile(name, source, profile = "balanced") {
  const sourcePath = path.join(temp, `${name}.alexis`);
  const romPath = path.join(temp, `${name}-${profile}.rom`);
  fs.writeFileSync(sourcePath, source);
  const run = spawnSync(process.execPath, ["tools/amyc.mjs", sourcePath, "--rom", romPath, "--opt", profile], { cwd: root, encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}`, romPath };
}

const source = `project "Game Object Test"
const BLANK = $20
const KNIGHT_SPRITE = 4
u8 F = 1
u8 TX = 5
u8 TY = 6
data Knight object size 2,2 sprites 2
  frame tiles 65,66,67,68 sprites 4,15,0,0, 8,6,0,-8
  frame tiles 69,70,71,72 sprites 12,15,0,0, 8,6,4,-8
end data
data Spark object sprites 1
  frame sprites 20,11,-4,2
  frame sprites 24,11,-4,2
end data
data Door object size 3,1
  frame tiles 80,81,82
end data
sub start:
  tile screen
  clear sprites
  set sprite count 8
  draw object Knight frame F at TX,TY using sprite KNIGHT_SPRITE
  draw object Knight frame 0 at 10,12 using sprite 1
  draw object Spark frame F to 100,120 using sprite 6
  erase object Knight at 10,12 with BLANK using sprite 1
  draw object Knight at 20,2 using sprite 1
  draw object Door at 26,20
  draw object Spark frame 0 to 40,50 using sprite 7
  erase object Spark using sprite 7
  update sprites
  screen on
  loop forever
end sub
`;

const hasBios = fs.existsSync(biosPath);
for (const profile of ["off", "safe", "balanced", "aggressive", "experimental"]) {
  const build = compile("objects", source, profile);
  assert.equal(build.status, 0, `${profile}: ${build.output}`);
  if (!hasBios) continue;
  const core = await GearcolecoTestCore.create({ seed: 0x4F424A });
  try {
    core.loadBios(fs.readFileSync(biosPath));
    core.loadRom(fs.readFileSync(build.romPath), { region: GEARCOLECO_TEST_REGION.NTSC });
    for (let frame = 0; frame < 20; frame += 1) core.runFrame();
    const nameTable = core.readVram(0x1800, 768);
    const at = (x, y, count) => [...nameTable.slice(y * 32 + x, y * 32 + x + count)];
    assert.deepEqual(at(5, 6, 2), [69, 70], `${profile}: variable frame, top tile row`);
    assert.deepEqual(at(5, 7, 2), [71, 72], `${profile}: variable frame, bottom tile row`);
    assert.deepEqual([...at(10, 12, 2), ...at(10, 13, 2)], [32, 32, 32, 32], `${profile}: erase restores the blank tile`);
    assert.deepEqual([...at(20, 2, 2), ...at(20, 3, 2)], [65, 66, 67, 68], `${profile}: default frame 0`);
    assert.deepEqual(at(26, 20, 3), [80, 81, 82], `${profile}: tile-only object`);
    const sat = core.readVram(0x1B00, 32);
    const sprite = (index) => [...sat.slice(index * 4, index * 4 + 4)];
    // Tile-anchored layers: Y = TileY*8 - 1 + dy, X = TileX*8 + dx.
    assert.deepEqual(sprite(4), [47, 40, 12, 15], `${profile}: layer 0 follows the tile position`);
    assert.deepEqual(sprite(5), [39, 44, 8, 6], `${profile}: layer 1 applies its per-frame offset`);
    assert.deepEqual(sprite(1), [15, 160, 4, 15], `${profile}: redrawn object layer 0`);
    assert.deepEqual(sprite(2), [7, 160, 8, 6], `${profile}: redrawn object layer 1`);
    // Pixel-anchored sprite-only object: Y + dy, X + dx.
    assert.deepEqual(sprite(6), [102, 116, 24, 11], `${profile}: sprite-only object at pixel coordinates`);
    assert.ok(sprite(7)[0] >= 192, `${profile}: erased sprite-only object is hidden below the screen`);
  } finally {
    core.destroy();
  }
}
if (!hasBios) console.log("SKIP runtime checks: no ColecoVision BIOS (set AMY_COLECO_BIOS)");

const diagnostics = [
  ["data A object size 2,2\n  frame tiles 1,2,3\nend data", /requires 4 tile values \(2x2\); found 3/],
  ["data A object sprites 1\n  frame sprites 4,15,0\nend data", /pattern,color,dx,dy; found 3/],
  ["data A object sprites 9\n  frame sprites 4,15,0,0\nend data", /sprite count from 1 to 8/],
  ["data A object size 1,1\n  frame tiles 1\nend data\ndraw object A frame 2 at 1,1", /frame 2 is outside 0\.\.0/],
  ["data A object size 1,1 sprites 1\n  frame tiles 1 sprites 4,15,0,0\nend data\ndraw object A at 1,1", /needs 'using sprite N'/],
  ["data A object size 1,1 sprites 1\n  frame tiles 1 sprites 4,15,0,0\nend data\ndraw object A to 1,1 using sprite 0", /placed on the tile grid/],
  ["draw object Missing at 1,1", /Unknown object 'Missing'/],
  ["data A object\n  frame\nend data", /expects 'data A object size W,H sprites N'/]
];
for (const [body, expected] of diagnostics) {
  const build = compile("diagnostic", `project "Diag"\n${body}\nloop forever\n`);
  assert.notEqual(build.status, 0, `must be rejected:\n${body}`);
  assert.match(build.output, expected, body);
}

fs.rmSync(temp, { recursive: true, force: true });
console.log("game object data, draw, erase, and diagnostics: PASS");
