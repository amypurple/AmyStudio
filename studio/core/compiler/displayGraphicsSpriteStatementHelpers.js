import { checkDisplayGraphicsDeprecation } from "./deprecations.js";
import { emitLoadRoutineByteInputsFromTokens } from "./routineRegisterLoadHelpers.js";

export function handleDisplayGraphicsSpriteStatement({
  line,
  rawLine,
  preferScreenOnNoNmi,
  currentGraphicsMode,
  emitLoadInt8Into,
  emitLoadInt8ValueInto,
  emitLoadInt8ValueIntoPreserving,
  tryEvaluateConstantExpression,
  formatHex16,
  makeGeneratedLabel,
  usesSpriteFlicker = false,
  clsModeAmbiguous = false,
  supportsNmi = true,
  supportsColecoBios = true,
  needsCompleteDefaultAscii = false,
  preserveIndexRegisters = false
}) {
  const _dep = checkDisplayGraphicsDeprecation(line, rawLine);
  if (_dep.handled) return _dep;
  const automaticAsciiRoutine = supportsColecoBios && needsCompleteDefaultAscii
    ? "AMY_LOAD_DEFAULT_ASCII"
    : "LOAD_ASCII";
  const explicitAsciiRoutine = supportsColecoBios ? "AMY_LOAD_DEFAULT_ASCII" : "LOAD_ASCII";
  const guardIndexRegisters = (lines) => preserveIndexRegisters && supportsColecoBios
    ? ["    push ix", "    push iy", ...lines, "    pop iy", "    pop ix"]
    : lines;

  if (/^120\s+colors\s+on$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_120C_ON"] };
  }

  if (/^120\s+colors\s+off$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_120C_OFF"] };
  }

  if (/^show\s+coleco\s+options$/i.test(line)) {
    if (!supportsColecoBios) {
      return {
        ok: false,
        handled: true,
        log: `show coleco options requires an OS7-compatible target: ${rawLine}`
      };
    }
    return {
      ok: true,
      handled: true,
      lines: ["    call $1F7C", "    call AMY_SCREEN_ON_NMI"]
    };
  }

  if (/^screen\s+off(\s+no\s+nmi)?$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SCREEN_OFF_NO_NMI"] };
  }

  if (/^display\s+off(?:\s+quiet)?$/i.test(line)) {
    const quiet = /\s+quiet$/i.test(line);
    return {
      ok: true,
      handled: true,
      lines: [
        ...(quiet ? ["    call AMY_MUTE_ALL"] : []),
        "    ld a,(VDP_R1_SHADOW)", "    and $BF", "    ld (VDP_R1_SHADOW),a", "    ld c,a", "    ld b,1", "    call AMY_VDP_WRITE_REG"
      ]
    };
  }

  if (/^display\s+on$/i.test(line)) {
    return {
      ok: true,
      handled: true,
      lines: ["    ld a,(VDP_R1_SHADOW)", "    or $40", "    ld (VDP_R1_SHADOW),a", "    ld c,a", "    ld b,1", "    call AMY_VDP_WRITE_REG"]
    };
  }

  if (/^picture\s+screen$/i.test(line)) {
    return { ok: true, handled: true, lines: guardIndexRegisters(["    call AMY_SET_BITMAP_GRAPHICS_MODE"]) };
  }

  const bitmapScreen = line.match(/^bitmap\s+screen(?:\s+color\s+([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?|\$[0-9A-Fa-f]+|[0-9]+))?$/i);
  if (bitmapScreen) {
    const loadColor = emitLoadInt8Into("a", bitmapScreen[1] || "$F0");
    if (!loadColor) {
      return { ok: false, handled: true, log: `bitmap screen color requires a byte literal or variable: ${rawLine}` };
    }
    return { ok: true, handled: true, lines: guardIndexRegisters([...loadColor, "    call AMY_SET_GRAPHICS_MODE1_BITMAP"]) };
  }

  if (/^graphics\s+mode\s+1\s+text$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SET_GRAPHICS_MODE1_TEXT"] };
  }

  if (/^mode\s+2\s+screen$/i.test(line)) {
    return { ok: true, handled: true, lines: guardIndexRegisters(["    call AMY_SET_GRAPHICS_MODE2_RAW"]) };
  }

  if (/^tile\s+screen(?:\s+shared)?$/i.test(line)) {
    const sharedPatterns = /\bshared$/i.test(line);
    if (sharedPatterns && !supportsColecoBios) {
      return { ok: false, handled: true, log: `tile screen shared requires an OS7-compatible target: ${rawLine}` };
    }
    return {
      ok: true,
      handled: true,
      lines: guardIndexRegisters([
        "    call AMY_SET_GRAPHICS_MODE2_TEXT",
        `    call ${automaticAsciiRoutine}`,
        ...(sharedPatterns
          ? ["    ld bc,$0400", "    call WRITE_REGISTER"]
          : ["    call AMY_DUPLICATE_PATTERN_THIRDS"]),
        "    ld hl,VRAM_COLOR",
        "    ld de,$0800",
        "    ld a,$F0",
        "    call FILL_VRAM",
        "    ld hl,(VDP_NAME_SHADOW)",
        "    ld de,$0300",
        "    ld a,$20",
        "    call FILL_VRAM"
      ])
    };
  }

  if (/^multicolor\s+screen$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SET_GRAPHICS_MODE3_MULTICOLOR"] };
  }

  if (/^text\s+40\s+screen$/i.test(line)) {
    return {
      ok: false,
      handled: true,
      log: `text 40 screen is reserved until Amy text I/O supports 40-column address math; use text screen for 32-column text: ${rawLine}`
    };
  }

  if (/^text\s+screen$/i.test(line)) {
    return {
      ok: true,
      handled: true,
      lines: guardIndexRegisters([
        "    call AMY_SET_GRAPHICS_MODE1_TEXT",
        `    call ${automaticAsciiRoutine}`,
        "    ld a,$F0",
        "    ld hl,VRAM_COLOR",
        "    ld de,$0020",
        "    call FILL_VRAM"
      ])
    };
  }

  if (/^screen\s+on\s+no\s+nmi$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SCREEN_ON_NO_NMI"] };
  }

  if (/^screen\s+on$/i.test(line)) {
    if (!supportsNmi) {
      return {
        ok: false,
        handled: true,
        log: `screen on requires an OS7 or EOS NMI backend: ${rawLine}`
      };
    }
    return { ok: true, handled: true, lines: ["    call AMY_SCREEN_ON_NMI"] };
  }

  const setSpritePatternTable = line.match(/^set\s+sprite\s+pattern\s+table\s+vram\.(pattern|spr_pat)$/i);
  if (setSpritePatternTable) {
    const registerValue = setSpritePatternTable[1].toLowerCase() === "pattern" ? "$0600" : "$0607";
    return { ok: true, handled: true, lines: [`    ld bc,${registerValue}`, "    call AMY_VDP_WRITE_REG"] };
  }

  if (/^nmi\s+off$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_DISABLE_NMI"] };
  }

  if (/^nmi\s+on$/i.test(line)) {
    if (!supportsNmi) {
      return {
        ok: false,
        handled: true,
        log: `nmi on requires an OS7 or EOS NMI backend: ${rawLine}`
      };
    }
    return { ok: true, handled: true, lines: ["    call AMY_ENABLE_NMI"] };
  }

  const cls = line.match(/^cls(?:\s+with\s+(.+))?$/i);
  if (cls) {
    if (cls[1]) {
      const loadTile = emitLoadInt8ValueInto("a", cls[1]);
      if (!loadTile) return { ok: false, handled: true, log: `cls with requires a byte-sized tile value: ${rawLine}` };
      return {
        ok: true, handled: true,
        lines: ["    ld hl,(VDP_NAME_SHADOW)", "    ld de,$0300", ...loadTile, "    call FILL_VRAM"]
      };
    }
    if (clsModeAmbiguous) {
      return {
        ok: false,
        handled: true,
        log: `cls is reached from incompatible or unproven screen modes; use cls with Tile or separate the mode-specific routine: ${rawLine}`
      };
    }
    if (currentGraphicsMode === "multicolor") {
      return {
        ok: true, handled: true,
        lines: ["    ld hl,VRAM_PATTERN", "    ld de,$0600", "    xor a", "    call FILL_VRAM"]
      };
    }
    if (currentGraphicsMode === "mode2_bitmap") {
      return {
        ok: true, handled: true,
        lines: [
          "    ld hl,VRAM_PATTERN", "    ld de,$1800", "    xor a", "    call FILL_VRAM",
          "    ld hl,VRAM_COLOR", "    ld de,$1800", "    ld a,$F0", "    call FILL_VRAM"
        ]
      };
    }
    if (currentGraphicsMode === "mode1_bitmap") {
      return {
        ok: true, handled: true,
        lines: [
          "    ld hl,VRAM_PATTERN", "    ld de,$1800", "    xor a", "    call FILL_VRAM",
          "    ld hl,VRAM_COLOR", "    ld de,$1800", "    ld a,$F0", "    call FILL_VRAM"
        ]
      };
    }
    if (currentGraphicsMode === "mode2_tiles") {
      return {
        ok: true, handled: true,
        lines: ["    ld hl,(VDP_NAME_SHADOW)", "    ld de,$0300", "    xor a", "    call FILL_VRAM"]
      };
    }
    return {
      ok: true, handled: true,
      lines: ["    ld hl,(VDP_NAME_SHADOW)", "    ld de,$0300", "    ld a,$20", "    call FILL_VRAM"]
    };
  }

  const loadDefaultAscii = line.match(/^load\s+default\s+ascii(?:\s+(normal|bold|italic|bold\s+italic|italic\s+bold))?$/i);
  if (loadDefaultAscii) {
    const style = (loadDefaultAscii[1] || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (!style) {
      return { ok: true, handled: true, lines: guardIndexRegisters([`    call ${explicitAsciiRoutine}`]) };
    }
    const styleFlags = style === "normal" ? "$00"
      : style === "italic" ? "$01"
      : style === "bold" ? "$02"
      : "$03";
    return { ok: true, handled: true, lines: [`    ld a,${styleFlags}`, "    call AMY_LOAD_DEFAULT_ASCII_STYLE"] };
  }

  const fillMode2TextColor = line.match(/^fill\s+mode\s+2\s+text\s+color\s+with\s+(.+)$/i);
  if (fillMode2TextColor) {
    const loadColor = emitLoadInt8ValueInto("a", fillMode2TextColor[1]);
    if (!loadColor) return { ok: false, handled: true, log: `Mode 2 text color must be a u8 value: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadColor, "    call AMY_FILL_MODE2_TEXT_COLOR"] };
  }

  const fillMode2TextColorFull = line.match(/^fill\s+full\s+mode\s+2\s+text\s+color\s+with\s+(.+)$/i);
  if (fillMode2TextColorFull) {
    const loadColor = emitLoadInt8ValueInto("a", fillMode2TextColorFull[1]);
    if (!loadColor) return { ok: false, handled: true, log: `Full Mode 2 text color must be a u8 value: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadColor, "    call AMY_FILL_MODE2_TEXT_COLOR_FULL"] };
  }

  if (/^duplicate\s+mode\s*2\s+patterns$/i.test(line)
    || /^duplicate\s+mode\s*2\s+pattern\s+thirds$/i.test(line)
    || /^duplicate\s+mode\s+2\s+text\s+patterns$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_DUPLICATE_PATTERN_THIRDS"] };
  }

  if (/^duplicate\s+mode\s*2\s+colors$/i.test(line)
    || /^duplicate\s+mode\s*2\s+color\s+thirds$/i.test(line)
    || /^duplicate\s+mode\s*2\s+text\s+colors$/i.test(line)
    || /^duplicate\s+mode\s*2\s+text\s+color\s+thirds$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_DUPLICATE_COLOR_THIRDS"] };
  }

  if (/^sprites\s+8x8$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SET_SPRITES8X8"] };
  }
  if (/^sprites\s+16x16$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SET_SPRITES16X16"] };
  }
  if (/^sprites\s+simple$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SET_SPRITES_SIMPLE"] };
  }
  if (/^sprites\s+double$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SET_SPRITES_DOUBLE"] };
  }
  if (/^sprites\s+flicker\s+on$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SPRITE_FLICKER_ON"] };
  }
  if (/^sprites\s+flicker\s+off$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_SPRITE_FLICKER_OFF"] };
  }
  if (/^sprites\s+stable\s+.+?\s+to\s+.+$/i.test(line)) {
    return { ok: true, handled: true, lines: [] };
  }

  const setSpriteCount = line.match(/^set\s+sprite\s+count\s+(?:to\s+)?(.+)$/i);
  if (setSpriteCount) {
    const loadCount = emitLoadInt8ValueInto("a", setSpriteCount[1]);
    if (!loadCount) return { ok: false, handled: true, log: `Sprite count must be a byte value: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadCount, "    ld (AMY_SPRITE_COUNT),a"] };
  }

  if (/^clear\s+sprites$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_CLEAR_SPRITES"] };
  }
  const clearSpritesRange = line.match(/^clear\s+sprites\s+from\s+(.+?)\s+count\s+(.+)$/i);
  if (clearSpritesRange) {
    const firstValue = tryEvaluateConstantExpression(clearSpritesRange[1]);
    const countValue = tryEvaluateConstantExpression(clearSpritesRange[2]);
    if (!Number.isInteger(firstValue) || !Number.isInteger(countValue)) {
      return { ok: false, handled: true, log: `clear sprites from/count currently requires constant sprite range values: ${rawLine}` };
    }
    if (firstValue < 0 || countValue < 0 || firstValue > 32 || firstValue + countValue > 32) {
      return { ok: false, handled: true, log: `clear sprites range must stay within sprite entries 0..31: ${rawLine}` };
    }
    const lines = [];
    for (let index = firstValue; index < firstValue + countValue; index += 1) {
      lines.push(`    ld a,${index}`);
      lines.push("    call AMY_HIDE_SPRITE");
    }
    return { ok: true, handled: true, lines };
  }
  if (/^update\s+sprites$/i.test(line)) {
    return { ok: true, handled: true, lines: [`    call ${usesSpriteFlicker ? "AMY_UPDATE_SPRITES_FLICKER" : "AMY_UPDATE_SPRITES"}`] };
  }
  const updateSpritesRange = line.match(/^update\s+sprites\s+from\s+(.+?)\s+count\s+(.+)$/i);
  if (updateSpritesRange) {
    const firstValue = tryEvaluateConstantExpression(updateSpritesRange[1]);
    const countValue = tryEvaluateConstantExpression(updateSpritesRange[2]);
    if (!Number.isInteger(firstValue) || !Number.isInteger(countValue)) {
      return { ok: false, handled: true, log: `update sprites from/count currently requires constant sprite range values: ${rawLine}` };
    }
    if (firstValue < 0 || countValue < 0 || firstValue > 32 || firstValue + countValue > 32) {
      return { ok: false, handled: true, log: `update sprites range must stay within sprite entries 0..31: ${rawLine}` };
    }
    return {
      ok: true,
      handled: true,
      lines: [
        `    ld hl,AMY_SPRITE_TABLE+${firstValue * 4}`,
        `    ld de,${formatHex16(0x1B00 + firstValue * 4)}`,
        `    ld a,${countValue}`,
        "    call AMY_UPDATE_SPRITES_PARTIAL"
      ]
    };
  }

  const setSpritesByteField = line.match(/^set\s+sprites\s+(.+?)\s+(y|x|pattern|color)\s+to\s+(.+)$/i);
  if (setSpritesByteField) {
    const indexes = setSpritesByteField[1].split(",").map((part) => tryEvaluateConstantExpression(part.trim()));
    const fieldName = setSpritesByteField[2].toLowerCase();
    const fieldOffset = { y: 0, x: 1, pattern: 2, color: 3 }[fieldName];
    const loadValue = emitLoadInt8ValueInto("a", setSpritesByteField[3]);
    if (!indexes.length || indexes.some((value) => !Number.isInteger(value) || value < 0 || value > 31) || !loadValue) {
      return { ok: false, handled: true, log: `set sprites ${fieldName} requires constant sprite indexes 0..31 and a byte value: ${rawLine}` };
    }
    return {
      ok: true,
      handled: true,
      lines: [
        ...loadValue,
        ...indexes.map((indexValue) => `    ld (AMY_SPRITE_TABLE+${indexValue * 4 + fieldOffset}),a`)
      ]
    };
  }
  const setSpriteByteField = line.match(/^set\s+sprite\s+(.+?)\s+(y|x|pattern|color)\s+to\s+(.+)$/i);
  if (setSpriteByteField) {
    const indexToken = setSpriteByteField[1].trim();
    const indexValue = tryEvaluateConstantExpression(indexToken);
    const fieldName = setSpriteByteField[2].toLowerCase();
    const fieldOffset = { y: 0, x: 1, pattern: 2, color: 3 }[fieldName];
    const loadValue = emitLoadInt8ValueInto("a", setSpriteByteField[3]);
    if (Number.isInteger(indexValue)) {
      if (indexValue < 0 || indexValue > 31 || !loadValue) {
        return { ok: false, handled: true, log: `set sprite ${fieldName} requires a sprite index 0..31 and byte value: ${rawLine}` };
      }
      return { ok: true, handled: true, lines: [...loadValue, `    ld (AMY_SPRITE_TABLE+${indexValue * 4 + fieldOffset}),a`] };
    }
    const loadIndex = emitLoadInt8ValueInto("a", indexToken);
    if (!loadIndex || !loadValue) {
      return { ok: false, handled: true, log: `set sprite ${fieldName} requires a byte-sized sprite index and byte value: ${rawLine}` };
    }
    return {
      ok: true,
      handled: true,
      lines: [
        ...loadIndex,
        "    ld l,a",
        "    ld h,0",
        "    add hl,hl",
        "    add hl,hl",
        `    ld de,AMY_SPRITE_TABLE+${fieldOffset}`,
        "    add hl,de",
        "    push hl",
        ...loadValue,
        "    pop hl",
        "    ld (hl),a"
      ]
    };
  }

  const setSpritePatternBit = line.match(/^set\s+sprite\s+(.+?)\s+pattern\s+bit\s+(.+?)\s+(on|off)$/i);
  if (setSpritePatternBit) {
    const indexValue = tryEvaluateConstantExpression(setSpritePatternBit[1]);
    const bitValue = tryEvaluateConstantExpression(setSpritePatternBit[2]);
    if (!Number.isInteger(indexValue) || indexValue < 0 || indexValue > 31 || !Number.isInteger(bitValue) || bitValue < 0 || bitValue > 7) {
      return { ok: false, handled: true, log: `set sprite pattern bit requires constant sprite index 0..31 and bit 0..7: ${rawLine}` };
    }
    const mask = 1 << bitValue;
    const on = setSpritePatternBit[3].toLowerCase() === "on";
    return {
      ok: true,
      handled: true,
      lines: [
        `    ld a,(AMY_SPRITE_TABLE+${indexValue * 4 + 2})`,
        on ? `    or $${mask.toString(16).toUpperCase().padStart(2, "0")}` : `    and $${(0xFF ^ mask).toString(16).toUpperCase().padStart(2, "0")}`,
        `    ld (AMY_SPRITE_TABLE+${indexValue * 4 + 2}),a`
      ]
    };
  }

  const toggleSpritePatternBit = line.match(/^toggle\s+sprite\s+(.+?)\s+pattern\s+bit\s+(.+)$/i);
  if (toggleSpritePatternBit) {
    const indexValue = tryEvaluateConstantExpression(toggleSpritePatternBit[1]);
    const bitValue = tryEvaluateConstantExpression(toggleSpritePatternBit[2]);
    if (!Number.isInteger(indexValue) || indexValue < 0 || indexValue > 31 || !Number.isInteger(bitValue) || bitValue < 0 || bitValue > 7) {
      return { ok: false, handled: true, log: `toggle sprite pattern bit requires constant sprite index 0..31 and bit 0..7: ${rawLine}` };
    }
    const mask = 1 << bitValue;
    return {
      ok: true,
      handled: true,
      lines: [
        `    ld a,(AMY_SPRITE_TABLE+${indexValue * 4 + 2})`,
        `    xor $${mask.toString(16).toUpperCase().padStart(2, "0")}`,
        `    ld (AMY_SPRITE_TABLE+${indexValue * 4 + 2}),a`
      ]
    };
  }

  const moveSpriteTowardTile = line.match(/^move\s+sprite\s+(.+?)\s+toward\s+tile\s+(.+?)\s*,\s*(.+?)\s+step\s+(.+?)\s+wait\s+(.+?)\s+frames?(?:\s+animate\s+pattern\s+xor\s+(.+))?$/i);
  if (moveSpriteTowardTile) {
    const indexValue = tryEvaluateConstantExpression(moveSpriteTowardTile[1]);
    const stepValue = tryEvaluateConstantExpression(moveSpriteTowardTile[4]);
    const waitValue = tryEvaluateConstantExpression(moveSpriteTowardTile[5]);
    const animateValue = moveSpriteTowardTile[6] ? tryEvaluateConstantExpression(moveSpriteTowardTile[6]) : null;
    const loadTargetX = emitLoadInt8ValueInto("a", `(${moveSpriteTowardTile[2]}) << 3`);
    const loadTargetY = emitLoadInt8ValueInto("a", `((${moveSpriteTowardTile[3]}) << 3) - 1`);
    if (!Number.isInteger(indexValue) || indexValue < 0 || indexValue > 31
      || !Number.isInteger(stepValue) || stepValue <= 0 || stepValue > 8 || 8 % stepValue !== 0
      || !Number.isInteger(waitValue) || waitValue < 0 || waitValue > 255
      || (moveSpriteTowardTile[6] && (!Number.isInteger(animateValue) || animateValue < 0 || animateValue > 255))
      || !loadTargetX || !loadTargetY) {
      return {
        ok: false,
        handled: true,
        log: `move sprite toward tile requires constant sprite index, step divisor of 8, byte wait, optional byte xor mask, and byte tile coordinates: ${rawLine}`
      };
    }
    const loop = makeGeneratedLabel("SpriteMoveLoop");
    const checkY = makeGeneratedLabel("SpriteMoveCheckY");
    const incX = makeGeneratedLabel("SpriteMoveIncX");
    const stepDone = makeGeneratedLabel("SpriteMoveStepDone");
    const incY = makeGeneratedLabel("SpriteMoveIncY");
    const done = makeGeneratedLabel("SpriteMoveDone");
    const waitLoop = makeGeneratedLabel("SpriteMoveWait");
    const base = indexValue * 4;
    return {
      ok: true,
      handled: true,
      lines: [
        `${loop}:`,
        `    ld a,(AMY_SPRITE_TABLE+${base + 1})`,
        "    ld b,a",
        ...loadTargetX,
        "    cp b",
        `    jr z,${checkY}`,
        `    jr nc,${incX}`,
        `    ld a,(AMY_SPRITE_TABLE+${base + 1})`,
        `    sub ${stepValue}`,
        `    ld (AMY_SPRITE_TABLE+${base + 1}),a`,
        `    jr ${checkY}`,
        `${incX}:`,
        `    ld a,(AMY_SPRITE_TABLE+${base + 1})`,
        `    add a,${stepValue}`,
        `    ld (AMY_SPRITE_TABLE+${base + 1}),a`,
        `${checkY}:`,
        `    ld a,(AMY_SPRITE_TABLE+${base})`,
        "    ld b,a",
        ...loadTargetY,
        "    cp b",
        `    jr z,${stepDone}`,
        `    jr nc,${incY}`,
        `    ld a,(AMY_SPRITE_TABLE+${base})`,
        `    sub ${stepValue}`,
        `    ld (AMY_SPRITE_TABLE+${base}),a`,
        `    jr ${stepDone}`,
        `${incY}:`,
        `    ld a,(AMY_SPRITE_TABLE+${base})`,
        `    add a,${stepValue}`,
        `    ld (AMY_SPRITE_TABLE+${base}),a`,
        `${stepDone}:`,
        ...(waitValue > 0 ? [
          `    ld b,${waitValue}`,
          `${waitLoop}:`,
          "    halt",
          `    djnz ${waitLoop}`
        ] : []),
        ...(moveSpriteTowardTile[6] ? [
          `    ld a,(AMY_SPRITE_TABLE+${base + 2})`,
          `    xor $${animateValue.toString(16).toUpperCase().padStart(2, "0")}`,
          `    ld (AMY_SPRITE_TABLE+${base + 2}),a`
        ] : []),
        "    call AMY_UPDATE_SPRITES",
        `    ld a,(AMY_SPRITE_TABLE+${base + 1})`,
        "    ld b,a",
        ...loadTargetX,
        "    cp b",
        `    jr nz,${loop}`,
        `    ld a,(AMY_SPRITE_TABLE+${base})`,
        "    ld b,a",
        ...loadTargetY,
        "    cp b",
        `    jr nz,${loop}`,
        `${done}:`
      ]
    };
  }

  const setSpriteTile = line.match(/^set\s+sprite\s+(.+?)\s+tile\s+(.+?)\s*,\s*(.+?)\s+pattern\s+(.+?)\s+color\s+(.+?)(?:\s+offset\s+(.+?)\s*,\s*(.+))?$/i);
  if (setSpriteTile) {
    const offsetX = setSpriteTile[6] ? setSpriteTile[6].trim() : "0";
    const offsetY = setSpriteTile[7] ? setSpriteTile[7].trim() : "0";
    const xExpr = offsetX === "0" ? `(${setSpriteTile[2]}) << 3` : `((${setSpriteTile[2]}) << 3) + (${offsetX})`;
    const yExpr = offsetY === "0" ? `((${setSpriteTile[3]}) << 3) - 1` : `(((${setSpriteTile[3]}) << 3) - 1) + (${offsetY})`;
    const loadSprite = emitLoadRoutineByteInputsFromTokens({
      routineName: "AMY_SET_SPRITE",
      values: { e: setSpriteTile[5], d: setSpriteTile[4], c: xExpr, b: yExpr, a: setSpriteTile[1] },
      emitLoadInt8Into,
      emitLoadInt8ValueInto,
      emitLoadInt8ValueIntoPreserving
    });
    if (!loadSprite) {
      return { ok: false, handled: true, log: `set sprite tile requires byte-sized index/tile coordinates/pattern/color: ${rawLine}` };
    }
    return { ok: true, handled: true, lines: [...loadSprite, "    call AMY_SET_SPRITE"] };
  }

  const setSprite = line.match(/^set\s+sprite\s+(.+?)\s+to\s+(.+?)\s*,\s*(.+?)\s*,\s*(.+?)\s*,\s*(.+?)$/i);
  if (setSprite) {
    const indexValue = tryEvaluateConstantExpression(setSprite[1]);
    if (Number.isInteger(indexValue) && (indexValue < 0 || indexValue > 31)) {
      return { ok: false, handled: true, log: `set sprite index must be between 0 and 31: ${rawLine}` };
    }
    const yValue = tryEvaluateConstantExpression(setSprite[2]);
    const xValue = tryEvaluateConstantExpression(setSprite[3]);
    const patternValue = tryEvaluateConstantExpression(setSprite[4]);
    const colorValue = tryEvaluateConstantExpression(setSprite[5]);
    const allSpriteConstants = [indexValue, yValue, xValue, patternValue, colorValue]
      .every((value) => Number.isInteger(value) && value >= 0 && value <= 0xFF);
    if (allSpriteConstants) {
      return {
        ok: true,
        handled: true,
        lines: [
          `    ld bc,${formatHex16(((yValue & 0xFF) << 8) | (xValue & 0xFF))}`,
          `    ld de,${formatHex16(((patternValue & 0xFF) << 8) | (colorValue & 0xFF))}`,
          ...emitLoadInt8ValueInto("a", setSprite[1]),
          "    call AMY_SET_SPRITE"
        ]
      };
    }
    const loadSprite = emitLoadRoutineByteInputsFromTokens({
      routineName: "AMY_SET_SPRITE",
      values: { e: setSprite[5], d: setSprite[4], c: setSprite[3], b: setSprite[2], a: setSprite[1] },
      emitLoadInt8Into,
      emitLoadInt8ValueInto,
      emitLoadInt8ValueIntoPreserving
    });
    if (!loadSprite) {
      return { ok: false, handled: true, log: `set sprite requires byte-sized index/values or constant expressions: ${rawLine}` };
    }
    return { ok: true, handled: true, lines: [...loadSprite, "    call AMY_SET_SPRITE"] };
  }

  const hideSprite = line.match(/^hide\s+sprite\s+(.+)$/i);
  if (hideSprite) {
    const loadIndex = emitLoadInt8ValueInto("a", hideSprite[1]);
    if (!loadIndex) {
      return { ok: false, handled: true, log: `hide sprite requires a byte-sized index: ${rawLine}` };
    }
    return { ok: true, handled: true, lines: [...loadIndex, "    call AMY_HIDE_SPRITE"] };
  }

  return { handled: false };
}
