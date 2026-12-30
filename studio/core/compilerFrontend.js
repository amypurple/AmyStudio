import { sourceUsesMachineControllers, sourceDeclaresFrameHook, sourceDeclaresRawNmi } from "./compiler/machineStatementHelpers.js";

export function stripAmyCommentsForCapabilityScan(sourceText) {
  let inAsm = false;
  return String(sourceText || "")
    .split(/\r?\n/)
    .map((rawLine) => {
      const trimmed = rawLine.trim();
      if (!inAsm && /^asm(?:\s+relax)?\s*\{$/i.test(trimmed)) {
        inAsm = true;
        return rawLine;
      }
      if (inAsm) {
        if (trimmed === "}") {
          inAsm = false;
          return rawLine;
        }
        let quote = null;
        for (let index = 0; index < rawLine.length; index += 1) {
          const char = rawLine[index];
          if (quote) {
            if (char === quote && rawLine[index - 1] !== "\\") quote = null;
          } else if (char === '"' || char === "'") {
            quote = char;
          } else if (char === ";") {
            return rawLine.slice(0, index);
          }
        }
        return rawLine;
      }
      return rawLine.replace(/'.*$/, "");
    })
    .join("\n");
}

export function inferControllerBackendFromSource(sourceText) {
  const codeText = stripAmyCommentsForCapabilityScan(sourceText);
  if (/\bspinner\s*\(/i.test(codeText)) return null;
  const ports = {
    1: { segment0: false, segment1: false, joypad: false, keypad: false },
    2: { segment0: false, segment1: false, joypad: false, keypad: false }
  };
  const add = (port, segment, target) => {
    ports[port][segment] = true;
    ports[port][target] = true;
  };
  const addStandardFire = (port) => {
    add(port, "segment0", "joypad");
    add(port, "segment1", "joypad");
  };
  let unsupported = false;
  for (const match of codeText.matchAll(/\bjoypad\s*\(\s*([^)]*?)\s*\)\s*(?:\.\s*([A-Za-z][A-Za-z0-9]*)(?:\s*\.\s*(?:pressed|released))?)?/gi)) {
    const port = Number(match[1]);
    const property = String(match[2] || "").toLowerCase();
    if ((port !== 1 && port !== 2) || !property || /^(?:action|button3|button4)$/.test(property)) {
      unsupported = true;
      continue;
    }
    if (/^(?:up|right|down|left|button1|leftfire)$/.test(property)) add(port, "segment0", "joypad");
    else if (property === "button2" || property === "rightfire") add(port, "segment1", "joypad");
    else if (property === "fire") addStandardFire(port);
    else unsupported = true;
  }
  for (const match of codeText.matchAll(/\bkeypad\s*\(\s*([^)]*?)\s*\)/gi)) {
    const port = Number(match[1]);
    if (port !== 1 && port !== 2) unsupported = true;
    else add(port, "segment1", "keypad");
  }
  const addImplicitPorts = (line, defaultBoth, needsSegment0, needsSegment1, needsKeypad = false) => {
    const explicit = line.match(/\bon\s+(?:joypad|keypad)\s+([12])\b/i);
    const selected = explicit ? [Number(explicit[1])] : (defaultBoth ? [1, 2] : [1]);
    for (const port of selected) {
      if (needsSegment0) add(port, "segment0", "joypad");
      if (needsSegment1) add(port, "segment1", needsKeypad ? "keypad" : "joypad");
    }
  };
  for (const rawLine of codeText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^pause\s+until\s+press\b/i.test(line)) {
      addImplicitPorts(line, true, true, true, false);
    } else if (/^wait\s+(?:no\s+)?fire\b/i.test(line) || /^wait\s+.+?\s+frames?\s+or\s+press\b/i.test(line)) {
      addImplicitPorts(line, true, true, true);
    } else if (/^sleep\s+after\b/i.test(line)) {
      addImplicitPorts(line, true, true, true, true);
    } else if (/^wait\s+key(?:\s*[0-9]|\s+release)\b/i.test(line) || /^choose\s+keypad\b/i.test(line)) {
      addImplicitPorts(line, /^choose\s+keypad\b/i.test(line), false, true, true);
    } else if (/^choose\s+menu\b/i.test(line)) {
      // choose menu accepts direct keypad digits in addition to directions and
      // FIRE, so its compact controller layout must reserve keypad state too.
      addImplicitPorts(line, false, true, true, true);
      const explicit = line.match(/\bon\s+joypad\s+([12])\b/i);
      addStandardFire(explicit ? Number(explicit[1]) : 1);
    }
  }
  if (unsupported) return null;
  const active = Object.values(ports).some((port) => port.segment0 || port.segment1);
  if (!active) return null;
  const segmentCallCount = Object.values(ports).reduce(
    (count, port) => count + (port.segment0 ? 1 : 0) + (port.segment1 ? 1 : 0),
    0
  );
  const controllerBackend = segmentCallCount === 1 ? "bios_decoder" : "bios_cont_scan_compact";
  if (controllerBackend === "bios_cont_scan_compact" && /\b(?:play\s+sound|play\s+song|set\s+sound\s+table|on\s+(?:vblank|frame)|spinner|120c)\b/i.test(codeText)) return null;
  if (controllerBackend === "bios_cont_scan_compact" && sourceUsesMachineControllers(codeText)) return null;
  return {
    controllerBackend,
    decoderSegmentMask1: (ports[1].segment0 ? 1 : 0) | (ports[1].segment1 ? 2 : 0),
    decoderSegmentMask2: (ports[2].segment0 ? 1 : 0) | (ports[2].segment1 ? 2 : 0),
    decoderNeedsJoypad1: ports[1].joypad,
    decoderNeedsKeypad1: ports[1].keypad,
    decoderNeedsJoypad2: ports[2].joypad,
    decoderNeedsKeypad2: ports[2].keypad
  };
}

import { restoreRawPrefix } from "./compiler/rawFormHelpers.js";

export function inferAmyMemoryCapabilities(sourceText, sourceHintsTinySound) {
  // Raw forms (`raw vpoke ...`) are scanned as written, so they do not count as the guarded
  // statement and link none of its guard state.
  const text = restoreRawPrefix(sourceText || "");
  // Statements may follow "then", "else" or ":" on the same line. The scans
  // below look for statements at the start of a line, so each inline
  // statement gets its own line first; otherwise "if Ready then backdrop red"
  // reserved no RAM for the backdrop shadow and the runtime cell landed on
  // the first user variable.
  const codeText = stripAmyCommentsForCapabilityScan(text)
    .replace(/\b(then|else)[ \t]+(?=\S)/gi, "$1\n")
    .replace(/[ \t]:[ \t]+(?=\S)/g, "\n");
  const needsCompleteDefaultAscii = Array.from(text.matchAll(/"(?:""|[^"])*"/g), (match) => match[0])
    .some((literal) => /[}~\x7F]/.test(literal));
  const constBytes = new Map();
  for (const match of codeText.matchAll(/^\s*const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\$[0-9A-Fa-f]+|[0-9]+)\s*$/gim)) {
    const valueText = match[2];
    const value = valueText.startsWith("$") ? parseInt(valueText.slice(1), 16) : parseInt(valueText, 10);
    if (Number.isInteger(value)) constBytes.set(match[1].toLowerCase(), value);
  }
  let soundAreaCount = 0;
  for (const match of codeText.matchAll(/\bset\s+sound\s+table\s+[A-Za-z_][A-Za-z0-9_]*\s+areas\s+([A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+)\b/gim)) {
    const token = match[1];
    let value = null;
    if (/^\$[0-9A-Fa-f]+$/.test(token)) value = parseInt(token.slice(1), 16);
    else if (/^[0-9]+$/.test(token)) value = parseInt(token, 10);
    else value = constBytes.get(token.toLowerCase()) ?? null;
    if (Number.isInteger(value) && value > soundAreaCount) soundAreaCount = value;
  }
  const usesTinySound = sourceHintsTinySound(text);
  const needsTinySound = usesTinySound;
  const needsExomizer = /\b(?:decompress\s+exomizer|exomizer_decompress|codec\s+exomizer)\b/i.test(codeText);
  const needsUpkr = /\b(?:decompress\s+upkr|upkr_decompress|codec\s+upkr)\b/i.test(codeText);
  const needsVoiceQueue = /^\s*voice\s+(?:start|stop|speaking)\b/im.test(codeText);
  const codeWithoutStrings = codeText.replace(/"(?:[^"\r\n]|"")*"/g, "");
  const needsSampledVoice = /^[\t ]*voice[\t ]+bank\b/im.test(codeWithoutStrings)
    && (/(?:^|\bthen[\t ]+|\belse[\t ]+)[\t ]*say[\t ]+[A-Za-z_]\w*(?:[\t ]+stage\b|[\t ]*$)/im.test(codeWithoutStrings)
      || /\bvoice[\t ]+playing\b/i.test(codeWithoutStrings));
  const needsPcm = needsSampledVoice || /^\s*(?:play|stop)\s+pcm\b/im.test(codeText) ||
    /\bpcm\s+playing\b/i.test(codeText.replace(/"(?:[^"]|"")*"/g, ""));
  const needs120c = /^\s*120\s+colors\s+(?:on|off)\s*$/im.test(codeText) ||
    /\bAMY_120C_(?:ON|OFF|UPDATE)\b/i.test(text);
  const needsEnlargePattern = /\bAMY_ENLARGE_PATTERN\b/i.test(text) ||
    /^\s*enlarge\s+pattern\b/im.test(codeText) ||
    /\bcall\s+(?:\$1F73\b|ENLARGE_PATTERN\b)/i.test(codeText);
  const usesHalt = /\bhalt\b/i.test(text);
  // `beep` waits for its own length (it is psg tone + wait N frames), unless
  // the program uses the name beep for something of its own.
  const usesBeepStatement = /^[ \t]*beep(?:[ \t]+[^'\r\n:=]*)?$/im.test(codeText) &&
    !/^[ \t]*(?:(?:sub|function)[ \t]+beep\b|beep[ \t]*:)/im.test(codeText);
  const usesWaitVblank = usesBeepStatement || /^\s*wait\s*(?:'.*)?$/im.test(text) ||
    /\bwait\s+vblanks?\b/i.test(text) ||
    /\bwait\s+(?:[A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+)\s+frames?\b/i.test(text);
  const usesScreenOnNmi = /^\s*(?:screen\s+on|nmi\s+on)\s*$/im.test(codeText);
  const needsTextVdpGuard =
    /^\s*put\s+char\b/im.test(codeText) ||
    /^(?![ \t]*raw\b)[^\r\n]*=\s*get\s+char\s+at\b/im.test(codeText) ||
    /^\s*v(?:poke|peek)\b/im.test(codeText) ||
    /^\s*fill(?:\s+.+?\s+count\s+.+?\s+at\b|\s+at\b)/im.test(codeText) ||
    /^\s*update\s+sprites\b/im.test(codeText) ||
    /\bAMY_(?:PUT_CHAR_AT|GET_CHAR_AT|FILL_AT|PRINT_AT|UPDATE_SPRITES(?:_PARTIAL|_FLICKER)?|RELEASE_VDP_GUARD)\b/i.test(text);
  const usesWipeWithHalt = /\bwipe\s+(?:screen|bitmap)\s+(?:up|down)\b/i.test(text);
  const usesTextScreen = /\btext\s+screen\b/i.test(text);
  const usesGraphicsMode2Text = /\bgraphics\s+mode\s+2\s+text\b/i.test(text);
  const needsSleepState = /\bsleep\s+after\s+(?:[0-9]+|\$[0-9A-F]+|[A-Za-z_][A-Za-z0-9_]*)\s+seconds?(?:\s+on\s+joypad\s+[12])?/i.test(codeText);
  const needsBackdropShadow =
    /^\s*backdrop\s+/im.test(codeText) ||
    needsSleepState ||
    /\bAMY_VDP_R7_SHADOW\b/i.test(codeText);
  const needsMusic = /\b(play\s+song|stop\s+song|AMY_(PLAY_SONG|UPDATE_MUSIC|STOP_SONG|NEXT_SONG)|AMY_MUSIC_ENABLED|AMY_MUSIC_POINTER|AMY_MUSIC_COUNTER)\b/i.test(text);
  const needsSound =
    needsMusic ||
    /\b(set\s+sound\s+table|play\s+sound|stop\s+sound|mute\s+all|sound\s+runtime|AMY_(SET_SOUND_TABLE|PLAY_SOUND|STOP_SOUND|MUTE_ALL)|AMY_SOUND_ENABLED|AMY_SOUND_AREA_COUNT|AMY_SOUND_TABLE_POINTER)\b/i.test(text);
  const needsSprites =
    /\b(sprite|sprites|AMY_(SET_SPRITES8X8|SET_SPRITES16X16|SET_SPRITES_SIMPLE|SET_SPRITES_DOUBLE|SET_SPRITE_COUNT|SET_SPRITE|HIDE_SPRITE|CLEAR_SPRITES|UPDATE_SPRITES)|AMY_SPRITE_(COUNT|TABLE))\b/i.test(text);
  const needsSpriteFlicker = /^\s*sprites\s+(?:flicker\s+(?:on|off)|stable\s+.+?\s+to\s+.+?)\s*(?:'.*)?$/im.test(codeText);
  const needsControllers =
    /\b(wait\s+no?\s*fire|wait\s+.+?\s+frames?\s+or\s+press|wait\s+key|pause\s+until\s+press|sleep\s+after|choose\s+(?:menu|keypad)|JOYPAD_[12]|KEYPAD_[12])\b/i.test(text) ||
    /\b(joypad|keypad)\s*\(/i.test(text) ||
    /(?:^|\bthen[ \t]+|\belse[ \t]+)[ \t]*poll[ \t]+controllers[ \t]*$/im.test(codeText);
  const usesDynamicJoypadPressed = /\bjoypad\s*\(\s*(?![12]\s*\))[^)]+\)\s*\.\s*(?:up|right|down|left|button[1-4]|fire|action)\s*\.\s*pressed\b/i.test(codeText);
  const usesDynamicJoypadReleased = /\bjoypad\s*\(\s*(?![12]\s*\))[^)]+\)\s*\.\s*(?:up|right|down|left|button[1-4]|fire|action)\s*\.\s*released\b/i.test(codeText);
  const usesJoypadPressed1 =
    usesDynamicJoypadPressed ||
    /\bjoypad\s*\(\s*1\s*\)\s*\.\s*(?:up|right|down|left|button[1-4]|fire|action)\s*\.\s*pressed\b/i.test(codeText);
  const usesJoypadPressed2 =
    /\bjoypad\s*\(\s*2\s*\)\s*\.\s*(?:up|right|down|left|button[1-4]|fire|action)\s*\.\s*pressed\b/i.test(codeText) ||
    usesDynamicJoypadPressed;
  const usesJoypadReleased1 =
    usesDynamicJoypadReleased ||
    /\bjoypad\s*\(\s*1\s*\)\s*\.\s*(?:up|right|down|left|button[1-4]|fire|action)\s*\.\s*released\b/i.test(codeText);
  const usesJoypadReleased2 =
    /\bjoypad\s*\(\s*2\s*\)\s*\.\s*(?:up|right|down|left|button[1-4]|fire|action)\s*\.\s*released\b/i.test(codeText) ||
    usesDynamicJoypadReleased;
  const needsSpinner =
    /\b(spinner|AMY_(ENABLE_SPINNER|DISABLE_SPINNER|RESET_SPINNER1|RESET_SPINNER2|RESET_SPINNERS)|SPINNER_[12])\b/i.test(text);
  const usesVblankHook = sourceDeclaresFrameHook(codeText);
  const usesRawNmi = sourceDeclaresRawNmi(codeText);
  const needsFrameCounter =
    usesTinySound ||
    needsSpriteFlicker ||
    /\bAMY_FRAME_COUNTER\b/i.test(text) ||
    /\bframe\b(?!\s+size)/i.test(codeText);
  const needsVdpStatusShadow =
    usesScreenOnNmi ||
    usesWaitVblank ||
    needsSpriteFlicker ||
    needsTextVdpGuard ||
    /\b(VDP_STATUS|NMI_FLAG)\b/i.test(text) ||
    /\bvdp\.status\b/i.test(text) ||
    /\bif\s+(?:not\s+)?any\s+collision\b/i.test(text);
  const needsNmi =
    needsPcm ||
    usesScreenOnNmi ||
    usesHalt ||
    usesWaitVblank ||
    usesWipeWithHalt ||
    /^\s*(?:reflect|rotate)\s+pattern\b/im.test(codeText) ||
    needsEnlargePattern ||
    needsSound ||
    needsControllers ||
    needsSpinner ||
    needsVdpStatusShadow ||
    needsFrameCounter ||
    usesVblankHook ||
    usesRawNmi ||
    needsVoiceQueue ||
    needs120c;
  let controllerBackend = inferControllerBackendFromSource(codeText);
  if (controllerBackend?.controllerBackend === "bios_cont_scan_compact" &&
      (needsSound || needsSpinner || needsFrameCounter || needsSleepState || needs120c)) {
    controllerBackend = null;
  }
  return {
    needsSound,
    needsPcm,
    needsSampledVoice,
    needsSoundState: /^\s*(?:set\s+screen\s+pages\b|swap\s+screens\b)/im.test(codeText) ||
      /\bAMY_(?:SET_SCREEN_PAGES|SWAP_SCREEN_PAGES|SCREEN_VIEW_POINTER)\b/i.test(codeText),
    needsMusic,
    needsSprites,
    needsSpriteFlicker,
    needsControllers,
    usesJoypadPressed1,
    usesJoypadPressed2,
    usesJoypadReleased1,
    usesJoypadReleased2,
    needsSpinner,
    needsFrameCounter,
    usesVblankHook,
    needsVdpStatusShadow,
    needsVdpGuardPending: needsTextVdpGuard,
    needsTinySound,
    needsExomizer,
    needsUpkr,
    needsVoiceQueue,
    needs120c,
    needsEnlargePattern,
    usesTinySound,
    usesHalt,
    usesWaitVblank,
    usesWipeWithHalt,
    usesTextScreen,
    usesGraphicsMode2Text,
    needsSleepState,
    needsBackdropShadow,
    needsCompleteDefaultAscii,
    soundAreaCount,
    needsNmi,
    ...(controllerBackend || {})
  };
}

export function parseCartridgeDirective(rawText, rawLine, decodeCartridgeTitleBytes) {
  const bytes = [];
  let normalizedLowercase = false;
  const pushAscii = (ch) => bytes.push(ch.toUpperCase().charCodeAt(0) & 0xFF);
  for (let index = 0; index < rawText.length; index += 1) {
    const ch = rawText[index];
    if (ch === "{") {
      const close = rawText.indexOf("}", index + 1);
      if (close < 0) throw new Error(`Unclosed cartridge title escape: ${rawLine}`);
      const token = rawText.slice(index + 1, close).trim().toLowerCase();
      if (token === "tm" || token === "trademark") bytes.push(0x1E, 0x1F);
      else if (token === "c" || token === "copyright") bytes.push(0x1D);
      else throw new Error(`Unsupported cartridge title escape '{${token}}'. Use {c} or {tm}: ${rawLine}`);
      index = close;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code > 0x7E) throw new Error(`Cartridge title only supports ASCII plus {c} and {tm}: ${rawLine}`);
    if (code >= 0x61 && code <= 0x7A) normalizedLowercase = true;
    pushAscii(ch);
  }
  const parts = [];
  let current = [];
  for (const value of bytes) {
    if (value === 0x2F) {
      parts.push(current);
      current = [];
    } else current.push(value);
  }
  parts.push(current);
  if (parts.length !== 3) throw new Error(`Cartridge title must use LINE3/LINE2/YEAR: ${rawLine}`);
  const [line3Bytes, line2Bytes, yearBytes] = parts;
  if (yearBytes.length !== 4 || !yearBytes.every((value) => value >= 0x30 && value <= 0x39)) {
    throw new Error(`Cartridge title year must be exactly 4 digits: ${rawLine}`);
  }
  if (line3Bytes.length > 32 || line2Bytes.length > 32) {
    throw new Error(`Cartridge title lines must be 32 characters or fewer: ${rawLine}`);
  }
  return {
    raw: rawText,
    bytes,
    line3Bytes,
    line2Bytes,
    yearText: String.fromCharCode(...yearBytes),
    displayText: decodeCartridgeTitleBytes(bytes),
    normalizedLowercase
  };
}

export function rewriteImmediateByteTempCoordinateUses(sourceLines, normalizeExpression) {
  const stripComment = (line) => String(line).split("'")[0].trim();
  const tempSetPattern = /^set\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i;
  const buildTempCandidate = (setLine, addLine) => {
    const setMatch = stripComment(setLine).match(tempSetPattern);
    if (!setMatch) return null;
    const tempName = setMatch[1];
    const baseExpr = normalizeExpression(setMatch[2].trim());
    const addMatch = stripComment(addLine).match(new RegExp(`^add\\s+${tempName}\\s+by\\s+(.+)$`, "i"));
    if (!addMatch) return null;
    const deltaExpr = normalizeExpression(addMatch[1].trim());
    if (!baseExpr || !deltaExpr) return null;
    if (new RegExp(`\\b${tempName}\\b`, "i").test(baseExpr) || new RegExp(`\\b${tempName}\\b`, "i").test(deltaExpr)) return null;
    return { tempName, expression: `(${baseExpr} + ${deltaExpr})` };
  };
  const rewriteCoordinateStatement = (statementLine, replacements) => {
    if (typeof statementLine !== "string") return null;
    const tryRewrite = (pattern, rebuild) => {
      const match = statementLine.match(pattern);
      if (!match) return null;
      const xToken = match[2].trim();
      const yToken = match[4].trim();
      const nextX = replacements.get(xToken) || xToken;
      const nextY = replacements.get(yToken) || yToken;
      if (nextX === xToken && nextY === yToken) return null;
      return rebuild(match, nextX, nextY);
    };
    return tryRewrite(/^(put\s+(?:char|tile)\s+.+?\s+at\s+)(.+?)(\s*,\s*)(.+)$/i, (match, xToken, yToken) => `${match[1]}${xToken}${match[3]}${yToken}`)
      || tryRewrite(/^(put\s+chars\s+[A-Za-z_][A-Za-z0-9_]*\s+at\s+)(.+?)(\s*,\s*)(.+?)(\s+count\s+.+)$/i, (match, xToken, yToken) => `${match[1]}${xToken}${match[3]}${yToken}${match[5]}`)
      || tryRewrite(/^(put\s+at\s+)(.+?)(\s*,\s*)(.+?)(\s+[A-Za-z_][A-Za-z0-9_]*\s+count\s+.+)$/i, (match, xToken, yToken) => `${match[1]}${xToken}${match[3]}${yToken}${match[5]}`)
      || tryRewrite(/^(fill\s+at\s+)(.+?)(\s*,\s*)(.+?)(\s+.+?\s+count\s+.+)$/i, (match, xToken, yToken) => `${match[1]}${xToken}${match[3]}${yToken}${match[5]}`)
      || tryRewrite(/^(get\s+(?:char|tile)\s+at\s+)(.+?)(\s*,\s*)(.+?)(\s+into\s+.+)$/i, (match, xToken, yToken) => `${match[1]}${xToken}${match[3]}${yToken}${match[5]}`)
      || tryRewrite(/^(print\s+.+?\s+at\s+)(.+?)(\s*,\s*)(.+)$/i, (match, xToken, yToken) => `${match[1]}${xToken}${match[3]}${yToken}`);
  };
  const rewritten = [];
  for (let index = 0; index < sourceLines.length; index += 1) {
    const firstCandidate = buildTempCandidate(sourceLines[index], sourceLines[index + 1]);
    if (!firstCandidate) {
      rewritten.push(sourceLines[index]);
      continue;
    }
    const replacements = new Map([[firstCandidate.tempName, firstCandidate.expression]]);
    let nextIndex = index + 2;
    const secondCandidate = buildTempCandidate(sourceLines[nextIndex], sourceLines[nextIndex + 1]);
    if (secondCandidate && !replacements.has(secondCandidate.tempName)) {
      replacements.set(secondCandidate.tempName, secondCandidate.expression);
      nextIndex += 2;
    }
    const rewrittenStatement = rewriteCoordinateStatement(sourceLines[nextIndex], replacements);
    if (!rewrittenStatement) {
      rewritten.push(sourceLines[index]);
      continue;
    }
    rewritten.push(rewrittenStatement);
    index = nextIndex;
  }
  return rewritten;
}

function tokenizeExpression(expr, normalizeExpression) {
  const source = normalizeExpression(String(expr).trim());
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const ch = source[index];
    if (/\s/.test(ch)) { index++; continue; }
    const twoChar = source.slice(index, index + 2);
    if (twoChar === "<<" || twoChar === ">>") {
      tokens.push({ type: twoChar, value: twoChar });
      index += 2;
      continue;
    }
    if ("()+-*/%,[]&|^~.".includes(ch)) {
      tokens.push({ type: ch, value: ch });
      index++;
      continue;
    }
    if (ch === "$") {
      let end = index + 1;
      while (end < source.length && /[0-9A-Fa-f]/.test(source[end])) end++;
      if (end === index + 1) return null;
      tokens.push({ type: "number", value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = index + 1;
      while (end < source.length && /[0-9]/.test(source[end])) end++;
      if (source[end] === "." && /[0-9]/.test(source[end + 1] || "")) {
        end++;
        while (end < source.length && /[0-9]/.test(source[end])) end++;
      }
      tokens.push({ type: "number", value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = index + 1;
      while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end++;
      tokens.push({ type: "identifier", value: source.slice(index, end) });
      index = end;
      continue;
    }
    return null;
  }
  return tokens;
}

export function parseExpressionAst(expr, normalizeExpression) {
  const tokens = tokenizeExpression(expr, normalizeExpression);
  if (!tokens) return null;
  let index = 0;
  function peek(offset = 0) { return tokens[index + offset] || null; }
  function consume(type = null) {
    const token = peek();
    if (!token) return null;
    if (type && token.type !== type) return null;
    index++;
    return token;
  }
  function parseCallArguments() {
    const args = [];
    if (peek()?.type !== ")") {
      while (true) {
        const arg = parseBitwiseOr();
        if (!arg) return null;
        args.push(arg);
        if (peek()?.type === ",") { consume(","); continue; }
        break;
      }
    }
    return args;
  }
  function parsePrimary() {
    const token = peek();
    if (!token) return null;
    if (token.type === "number") { consume(); return { kind: "number", value: token.value }; }
    let node = null;
    if (token.type === "identifier") {
      consume();
      node = { kind: "identifier", name: token.value };
    } else if (token.type === "(") {
      consume("(");
      node = parseBitwiseOr();
      if (!node || !consume(")")) return null;
    } else return null;
    while (true) {
      if (node.kind === "identifier" && peek()?.type === "(") {
        consume("(");
        const args = parseCallArguments();
        if (!args) return null;
        if (!consume(")")) return null;
        node = { kind: "call", name: token.value, args };
        continue;
      }
      if (peek()?.type === "[") {
        consume("[");
        const subscript = parseBitwiseOr();
        if (!subscript || !consume("]")) return null;
        node = node.kind === "identifier"
          ? { kind: "index", name: node.name, index: subscript }
          : { kind: "subscript", object: node, index: subscript };
        continue;
      }
      if (peek()?.type === ".") {
        consume(".");
        const property = consume("identifier");
        if (!property) return null;
        node = { kind: "member", object: node, property: property.value };
        continue;
      }
      break;
    }
    return node;
  }
  function parseUnary() {
    const token = peek();
    if (token?.type === "identifier"
        && /^(?:highbyte|lowbyte)$/i.test(String(token.value || ""))
        && peek(1)?.type !== "(") {
      consume();
      const operand = parseUnary();
      if (!operand) return null;
      return { kind: "call", name: token.value, args: [operand] };
    }
    if (token && (token.type === "+" || token.type === "-" || token.type === "~")) {
      consume();
      const operand = parseUnary();
      if (!operand) return null;
      return { kind: "unary", op: token.type, expr: operand };
    }
    return parsePrimary();
  }
  function parseMultiplicative() {
    let node = parseUnary();
    if (!node) return null;
    while (true) {
      const token = peek();
      const isModKeyword = token && token.type === "identifier" && String(token.value || "").toLowerCase() === "mod";
      if (!token || (token.type !== "*" && token.type !== "/" && token.type !== "%" && !isModKeyword)) break;
      consume();
      const right = parseUnary();
      if (!right) return null;
      node = { kind: "binary", op: isModKeyword ? "%" : token.type, left: node, right };
    }
    return node;
  }
  function parseAdditive() {
    let node = parseMultiplicative();
    if (!node) return null;
    while (true) {
      const token = peek();
      if (!token || (token.type !== "+" && token.type !== "-")) break;
      consume();
      const right = parseMultiplicative();
      if (!right) return null;
      node = { kind: "binary", op: token.type, left: node, right };
    }
    return node;
  }
  function parseShift() {
    let node = parseAdditive();
    if (!node) return null;
    while (true) {
      const token = peek();
      if (!token || (token.type !== "<<" && token.type !== ">>")) break;
      consume();
      const right = parseAdditive();
      if (!right) return null;
      node = { kind: "binary", op: token.type, left: node, right };
    }
    return node;
  }
  function parseBitwiseAnd() {
    let node = parseShift();
    if (!node) return null;
    while (true) {
      const token = peek();
      if (!token || token.type !== "&") break;
      consume();
      const right = parseShift();
      if (!right) return null;
      node = { kind: "binary", op: token.type, left: node, right };
    }
    return node;
  }
  function parseBitwiseXor() {
    let node = parseBitwiseAnd();
    if (!node) return null;
    while (true) {
      const token = peek();
      if (!token || token.type !== "^") break;
      consume();
      const right = parseBitwiseAnd();
      if (!right) return null;
      node = { kind: "binary", op: token.type, left: node, right };
    }
    return node;
  }
  function parseBitwiseOr() {
    let node = parseBitwiseXor();
    if (!node) return null;
    while (true) {
      const token = peek();
      if (!token || token.type !== "|") break;
      consume();
      const right = parseBitwiseXor();
      if (!right) return null;
      node = { kind: "binary", op: token.type, left: node, right };
    }
    return node;
  }
  const ast = parseBitwiseOr();
  if (!ast || index !== tokens.length) return null;
  return ast;
}

export function renderExpressionAst(node) {
  if (!node) return "";
  if (node.kind === "number") return node.value;
  if (node.kind === "identifier") return node.name;
  if (node.kind === "call") return `${node.name}(${node.args.map(renderExpressionAst).join(", ")})`;
  if (node.kind === "index") return `${node.name}[${renderExpressionAst(node.index)}]`;
  if (node.kind === "subscript") return `${renderExpressionAst(node.object)}[${renderExpressionAst(node.index)}]`;
  if (node.kind === "member") return `${renderExpressionAst(node.object)}.${node.property}`;
  if (node.kind === "unary") return `${node.op}${renderExpressionAst(node.expr)}`;
  if (node.kind === "binary") return `(${renderExpressionAst(node.left)} ${node.op} ${renderExpressionAst(node.right)})`;
  return "";
}
