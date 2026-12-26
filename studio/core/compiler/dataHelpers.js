export function createDataHelpers(ctx) {
  const {
    tryEvaluateConstantExpression,
    ensureDataAsmSymbol,
    rewriteUserSymbolsInExpression,
    dataLengths,
    dataBlocks,
    dataWordTables,
    romData,
    fixedRomData,
    fixedDataNames,
    dataAlignments,
    getInData,
    setInData
  } = ctx;

  function normalizeDataToken(token) {
    const trimmed = token.trim();
    if (!trimmed) return null;
    if (/^\$[0-9A-Fa-f]+$/.test(trimmed)) return trimmed.toUpperCase();
    if (/^0x[0-9A-Fa-f]+$/i.test(trimmed)) return `$${trimmed.slice(2).toUpperCase()}`;
    if (/^-?[0-9]+$/.test(trimmed)) return trimmed;
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) return trimmed;
    return false;
  }

  function parseBitmapLine(line) {
    const match = String(line).trim().match(/^(?:bitmap\s+)?\"([^\"]+)\"$/i);
    return match ? match[1] : null;
  }

  function bitmapCharToBit(ch) {
    return ch === "0" || ch === "_" || ch === " " || ch === "." ? 0 : 1;
  }

  function encodeBitmap8Row(rowText, rawLine) {
    if (rowText.length !== 8) throw new Error(`BITMAP row must be 8 pixels for bitmap8 data: ${rawLine}`);
    let value = 0;
    for (let index = 0; index < 8; index++) {
      if (bitmapCharToBit(rowText[index])) value |= 0x80 >> index;
    }
    return `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
  }

  function encodeSprite16Row(rowText, rawLine) {
    if (rowText.length !== 16) throw new Error(`BITMAP row must be 16 pixels for sprite16 data: ${rawLine}`);
    let value = 0;
    for (let index = 0; index < 16; index++) {
      if (bitmapCharToBit(rowText[index])) value |= 0x8000 >> index;
    }
    return {
      left: `$${((value >> 8) & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`,
      right: `$${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`
    };
  }

  function appendBitmapRow(block, rowText, rawLine) {
    if (block.layout === "bitmap8") {
      block.values.push(encodeBitmap8Row(rowText, rawLine));
      return;
    }
    if (block.layout === "sprite16") {
      const encoded = encodeSprite16Row(rowText, rawLine);
      block.leftRows.push(encoded.left);
      block.rightRows.push(encoded.right);
      return;
    }
    throw new Error(`BITMAP rows require a bitmap-enabled data block: ${rawLine}`);
  }

  function encodeCharEscape(token, rawLine) {
    const normalized = String(token || "").trim().replace(/^byte\s*:\s*/i, "");
    if (!normalized) throw new Error(`Empty character data escape: ${rawLine}`);
    const value = tryEvaluateConstantExpression(normalized);
    if (Number.isInteger(value) && value >= 0 && value <= 0xFF) {
      return formatDataByteLiteral(value);
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(normalized)) {
      return normalized;
    }
    if (Number.isInteger(value)) {
      throw new Error(`Character data escape must resolve to one byte: {${token}} in ${rawLine}`);
    }
    throw new Error(`Character data escape must be a byte literal or constant: {${token}} in ${rawLine}`);
  }

  function encodeCharRow(rowText, rawLine) {
    const out = [];
    for (let index = 0; index < rowText.length; index += 1) {
      if (rowText[index] === "{" && rowText[index + 1] === "{") {
        out.push(formatDataByteLiteral("{".charCodeAt(0)));
        index += 1;
        continue;
      }
      if (rowText[index] === "}" && rowText[index + 1] === "}") {
        out.push(formatDataByteLiteral("}".charCodeAt(0)));
        index += 1;
        continue;
      }
      if (rowText[index] === "{") {
        const end = rowText.indexOf("}", index + 1);
        if (end < 0) throw new Error(`Unclosed character data escape: ${rawLine}`);
        out.push(encodeCharEscape(rowText.slice(index + 1, end), rawLine));
        index = end;
        continue;
      }
      const value = rowText.charCodeAt(index);
      if (value < 0 || value > 0xFF) throw new Error(`Character data only supports byte-sized character codes: ${rawLine}`);
      out.push(formatDataByteLiteral(value));
    }
    return out;
  }

  function appendCharRow(block, rowText, rawLine) {
    if (block.layout !== "chars") throw new Error(`Text rows require a chars data block.`);
    block.values.push(...encodeCharRow(rowText, rawLine));
  }

  function normalizeWordDataToken(token) {
    const trimmed = token.trim();
    if (!trimmed) return null;
    const addressOf = trimmed.match(/^@([A-Za-z_][A-Za-z0-9_]*)(?:\s*([+-])\s*(\$[0-9A-Fa-f]+|0x[0-9A-Fa-f]+|[0-9]+))?$/i);
    if (addressOf) {
      let offset = 0;
      if (addressOf[3]) {
        const rawOffset = addressOf[3];
        const magnitude = /^\$/i.test(rawOffset)
          ? Number.parseInt(rawOffset.slice(1), 16)
          : /^0x/i.test(rawOffset)
            ? Number.parseInt(rawOffset.slice(2), 16)
            : Number.parseInt(rawOffset, 10);
        offset = addressOf[2] === "-" ? -magnitude : magnitude;
      }
      if (!Number.isInteger(offset) || offset < -0xFFFF || offset > 0xFFFF) return false;
      return { kind: "address", name: addressOf[1], offset };
    }
    if (/^\$[0-9A-Fa-f]+$/.test(trimmed)) return { kind: "value", text: trimmed.toUpperCase() };
    if (/^0x[0-9A-Fa-f]+$/i.test(trimmed)) return { kind: "value", text: `$${trimmed.slice(2).toUpperCase()}` };
    if (/^-?[0-9]+$/.test(trimmed)) {
      const value = Number.parseInt(trimmed, 10);
      if (!Number.isInteger(value) || value < -32768 || value > 0xFFFF) return false;
      return { kind: "value", text: String(value & 0xFFFF) };
    }
    return false;
  }

  function appendWordDataTokens(block, tokenText, rawLine) {
    const tokens = String(tokenText).trim().split(",").map(normalizeWordDataToken);
    if (tokens.some((token) => token === false)) {
      throw new Error(`Invalid word table entry (use @Label, $xxxx, or a signed/unsigned decimal word): ${rawLine}`);
    }
    block.values.push(...tokens.filter(Boolean));
  }

  function looksLikeWordDataTokens(tokenText) {
    const trimmed = String(tokenText).trim();
    if (!trimmed) return false;
    const tokens = trimmed.split(",").map(normalizeWordDataToken);
    return tokens.length > 0 && !tokens.some((token) => token === false);
  }

  function splitDataTokens(tokenText) {
    return String(tokenText)
      .trim()
      .replace(/^db\s+/i, "")
      .replace(/,/g, " ")
      .split(/\s+/)
      .map((token) => token.trim())
      .filter(Boolean);
  }

  function splitDataEntries(tokenText) {
    const text = String(tokenText).trim().replace(/^db\s+/i, "");
    if (!text.includes(",")) return splitDataTokens(text);
    return text.split(",").map((entry) => entry.trim()).filter(Boolean);
  }

  function normalizeDataValue(entry) {
    const text = String(entry).trim();
    if (text.startsWith("#")) {
      const word = text.slice(1).trim();
      return word ? `#${word}` : false;
    }
    const normalized = normalizeDataToken(entry);
    if (normalized) return normalized;
    const value = tryEvaluateConstantExpression(String(entry).trim());
    return Number.isInteger(value) ? String(entry).trim() : false;
  }

  function parseDataRepeatCountToken(token) {
    const raw = String(token || "").trim();
    if (!raw) return null;
    let value = null;
    if (/^\$[0-9A-Fa-f]+$/.test(raw)) value = parseInt(raw.slice(1), 16);
    else if (/^0x[0-9A-Fa-f]+$/i.test(raw)) value = parseInt(raw.slice(2), 16);
    else if (/^[0-9]+$/.test(raw)) value = parseInt(raw, 10);
    return Number.isInteger(value) && value >= 0 ? value : null;
  }

  function appendDataTokens(block, tokenText, rawLine) {
    const tokens = splitDataEntries(tokenText);
    const values = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const repeatEntry = String(tokens[index]).match(/^(.*?)\s+count\s+(\S+)$/i);
      const valueEntry = repeatEntry ? repeatEntry[1].trim() : tokens[index];
      const token = normalizeDataValue(valueEntry);
      if (!token || token === false) {
        throw new Error(`Invalid data byte list: ${rawLine}`);
      }
      if (repeatEntry) {
        const repeat = parseDataRepeatCountToken(repeatEntry[2]);
        if (repeat == null) {
          throw new Error(`Invalid data repeat count: ${rawLine}`);
        }
        for (let j = 0; j < repeat; j += 1) values.push(token);
      } else if (/^count$/i.test(tokens[index + 1] || "")) {
        const repeat = parseDataRepeatCountToken(tokens[index + 2]);
        if (repeat == null) {
          throw new Error(`Invalid data repeat count: ${rawLine}`);
        }
        for (let j = 0; j < repeat; j += 1) values.push(token);
        index += 2;
      } else {
        values.push(token);
      }
    }
    block.values.push(...values);
  }

  function looksLikeDataTokens(tokenText) {
    if (/^\s*data\s+/i.test(String(tokenText || ""))) return false;
    const tokens = splitDataEntries(tokenText);
    if (!tokens.length) return false;
    for (let index = 0; index < tokens.length; index += 1) {
      const repeatEntry = String(tokens[index]).match(/^(.*?)\s+count\s+(\S+)$/i);
      const token = normalizeDataValue(repeatEntry ? repeatEntry[1].trim() : tokens[index]);
      if (!token || token === false) return false;
      if (repeatEntry) {
        if (parseDataRepeatCountToken(repeatEntry[2]) == null) return false;
      } else if (/^count$/i.test(tokens[index + 1] || "")) {
        const repeat = parseDataRepeatCountToken(tokens[index + 2]);
        if (repeat == null) return false;
        index += 2;
      }
    }
    return true;
  }

  function formatDataByteLiteral(value) {
    return `$${(Number(value) & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`;
  }

  function expandDataValueToken(token, blockName, item = null) {
    const normalized = String(token).trim();
    const explicitWord = normalized.startsWith("#");
    const numeric = tryEvaluateConstantExpression(explicitWord ? normalized.slice(1) : normalized);
    if (explicitWord && (!Number.isInteger(numeric) || numeric < -32768 || numeric > 0xFFFF)) {
      throw new Error(`Data block ${blockName}${item == null ? "" : ` item ${item}`}: ${normalized} must be a compile-time word value (-32768 to 65535).`);
    }
    if (numeric === null) return [normalized];
    if (!explicitWord && numeric >= -128 && numeric <= 0xFF) {
      return [formatDataByteLiteral(numeric)];
    }
    if (numeric >= -32768 && numeric <= 0xFFFF) {
      const word = numeric & 0xFFFF;
      return [
        formatDataByteLiteral(word & 0xFF),
        formatDataByteLiteral((word >> 8) & 0xFF)
      ];
    }
    throw new Error(`Data block ${blockName} literal out of supported range: ${normalized}`);
  }

  function flushDataBlock() {
    const inData = getInData();
    if (!inData) return;
    const { name } = inData;
    const destination = fixedDataNames.has(name.toLowerCase()) ? fixedRomData : romData;
    const alignment = dataAlignments?.get(name.toLowerCase());
    if (alignment > 1) destination.push(`    align ${alignment}`);
    if (inData.layout === "words") {
      const { values } = inData;
      if (!values.length) {
        throw new Error(`Word table ${name} is empty.`);
      }
      const asmName = ensureDataAsmSymbol(name);
      const asmEntries = values.map((entry) => {
        if (entry.kind !== "address") return entry.text;
        const symbol = rewriteUserSymbolsInExpression(entry.name);
        if (!entry.offset) return symbol;
        return `${symbol}${entry.offset > 0 ? "+" : ""}${entry.offset}`;
      });
      dataWordTables?.set(name, { length: values.length, entries: asmEntries });
      destination.push(`${asmName}:`);
      for (let index = 0; index < asmEntries.length; index += 4) {
        destination.push(`    dw ${asmEntries.slice(index, index + 4).join(",")}`);
      }
      setInData(null);
      return;
    }
    if (inData.layout === "sprite16") {
      if (!inData.leftRows.length || !inData.rightRows.length) {
        throw new Error(`Data block ${name} is empty.`);
      }
      if (inData.leftRows.length !== inData.rightRows.length || (inData.leftRows.length % 16) !== 0) {
        throw new Error(`sprite16 data block ${name} must contain 16 bitmap rows per sprite.`);
      }
      inData.values = [];
      for (let index = 0; index < inData.leftRows.length; index += 16) {
        inData.values.push(...inData.leftRows.slice(index, index + 16));
        inData.values.push(...inData.rightRows.slice(index, index + 16));
      }
    }
    const { values } = inData;
    if (!values.length) {
      throw new Error(`Data block ${name} is empty.`);
    }
    const emittedValues = [];
    values.forEach((value, index) => {
      const bytes = expandDataValueToken(value, name, index + 1);
      if (bytes.length > 1 && !String(value).startsWith("#") && typeof process !== "undefined" && process.env?.AMY_AUDIT_WIDE_BYTES === "1") {
        process.emit("amy:wide-byte-data", { table: name, item: index + 1, value });
      }
      emittedValues.push(...bytes);
    });
    const asmName = ensureDataAsmSymbol(name);
    dataLengths.set(name, emittedValues.length);
    dataBlocks.set(name, [...emittedValues]);
    destination.push(`${asmName}:`);
    for (let index = 0; index < emittedValues.length; index += 8) {
      destination.push(`    db ${emittedValues.slice(index, index + 8).map(rewriteUserSymbolsInExpression).join(",")}`);
    }
    setInData(null);
  }

  return {
    normalizeDataToken,
    parseBitmapLine,
    bitmapCharToBit,
    encodeBitmap8Row,
    encodeSprite16Row,
    appendBitmapRow,
    appendCharRow,
    appendDataTokens,
    looksLikeDataTokens,
    appendWordDataTokens,
    looksLikeWordDataTokens,
    formatDataByteLiteral,
    expandDataValueToken,
    flushDataBlock
  };
}
