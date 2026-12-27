// Routine ABI metadata used by the Amy compiler and optimizer-facing helpers.
// Keep this conservative: an overstated clobber costs bytes, an understated one
// can corrupt generated programs.

function abi(entry) {
  return Object.freeze({
    kind: entry.kind || "runtime",
    inputs: Object.freeze(entry.inputs || {}),
    outputs: Object.freeze(entry.outputs || {}),
    clobbers: Object.freeze(entry.clobbers || []),
    preserves: Object.freeze(entry.preserves || []),
    notes: entry.notes || ""
  });
}

export const ROUTINE_ABI = Object.freeze({
  // Coleco BIOS / OS-7 entry points used by Amy runtime wrappers.
  CALC_OFFSET: abi({
    kind: "bios",
    inputs: { d: "row", e: "column" },
    outputs: { de: "row * 32 + column" },
    clobbers: ["af", "de"],
    notes: "BIOS text offset helper. HL is treated as preserved by Amy callers."
  }),
  FILL_VRAM: abi({
    kind: "bios",
    inputs: { hl: "VRAM destination", de: "byte count", a: "fill byte" },
    clobbers: ["af", "bc", "de"],
    preserves: ["hl", "ix", "iy"],
    notes: "BIOS VRAM fill primitive. HL is preserved; C receives the fill byte, DE reaches zero, and B is preserved although BC-family liveness remains conservative."
  }),
  WRITE_VRAM: abi({
    kind: "bios",
    inputs: { hl: "RAM source", de: "VRAM destination", bc: "byte count" },
    clobbers: ["af", "bc", "de", "hl"],
    notes: "BIOS raw _WrtVRAM entry. Counts with C != 0 need Amy wrapper fix unless count is proven byte-sized."
  }),
  READ_VRAM: abi({
    kind: "bios",
    inputs: { de: "VRAM source", hl: "RAM destination", bc: "byte count" },
    clobbers: ["af", "bc", "de", "hl"],
    notes: "BIOS raw _ReadVRAM entry. Counts with C != 0 need Amy wrapper fix unless count is proven byte-sized."
  }),
  WRITE_REGISTER: abi({
    kind: "bios",
    inputs: { b: "VDP register", c: "value" },
    clobbers: ["af"],
    preserves: ["bc", "de", "hl", "ix", "iy"],
    notes: "Updates BIOS VDP shadows for R0/R1 and preserves the BC input pair."
  }),
  READ_REGISTER: abi({
    kind: "bios",
    outputs: { a: "VDP status byte" },
    clobbers: ["af"],
    preserves: ["bc", "de", "hl", "ix", "iy"],
    notes: "Reads and acknowledges the VDP status port; this does not read an indexed VDP register."
  }),
  INIT_TABLE: abi({
    kind: "bios",
    inputs: { a: "table id", hl: "VRAM base" },
    clobbers: ["af", "bc", "hl", "ix", "iy"],
    preserves: ["de"],
    notes: "BIOS VDP table initializer/shadow updater for ids 0..4. IY is preserved only on the Graphics II pattern/color special paths, so the general ABI treats it as clobbered."
  }),
  LOAD_ASCII: abi({
    kind: "bios",
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "Uploads blank glyph $00 and stock glyphs $1D-$7C. The production BIOS count is $60; $7D-$7F are omitted despite existing in ROM."
  }),
  TURN_OFF_SOUND: abi({
    kind: "bios",
    clobbers: ["af"],
    preserves: ["bc", "de", "hl", "ix", "iy"],
    notes: "Writes the four PSG attenuation-off bytes and changes only AF."
  }),
  SET_SOUND_TABLE: abi({
    kind: "bios",
    inputs: { hl: "sound table", b: "sound area count" },
    clobbers: ["af", "bc", "de", "hl"],
    preserves: ["ix", "iy"],
    notes: "BIOS sound table setup. B reaches zero, C is preserved, DE reaches 10, and HL reaches the silent continuation handler."
  }),
  PLAY_SOUND_SLOT: abi({
    kind: "bios",
    inputs: { b: "sound index" },
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "BIOS sound trigger. Function-command streams use IY as an execution pointer; Amy's wrapper preserves IX/IY around this call."
  }),
  UPDATE_SOUND_ADDR: abi({
    kind: "bios",
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "BIOS sound-stream manager. Active function-command streams can replace IY while IX walks the sound areas."
  }),
  PLAY_SOUNDS: abi({
    kind: "bios",
    clobbers: ["af", "bc", "de", "hl", "ix"],
    preserves: ["iy"],
    notes: "BIOS PSG-output pass. IY is preserved on idle and active paths; IX retains an internal sound-area pointer."
  }),
  GET_RANDOM: abi({
    kind: "bios",
    outputs: { hl: "updated/random seed component" },
    clobbers: ["af", "hl"],
    preserves: ["bc", "de", "ix", "iy"],
    notes: "Stock BIOS LFSR updates $73C8 and returns its low byte in A. Amy uses R only to diversify a zero fallback seed."
  }),
  UPDATE_CONTROLLERS: abi({
    kind: "bios",
    clobbers: ["af"],
    preserves: ["bc", "de", "hl", "ix", "iy"],
    notes: "Raw CONT_SCAN refreshes $73EE-$73F1 and changes only AF; decoded Amy state is a separate step."
  }),
  DECODER: abi({
    kind: "bios",
    inputs: { h: "controller port: 0 left, 1 right", l: "mode: 0 joystick/left fire, 1 keypad/right fire" },
    outputs: { h: "fire bit $40 or zero", l: "direction bits or keypad code", e: "consumed spinner count in joystick mode" },
    clobbers: ["af", "bc", "de", "hl"],
    preserves: ["ix", "iy"],
    notes: "OS7 ReadCtl performs an immediate non-debounced read. Joystick mode consumes and clears the selected pulse counter."
  }),
  POLLER: abi({
    kind: "bios",
    inputs: { memory: "controller-state pointer from cartridge header word $8008" },
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "OS7 ReadCtlState scans and debounces both controllers. Despite an official source comment, active paths do not preserve HL; IX/IY become internal state pointers."
  }),
  UPDATE_SPINNER: abi({
    kind: "bios",
    clobbers: ["af", "hl"],
    preserves: ["bc", "de", "ix", "iy"],
    notes: "Reads raw spinner pulse/direction lines and conditionally updates $73EB/$73EC. HL finishes at one of those counters."
  }),
  INIT_SPR_ORDER: abi({
    kind: "bios",
    inputs: { a: "sprite count; zero wraps to 256 entries", memory: "sprite-order pointer from cartridge header word $8004" },
    clobbers: ["af", "bc", "hl"],
    preserves: ["de", "ix", "iy"],
    notes: "Writes ascending indices at the header-selected RAM table. B receives the count, C is preserved, and HL advances by the effective count."
  }),
  WR_SPR_NM_TBL: abi({
    kind: "bios",
    inputs: { a: "sprite count; zero wraps to 256 entries", memory: "attribute/order pointers from header $8002/$8004 and VRAM destination from $73F2" },
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "Copies four bytes per indirect sprite index. Does not append a $D0 terminator; callers must manage the remaining sprite table."
  }),
  PX_TO_PTRN_POS: abi({
    kind: "bios",
    inputs: { de: "signed pixel displacement" },
    outputs: { de: "signed floor(displacement / 8), saturated to -128..127" },
    clobbers: ["af", "de"],
    preserves: ["bc", "hl", "ix", "iy"],
    notes: "A is preserved, but flags change. Negative values use arithmetic shifts, so fractions round toward negative infinity."
  }),
  ROTATE_90: abi({
    kind: "bios",
    inputs: { a: "VDP table id", bc: "entry count", de: "source table index", hl: "destination table index" },
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "Raw OS7 graphics transform. Internal block VRAM services replace IX/IY; callers must prevent concurrent VRAM access."
  }),
  PUT_FRAME: abi({
    kind: "bios",
    inputs: { hl: "RAM frame buffer", b: "height", c: "width", d: "row", e: "column" },
    clobbers: ["af", "bc", "de", "hl", "iy"],
    notes: "BIOS frame writer at $080B. A08C0 proves D=row and E=column; B is row count/height and C is width. PUT_FRAME loads IY during clipping."
  }),
  GET_BKGRND: abi({
    kind: "bios",
    inputs: { hl: "RAM frame buffer", b: "height", c: "width", d: "row", e: "column" },
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "BIOS frame reader at $0898. A08C0 proves D=row and E=column; B is row count/height and C is width. Calls _BlkReadVRAM and uses IY."
  }),

  // General runtime wrappers.
  AMY_RANDOM_U8: abi({ outputs: { a: "random byte" }, clobbers: ["af", "hl"], notes: "BIOS LFSR byte helper using legacy_random_seed with a refresh-mixed zero fallback." }),

  // VDP/text runtime wrappers.
  AMY_VRAM_BEGIN: abi({ clobbers: ["af", "bc", "hl"], notes: "Disables NMI for a VRAM critical section and saves original R1 shadow on the stack for AMY_VRAM_END." }),
  AMY_VRAM_END: abi({ clobbers: ["af", "bc", "hl"], notes: "Restores the R1 shadow saved by AMY_VRAM_BEGIN and acknowledges VDP status when NMI was originally enabled." }),
  AMY_COPY_BYTES_TO_VRAM: abi({ inputs: { hl: "RAM source", de: "VRAM destination", bc: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "WRITE_VRAM count-fix wrapper." }),
  AMY_GET_VRAM: abi({ inputs: { de: "VRAM source", hl: "RAM destination", bc: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "READ_VRAM count-fix wrapper." }),
  AMY_VRAM_SET_WRITE_ADDR: abi({ inputs: { hl: "VRAM address" }, clobbers: ["af"], notes: "Sends the two address bytes under the $701F marker. Preserves HL, BC, DE." }),
  AMY_VRAM_WRITE: abi({ inputs: { hl: "RAM source", de: "VRAM destination", bc: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "WRITE_VRAM contract (OS7 count form) with the address bytes guarded against the NMI." }),
  AMY_VRAM_FILL: abi({ inputs: { hl: "VRAM destination", de: "byte count", a: "fill byte" }, clobbers: ["af", "bc", "de"], notes: "FILL_VRAM contract with the address bytes guarded against the NMI. Preserves HL." }),
  AMY_VRAM_READ: abi({ inputs: { de: "VRAM source", hl: "RAM destination", bc: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "READ_VRAM contract (OS7 count form) under the $701F marker." }),
  AMY_GET_VRAM_NMI: abi({ inputs: { de: "VRAM source", hl: "RAM destination", bc: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "AMY_GET_VRAM under the $701F marker." }),
  AMY_PUT_FRAME: abi({ inputs: { hl: "RAM frame buffer", b: "height", c: "width", d: "row", e: "column" }, clobbers: ["af", "bc", "de", "hl", "iy"], notes: "OS7 PUT_FRAME under the $701F marker." }),
  AMY_PUT_AT_NMI: abi({ inputs: { hl: "RAM source", d: "row", e: "column", b: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "AMY_PUT_AT with the address bytes guarded against the NMI." }),
  AMY_VPOKE: abi({ inputs: { hl: "VRAM address", a: "value" }, clobbers: ["af", "de"], notes: "Preserves the input VRAM address in HL; E receives the written byte." }),
  AMY_VPEEK: abi({ inputs: { hl: "VRAM address" }, outputs: { a: "value" }, clobbers: ["af"], notes: "Preserves the input VRAM address in HL." }),
  AMY_PUT_AT: abi({ inputs: { hl: "RAM source", d: "row", e: "column", b: "byte count" }, clobbers: ["af", "bc", "de", "hl"], notes: "Copies exactly B bytes; C is not an input." }),
  AMY_PUT_CHAR_AT: abi({ inputs: { d: "row", e: "column", a: "tile" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_GET_CHAR_AT: abi({ inputs: { d: "row", e: "column" }, outputs: { a: "tile" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FILL_AT: abi({ inputs: { d: "row", e: "column", a: "tile", b: "count" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_TEXT_CALC_NAME_ADDRESS: abi({ inputs: { d: "row", e: "column" }, outputs: { hl: "name table VRAM address" }, clobbers: ["af", "de", "hl"] }),
  AMY_CLEAR_NAME_TABLE: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_LOAD_DEFAULT_ASCII: abi({
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "Calls stock OS7 LOAD_ASCII, then uploads the three omitted BIOS glyphs $7D-$7F to the active pattern table. The emitter guards IX/IY only inside routines that use them."
  }),
  AMY_LOAD_DEFAULT_ASCII_STYLE: abi({ inputs: { a: "style flags" }, clobbers: ["af", "bc", "de", "hl"] }),

  // VDP modes and screen state.
  AMY_SET_BITMAP_GRAPHICS_MODE: abi({ clobbers: ["af", "bc", "de", "hl", "ix", "iy"] }),
  AMY_SET_GRAPHICS_MODE1_BITMAP: abi({ inputs: { a: "default color byte" }, clobbers: ["af", "bc", "de", "hl", "ix", "iy"] }),
  AMY_SET_GRAPHICS_MODE1_TEXT: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_SET_GRAPHICS_MODE2_TEXT: abi({ clobbers: ["af", "bc", "de", "hl", "ix", "iy"] }),
  AMY_SET_GRAPHICS_MODE2_RAW: abi({
    clobbers: ["af", "bc", "de", "hl", "ix", "iy"],
    notes: "Calls stock OS7 INIT_TABLE, whose ordinary paths use IX/IY. The emitter guards framed routines selectively."
  }),
  AMY_SET_GRAPHICS_MODE3_MULTICOLOR: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FILL_MODE2_TEXT_COLOR: abi({ inputs: { a: "color byte" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FILL_MODE2_TEXT_COLOR_FULL: abi({ inputs: { a: "color byte" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_DEFINE_MODE2_THIRDS: abi({ inputs: { hl: "RAM source", de: "first-third VRAM destination", bc: "byte count" }, clobbers: ["af"], notes: "Preserves BC, DE, and HL around each WRITE_VRAM call." }),
  AMY_FILL_MODE2_COLOR_THIRDS: abi({ inputs: { hl: "first-third VRAM destination", de: "byte count", a: "fill byte" }, clobbers: ["af", "bc"], notes: "Preserves DE and HL while advancing H between thirds." }),
  AMY_LOAD_MODE2_TEXT_COLORS_32: abi({ inputs: { hl: "32-byte compact Mode 2 text color table" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_DUPLICATE_PATTERN_THIRDS: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_DUPLICATE_COLOR_THIRDS: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_SCREEN_OFF_NO_NMI: abi({ clobbers: ["af", "bc"] }),
  AMY_SCREEN_ON_NO_NMI: abi({ clobbers: ["af", "bc"] }),
  AMY_SCREEN_ON_NMI: abi({ clobbers: ["af", "bc"] }),
  AMY_SCREEN_ON_NMI_ANY: abi({ clobbers: ["af", "bc"], notes: "screen on when NMI may already be enabled: guarded write if it is, plain AMY_SCREEN_ON_NMI if not." }),
  AMY_DISABLE_NMI: abi({ clobbers: ["af", "bc"] }),
  AMY_ENABLE_NMI: abi({ clobbers: ["af", "bc"] }),
  AMY_ENABLE_NMI_ANY: abi({ clobbers: ["af", "bc"], notes: "nmi on when NMI may already be enabled: no write if it is." }),

  // Mode 1/3 drawing helpers.
  AMY_MODE2_PSET: abi({ inputs: { b: "x", c: "y" }, clobbers: ["af", "bc", "hl"] }),
  AMY_MODE2_PRESET: abi({ inputs: { b: "x", c: "y" }, clobbers: ["af", "bc", "hl"] }),
  AMY_MODE2_PSET_COLOR: abi({ inputs: { b: "x", c: "y", a: "color" }, clobbers: ["af", "bc", "hl"] }),
  AMY_MODE2_LINE: abi({ inputs: { b: "x1", c: "y1", d: "x2", e: "y2" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE2_LINE_COLOR: abi({ inputs: { b: "x1", c: "y1", d: "x2", e: "y2", a: "color" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE2_CIRCLE: abi({ inputs: { b: "center x", c: "center y", d: "radius" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE2_CIRCLE_COLOR: abi({ inputs: { a: "color", b: "center x", c: "center y", d: "radius" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE3_PSET: abi({ inputs: { b: "x", c: "y", a: "color" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE3_PGET: abi({ inputs: { b: "x", c: "y" }, outputs: { a: "color" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE3_LINE: abi({ inputs: { b: "x1", c: "y1", d: "x2", e: "y2", a: "color" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MODE3_BOX: abi({ inputs: { b: "x1", c: "y1", d: "x2", e: "y2", a: "color" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_WIPE_SCREEN_UP: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_WIPE_SCREEN_DOWN: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_WIPE_BITMAP_UP: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_WIPE_BITMAP_DOWN: abi({ clobbers: ["af", "bc", "de", "hl"] }),

  // Sprites and collisions.
  AMY_SET_SPRITE: abi({ inputs: { a: "sprite index", b: "y", c: "x", d: "pattern", e: "color" }, clobbers: ["af", "de", "hl"] }),
  AMY_HIDE_SPRITE: abi({ inputs: { a: "sprite index" }, clobbers: ["af", "de", "hl"] }),
  AMY_CLEAR_SPRITES: abi({ clobbers: ["af", "bc", "hl"] }),
  AMY_UPDATE_SPRITES: abi({ clobbers: ["af", "de", "hl"] }),
  AMY_UPDATE_SPRITES_PARTIAL: abi({ inputs: { a: "count" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_SET_SPRITE_COUNT: abi({ inputs: { a: "count" }, clobbers: ["af", "hl"] }),
  AMY_SPRITE_FLICKER_ON: abi({ clobbers: ["af"] }),
  AMY_SPRITE_FLICKER_OFF: abi({ clobbers: ["af"] }),
  AMY_CHECK_COLLISION_RAW: abi({ outputs: { hl: "0 or 1" }, clobbers: ["af", "bc", "de", "hl", "ix"] }),
  AMY_CHECK_SPRITE_COLLISION_BOX: abi({ inputs: { a: "sprite1 index", b: "sprite2 index", c: "box width", d: "box height" }, outputs: { a: "boolean" }, clobbers: ["af", "bc", "de", "hl", "ix", "iy"] }),
  AMY_CHECK_SPRITE_COLLISION_RECT: abi({ inputs: { a: "sprite1 index", b: "sprite2 index", c: "x offset", d: "y offset", e: "box width", l: "box height" }, outputs: { a: "boolean" }, clobbers: ["af", "bc", "de", "hl", "ix", "iy"] }),

  // Math integer/fixed helpers.
  AMY_U16_DIV: abi({ inputs: { hl: "dividend", bc: "divisor" }, outputs: { hl: "quotient", memory: "AMY_U16_DIV_REM = remainder" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_I16_DIV: abi({ inputs: { hl: "dividend", bc: "divisor" }, outputs: { hl: "quotient" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_I16_MOD: abi({ inputs: { hl: "dividend", bc: "divisor" }, outputs: { hl: "remainder" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_U16_SQRT: abi({ inputs: { hl: "value" }, outputs: { hl: "floor sqrt" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_U32_ZERO: abi({ inputs: { hl: "u32 pointer" }, clobbers: ["af", "hl"] }),
  AMY_U32_COPY: abi({ inputs: { hl: "destination pointer", de: "source pointer" }, clobbers: ["af", "de", "hl"], preserves: ["bc"] }),
  AMY_U32_INC: abi({ inputs: { hl: "u32 pointer" }, clobbers: ["af", "hl"] }),
  AMY_U32_ADD: abi({ inputs: { hl: "left/destination pointer", de: "right pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_U32_SUB: abi({ inputs: { hl: "left/destination pointer", de: "right pointer" }, clobbers: ["af", "bc"], preserves: ["de", "hl"] }),
  AMY_U32_MUL: abi({ inputs: { hl: "left/destination pointer", de: "right pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_U32_DIV: abi({ inputs: { hl: "left/destination pointer", de: "right pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_CMP_U32_MEM: abi({ inputs: { hl: "left pointer", de: "right pointer" }, outputs: { flags: "compare result" }, clobbers: ["af", "bc"], preserves: ["de", "hl"] }),
  AMY_CMP_S32_MEM: abi({ inputs: { hl: "left pointer", de: "right pointer" }, outputs: { flags: "compare result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX8_8_MUL: abi({ inputs: { hl: "left", de: "right" }, outputs: { hl: "result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_UFX8_8_MUL: abi({ inputs: { hl: "left", de: "right" }, outputs: { hl: "result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX8_8_DIV: abi({ inputs: { hl: "left", de: "right" }, outputs: { hl: "result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_UFX8_8_DIV: abi({ inputs: { hl: "left", de: "right" }, outputs: { hl: "result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX16_16_MULT: abi({ inputs: { hl: "left pointer", de: "right pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX16_16_DIV: abi({ inputs: { hl: "left pointer", de: "right pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX16_16_SQRT: abi({ inputs: { hl: "source pointer", de: "destination pointer" }, clobbers: ["af", "bc", "de", "hl"] }),

  // Formatting helpers.
  AMY_U8_TO_ASCII3: abi({ inputs: { a: "value", de: "destination buffer" }, clobbers: ["af", "bc", "de"] }),
  AMY_U8_TO_ASCII2: abi({ inputs: { a: "value", de: "destination buffer" }, clobbers: ["af", "bc", "de"] }),
  AMY_U16_TO_ASCII5: abi({ inputs: { hl: "value", de: "destination buffer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_I16_TO_ASCII6: abi({ inputs: { hl: "value", de: "destination buffer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_U32_TO_ASCII10: abi({ inputs: { hl: "source pointer", de: "destination buffer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_I32_TO_ASCII11: abi({ inputs: { hl: "source pointer", de: "destination buffer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_NUMERIC_DEFAULT_WIDTH: abi({ inputs: { hl: "ASCII buffer", b: "character count" }, clobbers: ["af", "bc", "hl"] }),

  // Sound, timers, input.
  AMY_SET_SOUND_TABLE: abi({ inputs: { hl: "sound table", a: "area count shadow input via AMY_SOUND_AREA_COUNT" }, clobbers: ["af", "bc", "de", "hl"], preserves: ["ix", "iy"], notes: "Tail-calls the stock BIOS SET_SOUND_TABLE routine, which preserves IX/IY." }),
  AMY_PLAY_SOUND: abi({ inputs: { b: "sound index" }, clobbers: ["af", "bc", "de", "hl"], notes: "Wrapper preserves IX/IY around PLAY_SOUND_SLOT." }),
  AMY_STOP_SOUND: abi({ inputs: { b: "sound index" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_STOP_SONG: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MUTE_ALL: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_VOICE_DETECT: abi({ clobbers: ["af", "bc", "de"] }),
  AMY_VOICE_READY: abi({ clobbers: ["af"] }),
  AMY_VOICE_RESET: abi({ clobbers: ["af", "de"] }),
  AMY_VOICE_ALLOPHONE: abi({ clobbers: ["af"] }),
  AMY_VOICE_SPEAK: abi({ clobbers: ["af", "bc", "hl"] }),
  AMY_VOICE_START: abi({ clobbers: ["af"] }),
  AMY_VOICE_UPDATE: abi({ clobbers: ["af", "bc", "hl"] }),
  AMY_VOICE_STOP: abi({ clobbers: ["af"] }),
  AMY_VOICE_SPEAKING: abi({ clobbers: ["af", "hl"] }),
  AMY_PSG_TONE: abi({ clobbers: ["af", "b", "hl"] }),
  AMY_PSG_VOLUME: abi({ clobbers: ["af", "b"] }),
  AMY_PSG_NOISE: abi({ clobbers: ["af", "b"] }),
  AMY_UPDATE_MUSIC: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PLAY_SONG: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PLAY_DSOUND: abi({ inputs: { hl: "dsound data", c: "step" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PLAY_TRIPCM: abi({ inputs: { hl: "tripcm data" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PLAY_TRIPCM_COMPACT: abi({ inputs: { hl: "compact tripcm data" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PLAY_TRIPCM_SEQUENCE: abi({ inputs: { hl: "compact tripcm sequence table" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_120C_ON: abi({ clobbers: ["af", "bc"] }),
  AMY_120C_OFF: abi({ clobbers: ["af", "bc"] }),
  AMY_WAIT_FRAMES_SAFE: abi({ inputs: { hl: "frame count" }, clobbers: ["af", "bc", "de"] }),
  AMY_PAUSE_PRESS_RELEASE_BLANK: abi({ inputs: { a: "controller selector", hl: "NTSC timeout", de: "PAL timeout" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PAUSE_PRESS_RELEASE_BLANK_RESUME: abi({ inputs: { a: "controller selector", hl: "NTSC timeout", de: "PAL timeout" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_SLEEP_SERVICE: abi({ inputs: { a: "controller selector", hl: "NTSC idle timeout", de: "PAL idle timeout" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_CHOICE_KEYPAD_RANGE: abi({ outputs: { a: "choice" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_CHOICE_KEYPAD_RANGE_BLANK: abi({ inputs: { a: "keypad selector", b: "minimum key", c: "maximum key", hl: "NTSC timeout", de: "PAL timeout" }, outputs: { a: "choice" }, clobbers: ["af", "bc", "de", "hl"] }),


  // BIOS compatibility / generated startup helpers.
  MODE_1: abi({ kind: "bios", clobbers: ["af", "bc", "de", "hl"], notes: "Legacy BIOS mode setup entry used by bootstrap compatibility code." }),
  AMY_INIT_RAM: abi({ clobbers: ["af", "bc", "de", "hl"], notes: "Generated per-program RAM initializer." }),
  AMY_NUMERIC_POSTPROCESS: abi({ inputs: { hl: "ASCII buffer", b: "character count" }, clobbers: ["af", "bc", "de", "hl"] }),

  // VDP table/page and pattern transform helpers.
  AMY_SET_DEFAULT_NAME_TABLE: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_LOAD_SEQUENTIAL_NAME_TABLE: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_SET_SCREEN_PAGES: abi({ inputs: { a: "page config" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_SWAP_SCREEN_PAGES: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_MERGE_BYTES_TO_VRAM: abi({ inputs: { hl: "source bytes", bc: "byte count", d: "AND mask", e: "XOR value" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_REFLECT_PATTERN_VERTICAL: abi({ inputs: { de: "source pattern index", hl: "destination pattern index", bc: "pattern count" }, clobbers: ["af", "bc", "de", "hl"], notes: "Preserves IX/IY around the BIOS transform; caller must own a VRAM critical section." }),
  AMY_REFLECT_PATTERN_HORIZONTAL: abi({ inputs: { de: "source pattern index", hl: "destination pattern index", bc: "pattern count" }, clobbers: ["af", "bc", "de", "hl"], notes: "Preserves IX/IY around the BIOS transform; caller must own a VRAM critical section." }),
  AMY_ROTATE_PATTERN_90: abi({ inputs: { de: "source pattern index", hl: "destination pattern index", bc: "pattern count" }, clobbers: ["af", "bc", "de", "hl"], notes: "Preserves IX/IY around the BIOS transform; caller must own a VRAM critical section." }),
  AMY_ENLARGE_PATTERN: abi({ inputs: { de: "source pattern index", hl: "first of four destination pattern indexes", bc: "source pattern count" }, clobbers: ["af", "bc", "de", "hl"], notes: "Internal OS7 exploration wrapper. Preserves IX/IY; caller must own a VRAM critical section." }),

  // Sprite mode R1 helpers.
  AMY_SET_SPRITES8X8: abi({ clobbers: ["af", "bc"] }),
  AMY_SET_SPRITES16X16: abi({ clobbers: ["af", "bc"] }),
  AMY_SET_SPRITES_SIMPLE: abi({ clobbers: ["af", "bc"] }),
  AMY_SET_SPRITES_DOUBLE: abi({ clobbers: ["af", "bc"] }),

  // Spinner helpers.
  AMY_ENABLE_SPINNER: abi({ clobbers: ["bc"], notes: "Preserves AF, DE, and HL." }),
  AMY_DISABLE_SPINNER: abi({ clobbers: ["bc"], notes: "Preserves AF, DE, and HL." }),
  AMY_RESET_SPINNERS: abi({ clobbers: ["bc"], notes: "Preserves AF, DE, and HL." }),
  AMY_RESET_SPINNER1: abi({ clobbers: ["bc"], notes: "Preserves AF, DE, and HL." }),
  AMY_RESET_SPINNER2: abi({ clobbers: ["bc"], notes: "Preserves AF, DE, and HL." }),

  // FP5 helpers. Conservative clobbers because the fp5 runtime uses shared FPA state.
  AMY_FP5_I16_TO_FPA1: abi({ inputs: { hl: "i16 value" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_U16_TO_FPA1: abi({ inputs: { hl: "u16 value" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_RND: abi({ outputs: { memory: "FPA1 fraction result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_LOAD_MEM_TO_FPA1: abi({ inputs: { hl: "fp5 source pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_LOAD_MEM_TO_FPA2: abi({ inputs: { hl: "fp5 source pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_STORE_FPA1_TO_MEM: abi({ inputs: { hl: "fp5 destination pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_STORE_FPA2_TO_MEM: abi({ inputs: { hl: "fp5 destination pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_COPY_FPA1_TO_FPA2: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_COPY_FPA2_TO_FPA1: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_CMP_FPA1_FPA2: abi({ outputs: { flags: "compare result" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_MUL_FPA1_FPA2: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_DIV_FPA1_FPA2: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_ADD_FPA1_TO_FPA2: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_SUB_FPA1_FROM_FPA2: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_TO_FX16_16: abi({ inputs: { hl: "fp5 source pointer", de: "fixed32 destination pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_ABS_MEM: abi({ inputs: { hl: "fp5 in/out pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_EXP_MEM: abi({ inputs: { hl: "fp5 in/out pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_LOG_MEM: abi({ inputs: { hl: "fp5 in/out pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_SQRT_MEM: abi({ inputs: { hl: "fp5 in/out pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_TO_ASCII16: abi({ inputs: { hl: "fp5 source pointer", de: "ASCII destination buffer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FP5_TO_FRIENDLY_ASCII16: abi({ inputs: { hl: "fp5 source pointer", de: "ASCII destination buffer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_PRINT_FP5_AT: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX16_16_ABS: abi({ inputs: { hl: "fixed32 in/out pointer" }, clobbers: ["af", "bc", "de", "hl"] }),
  AMY_FX16_16_RND: abi({ inputs: { hl: "fixed32 destination pointer" }, clobbers: ["af", "bc", "de", "hl"] }),

  // BIOS timers, for future Amy timer backend usage.
  INIT_TIMER: abi({ kind: "bios", inputs: { hl: "timer table", de: "timer auxiliary storage" }, clobbers: ["de", "hl"], preserves: ["af", "bc", "ix", "iy"], notes: "OS7 INIT_TIMERS vector: initializes an inactive end marker, stores both pointers, and exchanges DE/HL." }),
  TIME_MGR: abi({ kind: "bios", clobbers: ["af", "de", "hl"], preserves: ["bc", "ix", "iy"], notes: "OS7 RUN_TIMERS vector: must be called once per desired timer tick." }),
  REQUEST_SIGNAL: abi({ kind: "bios", inputs: { hl: "timer length", a: "repeat flag" }, outputs: { a: "timer index" }, clobbers: ["af", "bc", "de", "hl"], preserves: ["ix", "iy"], notes: "Historical internal name for OS7 START_TIMER; dynamic table growth is not interrupt-safe." }),
  TEST_SIGNAL: abi({ kind: "bios", inputs: { a: "timer index" }, outputs: { a: "true/false", flags: "Z reflects A" }, clobbers: ["af", "bc", "de", "hl"], preserves: ["ix", "iy"], notes: "Historical internal name for OS7 TEST_TIMER; consumes the expired flag." }),
  FREE_SIGNAL: abi({ kind: "bios", inputs: { a: "timer index" }, clobbers: ["af", "bc", "de", "hl"], preserves: ["ix", "iy"], notes: "Historical internal name for OS7 STOP_TIMER; may compact auxiliary word-timer storage." }),

  // Generated control-flow helpers.
  AMY_SCENE_DEBUG_POISON: abi({ clobbers: ["af", "bc", "de", "hl"] }),
  AMY_START_FOREVER: abi({ clobbers: [], notes: "Non-returning generated sink." })
});

export const ROUTINE_CLOBBERS = Object.freeze(Object.fromEntries(
  Object.entries(ROUTINE_ABI).map(([name, entry]) => [name, entry.clobbers])
));

export function getRoutineAbi(name) {
  if (!name) return null;
  return ROUTINE_ABI[String(name).trim().toUpperCase()] || null;
}

export function getRoutineClobbers(name) {
  return getRoutineAbi(name)?.clobbers || [];
}

export function getRoutineInputs(name) {
  return getRoutineAbi(name)?.inputs || {};
}

export function getRoutineOutputs(name) {
  return getRoutineAbi(name)?.outputs || {};
}

const REGISTER_FAMILIES = Object.freeze({
  a: "af", f: "af", af: "af",
  b: "bc", c: "bc", bc: "bc",
  d: "de", e: "de", de: "de",
  h: "hl", l: "hl", hl: "hl",
  ixh: "ix", ixl: "ix", ix: "ix",
  iyh: "iy", iyl: "iy", iy: "iy",
  sp: "sp"
});

export function getRegisterFamily(register) {
  return REGISTER_FAMILIES[String(register || "").trim().toLowerCase()] || null;
}

export function routineClobbersRegister(name, register) {
  const abi = getRoutineAbi(name);
  const family = getRegisterFamily(register);
  if (!abi || !family) return true;
  return abi.clobbers.some((clobber) => getRegisterFamily(clobber) === family);
}
