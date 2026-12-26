import { checkDeclarationDeprecation } from "./deprecations.js";

export function handleDeclarationStatement({
  line,
  rawLine,
  state,
  normalizeExpression,
  validateGlobalUserName,
  isSafeExpression,
  ensureConstAsmSymbol,
  parseAmyDeclarationList,
  isZeroInitializer,
  ensureProcLocalMap,
  lowerName,
  ensureProcFrame,
  emitBcdClear,
  emitStoreAToBcdInt8,
  reserveRam,
  ensureUserVarAsmSymbol,
  allocateUserAsmSymbol,
  formatHex16,
  emitRuntimeStore,
  parseRoutineInvocation,
  runtimeTypeSize,
  parseNumericLiteral,
  tryEvaluateCompileTimeNumericExpression,
  emitStoreImmediate32,
  isSupportedSourceTypeName,
  normalizeDeclaredType,
  normalizeRuntimeType,
  isRemovedSourceTypeName,
  canonicalSourceTypeList,
  parseFixedPointLiteral,
  parseFixedPointLiteral32,
  isSupportedRecordTypeName,
  getRecordTypeInfo,
  findConstantZeroDivisor
}) {
  // Removed u32 verbs are operations; let the statement diagnostic report their replacements.
  if (/^u32\s+(?:zero|copy|add|inc|sub)\b/i.test(line)) return { handled: false };

  function encodeImmediateBytes(value, byteCount) {
    const unsigned = BigInt.asUintN(byteCount * 8, BigInt(value));
    const bytes = [];
    for (let index = 0n; index < BigInt(byteCount); index += 1n) {
      bytes.push(Number((unsigned >> (index * 8n)) & 0xFFn));
    }
    return bytes;
  }

  function decimalToBcdBytes(n, byteCount) {
    const bytes = [];
    let remaining = Math.floor(n);
    for (let index = 0; index < byteCount; index += 1) {
      const twoDigits = remaining % 100;
      bytes.push((Math.floor(twoDigits / 10) << 4) | (twoDigits % 10));
      remaining = Math.floor(remaining / 100);
    }
    return bytes;
  }

  function doesDecimalFitBcdDigits(value, digitCount) {
    if (!Number.isFinite(value) || value < 0) return false;
    if (!Number.isInteger(digitCount) || digitCount < 1) return false;
    return String(Math.floor(value)).length <= digitCount;
  }

  function resolveBcdInitializer(initial, digitCount, byteCount) {
    if (isZeroInitializer(initial)) return null;
    const normalized = normalizeExpression(String(initial || "").trim());
    const value = /^[0-9]+$/.test(normalized)
      ? Number.parseInt(normalized, 10)
      : (tryEvaluateCompileTimeNumericExpression ? tryEvaluateCompileTimeNumericExpression(normalized) : null);
    if (!Number.isInteger(value) || !doesDecimalFitBcdDigits(value, digitCount)) return undefined;
    return decimalToBcdBytes(value, byteCount);
  }

  function queueImmediateRuntimeInit(address, bytes) {
    state.runtimeInitRecords.push({ address, bytes: [...bytes] });
    state.hasRuntimeInit = true;
  }

  function encodeFp5ImmediateBytes(value) {
    if (!Number.isFinite(value)) return null;
    if (value === 0) return [0, 0, 0, 0, 0];
    const negative = value < 0;
    const absValue = Math.abs(value);
    let exponent = Math.floor(Math.log2(absValue)) + 1;
    if (exponent < -127) return [0, 0, 0, 0, 0];
    let fraction = Math.round(((absValue / (2 ** (exponent - 1))) - 1) * 0x80000000);
    if (fraction >= 0x80000000) {
      fraction = 0;
      exponent += 1;
    }
    const storedExponent = exponent + 128;
    if (storedExponent <= 0) return [0, 0, 0, 0, 0];
    if (storedExponent >= 256) return null;
    return [
      fraction & 0xFF,
      (fraction >>> 8) & 0xFF,
      (fraction >>> 16) & 0xFF,
      ((fraction >>> 24) & 0x7F) | (negative ? 0x80 : 0x00),
      storedExponent & 0xFF
    ];
  }

  function encodeScaledSignedBytes(value, scale, byteCount) {
    if (!Number.isFinite(value)) return null;
    return encodeImmediateBytes(Math.round(value * scale), byteCount);
  }

  function encodeFixed8_8ImmediateBytes(token, byteCount) {
    if (typeof parseFixedPointLiteral !== "function") return null;
    const fixedValue = parseFixedPointLiteral(token);
    if (fixedValue === null) return null;
    return encodeImmediateBytes(fixedValue, byteCount);
  }

  function resolveArrayLength(lengthToken) {
    if (!lengthToken) return null;
    const normalized = normalizeExpression(String(lengthToken).trim());
    const evaluated = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression(normalized)
      : null;
    const numeric = evaluated !== null ? evaluated : parseNumericLiteral(normalized);
    if (!Number.isInteger(numeric) || numeric < 1) return null;
    return numeric;
  }

  function lateMainDeclarationError(scopeKeyword) {
    if (state.currentProc !== "Start" || state.openedImplicitStart !== true || scopeKeyword === "ram" || scopeKeyword === "dim") return null;
    return `Global declarations must appear before executable main-program statements; move this declaration above the first statement: ${rawLine}`;
  }

  function emitImmediateStackBytes(offset, bytes) {
    return bytes.map((value, index) => {
      const slot = offset + index;
      const hex = `$${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`;
      return `    ld (${state.formatIxOffset(slot)}),${hex}`;
    });
  }

  function isCompileTimeZeroInitializer(declaredType, initial) {
    if (isZeroInitializer(initial)) return true;
    const normalizedType = normalizeDeclaredType(declaredType);
    if (normalizedType === "fix16_16") {
      return parseFixedPointLiteral32(initial) === 0;
    }
    if (normalizedType === "fp5") {
      return /^-?0(?:\.0+)?$/i.test(String(initial).trim()) || /^-?(?:\$0+|0x0+)$/i.test(String(initial).trim());
    }
    const numeric = parseNumericLiteral(initial);
    return numeric === 0;
  }

  const _dep = checkDeclarationDeprecation(line, rawLine);
  if (_dep.handled) return _dep;

  const decl = line.match(/^(?:let|var|const)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i);
  if (decl) {
    const name = decl[1];
    const expr = normalizeExpression(decl[2].trim());
    const zeroDivisorOp = findConstantZeroDivisor?.(expr);
    if (zeroDivisorOp) return { handled: true, ok: false, log: `Constant ${zeroDivisorOp === "%" ? "modulo" : "division"} by zero: ${rawLine}` };
    const nameError = validateGlobalUserName(name, "Constant", rawLine);
    if (nameError) return { handled: true, ok: false, log: nameError };
    if (!isSafeExpression(expr)) return { handled: true, ok: false, log: `Invalid constant declaration: ${rawLine}` };
    state.symbols.add(name);
    state.compileTimeConstants?.set(String(name).toLowerCase(), expr);
    const asmName = ensureConstAsmSymbol(name);
    const fixedValue = /^-?[0-9]+\.[0-9]+$/.test(expr) ? parseFixedPointLiteral(expr) : null;
    const asmExpr = fixedValue === null
      ? state.rewriteUserSymbolsInExpression(expr)
      : `$${(fixedValue & 0xFFFF).toString(16).toUpperCase().padStart(4, "0")}`;
    state.declarations.push(`${asmName} EQU ${asmExpr}`);
    return { handled: true, ok: true };
  }

  const bcdDecl = line.match(/^(?:(ram|dim|local)\s+)?bcd\s+(digits)\s+(\d+|\$[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/i);
  if (bcdDecl) {
    const scopeKeyword = bcdDecl[1] ? bcdDecl[1].toLowerCase() : null;
    const lateDeclaration = lateMainDeclarationError(scopeKeyword);
    if (lateDeclaration) return { handled: true, ok: false, log: lateDeclaration };
    const digitCount = tryEvaluateCompileTimeNumericExpression(bcdDecl[3]);
    if (!Number.isInteger(digitCount) || digitCount < 1 || digitCount > 12) {
      return { handled: true, ok: false, log: `BCD digit count must be a compile-time constant from 1 to 12: ${rawLine}` };
    }
    const byteCount = Math.ceil(digitCount / 2);
    let declarationsForLine = [];
    try {
      declarationsForLine = parseAmyDeclarationList(bcdDecl[4], rawLine);
      if (declarationsForLine.some((entry) => entry.placement)) throw new Error(`RAM placement is unsupported on BCD declarations: ${rawLine}`);
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    const inferredLocal = !scopeKeyword && !!state.currentProc;
    const isLocalDecl = scopeKeyword === "local" || inferredLocal;
    for (const declEntry of declarationsForLine) {
      const name = declEntry.name;
      const zeroDivisorOp = findConstantZeroDivisor?.(declEntry.initial);
      if (zeroDivisorOp) return { handled: true, ok: false, log: `Constant ${zeroDivisorOp === "%" ? "modulo" : "division"} by zero: ${rawLine}` };
      const arrayLength = declEntry.lengthToken
        ? tryEvaluateCompileTimeNumericExpression(declEntry.lengthToken)
        : null;
      if (declEntry.lengthToken && (!Number.isInteger(arrayLength) || arrayLength < 1 || arrayLength > 255)) {
        return { handled: true, ok: false, log: `BCD array length must be a compile-time constant from 1 to 255: ${rawLine}` };
      }
      const elementCount = arrayLength || 1;
      const totalByteCount = byteCount * elementCount;
      const initialBcdBytes = resolveBcdInitializer(declEntry.initial, digitCount, byteCount);
      if (initialBcdBytes === undefined) return { handled: true, ok: false, log: `BCD initializer must be a non-negative constant that fits ${digitCount} digits: ${rawLine}` };
      if (isLocalDecl) {
        if (!state.currentProc) {
          return { handled: true, ok: false, log: `local declaration requires a sub or function scope: ${rawLine}` };
        }
        const procMap = ensureProcLocalMap(state.currentProc);
        const mangledName = `${state.currentProc}_${name}`;
        if (!state.isValidSymbolName(name) || state.isReservedAmyIdentifier(name) || state.describeGlobalNameCollision(name) || state.mapHasInsensitive(procMap, name) || state.runtimeVars.has(mangledName) || lowerName(name) === lowerName(state.currentProc)) {
          return { handled: true, ok: false, log: `Invalid local BCD variable declaration: ${rawLine}` };
        }
        const frame = ensureProcFrame(state.currentProc);
        procMap.set(name, mangledName);
        frame.size += totalByteCount;
        const offset = -frame.size;
        state.runtimeVars.set(mangledName, {
          type: "bcd",
          kind: arrayLength ? "bcd_array" : "bcd",
          byteCount,
          digitCount,
          ...(arrayLength ? { length: arrayLength, elementSize: byteCount } : {}),
          scope: state.currentProc,
          localName: name,
          storage: "stack",
          offset
        });
        const initBytes = initialBcdBytes || new Array(byteCount).fill(0);
        for (let element = 0; element < elementCount; element += 1) {
          for (let index = 0; index < initBytes.length; index += 1) {
            frame.init.push(`    ld a,$${initBytes[index].toString(16).toUpperCase().padStart(2, "0")}`);
            const initOffset = offset + element * byteCount + index;
            frame.init.push(`    ld (ix${initOffset < 0 ? initOffset : `+${initOffset}`}),a`);
          }
        }
        continue;
      }
      const globalBcdNameError = validateGlobalUserName(name, "BCD variable", rawLine);
      if (globalBcdNameError) return { handled: true, ok: false, log: globalBcdNameError };
      let address;
      try {
        address = reserveRam(name, totalByteCount, rawLine.trim());
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
      const asmName = ensureUserVarAsmSymbol(name);
      state.runtimeVars.set(name, {
        type: "bcd",
        kind: arrayLength ? "bcd_array" : "bcd",
        byteCount,
        digitCount,
        ...(arrayLength ? { length: arrayLength, elementSize: byteCount } : {}),
        address,
        scope: "global",
        asmName
      });
      state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
      state.hasRuntimeRamDeclarations = true;
      if (initialBcdBytes) queueImmediateRuntimeInit(address, Array.from({ length: elementCount }, () => initialBcdBytes).flat());
    }
    return { handled: true, ok: true };
  }

  if (/^(?:(?:ram|dim|local)\s+)?bcd\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*=|\s*$)/i.test(line)) {
    return {
      handled: true,
      ok: false,
      log: `BCD declarations require a size; use 'bcd digits N Name = value': ${rawLine}`
    };
  }

  const scopedDecl = line.match(/^(?:(ram|dim|local)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/i);
  if (scopedDecl && isSupportedRecordTypeName?.(scopedDecl[2])) {
    const scopeKeyword = scopedDecl[1] ? scopedDecl[1].toLowerCase() : null;
    const lateDeclaration = lateMainDeclarationError(scopeKeyword);
    if (lateDeclaration) return { handled: true, ok: false, log: lateDeclaration };
    const recordTypeName = scopedDecl[2];
    const recordInfo = getRecordTypeInfo?.(recordTypeName);
    if (!recordInfo) return { handled: true, ok: false, log: `Unknown record type '${recordTypeName}': ${rawLine}` };
    const inferredLocal = !scopeKeyword && !!state.currentProc;
    const isLocalDecl = scopeKeyword === "local" || inferredLocal;
    if (isLocalDecl) {
      if (!state.currentProc) {
        return { handled: true, ok: false, log: `local declaration requires a sub or function scope: ${rawLine}` };
      }
      let localDeclarations = [];
      try {
        localDeclarations = parseAmyDeclarationList(scopedDecl[3], rawLine);
        if (localDeclarations.some((entry) => entry.placement)) throw new Error(`RAM placement requires a global: ${rawLine}`);
      } catch (error) {
        return { handled: true, ok: false, log: String(error.message || error) };
      }
      const procMap = ensureProcLocalMap(state.currentProc);
      const frame = ensureProcFrame(state.currentProc);
      for (const declEntry of localDeclarations) {
        const name = declEntry.name;
        if (!isZeroInitializer(declEntry.initial)) {
          return { handled: true, ok: false, log: `Local record declarations currently support only zero initialization: ${rawLine}` };
        }
        const mangledName = `${state.currentProc}_${name}`;
        if (!state.isValidSymbolName(name) || state.isReservedAmyIdentifier(name) || state.describeGlobalNameCollision(name) || state.mapHasInsensitive(procMap, name) || state.runtimeVars.has(mangledName) || lowerName(name) === lowerName(state.currentProc)) {
          return { handled: true, ok: false, log: `Invalid local record declaration: ${rawLine}` };
        }
        const length = declEntry.lengthToken ? resolveArrayLength(declEntry.lengthToken) : null;
        if (declEntry.lengthToken && (!Number.isInteger(length) || length < 1)) {
          return { handled: true, ok: false, log: `Local record array length must be a compile-time constant >= 1: ${rawLine}` };
        }
        const byteSize = recordInfo.byteSize * (length || 1);
        frame.size += byteSize;
        const offset = -frame.size;
        procMap.set(name, mangledName);
        state.runtimeVars.set(mangledName, {
          kind: length ? "record_array" : "record",
          type: "record",
          declaredType: recordTypeName,
          recordTypeName,
          recordInfo,
          recordSize: recordInfo.byteSize,
          ...(length ? { length } : {}),
          scope: state.currentProc,
          localName: name,
          storage: "stack",
          offset
        });
        frame.init.push("    xor a");
        for (let byteIndex = 0; byteIndex < byteSize; byteIndex += 1) {
          frame.init.push(`    ld (${state.formatIxOffset(offset + byteIndex)}),a`);
        }
      }
      return { handled: true, ok: true };
    }
    let declarationsForLine = [];
    try {
      declarationsForLine = parseAmyDeclarationList(scopedDecl[3], rawLine);
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    for (const declEntry of declarationsForLine) {
      const name = declEntry.name;
      const lengthToken = declEntry.lengthToken;
      const initial = declEntry.initial;
      if (declEntry.placement) return { handled: true, ok: false, log: `RAM placement is unsupported on records: ${rawLine}` };
      const zeroDivisorOp = findConstantZeroDivisor?.(initial);
      if (zeroDivisorOp) return { handled: true, ok: false, log: `Constant ${zeroDivisorOp === "%" ? "modulo" : "division"} by zero: ${rawLine}` };
      const globalVarNameError = validateGlobalUserName(name, "Variable", rawLine);
      if (globalVarNameError) return { handled: true, ok: false, log: globalVarNameError };
      if (!isZeroInitializer(initial)) {
        return { handled: true, ok: false, log: `Record declarations currently support only zero initialization: ${rawLine}` };
      }
      if (lengthToken) {
        const length = resolveArrayLength(lengthToken);
        if (!Number.isInteger(length) || length < 1) {
          return { handled: true, ok: false, log: `Record array length must be >= 1: ${rawLine}` };
        }
        let address;
        try {
          address = reserveRam(name, recordInfo.byteSize * length, rawLine.trim());
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, {
          kind: "record_array",
          type: "record",
          declaredType: recordTypeName,
          recordTypeName,
          recordInfo,
          recordSize: recordInfo.byteSize,
          address,
          length,
          scope: "global",
          asmName
        });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
      } else {
        let address;
        try {
          address = reserveRam(name, recordInfo.byteSize, rawLine.trim());
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, {
          kind: "record",
          type: "record",
          declaredType: recordTypeName,
          recordTypeName,
          recordInfo,
          recordSize: recordInfo.byteSize,
          address,
          scope: "global",
          asmName
        });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
      }
    }
    return { handled: true, ok: true };
  }
  if (scopedDecl && isSupportedSourceTypeName(scopedDecl[2])) {
    const scopeKeyword = scopedDecl[1] ? scopedDecl[1].toLowerCase() : null;
    const lateDeclaration = lateMainDeclarationError(scopeKeyword);
    if (lateDeclaration) return { handled: true, ok: false, log: lateDeclaration };
    const declaredType = normalizeDeclaredType(scopedDecl[2].toLowerCase());
    const type = normalizeRuntimeType(declaredType);
    const inferredLocal = !scopeKeyword && !!state.currentProc;
    const isLocalDecl = scopeKeyword === "local" || inferredLocal;
    let declarationsForLine = [];
    try {
      declarationsForLine = parseAmyDeclarationList(scopedDecl[3], rawLine);
    } catch (error) {
      return { handled: true, ok: false, log: String(error.message || error) };
    }
    for (const declEntry of declarationsForLine) {
      const name = declEntry.name;
      const lengthToken = declEntry.lengthToken;
      const initial = declEntry.initial;
      let placement;
      if (declEntry.placement) {
        const { kind, expression } = declEntry.placement;
        if (isLocalDecl || (declaredType === "boolean" && !lengthToken)) {
          return { handled: true, ok: false, log: `RAM placement requires a global with its own byte storage: ${rawLine}` };
        }
        const value = resolveArrayLength(expression);
        if (!Number.isInteger(value) || value < 1 || value > 0xFFFF ||
          (kind === "align" && (value & (value - 1)) !== 0)) {
          return { handled: true, ok: false, log: `Invalid RAM ${kind} value '${expression}': ${rawLine}` };
        }
        placement = kind === "at" ? { address: value } : { alignment: value };
      }
      const zeroDivisorOp = findConstantZeroDivisor?.(initial);
      if (zeroDivisorOp) return { handled: true, ok: false, log: `Constant ${zeroDivisorOp === "%" ? "modulo" : "division"} by zero: ${rawLine}` };
      if (isLocalDecl) {
        if (!state.currentProc) {
          return { handled: true, ok: false, log: `local declaration requires a sub or function scope: ${rawLine}` };
        }
        const procMap = ensureProcLocalMap(state.currentProc);
        const mangledName = `${state.currentProc}_${name}`;
        const initialInvocation = parseRoutineInvocation(initial);
        if (!state.isValidSymbolName(name)) {
          return { handled: true, ok: false, log: `Invalid local variable name '${name}': ${rawLine}` };
        }
        if (state.isReservedAmyIdentifier(name)) {
          return { handled: true, ok: false, log: `Local variable name '${name}' collides with a reserved Amy keyword or builtin: ${rawLine}` };
        }
        const globalCollision = state.describeGlobalNameCollision(name);
        if (globalCollision) {
          return { handled: true, ok: false, log: `Local variable name '${name}' collides with an existing ${globalCollision}; Amy names are case-insensitive: ${rawLine}` };
        }
        if ((!isSafeExpression(initial) && !initialInvocation) || state.mapHasInsensitive(procMap, name) || state.runtimeVars.has(mangledName) || lowerName(name) === lowerName(state.currentProc)) {
          return { handled: true, ok: false, log: `Invalid local variable declaration: ${rawLine}` };
        }
        const useStaticLocal = typeof state.isStaticLocalProcCandidate === "function"
          && state.isStaticLocalProcCandidate(state.currentProc)
          && !lengthToken
          && declaredType !== "boolean"
          && declaredType !== "fp5";
        if (useStaticLocal) {
          const size = runtimeTypeSize(type);
          let address;
          try {
            address = reserveRam(`${state.currentProc}.${name}`, size, rawLine.trim());
          } catch (error) {
            return { handled: true, ok: false, log: String(error.message || error) };
          }
          const asmName = allocateUserAsmSymbol("LVAR", `${state.currentProc}_${name}`);
          procMap.set(name, mangledName);
          state.runtimeVars.set(mangledName, { type, declaredType, kind: declaredType, scope: state.currentProc, localName: name, storage: "static", address, asmName });
          state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
          state.hasRuntimeRamDeclarations = true;
          const initCode = emitRuntimeStore(name, initial);
          if (!initCode) return { handled: true, ok: false, log: `Invalid local initializer for ${name}: ${initial}` };
          state.body.push(...initCode);
          continue;
        }
        const frame = ensureProcFrame(state.currentProc);
        procMap.set(name, mangledName);
        if (declaredType === "boolean" && !lengthToken) {
          if (frame.boolPackOffset === null || frame.boolPackBits >= 8) {
            frame.size += 1;
            frame.boolPackOffset = -frame.size;
            frame.boolPackBits = 0;
            frame.init.push("    xor a", `    ld (${state.formatIxOffset(frame.boolPackOffset)}),a`);
          }
          const bit = frame.boolPackBits++;
          state.runtimeVars.set(mangledName, {
            type: "int8",
            declaredType: "boolean",
            kind: "packed_bool",
            scope: state.currentProc,
            localName: name,
            storage: "stack",
            packOffset: frame.boolPackOffset,
            bit
          });
          const initCode = emitRuntimeStore(name, initial);
          if (!initCode) return { handled: true, ok: false, log: `Invalid local initializer for ${name}: ${initial}` };
          state.body.push(...initCode);
          continue;
        }
        if (declaredType === "fp5" && !lengthToken) {
          const size = runtimeTypeSize(type);
          frame.size += size;
          const offset = -frame.size;
          state.runtimeVars.set(mangledName, { type, declaredType, kind: "fp5", scope: state.currentProc, localName: name, storage: "stack", offset });
          let initCode = null;
          const numeric = typeof tryEvaluateCompileTimeNumericExpression === "function"
            ? tryEvaluateCompileTimeNumericExpression(initial)
            : null;
          if (numeric !== null) {
            const bytes = encodeFp5ImmediateBytes(numeric);
            if (!bytes) return { handled: true, ok: false, log: `Invalid fp5 local initializer for ${name}: ${initial}.` };
            initCode = emitImmediateStackBytes(offset, bytes);
          } else {
            initCode = emitRuntimeStore(name, initial);
          }
          if (!initCode) {
            return { handled: true, ok: false, log: `Invalid fp5 local initializer for ${name}: ${initial}. Current fp5 support allows zero and fp5-to-fp5 copy only.` };
          }
          state.body.push(...initCode);
          continue;
        }
        if (lengthToken) {
          const length = resolveArrayLength(lengthToken);
          if (!length) {
            return { handled: true, ok: false, log: `Local array length must be a constant integer >= 1: ${rawLine}` };
          }
          const elementSize = runtimeTypeSize(type);
          frame.size += elementSize * length;
          const offset = -frame.size;
          state.runtimeVars.set(mangledName, { kind: "array", type, declaredType, elementType: type, length, scope: state.currentProc, localName: name, storage: "stack", offset });
          if (!isZeroInitializer(initial)) {
            for (let index = 0; index < length; index += 1) {
              const initCode = emitRuntimeStore(`${name}[${index}]`, initial);
              if (!initCode) return { handled: true, ok: false, log: `Invalid local array initializer for ${name}: ${initial}` };
              state.body.push(...initCode);
            }
          }
        } else {
          const size = runtimeTypeSize(type);
          frame.size += size;
          const offset = -frame.size;
          state.runtimeVars.set(mangledName, { type, declaredType, kind: declaredType, scope: state.currentProc, localName: name, storage: "stack", offset });
          let initCode = null;
          const numeric = typeof tryEvaluateCompileTimeNumericExpression === "function"
            ? tryEvaluateCompileTimeNumericExpression(initial)
            : null;
          if (numeric !== null && declaredType === "fix16_16") {
            const bytes = encodeScaledSignedBytes(numeric, 65536, size);
            initCode = bytes ? emitImmediateStackBytes(offset, bytes) : null;
          } else if (declaredType === "fix8_8" || declaredType === "ufix8_8") {
            const bytes = encodeFixed8_8ImmediateBytes(initial, size);
            initCode = bytes ? emitImmediateStackBytes(offset, bytes) : null;
          } else {
            initCode = emitRuntimeStore(name, initial);
          }
          if (!initCode) return { handled: true, ok: false, log: `Invalid local initializer for ${name}: ${initial}` };
          state.body.push(...initCode);
        }
        continue;
      }

      const initialInvocation = parseRoutineInvocation(initial);
      const globalVarNameError = validateGlobalUserName(name, "Variable", rawLine);
      if (globalVarNameError) return { handled: true, ok: false, log: globalVarNameError };
      if (!isSafeExpression(initial) && !initialInvocation) return { handled: true, ok: false, log: `Invalid variable declaration: ${rawLine}` };
      if (declaredType === "boolean" && !lengthToken) {
        if (state.nextBoolBit >= 8) {
          const packName = `AMY_BOOL_PACK${state.boolPackCount++}`;
          let packAddr;
          try {
            packAddr = reserveRam(packName, 1, rawLine.trim());
          } catch (error) {
            return { handled: true, ok: false, log: String(error.message || error) };
          }
          state.currentBoolPackLabel = packName;
          state.currentBoolPackAddress = packAddr;
          state.runtimeVars.set(packName, { type: "int8", kind: "bool_pack_byte", address: packAddr, internal: true });
          state.runtimeDeclarations.push(`${packName} EQU ${formatHex16(packAddr)}`);
          state.boolPackInits.set(packName, 0);
          state.nextBoolBit = 0;
        }
        const bit = state.nextBoolBit++;
        const packLabel = state.currentBoolPackLabel;
        state.runtimeVars.set(name, { type: "int8", declaredType: "boolean", kind: "packed_bool", packLabel, bit, address: state.currentBoolPackAddress, scope: "global" });
        state.runtimeDeclarations.push(`; ${name} = bit ${bit} of ${packLabel}`);
        if (initial === "1") {
          state.boolPackInits.set(packLabel, (state.boolPackInits.get(packLabel) || 0) | (1 << bit));
          state.hasRuntimeInit = true;
        }
        state.hasRuntimeRamDeclarations = true;
        continue;
      }
      if (declaredType === "fix16_16") {
        if (lengthToken) {
          const length = resolveArrayLength(lengthToken);
          if (!Number.isInteger(length) || length < 1) {
            return { handled: true, ok: false, log: `fixed32 array length must be a constant integer >= 1: ${rawLine}` };
          }
          let address;
          try {
            address = reserveRam(name, 4 * length, rawLine.trim(), placement);
          } catch (error) {
            return { handled: true, ok: false, log: String(error.message || error) };
          }
          const asmName = ensureUserVarAsmSymbol(name);
          state.runtimeVars.set(name, { kind: "array", type: "i32", declaredType: "fix16_16", elementType: "i32", address, length, scope: "global", asmName });
          state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
          state.hasRuntimeRamDeclarations = true;
          if (!isCompileTimeZeroInitializer(declaredType, initial)) {
            const numeric = typeof tryEvaluateCompileTimeNumericExpression === "function"
              ? tryEvaluateCompileTimeNumericExpression(initial)
              : null;
            if (numeric !== null) {
              const bytes = encodeScaledSignedBytes(numeric, 65536, 4);
              if (!bytes) return { handled: true, ok: false, log: `Invalid fixed32 array initializer for ${name}: ${initial}` };
              queueImmediateRuntimeInit(address, Array.from({ length }, () => bytes).flat());
            } else {
              for (let index = 0; index < length; index += 1) {
                const initCode = emitRuntimeStore(`${name}[${index}]`, initial);
                if (!initCode) return { handled: true, ok: false, log: `Invalid fixed32 array initializer for ${name}: ${initial}` };
                state.runtimeInit.push(...initCode);
              }
              state.hasRuntimeInit = true;
            }
          }
          continue;
        }
        let address;
        try {
          address = reserveRam(name, 4, rawLine.trim(), placement);
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, { type: "i32", declaredType: "fix16_16", kind: "fix16_16", address, scope: "global", asmName });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
        if (!isCompileTimeZeroInitializer(declaredType, initial)) {
          const numeric = typeof tryEvaluateCompileTimeNumericExpression === "function"
            ? tryEvaluateCompileTimeNumericExpression(initial)
            : null;
          if (numeric !== null) {
            const bytes = encodeScaledSignedBytes(numeric, 65536, 4);
            if (!bytes) return { handled: true, ok: false, log: `Invalid fixed32 initializer for ${name}: ${initial}` };
            queueImmediateRuntimeInit(address, bytes);
          } else {
            const initCode = emitRuntimeStore(name, initial);
            if (!initCode) return { handled: true, ok: false, log: `Invalid fixed32 initializer for ${name}: ${initial}` };
            state.runtimeInit.push(...initCode);
            state.hasRuntimeInit = true;
          }
        }
        continue;
      }
      if (declaredType === "fp5" && !lengthToken) {
        let address;
        try {
          address = reserveRam(name, 5, rawLine.trim(), placement);
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, { type, declaredType, kind: "fp5", address, scope: "global", asmName });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
        if (!isCompileTimeZeroInitializer(declaredType, initial)) {
          const numeric = typeof tryEvaluateCompileTimeNumericExpression === "function"
            ? tryEvaluateCompileTimeNumericExpression(initial)
            : null;
          if (numeric !== null) {
            const bytes = encodeFp5ImmediateBytes(numeric);
            if (!bytes) return { handled: true, ok: false, log: `Invalid fp5 initializer for ${name}: ${initial}.` };
            queueImmediateRuntimeInit(address, bytes);
          } else {
            const initCode = emitRuntimeStore(name, initial);
            if (!initCode) {
              return { handled: true, ok: false, log: `Invalid fp5 initializer for ${name}: ${initial}. Current fp5 support allows zero and fp5-to-fp5 copy only.` };
            }
            state.runtimeInit.push(...initCode);
            state.hasRuntimeInit = true;
          }
        }
        continue;
      }
      if (declaredType === "u32" || declaredType === "i32") {
        if (lengthToken) {
          const length = resolveArrayLength(lengthToken);
          if (!length) {
            return { handled: true, ok: false, log: `Array length must be a constant integer >= 1: ${rawLine}` };
          }
          let address;
          try {
            address = reserveRam(name, 4 * length, rawLine.trim(), placement);
          } catch (error) {
            return { handled: true, ok: false, log: String(error.message || error) };
          }
          const asmName = ensureUserVarAsmSymbol(name);
          state.runtimeVars.set(name, { kind: "array", type, declaredType, elementType: type, address, length, scope: "global", asmName });
          state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
          state.hasRuntimeRamDeclarations = true;
          if (!isCompileTimeZeroInitializer(declaredType, initial)) {
            const numeric = parseNumericLiteral(initial);
            if (numeric !== null) {
              const elementBytes = encodeImmediateBytes(numeric, 4);
              const bytes = [];
              for (let index = 0; index < length; index += 1) bytes.push(...elementBytes);
              queueImmediateRuntimeInit(address, bytes);
            } else {
              for (let index = 0; index < length; index += 1) {
                const initCode = emitRuntimeStore(`${name}[${index}]`, initial);
                if (!initCode) return { handled: true, ok: false, log: `Invalid array initializer for ${name}: ${initial}` };
                state.runtimeInit.push(...initCode);
              }
              state.hasRuntimeInit = true;
            }
          }
          continue;
        }
        let address;
        try {
          address = reserveRam(name, 4, rawLine.trim(), placement);
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, { type, declaredType, kind: declaredType, address, scope: "global", asmName });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
        if (!isCompileTimeZeroInitializer(declaredType, initial)) {
          const numeric = parseNumericLiteral(initial);
          if (numeric !== null) {
            queueImmediateRuntimeInit(address, encodeImmediateBytes(numeric, 4));
          } else {
            const initCode = emitRuntimeStore(name, initial);
            if (!initCode) return { handled: true, ok: false, log: `Invalid initializer for ${name}: ${initial}` };
            state.runtimeInit.push(...initCode);
            state.hasRuntimeInit = true;
          }
        }
        continue;
      }
      if (lengthToken) {
        const length = resolveArrayLength(lengthToken);
        if (!length) {
          return { handled: true, ok: false, log: `Array length must be a constant integer >= 1: ${rawLine}` };
        }
        let address;
        try {
          address = reserveRam(name, runtimeTypeSize(type) * length, rawLine.trim(), placement);
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, { kind: "array", type, declaredType, elementType: type, address, length, scope: "global", asmName });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
        if (!isCompileTimeZeroInitializer(declaredType, initial)) {
          const isFix8_8Array = declaredType === "fix8_8" || declaredType === "ufix8_8";
          const isFp5Array = declaredType === "fp5";
          const numeric = (isFix8_8Array || isFp5Array)
            ? null
            : parseNumericLiteral(initial);
          const fixedBytes = isFix8_8Array
            ? encodeFixed8_8ImmediateBytes(initial, runtimeTypeSize(type))
            : null;
          const fp5Bytes = isFp5Array
            ? encodeFp5ImmediateBytes(tryEvaluateCompileTimeNumericExpression(initial))
            : null;
          if (fixedBytes || fp5Bytes || numeric !== null) {
            const elementBytes = fixedBytes || fp5Bytes || encodeImmediateBytes(numeric, runtimeTypeSize(type));
            const bytes = [];
            for (let index = 0; index < length; index += 1) bytes.push(...elementBytes);
            queueImmediateRuntimeInit(address, bytes);
          } else {
            for (let index = 0; index < length; index += 1) {
              const initCode = emitRuntimeStore(`${name}[${index}]`, initial);
              if (!initCode) return { handled: true, ok: false, log: `Invalid array initializer for ${name}: ${initial}` };
              state.runtimeInit.push(...initCode);
            }
            state.hasRuntimeInit = true;
          }
        }
      } else {
        let address;
        try {
          address = reserveRam(name, runtimeTypeSize(type), rawLine.trim(), placement);
        } catch (error) {
          return { handled: true, ok: false, log: String(error.message || error) };
        }
        const asmName = ensureUserVarAsmSymbol(name);
        state.runtimeVars.set(name, { type, declaredType, address, scope: "global", asmName });
        state.runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        state.hasRuntimeRamDeclarations = true;
        if (!isCompileTimeZeroInitializer(declaredType, initial)) {
          const isFix8_8Scalar = declaredType === "fix8_8" || declaredType === "ufix8_8";
          const numeric = isFix8_8Scalar
            ? null
            : parseNumericLiteral(initial);
          const fixedBytes = isFix8_8Scalar
            ? encodeFixed8_8ImmediateBytes(initial, runtimeTypeSize(type))
            : null;
          if (fixedBytes || numeric !== null) {
            const bytes = fixedBytes || encodeImmediateBytes(numeric, runtimeTypeSize(type));
            queueImmediateRuntimeInit(address, bytes);
          } else {
            const initCode = emitRuntimeStore(name, initial);
            if (!initCode) return { handled: true, ok: false, log: `Invalid initializer for ${name}: ${initial}` };
            state.runtimeInit.push(...initCode);
            state.hasRuntimeInit = true;
          }
        }
      }
    }
    return { handled: true, ok: true };
  }

  if (scopedDecl && isRemovedSourceTypeName(scopedDecl[2])) {
    return {
      handled: true,
      ok: false,
      log: `Built-in type '${scopedDecl[2]}' is no longer supported. Use canonical types only (${canonicalSourceTypeList}) or define your own alias first, for example 'define ${scopedDecl[2]} as u8'. Offending line: ${rawLine}`
    };
  }

  return { handled: false };
}
