// Compile-time checks for mistakes that otherwise fail silently on the
// console (a silent program, text in the wrong place, a sprite that never
// shows). Every check reads the source only: no code is generated, no runtime
// check is added, and a program that triggers a hint builds to the same bytes.

import { listStatementLines, splitSourceLines } from "./beginnerHints.js";

const IDENT = "[A-Za-z_][A-Za-z0-9_]*";
const SCREEN_COLUMNS = 32;
const SCREEN_ROWS = 24;

function parseNumber(token, constants) {
  const text = String(token || "").trim();
  if (/^\d+$/.test(text)) return Number(text);
  if (/^\$[0-9A-Fa-f]+$/.test(text)) return parseInt(text.slice(1), 16);
  if (/^%[01]+$/.test(text)) return parseInt(text.slice(1), 2);
  if (constants.has(text.toLowerCase())) return constants.get(text.toLowerCase());
  return null;
}

function collectConstants(statements) {
  const constants = new Map();
  for (const { text } of statements) {
    const match = text.match(new RegExp(`^const\\s+(${IDENT})\\s*=\\s*(\\S+)$`, "i"));
    if (!match) continue;
    const value = parseNumber(match[2], constants);
    if (value !== null) constants.set(match[1].toLowerCase(), value);
  }
  return constants;
}

function splitArguments(text) {
  const parts = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '"') inString = !inString;
    else if (inString) continue;
    else if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth -= 1;
    else if (ch === "," && depth === 0) { parts.push(text.slice(start, index).trim()); start = index + 1; }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

// Statement text after an inline "if ... then".
function inlineBody(text) {
  const match = text.match(/^if\b.+?\bthen\s+(.+)$/i);
  if (!match) return text;
  return match[1].split(/\s+else\s+/i)[0];
}

function displayedLength(literal) {
  // "{65}" and "{Name}" escapes are one tile each.
  return literal.replace(/\{[^}]*\}/g, "#").replace(/""/g, '"').length;
}

const WAIT_LIKE = /^(?:wait\b|pause\b|choose\b|halt$|sleep\b|play\s+(?:dsound|tripcm|voxpcm)\b|show\s+coleco\s+options$|move\s+sprite\b.*\bwait\b|say\b|beep\b|scene\b|enter\b|wipe\b|loop\s+forever$)/i;
const DRAW_LIKE = /^(?:print\b|put\b|cls\b|fill\b|vpoke\b|update\s+sprites\b|draw\s+object\b|erase\s+object\b)/i;

export function lintAmySource(sourceText, { stripComment, machine = null } = {}) {
  const hints = [];
  const statements = listStatementLines(sourceText, stripComment);
  if (!statements.length) return hints;
  const rawText = String(sourceText || "");
  const constants = collectConstants(statements);
  const add = (code, line, message, example, detail) => hints.push({ code, line, message, example: example || null, detail: detail || null });
  const hasAsm = /^\s*(?:timed\s+)?asm\b[^\n]*\{/im.test(rawText) || /^\s*(?:call\s+asm|include)\b/im.test(rawText);
  // Machine-level forms: the programmer owns the NMI, the frame services or the VDP registers.
  // Advice about when to wait or how the picture is switched on is not for these programs.
  const machineLevel = Boolean(machine && (machine.ownsNmi || machine.savingHook || machine.controllersManual
    || machine.servesItself || machine.pollsStatus || machine.writesRegisters || machine.rawForms || machine.pcmManual));
  const proTiming = machineLevel || statements.some(({ text }) => /^(?:nmi\s+off|disable\s+nmi|screen\s+on\s+no\s+nmi|on\s+vblank\b|timed\s+asm\b|sound\s+runtime\s+off)/i.test(text));

  // --- B201: play sound / play song with no sound table ---------------------
  const hasSoundTable = /\bset\s+sound\s+table\b/i.test(rawText) || /\b(?:AMY_)?SET_SOUND_TABLE\b|\bSOUND_INIT\b/i.test(rawText);
  if (!hasSoundTable) {
    const play = statements.find(({ text }) => /^play\s+(?:sound|sounds)\b/i.test(inlineBody(text)));
    if (play) {
      add("B201", play.number,
        `"${inlineBody(play.text)}" will be silent: the program has no sound table. A sound table lists the sounds that play sound can start; install one with set sound table before the first play sound. For a simple tone with no table at all, use beep.`,
        "beep",
        "No 'set sound table' in the source: the compiler installs AMY_SOUND_TABLE_DUMMY and still links the OS7 sound service in the frame handler.");
    }
  }

  // --- B202: nothing ever switches the screen on -----------------------------
  // Only the main program counts: a file made of subs alone is a module of a
  // larger project, and its screen is switched on elsewhere.
  const topLevel = [];
  {
    let inRoutine = false;
    for (const statement of statements) {
      if (/^(?:sub|function)\s+[A-Za-z_]/i.test(statement.text)) inRoutine = true;
      else if (/^end\s+(?:sub|function)$/i.test(statement.text)) inRoutine = false;
      else if (!inRoutine) topLevel.push(statement);
    }
  }
  const draws = topLevel.some(({ text }) => /^(?:text|tile|bitmap|picture|multicolor)\s+screen\b/i.test(text));
  const screenOn = statements.some(({ text }) => /^(?:screen\s+on\b|display\s+on$|show\s+picture\b|show\s+coleco\s+options$|play\s+(?:tripcm|voxpcm)\b|choose\b|120\s+colors\s+on$)/i.test(inlineBody(text)));
  if (draws && !screenOn && !hasAsm && !machine?.writesRegisters) {
    const last = statements.filter(({ text }) => /^(?:text|tile|bitmap|picture|multicolor)\s+screen\b/i.test(text)).pop() || statements[0];
    add("B202", last.number,
      "Nothing in this program switches the picture on, so the TV stays blank. Write \"screen on\" after the lines that prepare the screen.",
      "screen on",
      "No 'screen on' or 'display on' statement: VDP register 1 keeps the blanked mode baseline.");
  }

  // --- B211: raw forms in a program that never makes a safe moment for them ----
  // The beginner wording of note M207, for the one case that is clear from the source alone:
  // the protection is switched off and nothing in the program waits for a picture, runs in the
  // VBlank routine or switches the interrupt or the display off.
  if (machine?.rawForms && !hasAsm) {
    const makesWindow = statements.some(({ text }) => /^(?:on\s+(?:vblank|frame|nmi)\b|nmi\s+off$|disable\s+nmi$|screen\s+off$|display\s+off\b|screen\s+on\s+no\s+nmi$)/i.test(text)
      || /^(?:wait\b|halt$|service\s+vblank$|poll\s+vdp\s+status\b)/i.test(inlineBody(text)));
    const first = statements.find(({ text }) => /^guard\s+off$/i.test(text) || /^raw\s+\S/i.test(inlineBody(text)));
    if (!makesWindow && first) {
      const isRegion = /^guard\s+off$/i.test(first.text);
      add("B211", first.number,
        isRegion
          ? "\"guard off\" switches off the protection Amy puts around drawing, and nothing in this program chooses a safe moment for it. Now and then a letter or a tile will land in the wrong place. Take the \"guard off\" line out, or draw right after a \"wait\"."
          : "The word \"raw\" switches off the protection Amy puts around this line, and nothing in this program chooses a safe moment for it. Now and then a letter or a tile will land in the wrong place. Take the word \"raw\" out, or draw right after a \"wait\".",
        isRegion ? null : inlineBody(first.text).replace(/^raw\s+/i, "").replace(/\s+paced(?:\s+after\s+.+)?$/i, ""),
        "Raw forms and guard off regions send the VDP address bytes and data with no VRAM wrapper and no $701F marker. With the VBlank interrupt on and no wait, hook, nmi off or display off anywhere in the source, an NMI can arrive between the two control-port bytes of a statement.");
    }
  }

  // --- per-statement checks ---------------------------------------------------
  const declaredTypes = new Map();
  const duplicateNames = new Set();
  for (const { text } of statements) {
    const declaration = text.match(/^(?:local\s+)?(u8|i8|u16|i16|bool|boolean)\s+(.+)$/i);
    if (!declaration) continue;
    for (const part of splitArguments(declaration[2])) {
      const name = part.match(new RegExp(`^(${IDENT})\\s*(\\[)?`));
      if (!name) continue;
      const key = name[1].toLowerCase();
      if (declaredTypes.has(key)) duplicateNames.add(key);
      declaredTypes.set(key, { type: declaration[1].toLowerCase(), array: !!name[2] });
    }
  }
  const dataByteCounts = new Map();
  {
    const lines = splitSourceLines(sourceText);
    for (let index = 0; index < lines.length; index += 1) {
      const text = (stripComment ? stripComment(lines[index]) : lines[index]).trim();
      const open = text.match(new RegExp(`^data\\s+(${IDENT})\\s+(?:in\\s+fixed\\s+)?bytes\\s*=?\\s*(.*)$`, "i"));
      if (!open) continue;
      let tokens = [];
      let countable = true;
      const take = (body) => {
        for (const token of splitArguments(body)) {
          if (!token) continue;
          if (/^#|^"|\{|@/.test(token)) countable = false;
          tokens.push(token);
        }
      };
      if (open[2]) take(open[2]);
      else {
        for (index += 1; index < lines.length; index += 1) {
          const body = (stripComment ? stripComment(lines[index]) : lines[index]).trim();
          if (/^end\s+data$/i.test(body)) break;
          if (body) take(body);
        }
      }
      if (countable) dataByteCounts.set(open[1].toLowerCase(), tokens.length);
    }
  }

  const overscan = [];
  for (const { number, text: fullText } of statements) {
    const text = inlineBody(fullText);
    let match;

    // B203: constant position outside the screen. B206: overscan columns.
    if ((match = text.match(/^print\s+at\s+(.+)$/i))) {
      const args = splitArguments(match[1]);
      const x = parseNumber(args[0], constants);
      const y = parseNumber(args[1], constants);
      if ((x !== null && x >= SCREEN_COLUMNS) || (y !== null && y >= SCREEN_ROWS)) {
        add("B203", number,
          `This position is off the screen: the screen has ${SCREEN_COLUMNS} columns (0 to ${SCREEN_COLUMNS - 1}) and ${SCREEN_ROWS} rows (0 to ${SCREEN_ROWS - 1}), and print at takes the column first, then the row. Text written there lands in memory used for other things and can corrupt the sprites.`,
          `print at ${Math.min(x ?? 2, SCREEN_COLUMNS - 2)},${Math.min(y ?? 2, SCREEN_ROWS - 1)}, ${args.slice(2).join(", ")}`,
          `Name table offset ${(y ?? 0) * 32 + (x ?? 0)} is outside 0..767; with the default layout the write lands past $1AFF (sprite attribute table at $1B00).`);
      } else if (x !== null && y !== null && args.length === 3 && /^"(?:[^"]|"")*"$/.test(args[2])) {
        const literal = args[2].slice(1, -1);
        const length = displayedLength(literal);
        const end = x + length - 1;
        if (end >= SCREEN_COLUMNS) {
          add("B203", number,
            `This text is ${length} characters long and starts at column ${x}, so it runs past the right edge (column ${SCREEN_COLUMNS - 1}) and continues on the next row.`,
            `print at ${Math.max(2, SCREEN_COLUMNS - 1 - length)},${y}, ${args[2]}`,
            `Text spans name-table columns ${x}..${end}; the name table is 32 columns wide and wraps to the next row.`);
        } else {
          const plain = literal.replace(/\{[^}]*\}/g, "#");
          const leftHidden = x < 2 && plain.slice(0, 2 - x).trim() !== "";
          const rightHidden = end >= SCREEN_COLUMNS - 1 && plain.slice(SCREEN_COLUMNS - 1 - x).trim() !== "";
          if (leftHidden || rightHidden) {
            overscan.push({ number, leftHidden, example: `print at ${leftHidden ? 2 : Math.max(2, SCREEN_COLUMNS - 1 - length)},${y}, ${args[2]}` });
          }
        }
      }
    } else if ((match = text.match(/^put\s+char\s+.+?\s+at\s+(.+)$/i))) {
      const args = splitArguments(match[1]);
      const x = parseNumber(args[0], constants);
      const y = parseNumber(args[1], constants);
      if ((x !== null && x >= SCREEN_COLUMNS) || (y !== null && y >= SCREEN_ROWS)) {
        add("B203", number,
          `This position is off the screen: columns go from 0 to ${SCREEN_COLUMNS - 1} and rows from 0 to ${SCREEN_ROWS - 1}, column first.`,
          text.replace(/\s+at\s+.+$/i, ` at ${Math.min(x ?? 2, SCREEN_COLUMNS - 1)},${Math.min(y ?? 2, SCREEN_ROWS - 1)}`),
          `Name table offset ${(y ?? 0) * 32 + (x ?? 0)} is outside 0..767.`);
      }
    } else if ((match = text.match(/^print\s+centered\s+at\s+([^,]+),/i))) {
      const y = parseNumber(match[1], constants);
      if (y !== null && y >= SCREEN_ROWS) {
        add("B203", number, `Row ${y} is off the screen: rows go from 0 to ${SCREEN_ROWS - 1}.`,
          text.replace(/at\s+[^,]+,/i, `at ${SCREEN_ROWS - 1},`), `Name table row ${y} is outside 0..23.`);
      }
    }

    // B204: more than 32 sprites.
    if ((match = text.match(/^set\s+sprite\s+count\s+(\S+)$/i))) {
      const count = parseNumber(match[1], constants);
      if (count !== null && count > 32) {
        add("B204", number,
          `The console can show at most 32 sprites (numbers 0 to 31), and only 4 of them on the same row of the screen. ${count} is too many.`,
          "set sprite count 32",
          "The sprite attribute table holds 32 entries of 4 bytes; a larger count uploads past it.");
      }
    }

    // B207: define chars / colors past character 255, or more than the data holds.
    if ((match = text.match(new RegExp(`^define\\s+(chars|colors)\\s+(${IDENT})\\s+at\\s+(\\S+?)(?:\\s+count\\s+(\\S+))?$`, "i")))) {
      const start = parseNumber(match[3], constants);
      const count = match[4] ? parseNumber(match[4], constants) : null;
      const bytes = dataByteCounts.get(match[2].toLowerCase());
      if (start !== null && count !== null && start + count > 256) {
        add("B207", number,
          `There are 256 characters, numbered 0 to 255. Starting at ${start}, there is room for ${256 - start}, not ${count}.`,
          `define ${match[1].toLowerCase()} ${match[2]} at ${start} count ${Math.max(1, Math.min(256 - start, bytes !== undefined ? Math.floor(bytes / 8) : 256))}`,
          `Pattern/colour upload of ${count * 8} bytes at entry ${start} runs ${(start + count - 256) * 8} bytes past the end of the table.`);
      } else if (count !== null && bytes !== undefined && count * 8 > bytes) {
        add("B207", number,
          `${match[2]} holds ${bytes} numbers, enough for ${Math.floor(bytes / 8)} character${bytes >= 16 ? "s" : ""} (8 numbers each), but this line asks for ${count}. The extra characters would be made from whatever follows in memory.`,
          `define ${match[1].toLowerCase()} ${match[2]} at ${match[3]} count ${Math.max(1, Math.floor(bytes / 8))}`,
          `count ${count} reads ${count * 8} bytes from a ${bytes}-byte data block.`);
      }
    }

    // B208: literal too large for a byte variable.
    if ((match = text.match(new RegExp(`^(${IDENT})\\s*=\\s*(\\d+|\\$[0-9A-Fa-f]+)$`)))) {
      const key = match[1].toLowerCase();
      const info = declaredTypes.get(key);
      const value = parseNumber(match[2], constants);
      if (info && !info.array && !duplicateNames.has(key) && value !== null) {
        const limit = info.type === "u8" ? 255 : info.type === "i8" ? 127 : null;
        if (limit !== null && value > 255) {
          add("B208", number,
            `${match[1]} is a ${info.type}, which holds 0 to ${limit}. ${value} does not fit: the variable would get ${value & 0xFF} instead. Declare it as u16 if it needs numbers up to 65535.`,
            `${match[1]} = ${limit}`,
            `Constant ${value} is truncated to its low byte ($${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}) when stored in a ${info.type}.`);
        }
      }
    }
  }

  // --- B206: one hint per program, so a finished game is not buried in them --
  if (overscan.length) {
    const first = overscan[0];
    const others = overscan.length - 1;
    add("B206", first.number,
      `Many TVs hide the ${first.leftHidden ? "two leftmost columns (0 and 1)" : "last column (31)"}, so part of this text may not be seen. Keep words between columns 2 and 30.${others ? ` (${others} more line${others > 1 ? "s" : ""} in this program do the same: ${overscan.slice(1, 9).map((entry) => entry.number).join(", ")}${others > 8 ? "..." : ""}.)` : ""}`,
      first.example,
      "CRT overscan: name-table columns 0, 1 and 31 fall outside the safe area on many sets.");
  }

  // --- B205: a main loop that draws and never waits ---------------------------
  if (!proTiming && !hasAsm) {
    const subBodies = new Map();
    let currentSub = null;
    for (const statement of statements) {
      const open = statement.text.match(new RegExp(`^(?:sub|function)\\s+(${IDENT})`, "i"));
      if (open) { currentSub = open[1].toLowerCase(); subBodies.set(currentSub, []); continue; }
      if (/^end\s+(?:sub|function)$/i.test(statement.text)) { currentSub = null; continue; }
      if (currentSub) subBodies.get(currentSub).push(statement);
    }
    const waitsMemo = new Map();
    const bodyWaits = (body, seen = new Set()) => body.some(({ text }) => {
      const inner = inlineBody(text);
      if (WAIT_LIKE.test(inner) || /\bthen\s+wait\b/i.test(text) || /\belse\s+wait\b/i.test(text)) return true;
      const callee = inner.match(new RegExp(`^(${IDENT})\\b`))?.[1].toLowerCase();
      if (callee && subBodies.has(callee)) {
        if (seen.has(callee)) return false;
        if (!waitsMemo.has(callee)) {
          seen.add(callee);
          waitsMemo.set(callee, bodyWaits(subBodies.get(callee), seen));
        }
        return waitsMemo.get(callee);
      }
      return false;
    });
    const bodyDraws = (body) => body.find(({ text }) => DRAW_LIKE.test(inlineBody(text)));
    const candidates = [];
    const labels = new Map();
    const doStack = [];
    statements.forEach((statement, index) => {
      const label = statement.text.match(new RegExp(`^(${IDENT}):$`));
      if (label) labels.set(label[1].toLowerCase(), index);
      const jump = statement.text.match(new RegExp(`^goto\\s+(${IDENT})$`, "i"));
      if (jump && labels.has(jump[1].toLowerCase())) candidates.push({ from: labels.get(jump[1].toLowerCase()), to: index, kind: "goto" });
      if (/^do$/i.test(statement.text)) doStack.push(index);
      else if (/^loop$/i.test(statement.text) && doStack.length) candidates.push({ from: doStack.pop(), to: index, kind: "do" });
      else if (/^loop\b/i.test(statement.text) && doStack.length) doStack.pop();
    });
    const reported = new Set();
    for (const { from, to } of candidates) {
      const body = statements.slice(from + 1, to);
      if (!body.length || bodyWaits(body)) continue;
      // A jump out of the loop to somewhere else may be where the waiting happens.
      const leaves = body.some(({ text }) => {
        const target = inlineBody(text).match(new RegExp(`^(?:goto|return)\\b\\s*(${IDENT})?`, "i"));
        if (!target) return false;
        if (!target[1]) return true;
        const at = labels.get(target[1].toLowerCase());
        return at === undefined || at < from || at > to;
      });
      if (leaves) continue;
      const draw = bodyDraws(body);
      if (!draw || reported.has(statements[from].number)) continue;
      reported.add(statements[from].number);
      add("B205", statements[from].number,
        `This loop draws on the screen ("${inlineBody(draw.text)}" on line ${draw.number}) but never waits for the next picture, so it runs as fast as it can. The game speed then depends on how much work each turn does, and the screen is redrawn in the middle of a picture, which can flicker. Put "wait" as the first line inside the loop: the loop then runs 60 times a second.`,
        "wait",
        "No frame wait in the loop: it is not paced by the VBlank, and its VRAM writes land in the active display. (The writes themselves are safe: print, put and fill send their address bytes under the $701F guard where the interrupt may be on.)");
    }
  }

  return hints;
}
