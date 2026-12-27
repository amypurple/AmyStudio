import { alexisRuntimeCatalog } from "./alexisRuntimeCatalog.generated.js?v=20261118-fujinet";

function collectUsedAlexisSymbols(asmBody, options = {}) {
  const used = new Set();
  const matches = asmBody.match(/\bAMY_[A-Z0-9_]+\b/g) || [];
  for (const symbol of matches) {
    if (alexisRuntimeCatalog[symbol]) used.add(symbol);
  }
  // The generated NMI calls UPDATE whenever either public 120C command is used.
  // Include it before that generated NMI exists in the dependency scan.
  if (used.has("AMY_120C_ON") || used.has("AMY_120C_OFF")) used.add("AMY_120C_UPDATE");
  if (/\bAMY_SLEEP_SERVICE\b/.test(asmBody)) used.add("AMY_PAUSE_PRESS_RELEASE_BLANK");
  if (/\bAMY_CHOICE_KEYPAD_RANGE_BLANK\b/.test(asmBody)) used.add("AMY_WAIT_FRAMES_SAFE");
  if (/\bsndtiny_[12]\b/.test(asmBody) || /\bAMY_TINY_SOUND_ONCE_MODE\b/.test(asmBody) || options.forceTinySound) {
    used.add("AMY_TINY_SOUND");
  }
  return used;
}

function renderTinySoundOnceVariant(asm) {
  const loopBlock = `    ld l,(iy+0)\n    ld h,(iy+1)\n    ld (iy+2),l\n    ld (iy+3),h\n    jr AMY_TINY_SOUND_NEXT_CODE`;
  const onceBlock = `    ld a,(iy+6)\n    or a\n    jr z,AMY_TINY_SOUND_LOOP_STREAM\n    xor a\n    ld (iy+6),a\n    ld (ix+0),$FF\n    ret\nAMY_TINY_SOUND_LOOP_STREAM:\n${loopBlock}`;
  if (!asm.includes(loopBlock)) throw new Error("Tiny Sound once variant could not find the loop terminator.");
  return `${asm.replace(loopBlock, onceBlock)}\n\nAMY_TINY_SOUND_ONCE_MODE:\n    ld a,$01\n    jr AMY_TINY_SOUND_SET_MODE\nAMY_TINY_SOUND_LOOP_MODE:\n    xor a\nAMY_TINY_SOUND_SET_MODE:\n    ld (AMY_TINYSOUND_SLOT_1+6),a\n    ld (AMY_TINYSOUND_SLOT_2+6),a\n    ret`;
}

// VDP register writes are guarded against the VBlank NMI only when something asks for it:
// the compiler's AMY_VDP_REG_GUARD marker (a register statement where NMI is not known to be
// off), the managed VRAM wrapper, or a direct reference to AMY_VDP_WRITE_REG. Otherwise the
// R1/R6/R7 helpers keep the plain OS7 WRITE_REGISTER and no guard code is linked, so a
// program that owns its NMI state pays nothing.
function needsGuardedRegisterWrites(asmBody, initialSymbols, options = {}) {
  if (options.plainRegisterWrites) return false;
  return /\bAMY_VDP_REG_GUARD\b/.test(asmBody)
    || /\bAMY_VDP_WRITE_REG\b/.test(asmBody)
    || resolveDependencies(initialSymbols).has("AMY_VRAM_BEGIN");
}

function resolveDependencies(initialSymbols, skipped = new Set()) {
  const resolved = new Set();
  const visit = (symbol) => {
    if (skipped.has(symbol)) return;
    if (resolved.has(symbol)) return;
    const entry = alexisRuntimeCatalog[symbol];
    if (!entry) return;
    resolved.add(symbol);
    for (const dep of entry.deps || []) visit(dep);
  };
  for (const symbol of initialSymbols) visit(symbol);
  return resolved;
}

const runtimeOrder = [
  "AMY_VDP_WRITE_REG",
  "AMY_SET_BITMAP_GRAPHICS_MODE",
  "AMY_SET_GRAPHICS_MODE1_TEXT",
  "AMY_SET_GRAPHICS_MODE1_BITMAP",
  "AMY_SET_GRAPHICS_MODE2_TEXT",
  "AMY_SET_GRAPHICS_MODE3_MULTICOLOR",
  "AMY_FILL_MODE2_TEXT_COLOR_FIRST_THIRD",
  "AMY_DUPLICATE_COLOR_THIRDS",
  "AMY_FILL_MODE2_TEXT_COLOR",
  "AMY_FILL_MODE2_TEXT_COLOR_FULL",
  "AMY_LOAD_MODE2_TEXT_COLORS_32",
  "AMY_DUPLICATE_PATTERN_THIRDS",
  "AMY_LOAD_SEQUENTIAL_NAME_TABLE",
  "AMY_SET_DEFAULT_NAME_TABLE",
  "AMY_COPY_BYTES_TO_VRAM",
  "AMY_RELEASE_VDP_GUARD",
  "AMY_VRAM_SET_WRITE_ADDR",
  "AMY_VRAM_WRITE",
  "AMY_VRAM_FILL",
  "AMY_VRAM_READ",
  "AMY_GET_VRAM_NMI",
  "AMY_PUT_FRAME",
  "AMY_VPOKE",
  "AMY_VPEEK",
  "AMY_MERGE_BYTES_TO_VRAM",
  "AMY_MODE2_CALC_ADDRESS_MASK",
  "AMY_MODE2_PSET",
  "AMY_MODE2_PRESET",
  "AMY_MODE2_PSET_COLOR",
  "AMY_MODE2_GEOMETRY_SCRATCH",
  "AMY_MODE2_PLOT_CLIP",
  "AMY_MODE2_PLOT_COLOR_CLIP",
  "AMY_MODE2_PLOT_BCMAYBE_COLOR",
  "AMY_MODE2_LINE_PLOT_CURRENT",
  "AMY_MODE2_LINE_CORE",
  "AMY_MODE2_LINE",
  "AMY_MODE2_LINE_COLOR",
  "AMY_MODE2_CIRCLE_PLOT_POINTS",
  "AMY_MODE2_CIRCLE_CORE",
  "AMY_MODE2_CIRCLE",
  "AMY_MODE2_CIRCLE_COLOR",
  "AMY_MODE3_CALC_COLOR_ADDRESS",
  "AMY_MODE3_PSET",
  "AMY_MODE3_PSET_FAST",
  "AMY_MODE3_PGET",
  "AMY_MODE3_GEOMETRY_SCRATCH",
  "AMY_MODE3_HLINE",
  "AMY_MODE3_LINE",
  "AMY_MODE3_BOX",
  "AMY_VRAM_BEGIN",
  "AMY_VRAM_END",
  "AMY_REFLECT_PATTERN_VERTICAL",
  "AMY_REFLECT_PATTERN_HORIZONTAL",
  "AMY_ROTATE_PATTERN_90",
  "AMY_ENLARGE_PATTERN",
  "AMY_PUT_VRAM",
  "AMY_GET_VRAM",
  "AMY_RLE_TO_VRAM",
  "AMY_SHOW_PICTURE",
  "AMY_SET_SCREEN_PAGES",
  "AMY_SWAP_SCREEN_PAGES",
  "AMY_SCREEN_OFF_NO_NMI",
  "AMY_DISABLE_NMI",
  "AMY_SCREEN_ON_NMI",
  "AMY_SCREEN_ON_NMI_ANY",
  "AMY_SCREEN_ON_NO_NMI",
  "AMY_ENABLE_NMI",
  "AMY_ENABLE_NMI_ANY",
  "AMY_120C_ON",
  "AMY_120C_OFF",
  "AMY_120C_UPDATE",
  "AMY_SET_SPRITES8X8",
  "AMY_SET_SPRITES16X16",
  "AMY_SET_SPRITES_SIMPLE",
  "AMY_SET_SPRITES_DOUBLE",
  "AMY_SET_SPRITE_COUNT",
  "AMY_SET_SPRITE",
  "AMY_HIDE_SPRITE",
  "AMY_CLEAR_SPRITES",
  "AMY_UPDATE_SPRITES",
  "AMY_SPRITE_FLICKER_ON",
  "AMY_SPRITE_FLICKER_OFF",
  "AMY_UPDATE_SPRITES_FLICKER",
  "AMY_UPDATE_SPRITES_PARTIAL",
  "AMY_CHECK_COLLISION_RAW",
  "AMY_CHECK_SPRITE_COLLISION_BOX",
  "AMY_CHECK_SPRITE_COLLISION_RECT",
  "AMY_U16_TO_ASCII5",
  "AMY_I16_TO_ASCII6",
  "AMY_U8_TO_ASCII3",
  "AMY_U8_TO_ASCII2",
  "AMY_FX8_8_FRAC_TO_HUNDREDTHS",
  "AMY_FX8_8_TO_ASCII6",
  "AMY_SFX8_8_TO_ASCII7",
  "AMY_ENABLE_SPINNER",
  "AMY_DISABLE_SPINNER",
  "AMY_RESET_SPINNER1",
  "AMY_RESET_SPINNER2",
  "AMY_RESET_SPINNERS",
  "AMY_WAIT_FRAMES_SAFE",
  "AMY_VOICE_DETECT",
  "AMY_VOICE_READY",
  "AMY_VOICE_RESET",
  "AMY_VOICE_ALLOPHONE",
  "AMY_VOICE_SPEAK",
  "AMY_VOICE_START",
  "AMY_VOICE_UPDATE",
  "AMY_VOICE_STOP",
  "AMY_VOICE_SPEAKING",
  "AMY_PSG_TONE",
  "AMY_PSG_VOLUME",
  "AMY_PSG_NOISE",
  "AMY_FN_FAIL",
  "AMY_FN_MIN_BC_HL",
  "AMY_FN_TEXT_LENGTH",
  "AMY_FN_COPY_STRING",
  "AMY_FN_FINISH_TEXT",
  "AMY_FNC_PRESENT",
  "AMY_FNC_BEGIN",
  "AMY_FNC_TXBYTE",
  "AMY_FNC_TXBLOCK",
  "AMY_FNC_COMMIT",
  "AMY_FNC_REPLY_WORD",
  "AMY_FNC_REPLY_BYTE",
  "AMY_FNC_WINDOW",
  "AMY_FNC_RXCOPY",
  "AMY_FNC_UNIT",
  "AMY_FNC_SIMPLE",
  "AMY_FNC_OPEN",
  "AMY_FNC_CLOSE",
  "AMY_FNC_STATUS",
  "AMY_FNC_READ",
  "AMY_FNC_WRITE",
  "AMY_FNC_JSON",
  "AMY_FNC_HTTP_MODE",
  "AMY_FNC_QUERY",
  "AMY_FNC_DRAIN",
  "AMY_FNC_APPKEY_OPEN",
  "AMY_FNC_APPKEY_READ",
  "AMY_FNC_APPKEY_WRITE",
  "AMY_FNC_TIME",
  "AMY_FNC_ADAPTER",
  "AMY_FNA_FIND_DCB",
  "AMY_FNA_DCB_IO",
  "AMY_FNA_PRESENT",
  "AMY_FNA_UNIT",
  "AMY_FNA_SEND",
  "AMY_FNA_READY",
  "AMY_FNA_RECV",
  "AMY_FNA_COMMAND",
  "AMY_FNA_SIMPLE",
  "AMY_FNA_STATUS4",
  "AMY_FNA_OPEN",
  "AMY_FNA_CLOSE",
  "AMY_FNA_STATUS",
  "AMY_FNA_READ",
  "AMY_FNA_WRITE",
  "AMY_FNA_JSON",
  "AMY_FNA_HTTP_MODE",
  "AMY_FNA_QUERY",
  "AMY_FNA_DRAIN",
  "AMY_FNA_APPKEY_OPEN",
  "AMY_FNA_APPKEY_READ",
  "AMY_FNA_APPKEY_WRITE",
  "AMY_FNA_TIME",
  "AMY_FNA_ADAPTER",
  "AMY_PAUSE_PRESS_RELEASE_BLANK",
  "AMY_CHOICE_KEYPAD_RANGE_BLANK",
  "AMY_TINY_SOUND",
  "AMY_SET_SOUND_TABLE",
  "AMY_PLAY_SOUND",
  "AMY_STOP_SOUND",
  "AMY_MUTE_ALL",
  "AMY_NEXT_SONG",
  "AMY_PLAY_SONG",
  "AMY_UPDATE_MUSIC",
  "AMY_STOP_SONG",
  "AMY_STOP_SONG_AREAS",
  "AMY_PLAY_DSOUND",
  "AMY_TRIPCM_CORE",
  "AMY_PLAY_TRIPCM",
  "AMY_PLAY_TRIPCM_COMPACT",
  "AMY_PLAY_TRIPCM_SEQUENCE",
  "AMY_CLEAR_NAME_TABLE",
  "AMY_WIPE_SCREEN_UP",
  "AMY_WIPE_SCREEN_DOWN",
  "AMY_WIPE_BITMAP_UP",
  "AMY_WIPE_BITMAP_DOWN",
  "AMY_LOAD_DEFAULT_ASCII_STYLE",
  "AMY_LOAD_DEFAULT_ASCII",
  "AMY_PUT_CHAR_AT",
  "AMY_GET_CHAR_AT",
  "AMY_FILL_AT",
  "AMY_PRINT_AT",
  "AMY_PUT_AT",
  "AMY_PUT_AT_NMI",
  "AMY_PRINT_FP5_AT",
  "AMY_CHOICE_KEYPAD_RANGE",
  "AMY_TEXT_CALC_NAME_ADDRESS"
];

export function renderAlexisRuntime(asmBody, options = {}) {
  const excludedSourcePaths = new Set(
    [...(options.excludedSourcePaths || [])].map((path) => String(path).replace(/\\/g, "/"))
  );
  const initialSymbols = collectUsedAlexisSymbols(asmBody, options);
  const guardRegisterWrites = needsGuardedRegisterWrites(asmBody, initialSymbols, options);
  const used = resolveDependencies(initialSymbols, guardRegisterWrites ? new Set() : new Set(["AMY_VDP_WRITE_REG"]));
  const renderEntryAsm = (entryAsm) => guardRegisterWrites
    ? entryAsm
    : entryAsm.replace(/\bAMY_VDP_WRITE_REG\b/g, "WRITE_REGISTER");
  const needsTinySoundOnce = /\bAMY_TINY_SOUND_ONCE_MODE\b/.test(asmBody);
  if (!used.size) return "";

  const lines = [];
  const prologueLines = [];
  for (const symbol of runtimeOrder) {
    if (!used.has(symbol)) continue;
    const entry = alexisRuntimeCatalog[symbol];
    if (excludedSourcePaths.has(String(entry.sourcePath || "").replace(/\\/g, "/"))) continue;
    for (const line of entry.prologue || []) {
      if (!prologueLines.includes(line)) prologueLines.push(line);
    }
  }

  lines.push("; --- Amy runtime routines (trimmed to used set) ---");
  if (prologueLines.length) {
    lines.push(...prologueLines, "");
  }

  const grouped = [];
  for (const symbol of runtimeOrder) {
    if (!used.has(symbol)) continue;
    const entry = alexisRuntimeCatalog[symbol];
    if (excludedSourcePaths.has(String(entry.sourcePath || "").replace(/\\/g, "/"))) continue;
    grouped.push(`; from ${entry.sourcePath}`);
    grouped.push(symbol === "AMY_TINY_SOUND" && needsTinySoundOnce
      ? renderTinySoundOnceVariant(entry.asm)
      : renderEntryAsm(entry.asm), "");
  }
  lines.push(...grouped);
  return lines.join("\n").trimEnd();
}
