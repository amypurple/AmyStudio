import { checkDataDeprecation } from "./deprecations.js";
import { asmRepeatOpener } from "../../vendor/amyscvassembly/parserCore.js";

export function handleDataMetaStatement({
  line,
  rawLine,
  body,
  quantumSlots,
  state,
  parseBitmapLine,
  appendBitmapRow,
  appendCharRow,
  looksLikeDataTokens,
  appendDataTokens,
  looksLikeWordDataTokens,
  appendWordDataTokens,
  flushDataBlock,
  ensureAssetAsmSymbol,
  validateGlobalUserName,
  getRamLayout,
  parseCartridgeDirective
}) {
  const overlayAsmAliasRe = /\bAMY_(?:SCENE|OVERLAY)_[A-Za-z_][A-Za-z0-9_]*\b/i;
  const validateOverlayAsmText = (text, context) => {
    const alias = String(text || "").match(overlayAsmAliasRe)?.[0];
    return alias ? `${context} cannot reference reserved RAM-overlay alias '${alias}'.` : null;
  };
  const typeAliasMatch = line.match(/^define\s+([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
  if (typeAliasMatch) {
    return { handled: true, ok: true };
  }

  if (state.inData) {
    if (!line || line.startsWith(";") || line.startsWith("'")) {
      return { handled: true, ok: true };
    }
    const _depData = checkDataDeprecation(line, rawLine);
    if (_depData.handled) return _depData;
    if (/^end\s+data$/i.test(line)) {
      try {
        flushDataBlock();
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
      return { handled: true, ok: true };
    }
    if (state.inData.layout === "words") {
      if (looksLikeWordDataTokens(line)) {
        try {
          appendWordDataTokens(state.inData, line, rawLine.trim());
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        return { handled: true, ok: true };
      }
      try {
        flushDataBlock();
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
    }
  }

  if (state.inData) {
    const bitmapRow = parseBitmapLine(line);
    if (bitmapRow !== null) {
      try {
        if (state.inData.layout === "chars") {
          appendCharRow(state.inData, bitmapRow, rawLine.trim());
          return { handled: true, ok: true };
        }
        appendBitmapRow(state.inData, bitmapRow, rawLine.trim());
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
      return { handled: true, ok: true };
    }
    if (state.inData.layout === "chars") {
      try {
        flushDataBlock();
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
    } else if (looksLikeDataTokens(line)) {
      try {
        appendDataTokens(state.inData, line, rawLine.trim());
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
      return { handled: true, ok: true };
    }
    if (state.inData) {
      try {
        flushDataBlock();
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
    }
  }

  if (!line || line.startsWith(";") || line.startsWith("'")) {
    return { handled: true, ok: true };
  }

  if (state.inAsm) {
    const quantumSlot = rawLine.match(/^[\t ]*(?:nop|})[\t ]+' @amy-quantum-slot (\d+)$/i);
    const expansion = quantumSlot && quantumSlots?.get(Number(quantumSlot[1]));
    if (expansion) {
      state.asmBuffer.push(`.AMY_USER_ASM_LINE_${state.sourceLineNumber}:`,
        `; @amy-source-line ${state.sourceLineNumber}`,
        ...expansion.map((entry) => state.rewriteUserSymbolsInAsmLine(entry)));
      if (line !== "}") return { handled: true, ok: true };
    }
    if (line === "}") {
      if (state.asmTimedDepth) {
        return { handled: true, ok: false, log: `Line ${state.sourceLineNumber}: ASM block ended before .endtimed.` };
      }
      // Repeat blocks and macro bodies (`rept`/`repeat` ... `endm`/`endr`, `while` ... `wend`,
      // `macro` ... `endm`) are expanded by the assembler. The per-line marker labels would be
      // repeated with the body and stop the build with a duplicate-label error, so the lines
      // inside such a block carry only their source-line comment.
      {
        const BLOCK_OPEN = /^\.?(?:while|macro)(?:\s|$)/i;
        const REPEAT_CLOSE = /^\.?(?:endm|endr|rend|wend|endw)(?:\s|$)/i;
        let depth = 0;
        state.asmBuffer = state.asmBuffer.filter((entry) => {
          const text = String(entry || "").replace(/;.*$/, "").trim();
          if (/^\.AMY_USER_ASM_LINE_\d+:$/.test(text)) return depth === 0;
          if (asmRepeatOpener(text) || BLOCK_OPEN.test(text)) depth += 1;
          else if (REPEAT_CLOSE.test(text) && depth > 0) depth -= 1;
          return true;
        });
      }
      const emitsInlineData = state.asmBuffer.some((entry) =>
        /^\s*(?:\.?d(?:b|w|s)|defb|defw|defs|incbin)\b/i.test(String(entry || ""))
      );
      const substantiveAsm = state.asmBuffer.filter((entry) => !/^\s*(?:;|$)/.test(String(entry || "")));
      const emitsOnlyEqu = substantiveAsm.length > 0 && substantiveAsm.every((entry) =>
        /^\s*[A-Za-z_][A-Za-z0-9_]*\s+equ\b/i.test(String(entry || ""))
      );
      const emitsExecutableAsm = substantiveAsm.some((entry) => {
        const text = String(entry || "").replace(/;.*$/, "").trim();
        if (!text || /^[A-Za-z_.$?@][\w.$?@]*:$/.test(text)) return false;
        if (/^(?:AMY_OPTIMIZER_TIMING_|\.AMY_USER_ASM_LINE_)/i.test(text)) return false;
        if (/^(?:\.?d(?:b|w|s)|defb|defw|defs|incbin|org|align)\b/i.test(text)) return false;
        if (/^\.?(?:rept|repeat|endm|endr|rend)(?:\s|$)/i.test(text)) return false;
        if (/^[A-Za-z_][A-Za-z0-9_]*\s+equ\b/i.test(text)) return false;
        return true;
      });
      const markerId = Number.isInteger(state.sourceLineNumber) ? state.sourceLineNumber : 0;
      const markedAsm = state.asmRelax
        ? [
            `AMY_OPTIMIZER_TIMING_BEGIN_USER_ASM_${markerId}:`,
            `AMY_USER_ASM_RELAX_BEGIN_${markerId}:`,
            ...state.asmBuffer,
            `AMY_USER_ASM_RELAX_END_${markerId}:`,
            `AMY_OPTIMIZER_TIMING_END_USER_ASM_${markerId}:`
          ]
        : [
            `AMY_OPTIMIZER_TIMING_BEGIN_USER_ASM_${markerId}:`,
            ...state.asmBuffer,
            `AMY_OPTIMIZER_TIMING_END_USER_ASM_${markerId}:`
          ];
      // Inside a routine a block that is only data sits in the path of
      // execution: the CPU would run its bytes as instructions. It is moved
      // to the ROM data area unless the line just before it transfers
      // control (jp/jr/ret: the data is never reached; call/rst: the classic
      // "parameters after the call" idiom, which must stay in place).
      const previousCode = (() => {
        for (let index = body.length - 1; index >= 0; index -= 1) {
          const text = String(body[index] || "").replace(/;.*$/, "").trim();
          if (!text || /:$/.test(text)) continue;
          return text.toLowerCase();
        }
        return "";
      })();
      const dataOnly = (emitsInlineData && !emitsExecutableAsm) || emitsOnlyEqu;
      const reachedByFallThrough = !/^(?:jp|jr|ret|reti|retn|call|rst)\b/.test(previousCode) || /^(?:jp|jr|ret)\s+(?:n?z|n?c|p[oe]?|m)\b/.test(previousCode);
      if (dataOnly && (!state.insideRoutine || (emitsInlineData && reachedByFallThrough))) {
        state.detachedAsmData.push(...markedAsm);
      } else {
        if (state.asmNeedsImplicitStart) state.ensureImplicitStartForExecutable?.();
        body.push(...markedAsm);
      }
      state.asmBuffer = [];
      state.inAsm = false;
      state.asmRelax = false;
      state.asmTimedDepth = 0;
    } else {
      const asmLine = rawLine.replace(/^  /, "");
      if (/^\.timed(?:\s*;.*)?\s*$/i.test(asmLine.trim())) {
        if (state.asmTimedDepth) {
          return { handled: true, ok: false, log: `Line ${state.sourceLineNumber}: nested .timed regions are not supported.` };
        }
        state.asmTimedDepth = 1;
        state.asmBuffer.push(`AMY_USER_ASM_TIMED_BEGIN_${state.sourceLineNumber}:`);
        return { handled: true, ok: true };
      }
      if (/^\.endtimed(?:\s*;.*)?\s*$/i.test(asmLine.trim())) {
        if (!state.asmTimedDepth) {
          return { handled: true, ok: false, log: `Line ${state.sourceLineNumber}: .endtimed has no matching .timed in this ASM block.` };
        }
        state.asmBuffer.push(`AMY_USER_ASM_TIMED_END_${state.sourceLineNumber}:`);
        state.asmTimedDepth = 0;
        return { handled: true, ok: true };
      }
      const overlayAliasError = validateOverlayAsmText(asmLine, "Inline ASM");
      if (overlayAliasError) return { handled: true, ok: false, log: overlayAliasError };
      const nameFirstMacro = asmLine.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s+macro(?:\s+.*)?$/i);
      if (nameFirstMacro) {
        return {
          handled: true,
          ok: false,
          log: `Line ${state.sourceLineNumber}: ASM macros use 'macro ${nameFirstMacro[1]} params', not '${nameFirstMacro[1]} macro params'. Offending line: ${rawLine.trim()}`
        };
      }
      // Directives the assembler reads and then ignores: the lines they should have left out or
      // cut off would be assembled without any message.
      const ignoredDirective = asmLine.replace(/;.*$/, "").trim().match(/^\.?(cond|endc|end)$|^\.?(cond)\s/i);
      if (ignoredDirective) {
        const word = (ignoredDirective[1] || ignoredDirective[2]).toLowerCase();
        return {
          handled: true,
          ok: false,
          log: `Line ${state.sourceLineNumber}: inline ASM: '${word}' is not carried out by the assembler (it would be skipped without a message). ${word === "end" ? "Close the block with } instead" : "Use 'if <expression>' ... 'endif'"}. Offending line: ${rawLine.trim()}`
        };
      }
      const asmEqu = asmLine.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s+equ\b/i);
      if (asmEqu && typeof state.registerInlineAsmSymbol === "function") {
        state.registerInlineAsmSymbol(asmEqu[1]);
      }
      const asmLabel = asmLine.trim().match(/^([A-Za-z_][A-Za-z0-9_]*):/);
      const collision = asmLabel && typeof state.describeGlobalNameCollision === "function"
        ? state.describeGlobalNameCollision(asmLabel[1])
        : null;
      if (collision) {
        return {
          handled: true,
          ok: false,
          log: `Inline ASM label '${asmLabel[1]}' collides with existing Amy ${collision}. Rename the ASM label, for example '${asmLabel[1]}Sound' or '${asmLabel[1]}Data'. Offending line: ${rawLine}`
        };
      }
      try {
        const sourceMarker = Number.isInteger(state.sourceLineNumber)
          ? [`.AMY_USER_ASM_LINE_${state.sourceLineNumber}:`, `; @amy-source-line ${state.sourceLineNumber}`]
          : [];
        state.asmBuffer = [...state.asmBuffer, ...sourceMarker, state.rewriteUserSymbolsInAsmLine(asmLine)];
      } catch (error) {
        const linePrefix = Number.isInteger(state.sourceLineNumber)
          ? `Line ${state.sourceLineNumber}: `
          : "";
        return {
          handled: true,
          ok: false,
          log: `${linePrefix}${String(error.message || error)} Offending line: ${rawLine.trim()}`
        };
      }
    }
    return { handled: true, ok: true };
  }

  if (/^asm(?:\s+relax)?\s*\{$/i.test(line)) {
    state.asmNeedsImplicitStart = Boolean(state.needsImplicitStart);
    state.inAsm = true;
    state.asmRelax = /^asm\s+relax\s*\{$/i.test(line);
    state.asmTimedDepth = 0;
    return { handled: true, ok: true };
  }

  const includeAsm = line.match(/^include\s+asm\s+"([^"]+)"$/i)
    || line.match(/^include\s+"([^"]+\.(?:asm|inc|s))"$/i);
  if (includeAsm) {
    const includePath = includeAsm[1].replace(/\\/g, "/");
    const includeText = state.resolveAsmInclude?.(includePath);
    if (includeText == null && state.hasRamOverlay) {
      return { handled: true, ok: false, log: `Cannot verify ASM include '${includePath}' for reserved RAM-overlay aliases.` };
    }
    const overlayAliasError = validateOverlayAsmText(includeText, `ASM include '${includePath}'`);
    if (overlayAliasError) return { handled: true, ok: false, log: overlayAliasError };
    state.detachedAsmData.push(`include "${includePath}" ; @amy-preserve-include`);
    return { handled: true, ok: true };
  }

  const asset = line.match(/^asset\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+"([^"]+)"(?:\s+codec\s+([A-Za-z0-9_]+))?/i);
  if (asset) {
    ensureAssetAsmSymbol(asset[1]);
    state.assets.push({ name: asset[1], path: asset[2], codec: (asset[3] || "raw").toLowerCase() });
    return { handled: true, ok: true };
  }

  const dataColon = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+bytes\s*:\s*(.+)$/i);
  if (dataColon) {
    return {
      handled: true,
      ok: false,
      log: `Use 'data ${dataColon[1]} bytes ${dataColon[2]}' or 'data ${dataColon[1]} bytes = ${dataColon[2]}'. Amy keeps ':' for labels.`
    };
  }

  const dataInline = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+bytes(?:\s*=\s*|\s+)(.+)$/i);
  if (dataInline) {
    const name = dataInline[1];
    const nameError = validateGlobalUserName(name, "Data block", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    const block = { name, values: [] };
    try {
      appendDataTokens(block, dataInline[2], rawLine.trim());
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    state.inData = block;
    try {
      flushDataBlock();
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    return { handled: true, ok: true };
  }

  const dataWordsStart = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+words$/i);
  if (dataWordsStart) {
    const name = dataWordsStart[1];
    const nameError = validateGlobalUserName(name, "Word table", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    state.inData = { name, values: [], layout: "words" };
    return { handled: true, ok: true };
  }

  const dataWordsInline = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+words(?:\s*=\s*|\s+)(.+)$/i);
  if (dataWordsInline) {
    const name = dataWordsInline[1];
    const nameError = validateGlobalUserName(name, "Word table", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    const block = { name, values: [], layout: "words" };
    try {
      appendWordDataTokens(block, dataWordsInline[2], rawLine.trim());
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    state.inData = block;
    try {
      flushDataBlock();
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    return { handled: true, ok: true };
  }

  const dataCharsInline = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+chars\s+("[^"]*")$/i);
  if (dataCharsInline) {
    const name = dataCharsInline[1];
    const nameError = validateGlobalUserName(name, "Data block", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    const row = parseBitmapLine(dataCharsInline[2]);
    const block = { name, values: [], layout: "chars", leftRows: [], rightRows: [] };
    try {
      appendCharRow(block, row, rawLine.trim());
      state.inData = block;
      flushDataBlock();
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    return { handled: true, ok: true };
  }

  const dataBitmapStart = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+(bitmap8|sprite16|chars)$/i);
  if (dataBitmapStart) {
    const name = dataBitmapStart[1];
    const nameError = validateGlobalUserName(name, "Data block", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    state.inData = { name, values: [], layout: dataBitmapStart[2].toLowerCase(), leftRows: [], rightRows: [] };
    return { handled: true, ok: true };
  }

  const dataStart = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+bytes$/i);
  if (dataStart) {
    const name = dataStart[1];
    const nameError = validateGlobalUserName(name, "Data block", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    state.inData = { name, values: [], layout: "bytes", leftRows: [], rightRows: [] };
    return { handled: true, ok: true };
  }

  const memoryDecl = line.match(/^memory\s+"([^"]+)"$/i);
  if (memoryDecl) {
    // Variables declared above the memory line keep their place: the new
    // layout continues after them instead of starting over on top of them.
    const allocatedBefore = state.ramLayout ? Math.max(0, state.nextRamAddress - state.ramLayout.userRamStart) : 0;
    state.selectedMemoryProfile = memoryDecl[1];
    state.ramLayout = getRamLayout(state.selectedMemoryProfile, state.inferredMemoryCaps);
    if (!state.ramLayout) {
      return { handled: true, ok: false, log: `Unknown memory profile: ${state.selectedMemoryProfile}` };
    }
    if (state.minUserRamStart > state.ramLayout.userRamStart && state.ramLayout.userRamStart >= 0x7000) {
      state.ramLayout = { ...state.ramLayout, userRamStart: state.minUserRamStart };
    }
    state.nextRamAddress = state.ramLayout.userRamStart + allocatedBefore;
    return { handled: true, ok: true };
  }

  const cartridgeDecl = line.match(/^cartridge\s+"([^"]+)"$/i);
  if (cartridgeDecl) {
    try {
      state.cartridgeMeta = parseCartridgeDirective(cartridgeDecl[1], rawLine);
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    return { handled: true, ok: true };
  }

  return { handled: false, line };
}
