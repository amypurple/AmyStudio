import { RAYCAST_ART_ASM, RAYCAST_CORE_ASM } from "./raycastPrototypeAsm.js";

const RAY = "AMY_RAY_";
const WORK = [
  ["PX", 2], ["PY", 2], ["HEADING", 1], ["MAP_PAGE", 1], ["MAP_HEIGHT", 1],
  ["ANGIDX", 1], ["QUAD", 1], ["OFFPTR", 2], ["COLPTR", 2], ["V0TMP", 1],
  ["TYPEX4", 1], ["NEGLO", 1], ["MAPPOS0", 2], ["FXP", 1], ["FXN", 1], ["FYP", 1], ["FYN", 1],
  ["INIT", 1], ["SAVED_R1", 1], ["PAGE", 1], ["ROW", 1], ["TMP", 1]
];
const slots = (count, fn) => Array.from({ length: count }, (_, index) => fn(index));

function directionTables() {
  const angle = (index) => index * Math.PI / 512;
  const trig = (fn) => slots(256, (n) => Math.max(1, Math.min(255, Math.round(256 * fn(angle(n))))));
  const project = (fn) => slots(256, (n) => Math.round(1040 + 64 * Math.log2(110.85 * Math.max(fn(angle(n)), 0.001))));
  const square = (offset) => slots(256, (n) => ((n + offset) ** 2) >> 10);
  const log = slots(256, (n) => n ? Math.round(64 * Math.log2(n / 256)) + 512 : 0);
  const projectionSin = project(Math.sin);
  const projectionCos = project(Math.cos);
  const tables = {
    SIN: trig(Math.sin), COS: trig(Math.cos), G0: square(-256), FH0: square(0), FH1: square(256),
    LOGLO: log.map((n) => n & 255), LOGHI: log.map((n) => n >> 8),
    TCLO: projectionCos.map((n) => n & 255), TCHI: projectionCos.map((n) => n >> 8),
    TSLO: projectionSin.map((n) => n & 255), TSHI: projectionSin.map((n) => n >> 8),
    EXP0: slots(256, (n) => Math.min(80, Math.round(2 ** (n / 64)))),
    EXP1: slots(256, (n) => Math.min(80, Math.round(2 ** ((n + 256) / 64)))),
    CLAMP: slots(256, (n) => n < 128 ? Math.min(n, 8) : 0),
    BOT1: slots(256, (n) => {
      const size = Math.min(n & 15, 8);
      return size === 0 ? 1 : (n & 240) + (size === 8 ? 8 : 8 + size);
    }),
    BOT2: slots(256, (n) => {
      const size = Math.min(n & 15, 8);
      return size === 0 ? 128 : 128 + ((n >> 4) * 8) + (size & 7);
    }),
    SHADE: [...Array(32).fill(0), ...slots(96, (n) => n >= 22 ? 0 : 1), ...slots(96, (n) => n >= 22 ? 1 : 2)],
    COLTAB: [...Array(32).fill(0), ...slots(20, (n) => n % 4 < 3 ? (1 + Math.floor(n / 4) * 3 + n % 4) * 16 : 0)]
  };
  const rayAngles = slots(32, (n) => Math.round(Math.atan((n - 15.5) / 27.713) * 512 / Math.PI));
  return {
    tables,
    offsets: rayAngles.flatMap((n, i) => i === 31 ? [0, 0] : [
      (rayAngles[i + 1] - n) & 255, Math.round(-64 * Math.log2(Math.cos(angle(rayAngles[i + 1]))))
    ])
  };
}

const CAST_ENTRY = `
AMY_RAY_VIEW:
    ld hl,(AMY_RAY_PX)
    ld a,h
    cp 32
    jr nc,AMY_RAY_VOID
    ld e,a
    ld hl,(AMY_RAY_PY)
    ld a,(AMY_RAY_MAP_HEIGHT)
    cp h
    jr z,AMY_RAY_VOID
    jr c,AMY_RAY_VOID
    ld a,(AMY_RAY_MAP_PAGE)
    add a,h
    ld d,a
    ld a,(de)
    inc a
    jr nz,AMY_RAY_VOID
    push ix
    call AMY_RAY_CAST
    pop ix
    ret
AMY_RAY_VOID:
    ld hl,AMY_RAY_COLUMNS
    ld b,64
    xor a
AMY_RAY_VOID_LOOP:
    ld (hl),a
    inc hl
    djnz AMY_RAY_VOID_LOOP
    ret
`;

const DRAW = `
AMY_RAY_DRAW:
    ld a,(AMY_RAY_INIT)
    or a
    jr nz,AMY_RAY_READY
    ld a,(VDP_R1_SHADOW)
    ld (AMY_RAY_SAVED_R1),a
    and $BF
    ld (VDP_R1_SHADOW),a
    ld b,1
    ld c,a
    call WRITE_REGISTER
    call AMY_RAY_INIT_ART
    ld hl,$1A80
    call AMY_RAY_FLOOR
    ld hl,$1E80
    call AMY_RAY_FLOOR
    ld a,$1C
    ld (AMY_RAY_PAGE),a
AMY_RAY_READY:
    xor a
    ld (AMY_RAY_ROW),a
AMY_RAY_DRAW_ROW:
    ld a,(AMY_RAY_ROW)
    call AMY_RAY_ROW_ADDRESS
    call AMY_RAY_ROW_DEPTH
    ld de,AMY_RAY_COLUMNS
    ld h,AMY_RAY_CLAMP_PAGE
    ld b,32
AMY_RAY_TOP:
    ld a,(de)
    inc de
    sub c
    ld l,a
    ld a,(de)
    inc de
    or (hl)
    out ($BE),a
    djnz AMY_RAY_TOP
    ld a,(AMY_RAY_ROW)
    ld b,a
    ld a,19
    sub b
    call AMY_RAY_ROW_ADDRESS
    call AMY_RAY_ROW_DEPTH
    ld a,(AMY_RAY_ROW)
    cp 4
    ld a,AMY_RAY_BOT2_PAGE
    jr c,AMY_RAY_BOTTOM_TABLE
    ld a,AMY_RAY_BOT1_PAGE
AMY_RAY_BOTTOM_TABLE:
    ld d,a
    ld hl,AMY_RAY_COLUMNS
    ld b,32
AMY_RAY_BOTTOM:
    ld a,(hl)
    inc hl
    sub c
    push hl
    ld h,AMY_RAY_CLAMP_PAGE
    ld l,a
    ld a,(hl)
    pop hl
    or (hl)
    inc hl
    ld e,a
    ld a,(de)
    out ($BE),a
    djnz AMY_RAY_BOTTOM
    ld hl,AMY_RAY_ROW
    inc (hl)
    ld a,(hl)
    cp 10
    jp nz,AMY_RAY_DRAW_ROW
    ; A fresh blank guarantees the completed hidden page flips in blanking.
    in a,($BF)
AMY_RAY_WAIT:
    in a,($BF)
    rlca
    jr nc,AMY_RAY_WAIT
    ld a,(AMY_RAY_PAGE)
    rrca
    rrca
    and 7
    ld c,a
    ld b,2
    call WRITE_REGISTER
    ld a,(AMY_RAY_PAGE)
    xor 4
    ld (AMY_RAY_PAGE),a
    ld a,(AMY_RAY_INIT)
    or a
    ret nz
    inc a
    ld (AMY_RAY_INIT),a
    ld a,(AMY_RAY_SAVED_R1)
    ld (VDP_R1_SHADOW),a
    ld b,1
    ld c,a
    jp WRITE_REGISTER
AMY_RAY_ROW_DEPTH:
    ld a,(AMY_RAY_ROW)
    add a,a
    add a,a
    add a,a
    ld c,a
    ld a,72
    sub c
    ld c,a
    ret
AMY_RAY_ROW_ADDRESS:
    ld l,a
    ld h,0
    add hl,hl
    add hl,hl
    add hl,hl
    add hl,hl
    add hl,hl
    ld a,(AMY_RAY_PAGE)
    add a,h
    ld h,a
    jp AMY_RAY_GIADDR
AMY_RAY_FLOOR:
    call AMY_RAY_GIADDR
    ld b,128
    ld a,128
AMY_RAY_FLOOR_LOOP:
    out ($BE),a
    nop
    djnz AMY_RAY_FLOOR_LOOP
    ret
`;

export function createRaycastHelpers({ reserveRam, loadWord, loadByte, constantValue,
  dataBlocks, fixedData, runtimeDeclarations, runtimeInitRecords, supported }) {
  let columns = null;
  let palette = null;
  const maps = new Map();
  let usedDraw = false;
  let usedRawDraw = false;
  const failure = (log) => ({ handled: true, ok: false, log });
  const success = (lines) => ({ handled: true, ok: true, lines });

  function compile(line, rawLine, mode, nmiOff, rawForm = null) {
    if (!/^(?:raycast\s+view|draw\s+columns)\b/i.test(line)) return { handled: false };
    if (!supported) return failure("Raycasting requires a ColecoVision cartridge with fixed ROM.");
    const cast = /^raycast\s+view\s+map\s+(\w+)\s+at\s+([^,]+),\s*(.+?)\s+heading\s+(.+?)\s+into\s+([a-z_]\w*)$/i.exec(line);
    if (cast) {
      const [, name, x, y, angle, output] = cast;
      const xCode = loadWord(x.trim());
      const yCode = loadWord(y.trim());
      const angleCode = loadByte("a", angle.trim());
      if (!xCode || !yCode || !angleCode) return failure("Raycast needs two 8.8 positions and a byte heading.");
      if (columns && columns !== output.toLowerCase()) return failure("Use one raycast column buffer per cartridge.");
      if (!columns) {
        let address;
        try {
          address = reserveRam(RAY + "COLUMNS", 64, rawLine, { alignment: 64 });
          const state = reserveRam(RAY + "STATE", WORK.reduce((total, [, size]) => total + size, 0), rawLine);
          runtimeInitRecords.push({ address, bytes: Array(64).fill(0) });
          let offset = 0;
          for (const [field, size] of WORK) {
            runtimeDeclarations.push(RAY + field + " equ " + (state + offset));
            if (field === "INIT") runtimeInitRecords.push({ address: state + offset, bytes: [0] });
            offset += size;
          }
        } catch (error) {
          return failure(error.message);
        }
        runtimeDeclarations.push(RAY + "COLUMNS equ " + address, RAY + "COL_END equ " + ((address + 64) & 255));
        columns = output.toLowerCase();
      }
      const key = name.toLowerCase();
      if (!maps.has(key)) maps.set(key, { name, label: RAY + "MAP_" + maps.size });
      const { label } = maps.get(key);
      return success([
        ...xCode, "    ld (AMY_RAY_PX),hl",
        ...yCode, "    ld (AMY_RAY_PY),hl",
        ...angleCode, "    ld (AMY_RAY_HEADING),a",
        "    ld a," + label + "_PAGE", "    ld (AMY_RAY_MAP_PAGE),a",
        "    ld a," + label + "_HEIGHT", "    ld (AMY_RAY_MAP_HEIGHT),a",
        "    call AMY_RAY_VIEW"
      ]);
    }
    const draw = /^draw\s+columns\s+(\w+)\s+with\s+variants\s+(\w+)$/i.exec(line);
    if (!draw) return failure("Use raycast view map Map at X, Y heading H into Columns or draw columns Columns with variants Palette.");
    if (columns !== draw[1].toLowerCase()) return failure("Draw columns needs a preceding raycast view into " + draw[1] + ".");
    if (mode && mode !== "mode2_text") return failure("Draw columns requires mode 2 screen.");
    if (!nmiOff) return failure("Use nmi off before draw columns so the renderer owns VBlank and VDP access.");
    if (palette && palette.toLowerCase() !== draw[2].toLowerCase()) return failure("Use one wall palette per cartridge.");
    // `raw draw columns`: the programmer owns the window, so the renderer neither reads the VDP
    // status nor waits for a fresh vertical blank before the page flip. One renderer per cartridge.
    const rawDraw = Boolean(rawForm?.explicit);
    if (usedDraw && rawDraw !== usedRawDraw) return failure("Use either draw columns or raw draw columns in one cartridge, not both.");
    usedRawDraw = rawDraw;
    palette = draw[2];
    usedDraw = true;
    return success(["    push ix", "    push iy", "    call AMY_RAY_DRAW", "    pop iy", "    pop ix"]);
  }

  function finish() {
    if (!columns) return null;
    const read = (name) => [...dataBlocks].find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
      ?.map((value) => constantValue(value));
    const bytesIn = (values, max) => values.every((value) => Number.isInteger(value) && value >= 0 && value <= max);
    const emit = (label, values) => {
      fixedData.push(label + ":");
      for (let offset = 0; offset < values.length; offset += 32) {
        fixedData.push("    db " + values.slice(offset, offset + 32).join(","));
      }
    };
    const aligned = (label) => fixedData.push("    align 256", label + "_PAGE equ " + label + " / 256");
    fixedData.push(...CAST_ENTRY.trim().split("\n"), ...RAYCAST_CORE_ASM.trim().split("\n"));
    if (usedDraw) {
      const pairs = read(palette);
      if (!pairs || pairs.length !== 30 || !bytesIn(pairs, 15)) {
        return palette + " needs 30 color nibbles in data bytes, three two-color variants for each of five wall materials.";
      }
      const drawLines = DRAW.trim().split("\n");
      if (usedRawDraw) {
        const wait = drawLines.findIndex((entry) => entry.trim() === "AMY_RAY_WAIT:");
        // in a,($BF) / AMY_RAY_WAIT: / in a,($BF) / rlca / jr nc,AMY_RAY_WAIT
        if (wait < 1 || drawLines[wait - 1].trim() !== "in a,($BF)" || drawLines[wait + 3].trim() !== "jr nc,AMY_RAY_WAIT") {
          return "Internal error: the raycast renderer's vertical-blank wait was not found.";
        }
        drawLines.splice(wait - 1, 5);
      }
      fixedData.push(...drawLines, ...RAYCAST_ART_ASM.trim().split("\n"));
      emit(RAY + "GIPAIRS", [1, 1, ...pairs]);
      emit(RAY + "GICEIL0", [1, 1, 1, 1, 1, 1, 1, 1]);
      emit(RAY + "GICEIL1", [1, 1, 1, 1, 1, 1, 1, 1]);
      emit(RAY + "GIFLOOR1", [1, 1, 1, 4, 1, 1, 4, 1]);
      emit(RAY + "GIFLOOR2", [4, 1, 4, 4, 4, 1, 4, 4]);
    }
    for (const { name, label } of maps.values()) {
      const map = read(name);
      const height = map?.length / 32;
      if (!Number.isInteger(height) || height < 3 || height > 32 ||
        !bytesIn(map, 255) || map.some((tile, index) => tile > 4 &&
          (tile !== 255 || index < 32 || index >= map.length - 32 || index % 32 === 0 || index % 32 === 31))) {
        return name + " needs 32 columns by 3–32 rows in data bytes, with wall tiles 0–4, open tiles 255 and a closed border.";
      }
      aligned(label);
      fixedData.push(label + "_HEIGHT equ " + height, label + ":");
      for (let row = 0; row < height; row += 1) {
        fixedData.push("    db " + map.slice(row * 32, (row + 1) * 32).join(","));
        if (row + 1 < height) fixedData.push("    ds 224,0");
      }
    }
    const { tables, offsets } = directionTables();
    emit(RAY + "COLOFF", offsets);
    fixedData.push("    align 256");
    for (const [table, values] of Object.entries(tables)) {
      if (!usedDraw && ["CLAMP", "BOT1", "BOT2"].includes(table)) continue;
      const label = RAY + table;
      fixedData.push(label + "_PAGE equ " + label + " / 256");
      emit(label, values);
      if (values.length < 256 && table !== "COLTAB") fixedData.push("    ds " + (256 - values.length) + ",0");
    }
    return null;
  }
  return { compile, finish, get active() { return columns !== null; } };
}
