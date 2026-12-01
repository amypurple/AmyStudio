import { emitLoadRoutineInputFromAst } from "./routineRegisterLoadHelpers.js";

export function createExpressionComputeHelpers({
  resolveExpressionAstComputationType,
  emitLoadInt8Into,
  emitLoadInt16ValueIntoHL,
  resolveValueType,
  resolveDeclaredValueType,
  isAnyFixedDeclaredType,
  isSignedDeclaredType,
  normalizeDeclaredType,
  runtimeTypeForDeclaredType,
  parseFixedPointLiteral,
  formatFixedPointLiteral16,
  renderExpressionAst,
  tryEvaluateConstantExpression,
  tryEvaluateCompileTimeNumericExpression,
  symbolOrValue,
  emitRandomCountIntoA,
  emitScaleAByConst,
  emitStoreInt8FromA,
  emitStoreInt16FromHL,
  makeGeneratedLabel,
  getRuntimeInfo,
  scopedRuntimeName,
  parseBuiltinInputRef
}) {
  function emitCombinedJoypadBooleanOr(node) {
    if (node?.kind !== "binary" || node.op !== "|" || typeof parseBuiltinInputRef !== "function") return null;
    const left = parseBuiltinInputRef(node.left);
    const right = parseBuiltinInputRef(node.right);
    const supportedSources = new Set([
      "joypad_bit",
      "joypad_mask",
      "joypad_pressed_bit",
      "joypad_pressed_mask",
      "joypad_released_bit",
      "joypad_released_mask"
    ]);
    if (!left || !right || !supportedSources.has(left.source) || left.source !== right.source) return null;
    if (left.property !== right.property || !left.runtimeName || !right.runtimeName || left.pad === right.pad) return null;

    const mask = left.source.endsWith("_bit") ? (1 << left.bit) : left.mask;
    const trueLabel = makeGeneratedLabel("InputOrTrue");
    const doneLabel = makeGeneratedLabel("InputOrDone");
    return [
      `    ld a,(${left.runtimeName})`,
      "    ld b,a",
      `    ld a,(${right.runtimeName})`,
      "    or b",
      `    and $${mask.toString(16).toUpperCase()}`,
      `    jr nz,${trueLabel}`,
      "    xor a",
      `    jr ${doneLabel}`,
      `${trueLabel}:`,
      "    ld a,1",
      `${doneLabel}:`
    ];
  }

  function emitComputeExpressionAst(node, preferredDeclaredType = null) {
    // A division, remainder or right shift sees the bits a byte would have
    // dropped, so when either side holds +, -, * or << anywhere inside it the whole
    // expression is computed at 16 bits and truncated only on store.
    const hasArithmetic = (inner) => inner?.kind === "binary"
      ? (["+", "-", "*", "<<"].includes(inner.op) || hasArithmetic(inner.left) || hasArithmetic(inner.right))
      : inner?.kind === "unary" ? hasArithmetic(inner.expr) : false;
    const widenIntermediate = ["/", ">>", "%", "mod"].includes(node?.op)
      && (hasArithmetic(node.left) || (node.op !== ">>" && hasArithmetic(node.right)))
      && ["u8", "i8", "boolean", "bool", "byte"].includes(String(preferredDeclaredType || "").toLowerCase());
    const effectivePreferred = widenIntermediate
      ? (isSignedDeclaredType(preferredDeclaredType) ? "i16" : "u16")
      : preferredDeclaredType;
    let computationType = resolveExpressionAstComputationType(node, effectivePreferred);
    const normalizedPreferred = normalizeDeclaredType(effectivePreferred);
    if (node?.kind === "binary" && ["+", "-", "*"].includes(node.op)
      && ["u16", "i16"].includes(normalizedPreferred)) {
      computationType = { declaredType: normalizedPreferred, runtimeType: "int16" };
    }
    if (!computationType) return null;
    if (computationType.runtimeType === "int8") {
      const lines = emitLoadInt8AstIntoA(node);
      if (!lines) return null;
      return { ...computationType, register: "a", lines };
    }
    if (computationType.runtimeType === "int16") {
      const lines = emitLoadInt16AstIntoHL(node, computationType.declaredType);
      if (!lines) return null;
      return { ...computationType, register: "hl", lines };
    }
    return null;
  }

  function emitStoreComputedExpression(target, computed) {
    if (!computed) return null;
    const targetType = resolveValueType(target);
    const targetDeclaredType = resolveDeclaredValueType(target);
    if (!targetType) return null;
    if (targetType === "int8") {
      const storeTarget = emitStoreInt8FromA(target);
      if (!storeTarget) return null;
      if (computed.runtimeType === "int8") return [...computed.lines, ...storeTarget];
      if (computed.runtimeType === "int16") {
        if (isAnyFixedDeclaredType(computed.declaredType)) return [...computed.lines, "    ld a,h", ...storeTarget];
        return [...computed.lines, "    ld a,l", ...storeTarget];
      }
      return null;
    }
    if (targetType === "int16") {
      const storeTarget = emitStoreInt16FromHL(target);
      if (!storeTarget) return null;
      if (computed.runtimeType === "int16") return [...computed.lines, ...storeTarget];
      if (computed.runtimeType === "int8") {
        if (isAnyFixedDeclaredType(targetDeclaredType)) {
          return [
            ...computed.lines,
            "    ld h,a",
            "    ld l,0",
            ...storeTarget
          ];
        }
        const signed = isSignedDeclaredType(computed.declaredType || targetDeclaredType);
        return [
          ...computed.lines,
          "    ld l,a",
          ...(signed ? ["    add a,a", "    sbc a,a"] : ["    ld a,0"]),
          "    ld h,a",
          ...storeTarget
        ];
      }
      return null;
    }
    return null;
  }

  function emitLoadUnsignedShiftCountIntoA(node, saturation) {
    const computationType = resolveExpressionAstComputationType(node, "u16");
    if (!computationType || isSignedDeclaredType(computationType.declaredType)) return null;
    if (computationType.runtimeType === "int8") return emitLoadInt8AstIntoA(node);
    if (computationType.runtimeType !== "int16") return null;
    const loadWord = emitLoadInt16AstIntoHL(node, computationType.declaredType);
    if (!loadWord) return null;
    const lowByte = makeGeneratedLabel("ShiftCountLowByte");
    const ready = makeGeneratedLabel("ShiftCountLoaded");
    return [
      ...loadWord,
      "    ld a,h",
      "    or a",
      `    jr z,${lowByte}`,
      `    ld a,${saturation}`,
      `    jr ${ready}`,
      `${lowByte}:`,
      "    ld a,l",
      `${ready}:`
    ];
  }

  function emitStoreComputedToScratch32(baseLabel, computed, signedExtend = isSignedDeclaredType(computed?.declaredType)) {
    if (!computed) return null;
    if (computed.runtimeType === "int8") {
      return [
        ...computed.lines,
        `    ld (${baseLabel}+0),a`,
        ...(signedExtend
          ? ["    add a,a", "    sbc a,a"]
          : ["    xor a"]),
        `    ld (${baseLabel}+1),a`,
        `    ld (${baseLabel}+2),a`,
        `    ld (${baseLabel}+3),a`
      ];
    }
    if (computed.runtimeType === "int16") {
      return [
        ...computed.lines,
        "    ld a,l",
        `    ld (${baseLabel}+0),a`,
        "    ld a,h",
        `    ld (${baseLabel}+1),a`,
        ...(signedExtend
          ? ["    ld a,h", "    add a,a", "    sbc a,a"]
          : ["    xor a"]),
        `    ld (${baseLabel}+2),a`,
        `    ld (${baseLabel}+3),a`
      ];
    }
    return null;
  }

  function coerceComputedExpressionForCompare(computed, declaredType) {
    if (!computed) return null;
    const normalizedDeclaredType = normalizeDeclaredType(declaredType) || computed.declaredType;
    return {
      ...computed,
      declaredType: normalizedDeclaredType,
      runtimeType: computed.runtimeType === "u32" || computed.runtimeType === "i32"
        ? runtimeTypeForDeclaredType(normalizedDeclaredType)
        : computed.runtimeType
    };
  }

  function emitLoadModulo16AstIntoHL(node, preferredDeclaredType = null) {
    const leftType = resolveExpressionAstComputationType(node.left);
    const rightType = resolveExpressionAstComputationType(node.right);
    if (!leftType || !rightType) return null;
    // Division and remainder interpret the dividend in its own domain. The
    // destination and divisor must not reinterpret an unsigned dividend.
    // A literal dividend has no domain of its own: when it fits a signed word
    // and the divisor is signed, the operation is signed (1885 mod -43 = 36).
    const leftValue = tryEvaluateAstInteger(node.left);
    const rightValue = tryEvaluateAstInteger(node.right);
    const signed = isSignedDeclaredType(leftType.declaredType)
      || (leftValue !== null && leftValue >= -0x8000 && leftValue <= 0x7FFF && isSignedDeclaredType(rightType.declaredType));
    if (leftValue !== null && rightValue !== null) {
      if (rightValue === 0) return ["    ld hl,0"];
      const quotient = Math.trunc(leftValue / rightValue);
      const remainder = leftValue - quotient * rightValue;
      return emitLoadInt16ValueIntoHL(String(remainder));
    }
    if (!signed && rightValue === 1) return ["    ld hl,0"];
    if (!signed && Number.isInteger(rightValue) && rightValue >= 2 && rightValue <= 0x8000
      && (rightValue & (rightValue - 1)) === 0) {
      const loadLeft = emitLoadInt16AstIntoHL(node.left, "u16");
      if (!loadLeft) return null;
      const mask = rightValue - 1;
      if (mask <= 0xFF) {
        return [...loadLeft, "    ld a,l", `    and ${mask}`, "    ld l,a", "    ld h,0"];
      }
      return [...loadLeft, "    ld a,h", `    and ${(mask >> 8) & 0xFF}`, "    ld h,a"];
    }
    const loadLeft = emitLoadInt16AstIntoHL(node.left, signed ? "i16" : "u16");
    const loadRight = emitLoadRoutineInputFromAst({
      routineName: signed ? "AMY_I16_MOD" : "AMY_U16_DIV",
      input: "bc",
      node: node.right,
      signed,
      expressionType: rightType,
      renderExpressionAst,
      emitLoadInt8Into,
      emitLoadInt16AstIntoHL,
      tryEvaluateAstInteger,
      symbolOrValue,
      isSignedDeclaredType
    });
    if (!loadLeft || !loadRight) return null;
    return [
      ...loadLeft,
      "    push hl",
      ...loadRight,
      "    pop hl",
      `    call ${signed ? "AMY_I16_MOD" : "AMY_U16_DIV"}`,
      ...(signed ? [] : ["    ld hl,(AMY_U16_DIV_REM)"])
    ];
  }

  function tryEvaluateAstInteger(node) {
    if (!node) return null;
    const rendered = renderExpressionAst(node);
    const value = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression(rendered)
      : tryEvaluateConstantExpression(rendered);
    if (!Number.isInteger(value)) return null;
    return value;
  }

  function valueFitsDeclaredDomain(value, declaredType) {
    const lowered = normalizeDeclaredType(declaredType);
    if (lowered === "u8" || lowered === "boolean") return value >= 0 && value <= 0xFF;
    if (lowered === "i8") return value >= -128 && value <= 127;
    if (lowered === "u16") return value >= 0 && value <= 0xFFFF;
    if (lowered === "i16") return value >= -32768 && value <= 32767;
    return false;
  }

  function randomMaskForCount(count) {
    if (!Number.isInteger(count) || count <= 0 || count > 256) return null;
    let mask = 0;
    let top = count - 1;
    do {
      mask = (mask << 1) | 1;
      top >>= 1;
    } while (top > 0);
    return mask & 0xFF;
  }

  function resolveAbsdiffDomains(leftNode, rightNode, leftType, rightType) {
    let leftSigned = isSignedDeclaredType(leftType?.declaredType);
    let rightSigned = isSignedDeclaredType(rightType?.declaredType);
    if (leftSigned === rightSigned) return { leftSigned, rightSigned };
    const leftValue = tryEvaluateAstInteger(leftNode);
    const rightValue = tryEvaluateAstInteger(rightNode);
    if (leftValue !== null && rightValue === null && valueFitsDeclaredDomain(leftValue, rightType?.declaredType)) {
      leftSigned = rightSigned;
    } else if (rightValue !== null && leftValue === null && valueFitsDeclaredDomain(rightValue, leftType?.declaredType)) {
      rightSigned = leftSigned;
    } else if (leftValue !== null && rightValue !== null) {
      const magnitude = Math.abs(leftValue - rightValue);
      if (magnitude <= 0xFFFF) return { leftSigned: false, rightSigned: false, constantMagnitude: magnitude };
    }
    if (leftSigned !== rightSigned) return null;
    return { leftSigned, rightSigned };
  }

  function evaluateAstNumericByteConstant(node) {
    if (!node) return null;
    const rendered = renderExpressionAst(node);
    const value = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression(rendered)
      : tryEvaluateConstantExpression(rendered);
    return Number.isInteger(value) ? value : null;
  }

  function loadLinesClobberB(lines) {
    return Array.isArray(lines) && lines.some((line) => /\b(?:b|bc)\b/i.test(String(line || "").replace(/;.*/, "")));
  }

  function loadLinesContainCall(lines) {
    return Array.isArray(lines) && lines.some((line) => /^\s*(?:call|rst)\b/i.test(String(line || "").replace(/;.*/, "")));
  }

  function isDirectByteLoadToken(token) {
    const text = String(token || "").trim();
    if (!text) return false;
    if (/^(?:whole|fraction|highbyte|lowbyte)\s+[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?$/i.test(text)) return true;
    if (/^sprite\s+.+?\s+(?:y|x|pattern|color)$/i.test(text)) return true;
    return /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?$|^\$[0-9A-Fa-f]+$|^[0-9]+$/.test(text);
  }

  function emitLoadInt8RuntimeMultiplyAstIntoA(node) {
    const leftType = resolveExpressionAstComputationType(node.left);
    const rightType = resolveExpressionAstComputationType(node.right);
    if (leftType?.runtimeType !== "int8" || rightType?.runtimeType !== "int8") return null;
    const loadLeft = emitLoadInt8AstIntoA(node.left);
    const loadRight = emitLoadInt8AstIntoA(node.right);
    if (!loadLeft || !loadRight) return null;
    const loopLabel = makeGeneratedLabel("Mul8ExprLoop");
    const doneLabel = makeGeneratedLabel("Mul8ExprDone");
    return [
      ...loadLeft,
      "    push af",
      ...loadRight,
      "    ld c,a",
      "    pop af",
      "    ld b,a",
      "    ld a,c",
      "    or a",
      `    jr z,${doneLabel}`,
      "    xor a",
      `${loopLabel}:`,
      "    add a,b",
      "    dec c",
      `    jr nz,${loopLabel}`,
      `${doneLabel}:`
    ];
  }

  function emitLoadInt8RuntimeDivideAstIntoA(node) {
    const leftType = resolveExpressionAstComputationType(node.left);
    const rightType = resolveExpressionAstComputationType(node.right);
    if (leftType?.runtimeType !== "int8" || rightType?.runtimeType !== "int8") return null;
    const signed = isSignedDeclaredType(leftType.declaredType) || isSignedDeclaredType(rightType.declaredType);
    if (signed) {
      const divide = emitLoadInt16RuntimeDivideAstIntoHL(node, "i16");
      return divide ? [...divide, "    ld a,l"] : null;
    }
    const loadLeft = emitLoadInt8AstIntoA(node.left);
    const loadRight = emitLoadInt8AstIntoA(node.right);
    if (!loadLeft || !loadRight) return null;
    const nonZeroLabel = makeGeneratedLabel("Div8ExprNonZero");
    const loopLabel = makeGeneratedLabel("Div8ExprLoop");
    const doneLabel = makeGeneratedLabel("Div8ExprDone");
    const finishLabel = makeGeneratedLabel("Div8ExprFinish");
    return [
      ...loadRight,
      "    or a",
      `    jr nz,${nonZeroLabel}`,
      "    xor a",
      `    jr ${finishLabel}`,
      `${nonZeroLabel}:`,
      "    push af",
      ...loadLeft,
      "    pop bc",
      "    ld c,0",
      `${loopLabel}:`,
      "    cp b",
      `    jr c,${doneLabel}`,
      "    sub b",
      "    inc c",
      `    jr ${loopLabel}`,
      `${doneLabel}:`,
      "    ld a,c",
      `${finishLabel}:`
    ];
  }

  function emitLoadInt16RuntimeMultiplyAstIntoHL(node, preferredDeclaredType = null) {
    const leftType = resolveExpressionAstComputationType(node.left, preferredDeclaredType);
    const rightType = resolveExpressionAstComputationType(node.right, preferredDeclaredType);
    // In a word context a byte operand such as `(X & 255)` is widened by the
    // 16-bit loader below, so the product keeps all 16 bits.
    const wordContext = ["u16", "i16"].includes(normalizeDeclaredType(preferredDeclaredType));
    const usable = (type) => type?.runtimeType === "int16" || (wordContext && type?.runtimeType === "int8");
    if (!usable(leftType) || !usable(rightType)) return null;
    const fixedType = isAnyFixedDeclaredType(preferredDeclaredType)
      ? normalizeDeclaredType(preferredDeclaredType)
      : null;
    if (fixedType) {
      const loadLeft = emitLoadInt16AstIntoHL(node.left, fixedType);
      const loadRight = emitLoadInt16AstIntoHL(node.right, fixedType);
      if (!loadLeft || !loadRight) return null;
      return [
        ...loadLeft,
        "    push hl",
        ...loadRight,
        "    ex de,hl",
        "    pop hl",
        `    call ${fixedType === "ufix8_8" ? "AMY_UFX8_8_MUL" : "AMY_FX8_8_MUL"}`
      ];
    }
    if (isAnyFixedDeclaredType(leftType.declaredType) || isAnyFixedDeclaredType(rightType.declaredType)) return null;
    const loadLeft = emitLoadInt16AstIntoHL(node.left, preferredDeclaredType);
    const loadRight = emitLoadInt16AstIntoHL(node.right, preferredDeclaredType);
    if (!loadLeft || !loadRight) return null;
    const loopLabel = makeGeneratedLabel("Mul16ExprLoop");
    const skipLabel = makeGeneratedLabel("Mul16ExprSkip");
    return [
      ...loadLeft,
      "    push hl",
      ...loadRight,
      "    ld b,h",
      "    ld c,l",
      "    pop de",
      "    ld hl,0",
      "    ld a,16",
      `${loopLabel}:`,
      "    srl b",
      "    rr c",
      `    jr nc,${skipLabel}`,
      "    add hl,de",
      `${skipLabel}:`,
      "    sla e",
      "    rl d",
      "    dec a",
      `    jr nz,${loopLabel}`
    ];
  }

  function emitLoadInt16RuntimeDivideAstIntoHL(node, preferredDeclaredType = null) {
    const leftType = resolveExpressionAstComputationType(node.left);
    const rightType = resolveExpressionAstComputationType(node.right);
    if (!["int8", "int16"].includes(leftType?.runtimeType) || !["int8", "int16"].includes(rightType?.runtimeType)) return null;
    const fixedType = isAnyFixedDeclaredType(preferredDeclaredType)
      ? normalizeDeclaredType(preferredDeclaredType)
      : null;
    if (fixedType) {
      const loadLeft = emitLoadInt16AstIntoHL(node.left, fixedType);
      const loadRight = emitLoadInt16AstIntoHL(node.right, fixedType);
      if (!loadLeft || !loadRight) return null;
      return [
        ...loadLeft,
        "    push hl",
        ...loadRight,
        "    ex de,hl",
        "    pop hl",
        `    call ${fixedType === "ufix8_8" ? "AMY_UFX8_8_DIV" : "AMY_FX8_8_DIV"}`
      ];
    }
    if (isAnyFixedDeclaredType(leftType.declaredType) || isAnyFixedDeclaredType(rightType.declaredType)) return null;
    // As for remainder: a literal dividend that fits a signed word divides
    // signed when the divisor is signed (1885 / -43 = -43, not 0).
    const literalDividend = tryEvaluateAstInteger(node.left);
    const signed = isSignedDeclaredType(leftType.declaredType)
      || (literalDividend !== null && literalDividend >= -0x8000 && literalDividend <= 0x7FFF && isSignedDeclaredType(rightType.declaredType));
    const rightValue = tryEvaluateAstInteger(node.right);
    if (!signed && rightValue === 1) return emitLoadInt16AstIntoHL(node.left, "u16");
    if (!signed && Number.isInteger(rightValue) && rightValue >= 2 && rightValue <= 0x8000
      && (rightValue & (rightValue - 1)) === 0) {
      const loadLeft = emitLoadInt16AstIntoHL(node.left, "u16");
      if (!loadLeft) return null;
      const shiftCount = Math.log2(rightValue);
      const lines = [...loadLeft];
      if (shiftCount >= 8) {
        lines.push("    ld l,h", "    ld h,0");
        for (let index = 8; index < shiftCount; index += 1) lines.push("    srl l");
      } else {
        for (let index = 0; index < shiftCount; index += 1) lines.push("    srl h", "    rr l");
      }
      return lines;
    }
    const loadLeft = emitLoadInt16AstIntoHL(node.left, signed ? "i16" : "u16");
    const loadRight = emitLoadRoutineInputFromAst({
      routineName: signed ? "AMY_I16_DIV" : "AMY_U16_DIV",
      input: "bc",
      node: node.right,
      signed,
      expressionType: rightType,
      renderExpressionAst,
      emitLoadInt8Into,
      emitLoadInt16AstIntoHL,
      tryEvaluateAstInteger,
      symbolOrValue,
      isSignedDeclaredType
    });
    if (!loadLeft || !loadRight) return null;
    return [
      ...loadLeft,
      "    push hl",
      ...loadRight,
      "    pop hl",
      `    call ${signed ? "AMY_I16_DIV" : "AMY_U16_DIV"}`
    ];
  }
  function emitLoadInt8AstIntoA(node) {
    if (!node) return null;
    if (node.kind === "number") return emitLoadInt8Into("a", node.value);
    if (node.kind === "identifier") return emitLoadInt8Into("a", node.name);
    if (node.kind === "call") {
      const callName = node.name.toLowerCase();
      if ((callName === "highbyte" || callName === "lowbyte") && node.args.length === 1) {
        const loadWord = emitLoadInt16AstIntoHL(node.args[0]);
        if (!loadWord) return null;
        return [...loadWord, callName === "highbyte" ? "    ld a,h" : "    ld a,l"];
      }
      if (callName === "random" && node.args.length === 1) {
        return emitRandomCountIntoA(renderExpressionAst(node.args[0]));
      }
      if (callName === "random" && node.args.length === 2) {
        if (renderExpressionAst(node.args[0]) === renderExpressionAst(node.args[1])) {
          return emitLoadInt8AstIntoA(node.args[0]);
        }
        const evaluateRandomBound = (argNode) => {
          const rendered = renderExpressionAst(argNode);
          return typeof tryEvaluateCompileTimeNumericExpression === "function"
            ? tryEvaluateCompileTimeNumericExpression(rendered)
            : tryEvaluateConstantExpression(rendered);
        };
        const minValue = evaluateRandomBound(node.args[0]);
        const maxValue = evaluateRandomBound(node.args[1]);
        const retryLabel = makeGeneratedLabel("RandomBetweenRetry");
        const singleValueLabel = makeGeneratedLabel("RandomBetweenSingle");
        const doneLabel = makeGeneratedLabel("RandomBetweenDone");
        const rangeLines = [];
        if (minValue !== null && maxValue !== null) {
          const fullRange = maxValue - minValue + 1;
          if (fullRange === 1) return [`    ld a,${symbolOrValue(String(minValue & 0xFF))}`];
          if (fullRange < 1) return null;
          if (fullRange === 256) {
            return [
              "    call AMY_RANDOM_U8",
              ...(minValue ? [`    add a,${symbolOrValue(String(minValue & 0xFF))}`] : [])
            ];
          }
          const range = (fullRange & 0xFF);
          const mask = randomMaskForCount(fullRange);
          if (mask === null) return null;
          rangeLines.push(
            `    ld c,${symbolOrValue(String(minValue & 0xFF))}`,
            `    ld b,${symbolOrValue(String(range))}`,
            `    ld d,${symbolOrValue(String(mask))}`
          );
        } else {
          const loadMax = maxValue !== null
            ? [`    ld a,${symbolOrValue(String(maxValue & 0xFF))}`]
            : emitLoadInt8AstIntoA(node.args[1]);
          const loadMin = minValue !== null
            ? [`    ld c,${symbolOrValue(String(minValue & 0xFF))}`]
            : emitLoadInt8AstIntoA(node.args[0]);
          if (!loadMax || !loadMin) return null;
          rangeLines.push(
            ...loadMax,
            ...(maxValue === null ? ["    ld b,a"] : []),
            ...loadMin,
            ...(minValue === null ? ["    ld c,a"] : []),
            ...(maxValue === null ? ["    ld a,b"] : []),
            "    sub c",
            "    inc a",
            "    ld b,a"
          );
        }
        return [
          ...rangeLines,
          ...(minValue === null || maxValue === null ? [
            "    ld a,b",
            "    cp 1",
            `    jr z,${singleValueLabel}`
          ] : []),
          `${retryLabel}:`,
          "    push bc",
          "    push de",
          "    call AMY_RANDOM_U8",
          "    pop de",
          "    pop bc",
          ...(minValue !== null && maxValue !== null ? ["    and d"] : []),
          "    cp b",
          `    jr nc,${retryLabel}`,
          "    add a,c",
          ...(minValue === null || maxValue === null ? [
            `    jr ${doneLabel}`,
            `${singleValueLabel}:`,
            "    ld a,c",
            `${doneLabel}:`
          ] : [])
        ];
      }
      if ((callName === "min" || callName === "max") && node.args.length === 2) {
        const loadLeft = emitLoadInt8AstIntoA(node.args[0]);
        const loadRight = emitLoadInt8AstIntoA(node.args[1]);
        if (!loadLeft || !loadRight) return null;
        const resultType = resolveExpressionAstComputationType(node);
        const signedCompare = isSignedDeclaredType(resultType?.declaredType);
        const doneLabel = makeGeneratedLabel(callName === "min" ? "MinDone" : "MaxDone");
        const keepLeftBranches = callName === "min"
          ? [`    jr c,${doneLabel}`, `    jr z,${doneLabel}`]
          : [`    jr nc,${doneLabel}`];
        return [
          ...loadLeft,
          "    push af",
          ...loadRight,
          "    ld b,a",
          "    pop af",
          ...(signedCompare ? [
            "    ld c,a",
            "    ld a,b",
            "    xor $80",
            "    ld d,a",
            "    ld a,c",
            "    xor $80"
          ] : []),
          ...(signedCompare ? ["    cp d", "    ld a,c"] : ["    cp b"]),
          ...keepLeftBranches,
          "    ld a,b",
          `${doneLabel}:`
        ];
      }
      if (callName === "absdiff" && node.args.length === 2) {
        const leftType = resolveExpressionAstComputationType(node.args[0]);
        const rightType = resolveExpressionAstComputationType(node.args[1]);
        if (leftType?.runtimeType !== "int8" || rightType?.runtimeType !== "int8") return null;
        const domains = resolveAbsdiffDomains(node.args[0], node.args[1], leftType, rightType);
        if (!domains) return null;
        if (domains.constantMagnitude !== undefined) {
          if (domains.constantMagnitude > 0xFF) return null;
          return [`    ld a,${symbolOrValue(String(domains.constantMagnitude))}`];
        }
        if (domains.leftSigned || domains.rightSigned) return null;
        const loadLeft = emitLoadInt8AstIntoA(node.args[0]);
        const loadRight = emitLoadInt8AstIntoA(node.args[1]);
        if (!loadLeft || !loadRight) return null;
        const leftGreaterOrEqualLabel = makeGeneratedLabel("AbsDiff8LeftGE");
        const doneLabel = makeGeneratedLabel("AbsDiff8Done");
        return [
          ...loadLeft,
          "    push af",
          ...loadRight,
          "    ld b,a",
          "    pop af",
          "    cp b",
          `    jr nc,${leftGreaterOrEqualLabel}`,
          "    ld c,a",
          "    ld a,b",
          "    sub c",
          `    jr ${doneLabel}`,
          `${leftGreaterOrEqualLabel}:`,
          "    sub b",
          `${doneLabel}:`
        ];
      }
      if (callName === "abs" && node.args.length === 1) {
        const loadArg = emitLoadInt8AstIntoA(node.args[0]);
        if (!loadArg) return null;
        const positiveLabel = makeGeneratedLabel("AbsPositive");
        return [
          ...loadArg,
          "    bit 7,a",
          `    jr z,${positiveLabel}`,
          "    neg",
          `${positiveLabel}:`
        ];
      }
      if (["random", "min", "max", "absdiff", "abs"].includes(callName)) return null;
      return emitLoadInt8Into("a", renderExpressionAst(node));
    }
    if (node.kind === "index") return emitLoadInt8Into("a", `${node.name}[${renderExpressionAst(node.index)}]`);
    if (node.kind === "member" || node.kind === "subscript") return emitLoadInt8Into("a", renderExpressionAst(node));
    if (node.kind === "unary") {
      if (node.op === "+") return emitLoadInt8AstIntoA(node.expr);
      const loadExpr = emitLoadInt8AstIntoA(node.expr);
      if (!loadExpr) return null;
      if (node.op === "~") return [...loadExpr, "    cpl"];
      return [...loadExpr, "    neg"];
    }
    if (node.kind === "binary") {
      if (node.op === "+" || node.op === "-" || node.op === "&" || node.op === "|" || node.op === "^") {
        const combinedJoypadBoolean = emitCombinedJoypadBooleanOr(node);
        if (combinedJoypadBoolean) return combinedJoypadBoolean;
        const leftValue = evaluateAstNumericByteConstant(node.left);
        const rightValue = evaluateAstNumericByteConstant(node.right);
        const immediate = (value) => symbolOrValue(String(value & 0xFF));
        if (rightValue !== null) {
          const loadLeft = emitLoadInt8AstIntoA(node.left);
          if (!loadLeft) return null;
          const opInstr = node.op === "+" ? `add a,${immediate(rightValue)}`
            : node.op === "-" ? `sub ${immediate(rightValue)}`
            : node.op === "&" ? `and ${immediate(rightValue)}`
            : node.op === "|" ? `or ${immediate(rightValue)}`
            : `xor ${immediate(rightValue)}`;
          return [...loadLeft, `    ${opInstr}`];
        }
        if (leftValue !== null && (node.op === "+" || node.op === "&" || node.op === "|" || node.op === "^")) {
          const loadRight = emitLoadInt8AstIntoA(node.right);
          if (!loadRight) return null;
          const opInstr = node.op === "+" ? `add a,${immediate(leftValue)}`
            : node.op === "&" ? `and ${immediate(leftValue)}`
            : node.op === "|" ? `or ${immediate(leftValue)}`
            : `xor ${immediate(leftValue)}`;
          return [...loadRight, `    ${opInstr}`];
        }
        if (leftValue !== null && node.op === "-") {
          const loadRight = emitLoadInt8AstIntoA(node.right);
          if (!loadRight) return null;
          return [...loadRight, "    ld b,a", `    ld a,${immediate(leftValue)}`, "    sub b"];
        }
        const leftToken = renderExpressionAst(node.left);
        const rightToken = renderExpressionAst(node.right);
        const opInstr = node.op === "+" ? "add a,b"
          : node.op === "-" ? "sub b"
          : node.op === "&" ? "and b"
          : node.op === "|" ? "or b"
          : "xor b";
        if (isDirectByteLoadToken(rightToken)) {
          const loadRightB = emitLoadInt8Into("b", rightToken);
          const loadLeftA = emitLoadInt8AstIntoA(node.left);
          if (loadRightB && loadLeftA && !loadLinesClobberB(loadLeftA) && !loadLinesContainCall(loadLeftA)) {
            return [...loadRightB, ...loadLeftA, `    ${opInstr}`];
          }
        }
        const loadLeft = emitLoadInt8AstIntoA(node.left);
        const loadRight = emitLoadInt8AstIntoA(node.right);
        if (!loadLeft || !loadRight) return null;
        return [...loadLeft, "    push af", ...loadRight, "    ld b,a", "    pop af", `    ${opInstr}`];
      }
      if (node.op === "*") {
        const leftValue = tryEvaluateAstInteger(node.left);
        const rightValue = tryEvaluateAstInteger(node.right);
        if (leftValue !== null && rightValue !== null) {
          return [`    ld a,${symbolOrValue(String((leftValue * rightValue) & 0xFF))}`];
        }
        if (leftValue !== null) {
          const loadRight = emitLoadInt8AstIntoA(node.right);
          const scale = emitScaleAByConst(leftValue);
          if (!loadRight || !scale) return null;
          return [...loadRight, ...scale];
        }
        if (rightValue !== null) {
          const loadLeft = emitLoadInt8AstIntoA(node.left);
          const scale = emitScaleAByConst(rightValue);
          if (!loadLeft || !scale) return null;
          return [...loadLeft, ...scale];
        }
        return emitLoadInt8RuntimeMultiplyAstIntoA(node);
      }
      if (node.op === "/") {
        const leftValue = tryEvaluateAstInteger(node.left);
        const rightValue = tryEvaluateAstInteger(node.right);
        if (leftValue !== null && rightValue !== null) {
          return [`    ld a,${symbolOrValue(String(rightValue === 0 ? 0 : (Math.trunc(leftValue / rightValue) & 0xFF)))}`];
        }
        if (Number.isInteger(rightValue) && rightValue > 1 && rightValue <= 0x80
            && (rightValue & (rightValue - 1)) === 0) {
          const leftDeclaredType = resolveDeclaredValueType(renderExpressionAst(node.left));
          if (!isSignedDeclaredType(leftDeclaredType)) {
            const loadLeft = emitLoadInt8AstIntoA(node.left);
            if (!loadLeft) return null;
            return [
              ...loadLeft,
              ...Array.from({ length: Math.log2(rightValue) }, () => "    srl a")
            ];
          }
          const shiftCount = Math.log2(rightValue);
          if (shiftCount <= 3) {
            const loadLeft = emitLoadInt8AstIntoA(node.left);
            if (!loadLeft) return null;
            const nonNegative = makeGeneratedLabel("DivSigned8ExprNonNegative");
            return [
              ...loadLeft,
              "    bit 7,a",
              `    jr z,${nonNegative}`,
              `    add a,${rightValue - 1}`,
              `${nonNegative}:`,
              ...Array.from({ length: shiftCount }, () => "    sra a")
            ];
          }
        }
        return emitLoadInt8RuntimeDivideAstIntoA(node);
      }
      if (node.op === "%") {
        const computationType = resolveExpressionAstComputationType(node);
        const needsWideIntermediate = node.left?.kind === "binary" && ["+", "-", "*"].includes(node.left.op);
        if (computationType?.runtimeType === "int16" || needsWideIntermediate) {
          const lines = emitLoadModulo16AstIntoHL(node, computationType?.declaredType || "u16");
          return lines ? [...lines, "    ld a,l"] : null;
        }
        const rightValue = tryEvaluateAstInteger(node.right);
        const leftDeclaredType = resolveDeclaredValueType(renderExpressionAst(node.left));
        if (Number.isInteger(rightValue) && rightValue > 0 && rightValue <= 256 && (rightValue & (rightValue - 1)) === 0) {
          if (!isSignedDeclaredType(leftDeclaredType)) {
            const loadLeft = emitLoadInt8AstIntoA(node.left);
            if (!loadLeft) return null;
            const mask = `$${((rightValue - 1) & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`;
            return [...loadLeft, `    and ${mask}`];
          }
        }
        if (Number.isInteger(rightValue) && rightValue > 0 && rightValue <= 0xFF && !isSignedDeclaredType(leftDeclaredType)) {
          const loadLeft = emitLoadInt8AstIntoA(node.left);
          if (!loadLeft) return null;
          if (rightValue === 1) return [...loadLeft, "    xor a"];
          const loop = makeGeneratedLabel("Mod8ExprLoop");
          const done = makeGeneratedLabel("Mod8ExprDone");
          return [
            ...loadLeft,
            `    ld b,${symbolOrValue(String(rightValue))}`,
            `${loop}:`,
            "    cp b",
            `    jr c,${done}`,
            "    sub b",
            `    jr ${loop}`,
            `${done}:`
          ];
        }
        const lines = emitLoadModulo16AstIntoHL(node, resolveDeclaredValueType(renderExpressionAst(node)) || null);
        if (!lines) return null;
        return [...lines, "    ld a,l"];
      }
      if (node.op === "<<" || node.op === ">>") {
        const shiftCount = tryEvaluateAstInteger(node.right);
        const loadLeft = emitLoadInt8AstIntoA(node.left);
        if (!loadLeft) return null;
        const declaredType = resolveDeclaredValueType(renderExpressionAst(node.left));
        const shiftInstr = node.op === "<<"
          ? "add a,a"
          : (isSignedDeclaredType(declaredType) ? "sra a" : "srl a");
        if (shiftCount === null) {
          const loadCount = emitLoadUnsignedShiftCountIntoA(node.right, 8);
          if (!loadCount) return null;
          const countReady = makeGeneratedLabel("Shift8CountReady");
          const shiftLoop = makeGeneratedLabel("Shift8Loop");
          const done = makeGeneratedLabel("Shift8Done");
          return [
            ...loadLeft,
            "    push af",
            ...loadCount,
            "    cp 9",
            `    jr c,${countReady}`,
            "    ld a,8",
            `${countReady}:`,
            "    ld b,a",
            "    pop af",
            "    inc b",
            "    dec b",
            `    jr z,${done}`,
            `${shiftLoop}:`,
            `    ${shiftInstr}`,
            `    djnz ${shiftLoop}`,
            `${done}:`
          ];
        }
        if (shiftCount < 0 || shiftCount > 7) return null;
        const shiftLines = [];
        for (let i = 0; i < shiftCount; i += 1) shiftLines.push(`    ${shiftInstr}`);
        return [...loadLeft, ...shiftLines];
      }
      return null;
    }
    return null;
  }

  function emitLoadInt16AstIntoHL(node, preferredDeclaredType = null) {
    if (!node) return null;
    if (node.kind === "number") {
      if (isAnyFixedDeclaredType(preferredDeclaredType)) {
        const fixedLiteral = parseFixedPointLiteral(node.value);
        if (fixedLiteral !== null) return [`    ld hl,${formatFixedPointLiteral16(fixedLiteral)}`];
      }
      return emitLoadInt16ValueIntoHL(node.value);
    }
    if (node.kind === "identifier") {
      const declaredType = resolveDeclaredValueType(node.name);
      const type = resolveValueType(node.name);
      if (isAnyFixedDeclaredType(preferredDeclaredType) && !isAnyFixedDeclaredType(declaredType) && type === "int8") {
        const loadByte = emitLoadInt8Into("a", node.name);
        if (!loadByte) return null;
        return [...loadByte, "    ld h,a", "    ld l,0"];
      }
      if (type === "int8") {
        const loadByte = emitLoadInt8Into("a", node.name);
        if (!loadByte) return null;
        if (isSignedDeclaredType(declaredType)) {
          return [...loadByte, "    ld l,a", "    add a,a", "    sbc a,a", "    ld h,a"];
        }
        return [...loadByte, "    ld l,a", "    ld h,0"];
      }
      return emitLoadInt16ValueIntoHL(node.name);
    }
    if (node.kind === "call") {
      const callName = String(node.name || "").toLowerCase();
      if (callName === "peek" && node.args.length === 1) {
        const loadByte = emitLoadInt8AstIntoA(node);
        if (!loadByte) return null;
        return [...loadByte, "    ld l,a", "    ld h,0"];
      }
      if ((callName === "highbyte" || callName === "lowbyte") && node.args.length === 1) {
        const loadWord = emitLoadInt16AstIntoHL(node.args[0]);
        if (!loadWord) return null;
        return [
          ...loadWord,
          ...(callName === "highbyte" ? ["    ld l,h", "    ld h,0"] : ["    ld h,0"])
        ];
      }
      if (callName === "random" && node.args.length === 1) {
        const count = tryEvaluateCompileTimeNumericExpression(renderExpressionAst(node.args[0]));
        if (Number.isInteger(count) && count > 256 && count <= 65536) {
          const countWord = count === 65536 ? 0 : count;
          const lines = [
            "    call AMY_RANDOM_U8",
            "    ld d,a",
            "    call AMY_RANDOM_U8",
            "    ld e,a",
            "    ex de,hl"
          ];
          if (countWord !== 0) {
            lines.push(
              `    ld bc,${symbolOrValue(String(countWord))}`,
              "    call AMY_U16_DIV",
              "    ld hl,(AMY_U16_DIV_REM)"
            );
          }
          return lines;
        }
      }
      if (callName === "absdiff" && node.args.length === 2) {
        const leftType = resolveExpressionAstComputationType(node.args[0]);
        const rightType = resolveExpressionAstComputationType(node.args[1]);
        const domains = resolveAbsdiffDomains(node.args[0], node.args[1], leftType, rightType);
        if (!domains) return null;
        if (domains.constantMagnitude !== undefined) {
          return [`    ld hl,${symbolOrValue(String(domains.constantMagnitude))}`];
        }
        const signedCompare = domains.leftSigned || domains.rightSigned;
        const loadLeft = emitLoadInt16AstIntoHL(node.args[0], preferredDeclaredType);
        const loadRight = emitLoadInt16AstIntoHL(node.args[1], preferredDeclaredType);
        if (!loadLeft || !loadRight) return null;
        const leftGreaterOrEqualLabel = makeGeneratedLabel("AbsDiff16LeftGE");
        const sameSignLabel = makeGeneratedLabel("AbsDiff16SameSign");
        const subtractLabel = makeGeneratedLabel("AbsDiff16Subtract");
        return [
          ...loadLeft,
          "    push hl",
          ...loadRight,
          "    ex de,hl",
          "    pop hl",
          ...(signedCompare
            ? [
                "    bit 7,h",
                `    jr z,${sameSignLabel}_LEFT_NONNEG`,
                "    bit 7,d",
                `    jr z,${subtractLabel}`,
                `    jr ${sameSignLabel}`,
                `${sameSignLabel}_LEFT_NONNEG:`,
                "    bit 7,d",
                `    jr nz,${leftGreaterOrEqualLabel}`,
                `${sameSignLabel}:`,
                "    push hl",
                "    or a",
                "    sbc hl,de",
                "    pop hl",
                `    jr nc,${leftGreaterOrEqualLabel}`
              ]
            : [
                "    push hl",
                "    or a",
                "    sbc hl,de",
                "    pop hl",
                `    jr nc,${leftGreaterOrEqualLabel}`
              ]),
          `${subtractLabel}:`,
          "    ex de,hl",
          "    or a",
          "    sbc hl,de",
          `    jr ${leftGreaterOrEqualLabel}_DONE`,
          `${leftGreaterOrEqualLabel}:`,
          "    or a",
          "    sbc hl,de",
          `${leftGreaterOrEqualLabel}_DONE:`
        ];
      }
      if (callName === "abs" && node.args.length === 1) {
        const loadArg = emitLoadInt16AstIntoHL(node.args[0], preferredDeclaredType);
        if (!loadArg) return null;
        const positiveLabel = makeGeneratedLabel("Abs16Positive");
        return [
          ...loadArg,
          "    bit 7,h",
          `    jr z,${positiveLabel}`,
          "    xor a",
          "    sub l",
          "    ld l,a",
          "    sbc a,a",
          "    sub h",
          "    ld h,a",
          `${positiveLabel}:`
        ];
      }
      if ((callName === "min" || callName === "max") && node.args.length === 2) {
        const loadLeft = emitLoadInt16AstIntoHL(node.args[0], preferredDeclaredType);
        const loadRight = emitLoadInt16AstIntoHL(node.args[1], preferredDeclaredType);
        if (!loadLeft || !loadRight) return null;
        const resultType = resolveExpressionAstComputationType(node, preferredDeclaredType);
        const signedCompare = isSignedDeclaredType(resultType?.declaredType);
        const keepLeftLabel = makeGeneratedLabel(callName === "min" ? "MinKeepLeft" : "MaxKeepLeft");
        const doneLabel = makeGeneratedLabel(callName === "min" ? "MinDone" : "MaxDone");
        const keepLeftBranches = callName === "min"
          ? [`    jr c,${keepLeftLabel}`, `    jr z,${keepLeftLabel}`]
          : [`    jr nc,${keepLeftLabel}`];
        return [
          ...loadLeft,
          "    push hl",
          ...loadRight,
          "    ex de,hl",
          "    pop hl",
          "    push hl",
          ...(signedCompare ? [
            "    ld a,h",
            "    xor $80",
            "    ld h,a",
            "    ld a,d",
            "    xor $80",
            "    ld d,a"
          ] : []),
          "    or a",
          "    sbc hl,de",
          ...keepLeftBranches,
          "    pop hl",
          "    ld h,d",
          "    ld l,e",
          ...(signedCompare ? ["    ld a,h", "    xor $80", "    ld h,a"] : []),
          `    jr ${doneLabel}`,
          `${keepLeftLabel}:`,
          "    pop hl",
          `${doneLabel}:`
        ];
      }
      const rendered = renderExpressionAst(node);
      const callType = resolveValueType(rendered);
      const declaredType = resolveDeclaredValueType(rendered);
      if (isAnyFixedDeclaredType(preferredDeclaredType) && !isAnyFixedDeclaredType(declaredType) && callType === "int8") {
        const loadByte = emitLoadInt8Into("a", rendered);
        if (!loadByte) return null;
        return [...loadByte, "    ld h,a", "    ld l,0"];
      }
      if (callType === "int8") {
        const loadByte = emitLoadInt8Into("a", rendered);
        if (!loadByte) return null;
        if (isSignedDeclaredType(declaredType)) {
          return [...loadByte, "    ld l,a", "    add a,a", "    sbc a,a", "    ld h,a"];
        }
        return [...loadByte, "    ld l,a", "    ld h,0"];
      }
      return emitLoadInt16ValueIntoHL(rendered);
    }
    if (node.kind === "index") {
      const rendered = `${node.name}[${renderExpressionAst(node.index)}]`;
      const indexType = resolveValueType(rendered);
      const declaredType = resolveDeclaredValueType(rendered);
      if (isAnyFixedDeclaredType(preferredDeclaredType) && !isAnyFixedDeclaredType(declaredType) && indexType === "int8") {
        const loadByte = emitLoadInt8Into("a", rendered);
        if (!loadByte) return null;
        return [...loadByte, "    ld h,a", "    ld l,0"];
      }
      if (indexType === "int8") {
        const loadByte = emitLoadInt8Into("a", rendered);
        if (!loadByte) return null;
        if (isSignedDeclaredType(declaredType)) {
          return [...loadByte, "    ld l,a", "    add a,a", "    sbc a,a", "    ld h,a"];
        }
        return [...loadByte, "    ld l,a", "    ld h,0"];
      }
      return emitLoadInt16ValueIntoHL(rendered);
    }
    if (node.kind === "member" || node.kind === "subscript") {
      const rendered = renderExpressionAst(node);
      const memberType = resolveValueType(rendered);
      const declaredType = resolveDeclaredValueType(rendered);
      if (isAnyFixedDeclaredType(preferredDeclaredType) && !isAnyFixedDeclaredType(declaredType) && memberType === "int8") {
        const loadByte = emitLoadInt8Into("a", rendered);
        if (!loadByte) return null;
        return [...loadByte, "    ld h,a", "    ld l,0"];
      }
      if (memberType === "int8") {
        const loadByte = emitLoadInt8Into("a", rendered);
        if (!loadByte) return null;
        if (isSignedDeclaredType(declaredType)) {
          return [...loadByte, "    ld l,a", "    add a,a", "    sbc a,a", "    ld h,a"];
        }
        return [...loadByte, "    ld l,a", "    ld h,0"];
      }
      return emitLoadInt16ValueIntoHL(rendered);
    }
    if (node.kind === "unary") {
      if (node.op === "+") return emitLoadInt16AstIntoHL(node.expr, preferredDeclaredType);
      if (node.op === "~") {
        const loadExpr = emitLoadInt16AstIntoHL(node.expr, preferredDeclaredType);
        if (!loadExpr) return null;
        return [...loadExpr, "    ld a,h", "    cpl", "    ld h,a", "    ld a,l", "    cpl", "    ld l,a"];
      }
      if (isAnyFixedDeclaredType(preferredDeclaredType)) {
        const fixedLiteral = parseFixedPointLiteral(renderExpressionAst(node));
        if (fixedLiteral !== null) return [`    ld hl,${formatFixedPointLiteral16(fixedLiteral)}`];
      }
      const constantValue = tryEvaluateConstantExpression(renderExpressionAst(node));
      if (constantValue !== null) return emitLoadInt16ValueIntoHL(String(constantValue));
      if (node.op === "-") {
        const loadExpr = emitLoadInt16AstIntoHL(node.expr, preferredDeclaredType);
        if (!loadExpr) return null;
        return [
          ...loadExpr,
          "    xor a",
          "    sub l",
          "    ld l,a",
          "    sbc a,a",
          "    sub h",
          "    ld h,a"
        ];
      }
      return null;
    }
    if (node.kind === "binary") {
      if (node.op === "&" || node.op === "|" || node.op === "^") {
        const loadLeft = emitLoadInt16AstIntoHL(node.left, preferredDeclaredType);
        const loadRight = emitLoadInt16AstIntoHL(node.right, preferredDeclaredType);
        if (!loadLeft || !loadRight) return null;
        const opInstr = node.op === "&" ? "and" : node.op === "|" ? "or" : "xor";
        return [
          ...loadLeft,
          "    push hl",
          ...loadRight,
          "    ex de,hl",
          "    pop hl",
          "    ld a,l",
          `    ${opInstr} e`,
          "    ld l,a",
          "    ld a,h",
          `    ${opInstr} d`,
          "    ld h,a"
        ];
      }
      if (node.op === "<<" || node.op === ">>") {
        const shiftCount = tryEvaluateAstInteger(node.right);
        const loadLeft = emitLoadInt16AstIntoHL(node.left, preferredDeclaredType);
        if (!loadLeft) return null;
        const leftType = resolveExpressionAstComputationType(node.left);
        const signedRightShift = node.op === ">>" && isSignedDeclaredType(leftType?.declaredType);
        if (node.op === "<<" && shiftCount >= 8 && shiftCount < 16) {
          return [
            ...loadLeft,
            "    ld h,l",
            "    ld l,0",
            ...Array.from({ length: shiftCount - 8 }, () => "    add hl,hl")
          ];
        }
        if (node.op === ">>" && shiftCount === 8) {
          if (!isSignedDeclaredType(leftType?.declaredType) && !isAnyFixedDeclaredType(leftType?.declaredType)) {
            return [...loadLeft, "    ld l,h", "    ld h,0"];
          }
        }
        if (node.op === ">>" && !isSignedDeclaredType(leftType?.declaredType)
          && !isAnyFixedDeclaredType(leftType?.declaredType)) {
          if (shiftCount === 7) {
            return [...loadLeft, "    add hl,hl", "    ld l,h", "    ld h,0", "    rl h"];
          }
          if (shiftCount > 8 && shiftCount < 16) {
            return [
              ...loadLeft,
              "    ld l,h",
              "    ld h,0",
              ...Array.from({ length: shiftCount - 8 }, () => "    srl l")
            ];
          }
        }
        const oneShift = node.op === "<<"
          ? ["    add hl,hl"]
          : signedRightShift
            ? ["    sra h", "    rr l"]
            : ["    srl h", "    rr l"];
        if (shiftCount === null) {
          const countDeclared = resolveDeclaredValueType(renderExpressionAst(node.right));
          const countType = resolveValueType(renderExpressionAst(node.right))
            || runtimeTypeForDeclaredType(countDeclared);
          const loadCount = emitLoadInt8AstIntoA(node.right);
          if (countType !== "int8" || isSignedDeclaredType(countDeclared) || !loadCount) return null;
          const countReady = makeGeneratedLabel("Shift16ExprCountReady");
          const shiftLoop = makeGeneratedLabel("Shift16ExprLoop");
          const done = makeGeneratedLabel("Shift16ExprDone");
          return [
            ...loadLeft,
            "    push hl",
            ...loadCount,
            "    cp 17",
            `    jr c,${countReady}`,
            "    ld a,16",
            `${countReady}:`,
            "    ld b,a",
            "    pop hl",
            "    inc b",
            "    dec b",
            `    jr z,${done}`,
            `${shiftLoop}:`,
            ...oneShift,
            `    djnz ${shiftLoop}`,
            `${done}:`
          ];
        }
        if (shiftCount < 0) return null;
        if (shiftCount >= 16) {
          if (signedRightShift) {
            return [...loadLeft, "    ld a,h", "    add a,a", "    sbc a,a", "    ld l,a", "    ld h,a"];
          }
          return [...loadLeft, "    ld hl,0"];
        }
        const shiftLines = [];
        for (let i = 0; i < shiftCount; i += 1) {
          shiftLines.push(...oneShift);
        }
        return [...loadLeft, ...shiftLines];
      }
      if (node.op === "*") {
        const leftValue = tryEvaluateAstInteger(node.left);
        const rightValue = tryEvaluateAstInteger(node.right);
        if (leftValue !== null && rightValue !== null) {
          return emitLoadInt16ValueIntoHL(String((leftValue * rightValue) & 0xFFFF));
        }
        const emitScaleHLByConst = (constantValue) => {
          if (!Number.isInteger(constantValue)) return null;
          const negative = constantValue < 0;
          if (negative && (!isSignedDeclaredType(preferredDeclaredType) || constantValue < -0x8000)) return null;
          const magnitude = Math.abs(constantValue);
          if (magnitude > 0xFFFF) return null;
          let lines;
          if (magnitude === 0) lines = ["    ld hl,0"];
          else if (magnitude === 1) lines = [];
          else if (magnitude === 256) lines = ["    ld h,l", "    ld l,0"];
          else if (magnitude === 257) lines = ["    ld a,h", "    add a,l", "    ld h,a"];
          else if ((magnitude & (magnitude - 1)) === 0) {
            const lines = [];
            for (let value = magnitude; value > 1; value >>= 1) lines.push("    add hl,hl");
            return negative
              ? [...lines, "    xor a", "    sub l", "    ld l,a", "    sbc a,a", "    sub h", "    ld h,a"]
              : lines;
          } else {
            const bits = magnitude.toString(2).slice(1);
            lines = ["    ld d,h", "    ld e,l"];
            for (const bit of bits) {
              lines.push("    add hl,hl");
              if (bit === "1") lines.push("    add hl,de");
            }
          }
          if (negative) lines.push("    xor a", "    sub l", "    ld l,a", "    sbc a,a", "    sub h", "    ld h,a");
          // The general expression-multiply loop costs 17 bytes after loading
          // the left operand. Keep it when the fixed chain is not smaller.
          if (lines.length >= 17) return null;
          return lines;
        };
        if (leftValue !== null) {
          const loadRight = emitLoadInt16AstIntoHL(node.right, preferredDeclaredType);
          const scale = emitScaleHLByConst(leftValue);
          if (loadRight && scale) return [...loadRight, ...scale];
        }
        if (rightValue !== null) {
          const loadLeft = emitLoadInt16AstIntoHL(node.left, preferredDeclaredType);
          const scale = emitScaleHLByConst(rightValue);
          if (loadLeft && scale) return [...loadLeft, ...scale];
        }
        return emitLoadInt16RuntimeMultiplyAstIntoHL(node, preferredDeclaredType);
      }
      if (node.op !== "+" && node.op !== "-") {
        if (node.op === "%") {
          return emitLoadModulo16AstIntoHL(node, preferredDeclaredType);
        }
        if (node.op === "/") {
          const leftValue = tryEvaluateAstInteger(node.left);
          const rightValue = tryEvaluateAstInteger(node.right);
          if (leftValue !== null && rightValue !== null) {
            return emitLoadInt16ValueIntoHL(String(rightValue === 0 ? 0 : (Math.trunc(leftValue / rightValue) & 0xFFFF)));
          }
          if (rightValue === 2) {
            const leftType = resolveExpressionAstComputationType(node.left, preferredDeclaredType);
            if (!isSignedDeclaredType(leftType?.declaredType) && !isAnyFixedDeclaredType(leftType?.declaredType)) {
              const loadLeft = emitLoadInt16AstIntoHL(node.left, "u16");
              if (!loadLeft) return null;
              return [...loadLeft, "    srl h", "    rr l"];
            }
          }
          if (rightValue === 256) {
            const leftType = resolveExpressionAstComputationType(node.left, preferredDeclaredType);
            if (!isSignedDeclaredType(leftType?.declaredType) && !isAnyFixedDeclaredType(leftType?.declaredType)) {
              const loadLeft = emitLoadInt16AstIntoHL(node.left, "u16");
              if (!loadLeft) return null;
              return [...loadLeft, "    ld l,h", "    ld h,0"];
            }
          }
          return emitLoadInt16RuntimeDivideAstIntoHL(node, preferredDeclaredType);
        }
        if (isAnyFixedDeclaredType(preferredDeclaredType)) {
          const fixedLiteral = parseFixedPointLiteral(renderExpressionAst(node));
          if (fixedLiteral !== null) return [`    ld hl,${formatFixedPointLiteral16(fixedLiteral)}`];
        }
        const constantValue = tryEvaluateConstantExpression(renderExpressionAst(node));
        if (constantValue !== null) return emitLoadInt16ValueIntoHL(String(constantValue));
        return null;
      }
      const leftZero = tryEvaluateAstInteger(node.left);
      const rightToken = renderExpressionAst(node.right);
      const rightInfo = getRuntimeInfo?.(rightToken);
      if (node.op === "-" && leftZero === 0 && rightInfo && !rightInfo.isRef && /^[A-Za-z_][A-Za-z0-9_]*$/.test(rightToken)) {
        const rightDeclared = resolveDeclaredValueType(rightToken);
        if (rightDeclared === "u16" || rightDeclared === "i16" || isAnyFixedDeclaredType(rightDeclared)) {
          if (rightInfo.storage === "stack") {
            const loadRight = emitLoadInt16AstIntoHL(node.right, rightDeclared);
            if (!loadRight) return null;
            return [...loadRight, "    ex de,hl", "    ld hl,0", "    or a", "    sbc hl,de"];
          }
          return [`    ld de,(${scopedRuntimeName(rightToken)})`, "    ld hl,0", "    or a", "    sbc hl,de"];
        }
      }
      const leftDeclaredType = resolveDeclaredValueType(renderExpressionAst(node.left));
      const rightDeclaredType = resolveDeclaredValueType(renderExpressionAst(node.right));
      const arithmeticContext = isAnyFixedDeclaredType(preferredDeclaredType)
        ? normalizeDeclaredType(preferredDeclaredType)
        : isAnyFixedDeclaredType(leftDeclaredType)
          ? normalizeDeclaredType(leftDeclaredType)
          : isAnyFixedDeclaredType(rightDeclaredType)
            ? normalizeDeclaredType(rightDeclaredType)
            : resolveExpressionAstComputationType(node, preferredDeclaredType)?.declaredType;
      if (!isAnyFixedDeclaredType(arithmeticContext)) {
        const leftValue = tryEvaluateCompileTimeNumericExpression(renderExpressionAst(node.left));
        const rightValue = tryEvaluateCompileTimeNumericExpression(renderExpressionAst(node.right));
        let valueNode = null;
        let delta = null;
        let maxSteps = 0;
        if (node.op === "+" && Number.isInteger(rightValue)) {
          valueNode = node.left;
          delta = rightValue;
          maxSteps = 3;
        } else if (node.op === "+" && Number.isInteger(leftValue)) {
          valueNode = node.right;
          delta = leftValue;
          maxSteps = 3;
        } else if (node.op === "-" && Number.isInteger(rightValue)) {
          valueNode = node.left;
          delta = -rightValue;
          maxSteps = 5;
        }
        if (valueNode && Number.isInteger(delta) && delta !== 0 && Math.abs(delta) <= maxSteps) {
          const loadValue = emitLoadInt16AstIntoHL(valueNode, arithmeticContext);
          if (loadValue) {
            const instruction = delta > 0 ? "    inc hl" : "    dec hl";
            return [...loadValue, ...Array.from({ length: Math.abs(delta) }, () => instruction)];
          }
        }
      }
      const loadLeft = emitLoadInt16AstIntoHL(node.left, arithmeticContext);
      const loadRight = emitLoadInt16AstIntoHL(node.right, arithmeticContext);
      if (!loadLeft || !loadRight) return null;
      return [...loadLeft, "    push hl", ...loadRight, "    ex de,hl", "    pop hl", node.op === "+" ? "    add hl,de" : "    or a", ...(node.op === "-" ? ["    sbc hl,de"] : [])];
    }
    return null;
  }

  return {
    emitComputeExpressionAst,
    emitStoreComputedExpression,
    emitStoreComputedToScratch32,
    coerceComputedExpressionForCompare,
    emitLoadInt8AstIntoA,
    emitLoadInt16AstIntoHL
  };
}
