import { emitLoadRoutineByteInputsFromTokens } from "./routineRegisterLoadHelpers.js";

export function createControlFlowHelpers(ctx) {
  const {
    tryEvaluateConstantExpression,
    tryEvaluateCompileTimeNumericExpression,
    resolveJumpTarget,
    emitBcdCompareGoto,
    getI32Info,
    getU32Info,
    resolveValueType,
    resolveDeclaredValueType,
    isSignedDeclaredType,
    parseExpressionAst,
    renderExpressionAst,
    emitComputeExpressionAst,
    inferLiteralDeclaredType,
    declaredTypeBitWidth,
    declaredTypeForWidth,
    coerceComputedExpressionForCompare,
    parseArrayRef,
    emitU32ArrayCompareGoto,
    emitCompareScratch32Goto,
    emitCompareFp5Goto,
    isWordValueType,
    emitSignedInt16CompareGoto,
    emitSignedInt8CompareGoto,
    emitLoadInt16IntoHL,
    symbolOrValue,
    makeGeneratedLabel,
    emitLoadInt8ValueInto,
    emitLoadInt8ValueIntoPreserving,
    getRuntimeInfo,
    formatIxOffset,
    emitLoadInt8Into,
    getImplicitNoArgFunctionInvocation,
    emitFunctionInvocation,
    normalizeExpression,
    resolveExpressionAstValueType,
    emitLoadInt8AstIntoA,
    emitLoadInt16AstIntoHL,
    parseBooleanConditionAst,
    parseBuiltinInputRef,
    emitLoadBuiltinInputInto,
    resolveSourceJumpTarget,
    formatUnknownJumpTargetLog,
    findUnknownValueIdentifier,
    describeGlobalDeclaredAfterUse,
    getTileTypeInfo,
    getHitboxInfo,
    resolveWholeRecord,
    emitBoxListJump
  } = ctx;

  function invertOperator(operator) {
    return {
      "==": "!=",
      "!=": "==",
      "<": ">=",
      ">=": "<",
      "<=": ">",
      ">": "<="
    }[operator] || null;
  }

  function reverseOperator(operator) {
    return {
      "==": "==",
      "!=": "!=",
      "<": ">",
      ">": "<",
      "<=": ">=",
      ">=": "<="
    }[operator] || null;
  }

  function evaluateConstantComparison(leftToken, operator, rightToken) {
    const numericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    const leftValue = numericEvaluator(leftToken);
    const rightValue = numericEvaluator(rightToken);
    if (leftValue === null || rightValue === null) return null;
    switch (operator) {
      case "==": return leftValue === rightValue;
      case "!=": return leftValue !== rightValue;
      case "<": return leftValue < rightValue;
      case ">": return leftValue > rightValue;
      case "<=": return leftValue <= rightValue;
      case ">=": return leftValue >= rightValue;
      default: return null;
    }
  }

  function parseRawWordLiteral(token) {
    const match = String(token).trim().match(/^raw\s+(\$[0-9A-Fa-f]+|0x[0-9A-Fa-f]+)$/i);
    if (!match) return null;
    const digits = match[1].startsWith("$") ? match[1].slice(1) : match[1].slice(2);
    const value = Number.parseInt(digits, 16);
    if (!Number.isInteger(value) || value < 0 || value > 0xFFFF) return null;
    return `$${value.toString(16).toUpperCase().padStart(4, "0")}`;
  }

  function formatWord(value) {
    return `$${(value & 0xFFFF).toString(16).toUpperCase().padStart(4, "0")}`;
  }

  function hitboxWord(offset, size) {
    return ((size & 0xFF) << 8) | (offset & 0xFF);
  }

  function emitNamedSpriteHitboxCollision(sprite1Token, hitbox1Name, sprite2Token, hitbox2Name, asmJumpTarget, chooseBranch) {
    const hitbox1 = getHitboxInfo?.(hitbox1Name);
    const hitbox2 = getHitboxInfo?.(hitbox2Name);
    if (!hitbox1 || !hitbox2) {
      return { ok: false, lines: [], log: `sprite hitbox collision requires declared hitboxes: ${hitbox1Name}, ${hitbox2Name}` };
    }
    const loadSprite2 = emitLoadInt8Into("b", sprite2Token);
    const loadSprite1 = emitLoadInt8Into("a", sprite1Token);
    if (!loadSprite1 || !loadSprite2) {
      return { ok: false, lines: [], log: `sprite hitbox collision requires byte-sized sprite indices` };
    }
    return {
      ok: true,
      lines: [
        ...loadSprite2,
        ...loadSprite1,
        "    ld c,a",
        `    ld hl,${formatWord(hitboxWord(hitbox2.y, hitbox2.height))}`,
        "    push hl",
        `    ld hl,${formatWord(hitboxWord(hitbox2.x, hitbox2.width))}`,
        "    push hl",
        `    ld hl,${formatWord(hitboxWord(hitbox1.y, hitbox1.height))}`,
        "    push hl",
        `    ld hl,${formatWord(hitboxWord(hitbox1.x, hitbox1.width))}`,
        "    push hl",
        "    ld a,b",
        "    add a,a",
        "    add a,a",
        "    ld l,a",
        "    ld h,0",
        "    ld de,AMY_SPRITE_TABLE",
        "    add hl,de",
        "    push hl",
        "    ld a,c",
        "    add a,a",
        "    add a,a",
        "    ld l,a",
        "    ld h,0",
        "    add hl,de",
        "    push hl",
        "    call AMY_CHECK_COLLISION_RAW",
        "    ld a,l",
        "    ld hl,12",
        "    add hl,sp",
        "    ld sp,hl",
        "    or a",
        `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
      ],
      log: ""
    };
  }

  function isCompileTimeNumericLiteral(token) {
    const numericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    return Number.isFinite(numericEvaluator(token));
  }

  function directByteImmediate(token) {
    const numericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    const value = numericEvaluator(token);
    if (!Number.isInteger(value) || value < 0 || value > 0xFF) return null;
    const normalized = normalizeExpression(String(token).trim());
    if (/^[A-Za-z_][A-Za-z0-9_]*$|^\$[0-9A-Fa-f]+$|^[0-9]+$/.test(normalized)) {
      return symbolOrValue(normalized);
    }
    return String(value & 0xFF);
  }

  function selectCaseExprCanReuseA(exprToken) {
    const declared = resolveDeclaredValueType(exprToken);
    if (declared && declaredTypeBitWidth(declared) <= 8) return true;
    return resolveValueType(exprToken) === "int8";
  }

  function isFix8_8DeclaredTypeName(declared) {
    const lowered = String(declared || "").toLowerCase();
    return lowered === "fixed" || lowered === "ufixed" || lowered === "fix8_8" || lowered === "ufix8_8";
  }
  function isUnsignedFix8_8DeclaredTypeName(declared) {
    const lowered = String(declared || "").toLowerCase();
    return lowered === "ufixed" || lowered === "ufix8_8";
  }
  function isSignedFix8_8DeclaredTypeName(declared) {
    const lowered = String(declared || "").toLowerCase();
    return lowered === "fixed" || lowered === "fix8_8";
  }

  function isUnsignedByteDeclaredTypeName(declared) {
    const lowered = String(declared || "").toLowerCase();
    return lowered === "u8" || lowered === "boolean" || lowered === "bool";
  }

  function isSignedByteDeclaredTypeName(declared) {
    return String(declared || "").toLowerCase() === "i8";
  }

  function isSignedByteLiteral(token) {
    const numericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    const value = numericEvaluator(token);
    return Number.isInteger(value) && value >= -128 && value <= 127;
  }

  function loadLinesClobberB(lines) {
    return Array.isArray(lines) && lines.some((line) => {
      const code = String(line || "").replace(/;.*/, "");
      return /\b(?:b|bc)\b/i.test(code) || /^\s*(?:call|rst)\b/i.test(code);
    });
  }

  function emitLoadByteComparisonOperand(register, token) {
    const text = String(token || "").trim();
    const getChar = text.match(/^get\s+char\s+at\s+(.+?)\s*,\s*(.+)$/i);
    if (getChar) {
      const loadInputs = emitLoadRoutineByteInputsFromTokens({
        routineName: "AMY_GET_CHAR_AT",
        values: { e: getChar[1], d: getChar[2] },
        emitLoadInt8ValueInto,
        emitLoadInt8ValueIntoPreserving
      });
      if (!loadInputs) return null;
      return [...loadInputs, "    call AMY_GET_CHAR_AT", ...(register.toLowerCase() === "a" ? [] : [`    ld ${register},a`])];
    }
    const direct = emitLoadInt8ValueInto(register, text);
    if (direct) return direct;
    const ast = parseExpressionAst(text);
    if (!ast || resolveExpressionAstValueType(ast) !== "int8") return null;
    const computed = emitLoadInt8AstIntoA(ast);
    if (!computed) return null;
    return [...computed, ...(register.toLowerCase() === "a" ? [] : [`    ld ${register},a`])];
  }

  function emitUnsignedFixedWholeByteCompareGoto(fixedToken, byteToken, operator, asmLabel, fixedOnLeft = true) {
    const leftOperand = fixedOnLeft ? "whole " + fixedToken : byteToken;
    const rightOperand = fixedOnLeft ? byteToken : "whole " + fixedToken;
    const loadByte = emitLoadInt8ValueInto("a", byteToken);
    const loadFixed = emitLoadInt8ValueInto("a", "whole " + fixedToken);
    if (!loadByte || !loadFixed) return null;
    const loadLeft = fixedOnLeft ? loadFixed : loadByte;
    const loadRight = fixedOnLeft ? loadByte : loadFixed;
    const lines = [
      ...loadRight,
      "    ld b,a",
      ...loadLeft,
      "    cp b"
    ];
    if (operator === "==") lines.push(`    jp z,${asmLabel}`);
    else if (operator === "!=") lines.push(`    jp nz,${asmLabel}`);
    else if (operator === "<") lines.push(`    jp c,${asmLabel}`);
    else if (operator === ">=") lines.push(`    jp nc,${asmLabel}`);
    else if (operator === "<=") {
      lines.push(`    jp c,${asmLabel}`);
      lines.push(`    jp z,${asmLabel}`);
    } else if (operator === ">") {
      const doneLabel = makeGeneratedLabel("CompareDone");
      lines.push(`    jp z,${doneLabel}`);
      lines.push(`    jp nc,${asmLabel}`);
      lines.push(`${doneLabel}:`);
    } else return null;
    return lines;
  }

  function emitUnsignedCompareBranch(lines, operator, asmLabel) {
    if (operator === "<") lines.push(`    jp c,${asmLabel}`);
    else if (operator === ">=") lines.push(`    jp nc,${asmLabel}`);
    else if (operator === "<=") {
      lines.push(`    jp c,${asmLabel}`);
      lines.push(`    jp z,${asmLabel}`);
    } else if (operator === ">") {
      const doneLabel = makeGeneratedLabel("CompareDone");
      lines.push(`    jp z,${doneLabel}`);
      lines.push(`    jp nc,${asmLabel}`);
      lines.push(`${doneLabel}:`);
    } else return false;
    return true;
  }

  function emitMixedSignedUnsignedCompareGoto(leftToken, operator, rightToken, asmLabel, leftDeclared, rightDeclared, compareMode) {
    const equality = operator === "==" || operator === "=";
    const inequality = operator === "!=" || operator === "<>";
    const normalizedOperator = equality ? "==" : inequality ? "!=" : operator;
    if ((compareMode === "signed" || compareMode === "unsigned")
      && !equality && !inequality) return null;
    const leftWidth = declaredTypeBitWidth(leftDeclared);
    const rightWidth = declaredTypeBitWidth(rightDeclared);
    if (leftWidth !== rightWidth || (leftWidth !== 8 && leftWidth !== 16)) return null;
    const leftIsSigned = isSignedDeclaredType(leftDeclared);
    const rightIsSigned = isSignedDeclaredType(rightDeclared);
    if (leftIsSigned === rightIsSigned) return null;

    const signedOnLeft = leftIsSigned;
    const doneLabel = makeGeneratedLabel("MixedCompareDone");
    const negativeIsTrue = inequality || (signedOnLeft
      ? (operator === "<" || operator === "<=")
      : (operator === ">" || operator === ">="));

    if (leftWidth === 8) {
      const lines = [];
      if (signedOnLeft) {
        const loadRight = emitLoadInt8ValueInto("b", rightToken);
        const loadLeft = emitLoadInt8ValueInto("a", leftToken);
        if (!loadRight || !loadLeft || loadLinesClobberB(loadLeft)) return null;
        lines.push(...loadRight, ...loadLeft, "    or a");
        lines.push(`    jp m,${negativeIsTrue ? asmLabel : doneLabel}`);
        lines.push("    cp b");
      } else {
        const loadRight = emitLoadInt8ValueInto("a", rightToken);
        const loadLeft = emitLoadInt8ValueInto("a", leftToken);
        if (!loadRight || !loadLeft) return null;
        lines.push(...loadRight, "    ld b,a", "    or a");
        lines.push(`    jp m,${negativeIsTrue ? asmLabel : doneLabel}`);
        lines.push(...loadLeft, "    cp b");
      }
      if (equality) lines.push(`    jp z,${asmLabel}`);
      else if (inequality) lines.push(`    jp nz,${asmLabel}`);
      else if (!emitUnsignedCompareBranch(lines, normalizedOperator, asmLabel)) return null;
      lines.push(`${doneLabel}:`);
      return lines;
    }

    const lines = [];
    if (signedOnLeft) {
      const loadLeft = emitLoadInt16IntoHL(leftToken);
      const loadRight = emitLoadInt16IntoHL(rightToken);
      if (!loadLeft || !loadRight) return null;
      lines.push(...loadLeft, "    push hl", ...loadRight, "    ex de,hl", "    pop hl", "    ld a,h", "    or a");
      lines.push(`    jp m,${negativeIsTrue ? asmLabel : doneLabel}`);
      lines.push("    or a", "    sbc hl,de");
    } else {
      const loadRight = emitLoadInt16IntoHL(rightToken);
      const loadLeft = emitLoadInt16IntoHL(leftToken);
      if (!loadRight || !loadLeft) return null;
      lines.push(...loadRight, "    push hl", ...loadLeft, "    pop de", "    ld a,d", "    or a");
      lines.push(`    jp m,${negativeIsTrue ? asmLabel : doneLabel}`);
      lines.push("    or a", "    sbc hl,de");
    }
    if (!emitUnsignedCompareBranch(lines, operator, asmLabel)) return null;
    lines.push(`${doneLabel}:`);
    return lines;
  }

  function emitPreparedWordCompareBranch(lines, operator, asmLabel, signed) {
    if (operator === "==" || operator === "!=") {
      lines.push("    or a", "    sbc hl,de", `    jp ${operator === "==" ? "z" : "nz"},${asmLabel}`);
      return true;
    }
    if (!signed) {
      lines.push("    or a", "    sbc hl,de");
      return emitUnsignedCompareBranch(lines, operator, asmLabel);
    }
    const highDiff = makeGeneratedLabel("CmpMixedHighDiff");
    const done = makeGeneratedLabel("CmpMixedDone");
    lines.push(
      "    ld a,h", "    xor $80", "    ld b,a",
      "    ld a,d", "    xor $80", "    ld c,a",
      "    ld a,b", "    cp c", `    jr nz,${highDiff}`,
      "    ld a,l", "    cp e"
    );
    if (operator === "<") lines.push(`    jp c,${asmLabel}`);
    else if (operator === ">=") lines.push(`    jp nc,${asmLabel}`);
    else if (operator === "<=") lines.push(`    jp c,${asmLabel}`, `    jp z,${asmLabel}`);
    else if (operator === ">") lines.push(`    jr z,${done}`, `    jp nc,${asmLabel}`);
    else return false;
    lines.push(`    jr ${done}`, `${highDiff}:`);
    if (operator === "<" || operator === "<=") lines.push(`    jp c,${asmLabel}`);
    else lines.push(`    jp nc,${asmLabel}`);
    lines.push(`${done}:`);
    return true;
  }

  function emitComputedUnsignedWordCompareGoto(leftAst, operator, rightAst, asmLabel) {
    const left = emitComputeExpressionAst(leftAst, "u16");
    const right = emitComputeExpressionAst(rightAst, "u16");
    if (!left || !right || left.runtimeType !== "int16" || right.runtimeType !== "int16") return null;
    const lines = [
      ...left.lines,
      "    push hl",
      ...right.lines,
      "    ex de,hl",
      "    pop hl"
    ];
    if (!emitPreparedWordCompareBranch(lines, operator, asmLabel, false)) return null;
    return lines;
  }

  function emitComputedSignedWordCompareGoto(leftAst, operator, rightAst, asmLabel) {
    const left = emitComputeExpressionAst(leftAst, "i16");
    const right = emitComputeExpressionAst(rightAst, "i16");
    if (!left || !right || left.runtimeType !== "int16" || right.runtimeType !== "int16") return null;
    const lines = [
      ...left.lines,
      "    push hl",
      ...right.lines,
      "    ex de,hl",
      "    pop hl"
    ];
    if (!emitPreparedWordCompareBranch(lines, operator, asmLabel, true)) return null;
    return lines;
  }

  function emitUnsignedByteAddCompareGoto(leftAst, operator, rightAst, asmLabel) {
    const describeAdd = (ast) => {
      if (!ast || ast.kind !== "binary" || ast.op !== "+") return null;
      for (const [baseAst, constantAst] of [[ast.left, ast.right], [ast.right, ast.left]]) {
        const baseToken = renderExpressionAst(baseAst);
        const constantToken = renderExpressionAst(constantAst);
        const constant = tryEvaluateCompileTimeNumericExpression(constantToken);
        const declared = resolveDeclaredValueType(baseToken);
        if (!Number.isInteger(constant) || constant < 0 || constant > 255 || !isUnsignedByteDeclaredTypeName(declared)) continue;
        const load = emitLoadByteComparisonOperand("a", baseToken);
        if (!load) continue;
        return { load, constant };
      }
      return null;
    };
    const leftAdd = describeAdd(leftAst);
    const rightAdd = describeAdd(rightAst);
    if (!!leftAdd === !!rightAdd) return null;
    const add = rightAdd || leftAdd;
    const plainAst = rightAdd ? leftAst : rightAst;
    const plainToken = renderExpressionAst(plainAst);
    if (!isUnsignedByteDeclaredTypeName(resolveDeclaredValueType(plainToken))) return null;
    const loadPlain = emitLoadByteComparisonOperand("a", plainToken);
    if (!loadPlain || loadLinesClobberB(loadPlain)) return null;
    const effective = rightAdd ? operator : reverseOperator(operator);
    if (!effective) return null;
    const overflowIsTrue = effective === "<" || effective === "<=" || effective === "!=";
    const done = makeGeneratedLabel("CmpByteAddDone");
    const lines = [...add.load, `    add a,${add.constant}`];
    if (overflowIsTrue) lines.push(`    jp c,${asmLabel}`);
    else lines.push(`    jr c,${done}`);
    lines.push("    ld b,a", ...loadPlain, "    cp b");
    if (effective === "==") lines.push(`    jp z,${asmLabel}`);
    else if (effective === "!=") lines.push(`    jp nz,${asmLabel}`);
    else if (!emitUnsignedCompareBranch(lines, effective, asmLabel)) return null;
    if (!overflowIsTrue) lines.push(`${done}:`);
    return lines;
  }

  function emitUnsignedByteSubtractCompareGoto(leftAst, operator, rightAst, asmLabel) {
    const describeSubtract = (ast) => {
      if (!ast || ast.kind !== "binary" || ast.op !== "-") return null;
      const baseToken = renderExpressionAst(ast.left);
      const constantToken = renderExpressionAst(ast.right);
      const constant = tryEvaluateCompileTimeNumericExpression(constantToken);
      const declared = resolveDeclaredValueType(baseToken);
      if (!Number.isInteger(constant) || constant < 0 || constant > 255 || !isUnsignedByteDeclaredTypeName(declared)) return null;
      const load = emitLoadByteComparisonOperand("a", baseToken);
      return load ? { load, constant } : null;
    };
    const leftSubtract = describeSubtract(leftAst);
    const rightSubtract = describeSubtract(rightAst);
    if (!!leftSubtract === !!rightSubtract) return null;
    const subtract = rightSubtract || leftSubtract;
    const plainAst = rightSubtract ? leftAst : rightAst;
    const plainToken = renderExpressionAst(plainAst);
    if (!isUnsignedByteDeclaredTypeName(resolveDeclaredValueType(plainToken))) return null;
    const loadPlain = emitLoadByteComparisonOperand("a", plainToken);
    if (!loadPlain || loadLinesClobberB(loadPlain)) return null;
    const effective = rightSubtract ? operator : reverseOperator(operator);
    if (!effective) return null;

    // A borrow means the mathematical result is negative. Any unsigned byte is
    // then greater than it, so the branch outcome is known without widening.
    const borrowIsTrue = effective === ">" || effective === ">=" || effective === "!=";
    const done = makeGeneratedLabel("CmpByteSubtractDone");
    const lines = [...subtract.load, `    sub ${subtract.constant}`];
    if (borrowIsTrue) lines.push(`    jp c,${asmLabel}`);
    else lines.push(`    jr c,${done}`);
    lines.push("    ld b,a", ...loadPlain, "    cp b");
    if (effective === "==") lines.push(`    jp z,${asmLabel}`);
    else if (effective === "!=") lines.push(`    jp nz,${asmLabel}`);
    else if (!emitUnsignedCompareBranch(lines, effective, asmLabel)) return null;
    if (!borrowIsTrue) lines.push(`${done}:`);
    return lines;
  }

  function emitLoadByteAsWord(token, declared) {
    const load = emitLoadInt8ValueInto("a", token);
    if (!load) return null;
    if (isSignedDeclaredType(declared)) {
      return [...load, "    ld l,a", "    add a,a", "    sbc a,a", "    ld h,a"];
    }
    return [...load, "    ld l,a", "    ld h,0"];
  }

  function emitMixedByteWordCompareGoto(leftToken, operator, rightToken, asmLabel, leftDeclared, rightDeclared, compareMode) {
    if (compareMode !== "auto") return null;
    if (isFix8_8DeclaredTypeName(leftDeclared) || isFix8_8DeclaredTypeName(rightDeclared)
      || String(leftDeclared || "").toLowerCase() === "fix16_16"
      || String(rightDeclared || "").toLowerCase() === "fix16_16") return null;
    const leftWidth = declaredTypeBitWidth(leftDeclared);
    const rightWidth = declaredTypeBitWidth(rightDeclared);
    if (!((leftWidth === 8 && rightWidth === 16) || (leftWidth === 16 && rightWidth === 8))) return null;
    const leftSigned = isSignedDeclaredType(leftDeclared);
    const rightSigned = isSignedDeclaredType(rightDeclared);
    const unsignedWordWithSignedByte = leftWidth === 16 && !leftSigned && rightWidth === 8 && rightSigned
      || rightWidth === 16 && !rightSigned && leftWidth === 8 && leftSigned;
    const lines = [];

    if (unsignedWordWithSignedByte) {
      const signedOnLeft = leftWidth === 8;
      const signedToken = signedOnLeft ? leftToken : rightToken;
      const unsignedToken = signedOnLeft ? rightToken : leftToken;
      const loadSigned = emitLoadInt8ValueInto("a", signedToken);
      const loadUnsigned = emitLoadInt16IntoHL(unsignedToken);
      if (!loadSigned || !loadUnsigned) return null;
      const nonnegative = makeGeneratedLabel("CmpMixedNonnegative");
      const done = makeGeneratedLabel("CmpMixedRangeDone");
      const negativeIsTrue = signedOnLeft
        ? operator === "<" || operator === "<=" || operator === "!="
        : operator === ">" || operator === ">=" || operator === "!=";
      lines.push(...loadSigned, "    or a", `    jp p,${nonnegative}`);
      if (negativeIsTrue) lines.push(`    jp ${asmLabel}`);
      else lines.push(`    jp ${done}`);
      lines.push(`${nonnegative}:`, "    ld e,a", "    ld d,0");
      if (signedOnLeft) {
        lines.push("    push de", ...loadUnsigned, "    pop de", "    ex de,hl");
      } else {
        lines.push("    push de", ...loadUnsigned, "    pop de");
      }
      if (!emitPreparedWordCompareBranch(lines, operator, asmLabel, false)) return null;
      lines.push(`${done}:`);
      return lines;
    }

    const loadLeft = leftWidth === 8
      ? emitLoadByteAsWord(leftToken, leftDeclared)
      : emitLoadInt16IntoHL(leftToken);
    const loadRight = rightWidth === 8
      ? emitLoadByteAsWord(rightToken, rightDeclared)
      : emitLoadInt16IntoHL(rightToken);
    if (!loadLeft || !loadRight) return null;
    lines.push(...loadLeft, "    push hl", ...loadRight, "    ex de,hl", "    pop hl");
    const signed = leftSigned || rightSigned;
    if (!emitPreparedWordCompareBranch(lines, operator, asmLabel, signed)) return null;
    return lines;
  }

  function literalFitsWordDomain(value, declared) {
    if (!Number.isInteger(value)) return false;
    const type = String(declared || "").toLowerCase();
    if (type === "u16") return value >= 0 && value <= 0xFFFF;
    if (type === "i16") return value >= -0x8000 && value <= 0x7FFF;
    return false;
  }

  function emitWordLiteralCompareGoto(wordToken, operator, literalToken, asmLabel, wordDeclared) {
    const numericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    const literalValue = numericEvaluator(literalToken);
    if (!literalFitsWordDomain(literalValue, wordDeclared)) return null;
    const loadWord = emitLoadInt16IntoHL(wordToken);
    if (!loadWord) return null;
    const lines = [...loadWord, `    ld de,${symbolOrValue(literalToken)}`];
    if (!emitPreparedWordCompareBranch(lines, operator, asmLabel, isSignedDeclaredType(wordDeclared))) return null;
    return lines;
  }

  function emitWideZeroCompareGoto(token, operator, asmLabel, declared) {
    const info = getI32Info(token) || getU32Info(token);
    if (!info?.asmName || info.storage === "stack") return null;
    const signed = isSignedDeclaredType(declared);
    const lines = [];
    const emitZeroTest = () => lines.push(
      `    ld hl,${info.asmName}`,
      "    ld a,(hl)", "    inc hl", "    or (hl)", "    inc hl", "    or (hl)", "    inc hl", "    or (hl)"
    );
    if (operator === "==" || operator === "!=") {
      emitZeroTest();
      lines.push(`    jp ${operator === "==" ? "z" : "nz"},${asmLabel}`);
      return lines;
    }
    if (!signed) {
      if (operator === "<") return [];
      if (operator === ">=") return [`    jp ${asmLabel}`];
      emitZeroTest();
      lines.push(`    jp ${operator === ">" ? "nz" : "z"},${asmLabel}`);
      return lines;
    }
    if (operator === "<" || operator === ">=") {
      return [`    ld a,(${info.asmName}+3)`, "    or a", `    jp ${operator === "<" ? "m" : "p"},${asmLabel}`];
    }
    const done = makeGeneratedLabel("CmpWideZeroDone");
    lines.push(`    ld a,(${info.asmName}+3)`, "    or a");
    if (operator === ">") lines.push(`    jp m,${done}`);
    else lines.push(`    jp m,${asmLabel}`);
    emitZeroTest();
    lines.push(`    jp ${operator === ">" ? "nz" : "z"},${asmLabel}`, `${done}:`);
    return lines;
  }
  function coerceSimpleLiteralForFixedCompare(token, peerDeclared) {
    const isFix8_8 = isFix8_8DeclaredTypeName(peerDeclared);
    const isFix16_16 = String(peerDeclared || "").toLowerCase() === "fix16_16";
    if (!isFix8_8 && !isFix16_16) return token;
    const raw = String(token || "").trim();
    if (!raw || /^raw\s+/i.test(raw)) return token;
    const numericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    const value = numericEvaluator(raw);
    if (!Number.isFinite(value)) return token;
    const encoded = Math.round(value * (isFix16_16 ? 65536 : 256));
    // A literal the fixed type cannot hold has no encoding. Returning the
    // text unchanged let 32768.0 be compared as the raw integer 32768 (0.5 in
    // 16.16); the comparison is refused instead.
    if (isFix16_16 && (encoded < -0x80000000 || encoded > 0x7FFFFFFF)) return null;
    if (isFix8_8 && (encoded < -0x8000 || encoded > 0xFFFF)) return null;
    return String(encoded);
  }

  function foldByteDomainConstantCompare(declared, operator, constant, constantOnRight = true) {
    const kind = String(declared || "").toLowerCase();
    const bounds = kind === "i8"
      ? [-128, 127]
      : (["u8", "byte", "boolean", "bool"].includes(kind) ? [0, 255] : null);
    if (!bounds || !Number.isInteger(constant)) return null;
    const effective = constantOnRight ? operator : reverseOperator(operator);
    if (!effective) return null;
    const [minimum, maximum] = bounds;
    if (constant > maximum) {
      return ({ "==": false, "!=": true, "<": true, "<=": true, ">": false, ">=": false })[effective] ?? null;
    }
    if (constant < minimum) {
      return ({ "==": false, "!=": true, "<": false, "<=": false, ">": true, ">=": true })[effective] ?? null;
    }
    return null;
  }

  function emitCompareGoto(leftToken, operator, rightToken, label, branchWhenFalse = false, compareMode = "auto") {
    const asmLabel = resolveJumpTarget(label);
    const effectiveOperator = branchWhenFalse ? invertOperator(operator) : operator;
    if (!effectiveOperator) return null;
    const leftRecord = resolveWholeRecord?.(leftToken);
    const rightRecord = resolveWholeRecord?.(rightToken);
    if (leftRecord || rightRecord) {
      if (!leftRecord || !rightRecord || (effectiveOperator !== "==" && effectiveOperator !== "!=")
        || String(leftRecord.recordTypeName).toLowerCase() !== String(rightRecord.recordTypeName).toLowerCase()
        || leftRecord.byteSize !== rightRecord.byteSize) return null;
      const loadLeft = leftRecord.loadLines || [`    ld hl,${leftRecord.address}`];
      const loadRight = rightRecord.loadLines || [`    ld hl,${rightRecord.address}`];
      const loopLabel = makeGeneratedLabel("RecordCompareLoop");
      const mismatchLabel = makeGeneratedLabel("RecordCompareMismatch");
      const doneLabel = makeGeneratedLabel("RecordCompareDone");
      const lines = [
        ...loadLeft,
        "    push hl",
        ...loadRight,
        "    ex de,hl",
        "    pop hl",
        `    ld bc,${leftRecord.byteSize}`,
        `${loopLabel}:`,
        "    ld a,(de)",
        "    cp (hl)",
        `    jp nz,${mismatchLabel}`,
        "    inc hl",
        "    inc de",
        "    dec bc",
        "    ld a,b",
        "    or c",
        `    jp nz,${loopLabel}`
      ];
      if (effectiveOperator === "==") lines.push(`    jp ${asmLabel}`, `${mismatchLabel}:`);
      else lines.push(`    jp ${doneLabel}`, `${mismatchLabel}:`, `    jp ${asmLabel}`, `${doneLabel}:`);
      return lines;
    }
    const initialLeftDeclared = resolveDeclaredValueType(leftToken);
    const initialRightDeclared = resolveDeclaredValueType(rightToken);
    leftToken = coerceSimpleLiteralForFixedCompare(leftToken, initialRightDeclared);
    rightToken = coerceSimpleLiteralForFixedCompare(rightToken, initialLeftDeclared);
    if (leftToken === null || rightToken === null) return null;
    const leftDomainDeclared = initialLeftDeclared || inferLiteralDeclaredType(leftToken);
    const rightDomainDeclared = initialRightDeclared || inferLiteralDeclaredType(rightToken);
    const compareNumericEvaluator = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression
      : tryEvaluateConstantExpression;
    const leftConstant = compareNumericEvaluator(leftToken);
    const rightConstant = compareNumericEvaluator(rightToken);
    const earlyMixedSignedCompare = emitMixedSignedUnsignedCompareGoto(
      leftToken,
      effectiveOperator,
      rightToken,
      asmLabel,
      leftDomainDeclared,
      rightDomainDeclared,
      compareMode
    );
    if (earlyMixedSignedCompare) return earlyMixedSignedCompare;
    const isUnsignedIntegerDeclared = (declared) => ["u8", "u16", "u32", "boolean", "bool", "byte"].includes(String(declared || "").toLowerCase());
    const knownUnsignedVsNegative = rightConstant < 0 && isUnsignedIntegerDeclared(leftDomainDeclared)
      ? ({ "==": false, "!=": true, ">": true, ">=": true, "<": false, "<=": false })[effectiveOperator]
      : leftConstant < 0 && isUnsignedIntegerDeclared(rightDomainDeclared)
        ? ({ "==": false, "!=": true, ">": false, ">=": false, "<": true, "<=": true })[effectiveOperator]
        : undefined;
    if (typeof knownUnsignedVsNegative === "boolean") {
      return knownUnsignedVsNegative ? [`    jp ${asmLabel}`] : [];
    }
    const byteRangeResult = rightConstant !== null
      ? foldByteDomainConstantCompare(leftDomainDeclared, effectiveOperator, rightConstant, true)
      : leftConstant !== null
        ? foldByteDomainConstantCompare(rightDomainDeclared, effectiveOperator, leftConstant, false)
        : null;
    if (typeof byteRangeResult === "boolean") {
      return byteRangeResult ? [`    jp ${asmLabel}`] : [];
    }
    const constantResult = evaluateConstantComparison(leftToken, effectiveOperator, rightToken);
    if (constantResult !== null) {
      return constantResult ? [`    jp ${asmLabel}`] : [];
    }
    const bcdCompare = emitBcdCompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
    if (bcdCompare) return bcdCompare;
    const leftI32 = getI32Info(leftToken);
    const rightI32 = getI32Info(rightToken);
    const leftU32Array = getU32Info(leftToken);
    const rightU32Array = getU32Info(rightToken);
    const leftType32 = resolveValueType(leftToken);
    const rightType32 = resolveValueType(rightToken);
    const leftDeclared = resolveDeclaredValueType(leftToken) || inferLiteralDeclaredType(leftToken);
    const rightDeclared = resolveDeclaredValueType(rightToken) || inferLiteralDeclaredType(rightToken);
    const leftFp5 = leftDeclared === "fp5" || leftDeclared === "float";
    const rightFp5 = rightDeclared === "fp5" || rightDeclared === "float";
    const leftSigned = isSignedDeclaredType(leftDeclared);
    const rightSigned = isSignedDeclaredType(rightDeclared);
    const signedCompare = compareMode === "signed"
      || (compareMode === "auto" && leftSigned && rightSigned);
    const leftAst = parseExpressionAst(leftToken);
    const rightAst = parseExpressionAst(rightToken);
    const leftComputed = leftAst ? emitComputeExpressionAst(leftAst) : null;
    const rightComputed = rightAst ? emitComputeExpressionAst(rightAst) : null;
    const leftComputedDeclared = leftComputed?.declaredType || inferLiteralDeclaredType(leftToken) || leftDeclared;
    const rightComputedDeclared = rightComputed?.declaredType || inferLiteralDeclaredType(rightToken) || rightDeclared;
    const computedHasExpression = (ast) => ast && (ast.kind === "binary" || ast.kind === "unary" || ast.kind === "call");
    const computedWidth = Math.max(declaredTypeBitWidth(leftComputedDeclared), declaredTypeBitWidth(rightComputedDeclared));
    const hasByteArithmetic = (ast) => ast?.kind === "binary"
      && ["+", "-", "*"].includes(ast.op);
    const byteArithmeticNeedsWideCompare = (hasByteArithmetic(leftAst)
      && declaredTypeBitWidth(leftComputedDeclared) <= 8)
      || (hasByteArithmetic(rightAst) && declaredTypeBitWidth(rightComputedDeclared) <= 8);
    const byteArithmeticNeedsSignedCompare = byteArithmeticNeedsWideCompare
      && (leftAst?.op === "-" || rightAst?.op === "-");
    const computedMixedSignedness = effectiveOperator !== "=="
      && effectiveOperator !== "!="
      && isSignedDeclaredType(leftComputedDeclared) !== isSignedDeclaredType(rightComputedDeclared);
    // Mixed signed/unsigned expressions must be widened from their native
    // domains: zero-extend the unsigned operand and sign-extend the signed one.
    // Recomputing both directly as i32 loses that distinction and rejects
    // otherwise valid 16-bit expressions such as abs(i16) <= i16.
    const preserveSignedMixedCompare = computedMixedSignedness
      && !byteArithmeticNeedsWideCompare
      && (compareMode === "unsigned" || compareMode === "auto");
    const computedSigned = compareMode === "signed"
      || byteArithmeticNeedsSignedCompare
      || preserveSignedMixedCompare
      || (compareMode === "auto" && (isSignedDeclaredType(leftComputedDeclared) || isSignedDeclaredType(rightComputedDeclared)));
    const signedOperandWidth = Math.max(
      isSignedDeclaredType(leftComputedDeclared) ? declaredTypeBitWidth(leftComputedDeclared) : 0,
      isSignedDeclaredType(rightComputedDeclared) ? declaredTypeBitWidth(rightComputedDeclared) : 0
    );
    const unsignedOperandWidth = Math.max(
      !isSignedDeclaredType(leftComputedDeclared) ? declaredTypeBitWidth(leftComputedDeclared) : 0,
      !isSignedDeclaredType(rightComputedDeclared) ? declaredTypeBitWidth(rightComputedDeclared) : 0
    );
    const promotedCompareWidth = computedMixedSignedness && compareMode === "auto"
      ? (signedOperandWidth > unsignedOperandWidth
          ? computedWidth
          : Math.min(32, Math.max(16, computedWidth * 2)))
      : Math.max(computedWidth, byteArithmeticNeedsWideCompare ? 16 : 8);
    const promotedCompareDeclared = preserveSignedMixedCompare
      ? null
      : declaredTypeForWidth(promotedCompareWidth, computedSigned);
    if (declaredTypeBitWidth(leftDeclared) === 16 && initialRightDeclared === null) {
      const wordLiteralCompare = emitWordLiteralCompareGoto(leftToken, effectiveOperator, rightToken, asmLabel, leftDeclared);
      if (wordLiteralCompare) return wordLiteralCompare;
    }
    if (declaredTypeBitWidth(rightDeclared) === 16 && initialLeftDeclared === null) {
      const swappedOperator = reverseOperator(effectiveOperator);
      const wordLiteralCompare = swappedOperator
        ? emitWordLiteralCompareGoto(rightToken, swappedOperator, leftToken, asmLabel, rightDeclared)
        : null;
      if (wordLiteralCompare) return wordLiteralCompare;
    }
    const mixedSignedUnsignedCompare = emitMixedSignedUnsignedCompareGoto(
      leftToken,
      effectiveOperator,
      rightToken,
      asmLabel,
      leftDomainDeclared,
      rightDomainDeclared,
      compareMode
    );
    if (mixedSignedUnsignedCompare) return mixedSignedUnsignedCompare;
    const mixedByteWordCompare = emitMixedByteWordCompareGoto(leftToken, effectiveOperator, rightToken, asmLabel, leftDeclared, rightDeclared, compareMode);
    if (mixedByteWordCompare) return mixedByteWordCompare;
    const unsignedFixedVsByte = compareMode === "auto" && (
      isUnsignedFix8_8DeclaredTypeName(leftDeclared) && isUnsignedByteDeclaredTypeName(rightDeclared)
      || isUnsignedByteDeclaredTypeName(leftDeclared) && isUnsignedFix8_8DeclaredTypeName(rightDeclared)
    );
    if (unsignedFixedVsByte) {
      const fixedOnLeft = isUnsignedFix8_8DeclaredTypeName(leftDeclared);
      const fixedToken = fixedOnLeft ? leftToken : rightToken;
      const byteToken = fixedOnLeft ? rightToken : leftToken;
      const byteCompare = emitUnsignedFixedWholeByteCompareGoto(fixedToken, byteToken, effectiveOperator, asmLabel, fixedOnLeft);
      if (byteCompare) return byteCompare;
    }
    const signedFixedLiteralOnLeft = compareMode === "auto"
      && isSignedFix8_8DeclaredTypeName(leftDeclared)
      && !rightType32
      && isCompileTimeNumericLiteral(rightToken);
    if (signedFixedLiteralOnLeft) {
      const signedFixedCompare = emitSignedInt16CompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
      if (signedFixedCompare) return signedFixedCompare;
    }
    const signedFixedLiteralOnRight = compareMode === "auto"
      && isSignedFix8_8DeclaredTypeName(rightDeclared)
      && !leftType32
      && isCompileTimeNumericLiteral(leftToken);
    if (signedFixedLiteralOnRight) {
      const swappedOperator = reverseOperator(effectiveOperator);
      if (swappedOperator) {
        const signedFixedCompare = emitSignedInt16CompareGoto(rightToken, swappedOperator, leftToken, asmLabel);
        if (signedFixedCompare) return signedFixedCompare;
      }
    }
    const signedByteLiteralOnLeft = (compareMode === "signed" || compareMode === "auto")
      && isSignedByteDeclaredTypeName(leftDeclared)
      && isSignedByteLiteral(rightToken);
    if (signedByteLiteralOnLeft) {
      const signedByteCompare = emitSignedInt8CompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
      if (signedByteCompare) return signedByteCompare;
    }
    const signedByteLiteralOnRight = (compareMode === "signed" || compareMode === "auto")
      && isSignedByteDeclaredTypeName(rightDeclared)
      && isSignedByteLiteral(leftToken);
    if (signedByteLiteralOnRight) {
      const swappedOperator = reverseOperator(effectiveOperator);
      if (swappedOperator) {
        const signedByteCompare = emitSignedInt8CompareGoto(rightToken, swappedOperator, leftToken, asmLabel);
        if (signedByteCompare) return signedByteCompare;
      }
    }
    if (leftFp5 || rightFp5) {
      const fp5Compare = emitCompareFp5Goto(leftToken, effectiveOperator, rightToken, asmLabel);
      if (fp5Compare) return fp5Compare;
    }
    const leftZero = tryEvaluateConstantExpression(leftToken) === 0;
    const rightZero = tryEvaluateConstantExpression(rightToken) === 0;
    if (rightZero && (leftI32 || leftU32Array || leftType32 === "u32" || leftType32 === "i32")) {
      const wideZeroCompare = emitWideZeroCompareGoto(leftToken, effectiveOperator, asmLabel, leftDeclared);
      if (wideZeroCompare) return wideZeroCompare;
    }
    if (leftZero && (rightI32 || rightU32Array || rightType32 === "u32" || rightType32 === "i32")) {
      const swappedOperator = reverseOperator(effectiveOperator);
      const wideZeroCompare = swappedOperator
        ? emitWideZeroCompareGoto(rightToken, swappedOperator, asmLabel, rightDeclared)
        : null;
      if (wideZeroCompare) return wideZeroCompare;
    }
    const shouldUseComputedCompare = !!(
      leftComputed && rightComputed
      && leftComputed.runtimeType !== "u32"
      && leftComputed.runtimeType !== "i32"
      && rightComputed.runtimeType !== "u32"
      && rightComputed.runtimeType !== "i32"
      && !(computedWidth <= 8 && !computedSigned && !byteArithmeticNeedsWideCompare)
      && (computedHasExpression(leftAst)
        || computedHasExpression(rightAst)
        || compareMode === "signed"
        || compareMode === "unsigned"
        || leftComputed.runtimeType !== rightComputed.runtimeType
        || computedMixedSignedness)
    );
    if (leftComputed && rightComputed
      && byteArithmeticNeedsWideCompare
      && !computedMixedSignedness) {
      const byteAddCompare = emitUnsignedByteAddCompareGoto(leftAst, effectiveOperator, rightAst, asmLabel);
      if (byteAddCompare) return byteAddCompare;
      const byteSubtractCompare = emitUnsignedByteSubtractCompareGoto(leftAst, effectiveOperator, rightAst, asmLabel);
      if (byteSubtractCompare) return byteSubtractCompare;
    }
    if (leftComputed && rightComputed
      && byteArithmeticNeedsWideCompare
      && !computedSigned
      && !computedMixedSignedness) {
      const computedWordCompare = emitComputedUnsignedWordCompareGoto(leftAst, effectiveOperator, rightAst, asmLabel);
      if (computedWordCompare) return computedWordCompare;
    }
    if (leftComputed && rightComputed
      && byteArithmeticNeedsWideCompare
      && computedSigned
      && !computedMixedSignedness) {
      const computedWordCompare = emitComputedSignedWordCompareGoto(leftAst, effectiveOperator, rightAst, asmLabel);
      if (computedWordCompare) return computedWordCompare;
    }
    const computedWordDomain = leftComputed && rightComputed
      && computedWidth > 8
      && computedWidth <= 16
      && !computedMixedSignedness
      && (computedHasExpression(leftAst) || computedHasExpression(rightAst));
    if (computedWordDomain) {
      const computedWordCompare = computedSigned
        ? emitComputedSignedWordCompareGoto(leftAst, effectiveOperator, rightAst, asmLabel)
        : emitComputedUnsignedWordCompareGoto(leftAst, effectiveOperator, rightAst, asmLabel);
      if (computedWordCompare) return computedWordCompare;
    }
    if (shouldUseComputedCompare) {
      const promotedLeft = preserveSignedMixedCompare
        ? emitComputeExpressionAst(leftAst)
        : coerceComputedExpressionForCompare(
            emitComputeExpressionAst(leftAst, promotedCompareDeclared),
            promotedCompareDeclared
          );
      const promotedRight = preserveSignedMixedCompare
        ? emitComputeExpressionAst(rightAst)
        : coerceComputedExpressionForCompare(
            emitComputeExpressionAst(rightAst, promotedCompareDeclared),
            promotedCompareDeclared
          );
      const computedLines = ctx.emitComputedCompareGoto(promotedLeft, effectiveOperator, promotedRight, asmLabel, computedSigned);
      if (computedLines) return computedLines;
    }
    if (leftU32Array && rightU32Array && !parseArrayRef(leftToken) && !parseArrayRef(rightToken)) {
      return emitU32ArrayCompareGoto(leftToken, effectiveOperator, rightToken, asmLabel, signedCompare);
    }
    if (leftI32 || rightI32 || leftU32Array || rightU32Array || leftType32 === "u32" || leftType32 === "i32" || rightType32 === "u32" || rightType32 === "i32") {
      return emitCompareScratch32Goto(leftToken, effectiveOperator, rightToken, asmLabel, compareMode === "signed" || compareMode === "auto" && (leftSigned || rightSigned || leftI32 || rightI32));
    }
    const leftType = resolveValueType(leftToken) || (resolveValueType(rightToken) === "int16" ? "int16" : "int8");
    const rightType = resolveValueType(rightToken);
    const forceExplicitCompare = compareMode === "signed" || compareMode === "unsigned";
    const mixedWidth = !!rightType && leftType !== rightType;
    const mixedSignedness = compareMode === "auto"
      && effectiveOperator !== "=="
      && effectiveOperator !== "!="
      && leftSigned !== rightSigned
      && (leftDeclared || rightDeclared);
    if (compareMode === "signed" && !mixedWidth) {
      if (isWordValueType(leftType) || isWordValueType(rightType)) {
        if (rightType && !isWordValueType(rightType)) return null;
        const signedWordCompare = emitSignedInt16CompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
        if (signedWordCompare) return signedWordCompare;
      } else {
        const signedByteCompare = emitSignedInt8CompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
        if (signedByteCompare) return signedByteCompare;
      }
    }
    if (forceExplicitCompare || mixedWidth || mixedSignedness) {
      return emitCompareScratch32Goto(leftToken, effectiveOperator, rightToken, asmLabel, compareMode === "signed" || mixedSignedness || signedCompare);
    }
    if (signedCompare) {
      if (isWordValueType(leftType) || isWordValueType(rightType)) {
        if (rightType && !isWordValueType(rightType)) return null;
        return emitSignedInt16CompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
      }
      return emitSignedInt8CompareGoto(leftToken, effectiveOperator, rightToken, asmLabel);
    }
    const leftUnsignedByte = leftDeclared === "u8" || leftDeclared === "boolean";
    const rightUnsignedByte = rightDeclared === "u8" || rightDeclared === "boolean";
    const zeroBoundedByteToken = rightZero && leftUnsignedByte
      ? { token: leftToken, operator: effectiveOperator }
      : leftZero && rightUnsignedByte
        ? { token: rightToken, operator: reverseOperator(effectiveOperator) }
        : null;
    if (zeroBoundedByteToken && (zeroBoundedByteToken.operator === ">" || zeroBoundedByteToken.operator === "<=")) {
      const loadValue = emitLoadInt8ValueInto("a", zeroBoundedByteToken.token);
      if (!loadValue) return null;
      return [
        ...loadValue,
        "    or a",
        `    jp ${zeroBoundedByteToken.operator === ">" ? "nz" : "z"},${asmLabel}`
      ];
    }
    if (leftType === "int16" || rightType === "int16") {
      if (rightType && rightType !== "int16") return null;
      const loadLeft = emitLoadInt16IntoHL(leftToken);
      if (!loadLeft) return null;
      const lines = [];
      if (rightType) {
        const loadRight = emitLoadInt16IntoHL(rightToken);
        if (!loadRight) return null;
        lines.push(...loadLeft);
        lines.push("    push hl");
        lines.push(...loadRight);
        lines.push("    ex de,hl");
        lines.push("    pop hl");
      } else if (/^raw\s+/i.test(String(rightToken).trim())) {
        const rawWord = parseRawWordLiteral(rightToken);
        if (!rawWord) return null;
        lines.push(...loadLeft);
        lines.push(`    ld de,${rawWord}`);
      } else {
        const loadRight = emitLoadInt16IntoHL(rightToken);
        if (loadRight && tryEvaluateConstantExpression(rightToken) === null) {
          lines.push(...loadLeft);
          lines.push("    push hl");
          lines.push(...loadRight);
          lines.push("    ex de,hl");
          lines.push("    pop hl");
        } else {
          lines.push(...loadLeft);
          lines.push(`    ld de,${symbolOrValue(rightToken)}`);
        }
      }
      const mixedWordEquality = (effectiveOperator === "==" || effectiveOperator === "!=")
        && declaredTypeBitWidth(leftDomainDeclared) === 16
        && declaredTypeBitWidth(rightDomainDeclared) === 16
        && isSignedDeclaredType(leftDomainDeclared) !== isSignedDeclaredType(rightDomainDeclared);
      const mixedWordDone = mixedWordEquality ? makeGeneratedLabel("MixedWordEqualityDone") : null;
      if (mixedWordEquality) {
        lines.push(`    ld a,${isSignedDeclaredType(leftDomainDeclared) ? "h" : "d"}`, "    or a");
        lines.push(`    jp m,${effectiveOperator === "!=" ? asmLabel : mixedWordDone}`);
      }
      lines.push("    or a");
      lines.push("    sbc hl,de");
      if (effectiveOperator === "==") lines.push(`    jp z,${asmLabel}`);
      else if (effectiveOperator === "!=") lines.push(`    jp nz,${asmLabel}`);
      else if (effectiveOperator === "<") lines.push(`    jp c,${asmLabel}`);
      else if (effectiveOperator === ">=") lines.push(`    jp nc,${asmLabel}`);
      else if (effectiveOperator === "<=") {
        lines.push(`    jp c,${asmLabel}`);
        lines.push(`    jp z,${asmLabel}`);
      } else if (effectiveOperator === ">") {
        const doneLabel = makeGeneratedLabel("CompareDone");
        lines.push(`    jp z,${doneLabel}`);
        lines.push(`    jp nc,${asmLabel}`);
        lines.push(`${doneLabel}:`);
      } else return null;
      if (mixedWordDone) lines.push(`${mixedWordDone}:`);
      return lines;
    }
    const loadLeft = emitLoadByteComparisonOperand("a", leftToken);
    if (!loadLeft) return null;
    const lines = [];
    if (rightType) {
      if (rightType !== "int8") return null;
      const loadRightB = emitLoadByteComparisonOperand("b", rightToken);
      if (loadRightB && !loadLinesClobberB(loadLeft)) {
        lines.push(...loadRightB);
        lines.push(...loadLeft);
        lines.push("    cp b");
      } else {
        const loadRight = emitLoadByteComparisonOperand("a", rightToken);
        if (!loadRight) return null;
        lines.push(...loadLeft);
        lines.push("    push af");
        lines.push(...loadRight);
        lines.push("    ld b,a");
        lines.push("    pop af");
        lines.push("    cp b");
      }
    } else {
      const rightImmediate = directByteImmediate(rightToken);
      if (rightImmediate !== null) {
        lines.push(...loadLeft);
        const immediateValue = tryEvaluateCompileTimeNumericExpression(rightToken);
        if ((effectiveOperator === "==" || effectiveOperator === "!=") && immediateValue === 0) {
          lines.push("    or a");
        } else if ((effectiveOperator === "==" || effectiveOperator === "!=") && immediateValue === 1) {
          // The branch immediately consumes Z/NZ and A is scratch in this emitter.
          lines.push("    dec a");
        } else if ((effectiveOperator === "==" || effectiveOperator === "!=") && immediateValue === 255) {
          // This emitter branches immediately and treats A as scratch, so wrapping
          // $FF to zero is both smaller and faster than CP $FF.
          lines.push("    inc a");
        } else {
          lines.push(`    cp ${rightImmediate}`);
        }
      } else {
      const loadRightB = emitLoadByteComparisonOperand("b", rightToken);
      if (loadRightB && !loadLinesClobberB(loadLeft)) {
        lines.push(...loadRightB);
        lines.push(...loadLeft);
        lines.push("    cp b");
      } else {
        const loadRight = emitLoadByteComparisonOperand("a", rightToken);
        if (!loadRight) return null;
        lines.push(...loadLeft);
        lines.push("    push af");
        lines.push(...loadRight);
        lines.push("    ld b,a");
        lines.push("    pop af");
        lines.push("    cp b");
      }
      }
    }
    if (effectiveOperator === "==") lines.push(`    jp z,${asmLabel}`);
    else if (effectiveOperator === "!=") lines.push(`    jp nz,${asmLabel}`);
    else if (effectiveOperator === "<") lines.push(`    jp c,${asmLabel}`);
    else if (effectiveOperator === ">=") lines.push(`    jp nc,${asmLabel}`);
    else if (effectiveOperator === "<=") {
      lines.push(`    jp c,${asmLabel}`);
      lines.push(`    jp z,${asmLabel}`);
    } else if (effectiveOperator === ">") {
      const doneLabel = makeGeneratedLabel("CompareDone");
      lines.push(`    jp z,${doneLabel}`);
      lines.push(`    jp nc,${asmLabel}`);
      lines.push(`${doneLabel}:`);
    } else return null;
    return lines;
  }

  function parseTopLevelComparison(condition) {
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote = "";
    for (let index = 0; index < condition.length; index += 1) {
      const char = condition[index];
      if (quote) {
        if (char === quote && condition[index - 1] !== "\\") quote = "";
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char === "(") { parenDepth += 1; continue; }
      if (char === ")") { parenDepth = Math.max(0, parenDepth - 1); continue; }
      if (char === "[") { bracketDepth += 1; continue; }
      if (char === "]") { bracketDepth = Math.max(0, bracketDepth - 1); continue; }
      if (parenDepth || bracketDepth) continue;
      const pair = condition.slice(index, index + 2);
      if (pair === "<<" || pair === ">>") { index += 1; continue; }
      const operator = ["==", "!=", "<>", "<=", ">="].includes(pair)
        ? pair
        : ["=", "<", ">"].includes(char)
          ? char
          : "";
      if (!operator) continue;
      const left = condition.slice(0, index).trim();
      const right = condition.slice(index + operator.length).trim();
      if (!left || !right) return null;
      const modeMatch = left.match(/^(signed|unsigned)\s+(.+)$/i);
      return {
        mode: modeMatch ? modeMatch[1].toLowerCase() : "auto",
        left: modeMatch ? modeMatch[2].trim() : left,
        operator,
        right
      };
    }
    return null;
  }

  function emitSimpleConditionalJump(conditionText, asmJumpTarget, branchWhenFalse = false) {
    const samplePlaying = String(conditionText).trim().match(/^(pcm|voice)\s+playing$/i);
    if (samplePlaying) {
      const address = samplePlaying[1].toLowerCase() === "pcm" ? "AMY_PCM_REMAINING" : "AMY_SAMPLE_VOICE_LINE";
      return { ok: true, lines: [`    ld hl,(${address})`, "    ld a,h", "    or l",
        `    jp ${branchWhenFalse ? "z" : "nz"},${asmJumpTarget}`], log: "" };
    }
    const condition = String(conditionText || "").trim();
    if (!condition) {
      return { ok: false, lines: [], log: "Missing IF condition." };
    }

    const wantTrueBranch = !branchWhenFalse;
    const chooseBranch = (whenTrue, whenFalse) => (wantTrueBranch ? whenTrue : whenFalse);

    const directInput = parseBuiltinInputRef?.(condition);
    if (["joypad_bit", "joypad_mask", "joypad_pressed_bit", "joypad_pressed_mask", "joypad_released_bit", "joypad_released_mask"].includes(directInput?.source)) {
      if (directInput.runtimeName) {
        return {
          ok: true,
          lines: [
            `    ld a,(${directInput.runtimeName})`,
            directInput.source.endsWith("_bit") ? `    bit ${directInput.bit},a` : `    and $${directInput.mask.toString(16).toUpperCase()}`,
            `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
          ],
          log: ""
        };
      }
      const loadInput = emitLoadBuiltinInputInto?.("a", directInput);
      if (!loadInput) {
        return { ok: false, lines: [], log: `Unsupported controller selector in '${condition}'.` };
      }
      return {
        ok: true,
        lines: [
          ...loadInput,
          "    or a",
          `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
        ],
        log: ""
      };
    }

    function emitLoadPixelTileCoord(register, token) {
      const load = emitLoadInt8ValueInto("a", token);
      if (!load) return null;
      const lines = [
        ...load,
        "    srl a",
        "    srl a",
        "    srl a"
      ];
      if (register.toLowerCase() !== "a") lines.push(`    ld ${register},a`);
      return lines;
    }

    function emitLoadPixelTileBoxBounds(coordToken, sizeToken, startOffset, endOffset, emptyLabel) {
      const loadCoord = emitLoadInt8ValueInto("a", coordToken);
      const loadSize = emitLoadInt8ValueInto("b", sizeToken);
      if (!loadCoord || !loadSize) return null;
      return [
        ...loadCoord,
        "    ld (AMY_BUFFER32+5),a",
        "    srl a",
        "    srl a",
        "    srl a",
        `    ld (AMY_BUFFER32+${startOffset}),a`,
        ...loadSize,
        "    ld a,b",
        "    or a",
        `    jp z,${emptyLabel}`,
        "    ld a,(AMY_BUFFER32+5)",
        "    add a,b",
        "    sub 1",
        "    srl a",
        "    srl a",
        "    srl a",
        `    ld (AMY_BUFFER32+${endOffset}),a`
      ];
    }

    function emitJumpOnTileTypeInA(typeName, jumpLabel, branchOnMatch = true) {
      const typeInfo = getTileTypeInfo?.(typeName);
      if (!typeInfo || !typeInfo.values?.length) return null;
      const lines = [];
      if (branchOnMatch) {
        for (const value of typeInfo.values) {
          lines.push(`    cp $${value.toString(16).toUpperCase().padStart(2, "0")}`);
          lines.push(`    jp z,${jumpLabel}`);
        }
        return lines;
      }
      const doneLabel = makeGeneratedLabel("TileTypeNotDone");
      for (const value of typeInfo.values) {
        lines.push(`    cp $${value.toString(16).toUpperCase().padStart(2, "0")}`);
        lines.push(`    jp z,${doneLabel}`);
      }
      lines.push(`    jp ${jumpLabel}`);
      lines.push(`${doneLabel}:`);
      return lines;
    }

    function emitRejectWrappedTileBounds(doneLabel) {
      return [
        "    ld a,(AMY_BUFFER32+0)",
        "    ld b,a",
        "    ld a,(AMY_BUFFER32+1)",
        "    cp b",
        `    jp c,${doneLabel}`,
        "    ld a,(AMY_BUFFER32+2)",
        "    ld b,a",
        "    ld a,(AMY_BUFFER32+3)",
        "    cp b",
        `    jp c,${doneLabel}`
      ];
    }

    function emitTilePointCondition(xToken, yToken, typeName, targetLabel, branchWhenFalseLocal = false) {
      const loadX = emitLoadPixelTileCoord("e", xToken);
      const loadY = emitLoadPixelTileCoord("d", yToken);
      const test = emitJumpOnTileTypeInA(typeName, targetLabel, !branchWhenFalseLocal);
      if (!loadX || !loadY || !test) return null;
      return [
        ...loadY,
        ...loadX,
        "    call AMY_GET_CHAR_AT",
        ...test
      ];
    }

    function emitTileBoxCondition(xToken, yToken, widthToken, heightToken, typeName, targetLabel, branchWhenFalseLocal = false) {
      const typeInfo = getTileTypeInfo?.(typeName);
      const yLoop = makeGeneratedLabel("TileBoxYLoop");
      const xLoop = makeGeneratedLabel("TileBoxXLoop");
      const rowDone = makeGeneratedLabel("TileBoxRowDone");
      const noMatch = makeGeneratedLabel("TileBoxNoMatch");
      const matchLabel = branchWhenFalseLocal ? makeGeneratedLabel("TileBoxMatch") : targetLabel;
      const test = emitJumpOnTileTypeInA(typeName, matchLabel, true);
      const boundsX = emitLoadPixelTileBoxBounds(xToken, widthToken, 0, 1, noMatch);
      const boundsY = emitLoadPixelTileBoxBounds(yToken, heightToken, 2, 3, noMatch);
      if (!boundsX || !boundsY || !typeInfo || !typeInfo.values?.length || !test) return null;
      const lines = [
        ...boundsX,
        ...boundsY,
        ...emitRejectWrappedTileBounds(noMatch),
        `${yLoop}:`,
        "    ld a,(AMY_BUFFER32+0)",
        "    ld (AMY_BUFFER32+4),a",
        `${xLoop}:`,
        "    ld a,(AMY_BUFFER32+2)",
        "    ld d,a",
        "    ld a,(AMY_BUFFER32+4)",
        "    ld e,a",
        "    call AMY_GET_CHAR_AT",
        ...test,
        "    ld a,(AMY_BUFFER32+4)",
        "    ld b,a",
        "    ld a,(AMY_BUFFER32+1)",
        "    cp b",
        `    jp z,${rowDone}`,
        "    ld hl,AMY_BUFFER32+4",
        "    inc (hl)",
        `    jp ${xLoop}`,
        `${rowDone}:`,
        "    ld a,(AMY_BUFFER32+2)",
        "    ld b,a",
        "    ld a,(AMY_BUFFER32+3)",
        "    cp b",
        `    jp z,${noMatch}`,
        "    ld hl,AMY_BUFFER32+2",
        "    inc (hl)",
        `    jp ${yLoop}`,
        `${noMatch}:`
      ];
      if (branchWhenFalseLocal) {
        lines.push(`    jp ${targetLabel}`);
        lines.push(`${matchLabel}:`);
      }
      return lines;
    }

    function emitJumpOnCharMatchInA(matchToken, jumpLabel) {
      const typeInfo = getTileTypeInfo?.(matchToken);
      if (typeInfo?.values?.length) return emitJumpOnTileTypeInA(matchToken, jumpLabel, true);
      const value = tryEvaluateCompileTimeNumericExpression(matchToken);
      if (!Number.isInteger(value) || value < 0 || value > 0xFF) return null;
      return [
        `    cp $${value.toString(16).toUpperCase().padStart(2, "0")}`,
        `    jp z,${jumpLabel}`
      ];
    }

    function emitCharBoxCondition(xToken, yToken, widthToken, heightToken, matchToken, targetLabel, branchWhenFalseLocal = false) {
      const widthValue = tryEvaluateCompileTimeNumericExpression(widthToken);
      const heightValue = tryEvaluateCompileTimeNumericExpression(heightToken);
      const matchLabel = branchWhenFalseLocal ? makeGeneratedLabel("CharBoxMatch") : targetLabel;
      const test = emitJumpOnCharMatchInA(matchToken, matchLabel);
      if (!test) return null;
      if (
        Number.isInteger(widthValue)
        && Number.isInteger(heightValue)
        && widthValue > 0
        && heightValue > 0
        && widthValue * heightValue <= 32
      ) {
        const loadInputs = emitLoadRoutineByteInputsFromTokens({
          routineName: "GET_BKGRND",
          values: { b: heightToken, c: widthToken, d: yToken, e: xToken },
          emitLoadInt8Into,
          emitLoadInt8ValueInto,
          emitLoadInt8ValueIntoPreserving
        });
        if (!loadInputs) return null;
        const noMatch = makeGeneratedLabel("CharBoxNoMatch");
        const scanLoop = makeGeneratedLabel("CharBoxScan");
        const lines = [
          "    ld hl,AMY_BUFFER32",
          ...loadInputs,
          "    push ix",
          "    push iy",
          "    call GET_BKGRND",
          "    pop iy",
          "    pop ix",
          "    ld hl,AMY_BUFFER32",
          `    ld b,${widthValue * heightValue}`,
          `${scanLoop}:`,
          "    ld a,(hl)",
          ...test,
          "    inc hl",
          `    djnz ${scanLoop}`,
          `${noMatch}:`
        ];
        if (branchWhenFalseLocal) {
          lines.push(`    jp ${targetLabel}`);
          lines.push(`${matchLabel}:`);
        }
        return lines;
      }
      const startX = emitLoadInt8ValueInto("a", xToken);
      const endX = emitLoadInt8ValueInto("a", `(${xToken}) + (${widthToken}) - 1`);
      const startY = emitLoadInt8ValueInto("a", yToken);
      const endY = emitLoadInt8ValueInto("a", `(${yToken}) + (${heightToken}) - 1`);
      if (!startX || !endX || !startY || !endY) return null;
      const yLoop = makeGeneratedLabel("CharBoxYLoop");
      const xLoop = makeGeneratedLabel("CharBoxXLoop");
      const rowDone = makeGeneratedLabel("CharBoxRowDone");
      const noMatch = makeGeneratedLabel("CharBoxNoMatch");
      const lines = [
        ...startX,
        "    ld (AMY_BUFFER32+0),a",
        ...endX,
        "    ld (AMY_BUFFER32+1),a",
        ...startY,
        "    ld (AMY_BUFFER32+2),a",
        ...endY,
        "    ld (AMY_BUFFER32+3),a",
        `${yLoop}:`,
        "    ld a,(AMY_BUFFER32+0)",
        "    ld (AMY_BUFFER32+4),a",
        `${xLoop}:`,
        "    ld a,(AMY_BUFFER32+2)",
        "    ld d,a",
        "    ld a,(AMY_BUFFER32+4)",
        "    ld e,a",
        "    call AMY_GET_CHAR_AT",
        ...test,
        "    ld a,(AMY_BUFFER32+4)",
        "    ld b,a",
        "    ld a,(AMY_BUFFER32+1)",
        "    cp b",
        `    jp z,${rowDone}`,
        "    ld hl,AMY_BUFFER32+4",
        "    inc (hl)",
        `    jp ${xLoop}`,
        `${rowDone}:`,
        "    ld a,(AMY_BUFFER32+2)",
        "    ld b,a",
        "    ld a,(AMY_BUFFER32+3)",
        "    cp b",
        `    jp z,${noMatch}`,
        "    ld hl,AMY_BUFFER32+2",
        "    inc (hl)",
        `    jp ${yLoop}`,
        `${noMatch}:`
      ];
      if (branchWhenFalseLocal) {
        lines.push(`    jp ${targetLabel}`);
        lines.push(`${matchLabel}:`);
      }
      return lines;
    }

    const ifVar = condition.match(/^(not\s+)?([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (ifVar) {
      const info = getRuntimeInfo(ifVar[2]);
      if (info && info.kind === "packed_bool") {
        const testLines = info.storage === "stack"
          ? [`    bit ${info.bit},(${formatIxOffset(info.packOffset ?? info.offset)})`]
          : [`    ld a,(${info.packLabel})`, `    bit ${info.bit},a`];
        return {
          ok: true,
          lines: [
            ...testLines,
            `    jp ${ifVar[1] ? chooseBranch("z", "nz") : chooseBranch("nz", "z")},${asmJumpTarget}`
          ],
          log: ""
        };
      }
      if (info && info.type === "int8" && !info.kind) {
        const loadVar = emitLoadInt8Into("a", ifVar[2]);
        if (!loadVar) {
          return { ok: false, lines: [], log: `if var: cannot load variable: ${condition}` };
        }
        return {
          ok: true,
          lines: [
            ...loadVar,
            "    or a",
            `    jp ${ifVar[1] ? chooseBranch("z", "nz") : chooseBranch("nz", "z")},${asmJumpTarget}`
          ],
          log: ""
        };
      }
      if (!info) {
        const implicitFn = getImplicitNoArgFunctionInvocation(ifVar[2]);
        if (implicitFn && implicitFn.returnType === "int8") {
          const callFn = emitFunctionInvocation(ifVar[2]);
          if (!callFn) {
            return { ok: false, lines: [], log: `if var: cannot call function: ${condition}` };
          }
          return {
            ok: true,
            lines: [
              ...callFn.lines,
              "    or a",
              `    jp ${ifVar[1] ? chooseBranch("z", "nz") : chooseBranch("nz", "z")},${asmJumpTarget}`
            ],
            log: ""
          };
        }
      }
      return { ok: false, lines: [], log: `if var requires a boolean or byte RAM variable: ${condition}` };
    }

    const ifAnyCollision = condition.match(/^(not\s+)?any\s+collision$/i);
    if (ifAnyCollision) {
      return {
        ok: true,
        lines: [
          "    ld a,(VDP_STATUS)",
          "    bit 5,a",
          `    jp ${ifAnyCollision[1] ? chooseBranch("z", "nz") : chooseBranch("nz", "z")},${asmJumpTarget}`
        ],
        log: ""
      };
    }

    const ifSpriteHitboxCollision = condition.match(/^sprite\s+(.+?)\s+hitbox\s+([A-Za-z_][A-Za-z0-9_]*)\s+collides\s+with\s+sprite\s+(.+?)\s+hitbox\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (ifSpriteHitboxCollision) {
      return emitNamedSpriteHitboxCollision(
        ifSpriteHitboxCollision[1],
        ifSpriteHitboxCollision[2],
        ifSpriteHitboxCollision[3],
        ifSpriteHitboxCollision[4],
        asmJumpTarget,
        chooseBranch
      );
    }

    const ifSpriteCollision = condition.match(/^(?!.*\s+size\s+)sprite\s+(.+?)\s+collides\s+with\s+sprite\s+(.+?)\s+box\s+(.+?)\s*,\s*(.+?)$/i);
    if (ifSpriteCollision) {
      const loadSprite1 = emitLoadInt8Into("a", ifSpriteCollision[1]);
      const loadSprite2 = emitLoadInt8Into("b", ifSpriteCollision[2]);
      const loadWidth = emitLoadInt8Into("c", ifSpriteCollision[3]);
      const loadHeight = emitLoadInt8Into("d", ifSpriteCollision[4]);
      if (!loadSprite1 || !loadSprite2 || !loadWidth || !loadHeight) {
        return { ok: false, lines: [], log: `sprite collision box requires byte-sized sprite indices and dimensions: ${condition}` };
      }
      return {
        ok: true,
        lines: [
          ...loadSprite2,
          ...loadSprite1,
          ...loadWidth,
          ...loadHeight,
          "    call AMY_CHECK_SPRITE_COLLISION_BOX",
          "    or a",
          `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
        ],
        log: ""
      };
    }

    const ifSpriteCollisionRect = condition.match(/^sprite\s+(.+?)\s+collides\s+with\s+sprite\s+(.+?)\s+box\s+(.+?)\s*,\s*(.+?)\s+size\s+(.+?)\s*,\s*(.+?)$/i);
    if (ifSpriteCollisionRect) {
      const loadSprite1 = emitLoadInt8Into("a", ifSpriteCollisionRect[1]);
      const loadSprite2 = emitLoadInt8Into("b", ifSpriteCollisionRect[2]);
      const loadOffsetX = emitLoadInt8Into("c", ifSpriteCollisionRect[3]);
      const loadOffsetY = emitLoadInt8Into("d", ifSpriteCollisionRect[4]);
      const loadWidth = emitLoadInt8Into("e", ifSpriteCollisionRect[5]);
      const loadHeight = emitLoadInt8Into("l", ifSpriteCollisionRect[6]);
      if (!loadSprite1 || !loadSprite2 || !loadOffsetX || !loadOffsetY || !loadWidth || !loadHeight) {
        return { ok: false, lines: [], log: `sprite collision rect requires byte-sized sprite indices, offsets, and dimensions: ${condition}` };
      }
      return {
        ok: true,
        lines: [
          ...loadSprite2,
          ...loadSprite1,
          ...loadOffsetX,
          ...loadOffsetY,
          ...loadWidth,
          ...loadHeight,
          "    call AMY_CHECK_SPRITE_COLLISION_RECT",
          "    or a",
          `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
        ],
        log: ""
      };
    }

    const boxList = emitBoxListJump?.(condition, asmJumpTarget, branchWhenFalse);
    if (boxList) return boxList;
    const ifBoxCollision = condition.match(/^box\s+(.+?)\s*,\s*(.+?)\s+size\s+(.+?)\s*,\s*(.+?)\s+collides\s+with\s+box\s+(.+?)\s*,\s*(.+?)\s+size\s+(.+?)\s*,\s*(.+)$/i);
    if (ifBoxCollision) {
      const [, x1, y1, width1, height1, x2, y2, width2, height2] = ifBoxCollision;
      const atom = (text) => ({ kind: "atom", text });
      const upperEdge = (origin, size) => {
        const constantSize = tryEvaluateConstantExpression(size);
        if (Number.isInteger(constantSize) && constantSize > 0) {
          return constantSize === 1 ? `(${origin})` : `(${origin}) + ${constantSize - 1}`;
        }
        return `(${origin}) + (${size}) - 1`;
      };
      const overlapAst = {
        kind: "and",
        left: {
          kind: "and",
          left: atom(`${upperEdge(x1, width1)} >= (${x2})`),
          right: atom(`(${x1}) <= ${upperEdge(x2, width2)}`)
        },
        right: {
          kind: "and",
          left: atom(`${upperEdge(y1, height1)} >= (${y2})`),
          right: atom(`(${y1}) <= ${upperEdge(y2, height2)}`)
        }
      };
      const result = emitConditionAstJump(overlapAst, asmJumpTarget, branchWhenFalse);
      if (!result.ok) {
        return { ok: false, lines: [], log: `box collision requires integer pixel coordinates and sizes: ${condition}` };
      }
      return result;
    }
    const ifCompare = parseTopLevelComparison(condition);
    if (ifCompare) {
      const leftToken = normalizeExpression(ifCompare.left);
      const rightToken = normalizeExpression(ifCompare.right);
      const leftInfo = getRuntimeInfo(leftToken);
      const rightInfo = getRuntimeInfo(rightToken);
      const pointerAlias = [leftInfo, rightInfo].find((info) => info?.storage === "alias_pointer" || info?.storage === "dynamic_record_alias");
      if (pointerAlias) {
        return { ok: false, lines: [], log: `Whole-record comparison through a pointer-backed with alias is not supported; compare its fields or use the full record operand: ${condition}` };
      }
      const leftRecord = resolveWholeRecord?.(leftToken);
      const rightRecord = resolveWholeRecord?.(rightToken);
      if (leftRecord || rightRecord) {
        if (!leftRecord || !rightRecord) {
          return { ok: false, lines: [], log: `Whole-record comparison requires two compatible record operands: ${condition}` };
        }
        if (String(leftRecord.recordTypeName).toLowerCase() !== String(rightRecord.recordTypeName).toLowerCase()
          || leftRecord.byteSize !== rightRecord.byteSize) {
          return {
            ok: false,
            lines: [],
            log: `Whole-record comparison type mismatch: ${leftRecord.recordTypeName} cannot be compared with ${rightRecord.recordTypeName}: ${condition}`
          };
        }
        if (ifCompare.operator !== "=" && ifCompare.operator !== "<>") {
          return { ok: false, lines: [], log: `Whole-record comparison supports only = and <>: ${condition}` };
        }
      }
      const lines = emitCompareGoto(
        leftToken,
        ifCompare.operator === "<>" ? "!=" : (ifCompare.operator === "=" ? "==" : ifCompare.operator),
        rightToken,
        asmJumpTarget,
        branchWhenFalse,
        ifCompare.mode
      );
      if (!lines) {
        const declarationOrderError = describeGlobalDeclaredAfterUse?.(condition);
        if (declarationOrderError) return { ok: false, lines: [], log: declarationOrderError };
        const unknownName = findUnknownValueIdentifier?.(`${leftToken} ${rightToken}`);
        if (unknownName) return { ok: false, lines: [], log: `Unknown name '${unknownName}' in comparison: ${condition}` };
        return { ok: false, lines: [], log: `Unsupported comparison: ${condition}` };
      }
      return { ok: true, lines, log: "" };
    }

    const ifButton = condition.match(/^(not\s+)?button\s+([1-4])\s+on\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (ifButton) {
      const bits = { "1": 7, "2": 6, "3": 5, "4": 4 };
      const loadPad = emitLoadInt8Into("a", ifButton[3]);
      if (!loadPad) {
        return { ok: false, lines: [], log: `if button requires a byte pad variable: ${condition}` };
      }
      return {
        ok: true,
        lines: [
          ...loadPad,
          `    bit ${bits[ifButton[2]]},a`,
          `    jp ${ifButton[1] ? chooseBranch("z", "nz") : chooseBranch("nz", "z")},${asmJumpTarget}`
        ],
        log: ""
      };
    }

    const ifDirection = condition.match(/^(not\s+)?(left|right|up|down)\s+on\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (ifDirection) {
      const bits = { up: 0, right: 1, down: 2, left: 3 };
      const loadPad = emitLoadInt8Into("a", ifDirection[3]);
      if (!loadPad) {
        return { ok: false, lines: [], log: `if direction requires a byte pad variable: ${condition}` };
      }
      return {
        ok: true,
        lines: [
          ...loadPad,
          `    bit ${bits[ifDirection[2].toLowerCase()]},a`,
          `    jp ${ifDirection[1] ? chooseBranch("z", "nz") : chooseBranch("nz", "z")},${asmJumpTarget}`
        ],
        log: ""
      };
    }

    const conditionAst = parseExpressionAst(condition);
    if (conditionAst) {
      const conditionType = resolveExpressionAstValueType(conditionAst);
      if (conditionType === "int8") {
        const loadValue = emitLoadInt8AstIntoA(conditionAst);
        if (!loadValue) return { ok: false, lines: [], log: `Unsupported IF expression: ${condition}` };
        return {
          ok: true,
          lines: [
            ...loadValue,
            "    or a",
            `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
          ],
          log: ""
        };
      }
      if (conditionType === "int16") {
        const loadValue = emitLoadInt16AstIntoHL(conditionAst);
        if (!loadValue) return { ok: false, lines: [], log: `Unsupported IF expression: ${condition}` };
        return {
          ok: true,
          lines: [
            ...loadValue,
            "    ld a,h",
            "    or l",
            `    jp ${chooseBranch("nz", "z")},${asmJumpTarget}`
          ],
          log: ""
        };
      }
    }

    const ifTileUnder = condition.match(/^tile\s+under\s+(.+?)\s*,\s*(.+?)\s+is\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (ifTileUnder) {
      const lines = emitTilePointCondition(ifTileUnder[1], ifTileUnder[2], ifTileUnder[3], asmJumpTarget, branchWhenFalse);
      if (!lines) return { ok: false, lines: [], log: `tile-under condition requires byte pixel coordinates and a declared tile type: ${condition}` };
      return { ok: true, lines, log: "" };
    }

    const ifTilesUnderBox = condition.match(/^tiles\s+under\s+box\s+(.+?)\s*,\s*(.+?)\s+size\s+(.+?)\s*,\s*(.+?)\s+contain(?:s)?\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (ifTilesUnderBox) {
      const lines = emitTileBoxCondition(ifTilesUnderBox[1], ifTilesUnderBox[2], ifTilesUnderBox[3], ifTilesUnderBox[4], ifTilesUnderBox[5], asmJumpTarget, branchWhenFalse);
      if (!lines) return { ok: false, lines: [], log: `tiles-under-box condition requires byte pixel coordinates, byte size, and a declared tile type: ${condition}` };
      return { ok: true, lines, log: "" };
    }

    const ifCharsInBox = condition.match(/^chars?\s+in\s+box\s+(.+?)\s*,\s*(.+?)\s+size\s+(.+?)\s*,\s*(.+?)\s+contain(?:s)?\s+(.+)$/i);
    if (ifCharsInBox) {
      const lines = emitCharBoxCondition(ifCharsInBox[1], ifCharsInBox[2], ifCharsInBox[3], ifCharsInBox[4], normalizeExpression(ifCharsInBox[5]), asmJumpTarget, branchWhenFalse);
      if (!lines) return { ok: false, lines: [], log: `chars-in-box condition requires byte tile coordinates, byte size, and a byte tile value or tile type: ${condition}` };
      return { ok: true, lines, log: "" };
    }

    return { ok: false, lines: [], log: `Unsupported IF condition: ${condition}` };
  }

  function emitConditionAstJump(conditionAst, asmJumpTarget, branchWhenFalse = false) {
    if (!conditionAst) return { ok: false, lines: [], log: "Missing IF condition." };
    if (conditionAst.kind === "atom") {
      return emitSimpleConditionalJump(conditionAst.text, asmJumpTarget, branchWhenFalse);
    }
    if (conditionAst.kind === "not") {
      return emitConditionAstJump(conditionAst.expr, asmJumpTarget, !branchWhenFalse);
    }
    if (conditionAst.kind === "or" && conditionAst.left?.kind === "atom" && conditionAst.right?.kind === "atom") {
      const leftCompare = parseTopLevelComparison(conditionAst.left.text);
      const rightCompare = parseTopLevelComparison(conditionAst.right.text);
      const isEquality = (comparison) => comparison && (comparison.operator === "=" || comparison.operator === "==");
      if (isEquality(leftCompare) && isEquality(rightCompare)) {
        const leftToken = normalizeExpression(leftCompare.left);
        const repeatedToken = normalizeExpression(rightCompare.left);
        const leftValue = tryEvaluateConstantExpression(leftCompare.right);
        const rightValue = tryEvaluateConstantExpression(rightCompare.right);
        if (leftToken === repeatedToken
            && resolveValueType(leftToken) === "int8"
            && Number.isInteger(leftValue) && leftValue >= 0 && leftValue <= 0xFF
            && Number.isInteger(rightValue) && rightValue >= 0 && rightValue <= 0xFF) {
          const loadValue = emitLoadInt8ValueInto("a", leftToken);
          if (loadValue) {
            if (!branchWhenFalse) {
              return {
                ok: true,
                lines: [
                  ...loadValue,
                  `    cp ${symbolOrValue(String(leftValue))}`,
                  `    jp z,${asmJumpTarget}`,
                  `    cp ${symbolOrValue(String(rightValue))}`,
                  `    jp z,${asmJumpTarget}`
                ],
                log: ""
              };
            }
            const matched = makeGeneratedLabel("IfSharedOrMatched");
            return {
              ok: true,
              lines: [
                ...loadValue,
                `    cp ${symbolOrValue(String(leftValue))}`,
                `    jp z,${matched}`,
                `    cp ${symbolOrValue(String(rightValue))}`,
                `    jp nz,${asmJumpTarget}`,
                `${matched}:`
              ],
              log: ""
            };
          }
        }
      }
    }
    if (conditionAst.kind === "and") {
      if (branchWhenFalse) {
        const leftFalse = emitConditionAstJump(conditionAst.left, asmJumpTarget, true);
        if (!leftFalse.ok) return leftFalse;
        const rightFalse = emitConditionAstJump(conditionAst.right, asmJumpTarget, true);
        if (!rightFalse.ok) return rightFalse;
        return { ok: true, lines: [...leftFalse.lines, ...rightFalse.lines], log: "" };
      }
      const skipLabel = makeGeneratedLabel("IfAndSkip");
      const leftFalse = emitConditionAstJump(conditionAst.left, skipLabel, true);
      if (!leftFalse.ok) return leftFalse;
      const rightTrue = emitConditionAstJump(conditionAst.right, asmJumpTarget, false);
      if (!rightTrue.ok) return rightTrue;
      return { ok: true, lines: [...leftFalse.lines, ...rightTrue.lines, `${skipLabel}:`], log: "" };
    }
    if (conditionAst.kind === "or") {
      if (!branchWhenFalse) {
        const leftTrue = emitConditionAstJump(conditionAst.left, asmJumpTarget, false);
        if (!leftTrue.ok) return leftTrue;
        const rightTrue = emitConditionAstJump(conditionAst.right, asmJumpTarget, false);
        if (!rightTrue.ok) return rightTrue;
        return { ok: true, lines: [...leftTrue.lines, ...rightTrue.lines], log: "" };
      }
      const skipLabel = makeGeneratedLabel("IfOrSkip");
      const leftTrue = emitConditionAstJump(conditionAst.left, skipLabel, false);
      if (!leftTrue.ok) return leftTrue;
      const rightFalse = emitConditionAstJump(conditionAst.right, asmJumpTarget, true);
      if (!rightFalse.ok) return rightFalse;
      return { ok: true, lines: [...leftTrue.lines, ...rightFalse.lines, `${skipLabel}:`], log: "" };
    }
    return { ok: false, lines: [], log: "Unsupported IF condition." };
  }

  function emitConditionalJump(conditionText, asmJumpTarget, branchWhenFalse = false) {
    const condition = String(conditionText || "").trim();
    if (!condition) {
      return { ok: false, lines: [], log: "Missing IF condition." };
    }
    const conditionAst = parseBooleanConditionAst(condition);
    if (conditionAst && conditionAst.kind !== "atom") {
      return emitConditionAstJump(conditionAst, asmJumpTarget, branchWhenFalse);
    }
    return emitSimpleConditionalJump(condition, asmJumpTarget, branchWhenFalse);
  }

  function emitOnIndexedJump(valueToken, labelNames, mode) {
    if (!Array.isArray(labelNames) || !labelNames.length || labelNames.length > 255) return null;
    const valueType = resolveValueType(valueToken);
    if (valueType !== "int8" && valueType !== "int16") return null;
    const resolvedTargets = [];
    for (const name of labelNames) {
      const target = resolveSourceJumpTarget(name);
      if (!target) {
        return { error: formatUnknownJumpTargetLog(name, `on ${valueToken} ${mode} ${labelNames.join(", ")}`) };
      }
      resolvedTargets.push(target);
    }
    const tableLabel = makeGeneratedLabel("OnDispatchTable");
    const doneLabel = makeGeneratedLabel("OnDispatchDone");
    const linearStateDispatch = mode === "state-gosub" && resolvedTargets.length <= 8;
    const trampolineLabel = mode === "gosub" ? makeGeneratedLabel("OnDispatchCall") : "";
    const lines = [];
    if (valueType === "int8") {
      const loadValue = emitLoadInt8Into("a", valueToken);
      if (!loadValue) return null;
      lines.push(...loadValue);
    } else {
      const loadValue = emitLoadInt16IntoHL(valueToken);
      if (!loadValue) return null;
      lines.push(...loadValue);
      lines.push("    ld a,h");
      lines.push("    or a");
      lines.push(`    jp nz,${doneLabel}`);
      lines.push("    ld a,l");
    }
    if (linearStateDispatch) {
      // A state value is one-based; zero and values above the final state fall through.
      // Push the continuation once so the selected subroutine's RET behaves like CALL.
      lines.push(`    ld hl,${doneLabel}`);
      lines.push("    push hl");
      for (const target of resolvedTargets) {
        lines.push("    dec a");
        lines.push(`    jp z,${target}`);
      }
      lines.push("    pop hl");
      lines.push(`${doneLabel}:`);
      return lines;
    }
    lines.push("    dec a");
    lines.push(`    cp ${resolvedTargets.length}`);
    lines.push(`    jp nc,${doneLabel}`);
    // Widen before doubling so tables with more than 128 entries cannot wrap.
    lines.push("    ld l,a");
    lines.push("    ld h,0");
    lines.push("    add hl,hl");
    lines.push(`    ld de,${tableLabel}`);
    lines.push("    add hl,de");
    lines.push("    ld e,(hl)");
    lines.push("    inc hl");
    lines.push("    ld d,(hl)");
    lines.push("    ex de,hl");
    if (mode === "goto") {
      lines.push("    jp (hl)");
    } else if (mode === "state-gosub") {
      // Z80 has no CALL (HL): push the continuation and let the handler RET to it.
      lines.push(`    ld de,${doneLabel}`);
      lines.push("    push de");
      lines.push("    jp (hl)");
    } else {
      lines.push(`    call ${trampolineLabel}`);
      lines.push(`    jp ${doneLabel}`);
      lines.push(`${trampolineLabel}:`);
      lines.push("    jp (hl)");
    }
    lines.push(`${tableLabel}:`);
    lines.push(`    dw ${resolvedTargets.join(",")}`);
    lines.push(`${doneLabel}:`);
    return lines;
  }
  function emitSelectCaseEqGoto(exprToken, valueToken, label, skipExprLoad, invertCondition = false) {
    const asmLabel = resolveJumpTarget(label);
    if (skipExprLoad && selectCaseExprCanReuseA(exprToken)) {
      const imm = directByteImmediate(valueToken);
      if (imm !== null) {
        return [`    cp ${imm}`, `    jp ${invertCondition ? "nz" : "z"},${asmLabel}`];
      }
    }
    return emitCompareGoto(exprToken, "==", valueToken, label, invertCondition);
  }

  return {
    invertOperator,
    evaluateConstantComparison,
    emitCompareGoto,
    emitSelectCaseEqGoto,
    emitSimpleConditionalJump,
    emitConditionAstJump,
    emitConditionalJump,
    emitOnIndexedJump
  };
}
