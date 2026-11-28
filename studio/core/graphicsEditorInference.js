// Source-driven editors.json inference.
//
// The older scanner only looked at project file names (x.pattern + x.color).
// Most Amy programs never name their files that way: the truth about what a
// block of bytes is lives in the statement that uploads it to the VDP.
//
//   copy TilePat count 64 to vram.pattern + 1024     -> tiles, first tile 128
//   decompress zx0 TitleColor to vram.color          -> colour table
//   copy HeroShapes count 128 to vram.spr_pat        -> sprite patterns
//   copy Level1 count 768 to vram.name               -> 32x24 name table
//
// This module reads those statements, pairs pattern and colour uploads that
// land on the same tiles, and proposes editors with the evidence (source line
// numbers) written into each editor's notes. It is pure: no DOM, no project
// state, so it runs in the browser, in workers and in Node tests.

const VRAM_REGIONS = {
  pattern: "pattern",
  color: "color",
  colour: "color",
  name: "name",
  spr_pat: "sprite-pattern",
  sprite_pattern: "sprite-pattern",
  spr_attr: "sprite-attribute",
  sprite_attr: "sprite-attribute"
};

const CODEC_WORDS = new Set([
  "zx0", "zx1", "zx2", "zx7", "aplib", "megalz", "mlz", "exomizer", "exo", "upkr", "amyz",
  "dan1", "dan2", "dan3", "pletter", "lzf", "rle", "mdkrle", "bitbuster", "msc1", "nibble"
]);

function stripComment(line) {
  let inString = false;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (ch === '"') inString = !inString;
    else if (ch === "'" && !inString) return line.slice(0, index);
  }
  return line;
}

function parseNumber(text) {
  const raw = String(text || "").trim();
  if (/^\$[0-9a-f]+$/i.test(raw)) return parseInt(raw.slice(1), 16);
  if (/^0x[0-9a-f]+$/i.test(raw)) return parseInt(raw.slice(2), 16);
  if (/^%[01]+$/.test(raw)) return parseInt(raw.slice(1), 2);
  if (/^[0-9]+$/.test(raw)) return parseInt(raw, 10);
  return null;
}

// Evaluates the small constant expressions used as VRAM offsets and counts:
// numbers, named constants, + - * / and parentheses. Returns null when any
// part is a run-time value, so callers can say "unknown" instead of guessing.
export function evaluateConstantText(text, constants = new Map()) {
  const tokens = String(text || "").match(/\$[0-9a-fA-F]+|0x[0-9a-fA-F]+|%[01]+|[0-9]+|[A-Za-z_][A-Za-z0-9_.]*|[-+*/()]/g);
  if (!tokens || tokens.join("") !== String(text || "").replace(/\s+/g, "")) return null;
  let position = 0;
  let failed = false;
  function primary() {
    const token = tokens[position];
    position += 1;
    if (token === "(") {
      const value = sum();
      if (tokens[position] !== ")") failed = true;
      position += 1;
      return value;
    }
    if (token === "-") return -primary();
    const number = parseNumber(token);
    if (number != null) return number;
    const named = constants.get(String(token || "").toLowerCase());
    if (named == null) failed = true;
    return named ?? 0;
  }
  function product() {
    let value = primary();
    while (tokens[position] === "*" || tokens[position] === "/") {
      const op = tokens[position];
      position += 1;
      const right = primary();
      if (op === "/" && right === 0) failed = true;
      value = op === "*" ? value * right : Math.trunc(value / (right || 1));
    }
    return value;
  }
  function sum() {
    let value = product();
    while (tokens[position] === "+" || tokens[position] === "-") {
      const op = tokens[position];
      position += 1;
      const right = product();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  }
  const result = sum();
  if (failed || position !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

function countByteTokens(body) {
  const tokens = String(body || "").replace(/,/g, " ").split(/\s+/).filter(Boolean);
  let count = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    if (parseNumber(tokens[index]) == null && !/^[A-Za-z_]/.test(tokens[index])) continue;
    if (/^count$/i.test(tokens[index + 1] || "")) {
      const repeat = parseNumber(tokens[index + 2]);
      count += repeat == null ? 1 : repeat;
      index += 2;
    } else if (!/^count$/i.test(tokens[index])) {
      count += 1;
    }
  }
  return count;
}

// One pass over the program: constants, data blocks, assets, sprite size and
// every statement that writes a named source to a VRAM table.
export function scanGraphicsSource(sourceText) {
  const lines = String(sourceText || "").split(/\r?\n/);
  const constants = new Map();
  const blocks = new Map();
  const assets = new Map();
  const uploads = [];
  let spriteSize = null;
  let current = null;
  let currentSub = "";
  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const clean = stripComment(lines[index]).trim();
    if (!clean) continue;
    if (current) {
      if (/^end\s+data\b/i.test(clean)) {
        current.block.length = current.layout === "bitmap8" ? current.rows
          : current.layout === "sprite16" ? current.rows * 2
          : current.count;
        current = null;
      } else if (current.layout === "bytes") {
        current.count += countByteTokens(clean);
      } else if (/"[^"]+"/.test(clean)) {
        current.rows += 1;
      }
      continue;
    }
    let match = /^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+(bytes|bitmap8|sprite16|words)\b(.*)$/i.exec(clean);
    if (match) {
      const layout = match[2].toLowerCase();
      const inlineBody = match[3].replace(/^\s*=\s*/, "").trim();
      const block = { name: match[1], layout, line: lineNumber, length: 0 };
      blocks.set(match[1].toLowerCase(), block);
      if (inlineBody && layout === "bytes") block.length = countByteTokens(inlineBody);
      else current = { block, layout, count: 0, rows: 0 };
      continue;
    }
    match = /^const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i.exec(clean);
    if (match) {
      const value = evaluateConstantText(match[2], constants);
      if (value != null) constants.set(match[1].toLowerCase(), value);
      continue;
    }
    match = /^asset\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+"([^"]+)"(?:\s+codec\s+([A-Za-z0-9_]+))?/i.exec(clean);
    if (match) {
      assets.set(match[1].toLowerCase(), {
        name: match[1],
        path: match[2].replace(/^@project\//i, ""),
        codec: String(match[3] || "raw").toLowerCase(),
        line: lineNumber
      });
      continue;
    }
    match = /^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)/i.exec(clean);
    if (match) { currentSub = match[1]; continue; }
    match = /^sprites\s+(8|16)x(8|16)\b/i.exec(clean);
    if (match) { spriteSize = [Number(match[1]), Number(match[2])]; continue; }

    match = /^(copy|decompress)\s+(.+?)\s+to\s+vram\.([A-Za-z_]+)\s*(?:\+\s*(.+))?$/i.exec(clean);
    if (!match) continue;
    const region = VRAM_REGIONS[match[3].toLowerCase()];
    if (!region) continue;
    const verb = match[1].toLowerCase();
    let body = match[2].trim();
    let codec = "raw";
    if (verb === "decompress") {
      const first = body.split(/\s+/)[0].toLowerCase();
      if (CODEC_WORDS.has(first)) { codec = first; body = body.slice(first.length).trim(); }
      else codec = "packed";
    }
    let countText = "";
    const countMatch = /^(.+?)\s+count\s+(.+)$/i.exec(body);
    if (countMatch) { body = countMatch[1].trim(); countText = countMatch[2].trim(); }
    // "Name", "Name + 16" or "Name[I]" - only a bare name or a constant
    // offset tells us which bytes are uploaded.
    const sourceMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+\s*(.+))?$/.exec(body);
    if (!sourceMatch) continue;
    const offsetText = String(match[4] || "").trim();
    uploads.push({
      line: lineNumber,
      text: clean,
      sub: currentSub,
      verb,
      codec,
      region,
      source: sourceMatch[1],
      sourceOffset: sourceMatch[2] ? evaluateConstantText(sourceMatch[2], constants) : 0,
      count: countText ? evaluateConstantText(countText, constants) : null,
      offset: offsetText ? evaluateConstantText(offsetText, constants) : 0,
      offsetText
    });
  }
  return { constants, blocks, assets, uploads, spriteSize };
}

function titleFromName(name) {
  return String(name || "Graphics")
    .replace(/\.[A-Za-z0-9.]+$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[\/_-]+/g, " ")
    .replace(/\b(pat|pattern|patterns|col|color|colors|colour|z|zx0|rle|data|bytes)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || String(name || "Graphics");
}

// Turns a source name into an editors.json ref, or explains why it cannot be
// edited in place.
function refForSource(scan, upload, fileIndex) {
  const key = upload.source.toLowerCase();
  const asset = scan.assets.get(key);
  if (asset) {
    const file = fileIndex.get(asset.path.toLowerCase());
    return {
      ref: { from: "file", name: asset.path },
      length: file ? file.length : null,
      packed: asset.codec !== "raw",
      missingFile: !file
    };
  }
  const block = scan.blocks.get(key);
  if (!block) return { skip: upload.source + " is not a data block or an asset (probably a run-time buffer)" };
  if (block.layout === "words") return { skip: upload.source + " is a word table" };
  if (upload.verb === "decompress") {
    return { skip: upload.source + " is compressed data typed into the source; move it to a project file (asset ... from \"file\" codec " + upload.codec + ") to edit it visually" };
  }
  return { ref: { from: "inline", name: block.name }, length: block.length, packed: false, layout: block.layout };
}

function sameRef(a, b) {
  return a && b && a.from === b.from && a.name.toLowerCase() === b.name.toLowerCase();
}

function evidenceNote(parts) {
  return "Detected from " + parts.map((upload) => "line " + upload.line + " (" + upload.text + ")").join(" and ") + ".";
}

/**
 * Proposes graphics editors from an Amy program.
 *
 * @param {string} sourceText program source
 * @param {{files?: Array<{name: string, length: number}>}} options project files (decoded length when known)
 * @returns {{editors: object[], skipped: Array<{line: number, text: string, reason: string}>, scan: object}}
 */
export function inferGraphicsEditorsFromSource(sourceText, options = {}) {
  const scan = scanGraphicsSource(sourceText);
  const fileIndex = new Map();
  for (const file of options.files || []) {
    fileIndex.set(String(file.name || "").replace(/^@project\//i, "").toLowerCase(), file);
  }
  const editors = [];
  const skipped = [];
  const usedNames = new Set();
  const uniqueName = (base) => {
    let name = base;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase())) { name = base + " " + suffix; suffix += 1; }
    usedNames.add(name.toLowerCase());
    return name;
  };
  const resolved = [];
  for (const upload of scan.uploads) {
    if (upload.region === "sprite-attribute") continue;
    const info = refForSource(scan, upload, fileIndex);
    if (info.skip) { skipped.push({ line: upload.line, text: upload.text, reason: info.skip }); continue; }
    if (upload.offset == null) {
      skipped.push({ line: upload.line, text: upload.text, reason: "the VRAM offset (" + upload.offsetText + ") is computed at run time" });
      continue;
    }
    if (upload.sourceOffset == null || upload.sourceOffset !== 0) {
      skipped.push({ line: upload.line, text: upload.text, reason: "uploads a slice of " + upload.source + ", not the whole block" });
      continue;
    }
    resolved.push({ ...upload, ...info });
  }

  // --- Tiles: pattern uploads, paired with the colour upload on the same tiles.
  const patternUploads = resolved.filter((upload) => upload.region === "pattern");
  const colorUploads = resolved.filter((upload) => upload.region === "color");
  const charsets = [];
  const seenPattern = [];
  for (const upload of patternUploads) {
    // The same tiles are normally uploaded three times in mode 2 (one per
    // screen third). Keep the first upload of each source as the editor.
    const previous = seenPattern.find((item) => sameRef(item.ref, upload.ref));
    if (previous) { previous.thirds.add(Math.floor(upload.offset / 2048)); continue; }
    const color = colorUploads.find((item) => item.offset === upload.offset && item.sub === upload.sub)
      || colorUploads.find((item) => item.offset === upload.offset)
      || colorUploads.find((item) => (item.offset % 2048) === (upload.offset % 2048));
    const entry = { ...upload, color, thirds: new Set([Math.floor(upload.offset / 2048)]) };
    seenPattern.push(entry);
    const fullScreen = upload.offset === 0 && upload.length === 6144;
    if (fullScreen) {
      const editor = {
        name: uniqueName(titleFromName(upload.ref.name) + " Picture"),
        kind: "bitmap-screen",
        pattern: upload.ref,
        screenMode: "mode2",
        notes: evidenceNote(color ? [upload, color] : [upload])
      };
      if (color) editor.color = color.ref;
      editors.push(editor);
      continue;
    }
    const baseTile = Math.floor((upload.offset % 2048) / 8);
    const editor = {
      name: uniqueName(titleFromName(upload.ref.name) + " Tiles"),
      kind: "charset",
      canvas: [16, 16],
      screenAt: [0, 0],
      pattern: upload.ref,
      baseTile,
      sourceBaseTile: baseTile,
      screenMode: "mode2",
      notes: evidenceNote(color ? [upload, color] : [upload])
    };
    const byteLength = upload.count ?? upload.length;
    if (byteLength) editor.tileCount = Math.max(1, Math.min(256 - baseTile, Math.floor(byteLength / 8)));
    if (color) editor.color = color.ref;
    editors.push(editor);
    charsets.push({ editor, upload });
  }

  // --- Sprites.
  const seenSprites = [];
  for (const upload of resolved.filter((item) => item.region === "sprite-pattern")) {
    if (seenSprites.some((ref) => sameRef(ref, upload.ref))) continue;
    seenSprites.push(upload.ref);
    const size = scan.spriteSize || (upload.layout === "sprite16" ? [16, 16] : [8, 8]);
    const bytesPerSprite = size[0] === 16 ? 32 : 8;
    const basePattern = Math.floor(upload.offset / 8) & 0xFF;
    const editor = {
      name: uniqueName(titleFromName(upload.ref.name) + " Sprites"),
      kind: "sprite-patterns",
      pattern: upload.ref,
      spriteSize: size,
      basePattern,
      sourceBasePattern: basePattern,
      notes: evidenceNote([upload]) + (scan.spriteSize ? "" : " No 'sprites 16x16' statement found, so 8x8 sprites are assumed.")
    };
    const byteLength = upload.count ?? upload.length;
    if (byteLength) editor.spriteCount = Math.max(1, Math.floor(byteLength / bytesPerSprite));
    editors.push(editor);
  }

  // --- Name tables.
  const seenMaps = [];
  for (const upload of resolved.filter((item) => item.region === "name")) {
    if (seenMaps.some((ref) => sameRef(ref, upload.ref))) continue;
    const byteLength = upload.count ?? upload.length;
    if (!byteLength) {
      skipped.push({ line: upload.line, text: upload.text, reason: "the size of " + upload.source + " is not known, so the map width cannot be worked out" });
      continue;
    }
    const column = upload.offset % 32;
    const row = Math.floor(upload.offset / 32);
    if (column !== 0 || byteLength % 32 !== 0 || row + byteLength / 32 > 24) {
      skipped.push({ line: upload.line, text: upload.text, reason: byteLength + " bytes at name-table offset " + upload.offset + " is not a whole number of 32-column rows; add its canvas by hand" });
      continue;
    }
    seenMaps.push(upload.ref);
    // Prefer the tiles uploaded by the same sub, then any tiles.
    const tiles = charsets.find((item) => item.upload.sub === upload.sub) || charsets[0];
    const editor = {
      name: uniqueName(titleFromName(upload.ref.name) + " Map"),
      kind: "tilemap",
      canvas: [32, byteLength / 32],
      screenAt: [0, row],
      blankTile: 32,
      notes: evidenceNote(tiles ? [upload, tiles.upload] : [upload])
    };
    if (upload.ref.from === "inline") editor.entries = [upload.ref.name];
    else editor.source = upload.ref;
    if (tiles) {
      editor.pattern = tiles.editor.pattern;
      if (tiles.editor.color) editor.color = tiles.editor.color;
      editor.baseTile = tiles.editor.baseTile;
      editor.blankTile = tiles.editor.baseTile <= 32 && 32 < tiles.editor.baseTile + (tiles.editor.tileCount || 256) ? 32 : tiles.editor.baseTile;
    } else {
      editor.pattern = { from: "builtin", name: "amy-default-ascii" };
      editor.notes += " No tile upload was found, so the built-in font is used for the preview.";
    }
    editors.push(editor);
  }
  return { editors, skipped, scan };
}

// Adds inferred editors to an existing list without duplicating ones that
// already point at the same data.
export function mergeInferredEditors(existingEditors, inferredEditors) {
  const keyOf = (editor) => {
    const ref = editor.patternRef || editor.pattern || editor.source || null;
    const entries = Array.isArray(editor.entries) ? editor.entries.join(",") : "";
    const refText = ref && typeof ref === "object" ? ref.from + ":" + ref.name : String(ref || "");
    return (String(editor.kind || "") + "|" + refText + "|" + entries).toLowerCase();
  };
  const seenKeys = new Set(existingEditors.map(keyOf));
  const seenNames = new Set(existingEditors.map((editor) => String(editor.name || "").toLowerCase()));
  const additions = [];
  for (const editor of inferredEditors) {
    const key = keyOf(editor);
    if (seenKeys.has(key) || seenNames.has(String(editor.name || "").toLowerCase())) continue;
    seenKeys.add(key);
    additions.push(editor);
  }
  return additions;
}
