function packedPhases(bytes, plane) {
  const { columns, rows, shifted } = plane;
  const outputColumns = columns + Number(shifted);
  const columnBytes = rows * 8;
  const result = [];
  for (let phase = 0; phase < 8; phase += 1) {
    for (let column = 0; column < outputColumns; column += 1) {
      for (let row = 0; row < columnBytes; row += 1) {
        if (shifted) {
          const left = column > 0 ? bytes[(column - 1) * columnBytes + row] : 0;
          const right = column < columns ? bytes[column * columnBytes + row] : 0;
          result.push(((left << (8 - phase)) | (right >>> phase)) & 255);
        } else {
          const left = bytes[column * columnBytes + row];
          const right = bytes[((column + 1) % columns) * columnBytes + row];
          result.push(((left << phase) | (right >>> (8 - phase))) & 255);
        }
      }
    }
  }
  return result;
}

export function createScrollHelpers({ reserveRam, constantValue, loadWord, dataBlocks, romData, runtimeDeclarations, makeLabel, warn, supported }) {
  const planes = new Map();
  let usedFlush = false;

  const failure = (log) => ({ handled: true, ok: false, log });
  const success = (lines = []) => ({ handled: true, ok: true, lines });

  function compile(line, rawLine, nmiOff) {
    if (!/^(?:strip\s+\w+\s+from\b|shifted\s+tiles\b|scroll\s+strip\b|shift\s+tiles\b|put\s+shifted\s+(?!at\b)\w+\s+at\b|flush\s+vram\b)/i.test(line)) return { handled: false };
    if (!supported) return failure("Scrolling requires a stock ColecoVision cartridge or MegaCart fixed-bank build.");
    const strip = line.match(/^strip\s+(\w+)\s+from\s+(\w+)\s+columns\s+(\S+)\s+rows\s+(\S+)\s+at\s+(\S+)$/i);
    const object = line.match(/^shifted\s+tiles\s+(\w+)\s+from\s+(\w+)\s+size\s+(\S+?)\s*,\s*(\S+)\s+at\s+(\S+)$/i);
    if (strip || object) {
      const [, name, art, width, height, slot] = strip || object;
      const columns = constantValue(width) / (object ? 8 : 1);
      const rows = constantValue(height) / (object ? 8 : 1);
      const firstTile = constantValue(slot);
      const tiles = (columns + Number(Boolean(object))) * rows;
      if (!Number.isInteger(columns) || columns < 1 || columns > 32 ||
        (!object && (columns & (columns - 1))) ||
        ![1, 2, 4].includes(rows) || tiles > 32 ||
        !Number.isInteger(firstTile) || firstTile < 0 || firstTile + tiles > 256) {
        return failure("Invalid scroll geometry. Use a power-of-two strip width, 1, 2 or 4 tile rows, and up to 32 tile slots within 0–255.");
      }
      if (!/^[A-Za-z_]\w*$/.test(name) || planes.has(name.toLowerCase())) return failure("Duplicate or invalid scroll name: " + name);
      if ([...planes.values()].some((plane) => firstTile < plane.firstTile + plane.tiles && plane.firstTile < firstTile + tiles)) {
        return failure("Scroll tiles overlap an existing strip or shifted tile set: " + name);
      }
      const symbol = "AMY_SCROLL_" + planes.size;
      let address;
      try {
        address = reserveRam(symbol, 2, rawLine);
      } catch (error) {
        return failure(error.message);
      }
      runtimeDeclarations.push(symbol + "_POS equ " + address, symbol + "_PENDING equ " + (address + 1));
      planes.set(name.toLowerCase(), { name, art, columns, rows, firstTile, tiles, symbol, shifted: Boolean(object), placed: false });
      return success();
    }

    const queue = line.match(/^(scroll\s+strip|shift\s+tiles)\s+(\w+)\s+to\s+(.+)$/i);
    if (queue) {
      const [, command, name, value] = queue;
      const plane = planes.get(name.toLowerCase());
      if (!plane || plane.shifted !== /^shift\b/i.test(command)) return failure("Unknown strip or shifted tile set: " + name);
      const load = loadWord(value);
      if (!load) return failure("Expected an integer scroll position: " + rawLine);
      const queueChanged = makeLabel("ScrollChanged");
      const unchanged = makeLabel("ScrollUnchanged");
      // Bit 0 means pending; bit 1 distinguishes position zero from an uninitialized upload.
      return success([...load, "    ld a,l", "    and " + (plane.shifted ? 7 : plane.columns * 8 - 1),
        "    ld b,a", "    ld a,(" + plane.symbol + "_PENDING)", "    bit 1,a", "    jr z," + queueChanged,
        "    ld a,(" + plane.symbol + "_POS)", "    cp b", "    jr z," + unchanged, queueChanged + ":",
        "    ld a,b", "    ld (" + plane.symbol + "_POS),a", "    ld a,3",
        "    ld (" + plane.symbol + "_PENDING),a", unchanged + ":"]);
    }

    const placement = line.match(/^put\s+shifted\s+(\w+)\s+at\s+([^,]+),(.+)$/i);
    if (placement) {
      const [, name, x, y] = placement;
      const plane = planes.get(name.toLowerCase());
      if (!plane?.shifted) return failure("Unknown shifted tile set: " + name);
      const loadX = loadWord(x.trim());
      const loadY = loadWord(y.trim());
      if (!loadX || !loadY) return failure("Expected integer NAME coordinates: " + rawLine);
      plane.placed = true;
      return success([
        ...(nmiOff ? [] : ["    call AMY_VRAM_BEGIN"]),
        ...loadX, "    push hl", ...loadY, "    pop de",
        "    call " + plane.symbol + "_PUT",
        ...(nmiOff ? [] : ["    call AMY_VRAM_END"])
      ]);
    }

    if (/^flush\s+vram$/i.test(line) && planes.size) {
      usedFlush = true;
      return success(nmiOff
        ? ["    call AMY_SCROLL_FLUSH"]
        : ["    call AMY_VRAM_BEGIN", "    call AMY_SCROLL_FLUSH", "    call AMY_VRAM_END"]);
    }
    return failure("Invalid scrolling statement: " + rawLine);
  }

  function finish() {
    if (!planes.size) return null;
    const maxBytes = [...planes.values()].reduce((total, plane) => total + plane.tiles * 8, 0);
    if (usedFlush && maxBytes > 768) warn(`Scrolling can queue ${maxBytes} bytes in one flush. Stagger updates across frames to stay within the stock VDP budget.`);
    for (const plane of planes.values()) {
      const { name, art, columns, rows, firstTile, tiles, symbol, shifted, placed } = plane;
      const source = [...dataBlocks].find(([key]) => key.toLowerCase() === art.toLowerCase())?.[1];
      const bytes = source?.map((value) => constantValue(value));
      if (!bytes || bytes.length !== columns * rows * 8 ||
        bytes.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
        return name + " requires " + (columns * rows * 8) + " constant column-major pattern bytes in " + art + ".";
      }
      const byteCount = tiles * 8;
      const dataLabel = symbol + "_PHASES";
      const phases = packedPhases(bytes, plane);
      const emitBytes = (values) => {
        for (let index = 0; index < values.length; index += 16) {
          romData.push("    db " + values.slice(index, index + 16).join(","));
        }
      };
      romData.push(symbol + "_ADDRS:", "    dw " + Array.from({ length: 8 }, (_, index) => dataLabel + "+" + index * byteCount).join(","),
        dataLabel + ":");
      emitBytes(phases);
      if (usedFlush) {
        romData.push(symbol + "_SEND:", "    ld a,(" + symbol + "_PENDING)", "    bit 0,a", "    ret z",
          "    res 0,a", "    ld (" + symbol + "_PENDING),a", "    ld a,(" + symbol + "_POS)", "    ld c,a",
          "    and 7", "    add a,a", "    ld e,a", "    ld d,0", "    ld hl," + symbol + "_ADDRS",
          "    add hl,de", "    ld a,(hl)", "    inc hl", "    ld h,(hl)", "    ld l,a");
        const destination = firstTile * 8;
        if (shifted) {
          romData.push("    ld de," + destination, "    ld b," + (byteCount & 255), "    jp AMY_SCROLL_WRITE");
        } else {
          romData.push("    push hl", "    ld a,c", "    and 248",
            ...Array.from({ length: Math.log2(rows) }, () => "    add a,a"),
            "    ld e,a", "    ld d,0", "    add hl,de", "    ld a," + (byteCount & 255), "    sub e",
            "    ld b,a", "    ld a,e", "    push af", "    push bc", "    ld de," + destination,
            "    call AMY_SCROLL_WRITE", "    pop bc", "    pop af", "    pop hl", "    or a", "    ret z",
            "    ld e,b", "    ld d,0", "    push hl", "    ld hl," + destination, "    add hl,de",
            "    ex de,hl", "    pop hl", "    ld b,a", "    jp AMY_SCROLL_WRITE");
        }
      }
      if (placed) {
        romData.push(symbol + "_PUT:", "    ld a,h", "    or d", "    ret nz",
          "    ld a,e", "    cp " + (32 - columns), "    ret nc",
          "    ld a,l", "    cp " + (25 - rows), "    ret nc",
          ...Array.from({ length: 5 }, () => "    add hl,hl"),
          "    add hl,de", "    ld de,(VDP_NAME_SHADOW)", "    add hl,de", "    ex de,hl",
          "    ld hl," + symbol + "_NAMES");
        for (let row = 0; row < rows; row += 1) {
          romData.push("    ld b," + (columns + 1));
          if (row === rows - 1) romData.push("    jp AMY_SCROLL_WRITE");
          else romData.push("    push de", "    call AMY_SCROLL_WRITE", "    pop de", "    ex de,hl",
            "    ld bc,32", "    add hl,bc", "    ex de,hl");
        }
        romData.push(symbol + "_NAMES:");
        emitBytes(Array.from({ length: tiles }, (_, index) =>
          firstTile + (index % (columns + 1)) * rows + Math.floor(index / (columns + 1))));
      }
    }
    if (usedFlush) romData.push("AMY_SCROLL_FLUSH:", "AMY_OPTIMIZER_TIMING_BEGIN_SCROLL_FLUSH:",
      ...[...planes.values()].map(({ symbol }) => "    call " + symbol + "_SEND"),
      "AMY_OPTIMIZER_TIMING_END_SCROLL_FLUSH:", "    ret");
    if (usedFlush || [...planes.values()].some(({ placed }) => placed)) {
      // OUTI/JR keeps VRAM writes spaced during active display. The timing
      // markers also prevent optimizer profiles from changing that loop.
      romData.push("AMY_SCROLL_WRITE:", "AMY_OPTIMIZER_TIMING_BEGIN_SCROLL_WRITE:", "    ld a,e",
        "    out ($BF),a", "    ld a,d", "    or $40", "    out ($BF),a", "    ld c,$BE",
        "AMY_SCROLL_WRITE_LOOP:", "    outi", "    jr nz,AMY_SCROLL_WRITE_LOOP", "    ret",
        "AMY_OPTIMIZER_TIMING_END_SCROLL_WRITE:");
    }
    return null;
  }

  return { compile, finish };
}
