const INLINE_ASM_REGISTER_OR_CONDITION_NAMES = new Set([
  "a", "b", "c", "d", "e", "h", "l", "af", "bc", "de", "hl",
  "ix", "iy", "sp", "i", "r", "m", "nc", "nz", "p", "pe", "po", "z"
]);

export function createTypeSymbolHelpers(ctx) {
  const {
    lowerName,
    isValidSymbolName,
    isReservedAmyIdentifier,
    describeGlobalNameCollision,
    normalizeExpression,
    getRuntimeInfo,
    scopedRuntimeName,
    runtimeTypeSize,
    constAsmSymbols,
    dataAsmSymbols,
    assetAsmSymbols,
    procAsmSymbols,
    labelAsmSymbols,
    userVarAsmSymbols,
    userAsmNames,
    inlineAsmSymbols = new Set(),
    sourceTypeAliases
  } = ctx;

  const CANONICAL_SOURCE_TYPE_NAMES = ["boolean", "bool", "u8", "i8", "u16", "i16", "u32", "i32", "fixed", "ufixed", "fixed32", "fp5", "float"];
  const REMOVED_SOURCE_TYPE_NAMES = new Set(["byte", "word", "integer", "char", "int", "long", "fix8_8", "ufix8_8"]);
  const canonicalSourceTypeList = CANONICAL_SOURCE_TYPE_NAMES.join(", ");

  function resolveSourceTypeName(type) {
    let lowered = String(type || "").trim().toLowerCase();
    if (!lowered) return null;
    const seen = new Set();
    while (sourceTypeAliases.has(lowered)) {
      if (seen.has(lowered)) return null;
      seen.add(lowered);
      lowered = sourceTypeAliases.get(lowered);
    }
    return lowered;
  }

  function isCanonicalSourceTypeName(type) {
    return CANONICAL_SOURCE_TYPE_NAMES.includes(String(type || "").trim().toLowerCase());
  }

  function isSupportedSourceTypeName(type) {
    const resolved = resolveSourceTypeName(type);
    return !!resolved && isCanonicalSourceTypeName(resolved);
  }

  function isRemovedSourceTypeName(type) {
    return REMOVED_SOURCE_TYPE_NAMES.has(String(type || "").trim().toLowerCase());
  }

  function normalizeRuntimeType(type) {
    const lowered = resolveSourceTypeName(type) || String(type || "").trim().toLowerCase();
    if (lowered === "boolean" || lowered === "bool") return "int8";
    if (lowered === "u8" || lowered === "i8") return "int8";
    if (lowered === "u16" || lowered === "i16" || lowered === "fix8_8" || lowered === "fixed" || lowered === "ufix8_8" || lowered === "ufixed") return "int16";
    if (lowered === "u32") return "u32";
    if (lowered === "i32") return "i32";
    if (lowered === "fix16_16" || lowered === "fixed32") return "i32";
    if (lowered === "fp5" || lowered === "float") return "fp5";
    return lowered;
  }

  function normalizeDeclaredType(type) {
    const lowered = resolveSourceTypeName(type) || String(type || "").trim().toLowerCase();
    if (lowered === "bool") return "boolean";
    if (lowered === "fixed") return "fix8_8";
    if (lowered === "ufixed") return "ufix8_8";
    if (lowered === "fixed32") return "fix16_16";
    if (lowered === "float") return "fp5";
    return lowered;
  }

  function registerSourceTypeAlias(aliasName, targetType, rawLine) {
    const aliasLower = lowerName(aliasName);
    if (!isValidSymbolName(aliasName)) return `Invalid type alias name in ${rawLine}`;
    if (isCanonicalSourceTypeName(aliasLower)) return `Cannot redefine canonical type '${aliasName}' in ${rawLine}`;
    if (isReservedAmyIdentifier(aliasName) && !isRemovedSourceTypeName(aliasLower)) {
      return `Type alias '${aliasName}' collides with a reserved Amy keyword in ${rawLine}`;
    }
    if (describeGlobalNameCollision(aliasName)) {
      return `Type alias '${aliasName}' collides with an existing symbol in ${rawLine}`;
    }
    const resolvedTarget = resolveSourceTypeName(targetType);
    if (!resolvedTarget || !isCanonicalSourceTypeName(resolvedTarget)) {
      return `Type alias target '${targetType}' must resolve to a canonical type (${canonicalSourceTypeList}) in ${rawLine}`;
    }
    sourceTypeAliases.set(aliasLower, resolvedTarget);
    return null;
  }

  function isFix8_8DeclaredType(type) {
    return normalizeDeclaredType(type) === "fix8_8";
  }

  function isUFix8_8DeclaredType(type) {
    return normalizeDeclaredType(type) === "ufix8_8";
  }

  function isFix16_16DeclaredType(type) {
    return normalizeDeclaredType(type) === "fix16_16";
  }

  function isFp5DeclaredType(type) {
    return normalizeDeclaredType(type) === "fp5";
  }

  function isAnyFixedDeclaredType(type) {
    const lowered = normalizeDeclaredType(type);
    return lowered === "fix8_8" || lowered === "ufix8_8" || lowered === "fix16_16";
  }

  function isAnyFixed8DeclaredType(type) {
    const lowered = normalizeDeclaredType(type);
    return lowered === "fix8_8" || lowered === "ufix8_8";
  }

  function allocateUserAsmSymbol(prefix, sourceName) {
    const normalizedSource = String(sourceName).replace(/[^A-Za-z0-9_]/g, "_");
    const base = `AMY_${prefix}_${normalizedSource}`;
    let candidate = base;
    let suffix = 1;
    while (userAsmNames.has(candidate.toLowerCase())) candidate = `${base}_${suffix++}`;
    userAsmNames.add(candidate.toLowerCase());
    return candidate;
  }

  function ensureMappedAsmSymbol(map, prefix, sourceName) {
    if (!map.has(sourceName)) map.set(sourceName, allocateUserAsmSymbol(prefix, sourceName));
    return map.get(sourceName);
  }

  function ensureConstAsmSymbol(sourceName) {
    return ensureMappedAsmSymbol(constAsmSymbols, "UCONST", sourceName);
  }

  function ensureDataAsmSymbol(sourceName) {
    return ensureMappedAsmSymbol(dataAsmSymbols, "UDATA", sourceName);
  }

  function ensureAssetAsmSymbol(sourceName) {
    if (!assetAsmSymbols.has(sourceName)) {
      const asmName = `Asset_${String(sourceName).replace(/[^A-Za-z0-9_]/g, "_")}`;
      assetAsmSymbols.set(sourceName, asmName);
      userAsmNames.add(asmName.toLowerCase());
    }
    return assetAsmSymbols.get(sourceName);
  }

  function ensureProcAsmSymbol(sourceName) {
    if (String(sourceName).toLowerCase() === "start") return "Start";
    return ensureMappedAsmSymbol(procAsmSymbols, "UPROC", sourceName);
  }

  function ensureLabelAsmSymbol(sourceName) {
    return ensureMappedAsmSymbol(labelAsmSymbols, "ULBL", sourceName);
  }

  function ensureUserVarAsmSymbol(sourceName) {
    return ensureMappedAsmSymbol(userVarAsmSymbols, "UVAR", sourceName);
  }

  function resolveNamedAsmSymbol(sourceName) {
    if (userVarAsmSymbols.has(sourceName)) return userVarAsmSymbols.get(sourceName);
    if (constAsmSymbols.has(sourceName)) return constAsmSymbols.get(sourceName);
    if (dataAsmSymbols.has(sourceName)) return dataAsmSymbols.get(sourceName);
    if (assetAsmSymbols.has(sourceName)) return assetAsmSymbols.get(sourceName);
    if (labelAsmSymbols.has(sourceName)) return labelAsmSymbols.get(sourceName);
    if (procAsmSymbols.has(sourceName)) return procAsmSymbols.get(sourceName);
    const runtimeInfo = getRuntimeInfo(sourceName);
    if (runtimeInfo?.asmName) return runtimeInfo.asmName;
    return null;
  }

  function rewriteUserSymbolsInExpression(expr) {
    return String(expr).replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (name, offset, expression) => {
      // `$FACE` is a hexadecimal literal, not a reference to a variable named
      // FACE. A word boundary exists after `$`, so the generic identifier
      // matcher must explicitly leave that token untouched.
      if (offset > 0 && expression[offset - 1] === "$") return name;
      return resolveNamedAsmSymbol(name) || name;
    });
  }

  function rewriteUserSymbolsInAsmLine(sourceLine) {
    const line = String(sourceLine || "");
    let quote = "";
    let commentIndex = -1;
    for (let index = 0; index < line.length; index += 1) {
      const ch = line[index];
      if (quote) {
        if (ch === quote) {
          if (line[index + 1] === quote) index += 1;
          else quote = "";
        }
      } else if (ch === "\"" || ch === "'") quote = ch;
      else if (ch === ";") { commentIndex = index; break; }
    }
    const code = commentIndex >= 0 ? line.slice(0, commentIndex) : line;
    const comment = commentIndex >= 0 ? line.slice(commentIndex) : "";
    const instruction = code.match(/^(\s*(?:[A-Za-z_][A-Za-z0-9_]*:\s*)?)([A-Za-z_.][A-Za-z0-9_.]*)([\s\S]*)$/);
    if (!instruction) return line;
    const explicitSymbols = new Map();
    let explicitIndex = 0;
    const rewriteCodeSpan = (span) => span.replace(/\bamy\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/gi, (_match, name) => {
      const resolved = resolveNamedAsmSymbol(name);
      if (!resolved) {
        throw new Error(`Unknown Amy symbol '${name}' in inline ASM expression amy(${name}).`);
      }
      const placeholder = `__AMY_EXPLICIT_${explicitIndex++}__`;
      explicitSymbols.set(placeholder, resolved);
      return placeholder;
    }).replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (name, offset, expression) => {
      if (explicitSymbols.has(name)) return name;
      if (offset > 0 && expression[offset - 1] === "$") return name;
      if (inlineAsmSymbols.has(name.toLowerCase())) return name;
      const resolved = resolveNamedAsmSymbol(name);
      if (resolved && INLINE_ASM_REGISTER_OR_CONDITION_NAMES.has(name.toLowerCase())) {
        throw new Error(
          `Ambiguous inline ASM name '${name}': it is both a Z80 register/condition and an Amy symbol. ` +
          `Use amy(${name}) for the Amy symbol, or lowercase '${name.toLowerCase()}' for the Z80 name.`
        );
      }
      return resolved || name;
    }).replace(/__AMY_EXPLICIT_\d+__/g, (placeholder) => explicitSymbols.get(placeholder));
    let rewrittenOperands = "";
    let spanStart = 0;
    quote = "";
    const operands = instruction[3];
    for (let index = 0; index < operands.length; index += 1) {
      const ch = operands[index];
      if (!quote && (ch === "\"" || ch === "'")) {
        rewrittenOperands += rewriteCodeSpan(operands.slice(spanStart, index));
        quote = ch;
        spanStart = index;
      } else if (quote && ch === quote) {
        if (operands[index + 1] === quote) index += 1;
        else {
          rewrittenOperands += operands.slice(spanStart, index + 1);
          quote = "";
          spanStart = index + 1;
        }
      }
    }
    rewrittenOperands += quote
      ? operands.slice(spanStart)
      : rewriteCodeSpan(operands.slice(spanStart));
    // The first token is an opcode/directive, not an Amy expression. Rewriting
    // it would turn a mnemonic such as OUT into a same-named Amy label.
    return `${instruction[1]}${instruction[2]}${rewrittenOperands}${comment}`;
  }

  // In Z80 assembly an operand wholly inside parentheses is a memory access:
  // `ld de,(100 + 200)` reads the word stored at address 300. A constant
  // expression the user wrote in parentheses must stay an immediate value, so
  // it is emitted as `0+(100 + 200)`.
  function isWhollyParenthesized(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) return false;
    let depth = 0;
    for (let index = 0; index < trimmed.length; index += 1) {
      if (trimmed[index] === "(") depth += 1;
      else if (trimmed[index] === ")") {
        depth -= 1;
        if (depth === 0 && index < trimmed.length - 1) return false;
      }
    }
    return depth === 0;
  }

  function symbolOrValue(token) {
    const text = rewriteUserSymbolsInExpression(normalizeExpression(token));
    return isWhollyParenthesized(text) ? `0+${String(text).trim()}` : text;
  }

  function resolveAddressSymbol(token) {
    const info = getRuntimeInfo(token);
    if (info) return scopedRuntimeName(token);
    return resolveNamedAsmSymbol(token) || token;
  }

  function resolveJumpTarget(name) {
    return labelAsmSymbols.get(name) || procAsmSymbols.get(name) || name;
  }

  function resolveSourceJumpTarget(name) {
    return labelAsmSymbols.get(name) || procAsmSymbols.get(name) || null;
  }

  function formatUnknownJumpTargetLog(name, rawLine) {
    return `Unknown jump target: ${name} in ${rawLine}. Define it as '${name}:', 'label ${name}:', or a matching subroutine.`;
  }

  function formatUnknownCallTargetLog(name, rawLine) {
    return `Unknown call target: ${name} in ${rawLine}. Define it as 'sub ${name}:' or a matching function/subroutine signature.`;
  }

  function runtimeParamSlotSize(type, declaredType = type) {
    if (type === "u32" || type === "i32") return 4;
    if (type === "fp5") return 5;
    if (type === "int8") return 2;
    if (type === "int16") return 2;
    if (normalizeRuntimeType(declaredType) === "u32" || normalizeRuntimeType(declaredType) === "i32") return 4;
    if (normalizeRuntimeType(declaredType) === "fp5") return 5;
    return runtimeTypeSize(type);
  }

  return {
    CANONICAL_SOURCE_TYPE_NAMES,
    REMOVED_SOURCE_TYPE_NAMES,
    canonicalSourceTypeList,
    resolveSourceTypeName,
    isCanonicalSourceTypeName,
    isSupportedSourceTypeName,
    isRemovedSourceTypeName,
    normalizeRuntimeType,
    normalizeDeclaredType,
    registerSourceTypeAlias,
    isFix8_8DeclaredType,
    isUFix8_8DeclaredType,
    isFix16_16DeclaredType,
    isFp5DeclaredType,
    isAnyFixedDeclaredType,
    isAnyFixed8DeclaredType,
    symbolOrValue,
    allocateUserAsmSymbol,
    ensureMappedAsmSymbol,
    ensureConstAsmSymbol,
    ensureDataAsmSymbol,
    ensureAssetAsmSymbol,
    ensureProcAsmSymbol,
    ensureLabelAsmSymbol,
    ensureUserVarAsmSymbol,
    resolveNamedAsmSymbol,
    rewriteUserSymbolsInExpression,
    rewriteUserSymbolsInAsmLine,
    resolveAddressSymbol,
    resolveJumpTarget,
    resolveSourceJumpTarget,
    formatUnknownJumpTargetLog,
    formatUnknownCallTargetLog,
    runtimeParamSlotSize
  };
}
