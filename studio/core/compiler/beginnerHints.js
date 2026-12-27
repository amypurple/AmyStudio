// Beginner hints for compile errors.
//
// The compiler core reports what it could not accept. This module adds what a
// first-day programmer needs on top of that: the line number when it is
// missing, plain words, and one corrected line to copy ("did you mean").
//
// Nothing here generates code. It only reads the error text and the source.

function defaultStripComment(rawLine) {
  const text = String(rawLine || "");
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '"') inString = !inString;
    else if (!inString && ch === "'") return text.slice(0, index).trimEnd();
  }
  return text;
}

export function splitSourceLines(sourceText) {
  return String(sourceText || "").split(/\r?\n/);
}

// Lines that are Amy statements: not inside `asm { }`, not inside a multi-line
// `data ... end data` block. Returns [{ number, text }] with comments removed.
export function listStatementLines(sourceText, stripComment = defaultStripComment) {
  const out = [];
  const stripped = splitSourceLines(sourceText).map((raw) => stripComment(raw).trim());
  // A `data Name kind` line opens a block only when an `end data` follows
  // before the next `data` line; otherwise it is a one-line table.
  const opensDataBlock = (index) => {
    for (let next = index + 1; next < stripped.length; next += 1) {
      if (/^end\s+data$/i.test(stripped[next])) return true;
      if (/^data\s+[A-Za-z_]/i.test(stripped[next])) return false;
    }
    return false;
  };
  let inAsm = false;
  let inData = false;
  stripped.forEach((text, index) => {
    if (inAsm) {
      if (/^\}/.test(text)) inAsm = false;
      return;
    }
    if (inData) {
      if (/^end\s+data$/i.test(text)) inData = false;
      return;
    }
    if (!text) return;
    if (/^(?:timed\s+)?asm\b[^{]*\{/i.test(text)) {
      if (!/\}\s*$/.test(text)) inAsm = true;
      return;
    }
    if (/^data\s+[A-Za-z_]/i.test(text)) {
      if (opensDataBlock(index)) inData = true;
      return;
    }
    out.push({ number: index + 1, text });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Block structure: find the opener that was never closed.

const BLOCK_WORDS = {
  if: "end if",
  for: "next",
  while: "end while",
  do: "loop",
  select: "end select",
  sub: "end sub",
  function: "end function"
};

export function findUnclosedBlocks(sourceText, stripComment = defaultStripComment) {
  const stack = [];
  const unclosed = [];
  const close = (kind) => {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (stack[index].kind === kind) {
        unclosed.push(...stack.splice(index + 1));
        stack.pop();
        return;
      }
    }
  };
  for (const { number, text } of listStatementLines(sourceText, stripComment)) {
    if (/^if\b.*\bthen$/i.test(text)) stack.push({ kind: "if", line: number, text });
    else if (/^end\s+if$/i.test(text)) close("if");
    else if (/^for\s+/i.test(text)) stack.push({ kind: "for", line: number, text });
    else if (/^next\b/i.test(text)) close("for");
    else if (/^while\b/i.test(text)) stack.push({ kind: "while", line: number, text });
    else if (/^end\s+while$/i.test(text)) close("while");
    else if (/^do(?:\s+(?:while|until)\b.*)?$/i.test(text)) stack.push({ kind: "do", line: number, text });
    else if (/^loop\s+forever$/i.test(text) && !stack.some((entry) => entry.kind === "do")) { /* a statement of its own */ }
    else if (/^loop\b/i.test(text)) close("do");
    else if (/^select\s+case\b/i.test(text)) stack.push({ kind: "select", line: number, text });
    else if (/^end\s+select$/i.test(text)) close("select");
    else if (/^sub\s+[A-Za-z_]/i.test(text)) stack.push({ kind: "sub", line: number, text });
    else if (/^end\s+sub$/i.test(text)) close("sub");
    else if (/^function\s+[A-Za-z_]/i.test(text)) stack.push({ kind: "function", line: number, text });
    else if (/^end\s+function$/i.test(text)) close("function");
  }
  return [...unclosed, ...stack].sort((a, b) => a.line - b.line);
}

// ---------------------------------------------------------------------------
// Where did it happen?

function findLineOfText(lines, stripComment, wanted) {
  const target = String(wanted || "").trim().toLowerCase();
  if (!target) return 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (stripComment(lines[index]).trim().toLowerCase() === target) return index + 1;
  }
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim().toLowerCase() === target) return index + 1;
  }
  return 0;
}

export function locateErrorLine(log, sourceText, stripComment = defaultStripComment) {
  const message = String(log || "");
  const explicit = message.match(/^\s*Line\s+(\d+)\s*:/i) || message.match(/\bat\s+line\s+(\d+)\b/i);
  if (explicit) return Number(explicit[1]);
  const lines = splitSourceLines(sourceText);
  // Most core messages end with ": <the source line>" or quote it.
  let best = { line: 0, length: 0 };
  const lowered = message.toLowerCase();
  lines.forEach((raw, index) => {
    for (const candidate of [raw.trim(), stripComment(raw).trim()]) {
      if (candidate.length < 2 || candidate.length <= best.length) continue;
      const text = candidate.toLowerCase();
      if (lowered.endsWith(text) || lowered.includes(`'${text}'`) || lowered.includes(`: ${text}.`)
          || lowered.includes(` in ${text}.`) || lowered.includes(` from ${text}.`)) {
        best = { line: index + 1, length: candidate.length };
      }
    }
  });
  if (best.line) return best.line;
  const removedPrefix = message.match(/^'([A-Za-z]+)' prefix was removed/i);
  if (removedPrefix) {
    const at = lines.findIndex((raw) => new RegExp(`^\\s*${removedPrefix[1]}\\b`, "i").test(raw));
    if (at >= 0) return at + 1;
  }
  const tail = message.slice(message.lastIndexOf(": ") + 2).trim().toLowerCase();
  if (tail.length >= 3 && message.includes(": ")) {
    const at = lines.findIndex((raw) => stripComment(raw).toLowerCase().includes(tail));
    if (at >= 0) return at + 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Small helpers used by the rules.

const IDENT = "[A-Za-z_][A-Za-z0-9_]*";

function splitTopLevel(text, separators) {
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
    else if (depth === 0 && separators.includes(ch)) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

function hasTopLevelColon(text) {
  let inString = false;
  for (let index = 0; index < text.length - 1; index += 1) {
    const ch = text[index];
    if (ch === '"') inString = !inString;
    else if (!inString && ch === ":" && /\s/.test(text[index + 1] || "") && /\s/.test(text[index - 1] || "")) return true;
  }
  return false;
}

function declaredNames(lines, stripComment) {
  const names = new Set();
  for (const raw of lines) {
    const text = stripComment(raw).trim();
    const declaration = text.match(/^(?:local\s+)?(?:u8|i8|u16|i16|u32|i32|bool|boolean|fixed|ufixed|fixed32|fp5|float|const|bcd\s+digits\s+\S+)\s+(.+)$/i);
    if (!declaration) continue;
    for (const part of splitTopLevel(declaration[1], [","])) {
      const name = part.match(new RegExp(`^(${IDENT})`));
      if (name) names.add(name[1].toLowerCase());
    }
  }
  return names;
}

function niceLabelName(name) {
  const lower = String(name || "").toLowerCase();
  const map = { loop: "MainLoop", start: "Begin", update: "UpdateGame", step: "MoveStep", print: "ShowText",
    screen: "DrawScreen", wait: "Pause", play: "PlayGame", stop: "StopGame", clear: "ClearAll", reset: "Restart",
    fire: "Shoot", sprite: "Player", data: "Table", read: "Fetch", next: "NextOne", end: "Finish", on: "TurnOn",
    sound: "Noise", song: "Tune", fill: "Paint", put: "Place", copy: "Duplicate", show: "Reveal", hide: "Conceal",
    random: "Dice", frame: "Tick", status: "State", text: "Words", picture: "Scene", bitmap: "Shape", display: "View" };
  if (map[lower]) return map[lower];
  return `My${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
}

function printExampleFromArguments(argumentText, column = 2, row = 2) {
  let args = String(argumentText || "").trim();
  if (/^\(.*\)$/.test(args)) args = args.slice(1, -1).trim();
  const items = splitTopLevel(args, [";", ","]).filter((item) => !/^tab\s*\(/i.test(item));
  if (!items.length) return `print at ${column},${row}, "HELLO"`;
  return `print at ${column},${row}, ${items.join(", ")}`;
}

// ---------------------------------------------------------------------------
// The rules. Each returns null or { code, message, example?, declare?, also? }.
//   example  one corrected line that compiles in place of the offending one
//   declare  a declaration the example needs at the top of the program
//   also     a second line that belongs with the example (printed, not required)

const RULES = [
  // BASIC line numbers: "10 PRINT ..."
  ({ text }) => {
    const numbered = text.match(/^(\d+)\s+(.+)$/);
    if (!numbered) return null;
    const rest = numbered[2];
    const inner = explainLineText(rest);
    const example = inner?.example || (/^goto\s+\d+$/i.test(rest) ? "goto Again" : rest);
    return {
      code: "B102",
      message: `Amy has no line numbers. Remove the ${numbered[1]} at the start of the line. To jump back to a place, give it a name: write "Again:" on a line of its own, then "goto Again".`,
      example,
      also: /^goto\s+\d+$/i.test(rest) ? "Again:" : undefined
    };
  },
  ({ text }) => {
    const jump = text.match(/^(?:goto|gosub)\s+(\d+)$/i);
    if (!jump) return null;
    return {
      code: "B102",
      message: `Amy has no line numbers, so "goto ${jump[1]}" has nowhere to go. Name the place instead: write "Again:" on a line of its own where the program should come back, then jump to that name.`,
      example: "goto Again",
      also: "Again:"
    };
  },
  // print "HI" / print V / print("HI") / ? "HI"
  ({ text, raw }) => {
    const full = defaultStripComment(raw).trim() || text;
    const print = full.match(/^(?:print|\?)\s*(?!\s*(?:at|centered)\b)(.*)$/i);
    if (!print || /^print\s+\S+\s+at\b/i.test(full)) return null;
    return {
      code: "B101",
      message: "print needs to know where on the screen to write: the column (0 to 31), the row (0 to 23), then what to print.",
      example: printExampleFromArguments(print[1])
    };
  },
  // print at 2,2, 'HI'
  ({ text, raw }) => {
    const quoted = String(raw || "").match(/^(\s*print\s+(?:centered\s+)?at\s+[^']*?)'([^']*)'\s*$/i);
    if (!quoted) return null;
    return {
      code: "B116",
      message: "Text goes between double quotes (\"). In Amy the single quote (') starts a comment, so everything after it was ignored.",
      example: `${quoted[1].trim()} "${quoted[2]}"`
    };
  },
  // print at 2,2, "A"; B      (the core treats ';' as a comment marker, so read the raw line)
  ({ raw, log }) => {
    const full = defaultStripComment(raw).trim();
    if (!/^print\b/i.test(full) || !/;/.test(full.replace(/"[^"]*"/g, ""))) return null;
    const at = full.match(/^print\s+at\s+([^,;]+)[,;]\s*([^,;]+)[,;]\s*(.+)$/i);
    if (at) {
      return {
        code: "B121",
        message: "The things to print are separated by commas in Amy, not semicolons.",
        example: `print at ${at[1].trim()},${at[2].trim()}, ${splitTopLevel(at[3], [";", ","]).join(", ")}`
      };
    }
    const plain = full.match(/^print\s+(.+)$/i);
    return {
      code: "B121",
      message: "print needs a screen position (column, row), and the things to print are separated by commas, not semicolons.",
      example: printExampleFromArguments(plain ? plain[1] : "")
    };
  },
  // print at 2,2, "X=" X     (missing comma)
  ({ text, log }) => {
    if (!/print at requires/i.test(log)) return null;
    const at = text.match(/^print\s+at\s+([^,]+),\s*([^,]+),\s*(.+)$/i);
    if (!at) return null;
    if (/chr\$\s*\(/i.test(at[3])) {
      const code = at[3].match(/chr\$\s*\(\s*([^)]+)\)/i);
      return {
        code: "B101",
        message: "Amy has no chr$( ). To put one character on the screen by its number, use put char.",
        example: `put char ${code ? code[1].trim() : 65} at ${at[1].trim()},${at[2].trim()}`
      };
    }
    const glued = at[3].match(/^("(?:[^"]|"")*")\s+(.+)$/);
    if (glued) {
      return {
        code: "B121",
        message: "Put a comma between the text and the value that follows it.",
        example: `print at ${at[1].trim()},${at[2].trim()}, ${glued[1]}, ${glued[2]}`
      };
    }
    return {
      code: "B101",
      message: "print at takes a column, a row, then text in double quotes and/or variables, separated by commas.",
      example: `print at ${at[1].trim()},${at[2].trim()}, "HELLO"`
    };
  },
  // locate 5,5
  ({ text }) => {
    const locate = text.match(/^(?:locate|cursor|position|at)\s+(\S+?)\s*,\s*(\S+)$/i);
    if (!locate) return null;
    return {
      code: "B113",
      message: "Amy has no cursor to move. The position is part of each print: column first, then row.",
      example: `print at ${locate[1]},${locate[2]}, "HELLO"`
    };
  },
  // let X = 5
  ({ text, declared }) => {
    const let_ = text.match(new RegExp(`^let\\s+(${IDENT})\\s*=\\s*(.+)$`, "i"));
    if (!let_) return null;
    const known = declared.has(let_[1].toLowerCase());
    return {
      code: "B103",
      message: `Amy does not use the word let. To change a variable, write its name, =, and the new value.${known ? "" : ` The variable ${let_[1]} must also be declared at the top of the program.`} (For a value that never changes, use "const ${let_[1]} = ${let_[2]}" instead.)`,
      example: `${let_[1]} = ${let_[2]}`,
      declare: known ? undefined : `u8 ${let_[1]}`
    };
  },
  // A$ = "HELLO"  /  K = inkey$
  ({ text }) => {
    const string = text.match(new RegExp(`^(${IDENT})\\$\\s*=\\s*("(?:[^"]|"")*")$`));
    if (string) {
      return {
        code: "B107",
        message: `Amy has no string variables (names ending in $). Print the text directly where you need it. (To reuse one text in several places, declare it at the top with: data ${string[1]}Text chars ${string[2]} and show it with: put ${string[1]}Text at 2,2)`,
        example: `print at 2,2, ${string[2]}`
      };
    }
    if (/\$\s*(?:=|\(|$)/.test(text.replace(/"[^"]*"/g, "").replace(/\$[0-9A-Fa-f]+/g, ""))) {
      if (/inkey\$|get\s*\$/i.test(text)) {
        return {
          code: "B109",
          message: "The ColecoVision has no keyboard, so there is no inkey$. Read the joystick, or the number pad on the controller.",
          example: "if joypad(1).fire then goto Again",
          also: "Again:"
        };
      }
      return {
        code: "B107",
        message: "Amy has no string variables or string functions (names ending in $). Text lives in print statements and in data blocks.",
        example: 'print at 2,2, "HELLO"'
      };
    }
    return null;
  },
  // dim A(10) / dim X as integer
  ({ text }) => {
    const dimArray = text.match(new RegExp(`^dim\\s+(${IDENT})\\s*[(\\[]\\s*([^)\\]]+)\\s*[)\\]]`, "i"));
    if (dimArray) {
      return {
        code: "B108",
        message: "Amy does not use dim. An array is declared at the top of the program with its type and its size in square brackets; the first element is number 0.",
        example: `u8 ${dimArray[1]}[${dimArray[2].trim()}]`
      };
    }
    const dimAs = text.match(new RegExp(`^dim\\s+(${IDENT})(?:\\s+as\\s+(\\w+))?`, "i"));
    if (dimAs) {
      return {
        code: "B108",
        message: "Amy does not use dim. A variable is declared at the top of the program with its type first: u8 holds 0 to 255, u16 holds 0 to 65535.",
        example: `${/long|word|integer|int/i.test(dimAs[2] || "") ? "u16" : "u8"} ${dimAs[1]}`
      };
    }
    return null;
  },
  // int X / integer X / byte X / var X
  ({ text, log }) => {
    const typed = text.match(new RegExp(`^(int|integer|byte|char|word|long|short|var|number|string|float|double|unsigned)\\s+(${IDENT})(\\s*=.*)?$`, "i"));
    if (!typed || (/^(float)$/i.test(typed[1]) && !/no longer supported|unknown/i.test(log))) return null;
    const type = /word|long|integer|int\b/i.test(typed[1]) && !/^int$/i.test(typed[1]) ? "u16" : "u8";
    return {
      code: "B123",
      message: `Amy does not have a type called ${typed[1]}. Use u8 for a number from 0 to 255 (most game values), u16 for 0 to 65535, i8 or i16 when it can go below zero.`,
      example: `${/^string$/i.test(typed[1]) ? "u8" : type} ${typed[2]}${typed[3] && !/"/.test(typed[3]) ? typed[3] : ""}`
    };
  },
  // input N
  ({ text }) => {
    if (!/^(?:input|get|inkey)\b/i.test(text)) return null;
    return {
      code: "B109",
      message: "The ColecoVision has no keyboard, so Amy has no input. Read the joystick (joypad(1).left, .right, .up, .down, .fire), or let the player pick a number with choose keypad.",
      example: "if joypad(1).fire then goto Again",
      also: "Again:"
    };
  },
  // X = rnd(10) / X = rand() / randomize
  ({ text }) => {
    if (/^randomi[sz]e\b/i.test(text)) {
      return { code: "B110", message: "Amy needs no randomize: random( ) is ready to use. Delete this line.", example: "' (line deleted: random needs no set-up)" };
    }
    const rnd = text.match(new RegExp(`^(${IDENT}(?:\\[[^\\]]+\\])?)\\s*=\\s*(?:int\\s*\\(\\s*)?(?:rnd|rand|random)\\s*\\(?\\s*([^()*]*)\\)?\\s*(?:\\*\\s*([^)+]+))?\\)?\\s*(\\+\\s*\\S+)?$`, "i"));
    if (!rnd || /=\s*random\s*\(\s*[^)\s]/i.test(text)) return null;
    const range = (rnd[3] || rnd[2] || "").trim().replace(/^1$/, "");
    return {
      code: "B110",
      message: "The random number function is called random in Amy. random(10) gives a number from 0 to 9; random(1, 6) gives 1 to 6.",
      example: `${rnd[1]} = random(${range || 10})${rnd[4] ? ` ${rnd[4].replace(/\s+/g, " ").replace("+", "+ ").replace("+  ", "+ ")}` : ""}`
    };
  },
  // poke A, V / peek
  ({ text }) => {
    const poke = text.match(/^poke\s+([^,(]+?)\s*,\s*(.+)$/i);
    if (poke) {
      return {
        code: "B111",
        message: "In Amy poke takes brackets: poke(Address, Value). Addresses from another computer (VIC-20, C64, Apple) mean nothing here; to put a character on the screen use put char, and for colours use backdrop or set text colors.",
        example: `poke(${poke[1].trim()}, ${poke[2].trim()})`
      };
    }
    return null;
  },
  // sprite 1, 100, 80 / set sprite 1, 100, 80 / put sprite
  ({ text }) => {
    const sprite = text.match(/^(?:set\s+|put\s+|move\s+|draw\s+)?sprite\s+(\S+?)\s*,\s*(\S+?)\s*,\s*([^,\s]+)(?:\s*,\s*([^,\s]+))?(?:\s*,\s*([^,\s]+))?$/i);
    if (!sprite) return null;
    return {
      code: "B112",
      message: "A sprite is placed with set sprite Number to Y, X, Pattern, Colour (row first, then column), and it appears when update sprites runs. Before the first one, say how many sprites you use with set sprite count.",
      example: `set sprite ${sprite[1]} to ${sprite[3]},${sprite[2]},${sprite[4] || 0},${sprite[5] || 15}`,
      also: "update sprites"
    };
  },
  // sound 1,200,15 / tone / note / buzz
  ({ text }) => {
    if (!/^(?:sound|tone|note|bell|buzz|beep|play)\s+[\d$A-Za-z_][^"]*,/i.test(text) && !/^(?:bell|buzz|click|ding)$/i.test(text)) return null;
    if (/^play\s+(?:sound|sounds|song|dsound|tripcm|pcm|voxpcm)\b/i.test(text)) return null;
    return {
      code: "B115",
      message: "The simplest sound in Amy is beep: it plays a short tone and needs nothing else. beep hz 880 chooses the pitch, and \"for 20 frames\" the length (60 frames are one second).",
      example: "beep"
    };
  },
  // color 2,1 / colour / border / paper / ink
  ({ text }) => {
    const colour = text.match(/^(?:colou?r|border|paper|ink|background)\s+(\S+?)(?:\s*,\s*(\S+))?$/i);
    if (!colour) return null;
    return {
      code: "B124",
      message: "Amy sets colours in two places: backdrop for the border and background (0 to 15), and set text colors for the letters.",
      example: `backdrop ${/^\d+$/.test(colour[2] || colour[1]) ? Math.min(15, Number(colour[2] || colour[1])) : 4}`
    };
  },
  // screen 2 / mode 2 / graphics 1 / hgr / cls variants
  ({ text }) => {
    if (!/^(?:screen\s+\d+|mode\s+\d+|graphics\s+\d+|gr|hgr\d?|hires|home|clear\s+screen|clrscr|clearscreen)$/i.test(text)) return null;
    if (/^(?:home|clear\s+screen|clrscr|clearscreen)$/i.test(text)) {
      return { code: "B124", message: "To clear the screen in Amy, write cls.", example: "cls" };
    }
    return {
      code: "B124",
      message: "Amy names its screens with words. text screen is the easy one (letters and tiles, 32 columns by 24 rows); tile screen gives every tile its own colours; bitmap screen is for drawing lines and points.",
      example: "text screen"
    };
  },
  // wait 1 second / pause 60 / sleep 2 / delay 30 / wait key
  ({ text }) => {
    const seconds = text.match(/^(?:wait|pause|sleep|delay)\s+(\d+)\s*(?:s|sec|secs|second|seconds)$/i);
    if (seconds) {
      return {
        code: "B125",
        message: "Amy counts time in frames: the screen is redrawn 60 times a second, so one second is 60 frames.",
        example: `wait ${Number(seconds[1]) * 60} frames`
      };
    }
    const frames = text.match(/^(?:pause|sleep|delay|wait)\s+(\d+|[A-Za-z_]\w*)$/i);
    if (frames && !/^(?:fire|key|no)$/i.test(frames[1])) {
      return {
        code: "B125",
        message: "To stop for a moment, use wait with a number of frames (60 frames are one second). wait alone waits for the next frame.",
        example: `wait ${frames[1]} frames`
      };
    }
    if (/^wait\s+(?:key|for\s+key|keypress|button|for\s+fire|for\s+button)$/i.test(text) || /^(?:pause|getkey|waitkey)$/i.test(text)) {
      return {
        code: "B125",
        message: "To stop until the player presses a fire button, use wait fire.",
        example: "wait fire"
      };
    }
    return null;
  },
  // if X = 5   (no then)  /  if X = 5 goto ... is fine
  ({ text }) => {
    if (!/^if\b/i.test(text) || /\bthen\b/i.test(text) || /\bgoto\b/i.test(text)) return null;
    return {
      code: "B118",
      message: "An if needs the word then after the question. With nothing after then, the lines that follow belong to the if until end if.",
      example: `${text} then`
    };
  },
  // else X = 3
  ({ text }) => {
    const elseLine = text.match(/^else\s+(?!if\b)(.+)$/i);
    if (!elseLine) return null;
    return {
      code: "B136",
      message: "In a block if, else stands alone on its line. Put the statement on the next line.",
      example: "else",
      also: elseLine[1]
    };
  },
  // && || != <> ! mod etc.
  ({ text, log }) => {
    if (!/&&|\|\|/.test(text)) return null;
    return {
      code: "B126",
      message: "Amy writes these as words: and instead of &&, or instead of ||, not instead of !.",
      example: text.replace(/\s*&&\s*/g, " and ").replace(/\s*\|\|\s*/g, " or ")
    };
  },
  // while X < 5 do
  ({ text }) => {
    const whileDo = text.match(/^(while\s+.+?)\s+do$/i);
    if (!whileDo) return null;
    return {
      code: "B126",
      message: "A while line ends after the question; there is no do. The loop ends with end while.",
      example: whileDo[1]
    };
  },
  // joy(1) / stick(0) / joypad.left / if fire then
  ({ text, log }) => {
    if (/\b(?:joy|stick|strig|joystick|pad)\s*\(/i.test(text) || /\bjoypad\s*\./i.test(text)
        || /^if\s+(?:not\s+)?(?:fire|left|right|up|down|button\d?|trigger)\s+then\b/i.test(text)
        || /\bjoypad\s*\(\s*[12]\s*\)\s*=\s*\d/i.test(text)) {
      const direction = (text.match(/\b(left|right|up|down|fire)\b/i) || [null, "fire"])[1].toLowerCase();
      const then = text.match(/\bthen\s+(.+)$/i);
      return {
        code: "B117",
        message: "The joystick is read with joypad(1) for the first controller, followed by a dot and what to test: .left .right .up .down .fire. Add .pressed to react once per push instead of all the time it is held.",
        example: `if joypad(1).${direction} then ${then ? then[1] : "goto Again"}`,
        also: then ? undefined : "Again:"
      };
    }
    return null;
  },
  // data 1,2,3 / read V / restore
  ({ text }) => {
    if (/^data\s+[-\d$"]/i.test(text)) {
      return {
        code: "B127",
        message: "In Amy a data block has a name and a kind (bytes, words or chars), and is read like an array: V = Numbers[0].",
        example: `data Numbers bytes ${text.replace(/^data\s+/i, "")}`
      };
    }
    return null;
  },
  // V = 1 : V = 2
  ({ text }) => {
    if (!hasTopLevelColon(text) || /^(?:sub|function|case|data|if)\b/i.test(text)) return null;
    const parts = text.split(/\s+:\s+/);
    return {
      code: "B114",
      message: "Amy takes one statement per line; the colon does not join two statements. (A colon is only used after a label name, as in \"Again:\".) Put each statement on its own line.",
      example: parts[0],
      also: parts.slice(1).join("\n")
    };
  },
  // rem
  ({ text, raw }) => {
    const rem = String(raw || "").trim().match(/^rem\b\s*(.*)$/i);
    if (!rem) return null;
    return { code: "B130", message: "A comment starts with a single quote (') in Amy.", example: `' ${rem[1]}` };
  },
  // endif / wend / end for / endwhile / fi
  ({ text }) => {
    const map = [[/^end\s*if$|^endif$|^fi$/i, "end if"], [/^wend$|^endwhile$|^end\s+loop$/i, "end while"],
      [/^end\s*for$|^endfor$/i, "next"], [/^endsub$|^end\s+proc(?:edure)?$|^endproc$/i, "end sub"],
      [/^else\s+if\b(.*)$/i, null], [/^elif\b(.*)$/i, null], [/^endselect$|^end\s+case$|^endcase$/i, "end select"],
      [/^until\b(.+)$/i, null], [/^repeat$/i, "do"]];
    for (const [pattern, replacement] of map) {
      const match = text.match(pattern);
      if (!match) continue;
      let example = replacement;
      if (!example && /^else\s+if|^elif/i.test(text)) example = `elseif${match[1]}`;
      if (!example && /^until/i.test(text)) example = `loop until${match[1]}`;
      if (!example || example.toLowerCase() === text.toLowerCase()) return null;
      return { code: "B122", message: `Amy spells this "${example.split(" ").slice(0, 2).join(" ")}".`, example };
    }
    return null;
  },
  // gosub Draw / call Draw / Draw()
  ({ text, log }) => {
    const call = text.match(new RegExp(`^(?:gosub|call|proc|exec)\\s+(${IDENT})\\s*(?:\\(\\s*\\))?$`, "i"));
    if (call && !/^call\s+(?:asm|bank)\b/i.test(text)) {
      return {
        code: "B120",
        message: `To run a sub, write its name alone on the line. The sub itself is written as "sub ${call[1]}:" ... "end sub".`,
        example: call[1]
      };
    }
    if (/^return$/i.test(text) && /return|unknown/i.test(log)) return null;
    return null;
  },
  // end / stop / exit / quit
  ({ text }) => {
    if (!/^(?:stop|quit|exit|system|bye)$/i.test(text)) return null;
    return {
      code: "B135",
      message: "A cartridge never ends: there is nothing to return to. To stay where you are, use loop forever.",
      example: "loop forever"
    };
  },
  // next (alone, with no for) handled by core; declaration late
  ({ log, text }) => {
    if (!/Global declarations must appear before/i.test(log)) return null;
    return {
      code: "B128",
      message: "Declare every variable at the top of the program, before the first statement that does something (text screen, print, wait...). Move this line up.",
      declare: text
    };
  }
];

function explainLineText(text, extra = {}) {
  const context = { text: String(text || "").trim(), raw: extra.raw ?? text, log: extra.log || "", declared: extra.declared || new Set() };
  if (!context.text && !context.raw) return null;
  for (const rule of RULES) {
    const hint = rule(context);
    if (hint) return hint;
  }
  return null;
}

// Rules that depend on the error message rather than on the line shape.
function explainByMessage({ log, text, lines, stripComment, sourceText, declared, lineNumber }) {
  let match;

  if ((match = log.match(/Unclosed (if|for|while|do\/loop|select case|inline ASM) block/i))) {
    const kind = { "do/loop": "do", "select case": "select" }[match[1].toLowerCase()] || match[1].toLowerCase();
    if (kind === "inline asm") {
      const open = lines.findIndex((raw) => /^\s*(?:timed\s+)?asm\b[^}]*\{\s*$/i.test(stripComment(raw)));
      return { line: open + 1, code: "B105", message: "This asm { block is never closed. Put a } on a line of its own where the assembly ends.", example: "}" };
    }
    const open = findUnclosedBlocks(sourceText, stripComment).filter((entry) => entry.kind === kind).pop();
    const closer = BLOCK_WORDS[kind];
    const loopVar = kind === "for" ? (open?.text.match(/^for\s+(?:each\s+)?([A-Za-z_]\w*)/i)?.[1] || "") : "";
    return {
      line: open?.line || 0,
      code: "B105",
      message: `The ${kind === "do" ? "do" : kind === "select" ? "select case" : kind} that starts on ${open ? `line ${open.line}` : "an earlier line"}${open ? ` (${open.text})` : ""} is never closed. Add "${closer}${loopVar ? ` ${loopVar}` : ""}" after its last line.`,
      example: `${closer}${loopVar ? ` ${loopVar}` : ""}`,
      insert: true
    };
  }

  if ((match = log.match(/(\w+(?: \w+)?) name '([^']+)' collides with existing reserved Amy keyword or builtin/i))) {
    const role = match[1].toLowerCase();
    const name = match[2];
    const better = niceLabelName(name);
    if (/label/.test(role)) {
      return {
        code: "B106",
        message: `"${name}" is a word of the Amy language, so it cannot be the name of a label. Pick another name, for example ${better}, and use the same name in the goto.${/^loop$/i.test(name) ? " (For a loop without a label you can also write \"do\" ... \"loop\".)" : ""}`,
        example: `${better}:`,
        also: `goto ${better}`
      };
    }
    const example = text ? text.replace(new RegExp(`\\b${name}\\b`, "i"), better) : undefined;
    return {
      code: "B106",
      message: `"${name}" is a word of the Amy language, so it cannot be the name of a ${role.replace(/ name$/, "")}. Pick another name, for example ${better}, and use it everywhere this one was used.`,
      example
    };
  }
  if ((match = log.match(/Inline ASM label '([^']+)' collides/i))) {
    return { code: "B106", message: `The assembly label "${match[1]}" has the same name as something Amy already uses. Rename it.`, example: undefined };
  }
  if ((match = log.match(/(\w+) name '([^']+)' collides with existing (variable|label|sub\w*|function|data|constant)[^;]*/i))) {
    return {
      code: "B132",
      message: `The name ${match[2]} is used twice. Amy does not tell capital and small letters apart, so "score" and "Score" are the same name. Give one of them another name.`,
      example: text ? text.replace(new RegExp(`\\b${match[2]}\\b`, "i"), `${match[2]}2`) : undefined
    };
  }

  if ((match = log.match(/Unknown name '([^']+)' (?:in assignment|used as for-loop variable)/i))) {
    const name = match[1];
    const target = text.match(new RegExp(`^(?:for\\s+)?(${IDENT})`, "i"))?.[1] || name;
    const isTarget = target.toLowerCase() === name.toLowerCase();
    if (/\$$/.test(name) || /"/.test(text)) return null;
    return {
      code: "B104",
      message: isTarget
        ? `Amy does not know the variable ${name} yet. Every variable is declared once at the top of the program, before the first statement: u8 for a number from 0 to 255, u16 for a bigger one.`
        : `Amy does not know the name ${name}. If it is a variable, declare it at the top of the program; if it is a typing mistake, correct it.`,
      example: text,
      declare: `u8 ${name}`
    };
  }

  if (/Invalid runtime assignment/i.test(log)) {
    const array = text.match(new RegExp(`^(${IDENT})\\[\\s*(\\d+)\\s*\\]\\s*=`));
    if (array) {
      const declaration = lines.map((raw) => stripComment(raw).trim())
        .map((candidate) => candidate.match(new RegExp(`\\b${array[1]}\\[\\s*(\\d+)\\s*\\]`, "i")))
        .find(Boolean);
      const size = declaration ? Number(declaration[1]) : null;
      if (size !== null && Number(array[2]) >= size) {
        return {
          code: "B119",
          message: `${array[1]} has ${size} elements, numbered 0 to ${size - 1}. Element ${array[2]} does not exist.`,
          example: text.replace(/\[\s*\d+\s*\]/, `[${size - 1}]`)
        };
      }
    }
  }

  if (/CALL\/GOSUB syntax has been removed/i.test(log)) {
    const name = text.match(new RegExp(`^(?:gosub|call)\\s+(${IDENT})`, "i"))?.[1] || "DrawScreen";
    return { code: "B120", message: `To run a sub, write its name alone on the line. The sub itself is written as "sub ${name}:" ... "end sub".`, example: name };
  }

  if (/^(?:Line \d+: )?beep cannot be heard/i.test(log)) {
    return {
      code: "B134",
      message: "beep is for programs with no music. This program has a sound table, and the sound player that comes with it keeps every voice it is not using silent, so a beep would be cut off at once. Add your effect to the sound table and start it with play sound.",
      example: "play sound 1"
    };
  }

  if ((match = log.match(/Unknown jump target: (\S+)/i))) {
    return {
      code: "B129",
      message: `There is no place called ${match[1]} in the program. A place is named by writing "${match[1]}:" on a line of its own.`,
      example: text,
      also: `${match[1]}:`
    };
  }

  if (/Out of user RAM while allocating/i.test(log) && (match = log.match(/allocating (\S+) from (.+?\balign\s+\S+)\.?\s/i))) {
    const pinned = lines
      .map((raw, index) => ({ text: stripComment(raw).trim(), line: index + 1 }))
      .filter((entry) => entry.line < (lineNumber || Infinity) && /\bat\s+\$?[0-9A-Fa-f]+\s*$/i.test(entry.text) && /^(?:u8|i8|u16|i16|u32|i32|bool|fixed|ufixed)\b/i.test(entry.text));
    if (pinned.length) {
      const last = pinned[pinned.length - 1];
      return {
        code: "B133",
        message: `This is about order, not about memory being full. "${last.text}" (line ${last.line}) pins a variable to an address, and everything declared after it is placed above that address; the next "${match[2].match(/align\s+[$\w]+/i)[0]}" boundary is then outside user RAM. Declare aligned data before the lines that use "at": move this line above line ${pinned[0].line}.`,
        declare: text,
        moveBefore: pinned[0].line
      };
    }
  }

  return null;
}

// Last resort: the message is all we have.
function explainByMessageGeneric({ log }) {
  if (/Invalid runtime assignment/i.test(log)) {
    return {
      code: "B131",
      message: "Amy could not work out the right-hand side of this assignment. Check the spelling of every name, and that each function has its brackets.",
      example: undefined
    };
  }
  if (/if var requires a boolean or byte RAM variable|Unsupported IF expression|Unsupported comparison/i.test(log)) {
    return {
      code: "B131",
      message: "Amy did not understand the question in this if. A question compares two things (=, <>, <, >, <=, >=) and several questions are joined with the words and / or.",
      example: undefined
    };
  }

  if (/Built-in type '([^']+)' is no longer supported/i.test(log)) {
    return { code: "B123", message: "Use u8 for a number from 0 to 255, u16 for 0 to 65535, i8 or i16 when it can go below zero.", example: undefined };
  }

  if (/sound indexes must be 1\.\.61/i.test(log)) {
    return { code: "B135", message: "play sound takes the position of the sound in your sound table, counting from 1.", example: "play sound 1" };
  }
  return null;
}

// Closest known statement opener, for "unknown statement" with a typo.
const KNOWN_OPENERS = ["print at", "put char", "text screen", "tile screen", "bitmap screen", "screen on", "screen off",
  "wait", "goto", "cls", "beep", "set sprite", "update sprites", "play sound", "play song", "backdrop", "if", "for",
  "next", "while", "end while", "end if", "do", "loop", "sub", "end sub", "inc", "dec", "clear", "fill", "copy",
  "define chars", "define colors", "set sprite count", "sprites 16x16", "sprites 8x8", "hide sprite", "choose menu",
  "wait fire", "set sound table", "mute all", "loop forever", "return", "else", "elseif", "select case", "end select"];

function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return rows[a.length][b.length];
}

function nearestOpener(text) {
  const words = text.toLowerCase().split(/\s+/);
  let best = null;
  for (const opener of KNOWN_OPENERS) {
    const count = opener.split(" ").length;
    const head = words.slice(0, count).join(" ");
    if (head === opener) continue;
    const distance = editDistance(head, opener);
    if (distance <= (opener.length > 5 ? 2 : 1) && (!best || distance < best.distance)) {
      best = { opener, distance, rest: text.split(/\s+/).slice(count).join(" ") };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Public: explain one failed transpile.

export function explainTranspileError(log, sourceText, { stripComment = defaultStripComment } = {}) {
  const original = String(log || "").trim();
  if (!original) return null;
  const lines = splitSourceLines(sourceText);
  let lineNumber = locateErrorLine(original, sourceText, stripComment);
  const raw = lineNumber ? lines[lineNumber - 1] : "";
  const text = lineNumber ? stripComment(raw).trim() : "";
  const declared = declaredNames(lines, stripComment);

  let hint = explainByMessage({ log: original, text, lines, stripComment, sourceText, declared, lineNumber });
  if (hint?.line) lineNumber = hint.line;
  if (!hint && lineNumber) hint = explainLineText(text || raw, { raw, log: original, declared });
  if (!hint) hint = explainByMessageGeneric({ log: original });
  if (!hint && lineNumber && /unknown statement/i.test(original)) {
    const subNames = lines.map((candidate) => stripComment(candidate).trim().match(/^sub\s+([A-Za-z_]\w*)/i)?.[1]).filter(Boolean);
    if (/^[A-Za-z_]\w*$/.test(text)) {
      const close = subNames.find((name) => editDistance(name.toLowerCase(), text.toLowerCase()) <= 2);
      hint = close
        ? { code: "B129", message: `There is no sub called ${text}. Did you mean ${close}?`, example: close }
        : { code: "B129", message: `Amy does not know the word ${text}. If it is the name of your own sub, write the sub: "sub ${text}:" on one line, its statements, then "end sub".`, example: text, append: `sub ${text}:\n  wait\nend sub` };
    } else {
      const near = nearestOpener(text);
      if (near) {
        hint = {
          code: "B135",
          message: `Amy does not know this statement. It looks like "${near.opener}".`,
          example: `${near.opener}${near.rest ? ` ${near.rest}` : ""}`,
          unverified: true
        };
      }
    }
  }

  const hasLinePrefix = /^\s*Line\s+\d+\s*:/i.test(original);
  const headline = !hasLinePrefix && lineNumber ? `Line ${lineNumber}: ${original}` : original;
  return {
    log: [headline, ...formatHintLines(hint)].join("\n"),
    diagnostic: toErrorDiagnostic(original, lineNumber, hint)
  };
}

function formatHintLines(hint) {
  if (!hint) return [];
  const parts = [`  Hint ${hint.code}: ${hint.message}`];
  if (hint.example) {
    parts.push(`  Did you mean:   ${hint.example}`);
    if (hint.also) for (const extra of String(hint.also).split("\n")) parts.push(`                  ${extra}`);
  }
  if (hint.declare) parts.push(`  ${hint.example ? "with this line" : "Put this line"} at the top of the program:   ${hint.declare}`);
  if (hint.append) {
    parts.push(`  ${hint.example ? "and" : "Add"} at the end of the program:`);
    for (const extra of String(hint.append).split("\n")) parts.push(`                  ${extra}`);
  }
  return parts;
}

function toErrorDiagnostic(message, lineNumber, hint) {
  return {
    severity: "error",
    code: hint?.code || null,
    voice: hint ? "hint" : null,
    level: hint ? "beginner" : null,
    line: lineNumber || 0,
    message,
    hint: hint?.message || null,
    example: hint?.example || null,
    also: hint?.also || null,
    declare: hint?.declare || null,
    append: hint?.append || null,
    insert: !!hint?.insert
  };
}

// An unknown word can slip through the Amy front end and reach the assembler,
// which then reports a line of the generated listing. Map it back.
export function explainAssemblerError(log, sourceText, { stripComment = defaultStripComment } = {}) {
  const original = String(log || "").trim();
  const invalid = original.match(/Invalid expression:\s*(.+?)\s*\(sanitized:/i);
  if (!invalid || !sourceText) return null;
  const fragment = invalid[1].trim();
  const lines = splitSourceLines(sourceText);
  let lineNumber = 0;
  let hint = null;
  const generated = fragment.match(/^AMY_(UPROC|ULBL|UDATA|UFUNC)_(\w+)$/i);
  if (generated) {
    const name = generated[2];
    const kind = generated[1].toUpperCase();
    const open = findUnclosedBlocks(sourceText, stripComment).find((entry) => entry.kind === "sub" || entry.kind === "function");
    if (open && new RegExp(`^(?:sub|function)\\s+${name}\\b`, "i").test(open.text)) {
      lineNumber = open.line;
      hint = { code: "B105", message: `The ${open.kind} that starts on line ${open.line} (${open.text}) is never closed. Add "end ${open.kind}" after its last line.`, example: `end ${open.kind}`, insert: true };
    } else {
      lineNumber = lines.findIndex((raw) => new RegExp(`\\b${name}\\b`, "i").test(stripComment(raw))) + 1;
      hint = {
        code: "B129",
        message: kind === "ULBL"
          ? `There is no place called ${name} in the program. A place is named by writing "${name}:" on a line of its own.`
          : `The program uses ${name}, but nothing with that name is defined.`,
        example: undefined,
        also: kind === "ULBL" ? `${name}:` : undefined
      };
    }
  } else {
    const wanted = fragment.toLowerCase();
    lineNumber = lines.findIndex((raw) => stripComment(raw).toLowerCase().includes(wanted)) + 1;
    if (!lineNumber) {
      const firstWord = wanted.split(/[\s,()+\-*/]+/).filter((word) => /[a-z_]/.test(word)).pop();
      if (firstWord) lineNumber = lines.findIndex((raw) => new RegExp(`(?:^|[^A-Za-z0-9_])${firstWord.replace(/[$.]/g, "\\$&")}(?:[^A-Za-z0-9_]|$)`, "i").test(stripComment(raw))) + 1;
    }
    if (lineNumber) {
      const raw = lines[lineNumber - 1];
      const text = stripComment(raw).trim();
      hint = explainLineText(text, { raw, log: original, declared: declaredNames(lines, stripComment) })
        || { code: "B131", message: `Amy did not understand "${fragment}" on this line. Check the spelling; if it is a variable, declare it at the top of the program; if it is a data block or a sound table, define it with "data ${/^[A-Za-z_]\w*$/.test(fragment) ? fragment : "Name"} ...".`, example: undefined };
    }
  }
  if (!lineNumber) return null;
  const headline = `Line ${lineNumber}: Amy did not understand "${fragment}": ${stripComment(lines[lineNumber - 1]).trim()}`;
  return {
    log: [headline, ...formatHintLines(hint), `  (assembler detail: ${original.replace(/\s+/g, " ").slice(0, 240)})`].join("\n"),
    diagnostic: toErrorDiagnostic(`Amy did not understand "${fragment}"`, lineNumber, hint)
  };
}
