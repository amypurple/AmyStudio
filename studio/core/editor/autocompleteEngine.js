// Autocomplete ranking, separate from the DOM so it can be tested and timed.
//
// What it adds over a plain "line starts with" filter:
//   * word matching      "spr col" finds "if sprite collision then"
//   * context slots      after "gosub " only subs, after "copy " only data,
//                        after "vram." the table names, after "joypad(1)." the
//                        buttons, after "draw object " the project's objects
//   * project statements objects and assets get ready-to-use lines with their
//                        real names
//   * placeholders       the example names in a statement (PlayerX, 8,8) are
//                        selected one after the other with Tab

const VRAM_MEMBERS = [
  ["pattern", "Tile shapes: 8 bytes per tile, 3 x 2048 bytes in Graphics II"],
  ["color", "Tile colours: one byte per tile row (ink in the high nibble, paper in the low)"],
  ["name", "Name table: 32 x 24 tile numbers, the picture on screen"],
  ["spr_pat", "Sprite shapes: 8 bytes per 8x8 sprite, 32 per 16x16 sprite"],
  ["spr_attr", "Sprite attributes: Y, X, pattern, colour for each of the 32 sprites"]
];

const JOYPAD_MEMBERS = [
  ["left", "Stick held left"], ["right", "Stick held right"], ["up", "Stick held up"], ["down", "Stick held down"],
  ["fire", "Either fire button held"], ["fire.pressed", "True once when a fire button goes down"],
  ["fire.released", "True once when the fire buttons are released"],
  ["button1", "Left fire button held"], ["button2", "Right fire button held"],
  ["action", "Any Super Action button held"], ["action.pressed", "True once for a new action-button press"]
];

const TYPE_DETAIL = {
  u8: "byte 0..255", i8: "signed byte -128..127", u16: "word 0..65535", i16: "signed word -32768..32767",
  bool: "true/false", u32: "32-bit", i32: "signed 32-bit", fixed: "8.8 fixed point", ufixed: "8.8 unsigned fixed point",
  fixed32: "16.16 fixed point", fp5: "5-byte floating point"
};

function stripComment(line) {
  let inString = false;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (ch === '"') inString = !inString;
    else if (ch === "'" && !inString) return line.slice(0, index);
  }
  return line;
}

/**
 * Everything in the program a completion can name.
 * kind: variable | constant | data | object | asset | sub | function | label
 */
export function extractProjectSymbols(sourceText, isTypeName = (name) => Object.hasOwn(TYPE_DETAIL, String(name).toLowerCase())) {
  const symbols = [];
  const seen = new Set();
  const push = (name, kind, detail, extra = {}) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    symbols.push({ name, kind, detail, ...extra });
  };
  let inData = false;
  for (const rawLine of String(sourceText || "").split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    if (inData) {
      if (/^end\s+data\b/i.test(line)) inData = false;
      continue;
    }
    let match = /^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z0-9_]+)\b(.*)$/i.exec(line);
    if (match) {
      const layout = match[2].toLowerCase();
      if (layout === "object") {
        const size = /size\s+(\d+)\s*,\s*(\d+)/i.exec(match[3]);
        const sprites = /sprites\s+(\d+)/i.exec(match[3]);
        push(match[1], "object", "Object" + (size ? " " + size[1] + "x" + size[2] + " tiles" : "") + (sprites ? ", " + sprites[1] + " sprite layer" + (sprites[1] === "1" ? "" : "s") : ""),
          { spriteLayers: sprites ? Number(sprites[1]) : 0 });
      } else {
        push(match[1], "data", "ROM data (" + layout + ")", { layout });
      }
      const inline = layout === "bytes" && match[3].replace(/^\s*=\s*/, "").trim();
      if (!inline) inData = true;
      continue;
    }
    match = /^asset\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+"([^"]+)"(?:\s+codec\s+([A-Za-z0-9_]+))?/i.exec(line);
    if (match) {
      push(match[1], "asset", "Project file " + match[2] + (match[3] && match[3].toLowerCase() !== "raw" ? " (" + match[3].toLowerCase() + ")" : ""),
        { codec: String(match[3] || "raw").toLowerCase(), path: match[2] });
      continue;
    }
    match = /^const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i.exec(line);
    if (match) { push(match[1], "constant", "Constant = " + match[2].trim()); continue; }
    match = /^(sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?/i.exec(line);
    if (match) {
      const isFunction = match[1].toLowerCase() === "function";
      push(match[2], isFunction ? "function" : "sub", (isFunction ? "Function" : "Subroutine") + (match[3] && match[3] !== "()" ? " " + match[3] : ""),
        { params: match[3] && match[3] !== "()" ? match[3] : "" });
      continue;
    }
    match = /^(?:local\s+)?(?:ram\s+|dim\s+)?(?:bcd\s+[23]\s+)?([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\[[^\]]*\])?/i.exec(line);
    if (match && isTypeName(match[1])) {
      const type = match[1].toLowerCase();
      push(match[2], "variable", (match[3] ? "Array " + match[3] + " of " : "") + type + (TYPE_DETAIL[type] ? " (" + TYPE_DETAIL[type] + ")" : ""),
        { type, array: Boolean(match[3]) });
      continue;
    }
    match = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*$/.exec(line);
    if (match) push(match[1], "label", "Label");
  }
  return symbols;
}

/**
 * What kind of name fits at the caret. `before` is the line up to the start of
 * the word being typed.
 */
export function completionContext(before) {
  const text = String(before || "").toLowerCase();
  if (/\bvram\.$/.test(text)) return { slot: "member", members: VRAM_MEMBERS };
  if (/\bjoypad\(\s*[12]\s*\)\.$/.test(text)) return { slot: "member", members: JOYPAD_MEMBERS };
  if (/\b(?:draw|erase)\s+object\s+$/.test(text)) return { slot: "symbol", kinds: ["object"] };
  if (/\b(?:gosub|call|on\s+vblank)\s+$/.test(text)) return { slot: "symbol", kinds: ["sub"] };
  if (/\bgoto\s+$/.test(text)) return { slot: "symbol", kinds: ["label"] };
  if (/^\s*decompress\s+(?:[a-z0-9]+\s+)?$/.test(text)) return { slot: "symbol", kinds: ["asset", "data"] };
  if (/^\s*copy\s+$/.test(text)) return { slot: "symbol", kinds: ["data", "asset", "variable"] };
  if (/^\s*(?:copy|decompress)\b.*\bto\s+$/.test(text)) {
    return { slot: "member", members: VRAM_MEMBERS.map(([name, detail]) => ["vram." + name, detail]) };
  }
  if (/\baddress\s+of\s+$/.test(text)) return { slot: "symbol", kinds: ["data", "variable", "asset"] };
  if (/(?:[=+\-*\/<>&|,(]|\b(?:if|then|else|while|until|to|step|and|or|not|mod|at|frame|count|with|by))\s*$/.test(text)) {
    return { slot: "symbol", kinds: ["variable", "constant", "function"], value: true };
  }
  if (!text.trim()) return { slot: "statement" };
  return { slot: "any" };
}

// Each typed word must start a word of the statement, in order.
// Returns a distance (lower is closer) or -1.
export function wordMatchDistance(typed, snippet) {
  const want = String(typed || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!want.length) return -1;
  const have = String(snippet || "").toLowerCase().split(/[^a-z0-9_$]+/).filter(Boolean);
  let position = 0;
  let distance = 0;
  for (const word of want) {
    let found = -1;
    for (let index = position; index < have.length; index += 1) {
      if (have[index].startsWith(word)) { found = index; break; }
    }
    if (found < 0) return -1;
    distance += found - position;
    position = found + 1;
  }
  return distance;
}

// Statements written with the project's own names.
export function projectStatements(symbols) {
  const items = [];
  for (const symbol of symbols) {
    if (symbol.kind === "object") {
      const using = symbol.spriteLayers ? " using sprite 0" : "";
      items.push({ snippet: "draw object " + symbol.name + " frame 0 at 8,8" + using, detail: symbol.detail + ": tiles and sprites drawn together", project: true });
      items.push({ snippet: "erase object " + symbol.name + " at 8,8 with 32" + using, detail: "Put tile 32 back where " + symbol.name + " was and hide its sprites", project: true });
    } else if (symbol.kind === "asset" && symbol.codec !== "raw" && /\.(pattern|pat|chr|color|col|clr|name|nam|sprpat)\b/i.test(symbol.path || "")) {
      const table = /\.(pattern|pat|chr)\b/i.test(symbol.path) ? "pattern" : /\.(color|col|clr)\b/i.test(symbol.path) ? "color" : /\.sprpat\b/i.test(symbol.path) ? "spr_pat" : "name";
      items.push({ snippet: "decompress " + symbol.codec + " " + symbol.name + " to vram." + table, detail: symbol.detail + " unpacked straight into VRAM", project: true });
    } else if (symbol.kind === "sub" && !symbol.params && !/^start$/i.test(symbol.name)) {
      items.push({ snippet: symbol.name, detail: "Call your subroutine " + symbol.name, project: true });
    }
  }
  return items;
}

/**
 * @returns {Array<{snippet: string, detail: string, mode: "command"|"symbol", score: number}>}
 */
export function rankCompletions({ line = "", column = null, word = "", force = false, catalog = [], symbols = [], commandBias = () => 0, limit = 10 } = {}) {
  const caret = column == null ? line.length : column;
  const wordStart = caret - String(word || "").length;
  const before = line.slice(0, Math.max(0, wordStart));
  const context = completionContext(before);
  const wordPrefix = String(word || "").toLowerCase();
  const typedLine = line.trim().toLowerCase();
  const results = [];

  if (context.slot === "member") {
    for (const [name, detail] of context.members) {
      if (wordPrefix && !name.toLowerCase().startsWith(wordPrefix)) continue;
      if (name.toLowerCase() === wordPrefix) continue;
      results.push({ snippet: name, detail, mode: "symbol", score: -20 + results.length / 100 });
    }
    return results.slice(0, limit);
  }

  const wantKinds = context.slot === "symbol" ? context.kinds : null;
  const strictSlot = wantKinds && !context.value;
  if (wordPrefix || force || strictSlot) {
    for (const symbol of symbols) {
      const lower = symbol.name.toLowerCase();
      if (lower === wordPrefix) continue;
      if (wordPrefix && !lower.startsWith(wordPrefix)) continue;
      const kindRank = wantKinds ? wantKinds.indexOf(symbol.kind) : -1;
      if (strictSlot && kindRank < 0) continue;
      // A formula can use a value or a data address, never a label or a sub.
      if (context.value && ["label", "sub", "object"].includes(symbol.kind)) continue;
      results.push({
        snippet: symbol.name,
        detail: symbol.detail,
        mode: "symbol",
        kind: symbol.kind,
        // The entry point is the one sub nobody calls.
        score: (kindRank >= 0 ? -12 + kindRank : 1) + symbol.name.length / 1000 + (lower === "start" ? 0.5 : 0)
      });
    }
  }

  // Whole statements are offered only while the line still reads like the
  // start of one (words and spaces), never in the middle of a formula.
  const statementLike = !strictSlot && (context.slot === "statement" || /^[a-z0-9_$ ]*$/.test(typedLine));
  if (statementLike && (typedLine || force)) {
    const all = [...projectStatements(symbols), ...catalog];
    for (const item of all) {
      const snippet = item.snippet.toLowerCase();
      if (snippet === typedLine) continue;
      let score;
      if (!typedLine) score = 2;
      else if (snippet.startsWith(typedLine)) score = 0;
      else {
        if (typedLine.length < 2) continue;
        const distance = wordMatchDistance(typedLine, snippet);
        if (distance < 0) continue;
        score = 3 + Math.min(distance, 6) * 0.5;
      }
      score += commandBias(item.snippet) + Math.min(item.snippet.length / 120, 0.9);
      if (item.project) score -= 1.5;
      results.push({ snippet: item.snippet, detail: item.detail, mode: "command", score });
    }
  }

  results.sort((a, b) => a.score - b.score || a.snippet.localeCompare(b.snippet));
  const out = [];
  const seen = new Set();
  for (const item of results) {
    const key = item.snippet;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

// Placeholders: the example names, numbers and strings a statement is written
// with. Keywords in the catalog are lower case and examples are capitalised,
// which is what makes this reliable without a grammar.
export function placeholderRanges(text, knownNames = new Set()) {
  const ranges = [];
  const re = /"[^"]*"|\$[0-9A-Fa-f]+|\b[0-9]+\b|\b[A-Z][A-Za-z0-9_]*\b/g;
  let match;
  while ((match = re.exec(String(text || "")))) {
    const value = match[0];
    if (/^[A-Z]/.test(value) && knownNames.has(value.toLowerCase())) continue;
    const quoted = value.startsWith('"') && value.length >= 2;
    ranges.push({ start: match.index + (quoted ? 1 : 0), end: match.index + value.length - (quoted ? 1 : 0) });
  }
  return ranges;
}
