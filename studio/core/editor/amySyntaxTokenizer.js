import { matchAmyPhraseRanges } from "./amyGrammar.js";

const KEYWORDS = new Set([
  "and", "animation", "as", "asm", "asset", "at", "bank", "between", "bind", "bitmap", "by", "call", "cartridge",
  "case", "choose", "clear", "cls", "codec", "const", "continue", "copy", "data",
  "decompress", "define", "disable", "display", "do", "downto",
  "each", "else", "elseif", "enable", "end", "enter", "exit", "false", "fill", "fire",
  "for", "forever", "frame", "from", "function", "goto", "graphics", "hide",
  "hitbox", "if", "in", "include", "layers", "loop", "memory", "metasprite", "mute",
  "next", "nmi", "not", "object", "on", "or", "overlay", "pause", "picture", "play", "print", "put",
  "raw", "read", "record", "ref", "repeat", "reset", "restore", "return",
  "scene", "screen", "select", "set", "show", "song", "sound", "sprite", "sprite16",
  "sprites", "spinners", "status", "step", "stop", "sub", "swap", "text", "then",
  "to", "true", "until", "update", "vdp", "vpoke", "vpeek", "vram", "wait",
  "while", "wipe", "with", "xor"
]);

const TYPES = new Set([
  "bcd", "bool", "fixed", "fp5", "i8", "i16", "i32", "u8", "u16", "u32", "ufixed"
]);

const BUILTINS = new Set([
  "count", "highbyte", "joypad", "keypad", "lowbyte", "peek", "random", "spinner",
  "str", "whole"
]);

const METADATA = new Set(["project", "cartridge", "memory", "bank"]);

const STATEMENT_KEYWORDS = new Set([
  "animation", "backdrop", "dispatch", "duplicate", "load", "merge", "timer"
]);

const QUALIFIER_KEYWORDS = new Set([
  "after", "areas", "at", "between", "by", "calls", "count", "digits", "downto", "every",
  "cursor", "from", "into", "mask", "mode", "raw", "ref", "repeat", "sleep", "step", "to",
  "using", "width", "with"
]);

const TIME_UNITS = new Set(["frame", "frames", "seconds", "tick", "ticks", "update", "updates"]);

const CONTEXTUAL_IDENTIFIERS = new Set([
  "at", "between", "by", "circle", "count", "cursor", "forever", "from", "into", "line",
  "pause", "peek", "plot", "pset", "raw", "ref", "repeat", "set", "sleep", "str", "whole",
  "with", "pressed", "released"
]);

const VDP_KEYWORDS = new Set([
  "bitmap", "circle", "cls", "display", "graphics", "hitbox", "line", "nmi",
  "metasprite", "object", "picture", "plot", "preset", "pset", "screen", "show", "sprite", "sprite16",
  "sprites", "vdp", "vpoke", "vpeek", "vram", "wipe"
]);

const VDP_PROPERTIES = new Set([
  "attribute", "attributes", "color", "colors", "name", "pattern", "patterns"
]);
const DIRECTIVES = new Set([
  "defined", "elsedef", "ifdef", "ifndef"
]);

function amyLineContextTypes(line) {
  const source = String(line ?? "");
  const types = new Map();
  const add = (words, type = "keyword") => {
    for (const word of words) types.set(word, type);
  };
  const when = (pattern, words, type = "keyword") => {
    if (pattern.test(source)) add(words, type);
  };

  when(/^\s*(?:fill|copy|shift|reverse)\s+array\b/i, ["array"]);
  when(/^\s*fill\s+array\b.*\brepeating\b/i, ["repeating"]);
  when(/^\s*fill\s+record\s+array\b.*\bfield\b/i, ["record", "array", "field"]);
  when(/^\s*shift\s+array\b.*\b(?:up|down)\b/i, ["up", "down"]);
  when(/^\s*reverse\s+array\b.*\bfrom\b/i, ["from"]);
  when(/^\s*data\s+\w+\s+(?:bytes|words|records|chars)\b/i, ["bytes", "words", "records", "chars"]);

  when(/^\s*(?:put|get)\s+char\b/i, ["char"], "vdp");
  when(/^\s*(?:vpeek|read\s+vram)\b.*\binto\b/i, ["into"]);
  when(/^\s*fill\s+row\b.*\bfrom\b/i, ["from"]);
  when(/^\s*copy\b.*\boffset\b/i, ["offset"]);
  when(/^\s*\w+\s*=\s*get\s+(?:char|count|frame)\b/i, ["get", "char", "frame"]);
  when(/^\s*put\b.*\bcentered\s+at\b/i, ["centered"]);
  when(/^\s*(?:(?:\w+\s*=\s*)?get|put|replace)\b.*\bframe\s+size\b/i, ["frame", "size"]);
  when(/^\s*(?:if|find)\b.*\b(?:tile|tiles|chars)\b.*\b(?:under|in)\b/i, ["tile", "tiles", "chars", "under"], "vdp");
  when(/^\s*if\b.*\bbox\b.*\bcollides\s+with\s+box\b/i, ["box", "collides"], "vdp");
  when(/^\s*hitbox\b.*\bsize\b/i, ["size"]);
  when(/^\s*if\b.*\bhitbox\b.*\bcollides\s+with\b/i, ["collides"], "vdp");
  when(/^\s*if\b.*\b(?:contain|is)\b/i, ["contain", "is"]);
  when(/^\s*find\s+tile\b/i, ["find", "tile", "under", "size", "into"], "vdp");
  when(/^\s*replace\b.*\bwith\b.*\bin\b/i, ["replace"]);

  when(/^\s*(?:define|reflect|rotate)\b.*\b(?:pattern|chars|colors|sprites)\b/i,
    ["pattern", "chars", "colors", "sprites"], "vdp");
  when(/^\s*reflect\s+pattern\b.*\b(?:vertical|horizontal)\b/i, ["reflect", "vertical", "horizontal"], "vdp");
  when(/^\s*rotate\s+pattern\b/i, ["rotate"], "vdp");
  when(/^\s*set\b.*\b(?:pattern|color|table|offset|bit)\b/i, ["pattern", "color", "table", "offset", "bit"], "vdp");
  when(/^\s*toggle\s+sprite\b.*\bpattern\s+bit\b/i, ["pattern", "bit"], "vdp");
  when(/^\s*(?:clear|reset|toggle|if(?:\s+not)?)\s+bit\b/i, ["bit", "of"]);
  when(/^\s*set\s+text\s+colors\b/i, ["colors"], "vdp");
  when(/^\s*load\s+mode\s+2\s+text\s+colors\b/i, ["colors"], "vdp");
  when(/^\s*120\s+colors\s+(?:on|off)\b/i, ["colors"], "vdp");
  when(/^\s*wipe\s+(?:screen|bitmap)\s+(?:up|down)\b/i, ["up", "down"]);

  when(/^\s*debug\s+breakpoint\b/i, ["debug", "breakpoint"]);
  when(/^\s*test\s+checkpoint\b/i, ["test", "checkpoint"]);
  when(/^\s*on\s+vblank\b/i, ["vblank"]);
  when(/^\s*on\s+vblank\s+\w+\s+saving\b/i, ["saving", "af", "bc", "de", "hl", "ix", "iy", "alt"]);
  when(/^\s*on\s+nmi\s+\w+\s+raw\s*$/i, ["raw"]);
  when(/^\s*startup\s+skip\b/i, ["interrupts", "sound", "video", "ram"]);
  when(/^\s*vdp\s+register\b.*\bdirect\s*$/i, ["direct"], "vdp");
  when(/^\s*poll\s+vdp\s+status\s+into\b/i, ["into"]);
  when(/^\s*scene\b.*\buses\b/i, ["uses"]);
  when(/^\s*load\s+default\s+ascii\b/i, ["default", "ascii", "bold", "italic"]);
  when(/^\s*set\s+default\s+name\s+table\b/i, ["default"]);
  when(/^\s*(?:start|stop)\s+timer\b/i, ["start", "timer"]);
  when(/^\s*if\s+timer\b/i, ["timer"]);
  when(/^\s*animation\b.*\busing\b.*\bevery\b/i, ["animation", "using", "every"]);
  when(/^\s*update\s+animation\b.*\busing\s+sprite\b/i, ["update", "animation", "to", "using", "sprite"], "vdp");
  when(/^\s*play\s+sounds\b/i, ["sounds"]);
  when(/^\s*choose\s+menu\b.*\bat\s+list\b/i, ["list"]);
  return types;
}

function classifyWord(word, context = {}) {
  const lower = word.toLowerCase();
  if (context.identifierRole) return "identifier";
  if (context.metadata && METADATA.has(lower)) return "directive";
  if (context.timeUnit && TIME_UNITS.has(lower)) return "unit";
  if (context.vdpProperty && VDP_PROPERTIES.has(lower)) return "vdp";
  if (context.vdpToggle) return "vdp";
  if (TYPES.has(lower)) return "type";
  if (DIRECTIVES.has(lower)) return "directive";
  if (context.builtinCall && BUILTINS.has(lower)) return "builtin";
  if (VDP_KEYWORDS.has(lower)) return context.statementPosition || !CONTEXTUAL_IDENTIFIERS.has(lower) ? "vdp" : "identifier";
  if (STATEMENT_KEYWORDS.has(lower)) return context.statementPosition ? "keyword" : "identifier";
  if (QUALIFIER_KEYWORDS.has(lower)) {
    const active = CONTEXTUAL_IDENTIFIERS.has(lower) ? context.contextualKeyword : context.qualifierPosition;
    return active ? "keyword" : "identifier";
  }
  if ((TIME_UNITS.has(lower) && !KEYWORDS.has(lower)) || METADATA.has(lower)) return "identifier";
  if (CONTEXTUAL_IDENTIFIERS.has(lower)) return context.contextualKeyword ? "keyword" : "identifier";
  if (KEYWORDS.has(lower)) return "keyword";
  return "identifier";
}
function push(tokens, type, text) {
  if (!text) return;
  const previous = tokens[tokens.length - 1];
  if (previous?.type === type) previous.text += text;
  else tokens.push({ type, text });
}

export function tokenizeAmyLine(sourceLine, previousState = {}) {
  const line = String(sourceLine ?? "");
  const tokens = [];
  const phraseRanges = matchAmyPhraseRanges(line);
  const contextualTypes = amyLineContextTypes(line);
  const phraseRangeAt = (position) => phraseRanges.find(({ start }) => start === position);
  let index = 0;
  let inAsmBlock = Boolean(previousState.inAsmBlock);
  let inPictureBlock = Boolean(previousState.inPictureBlock);
  const trimmedLower = line.trimStart().toLowerCase();
  const metadataDirective = /^(?:project|cartridge|memory)\s+"/.test(trimmedLower);

  while (index < line.length) {
    const rest = line.slice(index);

    if (inAsmBlock) {
      const closeIndex = rest.indexOf("}");
      if (closeIndex < 0) {
        push(tokens, "asm", rest);
        index = line.length;
        break;
      }
      push(tokens, "asm", rest.slice(0, closeIndex + 1));
      index += closeIndex + 1;
      inAsmBlock = false;
      continue;
    }

    if (line[index] === "'") {
      push(tokens, "comment", rest);
      break;
    }

    if (line[index] === '"') {
      let end = index + 1;
      while (end < line.length) {
        if (line[end] === '"' && line[end + 1] === '"') {
          end += 2;
          continue;
        }
        if (line[end] === '"') {
          end += 1;
          break;
        }
        end += 1;
      }
      push(tokens, "string", line.slice(index, end));
      index = end;
      continue;
    }

    const whitespace = /^[ \t]+/.exec(rest);
    if (whitespace) {
      push(tokens, "plain", whitespace[0]);
      index += whitespace[0].length;
      continue;
    }

    const phraseRange = phraseRangeAt(index);
    if (phraseRange) {
      push(tokens, phraseRange.type, line.slice(phraseRange.start, phraseRange.end));
      index = phraseRange.end;
      continue;
    }

    const number = /^(?:\$[0-9A-Fa-f]+|%[01]+|(?:\d+(?:\.\d*)?|\.\d+))/.exec(rest);
    if (number) {
      push(tokens, "number", number[0]);
      index += number[0].length;
      continue;
    }

    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (word) {
      const significant = tokens.filter((token) => token.type !== "plain");
      const previous = significant[significant.length - 1];
      const isFirstWord = significant.length === 0;
      const lowerWord = word[0].toLowerCase();
      const nextSource = line.slice(index + word[0].length);
      const nextNonspace = nextSource.trimStart();
      const previousWord = previous?.text?.toLowerCase?.() || "";
      const firstWord = significant.find((token) => /^[A-Za-z_]/.test(token.text))?.text?.toLowerCase?.() || lowerWord;
      const statementPosition = isFirstWord || ["then", "else", ":"].includes(previousWord);
      const declarationTarget = previous?.type === "type";
      const assignmentTarget = /^(?:=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<=|>>=)/.test(nextNonspace);
      const fieldName = previous?.type === "operator" && previous.text.endsWith(".");
      const pictureProperty = inPictureBlock && isFirstWord && VDP_PROPERTIES.has(lowerWord);
      const dottedVdpProperty = fieldName
        && ["vram", "vdp"].includes(significant[significant.length - 2]?.text.toLowerCase());
      const spriteProperty = VDP_PROPERTIES.has(lowerWord)
        && ["set", "put", "move"].includes(firstWord)
        && significant.some((token) => ["sprite", "sprites"].includes(token.text.toLowerCase()));
      const vdpToggle = ["on", "off"].includes(lowerWord)
        && ["nmi", "screen", "display"].includes(firstWord);
      const builtinCall = /^\s*\$?\(/.test(nextSource)
        || (lowerWord === "whole" && /^\s+[A-Za-z_(.$]/.test(nextSource));
      const qualifierPosition = !statementPosition && !declarationTarget && !assignmentTarget
        && significant.length > 0;
      const chooseMenu = firstWord === "choose"
        && significant.some((token) => token.text.toLowerCase() === "menu");
      const countQualifier = lowerWord === "count" && (
        /^\s*(?:copy|data|define|fill|merge|put|read|reflect|reverse|rotate|set|clear|update)\b/i.test(line)
        || /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*get\s+count\b/i.test(line)
        || /^\s*(?:\$[0-9A-Fa-f]+|%[01]+|\d+|[A-Za-z_][A-Za-z0-9_]*)\s+count\s+/i.test(line)
      );
      const contextualQualifier = (
        countQualifier
        || (lowerWord === "at" && ["print", "put", "set"].includes(firstWord))
        || (lowerWord === "at" && chooseMenu)
        || (lowerWord === "list" && chooseMenu)
        || (lowerWord === "from" && ["asset", "copy", "load"].includes(firstWord))
        || (lowerWord === "into" && firstWord === "choose")
        || (lowerWord === "cursor" && chooseMenu)
        || (lowerWord === "sleep" && ["choose", "pause"].includes(firstWord))
        || ((lowerWord === "pressed" || lowerWord === "released") && fieldName && /\bjoypad\s*\(/i.test(line))
        || (lowerWord === "by" && ["bounce", "decay", "move"].includes(firstWord))
        || (lowerWord === "with" && ["call", "fill", "set"].includes(firstWord))
        || (lowerWord === "between" && ["bounce", "clamp"].includes(firstWord))
        || (lowerWord === "ref" && ["sub", "function"].includes(firstWord))
        || (lowerWord === "raw" && previous?.type === "operator" && previous.text.includes("=")
          && /^\s+[A-Za-z_][A-Za-z0-9_]*\s*\[/.test(nextSource))
        || (lowerWord === "repeat" && ["copy", "fill"].includes(firstWord))
      );
      const contextualKeyword = statementPosition
        || contextualQualifier
        || (lowerWord === "forever" && firstWord === "loop");
      const type = classifyWord(word[0], {
        identifierRole: declarationTarget || assignmentTarget || (fieldName && !dottedVdpProperty && !contextualQualifier),
        metadata: isFirstWord && metadataDirective,
        timeUnit: TIME_UNITS.has(lowerWord)
          && significant.some((token) => ["wait", "pause", "every", "after"].includes(token.text.toLowerCase())),
        vdpProperty: pictureProperty || dottedVdpProperty || spriteProperty,
        vdpToggle,
        builtinCall,
        qualifierPosition,
        statementPosition,
        contextualKeyword
      });
      push(tokens, contextualTypes.get(lowerWord) || type, word[0]);
      index += word[0].length;
      if (word[0].toLowerCase() === "asm") {
        const after = line.slice(index);
        const open = /^\s*\{/.exec(after);
        if (open) {
          push(tokens, "plain", open[0].slice(0, -1));
          push(tokens, "asm", "{");
          index += open[0].length;
          inAsmBlock = true;
        }
      }
      continue;
    }

    if (/^[=<>+\-*/%&|^(),.:{}\[\]]/.test(rest)) {
      push(tokens, "operator", line[index]);
    } else {
      push(tokens, "plain", line[index]);
    }
    index += 1;
  }

  if (/^picture\b.*:\s*$/i.test(line.trim())) inPictureBlock = true;
  if (/^end\s+picture\b/i.test(line.trim())) inPictureBlock = false;
  return { tokens, state: { inAsmBlock, inPictureBlock } };
}

export function tokenizeAmySource(source) {
  const lines = String(source ?? "").split("\n");
  const result = [];
  let state = { inAsmBlock: false, inPictureBlock: false };
  for (const line of lines) {
    const tokenized = tokenizeAmyLine(line, state);
    result.push(tokenized.tokens);
    state = tokenized.state;
  }
  return result;
}
