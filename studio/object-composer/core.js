// Object Composer core: the document model, TMS9918A drawing rules, rendering,
// and Amy code generation. No DOM here, so Node tests can drive every function.

export const OBJECT_FORMAT_VERSION = 1;
export const STAGE_MARGIN = 16;
export const MAX_SPRITE_LAYERS = 8;
export const SPRITES_PER_SCANLINE = 4;

// Same RGB values as the Studio palette (studio/styles.css). Index 0 is transparent.
export const TMS_PALETTE = Object.freeze([
  [0, 0, 0], [0, 0, 0], [62, 184, 73], [116, 208, 125],
  [89, 85, 224], [128, 118, 241], [185, 94, 81], [101, 219, 239],
  [219, 101, 89], [255, 137, 125], [204, 195, 94], [222, 208, 135],
  [58, 162, 65], [183, 102, 181], [204, 204, 204], [255, 255, 255]
]);
export const TMS_COLOR_NAMES = Object.freeze([
  "transparent", "black", "medium green", "light green", "dark blue", "light blue",
  "dark red", "cyan", "medium red", "light red", "dark yellow", "light yellow",
  "dark green", "magenta", "gray", "white"
]);

const clampInt = (value, minimum, maximum, fallback = minimum) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
};

export function isValidObjectName(name) {
  return /^[A-Za-z][A-Za-z0-9]{0,23}$/.test(String(name || ""));
}

function emptyCell() {
  return { rows: new Array(8).fill(0), colors: new Array(8).fill(0xF0) };
}

function emptyLayer(color = 15) {
  return { rows: new Array(16).fill(0), color, dx: 0, dy: 0 };
}

export function createFrame(model) {
  return {
    cells: Array.from({ length: model.width * model.height }, emptyCell),
    layers: Array.from({ length: model.layerCount }, (_, index) => emptyLayer([15, 6, 11, 7, 9, 3, 13, 14][index % 8]))
  };
}

export function createObject({ name = "Hero", width = 2, height = 2, layerCount = 1 } = {}) {
  const model = {
    version: OBJECT_FORMAT_VERSION,
    name: isValidObjectName(name) ? name : "Hero",
    width: clampInt(width, 0, 8),
    height: clampInt(height, 0, 8),
    layerCount: clampInt(layerCount, 0, MAX_SPRITE_LAYERS),
    baseTile: 128,
    blankTile: 32,
    baseSpritePattern: 0,
    firstSprite: 0,
    frameMs: 160,
    frames: []
  };
  if (!model.width || !model.height) model.width = model.height = 0;
  if (!model.width && !model.layerCount) model.layerCount = 1;
  model.frames.push(createFrame(model));
  return model;
}

export function cloneFrame(frame) {
  return {
    cells: frame.cells.map((cell) => ({ rows: cell.rows.slice(), colors: cell.colors.slice() })),
    layers: frame.layers.map((layer) => ({ rows: layer.rows.slice(), color: layer.color, dx: layer.dx, dy: layer.dy }))
  };
}

export function serializeObject(model) {
  return JSON.stringify({ format: "amy-object", ...model }, null, 1);
}

export function deserializeObject(text) {
  const raw = typeof text === "string" ? JSON.parse(text) : text;
  if (!raw || raw.format !== "amy-object" || !Array.isArray(raw.frames) || !raw.frames.length) {
    throw new Error("This is not an Object Composer file (expected format \"amy-object\").");
  }
  if (!isValidObjectName(raw.name)) throw new Error("The object name must start with a letter and use only letters and digits.");
  const model = createObject({ name: raw.name, width: raw.width, height: raw.height, layerCount: raw.layerCount });
  model.baseTile = clampInt(raw.baseTile, 0, 255, 128);
  model.blankTile = clampInt(raw.blankTile, 0, 255, 32);
  model.baseSpritePattern = clampInt(raw.baseSpritePattern, 0, 252, 0) & 0xFC;
  model.firstSprite = clampInt(raw.firstSprite, 0, 31, 0);
  model.frameMs = clampInt(raw.frameMs, 20, 2000, 160);
  model.frames = raw.frames.map((source) => {
    const frame = createFrame(model);
    frame.cells.forEach((cell, index) => {
      const from = source.cells?.[index];
      if (!from) return;
      for (let row = 0; row < 8; row += 1) {
        cell.rows[row] = clampInt(from.rows?.[row], 0, 255, 0);
        cell.colors[row] = clampInt(from.colors?.[row], 0, 255, 0xF0);
      }
    });
    frame.layers.forEach((layer, index) => {
      const from = source.layers?.[index];
      if (!from) return;
      for (let row = 0; row < 16; row += 1) layer.rows[row] = clampInt(from.rows?.[row], 0, 0xFFFF, 0);
      layer.color = clampInt(from.color, 0, 15, 15);
      layer.dx = clampInt(from.dx, -128, 127, 0);
      layer.dy = clampInt(from.dy, -128, 127, 0);
    });
    return frame;
  });
  return model;
}

// ---- Tile drawing (two colours per 8x1 pixel row, as the TMS9918A requires) ----

export function tilePixelColor(model, frame, x, y) {
  if (x < 0 || y < 0 || x >= model.width * 8 || y >= model.height * 8) return 0;
  const cell = frame.cells[(y >> 3) * model.width + (x >> 3)];
  const row = y & 7;
  const on = (cell.rows[row] >> (7 - (x & 7))) & 1;
  return on ? cell.colors[row] >> 4 : cell.colors[row] & 15;
}

const popcount8 = (value) => {
  let count = 0;
  for (let bits = value & 0xFF; bits; bits &= bits - 1) count += 1;
  return count;
};

// Returns true when the frame changed. The TMS9918A allows two colours per 8x1
// row of a tile. A third colour takes the slot (ink or paper) used by fewer
// other pixels of that row, so the least possible artwork is recoloured.
export function paintTilePixel(model, frame, x, y, color) {
  if (x < 0 || y < 0 || x >= model.width * 8 || y >= model.height * 8) return false;
  const cell = frame.cells[(y >> 3) * model.width + (x >> 3)];
  const row = y & 7;
  const mask = 0x80 >> (x & 7);
  const beforeRow = cell.rows[row];
  const beforeColors = cell.colors[row];
  let ink = beforeColors >> 4;
  let paper = beforeColors & 15;
  const value = color & 15;
  if (value === ink) {
    cell.rows[row] |= mask;
  } else if (value === paper) {
    cell.rows[row] &= ~mask;
  } else {
    const otherInk = popcount8(beforeRow & ~mask);
    const otherPaper = 8 - popcount8(beforeRow | mask);
    if (otherPaper < otherInk) {
      paper = value;
      cell.rows[row] &= ~mask;
    } else {
      ink = value;
      cell.rows[row] |= mask;
    }
  }
  cell.colors[row] = (ink << 4) | paper;
  return cell.rows[row] !== beforeRow || cell.colors[row] !== beforeColors;
}

// Recolours one whole slot of a tile row when a fill covers every pixel of it,
// which changes no other pixel. Returns false when the fill is only partial.
function recolorTileRowSlot(cell, row, columnMask, value) {
  const bits = cell.rows[row];
  const ink = cell.colors[row] >> 4;
  const paper = cell.colors[row] & 15;
  if (columnMask === (bits & 0xFF) && bits) {
    if (value === paper) { cell.rows[row] = 0; cell.colors[row] = (ink << 4) | paper; }
    else cell.colors[row] = (value << 4) | paper;
    return true;
  }
  if (columnMask === (~bits & 0xFF)) {
    if (value === ink) cell.rows[row] = 0xFF;
    else cell.colors[row] = (ink << 4) | value;
    return true;
  }
  return false;
}

// ---- Sprite drawing (one colour per layer, 16x16 one-bit pattern) ----

export function spritePixel(layer, x, y) {
  const localX = x - layer.dx;
  const localY = y - layer.dy;
  if (localX < 0 || localY < 0 || localX > 15 || localY > 15) return 0;
  return (layer.rows[localY] >> (15 - localX)) & 1;
}

export function paintSpritePixel(layer, x, y, on) {
  const localX = x - layer.dx;
  const localY = y - layer.dy;
  if (localX < 0 || localY < 0 || localX > 15 || localY > 15) return false;
  const mask = 0x8000 >> localX;
  const before = layer.rows[localY];
  layer.rows[localY] = on ? before | mask : before & ~mask;
  return layer.rows[localY] !== before;
}

// target: "tiles" or a sprite layer index. Flood fill stays inside the target.
export function floodFill(model, frame, target, x, y, color) {
  const isTiles = target === "tiles";
  const layer = isTiles ? null : frame.layers[target];
  const bounds = isTiles
    ? { x0: 0, y0: 0, x1: model.width * 8 - 1, y1: model.height * 8 - 1 }
    : { x0: layer.dx, y0: layer.dy, x1: layer.dx + 15, y1: layer.dy + 15 };
  if (x < bounds.x0 || y < bounds.y0 || x > bounds.x1 || y > bounds.y1) return false;
  const read = (px, py) => isTiles ? tilePixelColor(model, frame, px, py) : spritePixel(layer, px, py);
  const wanted = isTiles ? color & 15 : (color ? 1 : 0);
  const from = read(x, y);
  if (from === wanted) return false;
  const width = bounds.x1 - bounds.x0 + 1;
  const seen = new Uint8Array(width * (bounds.y1 - bounds.y0 + 1));
  const region = [];
  const stack = [[x, y]];
  while (stack.length) {
    const [px, py] = stack.pop();
    if (px < bounds.x0 || py < bounds.y0 || px > bounds.x1 || py > bounds.y1) continue;
    const key = (py - bounds.y0) * width + (px - bounds.x0);
    if (seen[key] || read(px, py) !== from) continue;
    seen[key] = 1;
    region.push([px, py]);
    stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
  }
  // The region is fixed before painting, because a tile row's colour change
  // can recolour neighbouring pixels and would otherwise mislead the search.
  if (!isTiles) {
    for (const [px, py] of region) paintSpritePixel(layer, px, py, wanted);
    return region.length > 0;
  }
  const rowMasks = new Map();
  for (const [px, py] of region) {
    const key = ((py >> 3) * model.width + (px >> 3)) * 8 + (py & 7);
    rowMasks.set(key, (rowMasks.get(key) || 0) | (0x80 >> (px & 7)));
  }
  const partial = new Set();
  for (const [key, columnMask] of rowMasks) {
    if (!recolorTileRowSlot(frame.cells[key >> 3], key & 7, columnMask, wanted)) partial.add(key);
  }
  for (const [px, py] of region) {
    if (partial.has(((py >> 3) * model.width + (px >> 3)) * 8 + (py & 7))) paintTilePixel(model, frame, px, py, wanted);
  }
  return region.length > 0;
}

// ---- Rendering ----

export function stageSize(model) {
  return { width: model.width * 8 + STAGE_MARGIN * 2, height: model.height * 8 + STAGE_MARGIN * 2 };
}

// Palette indexes for the whole stage; 0 means the backdrop shows through.
// Layer 0 is drawn last because the first sprite has the highest priority.
export function renderFrame(model, frame, { showTiles = true, showSprites = true, onlyLayer = null } = {}) {
  const { width, height } = stageSize(model);
  const pixels = new Uint8Array(width * height);
  if (showTiles) {
    for (let y = 0; y < model.height * 8; y += 1) {
      for (let x = 0; x < model.width * 8; x += 1) {
        pixels[(y + STAGE_MARGIN) * width + x + STAGE_MARGIN] = tilePixelColor(model, frame, x, y);
      }
    }
  }
  if (showSprites) {
    for (let index = frame.layers.length - 1; index >= 0; index -= 1) {
      if (onlyLayer !== null && onlyLayer !== index) continue;
      const layer = frame.layers[index];
      if (!layer.color) continue;
      for (let row = 0; row < 16; row += 1) {
        const bits = layer.rows[row];
        if (!bits) continue;
        const py = layer.dy + row + STAGE_MARGIN;
        if (py < 0 || py >= height) continue;
        for (let column = 0; column < 16; column += 1) {
          if (!((bits >> (15 - column)) & 1)) continue;
          const px = layer.dx + column + STAGE_MARGIN;
          if (px >= 0 && px < width) pixels[py * width + px] = layer.color;
        }
      }
    }
  }
  return { width, height, pixels };
}

// The TMS9918A shows at most four sprites on one scanline. Rows of a layer
// that are empty still count: the chip counts sprite boxes, not lit pixels.
export function scanlineReport(model) {
  let worst = 0;
  let worstFrame = 0;
  model.frames.forEach((frame, frameIndex) => {
    const counts = new Map();
    for (const layer of frame.layers) {
      for (let row = 0; row < 16; row += 1) counts.set(layer.dy + row, (counts.get(layer.dy + row) || 0) + 1);
    }
    for (const count of counts.values()) {
      if (count > worst) { worst = count; worstFrame = frameIndex; }
    }
  });
  return { worst, worstFrame, limit: SPRITES_PER_SCANLINE, ok: worst <= SPRITES_PER_SCANLINE };
}

// ---- Export ----

// 16x16 sprite bytes in TMS9918A order: 16 left-column bytes, then 16 right.
export function spritePatternBytes(layer) {
  const bytes = new Array(32);
  for (let row = 0; row < 16; row += 1) {
    bytes[row] = (layer.rows[row] >> 8) & 0xFF;
    bytes[16 + row] = layer.rows[row] & 0xFF;
  }
  return bytes;
}

function isBlankCell(cell) {
  return cell.rows.every((row) => row === 0) && cell.colors.every((color) => (color & 15) === 0);
}

// Identical tiles and identical sprite patterns are stored once.
export function exportTables(model) {
  const tiles = [];
  const tileIndex = new Map();
  const patterns = [];
  const patternIndex = new Map();
  const frames = model.frames.map((frame) => {
    const tileNumbers = frame.cells.map((cell) => {
      if (isBlankCell(cell)) return model.blankTile;
      const key = `${cell.rows.join(",")}|${cell.colors.join(",")}`;
      if (!tileIndex.has(key)) {
        tileIndex.set(key, tiles.length);
        tiles.push({ pattern: cell.rows.slice(), color: cell.colors.slice() });
      }
      return model.baseTile + tileIndex.get(key);
    });
    const layers = frame.layers.map((layer) => {
      const bytes = spritePatternBytes(layer);
      const key = bytes.join(",");
      if (!patternIndex.has(key)) {
        patternIndex.set(key, patterns.length);
        patterns.push(bytes);
      }
      return { pattern: model.baseSpritePattern + patternIndex.get(key) * 4, color: layer.color, dx: layer.dx, dy: layer.dy };
    });
    return { tiles: tileNumbers, layers };
  });
  return { tiles, patterns, frames };
}

export function validateObject(model) {
  const problems = [];
  const tables = exportTables(model);
  if (!isValidObjectName(model.name)) problems.push("Name the object with letters and digits, starting with a letter.");
  if (model.baseTile + tables.tiles.length > 256) {
    problems.push(`${tables.tiles.length} tiles from tile ${model.baseTile} pass tile 255. Lower the first tile number or simplify the drawing.`);
  }
  if (model.baseSpritePattern % 4) problems.push("The first sprite pattern must be a multiple of 4 for 16x16 sprites.");
  if (model.baseSpritePattern + tables.patterns.length * 4 > 256) {
    problems.push(`${tables.patterns.length} sprite patterns from pattern ${model.baseSpritePattern} pass pattern 252.`);
  }
  if (model.firstSprite + model.layerCount > 32) problems.push("The sprite layers pass hardware sprite 31. Lower the first sprite number.");
  return { problems, tables };
}

const hex = (value) => `$${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`;

function byteBlock(name, rows) {
  return [`data ${name} bytes`, ...rows.map((row) => `  ${row.map(hex).join(",")}`), "end data"];
}

export function objectFilePath(model) {
  return `objects/${model.name}.amyobj.json`;
}

export function managedBlockId(model) {
  return `object-composer:${model.name}`;
}

// The Amy source for one object: pattern data, the `object` declaration, and a
// loader routine. It relies only on documented statements.
export function generateAmy(model) {
  const { problems, tables } = validateObject(model);
  if (problems.length) throw new Error(problems.join(" "));
  const name = model.name;
  const lines = [];
  const parts = [];
  if (model.width) parts.push(`${model.width}x${model.height} tiles`);
  if (model.layerCount) parts.push(`${model.layerCount} sprite layer${model.layerCount === 1 ? "" : "s"}`);
  parts.push(`${model.frames.length} frame${model.frames.length === 1 ? "" : "s"}`);
  const usingSprite = model.layerCount ? ` using sprite ${model.firstSprite}` : "";
  const drawLine = model.width
    ? `draw object ${name} frame Pose at TileX,TileY${usingSprite}`
    : `draw object ${name} frame Pose to Y,X${usingSprite}`;
  lines.push(
    `' ${name}: ${parts.join(", ")}. Drawn in Object Composer (${objectFilePath(model)}).`,
    "' Change the drawing there and send it again; this block is replaced as a whole.",
    `' Use:  ${model.layerCount ? "sprites 16x16 : " : ""}Load${name}Graphics : ${drawLine}${model.layerCount ? " : update sprites" : ""}`
  );
  if (tables.tiles.length) {
    lines.push(...byteBlock(`${name}TilePattern`, tables.tiles.map((tile) => tile.pattern)));
    lines.push(...byteBlock(`${name}TileColor`, tables.tiles.map((tile) => tile.color)));
  }
  if (tables.patterns.length) {
    const rows = [];
    for (const pattern of tables.patterns) rows.push(pattern.slice(0, 16), pattern.slice(16));
    lines.push(...byteBlock(`${name}SpritePattern`, rows));
  }
  const header = [`data ${name} object`];
  if (model.width) header.push(`size ${model.width},${model.height}`);
  if (model.layerCount) header.push(`sprites ${model.layerCount}`);
  lines.push(header.join(" "));
  for (const frame of tables.frames) {
    const segments = ["  frame"];
    if (model.width) segments.push(`tiles ${frame.tiles.join(",")}`);
    if (model.layerCount) segments.push(`sprites ${frame.layers.map((layer) => `${layer.pattern},${layer.color},${layer.dx},${layer.dy}`).join(", ")}`);
    lines.push(segments.join(" "));
  }
  lines.push("end data", `sub Load${name}Graphics:`);
  if (tables.tiles.length) {
    const offset = model.baseTile * 8;
    const count = tables.tiles.length * 8;
    lines.push(
      `  copy ${name}TilePattern count ${count} to vram.pattern + ${offset}`,
      "  duplicate mode 2 patterns",
      `  copy ${name}TileColor count ${count} to vram.color + ${offset}`
    );
  }
  if (tables.patterns.length) {
    lines.push(`  copy ${name}SpritePattern count ${tables.patterns.length * 32} to vram.spr_pat + ${model.baseSpritePattern * 8}`);
  }
  lines.push("end sub");
  return lines.join("\n");
}

export function romCost(model) {
  const { tables } = validateObject(model);
  const tileFrames = model.width ? model.frames.length * model.width * model.height + (model.frames.length > 1 ? model.frames.length * 2 : 0) : 0;
  let layerTables = 0;
  for (let layer = 0; layer < model.layerCount; layer += 1) {
    for (const field of ["pattern", "color", "dx", "dy"]) {
      const values = tables.frames.map((frame) => frame.layers[layer][field]);
      if (!values.every((value) => value === values[0])) layerTables += values.length;
    }
  }
  return {
    tiles: tables.tiles.length,
    spritePatterns: tables.patterns.length,
    bytes: tables.tiles.length * 16 + tables.patterns.length * 32 + tileFrames + layerTables
  };
}

// ---- Structure edits ----

// Changes the tile size in place and keeps the cells that still fit.
export function resizeObject(model, width, height) {
  let nextWidth = clampInt(width, 0, 8);
  let nextHeight = clampInt(height, 0, 8);
  if (!nextWidth || !nextHeight) nextWidth = nextHeight = 0;
  if (!nextWidth && !model.layerCount) throw new Error("An object needs tiles, sprite layers, or both.");
  for (const frame of model.frames) {
    const cells = [];
    for (let y = 0; y < nextHeight; y += 1) {
      for (let x = 0; x < nextWidth; x += 1) {
        cells.push(x < model.width && y < model.height ? frame.cells[y * model.width + x] : emptyCell());
      }
    }
    frame.cells = cells;
  }
  model.width = nextWidth;
  model.height = nextHeight;
}

export function setLayerCount(model, count) {
  const next = clampInt(count, 0, MAX_SPRITE_LAYERS);
  if (!next && !model.width) throw new Error("An object needs tiles, sprite layers, or both.");
  for (const frame of model.frames) {
    while (frame.layers.length > next) frame.layers.pop();
    while (frame.layers.length < next) {
      const index = frame.layers.length;
      // A new layer copies its colour and offset from frame 0 so frames stay aligned.
      const reference = model.frames[0].layers[index];
      const layer = emptyLayer([15, 6, 11, 7, 9, 3, 13, 14][index % 8]);
      if (reference && reference !== layer) { layer.color = reference.color; layer.dx = reference.dx; layer.dy = reference.dy; }
      frame.layers.push(layer);
    }
  }
  model.layerCount = next;
}

// Cells on a straight line between two stage pixels, so fast strokes leave no gaps.
export function linePixels(x0, y0, x1, y1) {
  const points = [];
  let x = x0; let y = y0;
  const dx = Math.abs(x1 - x0); const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1; const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    points.push([x, y]);
    if (x === x1 && y === y1) break;
    const doubled = 2 * error;
    if (doubled >= dy) { error += dy; x += sx; }
    if (doubled <= dx) { error += dx; y += sy; }
  }
  return points;
}

// ---- Whole-picture operations ----

const colorDistance = (a, b) => {
  const [r1, g1, b1] = TMS_PALETTE[a || 1];
  const [r2, g2, b2] = TMS_PALETTE[b || 1];
  return (r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2;
};

export function nearestPaletteIndex(red, green, blue) {
  let best = 1;
  let bestDistance = Infinity;
  for (let index = 1; index < 16; index += 1) {
    const [r, g, b] = TMS_PALETTE[index];
    const distance = (r - red) ** 2 + (g - green) ** 2 + (b - blue) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = index; }
  }
  return best;
}

// The tile area of a frame as palette indexes, one per pixel.
export function tilePixelGrid(model, frame) {
  const width = model.width * 8;
  const height = model.height * 8;
  const grid = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) grid[y * width + x] = tilePixelColor(model, frame, x, y);
  return grid;
}

// Writes a full grid of palette indexes into the tiles. Each 8x1 row keeps its
// two most used colours; every other pixel takes the nearer of the two. The
// returned `lost` lists the pixels whose colour had to change, with the colour
// they wanted, so a caller can move them to sprite layers.
export function setTilePixelGrid(model, frame, grid) {
  const width = model.width * 8;
  const lost = [];
  for (let cellY = 0; cellY < model.height; cellY += 1) {
    for (let cellX = 0; cellX < model.width; cellX += 1) {
      const cell = frame.cells[cellY * model.width + cellX];
      for (let row = 0; row < 8; row += 1) {
        const y = cellY * 8 + row;
        const counts = new Map();
        for (let column = 0; column < 8; column += 1) {
          const color = grid[y * width + cellX * 8 + column] & 15;
          counts.set(color, (counts.get(color) || 0) + 1);
        }
        const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([color]) => color);
        // Transparent, when present, is always the paper so the backdrop shows.
        let paper = ranked.includes(0) ? 0 : ranked[0];
        let ink = ranked.find((color) => color !== paper);
        if (ink === undefined) { ink = paper === 0 ? 15 : paper; if (paper !== 0) paper = ranked[0]; }
        let bits = 0;
        for (let column = 0; column < 8; column += 1) {
          const x = cellX * 8 + column;
          const wanted = grid[y * width + x] & 15;
          let useInk;
          if (wanted === ink) useInk = true;
          else if (wanted === paper) useInk = false;
          else {
            // Transparent never turns into ink by accident and ink never turns transparent.
            useInk = wanted === 0 ? false : (paper === 0 ? true : colorDistance(wanted, ink) <= colorDistance(wanted, paper));
            lost.push({ x, y, color: wanted });
          }
          if (useInk) bits |= 0x80 >> column;
        }
        cell.rows[row] = ink === paper ? 0 : bits;
        cell.colors[row] = (ink << 4) | paper;
      }
    }
  }
  return lost;
}

// Moves colours the tiles could not hold onto sprite layers: for each lost
// colour, most pixels first, one 16x16 layer is placed where it covers the most
// of them. Returns how many lost pixels are now shown correctly.
export function overlayLostColors(model, frame, lost, { firstLayer = 0 } = {}) {
  let remaining = lost.slice();
  let recovered = 0;
  for (let layerIndex = firstLayer; layerIndex < frame.layers.length && remaining.length; layerIndex += 1) {
    const byColor = new Map();
    for (const pixel of remaining) byColor.set(pixel.color, (byColor.get(pixel.color) || 0) + 1);
    const color = [...byColor.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const pixels = remaining.filter((pixel) => pixel.color === color);
    let best = { count: -1, x: 0, y: 0 };
    const tried = new Set();
    for (const anchor of pixels) {
      for (const originX of [anchor.x, anchor.x - 15]) {
        for (const originY of [anchor.y, anchor.y - 15]) {
          const key = `${originX},${originY}`;
          if (tried.has(key)) continue;
          tried.add(key);
          let count = 0;
          for (const pixel of pixels) if (pixel.x >= originX && pixel.x < originX + 16 && pixel.y >= originY && pixel.y < originY + 16) count += 1;
          if (count > best.count) best = { count, x: originX, y: originY };
        }
      }
    }
    const layer = frame.layers[layerIndex];
    layer.rows.fill(0);
    layer.color = color;
    layer.dx = best.x;
    layer.dy = best.y;
    remaining = remaining.filter((pixel) => {
      if (pixel.color !== color || pixel.x < best.x || pixel.x >= best.x + 16 || pixel.y < best.y || pixel.y >= best.y + 16) return true;
      layer.rows[pixel.y - best.y] |= 0x8000 >> (pixel.x - best.x);
      recovered += 1;
      return false;
    });
  }
  return { recovered, remaining: remaining.length };
}

// Turns RGBA pixels (a decoded picture) into the current frame. The picture is
// scaled to the tile area with nearest-neighbour sampling.
export function importPicture(model, frame, picture, { useSprites = true } = {}) {
  if (!model.width) throw new Error("Give the object a tile size before importing a picture.");
  const width = model.width * 8;
  const height = model.height * 8;
  const grid = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(picture.height - 1, Math.floor((y + 0.5) * picture.height / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(picture.width - 1, Math.floor((x + 0.5) * picture.width / width));
      const at = (sourceY * picture.width + sourceX) * 4;
      grid[y * width + x] = picture.data[at + 3] < 128 ? 0 : nearestPaletteIndex(picture.data[at], picture.data[at + 1], picture.data[at + 2]);
    }
  }
  const lost = setTilePixelGrid(model, frame, grid);
  for (const layer of frame.layers) layer.rows.fill(0);
  const overlay = useSprites && frame.layers.length ? overlayLostColors(model, frame, lost) : { recovered: 0, remaining: lost.length };
  return { pixels: width * height, changed: lost.length, recovered: overlay.recovered, remaining: overlay.remaining };
}

// The smallest tile size (up to 8x8) that shows a picture without shrinking it,
// or the largest that keeps its proportions when it is bigger than 64x64.
export function tileSizeForPicture(pictureWidth, pictureHeight) {
  const scale = Math.min(1, 64 / pictureWidth, 64 / pictureHeight);
  return {
    width: Math.max(1, Math.min(8, Math.ceil(pictureWidth * scale / 8))),
    height: Math.max(1, Math.min(8, Math.ceil(pictureHeight * scale / 8)))
  };
}

// kind: "flip-h", "flip-v", "left", "right", "up", "down", "clear".
// target: "tiles" or a sprite layer index. Shifts wrap around.
export function transformTarget(model, frame, target, kind) {
  const map = (width, height, read) => {
    const out = new Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let fromX = x;
        let fromY = y;
        if (kind === "flip-h") fromX = width - 1 - x;
        else if (kind === "flip-v") fromY = height - 1 - y;
        else if (kind === "left") fromX = (x + 1) % width;
        else if (kind === "right") fromX = (x + width - 1) % width;
        else if (kind === "up") fromY = (y + 1) % height;
        else if (kind === "down") fromY = (y + height - 1) % height;
        out[y * width + x] = kind === "clear" ? 0 : read(fromX, fromY);
      }
    }
    return out;
  };
  if (target === "tiles") {
    const width = model.width * 8;
    const height = model.height * 8;
    if (!width) return;
    const grid = tilePixelGrid(model, frame);
    setTilePixelGrid(model, frame, Uint8Array.from(map(width, height, (x, y) => grid[y * width + x])));
    return;
  }
  const layer = frame.layers[target];
  if (!layer) return;
  const bits = map(16, 16, (x, y) => (layer.rows[y] >> (15 - x)) & 1);
  for (let y = 0; y < 16; y += 1) {
    let row = 0;
    for (let x = 0; x < 16; x += 1) if (bits[y * 16 + x]) row |= 0x8000 >> x;
    layer.rows[y] = row;
  }
}

// A copy of one target of a frame, and its paste into another frame.
export function copyTarget(model, frame, target) {
  if (target === "tiles") return { kind: "tiles", width: model.width, height: model.height, cells: frame.cells.map((cell) => ({ rows: cell.rows.slice(), colors: cell.colors.slice() })) };
  const layer = frame.layers[target];
  return layer ? { kind: "sprite", rows: layer.rows.slice(), color: layer.color, dx: layer.dx, dy: layer.dy } : null;
}

export function pasteTarget(model, frame, target, clip) {
  if (!clip) return false;
  if (target === "tiles") {
    if (clip.kind !== "tiles" || clip.width !== model.width || clip.height !== model.height) return false;
    frame.cells = clip.cells.map((cell) => ({ rows: cell.rows.slice(), colors: cell.colors.slice() }));
    return true;
  }
  if (clip.kind !== "sprite" || !frame.layers[target]) return false;
  Object.assign(frame.layers[target], { rows: clip.rows.slice(), color: clip.color, dx: clip.dx, dy: clip.dy });
  return true;
}

// ---- A complete program that shows the object and moves it with the joystick ----
export function generateDemoProgram(model) {
  const name = model.name;
  const sprite = model.layerCount ? ` using sprite ${model.firstSprite}` : "";
  const frames = model.frames.length;
  const lines = [
    `project "${name} demo"`,
    "' A complete program made by the Object Composer: it shows the object and",
    "' moves it with the joystick of controller 1.",
    model.width ? "u8 X = 14" : "u8 X = 120",
    model.width ? "u8 Y = 10" : "u8 Y = 88",
    "u8 Pose = 0",
    "u8 Tick = 0",
    "",
    generateAmy(model),
    "",
    "sub start:",
    "  tile screen"
  ];
  if (model.layerCount) lines.push("  sprites 16x16", "  clear sprites", `  set sprite count ${model.firstSprite + model.layerCount}`);
  lines.push(`  Load${name}Graphics`, "  screen on", "Again:", "  wait", "  Tick += 1");
  if (model.width) {
    // Tiles move a whole character at a time, so step every fourth frame.
    lines.push(
      "  if Tick = 4 then",
      "    Tick = 0",
      `    erase object ${name} at X,Y with ${model.blankTile}${sprite}`,
      "    if joypad(1).left then",
      "      if X > 2 then X -= 1",
      "    end if",
      "    if joypad(1).right then",
      `      if X < ${30 - model.width} then X += 1`,
      "    end if",
      "    if joypad(1).up then",
      "      if Y > 1 then Y -= 1",
      "    end if",
      "    if joypad(1).down then",
      `      if Y < ${23 - model.height} then Y += 1`,
      "    end if"
    );
    if (frames > 1) lines.push("    Pose += 1", `    if Pose = ${frames} then Pose = 0`);
    lines.push(`    draw object ${name} frame Pose at X,Y${sprite}`);
    if (model.layerCount) lines.push("    update sprites");
    lines.push("  end if");
  } else {
    lines.push(
      "  if joypad(1).left then",
      "    if X > 16 then X -= 1",
      "  end if",
      "  if joypad(1).right then",
      "    if X < 224 then X += 1",
      "  end if",
      "  if joypad(1).up then",
      "    if Y > 8 then Y -= 1",
      "  end if",
      "  if joypad(1).down then",
      "    if Y < 168 then Y += 1",
      "  end if"
    );
    if (frames > 1) lines.push("  if Tick = 8 then", "    Tick = 0", "    Pose += 1", `    if Pose = ${frames} then Pose = 0`, "  end if");
    lines.push(`  draw object ${name} frame Pose to Y,X${sprite}`, "  update sprites");
  }
  lines.push("  goto Again", "end sub", "");
  return lines.join("\n");
}
