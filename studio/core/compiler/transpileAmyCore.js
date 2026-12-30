import { analyzeStaticAbiEligibility } from "./staticAbiAnalysis.js?v=20261103-claude-open6";
import { createScrollHelpers } from "./scrollHelpers.js";
import { createSampledVoiceHelpers } from "./sampledVoiceHelpers.js";
import { lowerTimedQuanta } from "./timedQuantum.js";
import { createRaycastHelpers } from "./raycastHelpers.js";
import { createBoxListCollision } from "./boxListCollision.js";
import {
  scanMachineDeclarations,
  machineCodeStatements,
  handleMachineDeclaration,
  handleMachineStatement,
  MACHINE_STATEMENT_GATE
} from "./machineStatementHelpers.js";
import { checkMachineContract } from "./machineContract.js";
import { createRawFormHelpers, markRawForms, parseRawMarker, unmarkRawText, RAW_STATEMENT, OWNED_NMI_PLAIN_STATEMENT, ownedNmiMarkerUnread } from "./rawFormHelpers.js";
import { describeGuards, guardCommentLines } from "./guardReport.js";
import { requiredUserRamStart } from "../project.js?v=20260804-compact-asm-comments";
import { applyAmyDiagnostics, readQuietDirectives } from "./diagnostics.js";
import {
  handleFujinetStatement as defaultHandleFujinetStatement,
  scanFujinetAppKeyDeclaration,
  findFujinetCartridgeHazard,
  FUJINET_STATEMENT_SEARCH
} from "./fujinetNetworkStatementHelpers.js?v=20261118-fujinet";

export function analyzeGlobalScratchClobbers(sourceText, stripComment = (line) => line) {
  const rawLines = String(sourceText || "").split(/\r?\n/);
  const lines = rawLines.map((line) => stripComment(line).trim());
  const routineNames = new Set(["start"]);
  for (const line of lines) {
    const match = line.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
    if (match) routineNames.add(match[1].toLowerCase());
  }

  const globals = new Map();
  let declarationRoutine = "start";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const routine = line.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
    if (routine) { declarationRoutine = routine[1].toLowerCase(); continue; }
    if (/^end\s+(?:sub|function)$/i.test(line)) { declarationRoutine = "start"; continue; }
    if (declarationRoutine !== "start" || /^(?:local|const|data|record|type)\b/i.test(line)) continue;
    const declaration = line.match(/^(?:u8|i8|u16|i16|u32|i32|fix8_8|ufix8_8|fix16_16|fp5|bcd|bool|boolean)\s+([A-Za-z_][A-Za-z0-9_]*)(?!\s*\[)/i);
    if (declaration && !line.slice(declaration[0].length).trimStart().startsWith("[")) {
      const name = declaration[1];
      if (name.length <= 2) globals.set(name.toLowerCase(), { name, line: index + 1 });
    }
  }

  const bodies = new Map([...routineNames].map((name) => [name, []]));
  let active = "start";
  let inAsm = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^asm(?:\s+relax)?\s*\{$/i.test(line)) { inAsm = true; continue; }
    if (inAsm) { if (line === "}") inAsm = false; continue; }
    const routine = line.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
    if (routine) { active = routine[1].toLowerCase(); continue; }
    if (/^end\s+(?:sub|function)$/i.test(line)) { active = "start"; continue; }
    bodies.get(active)?.push({ line, lineNumber: index + 1 });
  }

  const callFor = (line) => {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(.*\))?$/);
    const name = match?.[1]?.toLowerCase();
    return name && routineNames.has(name) ? name : null;
  };
  const directWrites = new Map([...routineNames].map((name) => [name, new Set()]));
  const calls = new Map([...routineNames].map((name) => [name, new Set()]));
  const writeFor = (line) => {
    const match = line.match(/^(?:inc|dec|toggle)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i)
      || line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/);
    const name = match?.[1]?.toLowerCase();
    return name && globals.has(name) ? name : null;
  };
  for (const [name, body] of bodies) {
    for (const entry of body) {
      const called = callFor(entry.line);
      if (called) calls.get(name).add(called);
      const written = writeFor(entry.line);
      if (written) directWrites.get(name).add(written);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const name of routineNames) {
      for (const called of calls.get(name)) {
        for (const variable of directWrites.get(called)) {
          if (!directWrites.get(name).has(variable)) { directWrites.get(name).add(variable); changed = true; }
        }
      }
    }
  }

  const warnings = [];
  const boundary = /^(?:[A-Za-z_][A-Za-z0-9_]*:|else\b|end\s+if\b|for\b|next\b|while\b|wend\b|do\b|loop\b|select\b|case\b|goto\b|return\b|dispatch\b|on\b)/i;
  for (const body of bodies.values()) {
    const live = new Set();
    const clobbered = new Map();
    for (const entry of body) {
      const { line, lineNumber } = entry;
      if (!line) continue;
      const called = callFor(line);
      if (called) {
        for (const variable of directWrites.get(called)) {
          if (live.has(variable)) clobbered.set(variable, { called, lineNumber });
        }
        continue;
      }
      const written = writeFor(line);
      const rhs = written && line.includes("=") ? line.slice(line.indexOf("=") + 1) : line;
      const decisionRead = /^(?:if|elseif|while|until)\b/i.test(line);
      if (decisionRead) {
        const decisionText = /^(?:if|elseif)\b/i.test(line)
          ? line.replace(/^(?:if|elseif)\s+/i, "").split(/\s+then\b/i, 1)[0]
          : line.replace(/^(?:while|until)\s+/i, "");
        for (const [key, info] of clobbered) {
          if (new RegExp(`\\b${globals.get(key).name}\\b`, "i").test(decisionText)) {
            warnings.push(`line ${lineNumber}: ${globals.get(key).name} controls a decision after a call to ${info.called} at line ${info.lineNumber}, which may also write it; re-read it or use a local scratch variable`);
            clobbered.delete(key);
          }
        }
      }
      for (const [key, info] of globals) {
        if (new RegExp(`\\b${info.name}\\b`, "i").test(rhs)) live.add(key);
      }
      if (written) { live.add(written); clobbered.delete(written); }
      if (/^if\b/i.test(line) || boundary.test(line)) { live.clear(); clobbered.clear(); }
    }
  }
  return warnings;
}

// The RAM layout is predicted from the source before any code exists; the
// runtime's own cells are placed afterwards from the generated code. When the
// generated code needs more runtime cells than predicted, compile once more
// with user variables starting above them, so the two can never overlap.
export function transpileAmyCore(sourceText, deps) {
  // Diagnostics layer: `quiet`, `hints off` and `notes off` lines emit nothing
  // and are blanked before the core sees them; afterwards every message gets
  // its stable code, its voice and, for errors, a beginner hint.
  const stripComment = typeof deps?.stripAmyInlineComment === "function" ? deps.stripAmyInlineComment : undefined;
  const quietState = readQuietDirectives(sourceText, stripComment);
  const result = transpileAmyCoreWithRuntimeCells(quietState.source, deps);
  return applyAmyDiagnostics(sourceText, result, { stripComment, options: deps?.diagnosticOptions || {}, quietState });
}

function transpileAmyCoreWithRuntimeCells(sourceText, deps) {
  let result = transpileAmyCoreOnce(sourceText, deps);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!result || result.ok === false || typeof result.asmBody !== "string") break;
    const base = /^\s*AMY_RAM_BASE\s+EQU\s+\$([0-9A-Fa-f]{4})\b/m.exec(result.asmBody);
    if (!base) break;
    const declared = /^\s*memory\s+"([^"]+)"/im.exec(String(sourceText || ""));
    let needed = null;
    try {
      needed = requiredUserRamStart(sourceText, declared?.[1] || deps?.buildContext?.memoryProfile || "colecovision_legacy_sdcc", result.asmBody, deps?.resolveStaticAbiInclude);
    } catch {
      needed = null;
    }
    if (!Number.isInteger(needed) || needed <= parseInt(base[1], 16)) break;
    if (typeof process !== "undefined" && process.env?.AMY_DEBUG_RAM_LAYOUT) {
      console.error(`RAM layout: user variables moved from $${base[1].toUpperCase()} to $${needed.toString(16).toUpperCase()} to clear the runtime cells`);
    }
    result = transpileAmyCoreOnce(sourceText, { ...deps, minUserRamStart: needed });
  }
  // Raw forms travel as a marker in the line's comment; diagnostics show the line without it.
  if (result && typeof result.log === "string") result.log = unmarkRawText(result.log);
  if (result && Array.isArray(result.warnings)) result.warnings = result.warnings.map(unmarkRawText);
  return result;
}

function transpileAmyCoreOnce(sourceText, deps) {
  const {
    resolveStaticAbiInclude,
    rewriteImmediateByteTempCoordinateUsesCore,
    inferAmyMemoryCapabilities,
    sourceHintsTinySound,
    getRamLayout,
    emitSafeCallCore,
    parseCartridgeDirectiveCore,
    parseExpressionAstCore,
    renderExpressionAstCore,
    createTypeSymbolHelpers,
    createProcHelpers,
    createValueParseHelpers,
    createExpressionComputeHelpers,
    createRuntimeValueHelpers,
    createCompareLiteralHelpers,
    createPrintHelpers,
    createBcdHelpers,
    createControlFlowHelpers,
    createCompilerShellHelpers,
    createDataHelpers,
    createLoadStoreHelpers,
    createByteLoadHelpers,
    createAddressHelpers,
    createU32Helpers,
    createFx16Helpers,
    createSimpleArithmeticHelpers,
    createAssignmentArithmeticHelpers,
    scanAmyFirstPass,
    handleDataMetaStatement,
    handleDeclarationStatement,
    handleProcFunctionStatement,
    handleDisplayGraphicsSpriteStatement,
    handleSoundSpinnerStatement,
    handleAdamStatement = () => ({ ok: true, handled: false, lines: [] }),
    handleFujinetStatement = defaultHandleFujinetStatement,
    handleVramTextStatement,
    handlePrintFormatStatement,
    handleVramPixelInputStatement,
    handleDataCursorStatement,
    handleWhileStatement,
    handleDoStatement,
    handleIfStatement,
    handleSelectCaseStatement,
    handleForStatement,
    handleRandomBounceStatement,
    handleSpecialIfGotoStatement,
    handleDispatchLabelStatement,
    handleRoutineStatement,
    handleMutateStatement,
    handleMathBitStatement,
    handleArrayBulkStatement,
    createInlineStatementCompiler,
    finalizeAmyTranspile,
    stripAmyInlineComment,
    buildContext = null,
    guardComments: guardCommentsRequested = false,
    predefinedSymbols = [],
    semanticOptimizerOptions = {}
  } = deps;

  function inferRoutineGraphicsModes(sourceLines) {
    const routines = new Map([["start", []]]);
    let active = "start";
    for (const rawLine of sourceLines) {
      const line = stripAmyInlineComment(rawLine).trim();
      const declaration = line.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (declaration) {
        active = declaration[1].toLowerCase();
        if (!routines.has(active)) routines.set(active, []);
        continue;
      }
      if (/^end\s+sub$/i.test(line) || /^end\s+function$/i.test(line)) {
        active = "start";
        continue;
      }
      routines.get(active).push(line);
    }

    const names = new Set(routines.keys());
    const incoming = new Map([...names].map((name) => [name, new Set()]));
    incoming.get("start").add("unknown");
    const modeForLine = (line) => {
      if (/^text\s+screen$/i.test(line) || /^graphics\s+mode\s+1\s+text$/i.test(line)) return "mode1_text";
      if (/^tile\s+screen(?:\s+shared)?$/i.test(line)) return "mode2_tiles";
      if (/^(?:mode\s+2\s+screen|graphics\s+mode\s+2(?:\s+text|\s+screen)?)$/i.test(line)) return "mode2_text";
      if (/^(?:picture\s+screen|graphics\s+(?:mode\s+)?bitmap|graphics\s+mode\s+2\s+bitmap)$/i.test(line)) return "mode2_bitmap";
      if (/^bitmap\s+screen(?:\s+color\s+.+)?$/i.test(line)) return "mode1_bitmap";
      if (/^(?:multicolor\s+screen|graphics\s+(?:mode\s+3\s+)?multicolor|graphics\s+mode\s+3)$/i.test(line)) return "multicolor";
      return null;
    };
    const isControlBoundary = (line) => /^(?:if\b|else\b|end\s+if\b|for\b|next\b|while\b|wend\b|do\b|loop\b|select\b|case\b|goto\b|label\b|on\b|dispatch\b)|^[A-Za-z_][A-Za-z0-9_]*:$/i.test(line);
    const calledRoutine = (line) => {
      const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(.*\))?$/);
      const name = match?.[1]?.toLowerCase();
      return name && names.has(name) ? name : null;
    };

    for (let pass = 0; pass < routines.size + 1; pass += 1) {
      let changed = false;
      for (const [name, bodyLines] of routines) {
        for (const entryMode of incoming.get(name)) {
          let mode = entryMode;
          for (const line of bodyLines) {
            if (!line) continue;
            const explicitMode = modeForLine(line);
            if (explicitMode) { mode = explicitMode; continue; }
            if (isControlBoundary(line)) { mode = "unknown"; continue; }
            const callee = calledRoutine(line);
            if (!callee) continue;
            const target = incoming.get(callee);
            if (!target.has(mode)) { target.add(mode); changed = true; }
            mode = "unknown";
          }
        }
      }
      if (!changed) break;
    }
    const result = new Map();
    for (const [name, modes] of incoming) {
      const concrete = [...modes].filter((mode) => mode !== "unknown");
      if (!modes.has("unknown") && concrete.length === 1) result.set(name, concrete[0]);
      else if (name !== "start" && concrete.length > 1) result.set(name, "ambiguous");
    }
    return result;
  }

  function preprocessCompileTimeConditionals(rawLines) {
    const result = [...rawLines];
    const definedSymbols = new Set([...predefinedSymbols].map((name) => String(name).toLowerCase()));
    const stack = [];
    const isActive = () => stack.every((entry) => entry.active);
    const strippedLine = (index) => stripAmyInlineComment(rawLines[index]).trim();
    const symbolIsDefined = (name) => definedSymbols.has(String(name || "").toLowerCase());

    const tokenizeDefinedExpression = (expr) => {
      const source = String(expr || "").trim();
      if (!source) return null;
      const tokens = [];
      let index = 0;
      while (index < source.length) {
        const rest = source.slice(index);
        const space = rest.match(/^\s+/);
        if (space) { index += space[0].length; continue; }
        const word = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
        if (word) { tokens.push(word[0]); index += word[0].length; continue; }
        const paren = rest.match(/^[()]/);
        if (paren) { tokens.push(paren[0]); index += 1; continue; }
        return null;
      }
      return tokens;
    };

    const evaluateDefinedExpression = (expr) => {
      const tokens = tokenizeDefinedExpression(expr);
      if (!tokens || !tokens.length) return { ok: false, log: "empty defined expression" };
      const out = [];
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        const lower = token.toLowerCase();
        if (lower === "and") { out.push("&&"); continue; }
        if (lower === "or") { out.push("||"); continue; }
        if (lower === "not") { out.push("!"); continue; }
        if (token === "(" || token === ")") { out.push(token); continue; }
        if (lower === "defined") {
          let symbol = tokens[index + 1];
          if (symbol === "(") {
            symbol = tokens[index + 2];
            if (!symbol || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(symbol) || tokens[index + 3] !== ")") {
              return { ok: false, log: "invalid defined(...) expression" };
            }
            out.push(symbolIsDefined(symbol) ? "true" : "false");
            index += 3;
          } else {
            if (!symbol || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(symbol)) {
              return { ok: false, log: "missing symbol after defined" };
            }
            out.push(symbolIsDefined(symbol) ? "true" : "false");
            index += 1;
          }
          continue;
        }
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(token)) return { ok: false, log: "invalid token '" + token + "'" };
        out.push(symbolIsDefined(token) ? "true" : "false");
      }
      try {
        return { ok: true, active: Boolean(Function("return (" + out.join(" ") + ");")()) };
      } catch (error) {
        return { ok: false, log: error.message || "invalid expression" };
      }
    };

    const parseDefinedCondition = (line) => {
      let match = line.match(/^(?:#ifdef|ifdef)\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (match) return { handled: true, active: symbolIsDefined(match[1]), modern: false };
      match = line.match(/^(?:#ifndef|ifndef)\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (match) return { handled: true, active: !symbolIsDefined(match[1]), modern: false };
      match = line.match(/^if\s+defined\s+(.+)$/i);
      if (match) {
        const evaluated = evaluateDefinedExpression(match[1]);
        if (!evaluated.ok) return { handled: true, error: "invalid compile-time condition at line: " + evaluated.log };
        return { handled: true, active: evaluated.active, modern: true };
      }
      match = line.match(/^if\s+not\s+defined\s+(.+)$/i) || line.match(/^if\s+not\s+define\s+(.+)$/i);
      if (match) {
        const evaluated = evaluateDefinedExpression(match[1]);
        if (!evaluated.ok) return { handled: true, error: "invalid compile-time condition at line: " + evaluated.log };
        return { handled: true, active: !evaluated.active, modern: true };
      }
      return { handled: false };
    };

    const parseElseDefinedCondition = (line) => {
      if (/^else\s+defined$/i.test(line)) return { handled: true, fallback: true };
      let match = line.match(/^else\s+(?:if\s+)?defined\s+(.+)$/i);
      if (match) {
        const expr = String(match[1] || "").trim();
        if (!expr) return { handled: true, fallback: true };
        const evaluated = evaluateDefinedExpression(expr);
        if (!evaluated.ok) return { handled: true, error: "invalid compile-time else condition: " + evaluated.log };
        return { handled: true, active: evaluated.active };
      }
      match = line.match(/^else\s+(?:if\s+)?not\s+defined\s+(.+)$/i);
      if (match) {
        const evaluated = evaluateDefinedExpression(match[1]);
        if (!evaluated.ok) return { handled: true, error: "invalid compile-time else condition: " + evaluated.log };
        return { handled: true, active: !evaluated.active };
      }
      return { handled: false };
    };

    let lexicalAsm = false;
    const asmLineMask = rawLines.map((rawLine) => {
      const text = String(rawLine || "").trim();
      if (/^asm(?:\s+relax)?\s*\{$/i.test(text)) lexicalAsm = true;
      const inside = lexicalAsm;
      if (lexicalAsm && text === "}") lexicalAsm = false;
      return inside;
    });

    let asmConditionalDepth = 0;
    for (let index = 0; index < rawLines.length; index += 1) {
      const line = strippedLine(index);
      if (!line) continue;

      if (asmLineMask[index]) {
        if (/^asm(?:\s+relax)?\s*\{$/i.test(line)) asmConditionalDepth = 0;
        const asmLine = line.replace(/;.*$/, "").trim();
        const defined = asmLine.match(/^\.?if(n?)def\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        if (defined || /^\.?if\s/i.test(asmLine)) {
          asmConditionalDepth++;
          // Amy flags still work in ASM, while EQU names are resolved by the assembler.
          if (!isActive()) result[index] = "";
          else if (defined && symbolIsDefined(defined[2])) result[index] = defined[1] ? "if 0" : "if 1";
          continue;
        }
        if (asmConditionalDepth && /^(?:\.?endif|end\s+ifn?def)$/i.test(asmLine)) {
          asmConditionalDepth--;
          result[index] = isActive() ? "endif" : "";
          continue;
        }
        if (asmConditionalDepth && /^(?:\.?else|else\s+ifn?def)$/i.test(asmLine)) {
          result[index] = isActive() ? "else" : "";
          continue;
        }
      }

      const defineFlag = line.match(/^(?:#define|define)\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (defineFlag) {
        result[index] = "";
        if (isActive()) definedSymbols.add(defineFlag[1].toLowerCase());
        continue;
      }

      const condition = parseDefinedCondition(line);
      if (condition.handled) {
        result[index] = "";
        if (condition.error) return { ok: false, log: condition.error + ` at line ${index + 1}` };
        const parentActive = isActive();
        const conditionActive = Boolean(condition.active);
        stack.push({
          parentActive,
          branchMatched: conditionActive,
          active: parentActive && conditionActive,
          sawFallback: false,
          line: index + 1,
          modern: Boolean(condition.modern)
        });
        continue;
      }

      const elseCondition = parseElseDefinedCondition(line);
      if (elseCondition.handled) {
        result[index] = "";
        if (!stack.length) return { ok: false, log: `else defined without matching if defined at line ${index + 1}` };
        const current = stack[stack.length - 1];
        if (current.sawFallback) return { ok: false, log: `conditional branch after fallback for compile-time block started at line ${current.line}` };
        if (elseCondition.error) return { ok: false, log: elseCondition.error + ` at line ${index + 1}` };
        if (elseCondition.fallback) {
          current.sawFallback = true;
          current.active = current.parentActive && !current.branchMatched;
        } else {
          const branchActive = Boolean(elseCondition.active);
          current.active = current.parentActive && !current.branchMatched && branchActive;
          current.branchMatched = current.branchMatched || branchActive;
        }
        continue;
      }

      if (/^(?:#else|else\s+ifdef|else\s+ifndef)$/i.test(line) ||
          (/^else$/i.test(line) && asmLineMask[index] && stack.length > 0 && !stack[stack.length - 1].modern)) {
        result[index] = "";
        if (!stack.length) return { ok: false, log: `else without matching ifdef/ifndef at line ${index + 1}` };
        const current = stack[stack.length - 1];
        if (current.sawFallback) return { ok: false, log: `multiple else clauses for ifdef/ifndef started at line ${current.line}` };
        current.sawFallback = true;
        current.active = current.parentActive && !current.branchMatched;
        continue;
      }

      if (/^(?:#endif|end\s+ifdef|end\s+ifndef|end\s+defined)$/i.test(line) ||
          (/^endif$/i.test(line) && asmLineMask[index] && stack.length > 0 && !stack[stack.length - 1].modern)) {
        result[index] = "";
        if (!stack.length) return { ok: false, log: `endif without matching ifdef/ifndef at line ${index + 1}` };
        stack.pop();
        continue;
      }

      if (!isActive()) result[index] = /^debug\s+source\s+marker\s+\d+$/i.test(line) ? "debug source marker 0" : "";
    }

    if (stack.length) {
      const current = stack[stack.length - 1];
      return { ok: false, log: `missing endif/end defined for compile-time block started at line ${current.line}` };
    }
    return { ok: true, lines: result, definedSymbols };
  }

  function lowerRecordScopeAliases(rawLines) {
    const result = [];
    const blockStack = [];
    const aliases = [];

    const rewriteAliases = (rawLine) => {
      if (!aliases.length) return rawLine;
      let quoted = false;
      let codeEnd = rawLine.length;
      for (let index = 0; index < rawLine.length; index += 1) {
        const char = rawLine[index];
        if (char === '"') quoted = !quoted;
        else if (char === "'" && !quoted) { codeEnd = index; break; }
      }
      let code = rawLine.slice(0, codeEnd);
      for (let index = aliases.length - 1; index >= 0; index -= 1) {
        const alias = aliases[index];
        const escaped = alias.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(`\\b${escaped}(?=\\s*\\.)`, "gi");
        let output = "";
        let start = 0;
        let inString = false;
        for (let cursor = 0; cursor < code.length; cursor += 1) {
          if (code[cursor] !== '"') continue;
          const segment = code.slice(start, cursor);
          output += inString ? segment : segment.replace(pattern, alias.prefix);
          output += '"';
          inString = !inString;
          start = cursor + 1;
        }
        const tail = code.slice(start);
        output += inString ? tail : tail.replace(pattern, alias.prefix);
        code = output;
      }
      return `${code}${rawLine.slice(codeEnd)}`;
    };

    for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
      const rawLine = rawLines[lineIndex];
      const stripped = stripAmyInlineComment(rawLine).trim();
      const lexical = stripped.match(/^with\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
      if (lexical) {
        const name = lexical[2];
        if (aliases.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
          return { ok: false, log: `Duplicate with alias '${name}' at line ${lineIndex + 1}` };
        }
        const entry = { kind: "lexical", name, prefix: lexical[1] };
        aliases.push(entry);
        blockStack.push(entry);
        result.push("");
        continue;
      }
      if (/^with\b/i.test(stripped)) {
        blockStack.push({ kind: "runtime" });
        result.push(rewriteAliases(rawLine));
        continue;
      }
      if (/^end\s+with$/i.test(stripped)) {
        const entry = blockStack.pop();
        if (entry?.kind === "lexical") {
          aliases.pop();
          result.push("");
        } else {
          result.push(rewriteAliases(rawLine));
        }
        continue;
      }
      result.push(rewriteAliases(rawLine));
    }
    const unclosed = [...blockStack].reverse().find((entry) => entry.kind === "lexical");
    if (unclosed) return { ok: false, log: `with ${unclosed.name} is missing end with` };
    return { ok: true, lines: result };
  }

  function validateRecordAliasControlFlow(rawLines) {
    const blockStack = [];
    const labels = new Map();
    const transfers = [];
    let nextRuntimeBlockId = 1;
    const activeRuntimePath = () => blockStack.filter((entry) => entry.kind === "runtime").map((entry) => entry.id);
    const addTransfer = (target, line) => transfers.push({ target: target.toLowerCase(), line, path: activeRuntimePath() });

    for (let index = 0; index < rawLines.length; index += 1) {
      const stripped = stripAmyInlineComment(rawLines[index]).trim();
      if (!stripped) continue;
      if (/^end\s+with$/i.test(stripped)) {
        blockStack.pop();
        continue;
      }

      const label = stripped.match(/^(?:label\s+([A-Za-z_][A-Za-z0-9_]*):?|([A-Za-z_][A-Za-z0-9_]*):)$/i);
      const labelName = label?.[1] || label?.[2];
      if (labelName) labels.set(labelName.toLowerCase(), { line: index + 1, path: activeRuntimePath() });

      for (const match of stripped.matchAll(/\b(?:goto|gosub)\s+([A-Za-z_][A-Za-z0-9_]*)/gi)) {
        addTransfer(match[1], index + 1);
      }
      const indexedDispatch = stripped.match(/^on\s+.+?\s+go(?:to|sub)\s+(.+)$/i);
      if (indexedDispatch) {
        for (const target of indexedDispatch[1].split(",")) {
          const name = target.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)$/)?.[1];
          if (name) addTransfer(name, index + 1);
        }
      }

      if (/^with\b/i.test(stripped)) {
        const runtime = /^with(?:\s+each)?\s+[A-Za-z_][A-Za-z0-9_]*\s*\[/i.test(stripped);
        blockStack.push(runtime
          ? { kind: "runtime", id: nextRuntimeBlockId++, line: index + 1 }
          : { kind: "lexical" });
      }
    }

    for (const transfer of transfers) {
      const target = labels.get(transfer.target);
      if (!target || target.path.length === 0) continue;
      const entersInactiveAlias = target.path.some((id, index) => transfer.path[index] !== id);
      if (entersInactiveAlias) {
        return {
          ok: false,
          log: `Line ${transfer.line}: jump to '${transfer.target}' enters a record alias block before its pointer is initialized (target line ${target.line})`
        };
      }
    }
    return { ok: true };
  }
  function parseSceneDeclarations(rawLines) {
    const lines = [...rawLines];
    const scenes = [];
    const names = new Set();
    let overlayName = "";
    for (let index = 0; index < lines.length; index += 1) {
      const start = stripAmyInlineComment(lines[index]).trim().match(/^scene\s+([A-Za-z_][A-Za-z0-9_]*)\s+uses\s+([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (!start) continue;
      const name = start[1];
      if (names.has(name.toLowerCase())) return { ok: false, log: `Duplicate scene '${name}' at line ${index + 1}` };
      if (name.toLowerCase() !== start[3].toLowerCase()) return { ok: false, log: `Scene '${name}' must use the matching overlay part '${start[2]}.${name}' at line ${index + 1}` };
      if (overlayName && overlayName.toLowerCase() !== start[2].toLowerCase()) return { ok: false, log: "Amy scene v1 supports one overlay group per program." };
      overlayName = start[2];
      let enterRoutine = "";
      let frameRoutine = "";
      let end = index + 1;
      for (; end < lines.length; end += 1) {
        const text = stripAmyInlineComment(lines[end]).trim();
        if (!text) continue;
        if (/^end\s+scene$/i.test(text)) break;
        const enter = text.match(/^on\s+enter\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        const frame = text.match(/^on\s+frame\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        if (enter && !enterRoutine) enterRoutine = enter[1];
        else if (frame && !frameRoutine) frameRoutine = frame[1];
        else return { ok: false, log: `Invalid or duplicate scene binding at line ${end + 1}: ${text}` };
      }
      if (end >= lines.length) return { ok: false, log: `Scene '${name}' is missing 'end scene'.` };
      if (!enterRoutine || !frameRoutine) return { ok: false, log: `Scene '${name}' requires exactly one 'on enter' and one 'on frame' binding.` };
      names.add(name.toLowerCase());
      scenes.push({ name, overlayName, partName: start[3], enterRoutine, frameRoutine, value: scenes.length + 1, line: index + 1 });
      lines[index] = `const Scenes_${name} = ${scenes.length}`;
      for (let clear = index + 1; clear <= end; clear += 1) lines[clear] = "";
      index = end;
    }
    for (const scene of scenes) {
      for (const [role, routineName] of [["on enter", scene.enterRoutine], ["on frame", scene.frameRoutine]]) {
        const declaration = rawLines
          .map((raw) => stripAmyInlineComment(raw).trim())
          .map((text) => ({
            text,
            match: text.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(([^)]*)\))?\s*:?\s*$/i)
          }))
          .find((entry) => entry.match && entry.match[1].toLowerCase() === routineName.toLowerCase());
        if (!declaration) return { ok: false, log: `Scene '${scene.name}' ${role} target '${routineName}' must be a subroutine.` };
        if (declaration.match[2]?.trim()) return { ok: false, log: `Scene '${scene.name}' ${role} target '${routineName}' must not have parameters.` };
      }
    }
    return { ok: true, lines, scenes, overlayName };
  }

  function lowerStateMachines(rawLines, sceneInfo = null) {
    const result = [...rawLines];
    const machines = new Map();
    const overlayBindings = new Map();
    if (sceneInfo?.scenes?.length) {
      const entries = sceneInfo.scenes.map((scene) => ({
        name: scene.name,
        routine: scene.frameRoutine,
        constantName: `Scenes_${scene.name}`,
        value: scene.value
      }));
      const states = new Map(entries.map((entry) => [entry.name.toLowerCase(), entry]));
      const machine = { name: "Scenes", key: "scenes", states, entries, implicitScenes: true };
      machines.set("scenes", machine);
      overlayBindings.set(sceneInfo.overlayName.toLowerCase(), {
        overlayName: sceneInfo.overlayName,
        selectorName: "__AMY_ACTIVE_SCENE",
        machine,
        line: sceneInfo.scenes[0].line,
        internalSelector: true
      });
    }
    const subNames = new Set();
    let current = null;
    let routineDepth = 0;

    for (const rawLine of rawLines) {
      const stripped = stripAmyInlineComment(rawLine).trim();
      const declaration = stripped.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\([^)]*\)|\s*:)?\s*$/i);
      if (declaration) subNames.add(declaration[1].toLowerCase());
    }

    const replaceQualifiedStates = (rawLine) => {
      let output = "";
      let index = 0;
      let inString = false;
      while (index < rawLine.length) {
        const ch = rawLine[index];
        if (ch === '"') {
          inString = !inString;
          output += ch;
          index += 1;
          continue;
        }
        if (!inString && ch === "'") {
          output += rawLine.slice(index);
          break;
        }
        if (!inString && /[A-Za-z_]/.test(ch)) {
          const match = rawLine.slice(index).match(/^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)/);
          if (match) {
            const machine = machines.get(match[1].toLowerCase());
            if (machine) {
              const state = machine.states.get(match[2].toLowerCase());
              if (!state) {
                return { ok: false, log: `Unknown state '${match[1]}.${match[2]}'` };
              }
              output += state.constantName;
              index += match[0].length;
              continue;
            }
          }
        }
        output += ch;
        index += 1;
      }
      return { ok: true, line: output };
    };

    for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
      const rawLine = rawLines[lineIndex];
      const stripped = stripAmyInlineComment(rawLine).trim();
      if (!current && /^(?:sub|function)\b/i.test(stripped)) routineDepth += 1;
      if (!current && /^end\s+(?:sub|function)$/i.test(stripped)) routineDepth = Math.max(0, routineDepth - 1);

      if (!current) {
        const open = stripped.match(/^state\s+machine\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
        if (!open) continue;
        if (routineDepth !== 0) {
          return { ok: false, log: `state machine declarations must be global at line ${lineIndex + 1}` };
        }
        const name = open[1];
        const key = name.toLowerCase();
        if (machines.has(key)) {
          return { ok: false, log: `Duplicate state machine '${name}' at line ${lineIndex + 1}` };
        }
        current = { name, key, states: new Map(), entries: [], line: lineIndex + 1 };
        result[lineIndex] = "";
        continue;
      }

      if (/^end\s+state\s+machine$/i.test(stripped)) {
        if (!current.entries.length) {
          return { ok: false, log: `State machine '${current.name}' must declare at least one state` };
        }
        machines.set(current.key, current);
        current = null;
        result[lineIndex] = "";
        continue;
      }

      if (!stripped) {
        result[lineIndex] = "";
        continue;
      }
      const entry = stripped.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+calls\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (!entry) {
        return { ok: false, log: `Invalid state in machine '${current.name}' at line ${lineIndex + 1}: ${stripped}` };
      }
      const stateName = entry[1];
      const stateKey = stateName.toLowerCase();
      if (current.states.has(stateKey)) {
        return { ok: false, log: `Duplicate state '${stateName}' in machine '${current.name}' at line ${lineIndex + 1}` };
      }
      const state = {
        name: stateName,
        routine: entry[2],
        constantName: `${current.name}_${stateName}`,
        value: current.entries.length + 1
      };
      current.states.set(stateKey, state);
      current.entries.push(state);
      const indent = rawLine.slice(0, rawLine.search(/\S|$/));
      result[lineIndex] = `${indent}const ${state.constantName} = ${state.value}`;
    }

    if (current) {
      return { ok: false, log: `State machine '${current.name}' opened at line ${current.line} is missing end state machine` };
    }

    for (const machine of machines.values()) {
      for (const entry of machine.entries) {
        if (!subNames.has(entry.routine.toLowerCase())) {
          return { ok: false, log: `State '${machine.name}.${entry.name}' calls unknown subroutine '${entry.routine}'` };
        }
      }
    }
    for (const scene of sceneInfo?.scenes || []) {
      if (!subNames.has(scene.enterRoutine.toLowerCase())) {
        return { ok: false, log: `Scene '${scene.name}' calls unknown enter subroutine '${scene.enterRoutine}'` };
      }
    }

    for (let lineIndex = 0; lineIndex < result.length; lineIndex += 1) {
      const rawLine = result[lineIndex];
      const stripped = stripAmyInlineComment(rawLine).trim();
      const binding = stripped.match(/^bind\s+overlay\s+([A-Za-z_][A-Za-z0-9_]*)\s+to\s+([A-Za-z_][A-Za-z0-9_]*)\s+using\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (binding) {
        const overlayKey = binding[1].toLowerCase();
        const machine = machines.get(binding[3].toLowerCase());
        if (!machine) return { ok: false, log: `Unknown state machine '${binding[3]}' at line ${lineIndex + 1}` };
        if (overlayBindings.has(overlayKey)) return { ok: false, log: `Duplicate active-part binding for overlay '${binding[1]}' at line ${lineIndex + 1}` };
        overlayBindings.set(overlayKey, { overlayName: binding[1], selectorName: binding[2], machine, line: lineIndex + 1 });
        result[lineIndex] = "";
        continue;
      }
      const dispatch = stripped.match(/^dispatch\s+(.+?)\s+using\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (dispatch) {
        const machine = machines.get(dispatch[2].toLowerCase());
        if (!machine) {
          return { ok: false, log: `Unknown state machine '${dispatch[2]}' at line ${lineIndex + 1}` };
        }
        const indent = rawLine.slice(0, rawLine.search(/\S|$/));
        result[lineIndex] = `${indent}dispatch ${dispatch[1]} gosub ${machine.entries.map((entry) => entry.routine).join(", ")}`;
      }
      const replaced = replaceQualifiedStates(result[lineIndex]);
      if (!replaced.ok) return { ok: false, log: `${replaced.log} at line ${lineIndex + 1}` };
      result[lineIndex] = replaced.line;
    }

    return { ok: true, lines: result, machines, overlayBindings };
  }
  function pruneSourceUnreachableAfterRoutineTerminators(rawLines) {
    const result = [...rawLines];
    const topLevelGotoReferences = new Set();
    let currentRoutineStart = -1;

    const strippedLine = (index) => stripAmyInlineComment(rawLines[index]).trim();
    const routineStart = (line) => /^(?:sub|function)\b/i.test(line);
    const routineEnd = (line) => /^end\s+(?:sub|function)$/i.test(line);
    const labelOf = (line) => {
      const match = String(line || "").trim().match(/^([A-Za-z_][A-Za-z0-9_]*):$/);
      return match ? match[1].toLowerCase() : null;
    };
    const addGotoReferences = (set, line) => {
      for (const match of String(line || "").matchAll(/\bgoto\s+([A-Za-z_][A-Za-z0-9_]*)\b/gi)) {
        set.add(match[1].toLowerCase());
      }
      const indexed = String(line || "").match(/^on\s+.+?\s+goto\s+(.+)$/i);
      if (indexed) {
        for (const target of indexed[1].split(",")) {
          const name = target.trim();
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) set.add(name.toLowerCase());
        }
      }
    };

    for (let index = 0; index < rawLines.length; index += 1) {
      const line = strippedLine(index);
      if (!line) continue;
      if (routineStart(line)) {
        currentRoutineStart = index;
        continue;
      }
      if (currentRoutineStart < 0) {
        addGotoReferences(topLevelGotoReferences, line);
        continue;
      }
      if (routineEnd(line)) currentRoutineStart = -1;
    }

    let inRoutine = false;
    let routineKey = -1;
    let dead = false;
    let blockDepth = 0;
    let reachableRoutineGotoReferences = new Set();
    const isRootTerminator = (line) => /^(?:return(?:\s+.+)?|goto\s+[A-Za-z_][A-Za-z0-9_]*|loop\s+forever)$/i.test(line);
    const closesBlock = (line) => /^(?:end\s*if|endif|next\b|loop\b|end\s*select|endselect|end\s+with)$/i.test(line);
    const topLevelDirective = (line) => /^(?:asm(?:\s+relax)?\s*\{|include\s+asm\s+"|include\s+"|asset\b|data\b|const\b|enum\b|record\b|type\b|global\b)/i.test(line);
    const opensBlock = (line) => {
      if (/^if\b/i.test(line)) return /\bthen\s*$/i.test(line) && !/\bgoto\b/i.test(line);
      return /^(?:while\b|for\b|do\b|select\s+case\b|with\b)/i.test(line);
    };

    for (let index = 0; index < rawLines.length; index += 1) {
      const line = strippedLine(index);
      if (!line) continue;

      if (routineStart(line)) {
        inRoutine = true;
        routineKey = index;
        reachableRoutineGotoReferences = new Set();
        dead = false;
        blockDepth = 0;
        continue;
      }

      if (!inRoutine) continue;

      if (routineEnd(line)) {
        inRoutine = false;
        routineKey = -1;
        dead = false;
        blockDepth = 0;
        continue;
      }

      if (dead) {
        // A function may use an unconditional GOTO as its main loop and keep
        // an unreachable return value afterward to declare its fallback exit.
        // Preserve that structural return even though ordinary dead statements
        // after the jump are removed; function validation still requires it.
        if (/^return\s+.+$/i.test(line) && /^function\b/i.test(strippedLine(routineKey))) {
          inRoutine = false;
          routineKey = -1;
          dead = false;
          blockDepth = 0;
          continue;
        }
        if (topLevelDirective(line)) {
          inRoutine = false;
          routineKey = -1;
          dead = false;
          blockDepth = 0;
          continue;
        }
        const label = labelOf(line);
        if (label && (reachableRoutineGotoReferences.has(label) || topLevelGotoReferences.has(label))) {
          dead = false;
        } else {
          result[index] = /^debug\s+source\s+marker\s+\d+$/i.test(line) ? "debug source marker 0" : "";
          continue;
        }
      }

      addGotoReferences(reachableRoutineGotoReferences, line);
      if (closesBlock(line)) blockDepth = Math.max(0, blockDepth - 1);
      if (blockDepth === 0 && isRootTerminator(line)) {
        // A top-level value return is both the terminator and the implicit end
        // of an Amy function. Following lines are mainline, not dead function code.
        if (/^return\s+.+$/i.test(line)
          && /^function\b/i.test(strippedLine(routineKey))) {
          inRoutine = false;
          routineKey = -1;
          dead = false;
          blockDepth = 0;
          continue;
        }
        dead = true;
        continue;
      }
      if (opensBlock(line)) blockDepth += 1;
    }

    return result;
  }
  function validateFunctionGotoBoundaries(rawLines) {
    let functionName = "";
    let functionLine = -1;
    let blockDepth = 0;
    const labels = new Set();
    const forwardGotos = new Map();
    const strippedLine = (index) => stripAmyInlineComment(rawLines[index]).trim();
    const closesBlock = (line) => /^(?:end\s*if|endif|next\b|loop\b|end\s*select|endselect|end\s+with)$/i.test(line);
    const opensBlock = (line) => {
      if (/^if\b/i.test(line)) return /\bthen\s*$/i.test(line) && !/\bgoto\b/i.test(line);
      return /^(?:while\b|for\b|do\b|select\s+case\b|with\b)/i.test(line);
    };
    const reset = () => {
      functionName = "";
      functionLine = -1;
      blockDepth = 0;
      labels.clear();
      forwardGotos.clear();
    };

    for (let index = 0; index < rawLines.length; index += 1) {
      const line = strippedLine(index);
      if (!line) continue;
      const functionStart = line.match(/^function\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (functionStart) {
        reset();
        functionName = functionStart[1];
        functionLine = index;
        continue;
      }
      if (!functionName) continue;
      if (/^sub\b|^function\b/i.test(line)) {
        reset();
        continue;
      }

      const label = line.match(/^([A-Za-z_][A-Za-z0-9_]*):$/);
      if (label) labels.add(label[1].toLowerCase());
      for (const match of line.matchAll(/\bgoto\s+([A-Za-z_][A-Za-z0-9_]*)\b/gi)) {
        const target = match[1].toLowerCase();
        if (!labels.has(target) && !forwardGotos.has(target)) forwardGotos.set(target, index);
      }

      if (closesBlock(line)) blockDepth = Math.max(0, blockDepth - 1);
      if (blockDepth === 0 && /^return\s+.+$/i.test(line)) {
        for (const target of forwardGotos.keys()) {
          if (!labels.has(target)) {
            const gotoLine = forwardGotos.get(target) + 1;
            return {
              ok: false,
              log: `Function '${functionName}' on line ${functionLine + 1} jumps to label '${target}' after its closing return (goto on line ${gotoLine}). Move the label before the final return or rewrite the exits with if/else.`
            };
          }
        }
        reset();
        continue;
      }
      if (opensBlock(line)) blockDepth += 1;
    }
    return { ok: true };
  }
  function collectEarlyNumericConstants(rawLines) {
    const expressions = new Map();
    for (const rawLine of rawLines) {
      const declaration = stripAmyInlineComment(rawLine).trim().match(/^const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i);
      if (!declaration) continue;
      expressions.set(declaration[1].toLowerCase(), declaration[2].trim());
    }
    const constants = new Map();
    const resolve = (expression, seen = new Set()) => {
      const normalized = normalizeExpression(String(expression || "").trim());
      if (!normalized || !isSafeExpression(normalized) || normalized.includes("[") || normalized.includes('"')) return null;
      const direct = parseNumericLiteral(normalized);
      if (direct !== null) return Number.isInteger(direct) ? direct : null;
      let expanded = normalized;
      const identifiers = normalized.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
      for (const identifier of identifiers) {
        const key = identifier.toLowerCase();
        if (!expressions.has(key) || seen.has(key)) return null;
        const nestedSeen = new Set(seen);
        nestedSeen.add(key);
        const value = resolve(expressions.get(key), nestedSeen);
        if (!Number.isInteger(value)) return null;
        const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        expanded = expanded.replace(new RegExp(`\\b${escaped}\\b`, "gi"), String(value));
      }
      if (!isSafeExpression(expanded) || /[A-Za-z_\[\]"]/.test(expanded)) return null;
      try {
        const value = Function(`"use strict"; return (${expanded.replace(/\$([0-9A-Fa-f]+)/g, "0x$1")});`)();
        return Number.isFinite(value) && Number.isInteger(value) ? value : null;
      } catch {
        return null;
      }
    };
    for (const [name, expression] of expressions) {
      const value = resolve(expression, new Set([name]));
      if (Number.isInteger(value)) constants.set(name, value);
    }
    return constants;
  }

  function resolveEarlyNumericConstant(token, constants) {
    const normalized = String(token || "").trim();
    if (/^\d+$/.test(normalized)) return Number(normalized);
    if (/^\$[0-9A-F]+$/i.test(normalized)) return Number.parseInt(normalized.slice(1), 16);
    return constants.get(normalized.toLowerCase()) ?? null;
  }

  function lowerForEachLoops(rawLines) {
    const arrayLengths = new Map();
    const localArrayLengths = new Map();
    const recordArrayFields = new Map();
    const overlayParts = [];
    const constants = collectEarlyNumericConstants(rawLines);
    const usedNames = new Set(rawLines.flatMap((rawLine) => String(rawLine).match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).map((name) => name.toLowerCase()));
    let hiddenIndexSerial = 0;
    const makeHiddenIndexName = () => {
      let name;
      do name = `_EachIndex${++hiddenIndexSerial}`;
      while (usedNames.has(name.toLowerCase()));
      usedNames.add(name.toLowerCase());
      return name;
    };
    const dimensionToken = "(?:\\d+|\\$[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*)";
    let currentRoutine = null;
    let currentRecord = null;
    let currentOverlay = null;
    for (const rawLine of rawLines) {
      const line = stripAmyInlineComment(rawLine).trim();
      const routineStart = line.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (routineStart) {
        currentRoutine = routineStart[1].toLowerCase();
        if (!localArrayLengths.has(currentRoutine)) localArrayLengths.set(currentRoutine, new Map());
        continue;
      }
      if (/^end\s+(?:sub|function)$/i.test(line)) { currentRoutine = null; continue; }
      if (currentRoutine) {
        const localDeclaration = line.match(new RegExp(`^(?:(?:ram|dim|local)\\s+)?([A-Za-z_][A-Za-z0-9_]*)\\s+(.+)$`, "i"));
        const localPrimitive = localDeclaration && /^(?:u8|i8|byte|bool|boolean|u16|i16|word|fixed|ufixed|fx16|ufx16|u32|i32)$/i.test(localDeclaration[1]);
        const localRecord = localDeclaration && recordArrayFields.has(localDeclaration[1].toLowerCase());
        if (localDeclaration && (localPrimitive || localRecord)) {
          const declarations = localDeclaration[2].split(",");
          for (const rawDeclaration of declarations) {
            const localArray = rawDeclaration.trim().match(new RegExp(`^([A-Za-z_][A-Za-z0-9_]*)\\s*\\[\\s*(${dimensionToken})\\s*\\]`, "i"));
            if (!localArray) continue;
            localArrayLengths.get(currentRoutine).set(localArray[1].toLowerCase(), {
              length: resolveEarlyNumericConstant(localArray[2], constants),
              recordLike: !!localRecord
            });
          }
        }
        continue;
      }
      const recordStart = line.match(/^record\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
      if (recordStart) {
        currentRecord = recordStart[1];
        recordArrayFields.set(currentRecord.toLowerCase(), new Map());
        continue;
      }
      if (/^end\s+record$/i.test(line)) { currentRecord = null; continue; }
      if (currentRecord) {
        const field = line.match(new RegExp(`^([A-Za-z_][A-Za-z0-9_]*)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\[\\s*(${dimensionToken})\\s*\\]`, "i"));
        if (field) {
          const primitive = /^(?:u8|i8|byte|bool|boolean|u16|i16|word|fixed|ufixed|fx16|ufx16|u32|i32|fp5)$/i.test(field[1]);
          const length = resolveEarlyNumericConstant(field[3], constants);
          recordArrayFields.get(currentRecord.toLowerCase()).set(field[2].toLowerCase(), {
            name: field[2],
            length,
            recordLike: !primitive
          });
        }
        continue;
      }
      const overlayStart = line.match(/^overlay\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
      if (overlayStart) { currentOverlay = overlayStart[1]; continue; }
      if (/^end\s+overlay$/i.test(line)) { currentOverlay = null; continue; }
      if (currentOverlay) {
        const part = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        if (part) overlayParts.push({ overlay: currentOverlay, part: part[1], recordType: part[2] });
        continue;
      }
      const declaration = line.match(new RegExp(`^([A-Za-z_][A-Za-z0-9_]*)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\[\\s*(${dimensionToken})\\s*\\]`, "i"));
      if (declaration) {
        const primitive = /^(?:u8|i8|byte|bool|boolean|u16|i16|word|fixed|ufixed|fx16|ufx16|u32|i32|fp5)$/i.test(declaration[1]);
        const recordLike = recordArrayFields.has(declaration[1].toLowerCase());
        if (primitive || recordLike) {
          arrayLengths.set(declaration[2].toLowerCase(), {
            length: resolveEarlyNumericConstant(declaration[3], constants),
            recordLike
          });
        }
      }
    }
    for (const part of overlayParts) {
      const fields = recordArrayFields.get(part.recordType.toLowerCase());
      if (!fields) continue;
      for (const field of fields.values()) {
        const qualifiedName = `${part.overlay}.${part.part}.${field.name}`;
        arrayLengths.set(qualifiedName.toLowerCase(), { ...field, qualified: true });
      }
    }

    const replaceIdentifier = (rawLine, name, replacement) => {
      let result = "";
      let index = 0;
      let inString = false;
      while (index < rawLine.length) {
        const ch = rawLine[index];
        if (ch === '"') { inString = !inString; result += ch; index += 1; continue; }
        if (!inString && ch === "'") { result += rawLine.slice(index); break; }
        if (!inString && /[A-Za-z_]/.test(ch)) {
          let end = index + 1;
          while (end < rawLine.length && /[A-Za-z0-9_]/.test(rawLine[end])) end += 1;
          const token = rawLine.slice(index, end);
          result += token.toLowerCase() === name.toLowerCase() ? replacement : token;
          index = end;
          continue;
        }
        result += ch;
        index += 1;
      }
      return result;
    };

    const result = [];
    const hoistedGlobals = [];
    const aliasStack = [];
    const controlStack = [];
    let activeRoutine = null;
    const lowerAliases = (rawLine) => {
      let loweredLine = rawLine;
      for (let aliasIndex = aliasStack.length - 1; aliasIndex >= 0; aliasIndex -= 1) {
        const alias = aliasStack[aliasIndex];
        if (!alias.native) loweredLine = replaceIdentifier(loweredLine, alias.elementName, `${alias.arrayName}[${alias.indexName}]`);
      }
      return loweredLine;
    };
    for (const rawLine of rawLines) {
      const stripped = stripAmyInlineComment(rawLine).trim();
      const routineStart = stripped.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (routineStart) activeRoutine = routineStart[1].toLowerCase();
      else if (/^end\s+(?:sub|function)$/i.test(stripped)) activeRoutine = null;
      const open = stripped.match(/^for\s+each\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*,\s*([A-Za-z_][A-Za-z0-9_]*))?\s+in\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*:?$/i);
      if (open) {
        const elementName = open[1];
        const arrayName = open[3];
        const arrayEntry = localArrayLengths.get(activeRoutine)?.get(arrayName.toLowerCase())
          || arrayLengths.get(arrayName.toLowerCase());
        const length = arrayEntry?.length;
        if (!Number.isInteger(length) || length < 1) {
          return { ok: false, log: `for each requires a fixed array with a compile-time constant nonzero length: ${stripped}` };
        }
        const indexName = open[2] || makeHiddenIndexName();
        const indent = rawLine.slice(0, rawLine.search(/\S|$/));
        // In the main program (no sub) a declaration after the first
        // statement is refused, so the hidden index is declared with the
        // other globals at the top instead.
        if (!open[2]) {
          if (activeRoutine) result.push(`${indent}u8 ${indexName} = 0`);
          else hoistedGlobals.push(`u8 ${indexName} = 0`);
        }
        const nativeAlias = arrayEntry.recordLike && !arrayEntry.qualified;
        let primitiveMarkerIndex = null;
        if (nativeAlias) {
          result.push(`${indent}__amy_record_iterator ${arrayName}, ${indexName}, ${elementName}`);
        } else if (!arrayEntry.qualified) {
          primitiveMarkerIndex = result.length;
          result.push(`${indent}__amy_array_iterator ${arrayName}, ${indexName}`);
        }
        result.push(`${indent}for ${indexName} = 0 to ${length - 1}`);
        if (nativeAlias) {
          result.push(`${indent}  with each ${arrayName}[${indexName}] as ${elementName}`);
        }
        const alias = { elementName, indexName, arrayName, native: nativeAlias, primitiveMarkerIndex };
        aliasStack.push(alias);
        controlStack.push({ kind: "each", alias });
        continue;
      }
      const close = stripped.match(/^next(?:\s+([A-Za-z_][A-Za-z0-9_]*))?$/i);
      if (close && controlStack.length) {
        const control = controlStack.pop();
        if (control.kind === "each") {
          const current = aliasStack.pop();
          const requested = close[1];
          if (requested && requested.toLowerCase() !== current.elementName.toLowerCase() && requested.toLowerCase() !== current.indexName.toLowerCase()) {
            return { ok: false, log: `next ${requested} does not match for each ${current.elementName}` };
          }
          const indent = rawLine.slice(0, rawLine.search(/\S|$/));
          if (current.native) result.push(`${indent}  end with`);
          result.push(`${indent}next ${current.indexName}`);
          if (!current.native) {
            const escapedIndex = current.indexName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const writesIndex = current.primitiveMarkerIndex !== null && result
              .slice(current.primitiveMarkerIndex + 1)
              .some((candidateLine) => {
                const candidate = stripAmyInlineComment(candidateLine).trim();
                return new RegExp(`^${escapedIndex}\\s*(?:=|\\+=|-=|\\*=|\\/=|&=|\\|=|\\^=)`, "i").test(candidate)
                  || new RegExp(`\\bthen\\s+${escapedIndex}\\s*(?:=|\\+=|-=|\\*=|\\/=|&=|\\|=|\\^=)`, "i").test(candidate)
                  || new RegExp(`^(?:inc|dec|increment|decrement|set|add|subtract|multiply|divide|toggle)\\s+${escapedIndex}\\b`, "i").test(candidate);
              });
            if (writesIndex) result[current.primitiveMarkerIndex] = "";
            else result.push(`${indent}__amy_end_array_iterator`);
          }
        } else {
          result.push(lowerAliases(rawLine));
        }
        continue;
      }
      const loweredLine = lowerAliases(rawLine);
      result.push(loweredLine);
      if (/^for\s+(?!each\b)/i.test(stripped)) controlStack.push({ kind: "counted" });
    }
    if (aliasStack.length) return { ok: false, log: `for each ${aliasStack[aliasStack.length - 1].elementName} is missing next` };
    if (hoistedGlobals.length) {
      // After the header lines (project, memory, cartridge...), which must
      // stay first.
      let insertAt = 0;
      for (let index = 0; index < result.length; index += 1) {
        const text = stripAmyInlineComment(result[index]).trim();
        if (!text) continue;
        if (/^(?:project|memory|cartridge|target|platform)\b/i.test(text)) { insertAt = index + 1; continue; }
        break;
      }
      result.splice(insertAt, 0, ...hoistedGlobals);
    }
    return { ok: true, lines: result };
  }
  function lowerTwoDimensionalArrays(rawLines) {
    const arrays = new Map();
    const localArrays = new Map();
    const recordArrays = new Map();
    if (buildContext?.capabilities?.includes("eos")) {
      recordArrays.set("eosfile", new Map());
      recordArrays.set("eosdirectoryentry", new Map());
      recordArrays.set("eosdirectory", new Map());
    }
    const constants = collectEarlyNumericConstants(rawLines);
    const dimensionToken = "(?:\\d+|\\$[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*)";
    const declarationPattern = new RegExp(`^(\\s*)(u8|i8|byte|bool|boolean|u16|i16|word|fixed|ufixed|fx16|ufx16|u32|i32|fp5)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\[\\s*(${dimensionToken})\\s*,\\s*(${dimensionToken})\\s*\\](.*)$`, "i");
    const resolveDimension = (token, lineIndex) => {
      const value = resolveEarlyNumericConstant(token, constants);
      if (value === null) throw new Error(`Unknown 2D array dimension constant '${token}' at line ${lineIndex + 1}`);
      return value;
    };
    let currentRecord = null;
    let currentOverlay = false;
    let currentRoutine = null;
    let loweringAsm = false;
    const declarationsLowered = rawLines.map((rawLine, lineIndex) => {
      const code = stripAmyInlineComment(rawLine);
      const stripped = code.trim();
      if (loweringAsm) {
        if (stripped === "}") loweringAsm = false;
        return rawLine;
      }
      if (/^asm(?:\s+relax)?\s*\{$/i.test(stripped)) {
        loweringAsm = true;
        return rawLine;
      }
      const unsupportedDimensions = stripped.match(/^(?:(?:ram|dim|local)\s+)?[A-Za-z_][A-Za-z0-9_]*\s+[A-Za-z_][A-Za-z0-9_]*\s*\[([^\]]*)\]/i);
      if (unsupportedDimensions && unsupportedDimensions[1].split(",").length > 2) {
        throw new Error(`Amy supports one- and two-dimensional arrays; '${stripped}' has more than two dimensions at line ${lineIndex + 1}`);
      }
      const recordStart = stripped.match(/^record\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
      if (recordStart) {
        currentRecord = recordStart[1].toLowerCase();
        recordArrays.set(currentRecord, new Map());
      }
      if (/^overlay\b/i.test(stripped)) currentOverlay = true;
      const routineStart = stripped.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (routineStart) currentRoutine = routineStart[1].toLowerCase();
      const declaration = code.match(declarationPattern);
      if (declaration) {
        const rows = resolveDimension(declaration[4], lineIndex);
        const columns = resolveDimension(declaration[5], lineIndex);
        const length = rows * columns;
        if (rows < 1 || columns < 1 || length > 255) {
          throw new Error(`2D array '${declaration[3]}' dimensions must contain 1..255 elements at line ${lineIndex + 1}`);
        }
        const key = declaration[3].toLowerCase();
        if (currentOverlay) {
          throw new Error(`2D arrays must be fields of an overlay part record at line ${lineIndex + 1}`);
        }
        if (currentRecord) {
          const fields = recordArrays.get(currentRecord);
          if (fields.has(key)) throw new Error(`Duplicate 2D record field declaration '${declaration[3]}' at line ${lineIndex + 1}`);
          fields.set(key, { name: declaration[3], rows, columns });
          const comment = rawLine.slice(code.length);
          return `${declaration[1]}${declaration[2]} ${declaration[3]}[${length}]${declaration[6]}${comment}`;
        }
        const scopeArrays = currentRoutine
          ? (localArrays.get(currentRoutine) || (localArrays.set(currentRoutine, new Map()), localArrays.get(currentRoutine)))
          : arrays;
        if (scopeArrays.has(key)) throw new Error(`Duplicate 2D array declaration '${declaration[3]}' at line ${lineIndex + 1}`);
        scopeArrays.set(key, { name: declaration[3], rows, columns });
        const comment = rawLine.slice(code.length);
        return `${declaration[1]}${declaration[2]} ${declaration[3]}[${length}]${declaration[6]}${comment}`;
      }
      if (/^end\s+record$/i.test(stripped)) currentRecord = null;
      if (/^end\s+overlay$/i.test(stripped)) currentOverlay = false;
      if (/^end\s+(?:sub|function)$/i.test(stripped)) currentRoutine = null;
      return rawLine;
    });

    const recordBindings = new Map();
    const localRecordBindings = new Map();
    const overlayBindings = new Map();
    let scanRecord = false;
    let scanOverlay = null;
    let scanRoutine = null;
    let scanAsm = false;
    for (const rawLine of declarationsLowered) {
      const stripped = stripAmyInlineComment(rawLine).trim();
      if (scanAsm) {
        if (stripped === "}") scanAsm = false;
        continue;
      }
      if (/^asm(?:\s+relax)?\s*\{$/i.test(stripped)) {
        scanAsm = true;
        continue;
      }
      if (/^record\b/i.test(stripped)) { scanRecord = true; continue; }
      if (/^end\s+record$/i.test(stripped)) { scanRecord = false; continue; }
      const overlayStart = stripped.match(/^overlay\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
      if (overlayStart) { scanOverlay = overlayStart[1]; continue; }
      if (/^end\s+overlay$/i.test(stripped)) { scanOverlay = null; continue; }
      const routineStart = stripped.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\((.*)\))?/i);
      if (routineStart) {
        scanRoutine = routineStart[1].toLowerCase();
        const bindings = new Map();
        localRecordBindings.set(scanRoutine, bindings);
        for (const parameter of String(routineStart[2] || "").split(",")) {
          const match = parameter.trim().match(/^(?:ref\s+)?([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
          if (match && recordArrays.has(match[1].toLowerCase())) bindings.set(match[2].toLowerCase(), match[1].toLowerCase());
        }
        continue;
      }
      if (/^end\s+(?:sub|function)$/i.test(stripped)) { scanRoutine = null; continue; }
      if (scanRecord) continue;
      if (scanRoutine) {
        const local = stripped.match(/^(?:(?:ram|dim|local)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\[[^\]]+\])?/i);
        if (local && recordArrays.has(local[1].toLowerCase())) {
          localRecordBindings.get(scanRoutine).set(local[2].toLowerCase(), local[1].toLowerCase());
        }
        continue;
      }
      if (scanOverlay) {
        const part = stripped.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        if (part) overlayBindings.set(`${scanOverlay}.${part[1]}`.toLowerCase(), part[2].toLowerCase());
        continue;
      }
      const binding = stripped.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\[[^\]]+\])?/i);
      if (binding && recordArrays.has(binding[1].toLowerCase())) {
        recordBindings.set(binding[2].toLowerCase(), binding[1].toLowerCase());
      }
    }

    const splitIndexes = (content) => {
      let depth = 0;
      let comma = -1;
      for (let index = 0; index < content.length; index += 1) {
        const ch = content[index];
        if (ch === "(" || ch === "[") depth += 1;
        else if (ch === ")" || ch === "]") depth -= 1;
        else if (ch === "," && depth === 0) {
          if (comma >= 0) return null;
          comma = index;
        }
      }
      if (comma < 0) return null;
      const row = content.slice(0, comma).trim();
      const column = content.slice(comma + 1).trim();
      return row && column ? { row, column } : null;
    };
    const constantIndex = (text) => {
      const token = String(text).trim();
      if (/^-?\d+$/.test(token)) return Number(token);
      if (/^\$[0-9A-F]+$/i.test(token)) return Number.parseInt(token.slice(1), 16);
      return null;
    };
    const commentIndex = (line) => {
      let inString = false;
      for (let index = 0; index < line.length; index += 1) {
        if (line[index] === '"') inString = !inString;
        else if (line[index] === "'" && !inString) return index;
      }
      return -1;
    };
    const rewriteLine = (rawLine, lineIndex, routineName) => {
      const commentAt = commentIndex(rawLine);
      const code = commentAt >= 0 ? rawLine.slice(0, commentAt) : rawLine;
      const comment = commentAt >= 0 ? rawLine.slice(commentAt) : "";
      const rewriteQualified = (segment) => segment.replace(/\b([A-Za-z_][A-Za-z0-9_]*)(\s*\[[^,\]]+\])?((?:\.[A-Za-z_][A-Za-z0-9_]*)+)\s*\[([^\]]+)\]/g,
        (whole, baseName, baseIndex, pathText, indexText) => {
          const path = pathText.slice(1).split(".");
          let recordType = localRecordBindings.get(routineName)?.get(baseName.toLowerCase())
            || recordBindings.get(baseName.toLowerCase());
          let fieldName = null;
          if (path.length === 1 && recordType) {
            fieldName = path[0];
          } else if (path.length === 2 && !baseIndex) {
            recordType = overlayBindings.get(`${baseName}.${path[0]}`.toLowerCase());
            fieldName = path[1];
          }
          const dimensions = recordArrays.get(recordType)?.get(fieldName?.toLowerCase());
          const indexes = dimensions ? splitIndexes(indexText) : null;
          if (!dimensions || !indexes) return whole;
          const row = constantIndex(indexes.row);
          const column = constantIndex(indexes.column);
          if ((row !== null && (row < 0 || row >= dimensions.rows))
              || (column !== null && (column < 0 || column >= dimensions.columns))) {
            throw new Error(`2D access '${whole.trim()}' is outside ${dimensions.rows}x${dimensions.columns} at line ${lineIndex + 1}`);
          }
          return `${baseName}${baseIndex || ""}${pathText}[(((${indexes.row}) * ${dimensions.columns}) + (${indexes.column}))]`;
        });
      const qualified = code.split(/("[^"]*")/).map((segment, index) => index % 2 ? segment : rewriteQualified(segment)).join("");
      let result = "";
      let cursor = 0;
      let inString = false;
      while (cursor < qualified.length) {
        const ch = qualified[cursor];
        if (ch === '"') { inString = !inString; result += ch; cursor += 1; continue; }
        if (!inString && /[A-Za-z_]/.test(ch)) {
          let nameEnd = cursor + 1;
          while (nameEnd < qualified.length && /[A-Za-z0-9_]/.test(qualified[nameEnd])) nameEnd += 1;
          const name = qualified.slice(cursor, nameEnd);
          let bracket = nameEnd;
          while (/\s/.test(qualified[bracket] || "")) bracket += 1;
          if (qualified[bracket] === "[") {
            let depth = 1;
            let end = bracket + 1;
            for (; end < qualified.length && depth; end += 1) {
              if (qualified[end] === "[") depth += 1;
              else if (qualified[end] === "]") depth -= 1;
            }
            if (depth !== 0) throw new Error(`Unclosed array index at line ${lineIndex + 1}`);
            const content = qualified.slice(bracket + 1, end - 1);
            const indexes = splitIndexes(content);
            if (indexes) {
              const array = localArrays.get(routineName)?.get(name.toLowerCase()) || arrays.get(name.toLowerCase());
              if (!array) throw new Error(`2D access '${name}[...]' has no matching 2D array declaration at line ${lineIndex + 1}`);
              const row = constantIndex(indexes.row);
              const column = constantIndex(indexes.column);
              if ((row !== null && (row < 0 || row >= array.rows))
                  || (column !== null && (column < 0 || column >= array.columns))) {
                throw new Error(`2D access '${name}[${indexes.row},${indexes.column}]' is outside ${array.rows}x${array.columns} at line ${lineIndex + 1}`);
              }
              result += `${name}[(((${indexes.row}) * ${array.columns}) + (${indexes.column}))]`;
              cursor = end;
              continue;
            }
          }
          result += name;
          cursor = nameEnd;
          continue;
        }
        result += ch;
        cursor += 1;
      }
      return result + comment;
    };
    let rewriteRoutine = null;
    let rewriteAsm = false;
    const lines = declarationsLowered.map((rawLine, lineIndex) => {
      const stripped = stripAmyInlineComment(rawLine).trim();
      if (rewriteAsm) {
        if (stripped === "}") rewriteAsm = false;
        return rawLine;
      }
      if (/^asm(?:\s+relax)?\s*\{$/i.test(stripped)) {
        rewriteAsm = true;
        return rawLine;
      }
      const routineStart = stripped.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (routineStart) rewriteRoutine = routineStart[1].toLowerCase();
      const lowered = rewriteLine(rawLine, lineIndex, rewriteRoutine);
      if (/^end\s+(?:sub|function)$/i.test(stripped)) rewriteRoutine = null;
      return lowered;
    });
    return { ok: true, lines, arrays, localArrays };
  }
  function lowerMetaspriteData(sourceLines) {
    const definitions = new Map();
    const lowered = [];
    let active = null;
    for (const rawLine of sourceLines) {
      const line = stripAmyInlineComment(rawLine).trim();
      if (!active) {
        const start = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+metasprite\s+layers\s+(.+)$/i);
        if (!start) {
          lowered.push(rawLine);
          continue;
        }
        const layers = Number(resolveEarlyNumericConstant(start[2], collectEarlyNumericConstants(sourceLines)));
        if (!Number.isInteger(layers) || layers < 1 || layers > 4) {
          throw new Error(`Metasprite ${start[1]} requires a constant layer count from 1 to 4.`);
        }
        active = { name: start[1], layers, frames: 0 };
        lowered.push(`data ${start[1]} bytes`);
        continue;
      }
      if (/^end\s+data$/i.test(line)) {
        if (!active.frames) throw new Error(`Metasprite ${active.name} must contain at least one frame.`);
        definitions.set(active.name.toLowerCase(), { ...active });
        lowered.push("end data");
        active = null;
        continue;
      }
      if (!line || line.startsWith("'") || line.startsWith(";")) {
        lowered.push(rawLine);
        continue;
      }
      const frame = line.match(/^frame\s+(.+)$/i);
      if (!frame) throw new Error(`Metasprite ${active.name} expects 'frame pattern,color, ...' or 'end data'.`);
      const values = frame[1].split(",").map((value) => value.trim()).filter(Boolean);
      if (values.length !== active.layers * 2) {
        throw new Error(`Metasprite ${active.name} frame ${active.frames} requires ${active.layers} pattern/color pairs.`);
      }
      active.frames += 1;
      lowered.push(`  ${values.join(",")}`);
    }
    if (active) throw new Error(`Metasprite ${active.name} is missing 'end data'.`);
    return { lines: lowered, definitions };
  }

  function lowerMetaspriteAnimations(sourceLines, metaspriteDefinitions) {
    const definitions = new Map();
    const constants = collectEarlyNumericConstants(sourceLines);
    const lowered = [];
    let declarationsClosed = false;

    for (const rawLine of sourceLines) {
      const line = stripAmyInlineComment(rawLine).trim();
      if (/^(?:sub|function)\b/i.test(line)) declarationsClosed = true;
      const declaration = line.match(/^animation\s+([A-Za-z_][A-Za-z0-9_]*)\s+using\s+([A-Za-z_][A-Za-z0-9_]*)\s+every\s+(.+?)\s+updates?$/i);
      if (declaration) {
        const name = declaration[1];
        if (declarationsClosed) throw new Error(`Animation ${name} must be declared at top level before routines.`);
        const key = name.toLowerCase();
        const metasprite = metaspriteDefinitions.get(declaration[2].toLowerCase());
        if (!metasprite) throw new Error(`Animation ${name} uses unknown metasprite data '${declaration[2]}'.`);
        if (definitions.has(key)) throw new Error(`Duplicate animation '${name}'.`);
        const interval = Number(resolveEarlyNumericConstant(declaration[3], constants));
        if (!Number.isInteger(interval) || interval < 1 || interval > 255) {
          throw new Error(`Animation ${name} requires a constant update interval from 1 to 255.`);
        }
        const tickName = `__amy_animation_${name}_tick`;
        const frameName = `__amy_animation_${name}_frame`;
        definitions.set(key, { name, metasprite, interval, tickName, frameName });
        lowered.push(`u8 ${tickName} = 0`, `u8 ${frameName} = 0`);
        continue;
      }

      const update = line.match(/^update\s+animation\s+([A-Za-z_][A-Za-z0-9_]*)\s+to\s+(.+?)\s*,\s*(.+?)\s+using\s+sprite\s+(.+)$/i);
      if (update) {
        const animation = definitions.get(update[1].toLowerCase());
        if (!animation) throw new Error(`Unknown animation '${update[1]}'. Declare it before its first update.`);
        lowered.push(
          `${animation.tickName} += 1`,
          `if ${animation.tickName} = ${animation.interval} then`,
          `  ${animation.tickName} = 0`,
          `  ${animation.frameName} += 1`,
          `  if ${animation.frameName} = ${animation.metasprite.frames} then ${animation.frameName} = 0`,
          "end if",
          `set metasprite ${animation.metasprite.name} frame ${animation.frameName} to ${update[2]},${update[3]} using sprite ${update[4]}`
        );
        continue;
      }

      lowered.push(rawLine);
    }
    return { lines: lowered, definitions };
  }

  // Game objects: one logical actor made of a NAME-table tile frame and/or
  // hardware sprite layers. This is a source-to-source lowering onto existing
  // statements (`put ... frame size`, `fill ... count`, `set sprite`,
  // `hide sprite`), so it adds no runtime routine and no RAM.
  function lowerGameObjects(sourceLines) {
    const definitions = new Map();
    const constants = collectEarlyNumericConstants(sourceLines);
    const lowered = [];
    let active = null;
    const constantOf = (token) => {
      const text = String(token || "").trim();
      if (/^-\s*\d+$/.test(text)) return -Number(text.replace(/^-\s*/, ""));
      const value = resolveEarlyNumericConstant(text, constants);
      return Number.isInteger(value) ? value : null;
    };
    const splitList = (text) => String(text || "").split(",").map((value) => value.trim()).filter(Boolean);
    const emitDefinition = (object) => {
      const prefix = `__amy_object_${object.name}`;
      if (object.width) {
        object.frames.forEach((frame, index) => lowered.push(`data ${prefix}_t${index} bytes ${frame.tiles.join(",")}`));
        if (object.frames.length > 1) {
          lowered.push(`data ${prefix}_tiles words`, `  ${object.frames.map((_, index) => `@${prefix}_t${index}`).join(", ")}`, "end data");
        }
      }
      object.columns = [];
      for (let layer = 0; layer < object.sprites; layer += 1) {
        const column = {};
        for (const [field, offset] of [["p", 0], ["c", 1], ["x", 2], ["y", 3]]) {
          const values = object.frames.map((frame) => frame.sprites[layer * 4 + offset]);
          if (values.every((value) => value === values[0])) {
            column[field] = { constant: values[0] };
          } else {
            const table = `${prefix}_s${layer}${field}`;
            lowered.push(`data ${table} bytes ${values.join(",")}`);
            column[field] = { table };
          }
        }
        object.columns.push(column);
      }
    };
    for (const rawLine of sourceLines) {
      const line = stripAmyInlineComment(rawLine).trim();
      if (!active) {
        const start = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+object\b\s*(.*)$/i);
        if (!start) {
          lowered.push(rawLine);
          continue;
        }
        const name = start[1];
        const options = start[2].match(/^(?:size\s+([^,\s]+)\s*,\s*(\S+))?\s*(?:sprites\s+(\S+))?$/i);
        if (!options || (!options[1] && !options[3])) {
          throw new Error(`Object ${name} expects 'data ${name} object size W,H sprites N' with a tile size, a sprite count, or both.`);
        }
        const width = options[1] ? constantOf(options[1]) : 0;
        const height = options[1] ? constantOf(options[2]) : 0;
        const sprites = options[3] ? constantOf(options[3]) : 0;
        if (options[1] && (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 32 || height < 1 || height > 24)) {
          throw new Error(`Object ${name} requires a constant tile size from 1,1 to 32,24.`);
        }
        if (options[3] && (!Number.isInteger(sprites) || sprites < 1 || sprites > 8)) {
          throw new Error(`Object ${name} requires a constant sprite count from 1 to 8.`);
        }
        if (definitions.has(name.toLowerCase())) throw new Error(`Duplicate object '${name}'.`);
        active = { name, width, height, sprites, frames: [] };
        continue;
      }
      if (/^end\s+data$/i.test(line)) {
        if (!active.frames.length) throw new Error(`Object ${active.name} must contain at least one frame.`);
        emitDefinition(active);
        definitions.set(active.name.toLowerCase(), active);
        active = null;
        continue;
      }
      if (!line || line.startsWith("'") || line.startsWith(";")) continue;
      const frame = line.match(/^frame\b\s*(?:tiles\s+(.+?))?\s*(?:\bsprites\s+(.+))?$/i);
      if (!frame) throw new Error(`Object ${active.name} expects 'frame tiles ... sprites pattern,color,dx,dy, ...' or 'end data'.`);
      const tiles = splitList(frame[1]);
      const sprites = splitList(frame[2]);
      const index = active.frames.length;
      if (tiles.length !== active.width * active.height) {
        throw new Error(`Object ${active.name} frame ${index} requires ${active.width * active.height} tile values (${active.width}x${active.height}); found ${tiles.length}.`);
      }
      if (sprites.length !== active.sprites * 4) {
        throw new Error(`Object ${active.name} frame ${index} requires ${active.sprites} sprite layer(s) written as pattern,color,dx,dy; found ${sprites.length} value(s).`);
      }
      for (let layer = 0; layer < active.sprites; layer += 1) {
        for (const offset of [2, 3]) {
          const value = constantOf(sprites[layer * 4 + offset]);
          if (!Number.isInteger(value) || value < -128 || value > 127) {
            throw new Error(`Object ${active.name} frame ${index} layer ${layer} needs constant pixel offsets from -128 to 127.`);
          }
          sprites[layer * 4 + offset] = String(value);
        }
      }
      active.frames.push({ tiles, sprites });
    }
    if (active) throw new Error(`Object ${active.name} is missing 'end data'.`);
    const output = [];
    const cell = (entry, frameText, frameConstant) => {
      if (entry.constant !== undefined) return entry.constant;
      return frameConstant === null ? `${entry.table}[${frameText}]` : `${entry.table}[${frameConstant}]`;
    };
    const firstSpriteOf = (object, text, rawLine) => {
      if (!object.sprites) {
        if (text) throw new Error(`Object ${object.name} has no sprite layers; remove 'using sprite': ${rawLine.trim()}`);
        return 0;
      }
      const first = text ? constantOf(text) : null;
      if (!Number.isInteger(first) || first < 0 || first + object.sprites > 32) {
        throw new Error(`Object ${object.name} needs 'using sprite N' with a constant sprite range within 0..31: ${rawLine.trim()}`);
      }
      return first;
    };
    for (const rawLine of lowered) {
      const line = stripAmyInlineComment(rawLine).trim();
      const indent = rawLine.match(/^\s*/)[0];
      const draw = line.match(/^draw\s+object\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+frame\s+(.+?))?\s+(at|to)\s+(.+?)\s*,\s*(.+?)(?:\s+using\s+sprite\s+(.+))?$/i);
      if (draw) {
        const object = definitions.get(draw[1].toLowerCase());
        if (!object) throw new Error(`Unknown object '${draw[1]}'. Declare 'data ${draw[1]} object ...' before drawing it: ${line}`);
        const frameText = (draw[2] || "0").trim();
        const frameConstant = constantOf(frameText);
        if (frameConstant === null && !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(frameText)) {
          throw new Error(`draw object needs a constant or a plain variable as its frame (it is read once per layer): ${line}`);
        }
        if (frameConstant !== null && (frameConstant < 0 || frameConstant >= object.frames.length)) {
          throw new Error(`Object ${object.name} frame ${frameConstant} is outside 0..${object.frames.length - 1}: ${line}`);
        }
        const pixelMode = draw[3].toLowerCase() === "to";
        if (pixelMode && object.width) {
          throw new Error(`Object ${object.name} contains tiles, so it is placed on the tile grid: use 'draw object ${object.name} frame F at TileX,TileY': ${line}`);
        }
        const first = firstSpriteOf(object, draw[6], rawLine);
        const a = draw[4].trim();
        const b = draw[5].trim();
        if (object.width) {
          const prefix = `__amy_object_${object.name}`;
          const source = object.frames.length === 1 ? `${prefix}_t0`
            : frameConstant !== null ? `${prefix}_t${frameConstant}` : `${prefix}_tiles[${frameText}]`;
          output.push(`${indent}put ${source} frame size ${object.width},${object.height} at ${a},${b}`);
        }
        object.columns.forEach((column, layer) => {
          const pattern = cell(column.p, frameText, frameConstant);
          const color = cell(column.c, frameText, frameConstant);
          const dx = cell(column.x, frameText, frameConstant);
          const dy = cell(column.y, frameText, frameConstant);
          if (pixelMode) {
            const plus = (base, delta) => delta === "0" ? base : /^-?\d+$/.test(String(delta)) ? (Number(delta) < 0 ? `${base} - ${-Number(delta)}` : `${base} + ${delta}`) : `${base} + ${delta}`;
            output.push(`${indent}set sprite ${first + layer} to ${plus(a, String(dy))},${plus(b, String(dx))},${pattern},${color}`);
          } else {
            output.push(`${indent}set sprite ${first + layer} tile ${a},${b} pattern ${pattern} color ${color} offset ${dx},${dy}`);
          }
        });
        continue;
      }
      const erase = line.match(/^erase\s+object\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+at\s+(.+?)\s*,\s*(.+?)\s+with\s+(.+?))?(?:\s+using\s+sprite\s+(.+))?$/i);
      if (erase) {
        const object = definitions.get(erase[1].toLowerCase());
        if (!object) throw new Error(`Unknown object '${erase[1]}': ${line}`);
        if (object.width && !erase[2]) {
          throw new Error(`Object ${object.name} contains tiles: use 'erase object ${object.name} at TileX,TileY with BlankTile': ${line}`);
        }
        if (!object.width && erase[2]) {
          throw new Error(`Object ${object.name} has no tiles: use 'erase object ${object.name} using sprite N': ${line}`);
        }
        const first = firstSpriteOf(object, erase[5], rawLine);
        for (let row = 0; row < object.height; row += 1) {
          output.push(`${indent}fill ${erase[4].trim()} count ${object.width} at ${erase[2].trim()},${row ? `${erase[3].trim()} + ${row}` : erase[3].trim()}`);
        }
        for (let layer = 0; layer < object.sprites; layer += 1) output.push(`${indent}hide sprite ${first + layer}`);
        continue;
      }
      if (/^(?:draw|erase)\s+object\b/i.test(line)) {
        throw new Error(`Expected 'draw object Name frame F at TileX,TileY using sprite N', 'draw object Name frame F to Y,X using sprite N', or 'erase object Name at TileX,TileY with Tile using sprite N': ${line}`);
      }
      output.push(rawLine);
    }
    return { lines: output, definitions };
  }

  const conditionalPrepass = preprocessCompileTimeConditionals(sourceText.split(/\r?\n/));
  if (!conditionalPrepass.ok) return { ok: false, asmBody: "", log: conditionalPrepass.log };
  let metaspriteLowering;
  let quantumSlots;
  try {
    const timedQuanta = lowerTimedQuanta(conditionalPrepass.lines, stripAmyInlineComment);
    quantumSlots = timedQuanta.slots;
    metaspriteLowering = lowerMetaspriteData(lowerGameObjects(timedQuanta.lines).lines);
  } catch (error) {
    return { ok: false, asmBody: "", log: error instanceof Error ? error.message : String(error) };
  }
  let twoDimensionalLowering;
  try {
    const animationLowering = lowerMetaspriteAnimations(metaspriteLowering.lines, metaspriteLowering.definitions);
    twoDimensionalLowering = lowerTwoDimensionalArrays(animationLowering.lines);
  } catch (error) {
    return { ok: false, asmBody: "", log: error instanceof Error ? error.message : String(error) };
  }
  const recordAliasControlFlow = validateRecordAliasControlFlow(twoDimensionalLowering.lines);
  if (!recordAliasControlFlow.ok) return { ok: false, asmBody: "", log: recordAliasControlFlow.log };
  const recordAliasLowering = lowerRecordScopeAliases(twoDimensionalLowering.lines);
  if (!recordAliasLowering.ok) return { ok: false, asmBody: "", log: recordAliasLowering.log };
  const debugScenePoison = conditionalPrepass.definedSymbols.has("amy_debug_scene_poison");
  const sceneParsing = parseSceneDeclarations(recordAliasLowering.lines);
  if (!sceneParsing.ok) return { ok: false, asmBody: "", log: sceneParsing.log };
  const stateMachineLowering = lowerStateMachines(sceneParsing.lines, sceneParsing);
  if (!stateMachineLowering.ok) return { ok: false, asmBody: "", log: stateMachineLowering.log };
  const functionGotoBoundaries = validateFunctionGotoBoundaries(stateMachineLowering.lines);
  if (!functionGotoBoundaries.ok) return { ok: false, asmBody: "", log: functionGotoBoundaries.log };
  const prunedLines = pruneSourceUnreachableAfterRoutineTerminators(stateMachineLowering.lines);
  const forEachLowering = lowerForEachLoops(prunedLines);
  if (!forEachLowering.ok) return { ok: false, asmBody: "", log: forEachLowering.log };
  const fixedDataNames = new Set();
  const dataAlignments = new Map();
  let dataAlignmentError = null;
  let scanningInlineAsm = false;
  const dataPlacementLines = forEachLowering.lines.map((rawLine) => {
    const code = stripAmyInlineComment(rawLine).trim();
    if (/^asm(?:\s+relax)?\s*\{$/i.test(code)) scanningInlineAsm = true;
    if (scanningInlineAsm) {
      if (code === "}") scanningInlineAsm = false;
      return rawLine;
    }
    const placement = rawLine.match(/^(\s*data\s+([A-Za-z_][A-Za-z0-9_]*)\s+)(in\s+fixed\s+)?(bytes|words|chars|bitmap8|sprite16)\b(\s+align\s+([^\s;,']+))?/i);
    if (!placement) return rawLine;
    const key = placement[2].toLowerCase();
    if (placement[3]) fixedDataNames.add(key);
    if (placement[5]) {
      const alignment = parseNumericLiteral(placement[6]);
      if (!Number.isInteger(alignment) || alignment < 1 || alignment > 0x8000 || (alignment & (alignment - 1)) !== 0) {
        dataAlignmentError = `ROM alignment for '${placement[2]}' must be a power of two from 1 to 32768.`;
      } else {
        dataAlignments.set(key, alignment);
      }
    }
    return placement[1] + placement[4] + rawLine.slice(placement[0].length);
  });
  if (dataAlignmentError) return { ok: false, asmBody: "", log: dataAlignmentError };
  if (fixedDataNames.size && !["colecovision-cartridge", "colecovision-megacart"].includes(buildContext?.platform ?? "colecovision-cartridge")) {
    return { ok: false, asmBody: "", log: "DATA IN FIXED requires a ColecoVision cartridge or MegaCart fixed-bank source." };
  }
  // `raw <statement>`: the word and its clause move into a marker in the line's comment, so every
  // scan and the main pass below see the ordinary statement. This is done after the lowering
  // passes (they carry a raw line along untouched; conditional blocks and unreachable lines are
  // already gone), so every marker written here reaches the main pass. A source without raw
  // forms is left untouched.
  const loweredLines = rewriteImmediateByteTempCoordinateUsesCore(dataPlacementLines, normalizeExpression);
  const rawFormMarking = loweredLines.some((entry) => /\braw\s/i.test(entry))
    ? markRawForms(loweredLines, stripAmyInlineComment)
    : { lines: loweredLines, count: 0 };
  const lines = rawFormMarking.lines;
  const fujinetCartridge = !!buildContext?.capabilities?.includes("fujinet-cartridge");
  const fujinetAppKeyConfig = scanFujinetAppKeyDeclaration(lines, stripAmyInlineComment);
  const inferredRoutineGraphicsModes = inferRoutineGraphicsModes(lines);
  const usesCustomNumericTiles = lines.some((candidateRaw) =>
    /^set\s+number\s+(?:digits|pad)\s+(?:tile|tiles|char|to)\s+/i.test(stripAmyInlineComment(candidateRaw).trim())
  );
  const earlyCompileTimeConstants = collectEarlyNumericConstants(lines);
  for (let index = 0; index < lines.length; index += 1) {
    const command = stripAmyInlineComment(lines[index]).trim().match(
      /^set\s+sound\s+table\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+areas\s+([A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+))?$/i
    );
    if (!command?.[2]) continue;
    const areaCount = resolveEarlyNumericConstant(command[2], earlyCompileTimeConstants);
    if (!Number.isInteger(areaCount) || areaCount < 1 || areaCount > 8) {
      return { ok: false, asmBody: "", log: `set sound table areas must be a constant from 1 to 8: ${lines[index]}` };
    }
    const tableLabel = command[1].toLowerCase();
    const labelIndex = lines.findIndex((candidateRaw) => {
      const label = stripAmyInlineComment(candidateRaw).trim().match(/^([A-Za-z_][A-Za-z0-9_]*):$/);
      return label?.[1].toLowerCase() === tableLabel;
    });
    if (labelIndex < 0) continue;
    const firstArea = 0x702B;
    const lastArea = firstArea + 7 * 10;
    for (let tableIndex = labelIndex + 1; tableIndex < lines.length; tableIndex += 1) {
      const tableLine = stripAmyInlineComment(lines[tableIndex]).trim();
      if (!tableLine) continue;
      const words = tableLine.match(/^(?:dw|\.dw)\s+(.+)$/i);
      if (!words) break;
      const entries = words[1].split(",").map((entry) => entry.trim()).filter(Boolean);
      for (let entryIndex = 1; entryIndex < entries.length; entryIndex += 2) {
        const area = resolveEarlyNumericConstant(entries[entryIndex], earlyCompileTimeConstants);
        if (!Number.isInteger(area)) continue;
        if (area < firstArea || area > lastArea || (area - firstArea) % 10 !== 0) {
          return {
            ok: false,
            asmBody: "",
            log: `Sound area $${area.toString(16).toUpperCase()} is outside the 8 OS7 sound areas ($${firstArea.toString(16).toUpperCase()}-$${(lastArea + 9).toString(16).toUpperCase()}) for table ${command[1]}`
          };
        }
      }
    }
  }
  const spriteStableRanges = [];
  let usesSpriteFlicker = false;
  let usesPartialSpriteUpdate = false;
  for (let index = 0; index < lines.length; index += 1) {
    const candidate = stripAmyInlineComment(lines[index]).trim();
    if (/^sprites\s+flicker\s+(?:on|off)$/i.test(candidate)) usesSpriteFlicker = true;
    if (/^update\s+sprites\s+from\b/i.test(candidate)) usesPartialSpriteUpdate = true;
    const stable = candidate.match(/^sprites\s+stable\s+(.+?)\s+to\s+(.+)$/i);
    if (!stable) continue;
    const first = resolveEarlyNumericConstant(stable[1], earlyCompileTimeConstants);
    const last = resolveEarlyNumericConstant(stable[2], earlyCompileTimeConstants);
    if (!Number.isInteger(first) || !Number.isInteger(last)) {
      return { ok: false, asmBody: "", log: `sprites stable requires constant indexes: ${lines[index]}` };
    }
    if (first < 0 || last > 31 || first > last) {
      return { ok: false, asmBody: "", log: `sprites stable range must be ordered within 0..31: ${lines[index]}` };
    }
    spriteStableRanges.push({ first, last });
  }
  if (spriteStableRanges.length > 1) {
    return { ok: false, asmBody: "", log: "Amy sprite flicker v1 accepts one stable sprite range" };
  }
  if (usesSpriteFlicker && usesPartialSpriteUpdate) {
    return { ok: false, asmBody: "", log: "partial sprite upload is not allowed in a project using sprites flicker" };
  }
  const inferredMemoryCaps = inferAmyMemoryCapabilities(lines.join("\n"), sourceHintsTinySound);
  // Machine-level declarations (own NMI handler, register-save list, manual
  // controllers, start-up steps). Inactive for every source that uses none.
  const machine = scanMachineDeclarations(lines.join("\n"));
  // 'on nmi ... raw' with no reader of the $701F marker anywhere in the source:
  // setting the marker would protect nothing, so statements are compiled in
  // their plain OS7 form (see applyVdpRegisterGuardPolicy, finishVramGuardChunk).
  const vdpMarkerUnread = Boolean(machine.rawNmi) && !machine.mentionsVdpGuardMarker;
  // With nobody to read the marker, the statements that carry it inside their runtime routine
  // are compiled as their paced raw twins (see OWNED_NMI_PLAIN_STATEMENT).
  const ownedNmiPlainRouting = vdpMarkerUnread && ownedNmiMarkerUnread(sourceText);
  const sampledVoicePlatform = !buildContext?.platform || ["colecovision-cartridge", "colecovision-megacart"].includes(buildContext.platform);
  if (inferredMemoryCaps.needsPcm && buildContext?.platform && buildContext.platform !== "colecovision-cartridge"
    && !(inferredMemoryCaps.needsSampledVoice && sampledVoicePlatform)) {
    return { ok: false, asmBody: "", log: "PCM requires a standalone ColecoVision cartridge." };
  }
  const tinySoundOnceEnabled = /^\s*play\s+song\s+[A-Za-z_][A-Za-z0-9_]*\s+once\s*(?:'.*)?$/im.test(lines.join("\n"));
  if ((inferredMemoryCaps.usesJoypadPressed1 || inferredMemoryCaps.usesJoypadPressed2
      || inferredMemoryCaps.usesJoypadReleased1 || inferredMemoryCaps.usesJoypadReleased2)
      && !inferredMemoryCaps.usesWaitVblank
      // With manual controllers or an owned NMI the edges are latched by the poll itself.
      && !(machine.controllersManual || machine.rawNmi)) {
    return { ok: false, asmBody: "", log: "joypad edge input requires wait in the frame loop" };
  }
  const hasExternalAsmInclude = lines.some((candidateRaw) => /^include\s+asm\s+"/i.test(stripAmyInlineComment(candidateRaw).trim()));
  const preferScreenOnNoNmi = !inferredMemoryCaps.needsNmi;
  const declarations = [];
  if (usesSpriteFlicker) {
    const stableRange = spriteStableRanges[0] || { first: 32, last: 31 };
    declarations.push(`AMY_SPRITE_STABLE_FIRST EQU ${stableRange.first}`);
    declarations.push(`AMY_SPRITE_STABLE_LAST EQU ${stableRange.last}`);
  }
  const symbols = new Set();
  // Seed constants found by the declaration pre-scan so executable statements
  // may safely use numeric constants declared later in the source.
  const compileTimeConstants = new Map(
    [...earlyCompileTimeConstants].map(([name, value]) => [lowerName(name), String(value)])
  );
  const runtimeVars = new Map();
  const recordTypes = new Map();
  const recordDefinitionLineNumbers = new Set();
  const overlayDefinitions = new Map();
  const overlayLayouts = [];
  const dataBlocks = new Map();
  const dataWordTables = new Map();
  const dataRecordTables = new Map();
  const tileTypes = new Map();
  const hitboxes = new Map();
  const amyTimers = new Map();
  const precomputedSprite16Lengths = new Map();
  const procLocals = new Map();
  const staticLocalProcCandidates = new Set();
  const staticAbiProcCandidates = new Set();
  const recordIxProcCandidates = new Set();
  const staticAbiParams = new Map();
  const procFrames = new Map();
  const runtimeDeclarations = [];
  const runtimeInit = [];
  const runtimeInitRecords = [];
  const body = [];
  const textData = [];
  const romData = [];
  const fixedRomData = [];
  const assets = [];
  const pictureDefinitions = new Map();
  const constAsmSymbols = new Map();
  const dataAsmSymbols = new Map();
  const assetAsmSymbols = new Map();
  const procAsmSymbols = new Map();
  const procSignatures = new Map();
  const functionReturnTypes = new Map();
  const labelAsmSymbols = new Map();
  const userVarAsmSymbols = new Map();
  const userAsmNames = new Set();
  const inlineAsmSymbols = new Set();
  const dataLengths = new Map();
  let inAsm = false;
  let asmNeedsImplicitStart = false;
  let asmRelax = false;
  let asmTimedDepth = 0;
  let inData = null;
  let asmBuffer = [];
  let selectedMemoryProfile = buildContext?.memoryProfile || "colecovision_legacy_sdcc";
  let ramLayout = getRamLayout(selectedMemoryProfile, inferredMemoryCaps);
  if (ramLayout && deps.minUserRamStart > ramLayout.userRamStart && ramLayout.userRamStart >= 0x7000) {
    ramLayout = { ...ramLayout, userRamStart: deps.minUserRamStart };
  }
  let nextRamAddress = ramLayout?.userRamStart ?? 0x7100;
  let nextTextLabel = 0;
  let nextGeneratedLabel = 0;
  let currentProc = null;
  let currentFunction = null;
  let currentGraphicsMode = null;
  let currentClsModeAmbiguous = false;
  let nmiExplicitlyOff = false;
  let numericDigitBaseName = null;
  let numericPadCharName = null;
  let needsNumericPostprocessHelpers = false;
  let needsNumericPostprocessWidthHelper = false;
  let needsNumericDefaultWidthHelper = false;
  let needsNumericCompactHelper = false;
  let needsFp5FriendlyFormatHelper = false;
  let fp5FriendlyFirstIntName = null;
  let fp5FriendlyDotName = null;
  let fp5FriendlyLastFracName = null;
  const forStack = [];
  const forRuntimeValueSlots = new Map();
  let nextForRuntimeValueSlot = 0;
  const whileStack = [];
  const doStack = [];
  const selectStack = [];
  const ifStack = [];
  const recordAliasStack = [];
  let pendingRecordIxIterator = null;
  let pendingArrayIxIterator = null;
  let activeArrayIxIterator = null;
  let dataCursorName = null;
  let compareScratch32 = null;
  let fp5ReturnScratch = null;
  let ensureCompareScratch32 = null;
  let emitStoreMemory32ToTarget = null;
  let emitPrepareU32Source = null;
  let emitPrepareI32Source = null;
  let emitStoreExtended32 = null;
  let emitLoadDwordInt16ComponentIntoHL = null;
  let emitCompareScratch32Goto = null;
  let emitComputedCompareGoto = null;
  let getU32Info = null;
  let getI32Info = null;
  let emitU32Inc = null;
  let emitU32Dec = null;
  let emitU32ArrayCompareGoto = null;
  let getFx16Info = null;
  let emitStoreFx16Source = null;
  let emitStoreFx16MemoryAsFp5 = null;
  let emitFx16ArithOp = null;
  let emitFx16MultiplyOp = null;
  let emitFx16DivideOp = null;
  let emitSqrtFx16Into = null;
  let emitSqrtFp5Into = null;
  let emitLogFp5Into = null;
  let emitExpFp5Into = null;
  let emitAbsFx16Into = null;
  let emitAbsFp5Into = null;
  let emitCompareFp5Goto = null;
  let emitSgnFx16Into = null;
  let emitSgnInt16LikeInto = null;
  let emitSgnFp5Into = null;
  let emitIntFp5Into = null;
  let emitRandomFx16Into = null;
  let emitRandomFp5Into = null;
  let emitRandomFp5BetweenInto = null;
  let emitFp5ArithOp = null;
  let emitFp5MultiplyOp = null;
  let emitFp5DivideOp = null;
  let emitLoadFp5SourceToFpa = null;
  let cartridgeMeta = null;
  let megaCartRomSizeKb = buildContext?.singleSourceDefaultRomSizeKb ?? null;
  const megaCartSelectedBanks = new Set();
  const megaCartImports = [];
  let megaCartCurrentBankLabel = null;
  let fujinetPacketLabel = null;
  // ADAM FujiNet packets and replies (0-259) plus AMY_FNA_DRAIN scratch (260-266).
  function ensureFujinetPacket() {
    if (fujinetPacketLabel) return fujinetPacketLabel;
    fujinetPacketLabel = "AMY_FUJINET_PACKET";
    const address = reserveRam(fujinetPacketLabel, 267, "FujiNet AdamNet packet buffer");
    runtimeDeclarations.push(`${fujinetPacketLabel} EQU ${formatHex16(address)}`);
    return fujinetPacketLabel;
  }
  function ensureMegaCartCurrentBank() {
    if (megaCartCurrentBankLabel) return megaCartCurrentBankLabel;
    megaCartCurrentBankLabel = "AMY_MEGACART_CURRENT_BANK";
    const address = reserveRam(megaCartCurrentBankLabel, 1, "MegaCart active logical bank");
    runtimeDeclarations.push(`${megaCartCurrentBankLabel} EQU ${formatHex16(address)}`);
    runtimeInit.push("    ld a,1", `    ld (${megaCartCurrentBankLabel}),a`);
    hasRuntimeInit = true;
    return megaCartCurrentBankLabel;
  }
  let onFrameHook = null;
  let rawNmiHook = null;
  let machineLexicalNmi = "unknown";
  let machineLexicalProc = null;
  const machineStatementSites = [];
  let sawExplicitRestore = false;
  let nextBoolBit = 8;
  let boolPackCount = 0;
  let currentBoolPackLabel = null;
  let currentBoolPackAddress = null;
  const boolPackInits = new Map();
  let hasRuntimeInit = false;
  let hasRuntimeRamDeclarations = false;
  let startRuntimeInitInsertIndex = -1;
  let openedImplicitStart = false;
  let pendingMainContinuation = null;
  let ensureProcLocalMap = null;
  let ensureProcFrame = null;
  let emitAdjustSpBy = null;
  let emitCurrentProcReturnLines = null;
  let bodyAlreadyEndsWith = null;
  let emitCurrentProcReturnLinesIfNeeded = null;
  let removeDeadReturnsAfterJumps = null;
  let inlineSingleCallUserProcedures = null;
  let simplifyStartTailForeverGoto = null;
  let openStartProc = null;
  let ensureImplicitStartForExecutable = null;
  let getRuntimeInfo = null;
  let scopedRuntimeName = null;
  let runtimeTypeSize = null;
  let splitTopLevelArgs = null;
  let parseAmyDeclarationList = null;
  let isWordChar = null;
  let stripOuterParens = null;
  let splitTopLevelKeyword = null;
  let parseBooleanConditionAst = null;
  let parseRoutineInvocation = null;
  let getImplicitNoArgFunctionInvocation = null;
  let parseFix8_8Component = null;
  let parseWordByteComponent = null;
  let parseDwordWordComponent = null;
  let emitRoutineArgumentPushes = null;
  let emitFunctionInvocation = null;
  let isKnownProcedureStatementName = null;
  let parseArrayRef = null;
  let parseRecordFieldRef = null;
  let parseBuiltinInputRef = null;
  let emitLoadBuiltinInputInto = null;
  let isIndexedByteReadable = null;
  let resolveValueType = null;
  let resolveExpressionAstValueType = null;
  let resolveExpressionAstDeclaredType = null;
  let emitComputeExpressionAst = null;
  let emitStoreComputedExpression = null;
  let emitStoreComputedToScratch32 = null;
  let coerceComputedExpressionForCompare = null;
  let emitLoadInt8AstIntoA = null;
  let emitLoadInt16AstIntoHL = null;
  let emitLoadInt16IntoHL = null;
  let emitRuntimeStore = null;
  let emitStoreImmediate32 = null;
  let emitPushArgument = null;
  let ensureDataCursorVar = null;
  let emitTextLiteral = null;
  let optimizeRepeatedBitTestLoads = null;
  let emitSignedInt8CompareGoto = null;
  let emitSignedInt16CompareGoto = null;
  let emitArithInt8Op = null;
  let emitLoadInt16ArithSourceIntoDE = null;
  let emitArithInt16Op = null;
  let emitLoadUnsignedInt16ValueIntoBC = null;
  let emitU32Add = null;
  let emitU32Sub = null;
  let emitArith32Op = null;
  let emitStoreWideExpression = null;
  let emitFormulaAssignment = null;
  let emitMultiplyInt8Op = null;
  let emitMultiplyInt16Op = null;
  let emitDivideInt8Op = null;
  let emitShiftVar = null;
  let emitShiftVarByN = null;
  let makeGeneratedLabel = null;
  let optimizeTransientDrawCoordinateTemps = null;
  let optimizeSharedRecordPutCharLoads = null;
  let optimizeSharedAdjacentArrayIndex = null;
  let optimizeRepeatedArrayReadComparisons = null;
  let optimizePutFrameSharedCoordinateIndex = null;
  let optimizeFactoredHlBranchTails = null;
  let optimizeUnsignedCompareElseIfTails = null;
  let optimizeSequentialAbsoluteByteStores = null;
  let optimizeRedundantImmediateLoads = null;
  let reserveRam = null;
  let isZeroInitializer = null;
  let emitLoadRecordFieldAddressIntoHL = null;
  let getRecordAliasIxOperand = null;
  let getDirectRecordFieldAddress = null;
  let formatIxOffset = null;
  let normalizeDataToken = null;
  let appendWordDataTokens = null;
  let looksLikeWordDataTokens = null;
  let parseBitmapLine = null;
  let bitmapCharToBit = null;
  let encodeBitmap8Row = null;
  let encodeSprite16Row = null;
  let appendBitmapRow = null;
  let appendCharRow = null;
  let appendDataTokens = null;
  let looksLikeDataTokens = null;
  let formatDataByteLiteral = null;
  let expandDataValueToken = null;
  let flushDataBlock = null;
  // `beep` is a statement only when the program has not used the name itself.
  // Next to the OS7 sound engine it would be silenced within one frame, so
  // that combination is refused with the line that brought the engine in.
  const beepContext = (() => {
    const stripped = lines.map((candidate) => stripAmyInlineComment(candidate).trim());
    const ownsName = stripped.some((text) => /^(?:sub|function)\s+beep\b/i.test(text) || /^beep\s*:/i.test(text)
      || /^(?:local\s+)?(?:u8|i8|u16|i16|u32|i32|bool|boolean|fixed|ufixed|const|data)\s+(?:[^'\n]*,\s*)?beep\b/i.test(text));
    if (ownsName) return { enabled: false };
    const os7 = stripped.findIndex((text) => /^(?:if\b.*\bthen\s+)?(?:set\s+sound\s+table|play\s+sounds?|play\s+song)\b/i.test(text));
    return { enabled: true, os7SoundLine: os7 >= 0 ? os7 + 1 : 0, os7SoundText: os7 >= 0 ? stripped[os7].replace(/^if\b.*\bthen\s+/i, "") : "" };
  })();
  const compilerWarnings = [];
  if (inferredMemoryCaps.needsPcm && lines.some((line) =>
    /(?:^|\bthen\s+|\belse\s+)\s*(?:wait\s+(?:key\b|[^'\r\n]*\bor\s+press\b)|pause\s+until\s+press\b|choose\s+(?:menu|keypad)\b)/i.test(line))) {
    compilerWarnings.push("PCM advances during wait and wait N frames with NMI enabled. Input, pause and menu waits can pause the sample.");
  }
  const compilerWarningSet = new Set();
  const compilerNotes = [];
  let vdpR1ModifierContexts = [];
  let knownVdpR1Value = null;
  let lastAuthoritativeR1Baseline = null;
  let lastAuthoritativeR1Label = null;
  let lastAuthoritativeR1Line = null;
  let bufferedVdpR1PureModifiers = [];
  let bufferedVdpR1StartValue = null;

  // VDP register statements (R1, R6, R7) are two control-port bytes that the VBlank NMI must not
  // split. Where NMI is known to be off (inside an explicit `nmi off` batch, or by the
  // straight-line R1 state) the plain OS7 write is kept. A program whose register writes are all
  // in that case links no guard at all; one guarded site emits AMY_VDP_REG_GUARD, which makes the
  // runtime link the guarded AMY_VDP_WRITE_REG for every helper.
  let vdpRegisterGuardDeclared = false;
  // Source lines compiled with the $701F guard (for the machine-level note).
  const vdpGuardedSourceLines = [];
  const noteVdpGuardedLine = (number = activeSourceLineNumber + 1) => {
    if (!vdpGuardedSourceLines.includes(number)) vdpGuardedSourceLines.push(number);
  };
  const VDP_REGISTER_STATEMENT_CALL = /^\s*(?:call|jp)\s+(?:AMY_VDP_WRITE_REG|AMY_SCREEN_ON_NMI|AMY_ENABLE_NMI|AMY_SCREEN_ON_NO_NMI|AMY_SCREEN_OFF_NO_NMI|AMY_DISABLE_NMI|AMY_SET_SPRITES(?:8X8|16X16|_SIMPLE|_DOUBLE))\b/;
  // Start-up prefix: the cartridge starts with the VDP interrupt disabled (OS7 MODE_1 leaves
  // R1 = $80). It stays disabled through the first lines of the entry code as long as each line is
  // one of the statements below, none of which can enable it or transfer control. Anything else
  // (a label, a call, inline ASM, `screen on`, an expression with parentheses...) ends the prefix
  // for good. Lines inside a loop never count, because a later line of the same loop could be the
  // one that ends the prefix.
  const startupStartIsCalled = lines.some((entry) => /^\s*(?:call\s+|gosub\s+|goto\s+)?start\s*(?:\(\s*\))?\s*$/i.test(stripAmyInlineComment(entry)));
  let startupNmiOff = !startupStartIsCalled;
  let startupLoopDepth = 0;
  let startupNmiOffAtLine = false;
  const STARTUP_DECLARATION = /^(?:project|memory|cartridge|const|data|record|end\s+record|type|local|u8|i8|u16|i16|u32|i32|bcd|bool|boolean|fixed|ufixed|fixed32|fx16|fp5|float|string|asset\s+[A-Za-z_]\w*\s+from|on\s+(?:vblank|frame)\s+[A-Za-z_]\w*|on\s+nmi\s+[A-Za-z_]\w*\s+raw|controllers\s+(?:manual|automatic)|startup\s+(?:minimal|skip)|timer\s+[A-Za-z_]\w*\s+(?:every|after)|bank\s+rom\s+\d+|strip\s+[A-Za-z_]\w*\s+from|shifted\s+tiles\s+[A-Za-z_]\w*\s+from|guard\s+(?:on|off)$|pcm\s+manual$)\b/i;
  const STARTUP_SAFE_STATEMENT = new RegExp(`^(?:${[
    "text\\s+screen", "tile\\s+screen(?:\\s+shared)?", "mode\\s+2\\s+screen", "picture\\s+screen", "multicolor\\s+screen",
    "bitmap\\s+screen(?:\\s+color\\s+[^()]+)?", "graphics\\s+[^()]+", "backdrop\\s+[^()]+", "print\\s+[^()]+", "cls(?:\\s+with\\s+[^()]+)?",
    "load\\s+default\\s+ascii", "set\\s+text\\s+colors\\s+[^()]+", "set\\s+sound\\s+table\\s+[A-Za-z_]\\w*(?:\\s+areas\\s+[A-Za-z0-9_$]+)?", "define\\s+(?:chars|colors)\\s+[^()]+",
    "sprites\\s+(?:8x8|16x16|simple|double)", "display\\s+(?:on|off)(?:\\s+quiet)?", "screen\\s+off", "nmi\\s+off",
    "screen\\s+on\\s+no\\s+nmi", "put\\s+[^()]+", "fill\\s+[^()]+", "copy\\s+[^()]+", "clear\\s+sprites", "set\\s+sprite\\s+[^()]+",
    "update\\s+sprites", "vdp\\s+register\\s+[02-7]\\s*=\\s*[^()]+", "poll\\s+vdp\\s+status(?:\\s+into\\s+[A-Za-z_]\\w*)?", "[A-Za-z_]\\w*(?:\\[[^\\]()]*\\])?\\s*[-+*/]?=\\s*[^()]+", "if\\s+[^()]+\\s+then", "elseif\\s+[^()]+\\s+then", "else", "end\\s+if"
  ].join("|")})$`, "i");
  // Variables of a record type or of a type alias: `Enemy Foes[8]`, `Point P`.
  const startupUserTypeNames = new Set();
  for (const entry of lines) {
    const declared = stripAmyInlineComment(entry).trim().match(/^(?:record\s+([A-Za-z_]\w*)\s*:?|define\s+([A-Za-z_]\w*)\s+as\s+[A-Za-z_]\w*)$/i);
    if (declared) startupUserTypeNames.add(lowerName(declared[1] || declared[2]));
  }
  const startupUserTypeDeclaration = (statement) => {
    const match = statement.match(/^([A-Za-z_]\w*)\s+[A-Za-z_]\w*(?:\[[^\]()]*\])*(?:\s*,\s*[A-Za-z_]\w*(?:\[[^\]()]*\])*)*$/);
    return Boolean(match) && startupUserTypeNames.has(lowerName(match[1]));
  };
  function startupLineIsSafe(statement) {
    return STARTUP_DECLARATION.test(statement)
      || startupUserTypeDeclaration(statement)
      || STARTUP_SAFE_STATEMENT.test(statement)
      || startupSafeRoutines.has(lowerName(statement.match(/^(?:call\s+|gosub\s+)?([A-Za-z_]\w*)$/i)?.[1] || ""));
  }
  // Routines that cannot turn NMI on: every line is a safe statement, a loop line, `return`, or
  // a call to another such routine. Calling one of them does not end the start-up prefix.
  const startupSafeRoutines = new Set();
  {
    const routineLines = new Map();
    let routineName = null;
    for (const entry of lines) {
      const statement = stripAmyInlineComment(entry).trim();
      const opening = statement.match(/^sub\s+([A-Za-z_]\w*)\s*:?$/i);
      if (opening) { routineName = lowerName(opening[1]); routineLines.set(routineName, []); continue; }
      if (/^(?:function)\b/i.test(statement)) { routineName = null; continue; }
      if (/^end\s+(?:sub|function)$/i.test(statement)) { routineName = null; continue; }
      if (routineName && statement) routineLines.get(routineName).push(statement);
    }
    const lineIsSafe = (statement) => startupLineIsSafe(statement)
      || /^(?:for\s+[^()]+|while\s+[^()]+|next(?:\s+[A-Za-z_]\w*)?|wend|end\s+while|return)$/i.test(statement);
    for (let changed = true; changed;) {
      changed = false;
      for (const [name, body] of routineLines) {
        if (name === "start" || startupSafeRoutines.has(name) || !body.every(lineIsSafe)) continue;
        startupSafeRoutines.add(name);
        changed = true;
      }
    }
  }
  function startupInEntry() {
    // Top-level code is compiled as the implicit routine Start; `sub start:` is the explicit form.
    return !currentFunction && (!currentProc || lowerName(currentProc) === "start");
  }
  let startupDeclarationBlock = false;
  function trackStartupNmiPrefix(statement, lineIndex) {
    if (!startupNmiOff || !statement) return;
    // Multi-line declarations (`data Name bytes` ... `end data`, `picture Name:` ... `end picture`,
    // `record` ... `end record`) hold no executable line.
    if (startupDeclarationBlock) {
      if (/^end\s+(?:data|picture|record)$/i.test(statement)) startupDeclarationBlock = false;
      return;
    }
    if (/^(?:data\s+[A-Za-z_]\w*\s+[A-Za-z_]\w*|picture\s+[A-Za-z_]\w*\s*:|record\s+[A-Za-z_]\w*\s*:?)$/i.test(statement)) {
      startupDeclarationBlock = true;
      return;
    }
    if (/^sub\s+start\s*:?$/i.test(statement)) return;
    // Other routines are skipped: they only run when called, and a call to a routine that is not
    // provably safe ends the prefix.
    if (!startupInEntry()) return;
    if (/^(?:sub|function)\b/i.test(statement)) return;
    if (STARTUP_DECLARATION.test(statement) || startupUserTypeDeclaration(statement)) return;
    const loopOpen = /^(?:for\s+[^()]+|while\s+[^()]+)$/i;
    const loopClose = /^(?:next(?:\s+[A-Za-z_]\w*)?|wend|end\s+while)$/i;
    if (loopOpen.test(statement)) {
      if (startupLoopDepth > 0) { startupLoopDepth += 1; return; }
      // A loop whose whole body is safe is transparent. Otherwise its lines do not count:
      // a later line of the same loop could be the one that ends the prefix.
      let depth = 1;
      let bodySafe = true;
      for (let index = lineIndex + 1; index < lines.length && depth > 0; index += 1) {
        const bodyLine = stripAmyInlineComment(lines[index]).trim();
        if (!bodyLine) continue;
        if (loopOpen.test(bodyLine)) depth += 1;
        else if (loopClose.test(bodyLine)) depth -= 1;
        else if (!startupLineIsSafe(bodyLine)) { bodySafe = false; break; }
      }
      if (!bodySafe || depth !== 0) startupLoopDepth = 1;
      return;
    }
    if (loopClose.test(statement)) { if (startupLoopDepth > 0) startupLoopDepth -= 1; return; }
    if (STARTUP_SAFE_STATEMENT.test(statement)) return;
    if (startupSafeRoutines.has(lowerName(statement.match(/^(?:call\s+|gosub\s+)?([A-Za-z_]\w*)$/i)?.[1] || ""))) return;
    startupNmiOff = false;
  }
  // Raw forms and `guard off` regions: the programmer owns the window, so every statement there
  // is compiled as if NMI were known to be off (no wrapper, no marker, plain register writes).
  let rawFormNow = null;            // { mode: "fast" | "paced" | "after", after, explicit } for this line
  let rawFormChunk = null;          // the same, for the lines this statement emitted
  let rawFormError = null;
  let rawFormHandledSpecially = false;
  let guardOffDefault = false;      // `guard off` outside any routine: until `guard on`, routines included
  let guardOffRoutine = false;      // `guard off` inside a routine: until `guard on` or the routine's end
  let rawFormsSeen = 0;
  let pcmManualDeclared = false;
  const rawNoteLines = { unpaced: [], paced: [], regions: [], pcmManual: 0 };
  // Display known off, lexically: from `screen off` / `display off` written at the top level of a
  // routine (not under an if or in a loop) until anything that could turn the display back on or
  // move control: `screen on`, `display on`, a mode statement, a label, a call, inline ASM, the
  // end of the routine. A loop entered inside the window keeps it only if its whole body is safe.
  let displayOffLexical = false;
  const DISPLAY_WINDOW_SAFE = /^(?:decompress\s+[^()]+|upload\s+picture\s+[^()]+|wait(?:\s+[^()]+\s+frames?)?|for\s+[^()]+|while\s+[^()]+|do|next(?:\s+[A-Za-z_]\w*)?|wend|end\s+while|loop(?:\s+(?:until|while)\s+[^()]+)?|select\s+case\s+[^()]+|case\s+[^()]+|end\s+select)$/i;
  const DISPLAY_TURNS_ON = /^(?:screen\s+on(?:\s+no\s+nmi)?|display\s+on|text\s+screen|tile\s+screen(?:\s+shared)?|mode\s+2\s+screen|picture\s+screen|multicolor\s+screen|bitmap\s+screen\b.*|graphics\s+.+)$/i;
  function displayWindowLineIsSafe(statement) {
    const tail = statement.replace(/^(?:if\b[^()]*?\bthen|else)\s+(?=\S)/i, "");
    if (!tail || DISPLAY_TURNS_ON.test(tail)) return !tail;
    return STARTUP_DECLARATION.test(tail) || DISPLAY_WINDOW_SAFE.test(tail) || STARTUP_SAFE_STATEMENT.test(tail);
  }
  function trackDisplayOffWindow(statement, lineIndex, blockDepth) {
    if (!statement) return;
    if (/^(?:screen\s+off|display\s+off(?:\s+quiet)?)$/i.test(statement)) {
      if (blockDepth === 0) displayOffLexical = true;
      return;
    }
    if (!displayOffLexical) return;
    if (!displayWindowLineIsSafe(statement)) { displayOffLexical = false; return; }
    if (/^(?:for\s|while\s|do$)/i.test(statement)) {
      // The body runs more than once: one unsafe line anywhere in it ends the window here.
      let depth = 1;
      for (let index = lineIndex + 1; index < lines.length && depth > 0; index += 1) {
        const bodyLine = stripAmyInlineComment(lines[index]).trim();
        if (!bodyLine) continue;
        if (/^(?:for\s|while\s|do$)/i.test(bodyLine)) depth += 1;
        else if (/^(?:next\b|wend$|end\s+while$|loop\b)/i.test(bodyLine)) depth -= 1;
        if (!displayWindowLineIsSafe(bodyLine) || /^(?:screen\s+off|display\s+off)/i.test(bodyLine)) { displayOffLexical = false; return; }
      }
      if (depth !== 0) displayOffLexical = false;
    }
  }
  function nmiKnownOffNow() {
    return rawFormNow !== null || guardOffRoutine || nmiExplicitlyOff || (knownVdpR1Value !== null && (knownVdpR1Value & 0x20) === 0) || startupNmiOffAtLine;
  }
  function applyVdpRegisterGuardPolicy(statementLines, nmiKnownOff) {
    if (!Array.isArray(statementLines) || !statementLines.some((entry) => VDP_REGISTER_STATEMENT_CALL.test(String(entry)))) {
      return statementLines;
    }
    const nativeEosOnly = !!buildContext?.capabilities?.includes("eos") && !buildContext.capabilities.includes("os7");
    if (nmiKnownOff || nativeEosOnly || vdpMarkerUnread) {
      return statementLines.map((entry) => String(entry).replace(/^(\s*(?:call|jp)\s+)AMY_VDP_WRITE_REG\b/, "$1WRITE_REGISTER"));
    }
    // The two statements that turn NMI on must not be guarded when it is off (a pending VBlank has
    // to fire right after the write). Their _ANY forms test the R1 shadow at run time.
    const guardedLines = statementLines.map((entry) => String(entry).replace(/^(\s*(?:call|jp)\s+)(AMY_SCREEN_ON_NMI|AMY_ENABLE_NMI)\s*$/, "$1$2_ANY"));
    noteVdpGuardedLine();
    // `nmi on` alone never needs the guarded writer: AMY_ENABLE_NMI_ANY writes nothing when NMI is on.
    const needsGuardedWriter = statementLines.some((entry) => VDP_REGISTER_STATEMENT_CALL.test(String(entry)) && !/\bAMY_ENABLE_NMI\s*$/.test(String(entry)));
    if (needsGuardedWriter && !vdpRegisterGuardDeclared) {
      vdpRegisterGuardDeclared = true;
      declarations.push("AMY_VDP_REG_GUARD EQU 1");
    }
    return guardedLines;
  }
  // VRAM statements that go straight to OS7 (`print at`, `put ... count`, `put ... frame`,
  // `fill row`, `cls`, `define chars/colors`, `set text colors`, `get ... count`, `copy vram ... to`,
  // `load default ascii`) send two address bytes that the NMI must not split. Where NMI is not
  // known to be off, the lines a statement emitted are re-pointed at the guarded runtime entries;
  // where it is known off (same rule as for register writes) the plain OS7 calls stay.
  const VRAM_GUARDED_STATEMENT = /(?:^|\bthen\s+|\belse\s+|=\s*)(?:print|put|fill\s+row|cls|define\s+(?:chars|colors)|set\s+text\s+colors|load\s+default\s+ascii|get|copy\s+vram)\b/i;
  const VRAM_GUARDED_ENTRY = new Map([
    ["WRITE_VRAM", "AMY_VRAM_WRITE"], ["FILL_VRAM", "AMY_VRAM_FILL"], ["READ_VRAM", "AMY_VRAM_READ"],
    ["PUT_FRAME", "AMY_PUT_FRAME"], ["AMY_PUT_AT", "AMY_PUT_AT_NMI"], ["AMY_GET_VRAM", "AMY_GET_VRAM_NMI"]
  ]);
  const VRAM_WRAPPED_ENTRY = new Set(["AMY_LOAD_DEFAULT_ASCII", "LOAD_ASCII", "AMY_DEFINE_MODE2_THIRDS", "AMY_FILL_MODE2_COLOR_THIRDS"]);
  // A user hook can change the VRAM address after setup and before the transfer ends.
  const vblankMayAccessVram = lines.some((line) =>
    /^\s*(?:on\s+vblank\s+[A-Za-z_]\w*|120\s+colors\s+on)\s*$/i.test(stripAmyInlineComment(line))
  );
  let vramGuardChunkStart = 0;
  let vramGuardChunkStatement = null;
  let vramGuardChunkNmiKnownOff = true;
  let vramGuardChunkExplicitOff = false;
  // Guard report: what each statement was given, recorded after its guards are settled. The
  // listing comments are added only when the build asks for them.
  const guardReportEntries = [];
  let vramGuardChunkLine = 0;
  let vramGuardChunkDisplayOff = false;
  function finishVramGuardChunk() {
    const statement = vramGuardChunkStatement;
    const start = vramGuardChunkStart;
    const lineNumber = vramGuardChunkLine;
    const displayOffWindow = vramGuardChunkDisplayOff && !rawFormChunk;
    settleVramGuardChunk();
    if (!statement || start >= body.length) return;
    // Known display-off window: display blanked and NMI off, both proved from straight-line
    // code. The OS7 transfers are replaced by exact fast twins (same port traffic, closer bytes).
    if (displayOffWindow) {
      const rewritten = rawForms.rewriteDisplayOff(body.slice(start));
      if (rewritten.changed) {
        body.splice(start, body.length - start, ...rewritten.lines);
        vramGuardChunkStart = body.length;
      }
    }
    const guards = describeGuards(body.slice(start), statement);
    if (!guards.length) return;
    guardReportEntries.push({ line: lineNumber, statement, guards });
    if (guardCommentsRequested) {
      body.splice(start, 0, ...guardCommentLines(lineNumber, statement, guards));
      vramGuardChunkStart = body.length;
    }
  }
  function settleVramGuardChunk() {
    const statement = vramGuardChunkStatement;
    const start = vramGuardChunkStart;
    vramGuardChunkStatement = null;
    vramGuardChunkStart = body.length;
    if (statement && vramGuardChunkExplicitOff) {
      body.splice(start, body.length - start, ...rawForms.rewriteGuardOffCalls(body.slice(start), Boolean(rawFormChunk)));
      vramGuardChunkStart = body.length;
    }
    if (rawFormChunk) {
      const form = rawFormChunk;
      const special = rawFormHandledSpecially;
      rawFormChunk = null;
      rawFormHandledSpecially = false;
      if (!special && statement) {
        const rewritten = rawForms.rewriteChunk(body.slice(start), form);
        const written = statement.replace(/^((?:if\b.*?\bthen|else)\s+)?/i, "$1raw ");
        if (rewritten.error && form.explicit) rawFormError = `${rewritten.error}: ${written}`;
        else if (!rewritten.effective && form.explicit) rawFormError = `raw has no unguarded form for this statement: ${written}`;
        else if (!rewritten.error) body.splice(start, body.length - start, ...rewritten.lines);
        vramGuardChunkStart = body.length;
      }
      return;
    }
    if (!statement || vramGuardChunkNmiKnownOff || start >= body.length) return;
    if (!!buildContext?.capabilities?.includes("eos") && !buildContext.capabilities.includes("os7")) return;
    if (!VRAM_GUARDED_STATEMENT.test(statement)) return;
    const chunk = body.slice(start);
    // Already inside the managed wrapper or a marker section: nothing to add.
    if (chunk.some((entry) => /\bAMY_VRAM_BEGIN\b|\(\$701F\)|\(NO_NMI\)/.test(String(entry)))) return;
    const callTarget = (entry) => String(entry).match(/^(\s*)call\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/);
    let rewritten;
    const straightLine = !chunk.some((entry) => /^\s*[A-Za-z_.][A-Za-z0-9_.]*:|^\s*(?:jr|jp|djnz|ret)\b/.test(String(entry)));
    const needsWholeTransfer = vblankMayAccessVram && straightLine
      && chunk.some((entry) => VRAM_GUARDED_ENTRY.has(callTarget(entry)?.[2]));
    if (needsWholeTransfer || chunk.some((entry) => VRAM_WRAPPED_ENTRY.has(callTarget(entry)?.[2]))) {
      // Several address set-ups inside one routine: same managed wrapper as `copy ... to vram`,
      // around the whole statement because AMY_VRAM_BEGIN clobbers the argument registers.
      // Only for straight-line code; an inline `if ... then define chars ...` stays as it was.
      if (!straightLine) return;
      rewritten = ["    call AMY_VRAM_BEGIN", ...chunk, "    call AMY_VRAM_END"];
    } else {
      // Owned NMI handler that never looks at the marker: the plain OS7 calls stay.
      if (vdpMarkerUnread) return;
      rewritten = chunk.map((entry) => {
        const call = callTarget(entry);
        return call && VRAM_GUARDED_ENTRY.has(call[2]) ? `${call[1]}call ${VRAM_GUARDED_ENTRY.get(call[2])}` : entry;
      });
    }
    body.splice(start, chunk.length, ...rewritten);
    if (rewritten.some((entry, index) => entry !== chunk[index]) || rewritten.length !== chunk.length) noteVdpGuardedLine(vramGuardChunkLine);
    vramGuardChunkStart = body.length;
  }

  // Statement compilers that can emit a register write go through these wrappers. The NMI state is
  // read when the statement has been compiled and before its own effect is recorded.
  const withVdpRegisterGuardPolicy = (compileStatement) => (statementArgs) => {
    const result = compileStatement(statementArgs);
    if (result?.handled && result.ok && result.lines) {
      result.lines = applyVdpRegisterGuardPolicy(result.lines, nmiKnownOffNow());
    }
    return result;
  };
  // Mode statements (`text screen`, `tile screen`, `mode 2 screen`, `picture screen`,
  // `bitmap screen`, `multicolor screen`, `graphics mode 1 text`) write up to eight registers
  // through OS7 and fill tables, and every one of them leaves the VDP interrupt off (R1 = $82 or
  // $8A). Where the interrupt may be on when the statement starts, it is turned off first with
  // one guarded register write; the rest of the statement then runs as it does in start-up code.
  const compileDisplayGraphicsSpriteStatementBase = (statementArgs) => {
    const result = handleDisplayGraphicsSpriteStatement(statementArgs);
    if (!result?.handled || !result.ok || !result.lines) return result;
    const classification = classifyVdpR1SemanticStatement(String(statementArgs?.line || "").trim());
    if (classification?.kind !== "authoritative" || classification.label === "coleco options") return result;
    if (nmiKnownOffNow() || vdpMarkerUnread) return result;
    if (!!buildContext?.capabilities?.includes("eos") && !buildContext.capabilities.includes("os7")) return result;
    return { ...result, lines: ["    call AMY_DISABLE_NMI", ...result.lines] };
  };
  const compileDisplayGraphicsSpriteGuarded = withVdpRegisterGuardPolicy(compileDisplayGraphicsSpriteStatementBase);
  const compileVramTextGuarded = withVdpRegisterGuardPolicy(handleVramTextStatement);

  function addCompilerWarning(message) {
    const text = String(message || "").trim();
    if (!text || compilerWarningSet.has(text)) return;
    compilerWarningSet.add(text);
    compilerWarnings.push(text);
  }

  function resetVdpR1ModifierContexts() {
    vdpR1ModifierContexts = [];
  }
  function resetKnownVdpR1Value() {
    knownVdpR1Value = null;
    lastAuthoritativeR1Baseline = null;
    lastAuthoritativeR1Label = null;
    lastAuthoritativeR1Line = null;
  }
  function resetBufferedVdpR1PureModifiers() {
    bufferedVdpR1PureModifiers = [];
    bufferedVdpR1StartValue = null;
  }
  function resetVdpR1SemanticTracking() {
    resetVdpR1ModifierContexts();
    resetKnownVdpR1Value();
    resetBufferedVdpR1PureModifiers();
  }

  function isBufferableVdpR1PureModifier(classification) {
    return classification?.kind === "modifier" && classification.category !== "nmi";
  }

  function flushBufferedVdpR1PureModifiers() {
    if (!bufferedVdpR1PureModifiers.length) return;
    if (
      bufferedVdpR1StartValue !== null &&
      knownVdpR1Value !== null &&
      knownVdpR1Value === bufferedVdpR1StartValue
    ) {
      const preview = bufferedVdpR1PureModifiers
        .map((entry) => `${entry.label} (line ${entry.lineNumber})`)
        .slice(0, 4);
      const hiddenCount = bufferedVdpR1PureModifiers.length - preview.length;
      const modifierText = hiddenCount > 0
        ? `${preview.join(", ")}, and ${hiddenCount} more`
        : preview.join(", ");
      addCompilerWarning(`Earlier pure R1 modifiers (${modifierText}) collectively return to the active mode baseline, so they are omitted from generated ASM.`);
      resetBufferedVdpR1PureModifiers();
      return;
    }
    for (const entry of bufferedVdpR1PureModifiers) {
      body.push(...(entry.guardOff ? rawForms.rewriteGuardOffCalls(entry.lines, false) : entry.lines));
    }
    resetBufferedVdpR1PureModifiers();
  }

  function discardBufferedVdpR1PureModifiersBecauseOfAuthoritative(authoritativeLabel) {
    if (!bufferedVdpR1PureModifiers.length) return;
    const preview = bufferedVdpR1PureModifiers
      .map((entry) => `${entry.label} (line ${entry.lineNumber})`)
      .slice(0, 4);
    const hiddenCount = bufferedVdpR1PureModifiers.length - preview.length;
    const modifierText = hiddenCount > 0
      ? `${preview.join(", ")}, and ${hiddenCount} more`
      : preview.join(", ");
    addCompilerWarning(`${authoritativeLabel} makes earlier pure R1 modifiers redundant in this straight-line flow (${modifierText}), so they are omitted from generated ASM.`);
    resetBufferedVdpR1PureModifiers();
  }

  function classifyVdpR1SemanticStatement(line) {
    if (/^text\s+screen$/i.test(line)) {
      return { kind: "authoritative", label: "text screen" };
    }
    if (/^bitmap\s+screen(?:\s+color\s+.+)?$/i.test(line)) {
      return { kind: "authoritative", label: "bitmap screen" };
    }
    if (/^picture\s+screen$/i.test(line)) {
      return { kind: "authoritative", label: "picture screen" };
    }
    if (/^multicolor\s+screen$/i.test(line)) {
      return { kind: "authoritative", label: "multicolor screen" };
    }
    if (/^graphics\s+mode\s+1\s+text$/i.test(line)) {
      return { kind: "authoritative", label: "graphics mode 1 text" };
    }
    if (/^mode\s+2\s+screen$/i.test(line)) {
      return { kind: "authoritative", label: "mode 2 screen" };
    }
    if (/^tile\s+screen(?:\s+shared)?$/i.test(line)) {
      return { kind: "authoritative", label: "tile screen" };
    }
    if (/^show\s+coleco\s+options$/i.test(line)) {
      return { kind: "authoritative", label: "coleco options" };
    }
    if (/^sprites\s+8x8$/i.test(line)) {
      return { kind: "modifier", label: "sprites 8x8", category: "sprite_size" };
    }
    if (/^sprites\s+16x16$/i.test(line)) {
      return { kind: "modifier", label: "sprites 16x16", category: "sprite_size" };
    }
    if (/^sprites\s+simple$/i.test(line)) {
      return { kind: "modifier", label: "sprites simple", category: "sprite_zoom" };
    }
    if (/^sprites\s+double$/i.test(line)) {
      return { kind: "modifier", label: "sprites double", category: "sprite_zoom" };
    }
    if (/^screen\s+off(\s+no\s+nmi)?$/i.test(line)) {
      return { kind: "modifier", label: "screen off", category: "screen" };
    }
    if (/^screen\s+on\s+no\s+nmi$/i.test(line)) {
      return { kind: "modifier", label: "screen on no nmi", category: "screen_nmi" };
    }
    if (/^screen\s+on$/i.test(line)) {
      return { kind: "modifier", label: "screen on", category: "screen_nmi" };
    }
    if (/^display\s+off(?:\s+quiet)?$/i.test(line)) {
      return { kind: "modifier", label: "display off", category: "display" };
    }
    if (/^display\s+on$/i.test(line)) {
      return { kind: "modifier", label: "display on", category: "display" };
    }
    if (/^(nmi\s+off|disable\s+nmi)$/i.test(line)) {
      return { kind: "modifier", label: "nmi off", category: "nmi" };
    }
    if (/^(nmi\s+on|enable\s+nmi)$/i.test(line)) {
      return { kind: "modifier", label: "nmi on", category: "nmi" };
    }
    return null;
  }

  function trackVdpR1SemanticWarning(line, lineNumber) {
    const classification = classifyVdpR1SemanticStatement(line);
    if (!classification) return { suppressEmit: false };
    const knownBefore = knownVdpR1Value;
    const applyKnownEffect = () => {
      if (classification.kind === "authoritative") {
        if (classification.label === "multicolor screen") return 0x8A;
        if (classification.label === "coleco options") return 0xE0;
        return 0x82;
      }
      if (knownBefore === null) return null;
      switch (classification.label) {
        case "sprites 8x8": return knownBefore & 0xFD;
        case "sprites 16x16": return knownBefore | 0x02;
        case "sprites simple": return knownBefore & 0xFE;
        case "sprites double": return knownBefore | 0x01;
        case "screen off": return knownBefore & 0x9F;
        case "screen on no nmi": return (knownBefore | 0x40) & 0xDF;
        case "screen on": return knownBefore | 0x60;
        case "display off": return knownBefore & 0xBF;
        case "display on": return knownBefore | 0x40;
        case "nmi off": return knownBefore & 0xDF;
        case "nmi on": return knownBefore | 0x20;
        default: return null;
      }
    };
    const knownAfter = applyKnownEffect();
      if (classification.kind === "modifier") {
        let suppressEmit = false;
        const redundant = knownBefore !== null && knownAfter === knownBefore;
        const previousSameCategory = vdpR1ModifierContexts.find((entry) => entry.category === classification.category);
        if (
          classification.label === "display on" &&
          knownBefore !== null &&
          (knownBefore & 0x20) === 0
        ) {
          if (lastAuthoritativeR1Label) {
            addCompilerWarning(`display on only enables the display bit here; NMI remains disabled in the known VDP register 1 state after ${lastAuthoritativeR1Label} (line ${lastAuthoritativeR1Line}). If this is the end of a hidden loading/setup phase, prefer screen on so display and NMI resume together.`);
          } else {
            addCompilerWarning("display on only enables the display bit here; NMI remains disabled in the known VDP register 1 state. In normal Amy code, prefer screen on unless you intentionally want display without enabling NMI.");
          }
        }
        if (
          classification.label === "display off" &&
          knownBefore !== null &&
          (knownBefore & 0x20) !== 0
        ) {
          addCompilerWarning("display off only disables the display bit here; NMI remains enabled in the known VDP register 1 state. In normal Amy code, prefer screen off unless you intentionally want a blank display with interrupts still running.");
        }
        // Redundant pure modifiers are already removed below. Reporting every
        // routine startup choice obscures actionable display/NMI diagnostics.
        if (previousSameCategory && previousSameCategory.label !== classification.label && classification.category !== "nmi") {
          addCompilerWarning(`${classification.label} supersedes earlier ${previousSameCategory.label} (line ${previousSameCategory.lineNumber}) for the same VDP register 1 setting category in this straight-line flow.`);
        }
        vdpR1ModifierContexts = vdpR1ModifierContexts.filter((entry) => entry.category !== classification.category);
        vdpR1ModifierContexts.push({
          category: classification.category,
        label: classification.label,
        lineNumber
      });
      knownVdpR1Value = knownAfter;
      return { suppressEmit, knownBefore, redundant };
    }
    if (classification.kind === "authoritative" && vdpR1ModifierContexts.length) {
      const modifierPreview = vdpR1ModifierContexts
        .map((entry) => `${entry.label} (line ${entry.lineNumber})`)
        .slice(0, 4);
      const hiddenCount = vdpR1ModifierContexts.length - modifierPreview.length;
      const modifierText = hiddenCount > 0
        ? `${modifierPreview.join(", ")}, and ${hiddenCount} more`
        : modifierPreview.join(", ");
      addCompilerWarning(
        `${classification.label} resets VDP register 1 to its mode baseline and may override earlier R1 modifiers (${modifierText}); if you want those final R1 settings to stick, place them after ${classification.label}.`
      );
      resetVdpR1ModifierContexts();
    }
    knownVdpR1Value = knownAfter;
    if (classification.kind === "authoritative") {
      lastAuthoritativeR1Baseline = knownAfter;
      lastAuthoritativeR1Label = classification.label;
      lastAuthoritativeR1Line = lineNumber;
    }
    return { suppressEmit: false };
  }

  function emitSafeCall(funcName, liveRegs) {
    return emitSafeCallCore(funcName, liveRegs);
  }

  function isValidSymbolName(name) {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
  }

  const RESERVED_AMY_IDENTIFIERS = new Set([
    "and", "or", "not",
    "if", "then", "else", "elseif",
    "do", "loop", "while", "until",
    "for", "to", "step", "next", "downto",
    "select", "case",
    "goto", "return", "exit", "continue",
    "sub", "function",
    "const",
    "data", "restore", "read", "memory", "asset", "codec", "picture", "bitmap", "sprite16", "cartridge", "bank", "overlay",
    "screen", "display", "nmi", "graphics", "text", "cls", "print", "put", "fill",
    "vpoke", "vpeek", "vram", "decompress", "copy", "define", "show",
    "sprites", "sprite", "hitbox", "hide", "clear", "update", "swap", "wipe",
    "play", "stop", "mute", "sound", "song", "dsound", "tripcm",
    "enable", "disable", "reset", "spinner", "spinners",
    "random", "floor", "fraction", "highbyte", "lowbyte", "highword", "lowword", "sqrt", "log", "exp", "format",
    "fixed", "ufixed", "fixed32", "fp5", "float", "bool", "bcd", "u8", "u16", "u32", "i8", "i16", "i32",
    "joypad", "keypad", "vdp", "status", "frame",
    "on", "wait", "choose", "fire",
    "true", "false"
  ]);

  function lowerName(name) {
    return String(name || "").toLowerCase();
  }

  function setHasInsensitive(set, name) {
    const probe = lowerName(name);
    for (const value of set) {
      if (lowerName(value) === probe) return true;
    }
    return false;
  }

  function mapHasInsensitive(map, name) {
    const probe = lowerName(name);
    for (const key of map.keys()) {
      if (lowerName(key) === probe) return true;
    }
    return false;
  }

  function findInsensitiveName(collection, name) {
    const probe = lowerName(name);
    const names = collection instanceof Map ? collection.keys() : collection.values();
    for (const candidate of names) {
      if (lowerName(candidate) === probe) return candidate;
    }
    return null;
  }

  function isReservedAmyIdentifier(name) {
    return RESERVED_AMY_IDENTIFIERS.has(lowerName(name));
  }

  function describeGlobalNameCollision(name) {
    if (isReservedAmyIdentifier(name)) return "reserved Amy keyword or builtin";
    const collision = (kind, collection) => {
      const original = findInsensitiveName(collection, name);
      return original === null ? null : `${kind} '${original}'`;
    };
    return collision("record type", recordTypes)
      || collision("tile type", tileTypes)
      || collision("hitbox", hitboxes)
      || collision("timer", amyTimers)
      || collision("constant", symbols)
      || collision("variable", runtimeVars)
      || collision("data block", dataBlocks)
      || collision("data block", dataLengths)
      || collision("asset", assetAsmSymbols)
      || collision("subroutine/function", procAsmSymbols)
      || collision("subroutine/function", procSignatures)
      || collision("subroutine/function", functionReturnTypes)
      || collision("label", labelAsmSymbols);
  }

  function validateGlobalUserName(name, role, rawLine) {
    if (!isValidSymbolName(name)) return `Invalid ${role} name: ${rawLine}`;
    const collision = describeGlobalNameCollision(name);
    if (collision) return `${role} name '${name}' collides with existing ${collision}; Amy names are case-insensitive: ${rawLine}`;
    return null;
  }

  function isSupportedRecordTypeName(name) {
    return mapHasInsensitive(recordTypes, name);
  }

  function getRecordTypeInfo(name) {
    const probe = lowerName(name);
    for (const [key, value] of recordTypes.entries()) {
      if (lowerName(key) === probe) return value;
    }
    return null;
  }

  function getTileTypeInfo(name) {
    const probe = lowerName(name);
    for (const [key, value] of tileTypes.entries()) {
      if (lowerName(key) === probe) return value;
    }
    return null;
  }

  function getHitboxInfo(name) {
    const probe = lowerName(name);
    for (const [key, value] of hitboxes.entries()) {
      if (lowerName(key) === probe) return value;
    }
    return null;
  }

  function isSafeExpression(expr) {
    return /^[A-Za-z0-9_$%&|^~+\-*/()<>=!.,'"\[\]\s]+$/.test(expr);
  }

  function normalizeExpression(expr) {
    return String(expr)
      .replace(/\btrue\b/gi, "1")
      .replace(/\bfalse\b/gi, "0");
  }

  function decodeCartridgeTitleBytes(bytes) {
    const out = [];
    for (let index = 0; index < bytes.length; index += 1) {
      const value = bytes[index] & 0xFF;
      if (value === 0x1D) {
        out.push("{c}");
        continue;
      }
      if (value === 0x1E && (bytes[index + 1] & 0xFF) === 0x1F) {
        out.push("{tm}");
        index += 1;
        continue;
      }
      if (value >= 0x20 && value <= 0x7E) {
        out.push(String.fromCharCode(value));
        continue;
      }
      out.push(`{byte:${value.toString(16).toUpperCase().padStart(2, "0")}}`);
    }
    return out.join("");
  }

  function parseCartridgeDirective(rawText, rawLine) {
    return parseCartridgeDirectiveCore(rawText, rawLine, decodeCartridgeTitleBytes);
  }

  function parseExpressionAst(expr) {
    const normalized = normalizeExpression(expr);
    const withByteComponents = normalized.replace(
      /\b(highbyte|lowbyte)\s+([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?)/gi,
      "$1($2)"
    );
    return parseExpressionAstCore(withByteComponents, normalizeExpression);
  }

  function renderExpressionAst(node) {
    return renderExpressionAstCore(node);
  }

  const sourceTypeAliases = new Map();
  const {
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
  } = createTypeSymbolHelpers({
    lowerName,
    isValidSymbolName,
    isReservedAmyIdentifier,
    describeGlobalNameCollision,
    normalizeExpression,
    getRuntimeInfo: (...args) => getRuntimeInfo(...args),
    scopedRuntimeName: (...args) => scopedRuntimeName(...args),
    runtimeTypeSize: (...args) => runtimeTypeSize(...args),
    constAsmSymbols,
    dataAsmSymbols,
    assetAsmSymbols,
    procAsmSymbols,
    labelAsmSymbols,
    userVarAsmSymbols,
    userAsmNames,
    inlineAsmSymbols,
    sourceTypeAliases
  });

  function findUnknownValueIdentifier(expression) {
    const source = String(expression || "")
      .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, " ");
    const identifierPattern = /[A-Za-z_][A-Za-z0-9_]*/g;
    for (const match of source.matchAll(identifierPattern)) {
      const name = match[0];
      const offset = match.index || 0;
      const before = source.slice(0, offset);
      const after = source.slice(offset + name.length);
      if (/[$@.]\s*$/.test(before) || /^\s*\(/.test(after)) continue;
      if (isReservedAmyIdentifier(name)) continue;
      // Operator words are part of the formula, not names that can be unknown.
      if (/^(?:mod|and|or|xor|not|shl|shr)$/i.test(name)) continue;
      if (getRuntimeInfo(name) || resolveNamedAsmSymbol(name) || describeGlobalNameCollision(name)) continue;
      return name;
    }
    return null;
  }

  function formatHex16(value) {
    return `$${value.toString(16).toUpperCase().padStart(4, "0")}`;
  }

  function analyzeStaticLocalProcCandidates() {
    const procBodies = new Map();
    const declaredRoutineNames = new Set();
    for (const candidateRaw of lines) {
      const candidate = stripAmyInlineComment(candidateRaw).trim();
      const declaration = candidate.match(/^(?:sub|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/i);
      if (declaration) declaredRoutineNames.add(lowerName(declaration[1]));
    }
    let scanInAsm = false;
    let scanProc = null;
    let scanProcHasParams = false;
    let scanProcIsFunction = false;
    let scanProcHasAsm = false;
    let scanBody = [];

    const finishProc = () => {
      if (!scanProc) return;
      procBodies.set(scanProc, {
        hasParams: scanProcHasParams,
        isFunction: scanProcIsFunction,
        body: scanBody
      });
      if (deps.experimentalRecordIx && !scanProcHasParams && !scanProcIsFunction && !scanProcHasAsm) {
        const meaningful = scanBody.map((entry) => stripAmyInlineComment(entry).trim()).filter(Boolean);
        const aliasCount = meaningful.filter((entry) => /^(?:with\s+each\b|__amy_array_iterator\b)/i.test(entry)).length;
        const forbidden = meaningful.some((entry) => {
          const invocation = entry.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\))?\s*$/i);
          const invokesDeclaredRoutine = [...declaredRoutineNames].some((name) => {
            const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return new RegExp(`\\b${escaped}\\s*\\(`, "i").test(entry)
              || new RegExp(`^${escaped}\\s*$`, "i").test(entry);
          });
          return /^(?:asm(?:\s+relax)?\s*\{|include\b|goto\b|on\s+frame\b|print\b|play\b|sound\b|music\b|wait\b|screen\b|v(?:poke|peek)\b|put\b|get\b|copy\b|fill\b|randomize\b)/i.test(entry)
            || /\b(?:peek|random|min|max|abs|absdiff)\s*\(/i.test(entry)
            || /(?:\*|\/|\bmod\b)/i.test(entry)
            || invokesDeclaredRoutine
            || (invocation && declaredRoutineNames.has(lowerName(invocation[1])));
        });
        if (aliasCount === 1 && !forbidden) recordIxProcCandidates.add(scanProc);
      }
      scanProc = null;
      scanProcHasParams = false;
      scanProcIsFunction = false;
      scanProcHasAsm = false;
      scanBody = [];
    };

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (recordDefinitionLineNumbers?.has(lineIndex)) continue;
      const rawLine = lines[lineIndex];
      const trimmed = stripAmyInlineComment(rawLine).trim();
      if (/^asm(?:\s+relax)?\s*\{$/i.test(trimmed)) {
        if (scanProc) scanProcHasAsm = true;
        scanInAsm = true;
        continue;
      }
      if (trimmed === "}" && scanInAsm) { scanInAsm = false; continue; }
      if (scanInAsm) continue;

      const subWithParams = trimmed.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*:?\s*$/i);
      const subBare = trimmed.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(\s*\))?\s*:?\s*$/i);
      const functionHeader = trimmed.match(/^function\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\([^)]*\))?\s+as\s+[A-Za-z_][A-Za-z0-9_]*\s*:?\s*$/i);
      if (subWithParams || subBare || functionHeader) {
        finishProc();
        scanProc = (subWithParams || subBare || functionHeader)[1];
        scanProcHasParams = !!subWithParams && subWithParams[2].trim().length > 0;
        scanProcIsFunction = !!functionHeader;
        continue;
      }
      if (/^end\s+sub$/i.test(trimmed)) {
        finishProc();
        continue;
      }
      if (scanProc) {
        if (/^return\b/i.test(trimmed) && scanProcIsFunction) {
          scanBody.push(trimmed);
          finishProc();
        } else {
          scanBody.push(trimmed);
        }
      }
    }
    finishProc();

    const eligibility = analyzeStaticAbiEligibility(lines, { resolveInclude: resolveStaticAbiInclude });
    for (const key of buildContext?.singleSourceBankedModule ? [] : eligibility.eligible) {
      const routine = eligibility.routines.get(key);
      if (!routine) continue;
      const name = routine.name;
      staticAbiProcCandidates.add(name);
      staticLocalProcCandidates.add(name);
      const sig = procSignatures.get(name) || [];
      const params = [];
      for (const param of sig) {
        const mangledName = `${name}_${param.name}`;
        const info = runtimeVars.get(mangledName);
        if (!info) continue;
        const asmName = allocateUserAsmSymbol("SPARM", mangledName);
        Object.assign(info, { storage: "static", asmName });
        delete info.address;
        delete info.offset;
        params.push({ ...param, asmName, mangledName });
      }
      staticAbiParams.set(name, params);
      const frame = procFrames.get(name);
      if (frame) frame.usesIxFrame = false;
    }
  }

  ({
    ensureProcLocalMap,
    ensureProcFrame,
    emitAdjustSpBy,
    emitCurrentProcReturnLines,
    bodyAlreadyEndsWith,
    emitCurrentProcReturnLinesIfNeeded,
    removeDeadReturnsAfterJumps,
    inlineSingleCallUserProcedures,
    simplifyStartTailForeverGoto,
    openStartProc,
    ensureImplicitStartForExecutable,
    getRuntimeInfo,
    scopedRuntimeName,
    runtimeTypeSize
  } = createProcHelpers({
    body,
    inferredMemoryCaps,
    startupSkip: machine.startupSkip,
    ownedNmi: Boolean(machine.rawNmi),
    hasRuntimeRamDeclarationsRef: {
      get: () => hasRuntimeRamDeclarations
    },
    hasRuntimeInitRef: {
      get: () => hasRuntimeInit
    },
    startRuntimeInitInsertIndexRef: {
      get: () => startRuntimeInitInsertIndex,
      set: (value) => { startRuntimeInitInsertIndex = value; }
    },
    currentProcRef: {
      get: () => currentProc,
      set: (value) => { currentProc = value; }
    },
    currentFunctionRef: {
      get: () => currentFunction,
      set: (value) => { currentFunction = value; }
    },
    openedImplicitStartRef: {
      get: () => openedImplicitStart,
      set: (value) => { openedImplicitStart = value; }
    },
    ensureProcAsmSymbol,
    ensureProcLocalMapStorage: procLocals,
    procAsmSymbols,
    procFrames,
    runtimeVars,
    nativeEos: buildContext?.platform === "adam-native-program"
  }));

  function installNativeEosRecordTypes() {
    if (!buildContext?.capabilities?.includes("eos")) return;
    const makeField = (name, declaredType, offset, size, options = {}) => ({
      name,
      declaredType,
      type: options.type || declaredType,
      offset,
      size,
      isArray: options.length != null,
      length: options.length ?? null,
      elementSize: options.elementSize || size,
      ...options
    });
    const eosDateFields = [
      makeField("Year", "u8", 0, 1, { type: "int8" }),
      makeField("Month", "u8", 1, 1, { type: "int8" }),
      makeField("Day", "u8", 2, 1, { type: "int8" })
    ];
    recordTypes.set("EosDate", {
      name: "EosDate",
      fields: new Map(eosDateFields.map((field) => [field.name, field])),
      orderedFields: eosDateFields,
      byteSize: 3,
      system: true
    });
    const fileFields = [
      makeField("Name", "u8", 0, 12, { type: "int8", length: 12, elementSize: 1 }),
      makeField("Attributes", "u8", 12, 1, { type: "int8" }),
      makeField("StartBlock", "u16", 13, 2, { type: "int16" }),
      makeField("Reserved", "u8", 15, 2, { type: "int8", length: 2, elementSize: 1 }),
      makeField("AllocatedBlocks", "u16", 17, 2, { type: "int16" }),
      makeField("UsedBlocks", "u16", 19, 2, { type: "int16" }),
      makeField("LastBlockBytes", "u16", 21, 2, { type: "int16" })
    ];
    const eosFile = {
      name: "EosFile",
      fields: new Map(fileFields.map((field) => [field.name, field])),
      orderedFields: fileFields,
      byteSize: 23,
      system: true
    };
    recordTypes.set(eosFile.name, eosFile);
    const entryFields = [
      ...fileFields,
      makeField("Metadata", "u8", 23, 3, { type: "int8", length: 3, elementSize: 1 })
    ];
    const eosDirectoryEntry = {
      name: "EosDirectoryEntry",
      fields: new Map(entryFields.map((field) => [field.name, field])),
      orderedFields: entryFields,
      byteSize: 26,
      system: true
    };
    recordTypes.set(eosDirectoryEntry.name, eosDirectoryEntry);
    const directoryFields = [
      makeField("Entries", "EosDirectoryEntry", 0, 1014, {
        type: "record",
        length: 39,
        elementSize: 26,
        recordTypeName: eosDirectoryEntry.name,
        recordInfo: eosDirectoryEntry
      }),
      makeField("Tail", "u8", 1014, 10, { type: "int8", length: 10, elementSize: 1 })
    ];
    recordTypes.set("EosDirectory", {
      name: "EosDirectory",
      fields: new Map(directoryFields.map((field) => [field.name, field])),
      orderedFields: directoryFields,
      byteSize: 1024,
      system: true
    });
    const adamNetPcbFields = [
      makeField("CommandStatus", "u8", 0, 1, { type: "int8" }),
      makeField("Address", "u16", 1, 2, { type: "int16" }),
      makeField("DeviceCount", "u8", 3, 1, { type: "int8" })
    ];
    recordTypes.set("AdamNetPcb", {
      name: "AdamNetPcb",
      fields: new Map(adamNetPcbFields.map((field) => [field.name, field])),
      orderedFields: adamNetPcbFields,
      byteSize: 4,
      system: true
    });
    const adamNetDcbFields = [
      makeField("CommandStatus", "u8", 0, 1, { type: "int8" }),
      makeField("BufferAddress", "u16", 1, 2, { type: "int16" }),
      makeField("BufferLength", "u16", 3, 2, { type: "int16" }),
      makeField("Block", "u32", 5, 4, { type: "u32" }),
      makeField("SecondaryId", "u8", 9, 1, { type: "int8" }),
      makeField("Reserved", "u8", 10, 4, { type: "int8", length: 4, elementSize: 1 }),
      makeField("RetryCount", "u16", 14, 2, { type: "int16" }),
      makeField("AddressCode", "u8", 16, 1, { type: "int8" }),
      makeField("MaximumLength", "u16", 17, 2, { type: "int16" }),
      makeField("DeviceType", "u8", 19, 1, { type: "int8" }),
      makeField("NodeStatus", "u8", 20, 1, { type: "int8" })
    ];
    recordTypes.set("AdamNetDcb", {
      name: "AdamNetDcb",
      fields: new Map(adamNetDcbFields.map((field) => [field.name, field])),
      orderedFields: adamNetDcbFields,
      byteSize: 21,
      system: true
    });
  }

  installNativeEosRecordTypes();

  function installFujinetRecordTypes() {
    if (!buildContext?.capabilities?.includes("fujinet")) return;
    const makeField = (name, offset, type, size) => ({
      name,
      declaredType: type === "int16" ? "u16" : "u8",
      type,
      offset,
      size,
      isArray: false,
      length: null,
      elementSize: size
    });
    const install = (name, fields, byteSize) => {
      recordTypes.set(name, {
        name,
        fields: new Map(fields.map((field) => [field.name, field])),
        orderedFields: fields,
        byteSize,
        system: true
      });
    };
    install("FujiNetStatus", [
      makeField("Waiting", 0, "int16", 2),
      makeField("Connected", 2, "int8", 1),
      makeField("Error", 3, "int8", 1)
    ], 4);
    install("FujiNetTime", ["Century", "Year", "Month", "Day", "Hour", "Minute", "Second"]
      .map((name, offset) => makeField(name, offset, "int8", 1)), 7);
  }

  installFujinetRecordTypes();

  function parseRecordDefinitions() {
    const simpleRecordFieldRe = /^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\[\s*(\d+|\$[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*)\s*\])?$/i;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const trimmed = stripAmyInlineComment(rawLine).trim();
      const recordStart = trimmed.match(/^(record|struct)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?\s*$/i);
      if (!recordStart) continue;
      const recordKeyword = recordStart[1].toLowerCase();
      if (recordKeyword === "struct") {
        return `'struct' was removed; use 'record ${recordStart[2]}:' ... 'end record': ${rawLine}`;
      }
      const endKeyword = "end record";
      const recordName = recordStart[2];
      const nameError = validateGlobalUserName(recordName, "Record type", rawLine);
      if (nameError) return nameError;
      const orderedFields = [];
      const fields = new Map();
      let offset = 0;
      recordDefinitionLineNumbers.add(lineIndex);
      let cursor = lineIndex + 1;
      let sawEnd = false;
      for (; cursor < lines.length; cursor += 1) {
        const fieldRaw = lines[cursor];
        const fieldLine = stripAmyInlineComment(fieldRaw).trim();
        recordDefinitionLineNumbers.add(cursor);
        if (!fieldLine) continue;
        if ((recordKeyword === "record" && /^end\s+record$/i.test(fieldLine)) ||
            (recordKeyword === "struct" && /^end\s+struct$/i.test(fieldLine))) {
          sawEnd = true;
          break;
        }
        const bcdFieldMatch = fieldLine.match(/^bcd\s+digits\s+(\d+|\$[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        const fieldMatch = bcdFieldMatch || fieldLine.match(simpleRecordFieldRe);
        if (!fieldMatch) {
          return `Invalid record field declaration: ${fieldRaw}`;
        }
        const declaredTypeToken = bcdFieldMatch ? "bcd" : fieldMatch[1];
        const declaredType = normalizeDeclaredType(declaredTypeToken.toLowerCase());
        const fieldName = fieldMatch[2];
        const hasArrayLength = !bcdFieldMatch && fieldMatch[3] !== undefined;
        const arrayLength = hasArrayLength
          ? resolveEarlyNumericConstant(fieldMatch[3], earlyCompileTimeConstants)
          : null;
        if (isReservedAmyIdentifier(fieldName)) {
          return `Record field '${fieldName}' collides with a reserved Amy keyword or builtin: ${fieldRaw}`;
        }
        if (!isValidSymbolName(fieldName) || fields.has(fieldName)) {
          return `Invalid or duplicate record field '${fieldName}': ${fieldRaw}`;
        }
        if (hasArrayLength && (!Number.isInteger(arrayLength) || arrayLength < 1 || arrayLength > 255)) {
          return `Record array fields require a compile-time constant length from 1 to 255: ${fieldRaw}`;
        }
        let fieldInfo = null;
        if (bcdFieldMatch) {
          const digitCount = resolveEarlyNumericConstant(bcdFieldMatch[1], earlyCompileTimeConstants);
          if (!Number.isInteger(digitCount) || digitCount < 1 || digitCount > 12) {
            return `BCD record fields require a compile-time digit count from 1 to 12: ${fieldRaw}`;
          }
          const byteCount = Math.ceil(digitCount / 2);
          fieldInfo = {
            name: fieldName,
            declaredType: "bcd",
            type: "bcd",
            kind: "bcd",
            digitCount,
            byteCount,
            offset,
            size: byteCount,
            isArray: false,
            length: null,
            elementSize: byteCount
          };
        } else if (isSupportedSourceTypeName(declaredTypeToken)) {
          if (!["u8", "i8", "u16", "i16", "u32", "i32", "fix8_8", "ufix8_8", "fix16_16", "boolean", "bool"].includes(declaredType)) {
            return `Record fields currently support u8, i8, u16, i16, u32, i32, fixed, ufixed, fixed32, bool, and previously defined record types: ${fieldRaw}`;
          }
          const runtimeType = normalizeRuntimeType(declaredType);
          const elementSize = runtimeTypeSize(runtimeType);
          const size = elementSize * (arrayLength || 1);
          fieldInfo = {
            name: fieldName,
            declaredType,
            type: runtimeType,
            offset,
            size,
            isArray: arrayLength !== null,
            length: arrayLength,
            elementSize
          };
        } else {
          const nestedRecordInfo = getRecordTypeInfo(declaredTypeToken);
          if (!nestedRecordInfo) {
            return `Unknown record field type '${declaredTypeToken}': ${fieldRaw}`;
          }
          const elementSize = nestedRecordInfo.byteSize;
          fieldInfo = {
            name: fieldName,
            declaredType: declaredTypeToken,
            type: "record",
            offset,
            size: elementSize * (arrayLength || 1),
            isArray: arrayLength !== null,
            length: arrayLength,
            elementSize,
            recordTypeName: nestedRecordInfo.name,
            recordInfo: nestedRecordInfo
          };
        }
        orderedFields.push(fieldInfo);
        fields.set(fieldName, fieldInfo);
        offset += fieldInfo.size;
      }
      if (!sawEnd) return `Record type '${recordName}' is missing '${endKeyword}'.`;
      recordTypes.set(recordName, {
        name: recordName,
        fields,
        orderedFields,
        byteSize: offset
      });
      lineIndex = cursor;
    }
    return null;
  }

  const recordDefinitionError = parseRecordDefinitions();
  if (recordDefinitionError) {
    return { ok: false, asmBody: "", log: recordDefinitionError };
  }

  function parseOverlayDefinitions() {
    let overlayCount = 0;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const trimmed = stripAmyInlineComment(rawLine).trim();
      const start = trimmed.match(/^overlay\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?\s*$/i);
      if (!start) continue;
      overlayCount += 1;
      if (overlayCount > 1) return `Amy overlay v1 supports one overlay group per program: ${rawLine}`;
      const name = start[1];
      if (lines.slice(lineIndex + 1).some((candidate) => /^memory\s+"[^"]+"$/i.test(stripAmyInlineComment(candidate).trim()))) {
        return `memory must be declared before overlay '${name}' so its physical RAM address cannot be reset later.`;
      }
      if (isReservedAmyIdentifier(name) || mapHasInsensitive(recordTypes, name)) {
        return `Invalid or duplicate overlay name '${name}': ${rawLine}`;
      }
      const parts = [];
      const partNames = new Set();
      let cursor = lineIndex + 1;
      let sawEnd = false;
      for (; cursor < lines.length; cursor += 1) {
        const partRaw = lines[cursor];
        const partLine = stripAmyInlineComment(partRaw).trim();
        recordDefinitionLineNumbers.add(cursor);
        if (!partLine) continue;
        if (/^end\s+overlay$/i.test(partLine)) {
          sawEnd = true;
          break;
        }
        const partMatch = partLine.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
        if (!partMatch) return `Invalid overlay part declaration: ${partRaw}`;
        const partName = partMatch[1];
        const partKey = lowerName(partName);
        if (partNames.has(partKey) || isReservedAmyIdentifier(partName)) {
          return `Invalid or duplicate overlay part '${partName}': ${partRaw}`;
        }
        const recordInfo = getRecordTypeInfo(partMatch[2]);
        if (!recordInfo) return `Overlay part '${partName}' requires a previously defined record type: ${partRaw}`;
        if (!Number.isInteger(recordInfo.byteSize) || recordInfo.byteSize < 1) {
          return `Overlay part '${partName}' requires a non-empty, fixed-size record type: ${partRaw}`;
        }
        partNames.add(partKey);
        parts.push({ name: partName, recordTypeName: recordInfo.name, recordInfo, byteSize: recordInfo.byteSize });
      }
      if (!sawEnd) return `Overlay '${name}' is missing 'end overlay'.`;
      if (parts.length < 2) return `Overlay '${name}' requires at least two mutually exclusive parts.`;
      overlayDefinitions.set(lineIndex, { name, parts });
      lineIndex = cursor;
    }
    return null;
  }

  const overlayDefinitionError = parseOverlayDefinitions();
  if (overlayDefinitionError) {
    return { ok: false, asmBody: "", log: overlayDefinitionError };
  }

  function parseEnumDefinitions() {
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const trimmed = stripAmyInlineComment(rawLine).trim();
      const enumStart = trimmed.match(/^enum\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?\s*$/i);
      if (!enumStart) continue;
      const enumName = enumStart[1];
      if (!isValidSymbolName(enumName) || isReservedAmyIdentifier(enumName)) {
        return `Invalid enum name '${enumName}': ${rawLine}`;
      }
      recordDefinitionLineNumbers.add(lineIndex);
      let cursor = lineIndex + 1;
      let sawEnd = false;
      let nextValueExpr = "0";
      for (; cursor < lines.length; cursor += 1) {
        const enumRaw = lines[cursor];
        const enumLine = stripAmyInlineComment(enumRaw).trim();
        recordDefinitionLineNumbers.add(cursor);
        if (!enumLine) continue;
        if (/^end\s+enum$/i.test(enumLine)) {
          sawEnd = true;
          break;
        }
        const entryMatch = enumLine.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*=\s*(.+))?$/);
        if (!entryMatch) return `Invalid enum value declaration: ${enumRaw}`;
        const name = entryMatch[1];
        const expr = normalizeExpression((entryMatch[2] || nextValueExpr).trim());
        const nameError = validateGlobalUserName(name, "Enum value", enumRaw);
        if (nameError) return nameError;
        if (!isSafeExpression(expr)) return `Invalid enum value declaration: ${enumRaw}`;
        symbols.add(name);
        compileTimeConstants.set(lowerName(name), expr);
        declarations.push(`${ensureConstAsmSymbol(name)} EQU ${rewriteUserSymbolsInExpression(expr)}`);
        const numericValue = tryEvaluateCompileTimeNumericExpression(expr);
        nextValueExpr = Number.isInteger(numericValue) ? String(numericValue + 1) : `(${expr}) + 1`;
      }
      if (!sawEnd) return `Enum '${enumName}' is missing 'end enum'.`;
      lineIndex = cursor;
    }
    return null;
  }

  const enumDefinitionError = parseEnumDefinitions();
  if (enumDefinitionError) {
    return { ok: false, asmBody: "", log: enumDefinitionError };
  }

  function splitRecordDataRow(text) {
    const values = [];
    let current = "";
    let depth = 0;
    let quoted = false;
    for (const ch of String(text)) {
      if (ch === '"') quoted = !quoted;
      if (!quoted) {
        if (ch === "(" || ch === "[") depth += 1;
        else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
        else if (ch === "," && depth === 0) {
          values.push(current.trim());
          current = "";
          continue;
        }
      }
      current += ch;
    }
    values.push(current.trim());
    return values;
  }

  function lowerRecordDataTables() {
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const start = stripAmyInlineComment(rawLine).trim().match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+records\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (!start) continue;
      const [, tableName, recordTypeName] = start;
      const recordInfo = getRecordTypeInfo(recordTypeName);
      if (!recordInfo) return `Unknown record type '${recordTypeName}' for data table '${tableName}'.`;
      if (recordInfo.orderedFields.some((field) => field.type !== "int8" || field.size !== 1)) {
        return `Record data tables v1 require only u8, i8, or bool fields; '${recordTypeName}' contains a wider or nested field.`;
      }
      let rowCount = 0;
      let cursor = lineIndex + 1;
      let sawEnd = false;
      for (; cursor < lines.length; cursor += 1) {
        const rowRaw = lines[cursor];
        const row = stripAmyInlineComment(rowRaw).trim();
        if (!row) continue;
        if (/^end\s+data$/i.test(row)) {
          sawEnd = true;
          break;
        }
        const values = splitRecordDataRow(row);
        if (values.length !== recordInfo.orderedFields.length) {
          return `Record data row for '${tableName}' needs ${recordInfo.orderedFields.length} fields, got ${values.length}: ${rowRaw}`;
        }
        for (let fieldIndex = 0; fieldIndex < values.length; fieldIndex += 1) {
          const value = normalizeExpression(values[fieldIndex]);
          const numeric = tryEvaluateConstantExpression(value);
          const field = recordInfo.orderedFields[fieldIndex];
          if (Number.isInteger(numeric)) {
            const signed = field.declaredType === "i8";
            const booleanField = field.declaredType === "bool" || field.declaredType === "boolean";
            const valid = signed
              ? numeric >= -128 && numeric <= 127
              : booleanField
                ? numeric === 0 || numeric === 1
                : numeric >= 0 && numeric <= 255;
            if (!valid) return `Value '${values[fieldIndex]}' does not fit ${field.declaredType} field ${recordTypeName}.${field.name}: ${rowRaw}`;
          }
        }
        lines[cursor] = values.map((value) => normalizeExpression(value)).join(",");
        rowCount += 1;
      }
      if (!sawEnd) return `Record data table '${tableName}' is missing 'end data'.`;
      if (!rowCount) return `Record data table '${tableName}' is empty.`;
      lines[lineIndex] = `data ${tableName} bytes`;
      dataRecordTables.set(tableName, {
        name: tableName,
        recordTypeName: recordInfo.name,
        recordSize: recordInfo.byteSize,
        rowCount,
        byteCount: rowCount * recordInfo.byteSize
      });
      lineIndex = cursor;
    }
    return null;
  }

  const recordDataTableError = lowerRecordDataTables();
  if (recordDataTableError) {
    return { ok: false, asmBody: "", log: recordDataTableError };
  }

  function parsePictureDefinitions() {
    const codecRe = "(amyz|amyzt|zx0|zx1|zx2|zx7|aplib|megalz|exomizer|upkr|msc1|dan1|dan2|dan3|mdkrle|pletter|lzf|bitbuster|nibble|rle|raw)";
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const trimmed = stripAmyInlineComment(rawLine).trim();
      if (/^picture\s+screen$/i.test(trimmed)) continue;
      const pictureStart = trimmed.match(/^picture\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?\s*$/i);
      if (!pictureStart) continue;
      const pictureName = pictureStart[1];
      const nameError = validateGlobalUserName(pictureName, "Picture", rawLine);
      if (nameError) return nameError;
      recordDefinitionLineNumbers.add(lineIndex);
      const components = new Map();
      let cursor = lineIndex + 1;
      let sawEnd = false;
      for (; cursor < lines.length; cursor += 1) {
        const componentRaw = lines[cursor];
        const componentLine = stripAmyInlineComment(componentRaw).trim();
        recordDefinitionLineNumbers.add(cursor);
        if (!componentLine) continue;
        if (/^end\s+picture$/i.test(componentLine)) {
          sawEnd = true;
          break;
        }
        const componentMatch = componentLine.match(new RegExp(`^(pattern_color|pattern|color|name)\\s+from\\s+"([^"]+)"(?:\\s+codec\\s+${codecRe})?$`, "i"));
        if (!componentMatch) return `Invalid picture component declaration: ${componentRaw}`;
        const component = componentMatch[1].toLowerCase();
        if (components.has(component)) return `Duplicate picture component '${component}' in ${pictureName}: ${componentRaw}`;
        const path = componentMatch[2];
        const codec = (componentMatch[3] || "raw").toLowerCase();
        const assetName = `${pictureName}_${component}`;
        if (component === "pattern_color" && codec !== "raw") {
          return `picture ${pictureName} pattern_color currently supports codec raw only: ${componentRaw}`;
        }
        ensureAssetAsmSymbol(assetName);
        assets.push({ name: assetName, path, codec });
        components.set(component, { component, assetName, path, codec });
      }
      if (!sawEnd) return `Picture '${pictureName}' is missing 'end picture'.`;
      if (!components.has("pattern") && !components.has("pattern_color")) {
        return `Picture '${pictureName}' needs a pattern or pattern_color component.`;
      }
      if (components.has("pattern") && !components.has("color")) {
        return `Picture '${pictureName}' needs a color component when pattern is separate.`;
      }
      symbols.add(pictureName);
      pictureDefinitions.set(pictureName, { name: pictureName, components });
      lineIndex = cursor;
    }
    return null;
  }

  const pictureDefinitionError = parsePictureDefinitions();
  if (pictureDefinitionError) {
    return { ok: false, asmBody: "", log: pictureDefinitionError };
  }

  function resolveTimerInterval(token, rawLine) {
    const normalized = normalizeExpression(String(token || "").trim());
    const evaluated = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression(normalized)
      : null;
    const numeric = evaluated !== null ? evaluated : parseNumericLiteral(normalized);
    if (!Number.isInteger(numeric) || numeric < 1 || numeric > 0xFFFF) {
      return { ok: false, value: 0, log: `timer interval must be a constant from 1 to 65535 ticks: ${rawLine}` };
    }
    return { ok: true, value: numeric, log: "" };
  }

  function getTimerInfo(name) {
    const probe = lowerName(name);
    for (const [key, value] of amyTimers.entries()) {
      if (lowerName(key) === probe) return value;
    }
    return null;
  }

  function emitSetTimerBytes(timer, activeValue) {
    const low = "$" + (timer.interval & 0xFF).toString(16).toUpperCase().padStart(2, "0");
    const high = "$" + ((timer.interval >> 8) & 0xFF).toString(16).toUpperCase().padStart(2, "0");
    const lines = [
      "    xor a",
      `    ld (${timer.activeLabel}),a`,
      `    ld hl,${timer.countLabel}`,
      `    ld (hl),${low}`,
      "    inc hl",
      `    ld (hl),${high}`,
      "    xor a",
      `    ld (${timer.signalLabel}),a`
    ];
    if (activeValue) {
      lines.push("    inc a", `    ld (${timer.activeLabel}),a`);
    }
    return lines;
  }

  function emitTimerTestAndConsume(name, falseLabel, rawLine) {
    const timer = getTimerInfo(name);
    if (!timer) return { ok: false, lines: [], log: `Unknown timer '${name}': ${rawLine}` };
    return {
      ok: true,
      lines: [
        `    ld a,(${timer.signalLabel})`,
        "    or a",
        `    jp z,${falseLabel}`,
        "    xor a",
        `    ld (${timer.signalLabel}),a`
      ],
      log: ""
    };
  }

  function defineAmyTimer(name, mode, interval, initiallyActive, rawLine) {
    const nameError = validateGlobalUserName(name, "Timer", rawLine);
    if (nameError) return { ok: false, log: nameError };
    const prefix = `${name}_timer`;
    let countAddress;
    let reloadAddress;
    let signalAddress;
    let activeAddress;
    try {
      countAddress = reserveRam(`${prefix}_count`, 2, rawLine.trim());
      reloadAddress = reserveRam(`${prefix}_reload`, 2, rawLine.trim());
      signalAddress = reserveRam(`${prefix}_signal`, 1, rawLine.trim());
      activeAddress = reserveRam(`${prefix}_active`, 1, rawLine.trim());
    } catch (error) {
      return { ok: false, log: String(error.message || error) };
    }
    const countLabel = ensureUserVarAsmSymbol(`${prefix}_count`);
    const reloadLabel = ensureUserVarAsmSymbol(`${prefix}_reload`);
    const signalLabel = ensureUserVarAsmSymbol(`${prefix}_signal`);
    const activeLabel = ensureUserVarAsmSymbol(`${prefix}_active`);
    runtimeDeclarations.push(`${countLabel} EQU ${formatHex16(countAddress)}`);
    runtimeDeclarations.push(`${reloadLabel} EQU ${formatHex16(reloadAddress)}`);
    runtimeDeclarations.push(`${signalLabel} EQU ${formatHex16(signalAddress)}`);
    runtimeDeclarations.push(`${activeLabel} EQU ${formatHex16(activeAddress)}`);
    runtimeInitRecords.push({ address: countAddress, bytes: [interval & 0xFF, (interval >> 8) & 0xFF] });
    runtimeInitRecords.push({ address: reloadAddress, bytes: [interval & 0xFF, (interval >> 8) & 0xFF] });
    runtimeInitRecords.push({ address: signalAddress, bytes: [0] });
    runtimeInitRecords.push({ address: activeAddress, bytes: [initiallyActive ? 1 : 0] });
    hasRuntimeInit = true;
    hasRuntimeRamDeclarations = true;
    const timer = { name, mode, interval, initiallyActive, countLabel, reloadLabel, signalLabel, activeLabel };
    amyTimers.set(name, timer);
    return { ok: true, log: "" };
  }

  function precomputeSprite16DataLengths() {
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      const trimmed = stripAmyInlineComment(rawLine).trim();
      const dataStart = trimmed.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+sprite16$/i);
      if (!dataStart) continue;
      const name = dataStart[1];
      let rowCount = 0;
      for (let cursor = lineIndex + 1; cursor < lines.length; cursor += 1) {
        const dataLine = stripAmyInlineComment(lines[cursor]).trim();
        if (/^end\s+data$/i.test(dataLine)) break;
        if (/^(?:bitmap\s+)?\"([^\"]+)\"$/i.test(dataLine)) rowCount += 1;
      }
      if (rowCount > 0 && (rowCount % 16) === 0) {
        precomputedSprite16Lengths.set(name, (rowCount / 16) * 32);
      }
    }
  }

  precomputeSprite16DataLengths();

  // Pictures and banked uploads use the same managed wrapper as `copy ... to vram`. The former
  // inline form (50 bytes per use) set NO_NMI and read the VDP status after re-enabling the
  // interrupt, so a VBlank that became pending during the upload was acknowledged without its
  // frame service. Where NMI is known off no wrapper is needed at all.
  function wrapVramUploadLines(lines) {
    if (nmiKnownOffNow()) return lines;
    return ["    call AMY_VRAM_BEGIN", ...lines, "    call AMY_VRAM_END"];
  }
  function emitPictureComponentToVram(component, target, byteCount) {
    const assetLabel = `Asset_${component.assetName}`;
    const targetLabel = { pattern: "VRAM_PATTERN", color: "VRAM_COLOR", name: "VRAM_NAME" }[target];
    const codec = component.codec === "rle" ? "mdkrle" : component.codec;
    if (!codec || codec === "raw") {
      return [
        `    ld hl,${assetLabel}`,
        `    ld de,${targetLabel}`,
        `    ld bc,${byteCount}`,
        "    call AMY_COPY_BYTES_TO_VRAM"
      ];
    }
    return [
      `    ld hl,${assetLabel}`,
      `    ld de,${targetLabel}`,
      `    call ${codec}_decompress`
    ];
  }

  function emitUploadPicture(name, rawLine, options = {}) {
    const picture = pictureDefinitions.get(name);
    const wrapUpload = options.keepNmi
      ? (lines) => lines
      : wrapVramUploadLines;
    if (!picture) return { ok: false, lines: [], log: `Unknown picture '${name}': ${rawLine}` };
    const pc = picture.components.get("pattern_color");
    if (pc) {
      return {
        ok: true,
        lines: wrapUpload([
          `    ld hl,Asset_${pc.assetName}`,
          "    ld de,VRAM_PATTERN",
          "    ld bc,6144",
          "    call AMY_COPY_BYTES_TO_VRAM",
          `    ld hl,Asset_${pc.assetName}+6144`,
          "    ld de,VRAM_COLOR",
          "    ld bc,6144",
          "    call AMY_COPY_BYTES_TO_VRAM",
          "    ld d,3",
          "    call AMY_LOAD_SEQUENTIAL_NAME_TABLE"
        ])
      };
    }
    const pattern = picture.components.get("pattern");
    const color = picture.components.get("color");
    const nameTable = picture.components.get("name");
    const lines = [
      ...emitPictureComponentToVram(pattern, "pattern", 6144),
      ...emitPictureComponentToVram(color, "color", 6144)
    ];
    if (nameTable) lines.push(...emitPictureComponentToVram(nameTable, "name", 768));
    else lines.push("    ld d,3", "    call AMY_LOAD_SEQUENTIAL_NAME_TABLE");
    return { ok: true, lines: wrapUpload(lines) };
  }

  function emitShowPicture(name, rawLine) {
    const uploaded = emitUploadPicture(name, rawLine);
    if (!uploaded.ok) return uploaded;
    return {
      ok: true,
      lines: applyVdpRegisterGuardPolicy([
        "    call AMY_SCREEN_OFF_NO_NMI",
        "    call AMY_SET_BITMAP_GRAPHICS_MODE",
        ...uploaded.lines,
        "    call AMY_SCREEN_ON_NMI"
      ], nmiKnownOffNow())
    };
  }

  function resolveDeclaredValueType(token) {
    const builtinInput = parseBuiltinInputRef(token);
    if (builtinInput) return normalizeDeclaredType(builtinInput.declaredType);
    const recordField = parseRecordFieldRef?.(token);
    if (recordField) return normalizeDeclaredType(recordField.fieldInfo.declaredType || recordField.fieldInfo.type);
    const invocation = parseRoutineInvocation(token);
    if (invocation) {
      const retInfo = functionReturnTypes.get(invocation.name);
      if (!retInfo) return null;
      return normalizeDeclaredType(retInfo.declaredType || retInfo.returnType);
    }
    const arrayRef = parseArrayRef(token);
    if (arrayRef) {
      if (dataLengths.has(arrayRef.name)) return "u8";
      if (dataWordTables.has(arrayRef.name)) return "u16";
      const info = getRuntimeInfo(arrayRef.name);
      if (!info) return null;
      if (info.kind === "array") return normalizeDeclaredType(info.declaredType || info.elementType || info.type);
      if (info.kind === "bcd_array") return "bcd";
      if (info.kind === "bcd") return "u8";
      return null;
    }
    const fixPart = parseFix8_8Component(token);
    if (fixPart) {
      const declared = resolveDeclaredValueType(fixPart.valueToken);
      if (isAnyFixedDeclaredType(declared)) return "u8";
    }
    const wordBytePart = parseWordByteComponent(token);
    if (wordBytePart) {
      const declared = resolveDeclaredValueType(wordBytePart.valueToken);
      if (declared === "u16" || declared === "i16" || isAnyFixedDeclaredType(declared)) return "u8";
    }
    const dwordWordPart = parseDwordWordComponent(token);
    if (dwordWordPart) {
      const declared = resolveDeclaredValueType(dwordWordPart.valueToken);
      if (declared === "u32" || declared === "i32") return "u16";
    }
    const implicitFn = getImplicitNoArgFunctionInvocation(token);
    const info = getRuntimeInfo(token);
    if (!info && implicitFn) return normalizeDeclaredType(implicitFn.declaredType || implicitFn.returnType);
    if (!info || info.kind === "array") return null;
    return normalizeDeclaredType(info.declaredType || info.type);
  }

  function isSignedDeclaredType(type) {
    const lowered = normalizeDeclaredType(type);
    return lowered === "i8" || lowered === "i16" || lowered === "i32" || lowered === "fix8_8" || lowered === "fix16_16";
  }

  function declaredTypeBitWidth(type) {
    const lowered = normalizeDeclaredType(type);
    if (lowered === "u8" || lowered === "i8" || lowered === "boolean") return 8;
    if (lowered === "u16" || lowered === "i16" || lowered === "fix8_8" || lowered === "ufix8_8") return 16;
    if (lowered === "u32" || lowered === "i32" || lowered === "fix16_16") return 32;
    if (lowered === "fp5") return 40;
    return 0;
  }

  function declaredTypeForWidth(widthBits, signed, sourceType = null) {
    const normalizedSource = normalizeDeclaredType(sourceType);
    if (normalizedSource === "fix8_8" && widthBits === 16) return "fix8_8";
    if (normalizedSource === "ufix8_8" && widthBits === 16 && !signed) return "ufix8_8";
    if (normalizedSource === "fix16_16" && widthBits === 32) return "fix16_16";
    if (normalizedSource === "fp5") return "fp5";
    if (widthBits <= 8) return signed ? "i8" : "u8";
    if (widthBits <= 16) return signed ? "i16" : "u16";
    return signed ? "i32" : "u32";
  }

  function runtimeTypeForDeclaredType(type) {
    const lowered = normalizeDeclaredType(type);
    if (lowered === "fp5") return "fp5";
    if (lowered === "u32" || lowered === "i32" || lowered === "fix16_16") return "i32";
    if (declaredTypeBitWidth(lowered) <= 8) return "int8";
    return "int16";
  }

  function inferLiteralDeclaredType(valueToken) {
    const literalValue = parseNumericLiteral(valueToken);
    if (literalValue === null) return null;
    if (literalValue < 0) {
      if (literalValue >= -128) return "i8";
      if (literalValue >= -32768) return "i16";
      return "i32";
    }
    if (literalValue <= 0xFF) return "u8";
    if (literalValue <= 0xFFFF) return "u16";
    return "u32";
  }

  function tryEvaluateAstInteger(node) {
    if (!node) return null;
    const value = tryEvaluateCompileTimeNumericExpression(renderExpressionAst(node));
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

  function resolveAbsdiffDomains(leftNode, rightNode, leftType, rightType) {
    let leftSigned = isSignedDeclaredType(leftType.declaredType);
    let rightSigned = isSignedDeclaredType(rightType.declaredType);
    if (leftSigned === rightSigned) return { leftSigned, rightSigned };
    const leftValue = tryEvaluateAstInteger(leftNode);
    const rightValue = tryEvaluateAstInteger(rightNode);
    if (leftValue !== null && rightValue === null && valueFitsDeclaredDomain(leftValue, rightType.declaredType)) {
      leftSigned = rightSigned;
    } else if (rightValue !== null && leftValue === null && valueFitsDeclaredDomain(rightValue, leftType.declaredType)) {
      rightSigned = leftSigned;
    } else if (leftValue !== null && rightValue !== null) {
      const magnitude = Math.abs(leftValue - rightValue);
      if (magnitude <= 0xFFFF) return { leftSigned: false, rightSigned: false, constantMagnitude: magnitude };
    }
    if (leftSigned !== rightSigned) return null;
    return { leftSigned, rightSigned };
  }

  function mergeDeclaredTypes(leftType, rightType, preferredDeclaredType = null, op = null) {
    const normalizedLeft = normalizeDeclaredType(leftType);
    const normalizedRight = normalizeDeclaredType(rightType);
    const normalizedPreferred = normalizeDeclaredType(preferredDeclaredType);
    const leftWidth = declaredTypeBitWidth(normalizedLeft);
    const rightWidth = declaredTypeBitWidth(normalizedRight);
    const preferredWidth = declaredTypeBitWidth(normalizedPreferred);
    let width = Math.max(leftWidth, rightWidth, preferredWidth);
    if (!width) width = preferredWidth || leftWidth || rightWidth || 8;
    if (op === "<<" || op === ">>") {
      width = Math.max(leftWidth, preferredWidth) || width;
    }
    if (normalizedLeft === "fp5" || normalizedRight === "fp5" || normalizedPreferred === "fp5") {
      return "fp5";
    }
    const signed = isSignedDeclaredType(normalizedLeft) || isSignedDeclaredType(normalizedRight) || isSignedDeclaredType(normalizedPreferred);
    const sourceType = (op === "+" || op === "-") && (
      isAnyFixedDeclaredType(normalizedLeft)
      || isAnyFixedDeclaredType(normalizedRight)
      || isAnyFixedDeclaredType(normalizedPreferred)
    )
      ? (normalizedLeft === "fix16_16"
        || normalizedRight === "fix16_16"
        || normalizedPreferred === "fix16_16"
        ? "fix16_16"
        : normalizedLeft === "fix8_8"
          || normalizedRight === "fix8_8"
          || normalizedPreferred === "fix8_8"
          ? "fix8_8"
          : "ufix8_8")
      : normalizedPreferred || normalizedLeft || normalizedRight;
    return declaredTypeForWidth(width, signed, sourceType);
  }

  function resolveExpressionAstComputationType(node, preferredDeclaredType = null) {
    if (!node) return null;
    if (node.kind === "number") {
      const declaredType = mergeDeclaredTypes(inferLiteralDeclaredType(node.value), null, preferredDeclaredType);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    if (node.kind === "identifier") {
      const declaredType = mergeDeclaredTypes(resolveDeclaredValueType(node.name), null, preferredDeclaredType);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    if (node.kind === "call") {
      if (String(node.name || "").toLowerCase() === "peek" && node.args.length === 1) {
        return { declaredType: "u8", runtimeType: "int8" };
      }
      if (String(node.name || "").toLowerCase() === "random" && (node.args.length === 1 || node.args.length === 2)) {
        const bounds = node.args.map((arg) => tryEvaluateCompileTimeNumericExpression(renderExpressionAst(arg)));
        const needsWord = node.args.length === 1
          ? Number.isInteger(bounds[0]) && bounds[0] > 256
          : bounds.every(Number.isInteger) && (bounds[0] < 0 || bounds[1] > 255 || (bounds[1] - bounds[0] + 1) > 256);
        const declaredType = needsWord ? "u16" : "u8";
        return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
      }
      if (/^(?:min|max)$/i.test(String(node.name || "")) && node.args.length === 2) {
        const leftType = resolveExpressionAstComputationType(node.args[0]);
        const rightType = resolveExpressionAstComputationType(node.args[1]);
        const declaredType = mergeDeclaredTypes(leftType?.declaredType, rightType?.declaredType, preferredDeclaredType);
        return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
      }
      if (String(node.name || "").toLowerCase() === "absdiff" && node.args.length === 2) {
        const leftType = resolveExpressionAstComputationType(node.args[0]);
        const rightType = resolveExpressionAstComputationType(node.args[1]);
        if (!leftType || !rightType) return null;
        const domains = resolveAbsdiffDomains(node.args[0], node.args[1], leftType, rightType);
        if (!domains) return null;
        if (domains.constantMagnitude !== undefined) {
          const declaredType = domains.constantMagnitude <= 0xFF ? "u8" : "u16";
          return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
        }
        const width = Math.max(8, declaredTypeBitWidth(leftType.declaredType), declaredTypeBitWidth(rightType.declaredType));
        const hasSignedInput = domains.leftSigned || domains.rightSigned;
        const declaredType = width <= 8 && !hasSignedInput ? "u8" : "u16";
        return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
      }
      if (String(node.name || "").toLowerCase() === "abs" && node.args.length === 1) {
        const argType = resolveExpressionAstComputationType(node.args[0], preferredDeclaredType);
        if (!argType) return null;
        const width = Math.max(8, declaredTypeBitWidth(argType.declaredType));
        const declaredType = width <= 8 ? "u8" : "u16";
        return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
      }
      const declaredType = mergeDeclaredTypes(resolveDeclaredValueType(renderExpressionAst(node)), null, preferredDeclaredType);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    if (node.kind === "index") {
      const declaredType = mergeDeclaredTypes(resolveDeclaredValueType(`${node.name}[${renderExpressionAst(node.index)}]`), null, preferredDeclaredType);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    if (node.kind === "subscript") {
      const declaredType = mergeDeclaredTypes(resolveDeclaredValueType(renderExpressionAst(node)), null, preferredDeclaredType);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    if (node.kind === "member") {
      const declaredType = mergeDeclaredTypes(resolveDeclaredValueType(renderExpressionAst(node)), null, preferredDeclaredType);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    if (node.kind === "unary") {
      if (node.op === "~") {
        const exprType = resolveExpressionAstComputationType(node.expr, preferredDeclaredType);
        if (!exprType) return null;
        return exprType;
      }
      const constantValue = tryEvaluateAstInteger(node);
      const literalType = constantValue !== null ? inferLiteralDeclaredType(String(constantValue)) : null;
      let mergedType = mergeDeclaredTypes(literalType || resolveExpressionAstDeclaredType(node.expr), null, preferredDeclaredType);
      if (node.op === "-" && constantValue === null && !isSignedDeclaredType(mergedType)) {
        mergedType = declaredTypeForWidth(declaredTypeBitWidth(mergedType) || 8, true, mergedType);
      }
      return { declaredType: mergedType, runtimeType: runtimeTypeForDeclaredType(mergedType) };
    }
    if (node.kind === "binary") {
      const leftType = resolveExpressionAstComputationType(node.left);
      const rightType = resolveExpressionAstComputationType(node.right);
      if (node.op === "&") {
        const leftMask = tryEvaluateAstInteger(node.left);
        const rightMask = tryEvaluateAstInteger(node.right);
        const mask = leftMask !== null && leftMask >= 0 ? leftMask
          : rightMask !== null && rightMask >= 0 ? rightMask
          : null;
        if (mask !== null && mask <= 0xFFFF) {
          const source = leftMask !== null ? rightType : leftType;
          const width = Math.max(declaredTypeBitWidth(source?.declaredType), mask > 0xFF ? 16 : 8);
          const declaredType = declaredTypeForWidth(width, false);
          return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
        }
      }
      const needsWideIntermediate = (node.op === "/" || node.op === ">>")
        && node.left?.kind === "binary"
        && ["+", "-", "*"].includes(node.left.op)
        && declaredTypeBitWidth(preferredDeclaredType) <= 8;
      if (needsWideIntermediate) {
        const signed = isSignedDeclaredType(leftType?.declaredType)
          || isSignedDeclaredType(rightType?.declaredType)
          || isSignedDeclaredType(preferredDeclaredType);
        const declaredType = declaredTypeForWidth(16, signed);
        return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
      }
      if (node.op === "<<" || node.op === ">>") {
        const declaredType = mergeDeclaredTypes(leftType?.declaredType, null, preferredDeclaredType, node.op);
        return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
      }
      const declaredType = mergeDeclaredTypes(leftType?.declaredType, rightType?.declaredType, preferredDeclaredType, node.op);
      return { declaredType, runtimeType: runtimeTypeForDeclaredType(declaredType) };
    }
    return null;
  }

  function isByteValueType(type) {
    return type === "int8";
  }

  function isWordValueType(type) {
    return type === "int16";
  }

  function parseNumericLiteral(token) {
    const text = String(token).trim();
    if (/^-?[0-9]+$/.test(text)) return Number.parseInt(text, 10);
    if (/^-?\$[0-9A-Fa-f]+$/.test(text)) {
      const neg = text.startsWith("-");
      const digits = neg ? text.slice(2) : text.slice(1);
      const value = Number.parseInt(digits, 16);
      return neg ? -value : value;
    }
    return null;
  }

  function parseRawIntegerLiteral(token, maxBits) {
    const match = String(token).trim().match(/^raw\s+(\$[0-9A-Fa-f]+|0x[0-9A-Fa-f]+)$/i);
    if (!match) return null;
    const digits = match[1].startsWith("$") ? match[1].slice(1) : match[1].slice(2);
    const value = Number.parseInt(digits, 16);
    if (!Number.isInteger(value) || value < 0 || value > (2 ** maxBits) - 1) return null;
    return value;
  }

  function parseFixedPointLiteral(token) {
    const text = String(token).trim();
    const rawValue = parseRawIntegerLiteral(text, 16);
    if (rawValue !== null) return rawValue;
    if (/^-?[0-9]+(?:\.[0-9]+)?$/.test(text)) {
      const numeric = Number.parseFloat(text);
      if (!Number.isFinite(numeric)) return null;
      const scaled = Math.round(numeric * 256);
      if (scaled < -32768 || scaled > 65535) return null;
      return scaled;
    }
    const integerValue = parseNumericLiteral(text);
    if (integerValue === null || !Number.isInteger(integerValue)) return null;
    const scaled = integerValue << 8;
    if (scaled < -32768 || scaled > 65535) return null;
    return scaled;
  }

  function formatFixedPointLiteral16(value) {
    return formatHex16(Number(value) & 0xFFFF);
  }

  function parseFixedPointLiteral32(token) {
    const text = String(token).trim();
    const rawValue = parseRawIntegerLiteral(text, 32);
    if (rawValue !== null) return rawValue >>> 0;
    if (/^-?[0-9]+(?:\.[0-9]+)?$/.test(text)) {
      const numeric = Number.parseFloat(text);
      if (!Number.isFinite(numeric)) return null;
      const scaled = Math.round(numeric * 65536);
      if (scaled < -2147483648 || scaled > 2147483647) return null;
      return scaled;
    }
    const integerValue = parseNumericLiteral(text);
    if (integerValue === null || !Number.isInteger(integerValue)) return null;
    const scaled = integerValue * 65536;
    if (scaled < -2147483648 || scaled > 2147483647) return null;
    return scaled;
  }

  function parseFormulaAssignment(text) {
    const indexPattern = String.raw`(?:[^\[\]]+|\[[^\[\]]*\])+`;
    const targetPattern = String.raw`[A-Za-z_][A-Za-z0-9_]*(?:\[${indexPattern}\])?(?:\.[A-Za-z_][A-Za-z0-9_]*(?:\[${indexPattern}\])?)*`;
    const match = String(text).trim().match(new RegExp(`^(${targetPattern})\\s*(<<=|>>=|\\+=|-=|\\*=|/=|%=|\\^=|&=|\\|=|=)\\s*(.+)$`));
    if (!match) return null;
    if (match[2] === "=" && /^(?:get|read)\s+(?:char|tile|count|frame)\b/i.test(match[3].trim())) return null;
    return {
      target: match[1],
      op: match[2],
      value: normalizeExpression(match[3])
    };
  }

  // `mod` is Amy's spelling of the remainder operator; JavaScript's `%` has the
  // same truncating, sign-of-the-dividend result.
  function tryEvaluateConstantExpression(expr) {
    const normalized = normalizeExpression(String(expr).trim()).replace(/\bmod\b/gi, "%");
    if (!normalized || !isSafeExpression(normalized) || normalized.includes("[")) return null;
    const identifiers = normalized.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    if (identifiers.length) return null;
    const jsExpr = normalized.replace(/\$([0-9A-Fa-f]+)/g, "0x$1");
    try {
      const value = Function(`"use strict"; return (${jsExpr});`)();
      if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
      return value;
    } catch {
      return null;
    }
  }

  function tryEvaluateCompileTimeNumericExpression(expr, seen = new Set()) {
    const normalized = normalizeExpression(String(expr).trim()).replace(/\bmod\b/gi, "%");
    if (!normalized || !isSafeExpression(normalized) || normalized.includes("[")) return null;
    const directNumber = parseNumericLiteral(normalized);
    if (directNumber !== null) return directNumber;
    if (/^-?[0-9]+(?:\.[0-9]+)?$/.test(normalized)) {
      const numeric = Number.parseFloat(normalized);
      return Number.isFinite(numeric) ? numeric : null;
    }
    const identifiers = normalized.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    let expanded = normalized;
    for (const ident of identifiers) {
      const constantKey = lowerName(ident);
      if (!compileTimeConstants.has(constantKey)) return null;
      if (seen.has(constantKey)) return null;
      const nestedSeen = new Set(seen);
      nestedSeen.add(constantKey);
      const resolved = tryEvaluateCompileTimeNumericExpression(compileTimeConstants.get(constantKey), nestedSeen);
      if (resolved === null) return null;
      const escapedIdent = ident.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expanded = expanded.replace(new RegExp(`\\b${escapedIdent}\\b`, "g"), String(resolved));
    }
    if (!isSafeExpression(expanded) || expanded.includes("[")) return null;
    const jsExpr = expanded.replace(/\$([0-9A-Fa-f]+)/g, "0x$1");
    try {
      const value = Function(`"use strict"; return (${jsExpr});`)();
      return Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  function analyzeForStep(stepToken, defaultDirection = "up") {
    const constantValue = tryEvaluateConstantExpression(stepToken);
    if (constantValue !== null) {
      if (constantValue === 0) return { error: "FOR step cannot be zero." };
      return {
        direction: constantValue < 0 ? "down" : "up",
        magnitudeToken: String(Math.abs(constantValue))
      };
    }
    return {
      direction: defaultDirection,
      magnitudeToken: stepToken
    };
  }

  function captureForRuntimeValue(kind, depth, token, type, declaredType) {
    const procName = currentProc || "Start";
    const slotKey = `${procName}:${kind}:${depth}`;
    let slot = forRuntimeValueSlots.get(slotKey);
    if (!slot) {
      const id = nextForRuntimeValueSlot++;
      if (lowerName(procName) === "start" || staticLocalProcCandidates.has(procName)) {
        const asmName = `AMY_FOR_SLOT_${id}`;
        const owner = lowerName(procName) === "start" ? "main-program" : `non-recursive routine ${procName}`;
        const address = reserveRam(asmName, 2, `${owner} FOR ${kind}`);
        runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
        hasRuntimeRamDeclarations = true;
        slot = { id, address, asmName, aliases: new Map() };
      } else {
        const frame = ensureProcFrame(procName);
        frame.size += 2;
        frame.usesIxFrame = true;
        slot = { id, offset: -frame.size, aliases: new Map() };
      }
      forRuntimeValueSlots.set(slotKey, slot);
    }
    const normalizedDeclared = normalizeDeclaredType(declaredType || (type === "int8" ? "u8" : "u16"));
    const aliasKey = `${type}:${normalizedDeclared}`;
    let alias = slot.aliases.get(aliasKey);
    if (!alias) {
      alias = `AMY_FOR_${String(kind).toUpperCase()}_${slot.id}_${String(normalizedDeclared).toUpperCase()}`;
      runtimeVars.set(alias, slot.asmName
        ? {
            type,
            declaredType: normalizedDeclared,
            kind: normalizedDeclared,
            scope: "global",
            storage: "ram",
            address: slot.address,
            asmName: slot.asmName,
            internal: true
          }
        : {
            type,
            declaredType: normalizedDeclared,
            kind: normalizedDeclared,
            scope: procName,
            storage: "stack",
            offset: slot.offset,
            internal: true
          });
      slot.aliases.set(aliasKey, alias);
    }
    const lines = emitRuntimeStore(alias, token);
    if (!lines) return { error: `Unsupported runtime FOR ${kind} value: ${token}` };
    return { token: alias, lines };
  }

  function emitRandomBetweenInto(minToken, maxToken, target) {
    const info = getRuntimeInfo(target);
    if (!info || info.type !== "int8") return null;
    const retryLabel = makeGeneratedLabel("RandomRetry");
    const lines = [];
    const storeTarget = emitStoreInt8FromA(target);
    if (!storeTarget) return null;
    const maxInfo = getRuntimeInfo(maxToken);
    if (maxInfo) {
      if (maxInfo.type !== "int8") return null;
      lines.push(...emitLoadInt8Into("b", maxToken));
    } else {
      lines.push(`    ld b,${symbolOrValue(maxToken)}`);
    }
    const minInfo = getRuntimeInfo(minToken);
    if (minInfo) {
      if (minInfo.type !== "int8") return null;
      lines.push(...emitLoadInt8Into("c", minToken));
    } else {
      lines.push(`    ld c,${symbolOrValue(minToken)}`);
    }
    lines.push("    ld a,b");
    lines.push("    sub c");
    lines.push("    inc a");
    lines.push("    ld b,a");
    lines.push(`${retryLabel}:`);
    lines.push("    call AMY_RANDOM_U8");
    lines.push("    cp b");
    lines.push(`    jr nc,${retryLabel}`);
    lines.push("    add a,c");
    lines.push(...storeTarget);
    return lines;
  }

  function tryEvaluateByteConstantExpression(expr) {
    const value = tryEvaluateConstantExpression(expr);
    if (value === null || value < 0 || value > 0xFF) return null;
    return value;
  }

  function emitSqrtInt16Into(valueToken, targetToken) {
    const targetInfo = getRuntimeInfo(targetToken);
    if (!targetInfo || targetInfo.kind === "array" || targetInfo.type !== "int16") return null;
    const loadHL = emitLoadUnsignedInt16ValueIntoHL(valueToken);
    const storeTarget = emitStoreInt16FromHL(targetToken);
    if (!loadHL || !storeTarget) return null;
    return [...loadHL, "    call AMY_U16_SQRT", ...storeTarget];
  }

  function emitU32Zero(name) {
    const info = getRuntimeInfo(name);
    if (info && (info.kind === "u32" || info.kind === "i32")) {
      if (info.storage === "stack") {
        const scratch = ensureCompareScratch32();
        const storeTarget = emitStoreMemory32ToTarget(scratch.leftLabel, name);
        if (!storeTarget) return null;
        return [`    ld hl,${scratch.leftLabel}`, "    call AMY_U32_ZERO", ...storeTarget];
      }
      return [`    ld hl,${info.asmName}`, "    call AMY_U32_ZERO"];
    }
    const compatInfo = getU32Info(name);
    if (!compatInfo) return null;
    if (compatInfo.storage === "stack") {
      const scratch = ensureCompareScratch32();
      const storeTarget = emitStoreMemory32ToTarget(scratch.leftLabel, name);
      if (!storeTarget) return null;
      return [`    ld hl,${scratch.leftLabel}`, "    call AMY_U32_ZERO", ...storeTarget];
    }
    return [`    ld hl,${compatInfo.asmName}`, "    call AMY_U32_ZERO"];
  }

  function emitClearValue(name) {
    const info = getRuntimeInfo(name);
    const fieldRef = parseRecordFieldRef(name);
    const arrayRef = parseArrayRef(name);
    const arrayInfo = arrayRef ? getRuntimeInfo(arrayRef.name) : null;
    if (!info && !fieldRef && !arrayInfo) return null;
    if (arrayInfo?.kind === "bcd_array") return emitBcdClear(name);
    if (arrayInfo?.kind === "array" && arrayInfo.elementType === "fp5") return emitRuntimeStore(name, "0");
    if (fieldRef?.fieldInfo?.type === "bcd") return emitBcdClear(name);
    if (!info) return null;
    if (info.kind === "array") return null;
    if (info.kind === "bcd") return emitBcdClear(name);
    if (info.kind === "u32" || info.kind === "i32") return emitU32Zero(name);
    if (info.kind === "fp5" || info.type === "fp5") return emitRuntimeStore(name, "0");
    if (info.type === "int8") {
      const storeByte = emitStoreInt8FromA(name);
      if (!storeByte) return null;
      return ["    xor a", ...storeByte];
    }
    if (info.type === "int16") {
      const storeWord = emitStoreInt16FromHL(name);
      if (!storeWord) return null;
      return ["    ld hl,0", ...storeWord];
    }
    return null;
  }

  function emitU32Copy(srcName, dstName) {
    const srcInfo = getU32Info(srcName);
    const dstInfo = getU32Info(dstName);
    if (!srcInfo || !dstInfo) return null;
    if (srcInfo.storage === "stack" || dstInfo.storage === "stack") {
      const scratch = ensureCompareScratch32();
      const storeSource = emitStoreExtended32(srcName, scratch.leftLabel);
      const storeTarget = emitStoreMemory32ToTarget(scratch.leftLabel, dstName);
      if (!storeSource || !storeTarget) return null;
      return [...storeSource, ...storeTarget];
    }
    return [
      `    ld hl,${dstInfo.asmName}`,
      `    ld de,${srcInfo.asmName}`,
      "    call AMY_U32_COPY"
    ];
  }

  function emitDefineMode2Thirds(sourceLabel, startToken, countToken, rawLine, kind) {
    const sourceMatch = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s*\+\s*(.+))?$/.exec(String(sourceLabel).trim());
    if (!sourceMatch) {
      return { ok: false, asmLines: [], log: "define " + kind + " requires a data source with an optional constant byte offset: " + rawLine };
    }
    const sourceBase = sourceMatch[1];
    const sourceOffsetToken = sourceMatch[2] ? sourceMatch[2].trim() : "";
    if (sourceOffsetToken && !countToken) {
      return { ok: false, asmLines: [], log: "define " + kind + " with a source offset requires count: " + rawLine };
    }
    const normalizedSourceOffset = sourceOffsetToken ? normalizeExpression(sourceOffsetToken) : "0";
    if (!isSafeExpression(normalizedSourceOffset) || normalizedSourceOffset.includes("[") || (normalizedSourceOffset.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).some((ident) => getRuntimeInfo(ident))) {
      return { ok: false, asmLines: [], log: "define " + kind + " source offset must be a constant expression: " + rawLine };
    }
    const knownLength = dataLengths.get(sourceBase);
    if (!knownLength && !countToken) {
      return { ok: false, asmLines: [], log: "define " + kind + " requires count when the source length is external: " + rawLine };
    }
    if (knownLength && (knownLength % 8) !== 0) {
      return { ok: false, asmLines: [], log: `define ${kind} source length must be a multiple of 8 bytes: ${rawLine}` };
    }
    const normalizedStart = normalizeExpression(String(startToken).trim());
    if (!isSafeExpression(normalizedStart) || normalizedStart.includes("[")) {
      return { ok: false, asmLines: [], log: `define ${kind} requires a byte-sized start index or constant expression: ${rawLine}` };
    }
    const startIdentifiers = normalizedStart.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    for (const ident of startIdentifiers) {
      if (getRuntimeInfo(ident)) {
        return { ok: false, asmLines: [], log: `define ${kind} start index cannot use runtime variables yet: ${rawLine}` };
      }
    }
    const resolvedCharCount = countToken ? normalizeExpression(String(countToken).trim()) : String(knownLength / 8);
    const runtimeCount = tryEvaluateCompileTimeNumericExpression(resolvedCharCount) === null
      && Boolean(resolveValueType(resolvedCharCount));
    // A byte-sized tile count can expand into a 16-bit byte count.
    const loadTiles = runtimeCount ? emitLoadInt16IntoHL(resolvedCharCount, "u16") : null;
    const loadByteCount = runtimeCount
      ? loadTiles && [...loadTiles, "    add hl,hl", "    add hl,hl", "    add hl,hl", "    ld b,h", "    ld c,l"]
      : emitLoadCountIntoBC(`((${resolvedCharCount}) * 8)`);
    if (!loadByteCount) {
      return { ok: false, asmLines: [], log: `define ${kind} could not resolve byte count: ${rawLine}` };
    }
    const sourceAddress = resolveAddressSymbol(sourceBase) + (sourceOffsetToken ? " + (" + normalizedSourceOffset + ")" : "");
    const startOffsetExpr = `((${normalizedStart}) * 8)`;
    const baseSymbol = kind === "colors" ? "VRAM_COLOR" : "VRAM_PATTERN";
    const targetBase = `${baseSymbol} + ${startOffsetExpr}`;
    const asmLines = [
      ...(runtimeCount ? loadByteCount : []),
      `    ld de,${symbolOrValue(targetBase)}`,
      `    ld hl,${sourceAddress}`,
      ...(runtimeCount ? [] : loadByteCount),
      "    call AMY_DEFINE_MODE2_THIRDS"
    ];
    return { ok: true, asmLines, log: "" };
  }

  function emitDefineCharsToPattern(sourceLabel, startToken, countToken, rawLine) {
    return emitDefineMode2Thirds(sourceLabel, startToken, countToken, rawLine, "chars");
  }

  function emitDefineColorsToPattern(sourceLabel, startToken, countToken, rawLine) {
    return emitDefineMode2Thirds(sourceLabel, startToken, countToken, rawLine, "colors");
  }

  let emitLoadArrayAddressIntoHL;
  let emitStoreInt8FromA;
  let emitStoreInt16FromHL;
  let getByteArrayBufferInfo;

  let emitLoadInt8Into;
  let SIMPLE_BYTE_TOKEN_RE;
  let splitTopLevelByteExpression;
  let emitScaleAByConst;
  let emitRandomCountIntoA;
  let emitLoadInt8TermIntoA;
  let emitLoadInt8ValueInto;
  let emitLoadInt8ValueIntoPreserving;
  let emitLoadRawInt8IntoA;
  let emitLoadCountIntoBC;
  let emitLoadCountIntoDE;
  let isDefinitelyByteSizedCount;
  let emitLoadSourceAddressIntoHL;
  let emitLoadWordTableEntryIntoHL;
  let getWordTableInfo;
  let emitLoadVramAddressIntoDE;
  let emitLoadVramAddressIntoHL;

  ({
    makeGeneratedLabel,
    optimizeTransientDrawCoordinateTemps,
    optimizeSharedRecordPutCharLoads,
    optimizeSharedAdjacentArrayIndex,
    optimizeRepeatedArrayReadComparisons,
    optimizePutFrameSharedCoordinateIndex,
    optimizeFactoredHlBranchTails,
    optimizeUnsignedCompareElseIfTails,
    optimizeSequentialAbsoluteByteStores,
    optimizeRedundantImmediateLoads,
    reserveRam,
    isZeroInitializer,
    formatIxOffset
  } = createCompilerShellHelpers({
    state: {
      getNextGeneratedLabel: () => nextGeneratedLabel,
      bumpNextGeneratedLabel: () => { nextGeneratedLabel += 1; },
      getRamLayout: () => ramLayout,
      getNextRamAddress: () => nextRamAddress,
      setNextRamAddress: (value) => { nextRamAddress = value; }
    },
    formatHex16,
    parseNumericLiteral: (...args) => parseNumericLiteral(...args),
    parseFixedPointLiteral32: (...args) => parseFixedPointLiteral32(...args)
  }));
  if (semanticOptimizerOptions.sharedCoordinateIndex === false) {
    optimizePutFrameSharedCoordinateIndex = (lines) => lines;
  }
  if (!deps.experimentalRecordIx || semanticOptimizerOptions.repeatedArrayRead === false) {
    optimizeRepeatedArrayReadComparisons = (lines) => lines;
  }

  function ensureFp5ReturnScratch() {
    if (fp5ReturnScratch) return fp5ReturnScratch;
    const label = "AMY_FP5_RET";
    const address = reserveRam(label, 5, "internal fp5 function return");
    runtimeDeclarations.push(`${label} EQU ${formatHex16(address)}`);
    fp5ReturnScratch = label;
    return label;
  }

  function findConstantZeroDivisor(expr) {
    const ast = parseExpressionAst(normalizeExpression(String(expr || "").trim()));
    if (!ast) return null;
    const visit = (node) => {
      if (!node || typeof node !== "object") return null;
      if (node.kind === "binary" && (node.op === "/" || node.op === "%")) {
        const divisor = tryEvaluateCompileTimeNumericExpression(renderExpressionAst(node.right));
        if (divisor === 0) return node.op;
      }
      return visit(node.left)
        || visit(node.right)
        || (Array.isArray(node.args) ? node.args.map(visit).find(Boolean) : null)
        || visit(node.index)
        || visit(node.object);
    };
    return visit(ast);
  }

  function resolveStaticWholeRecord(token) {
    const normalized = normalizeExpression(String(token || "").trim());
    if (!normalized) return null;
    const directInfo = getRuntimeInfo(normalized);
    if (directInfo?.kind === "record") {
      const recordInfo = getRecordTypeInfo(directInfo.recordTypeName || directInfo.declaredType);
      if (!recordInfo) return null;
      if (directInfo.storage === "stack") {
        const loadLines = ["    push ix", "    pop hl"];
        if (directInfo.offset) loadLines.push(`    ld de,${directInfo.offset}`, "    add hl,de");
        return {
          loadLines,
          recordTypeName: recordInfo.name,
          byteSize: recordInfo.byteSize
        };
      }
      if (!directInfo.asmName || directInfo.storage === "alias_pointer" || directInfo.storage === "dynamic_record_alias") return null;
      return {
        address: directInfo.asmName,
        recordTypeName: recordInfo.name,
        byteSize: recordInfo.byteSize
      };
    }
    const arrayElement = normalized.match(/^(.+)\[([^\]]+)\]$/);
    if (arrayElement) {
      const arrayToken = arrayElement[1].trim();
      const indexToken = arrayElement[2].trim();
      const arrayInfo = getRuntimeInfo(arrayToken);
      if (arrayInfo?.kind === "record_array") {
        const recordInfo = getRecordTypeInfo(arrayInfo.recordTypeName || arrayInfo.declaredType);
        const loadLines = emitLoadArrayAddressIntoHL(arrayToken, indexToken);
        if (!recordInfo || !loadLines) return null;
        return {
          loadLines,
          recordTypeName: recordInfo.name,
          byteSize: recordInfo.byteSize
        };
      }
      const qualifiedArray = parseRecordFieldRef?.(arrayToken);
      if (qualifiedArray?.isWholeRecordArray && qualifiedArray.fieldInfo?.type === "record") {
        const recordInfo = getRecordTypeInfo(qualifiedArray.fieldInfo.recordTypeName || qualifiedArray.fieldInfo.declaredType);
        const loadLines = emitLoadArrayAddressIntoHL(arrayToken, indexToken);
        if (!recordInfo || !loadLines) return null;
        return {
          loadLines,
          recordTypeName: recordInfo.name,
          byteSize: recordInfo.byteSize
        };
      }
    }
    const field = parseRecordFieldRef?.(normalized);
    if (!field || field.baseKind !== "scalar" || field.index !== null || field.isWholeArray
      || field.arrayFieldIndex !== null || (field.arrayFieldOffsets?.length || 0) !== 0
      || field.fieldInfo?.type !== "record" || field.fieldInfo?.isArray) return null;
    const baseInfo = getRuntimeInfo(field.name);
    const recordInfo = getRecordTypeInfo(field.fieldInfo.recordTypeName || field.fieldInfo.declaredType);
    if (!recordInfo) return null;
    if (baseInfo?.storage === "stack") {
      const loadLines = emitLoadRecordFieldAddressIntoHL(normalized);
      if (!loadLines) return null;
      return {
        loadLines,
        recordTypeName: recordInfo.name,
        byteSize: recordInfo.byteSize
      };
    }
    if (!baseInfo?.asmName || baseInfo.storage === "alias_pointer" || baseInfo.storage === "dynamic_record_alias") return null;
    return {
      address: `${baseInfo.asmName}${field.totalOffset ? ` + ${field.totalOffset}` : ""}`,
      recordTypeName: recordInfo.name,
      byteSize: recordInfo.byteSize
    };
  }

  function emitOverlayFieldAliases(overlayName, partName, recordInfo, baseAddress, metadataFields, path = [], baseOffset = 0) {
    for (const field of recordInfo.orderedFields) {
      const fieldPath = [...path, field.name];
      const fieldOffset = baseOffset + field.offset;
      if (field.type === "record") {
        if (field.isArray) {
          const alias = `AMY_SCENE_${partName}_${fieldPath.join("_")}`;
          runtimeDeclarations.push(`${alias} EQU ${formatHex16(baseAddress + fieldOffset)}`);
          metadataFields.push({
            qualifiedName: `${overlayName}.${partName}.${fieldPath.join(".")}`,
            asmName: alias,
            address: baseAddress + fieldOffset,
            offset: fieldOffset,
            type: "record_array",
            declaredType: field.recordTypeName || field.declaredType,
            width: field.size,
            length: field.length,
            elementSize: field.elementSize
          });
          continue;
        }
        const nested = getRecordTypeInfo(field.recordTypeName || field.declaredType);
        if (nested) emitOverlayFieldAliases(overlayName, partName, nested, baseAddress, metadataFields, fieldPath, fieldOffset);
        continue;
      }
      const alias = `AMY_SCENE_${partName}_${fieldPath.join("_")}`;
      runtimeDeclarations.push(`${alias} EQU ${formatHex16(baseAddress + fieldOffset)}`);
      metadataFields.push({
        qualifiedName: `${overlayName}.${partName}.${fieldPath.join(".")}`,
        asmName: alias,
        address: baseAddress + fieldOffset,
        offset: fieldOffset,
        type: field.isArray ? "array" : (field.type || field.declaredType),
        declaredType: field.declaredType,
        width: field.size,
        ...(field.isArray ? { length: field.length, elementSize: field.elementSize } : {}),
        ...(field.type === "bcd" ? { digitCount: field.digitCount, byteCount: field.byteCount } : {})
      });
    }
  }

  function allocateOverlay(definition, rawLine) {
    const nameError = validateGlobalUserName(definition.name, "Overlay", rawLine);
    if (nameError) return nameError;
    const reservedBytes = Math.max(...definition.parts.map((part) => part.byteSize));
    const logicalBytes = definition.parts.reduce((sum, part) => sum + part.byteSize, 0);
    let address;
    try {
      address = reserveRam(definition.name, reservedBytes, rawLine.trim());
    } catch (error) {
      return String(error.message || error);
    }
    const syntheticTypeName = `__overlay_${definition.name}`;
    const fields = new Map();
    const orderedFields = definition.parts.map((part) => {
      const field = {
        name: part.name,
        declaredType: part.recordTypeName,
        type: "record",
        offset: 0,
        size: part.byteSize,
        recordTypeName: part.recordTypeName,
        recordInfo: part.recordInfo,
        overlayPart: true
      };
      fields.set(part.name, field);
      return field;
    });
    recordTypes.set(syntheticTypeName, { name: syntheticTypeName, fields, orderedFields, byteSize: reservedBytes, syntheticOverlay: true });
    const asmName = `AMY_OVERLAY_${definition.name}`;
    runtimeVars.set(definition.name, {
      kind: "record",
      type: "record",
      declaredType: syntheticTypeName,
      recordTypeName: syntheticTypeName,
      recordInfo: getRecordTypeInfo(syntheticTypeName),
      recordSize: reservedBytes,
      address,
      scope: "global",
      storage: "overlay",
      asmName,
      overlayName: definition.name
    });
    userVarAsmSymbols.set(definition.name, asmName);
    runtimeDeclarations.push(`; --- Amy RAM overlay ${definition.name}: ${reservedBytes} physical, ${logicalBytes} logical ---`);
    runtimeDeclarations.push(`${asmName} EQU ${formatHex16(address)}`);
    const parts = definition.parts.map((part) => {
      const metadataFields = [];
      emitOverlayFieldAliases(definition.name, part.name, part.recordInfo, address, metadataFields);
      return {
        name: part.name,
        recordTypeName: part.recordTypeName,
        byteSize: part.byteSize,
        fields: metadataFields
      };
    });
    overlayLayouts.push({
      name: definition.name,
      address,
      reservedBytes,
      logicalBytes,
      savedBytes: logicalBytes - reservedBytes,
      ...(debugScenePoison ? { debugPoison: 0xCD } : {}),
      parts
    });
    hasRuntimeRamDeclarations = true;
    return null;
  }
  ({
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
  } = createDataHelpers({
    tryEvaluateConstantExpression: tryEvaluateCompileTimeNumericExpression,
    ensureDataAsmSymbol,
    rewriteUserSymbolsInExpression,
    dataLengths,
    dataBlocks,
    dataWordTables,
    romData,
    fixedRomData,
    fixedDataNames,
    dataAlignments,
    getInData: () => inData,
    setInData: (value) => { inData = value; }
  }));

  function getDeclaredDataByteLength(name) {
    const knownLength = dataLengths.get(name);
    if (Number.isInteger(knownLength)) return knownLength;
    const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const inlinePattern = new RegExp(`^data\\s+${escapedName}\\s+bytes(?:\\s*=\\s*|\\s+)(.+)$`, "i");
    const blockPattern = new RegExp(`^data\\s+${escapedName}\\s+bytes$`, "i");
    for (let index = 0; index < lines.length; index += 1) {
      const declaration = stripAmyInlineComment(lines[index]).trim();
      const inline = declaration.match(inlinePattern);
      const block = { name, values: [] };
      try {
        if (inline) {
          appendDataTokens(block, inline[1], declaration);
        } else if (blockPattern.test(declaration)) {
          for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
            const row = stripAmyInlineComment(lines[cursor]).trim();
            if (!row) continue;
            if (/^end\s+data$/i.test(row)) break;
            if (!looksLikeDataTokens(row)) return null;
            appendDataTokens(block, row, row);
          }
        } else {
          continue;
        }
        return block.values.reduce((length, value) => length + expandDataValueToken(value, name).length, 0);
      } catch {
        return null;
      }
    }
    return null;
  }

  let decimalToBcdBytes;
  let getBcdDigitCount;
  let doesDecimalFitBcdDigits;
  let emitLoadBcdInt8IntoA;
  let emitStoreAToBcdInt8;
  let emitBcdNormalize;
  let emitBcdAddOne;
  let emitBcdSubOne;
  let emitBcdAdjustByInt8;
  let emitBcdAdd;
  let emitBcdSub;
  let emitBcdClear;
  let emitBcdPrint;
  let emitFormatBcdIntoBuffer;
  let emitBcdCopy;
  let emitBcdStore;
  let emitBcdCompareGoto;
  ({
    decimalToBcdBytes,
    getBcdDigitCount,
    doesDecimalFitBcdDigits,
    emitLoadBcdInt8IntoA,
    emitStoreAToBcdInt8,
    emitBcdNormalize,
    emitBcdAddOne,
    emitBcdSubOne,
    emitBcdAdjustByInt8,
    emitBcdAdd,
    emitBcdSub,
    emitBcdClear,
    emitBcdPrint,
    emitFormatBcdIntoBuffer,
    emitBcdCopy,
    emitBcdStore,
    emitBcdCompareGoto
  } = createBcdHelpers({
    getRuntimeInfo,
    parseArrayRef: (...args) => parseArrayRef(...args),
    parseRecordFieldRef: (...args) => parseRecordFieldRef(...args),
    emitLoadRecordFieldAddressIntoHL: (...args) => emitLoadRecordFieldAddressIntoHL(...args),
    formatIxOffset,
    scopedRuntimeName,
    parseNumericLiteral,
    makeGeneratedLabel,
    emitLoadInt8Into: (...args) => emitLoadInt8Into(...args),
    emitLoadInt16IntoHL: (...args) => emitLoadInt16IntoHL(...args),
    isSignedDeclaredType,
    resolveDeclaredValueType,
    emitLoadArrayAddressIntoHL: (...args) => emitLoadArrayAddressIntoHL(...args),
    emitLoadInt8ValueInto: (...args) => emitLoadInt8ValueInto(...args),
    symbolOrValue,
    tryEvaluateCompileTimeNumericExpression,
    getByteArrayBufferInfo: (...args) => getByteArrayBufferInfo(...args)
  }));
  ({
    splitTopLevelArgs,
    parseAmyDeclarationList,
    isWordChar,
    stripOuterParens,
    splitTopLevelKeyword,
    parseBooleanConditionAst,
    parseRoutineInvocation,
    getImplicitNoArgFunctionInvocation,
    parseFix8_8Component,
    parseWordByteComponent,
    parseDwordWordComponent,
    emitRoutineArgumentPushes,
    emitFunctionInvocation,
    isKnownProcedureStatementName,
    parseArrayRef,
    parseRecordFieldRef,
    parseBuiltinInputRef,
    emitLoadBuiltinInputInto,
    isIndexedByteReadable,
    resolveValueType,
    resolveExpressionAstValueType,
    resolveExpressionAstDeclaredType
  } = createValueParseHelpers({
    normalizeExpression,
    parseExpressionAst,
    renderExpressionAst,
    tryEvaluateConstantExpression: tryEvaluateCompileTimeNumericExpression,
    getRuntimeInfo,
    getRecordTypeInfo,
    functionReturnTypes,
    procSignatures,
    procAsmSymbols,
    resolveDeclaredValueType,
    isAnyFixedDeclaredType,
    emitPushArgument: (...args) => emitPushArgument(...args),
    getStaticAbiParams: (name) => staticAbiParams.get(name) || null,
    runtimeParamSlotSize,
    emitAdjustSpBy,
    resolveJumpTarget,
    makeGeneratedLabel,
    resolveExpressionAstComputationType,
    scopedRuntimeName,
    formatIxOffset,
    emitLoadInt8ValueInto: (...args) => emitLoadInt8ValueInto(...args)
  }));

  let invertOperator;
  let evaluateConstantComparison;
  let emitCompareGoto;
  let emitSelectCaseEqGoto;
  let emitSimpleConditionalJump;
  let emitConditionAstJump;
  let emitConditionalJump;
  let emitOnIndexedJump;
  let activeSourceLineNumber = 0;
  const boxListCollision = createBoxListCollision({
    splitArgs: splitTopLevelArgs,
    getRuntimeInfo,
    loadArray: (...args) => emitLoadArrayAddressIntoHL(...args),
    loadWord: (token) => emitLoadInt16IntoHL(token, "u16"),
    declaredType: resolveDeclaredValueType,
    constantValue: tryEvaluateCompileTimeNumericExpression,
    makeLabel: makeGeneratedLabel,
    fixedData: fixedRomData
  });
  ({
    invertOperator,
    evaluateConstantComparison,
    emitCompareGoto,
    emitSelectCaseEqGoto,
    emitSimpleConditionalJump,
    emitConditionAstJump,
    emitConditionalJump,
    emitOnIndexedJump
  } = createControlFlowHelpers({
    tryEvaluateConstantExpression,
    tryEvaluateCompileTimeNumericExpression,
    resolveJumpTarget,
    emitBcdCompareGoto,
    getI32Info: (...args) => getI32Info(...args),
    getU32Info: (...args) => getU32Info(...args),
    resolveValueType,
    resolveDeclaredValueType,
    isSignedDeclaredType,
    parseExpressionAst,
    renderExpressionAst,
    emitComputeExpressionAst: (...args) => emitComputeExpressionAst(...args),
    inferLiteralDeclaredType,
    declaredTypeBitWidth,
    declaredTypeForWidth,
      coerceComputedExpressionForCompare: (...args) => coerceComputedExpressionForCompare(...args),
    parseArrayRef,
    emitU32ArrayCompareGoto: (...args) => emitU32ArrayCompareGoto(...args),
    emitCompareScratch32Goto: (...args) => emitCompareScratch32Goto(...args),
    emitCompareFp5Goto: (...args) => emitCompareFp5Goto(...args),
    isWordValueType,
    emitSignedInt16CompareGoto: (...args) => emitSignedInt16CompareGoto(...args),
    emitSignedInt8CompareGoto: (...args) => emitSignedInt8CompareGoto(...args),
    emitLoadInt16IntoHL: (...args) => emitLoadInt16IntoHL(...args),
    symbolOrValue,
    makeGeneratedLabel,
    emitLoadInt8ValueInto: (...args) => emitLoadInt8ValueInto(...args),
    getRuntimeInfo,
    formatIxOffset,
    emitLoadInt8Into: (...args) => emitLoadInt8Into(...args),
    getImplicitNoArgFunctionInvocation,
    emitFunctionInvocation,
    normalizeExpression,
    resolveExpressionAstValueType,
    emitLoadInt8AstIntoA: (...args) => emitLoadInt8AstIntoA(...args),
    emitLoadInt16AstIntoHL: (...args) => emitLoadInt16AstIntoHL(...args),
    parseBooleanConditionAst,
    parseBuiltinInputRef,
    emitLoadBuiltinInputInto,
    resolveSourceJumpTarget,
    formatUnknownJumpTargetLog,
    findUnknownValueIdentifier,
    describeGlobalDeclaredAfterUse: (text) => describeGlobalDeclaredAfterUse(text, activeSourceLineNumber),
    emitComputedCompareGoto: (...args) => emitComputedCompareGoto(...args),
    getTileTypeInfo,
    getHitboxInfo,
    resolveWholeRecord: resolveStaticWholeRecord,
    emitBoxListJump: boxListCollision.compile
  }));
  ({
    emitLoadArrayAddressIntoHL,
    emitLoadRecordFieldAddressIntoHL,
    getRecordAliasIxOperand,
    getDirectRecordFieldAddress,
    getByteArrayBufferInfo,
    emitStoreInt8FromA,
    emitStoreInt16FromHL
  } = createLoadStoreHelpers({
    parseArrayRef,
    parseRecordFieldRef,
    getRuntimeInfo,
    normalizeExpression,
    resolveValueType,
    parseExpressionAst,
    resolveExpressionAstValueType,
    runtimeTypeSize,
    isIndexedByteReadable,
    formatHex16,
    formatIxOffset,
    scopedRuntimeName,
    symbolOrValue,
    tryEvaluateCompileTimeNumericExpression,
    resolveAddressSymbol,
    emitLoadInt8Into: (...args) => emitLoadInt8Into(...args),
    emitLoadInt16IntoHL: (...args) => emitLoadInt16IntoHL(...args),
    makeGeneratedLabel,
    getActiveArrayIxIterator: () => activeArrayIxIterator
  }));
  ({
    emitLoadInt16IntoHL,
    emitRuntimeStore,
    emitStoreImmediate32,
    emitPushArgument,
    ensureDataCursorVar,
    emitLoadFp5SourceToFpa
  } = createRuntimeValueHelpers({
    normalizeExpression,
    normalizeDeclaredType,
    tryEvaluateCompileTimeNumericExpression,
    isAnyFixedDeclaredType,
    isFix16_16DeclaredType,
    parseFixedPointLiteral,
    formatFixedPointLiteral16,
    parseFixedPointLiteral32,
    parseNumericLiteral,
    emitStoreFx16Source: (...args) => emitStoreFx16Source(...args),
    emitStoreFx16MemoryAsFp5: (...args) => emitStoreFx16MemoryAsFp5(...args),
    parseExpressionAst,
    emitLoadInt16AstIntoHL: (...args) => emitLoadInt16AstIntoHL(...args),
    parseBuiltinInputRef,
    parseRecordFieldRef,
    emitLoadInt8Into: (...args) => emitLoadInt8Into(...args),
    isSignedDeclaredType,
    parseDwordWordComponent,
    emitLoadDwordInt16ComponentIntoHL: (...args) => emitLoadDwordInt16ComponentIntoHL(...args),
    parseArrayRef,
    getRuntimeInfo,
    emitLoadArrayAddressIntoHL: (...args) => emitLoadArrayAddressIntoHL(...args),
    emitLoadRecordFieldAddressIntoHL: (...args) => emitLoadRecordFieldAddressIntoHL(...args),
    getRecordAliasIxOperand: (...args) => getRecordAliasIxOperand(...args),
    getDirectRecordFieldAddress: (...args) => getDirectRecordFieldAddress(...args),
    emitFunctionInvocation: (...args) => emitFunctionInvocation(...args),
    resolveDeclaredValueType: (...args) => resolveDeclaredValueType(...args),
    scopedRuntimeName,
    symbolOrValue,
    resolveAddressSymbol,
    emitBcdStore: (...args) => emitBcdStore(...args),
    resolveValueType: (...args) => resolveValueType(...args),
    emitComputeExpressionAst: (...args) => emitComputeExpressionAst(...args),
    emitStoreComputedExpression: (...args) => emitStoreComputedExpression(...args),
    emitStoreInt8FromA: (...args) => emitStoreInt8FromA(...args),
    emitLoadInt8ValueInto: (...args) => emitLoadInt8ValueInto(...args),
    emitLoadWordTableEntryIntoHL: (...args) => emitLoadWordTableEntryIntoHL(...args),
    getWordTableInfo: (...args) => getWordTableInfo(...args),
    dataLengths,
    ensureCompareScratch32: (...args) => ensureCompareScratch32(...args),
    ensureFp5ReturnScratch,
    emitStoreExtended32: (...args) => emitStoreExtended32(...args),
    emitStoreWideExpression: (...args) => emitStoreWideExpression?.(...args) ?? null,
    emitStoreMemory32ToTarget: (...args) => emitStoreMemory32ToTarget(...args),
    emitStoreInt16FromHL: (...args) => emitStoreInt16FromHL(...args),
    runtimeTypeSize,
    reserveRam,
    runtimeState: {
      runtimeVars,
      runtimeDeclarations,
      getDataCursorName: () => dataCursorName,
      setDataCursorName: (value) => { dataCursorName = value; }
    },
    formatHex16,
    splitTopLevelArgs
  }));
  ({
    SIMPLE_BYTE_TOKEN_RE,
    emitLoadInt8Into,
    splitTopLevelByteExpression,
    emitScaleAByConst,
    emitRandomCountIntoA,
    emitLoadInt8TermIntoA,
    emitLoadInt8ValueInto,
    emitLoadInt8ValueIntoPreserving,
    emitLoadRawInt8IntoA,
    emitLoadCountIntoBC,
    emitLoadCountIntoDE,
    isDefinitelyByteSizedCount
  } = createByteLoadHelpers({
    parseArrayRef,
    parseRecordFieldRef,
    getRuntimeInfo,
    normalizeExpression,
    parseExpressionAst,
    emitLoadInt8AstIntoA: (...args) => emitLoadInt8AstIntoA(...args),
    parseBuiltinInputRef,
    emitLoadBuiltinInputInto,
    isIndexedByteReadable,
    emitLoadArrayAddressIntoHL: (...args) => emitLoadArrayAddressIntoHL(...args),
    emitLoadRecordFieldAddressIntoHL: (...args) => emitLoadRecordFieldAddressIntoHL(...args),
    getRecordAliasIxOperand: (...args) => getRecordAliasIxOperand(...args),
    getDirectRecordFieldAddress: (...args) => getDirectRecordFieldAddress(...args),
    emitFunctionInvocation,
    parseFix8_8Component,
    resolveDeclaredValueType,
    isAnyFixedDeclaredType,
    emitLoadInt16IntoHL,
    parseWordByteComponent,
    scopedRuntimeName,
    symbolOrValue,
    formatIxOffset,
    makeGeneratedLabel,
    isSafeExpression,
    parseNumericLiteral,
    tryEvaluateConstantExpression: tryEvaluateCompileTimeNumericExpression,
    resolveExpressionAstValueType,
    dataLengths,
    resolveAddressSymbol
  }));
  ({
    emitTextLiteral,
    optimizeRepeatedBitTestLoads,
    emitSignedInt8CompareGoto,
    emitSignedInt16CompareGoto
  } = createCompareLiteralHelpers({
    textState: {
      textData,
      getNextTextLabel: () => nextTextLabel,
      bumpNextTextLabel: () => { nextTextLabel += 1; }
    },
    emitLoadInt8ValueInto: (...args) => emitLoadInt8ValueInto(...args),
    resolveValueType: (...args) => resolveValueType(...args),
    isByteValueType,
    makeGeneratedLabel,
    emitLoadInt16IntoHL: (...args) => emitLoadInt16IntoHL(...args),
    isWordValueType,
    symbolOrValue
  }));
  let ensureNumericFormatVars;
  let emitNumericPostprocessAt;
  let emitNumericPostprocessBuffer;
  let emitPrintInt8AtAuto;
  let emitPrintInt16FromCurrentHLAt;
  let emitPrintInt16AtAuto;
  let emitPrintI16At;
  let emitPrintI8At;
  let emitPrintFix8_8At;
  let emitPrintU32At;
  let emitPrintI32At;
  let emitFormatAutoIntoBuffer;
  let emitFormatHexIntoBuffer;
  let emitFormatI8IntoBuffer;
  let emitFormatI16IntoBuffer;
  let emitFormatFix8_8IntoBuffer;
  let emitLoadUnsignedInt16ValueIntoHL;
  let emitFormatFp5FriendlyIntoBuffer;
  let emitFormatU32IntoBuffer;
  let emitFormatI32IntoBuffer;
  let emitPrintAutoAt;
  let emitPrintHexAt;
  let emitPrintLiteralAt;
  let getDefaultPrintWidth;
  let emitPrintAtDense;
  let emitTextExpressionIntoBuffer;
  ({
    ensureNumericFormatVars,
    emitNumericPostprocessAt,
    emitNumericPostprocessBuffer,
    emitLoadUnsignedInt16ValueIntoHL,
    emitFormatAutoIntoBuffer,
    emitFormatHexIntoBuffer,
    emitFormatI8IntoBuffer,
    emitFormatI16IntoBuffer,
    emitFormatFix8_8IntoBuffer,
    emitFormatFp5FriendlyIntoBuffer,
    emitFormatU32IntoBuffer,
    emitFormatI32IntoBuffer,
    emitPrintInt8AtAuto,
    emitPrintInt16FromCurrentHLAt,
    emitPrintInt16AtAuto,
    emitPrintI16At,
    emitPrintI8At,
    emitPrintFix8_8At,
    emitPrintU32At,
    emitPrintI32At,
    emitPrintAutoAt,
    emitPrintHexAt,
    emitPrintLiteralAt,
    getDefaultPrintWidth,
    emitPrintAtDense,
    emitTextExpressionIntoBuffer
  } = createPrintHelpers({
    state: {
      get numericDigitBaseName() { return numericDigitBaseName; },
      set numericDigitBaseName(value) { numericDigitBaseName = value; },
      get numericPadCharName() { return numericPadCharName; },
      set numericPadCharName(value) { numericPadCharName = value; },
      usesCustomNumericTiles,
      get hasRuntimeRamDeclarations() { return hasRuntimeRamDeclarations; },
      set hasRuntimeRamDeclarations(value) { hasRuntimeRamDeclarations = value; },
      get hasRuntimeInit() { return hasRuntimeInit; },
      set hasRuntimeInit(value) { hasRuntimeInit = value; },
      get needsNumericPostprocessHelpers() { return needsNumericPostprocessHelpers; },
      set needsNumericPostprocessHelpers(value) { needsNumericPostprocessHelpers = value; },
      get needsNumericPostprocessWidthHelper() { return needsNumericPostprocessWidthHelper; },
      set needsNumericPostprocessWidthHelper(value) { needsNumericPostprocessWidthHelper = value; },
      get needsNumericDefaultWidthHelper() { return needsNumericDefaultWidthHelper; },
      set needsNumericDefaultWidthHelper(value) { needsNumericDefaultWidthHelper = value; },
      get needsNumericCompactHelper() { return needsNumericCompactHelper; },
      set needsNumericCompactHelper(value) { needsNumericCompactHelper = value; },
      get needsFp5FriendlyFormatHelper() { return needsFp5FriendlyFormatHelper; },
      set needsFp5FriendlyFormatHelper(value) { needsFp5FriendlyFormatHelper = value; },
      get fp5FriendlyFirstIntName() { return fp5FriendlyFirstIntName; },
      set fp5FriendlyFirstIntName(value) { fp5FriendlyFirstIntName = value; },
      get fp5FriendlyDotName() { return fp5FriendlyDotName; },
      set fp5FriendlyDotName(value) { fp5FriendlyDotName = value; },
      get fp5FriendlyLastFracName() { return fp5FriendlyLastFracName; },
      set fp5FriendlyLastFracName(value) { fp5FriendlyLastFracName = value; }
    },
    reserveRam,
    runtimeVars,
    runtimeDeclarations,
    runtimeInit,
    formatHex16,
    emitLoadArrayAddressIntoHL,
    emitLoadInt8ValueInto,
    emitLoadInt8ValueIntoPreserving,
    emitLoadInt16IntoHL,
    makeGeneratedLabel,
    emitSafeCall,
    normalizeDeclaredType,
    isAnyFixedDeclaredType,
    isFix8_8DeclaredType,
    isFix16_16DeclaredType,
    isSignedDeclaredType,
    ensureCompareScratch32: (...args) => ensureCompareScratch32(...args),
    emitPrepareU32Source: (...args) => emitPrepareU32Source(...args),
    emitPrepareI32Source: (...args) => emitPrepareI32Source(...args),
    resolveDeclaredValueType,
    resolveExpressionAstComputationType,
    emitComputeExpressionAst: (...args) => emitComputeExpressionAst(...args),
    parseExpressionAst,
    parseNumericLiteral,
    resolveValueType,
    emitTextLiteral,
    tryEvaluateByteConstantExpression,
    normalizeExpression,
    getRuntimeInfo,
    getByteArrayBufferInfo,
    parseArrayRef,
    emitBcdPrint,
    getBcdDigitCount,
    emitFormatBcdIntoBuffer
  }));
  ({
    emitLoadSourceAddressIntoHL,
    emitLoadVramAddressIntoDE,
    emitLoadVramAddressIntoHL,
    emitLoadWordTableEntryIntoHL,
    getWordTableInfo
  } = createAddressHelpers({
    normalizeExpression,
    getRuntimeInfo,
    resolveAddressSymbol,
    parseExpressionAst,
    resolveExpressionAstValueType,
    emitLoadInt8ValueInto,
    emitLoadInt16IntoHL,
    symbolOrValue,
    tryEvaluateConstantExpression,
    tryEvaluateCompileTimeNumericExpression,
    parseArrayRef,
    emitLoadArrayAddressIntoHL,
    dataWordTables
  }));
  ({
    ensureCompareScratch32,
    emitStoreMemory32ToTarget,
    emitPrepareU32Source,
    emitPrepareI32Source,
    emitStoreExtended32,
    emitLoadDwordInt16ComponentIntoHL,
    emitCompareScratch32Goto,
    emitComputedCompareGoto,
    getU32Info,
    getI32Info,
    emitU32Inc,
    emitU32Dec,
    emitU32ArrayCompareGoto
  } = createU32Helpers({
    parseArrayRef,
    parseRecordFieldRef,
    getRuntimeInfo,
    emitLoadArrayAddressIntoHL,
    emitLoadRecordFieldAddressIntoHL,
    formatIxOffset,
    emitFunctionInvocation,
    resolveValueType,
    resolveDeclaredValueType,
    isSignedDeclaredType,
    parseNumericLiteral,
    tryEvaluateCompileTimeNumericExpression,
    emitStoreImmediate32,
    emitLoadInt8Into,
    emitLoadInt16IntoHL,
    emitStoreWideExpression: (...args) => emitStoreWideExpression?.(...args) ?? null,
      emitStoreComputedToScratch32: (...args) => emitStoreComputedToScratch32(...args),
    makeGeneratedLabel,
    reserveRam,
    runtimeDeclarations,
    formatHex16,
    compareScratchState: {
      get: () => compareScratch32,
      set: (value) => { compareScratch32 = value; }
    }
  }));
  ({
    getFx16Info,
    emitStoreFx16Source,
    emitStoreFx16MemoryAsFp5,
    emitCompareFp5Goto,
    emitFx16ArithOp,
    emitFx16MultiplyOp,
    emitFx16DivideOp,
    emitSqrtFx16Into,
    emitSqrtFp5Into,
    emitLogFp5Into,
    emitExpFp5Into,
    emitAbsFx16Into,
    emitAbsFp5Into,
    emitSgnFx16Into,
    emitSgnInt16LikeInto,
    emitSgnFp5Into,
    emitIntFp5Into,
    emitRandomFx16Into,
    emitRandomFp5Into,
    emitRandomFp5BetweenInto,
    emitFp5ArithOp,
    emitFp5MultiplyOp,
    emitFp5DivideOp
  } = createFx16Helpers({
    getRuntimeInfo,
    emitLoadInt8Into: (...args) => emitLoadInt8Into(...args),
    emitLoadInt16IntoHL,
    emitRuntimeStore: (...args) => emitRuntimeStore(...args),
    emitStoreInt8FromA,
    emitStoreInt16FromHL,
    emitStoreExtended32,
    emitStoreMemory32ToTarget,
    emitStoreImmediate32,
    ensureCompareScratch32,
    parseFixedPointLiteral32,
    parseNumericLiteral,
    tryEvaluateCompileTimeNumericExpression,
    resolveDeclaredValueType,
    normalizeDeclaredType,
    formatIxOffset,
    scopedRuntimeName,
    parseArrayRef,
    emitLoadArrayAddressIntoHL: (...args) => emitLoadArrayAddressIntoHL(...args)
  }));
  ({
    emitComputeExpressionAst,
    emitStoreComputedExpression,
    emitStoreComputedToScratch32,
    coerceComputedExpressionForCompare,
    emitLoadInt8AstIntoA,
    emitLoadInt16AstIntoHL
  } = createExpressionComputeHelpers({
    resolveExpressionAstComputationType,
    emitLoadInt8Into: (...args) => emitLoadInt8Into(...args),
    emitLoadInt16ValueIntoHL: (...args) => emitLoadInt16IntoHL(...args),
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
    parseBuiltinInputRef,
    parseArrayRef,
    dataLengths
  }));
  ({
    emitArithInt8Op,
    emitLoadInt16ArithSourceIntoDE,
    emitArithInt16Op,
    emitShiftVar,
    emitShiftVarByN
  } = createSimpleArithmeticHelpers({
    emitLoadInt8Into,
    emitStoreInt8FromA,
    resolveValueType,
    symbolOrValue,
    getRuntimeInfo,
    resolveDeclaredValueType,
    isAnyFixedDeclaredType,
    isSignedDeclaredType,
    parseFixedPointLiteral,
    formatFixedPointLiteral16,
    parseNumericLiteral,
    emitLoadInt16IntoHL,
    emitStoreInt16FromHL,
    parseArrayRef,
    parseRecordFieldRef,
    normalizeDeclaredType,
    scopedRuntimeName,
    formatIxOffset,
    emitLoadInt8ValueInto: (...args) => emitLoadInt8ValueInto(...args)
  }));
  ({
    emitLoadUnsignedInt16ValueIntoBC,
    emitU32Add,
    emitU32Sub,
    emitArith32Op,
    emitStoreWideExpression,
    emitFormulaAssignment,
    emitMultiplyInt8Op,
    emitMultiplyInt16Op,
    emitDivideInt8Op
  } = createAssignmentArithmeticHelpers({
    getRuntimeInfo,
    tryEvaluateCompileTimeNumericExpression,
    resolveDeclaredValueType,
    normalizeDeclaredType,
    isAnyFixedDeclaredType,
    isFix16_16DeclaredType,
    emitFx16ArithOp: (...args) => emitFx16ArithOp(...args),
    emitFp5ArithOp: (...args) => emitFp5ArithOp(...args),
    emitFx16MultiplyOp: (...args) => emitFx16MultiplyOp(...args),
    emitFx16DivideOp: (...args) => emitFx16DivideOp(...args),
    emitFp5MultiplyOp: (...args) => emitFp5MultiplyOp(...args),
    emitFp5DivideOp: (...args) => emitFp5DivideOp(...args),
    emitRandomFp5Into: (...args) => emitRandomFp5Into(...args),
    emitRandomFp5BetweenInto: (...args) => emitRandomFp5BetweenInto(...args),
    splitTopLevelArgs,
    emitRuntimeStore: (...args) => emitRuntimeStore(...args),
    emitLoadInt8Into,
    emitStoreInt8FromA,
    makeGeneratedLabel,
    symbolOrValue,
    emitLoadInt16IntoHL,
    emitLoadSourceAddressIntoHL: (...args) => emitLoadSourceAddressIntoHL(...args),
    emitStoreInt16FromHL,
    parseNumericLiteral,
    isSignedDeclaredType,
    formatHex16,
    resolveValueType,
    emitArithInt8Op,
    emitArithInt16Op,
    parseArrayRef,
    parseRecordFieldRef,
    emitLoadArrayAddressIntoHL: (...args) => emitLoadArrayAddressIntoHL(...args),
    emitLoadRecordFieldAddressIntoHL: (...args) => emitLoadRecordFieldAddressIntoHL(...args),
    getRecordAliasIxOperand: (...args) => getRecordAliasIxOperand(...args),
    getDirectRecordFieldAddress: (...args) => getDirectRecordFieldAddress(...args),
    emitU32Inc,
    emitU32Dec,
    ensureCompareScratch32,
    emitStoreExtended32,
    emitStoreMemory32ToTarget,
    emitBcdAdd,
    emitBcdSub
  }));
  const globalDeclarationLines = new Map();
  const firstPassNameError = scanAmyFirstPass({
    lines,
    recordDefinitionLineNumbers,
    stripAmyInlineComment,
    registerSourceTypeAlias,
    ensureConstAsmSymbol,
    ensureDataAsmSymbol,
    ensureAssetAsmSymbol,
    parseAmyDeclarationList,
    ensureUserVarAsmSymbol,
    isSupportedSourceTypeName,
    isSupportedRecordTypeName,
    getRecordTypeInfo,
    validateGlobalUserName,
    ensureLabelAsmSymbol,
    ensureProcAsmSymbol,
    procSignatures,
    functionReturnTypes,
    normalizeRuntimeType,
    normalizeDeclaredType,
    ensureProcFrame,
    lowerName,
    isReservedAmyIdentifier,
    describeGlobalNameCollision,
    hasConstAsmSymbol: (name) => mapHasInsensitive(constAsmSymbols, name),
    runtimeVars,
    runtimeParamSlotSize,
    splitTopLevelArgs,
    globalDeclarationLines
  });
  if (firstPassNameError) {
    return { ok: false, asmBody: "", log: firstPassNameError };
  }
  // Address-valued tables participate in expressions, so their shape must be
  // known before statement emission regardless of declaration order.
  for (let index = 0; index < lines.length; index += 1) {
    const header = stripAmyInlineComment(lines[index]).trim().match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+words(?:(?:\s*=\s*|\s+)(.+))?$/i);
    if (!header) continue;
    const tokens = [];
    if (header[2]?.trim()) {
      tokens.push(...header[2].split(",").map((token) => token.trim()).filter(Boolean));
    } else {
      while (++index < lines.length) {
        const dataLine = stripAmyInlineComment(lines[index]).trim();
        if (/^end\s+data$/i.test(dataLine)) break;
        if (dataLine) tokens.push(...dataLine.split(",").map((token) => token.trim()).filter(Boolean));
      }
    }
    const entries = tokens.map((token) => {
      const address = token.match(/^@([A-Za-z_][A-Za-z0-9_]*)(?:\s*([+-])\s*(\$[0-9A-Fa-f]+|0x[0-9A-Fa-f]+|[0-9]+))?$/i);
      if (address) {
        const symbol = resolveAddressSymbol(address[1]);
        if (!address[3]) return symbol;
        const magnitude = /^\$/i.test(address[3])
          ? Number.parseInt(address[3].slice(1), 16)
          : /^0x/i.test(address[3])
            ? Number.parseInt(address[3].slice(2), 16)
            : Number.parseInt(address[3], 10);
        const offset = address[2] === "-" ? -magnitude : magnitude;
        return `${symbol}${offset > 0 ? "+" : ""}${offset}`;
      }
      if (/^0x[0-9A-Fa-f]+$/i.test(token)) return `$${token.slice(2).toUpperCase()}`;
      return token.toUpperCase();
    });
    if (entries.length) dataWordTables.set(header[1], { length: entries.length, entries });
  }
  // Byte-table indexing is valid before the data declaration too. Record only
  // its expanded shape here; the normal pass still owns byte emission/order.
  for (let index = 0; index < lines.length; index += 1) {
    const header = stripAmyInlineComment(lines[index]).trim().match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+bytes(?:(?:\s*=\s*|\s+)(.+))?$/i);
    if (!header) continue;
    const block = { name: header[1], values: [] };
    try {
      if (header[2]?.trim()) {
        appendDataTokens(block, header[2], lines[index].trim());
      } else {
        while (++index < lines.length) {
          const dataLine = stripAmyInlineComment(lines[index]).trim();
          if (/^end\s+data$/i.test(dataLine)) break;
          if (dataLine && looksLikeDataTokens(dataLine)) appendDataTokens(block, dataLine, lines[index].trim());
        }
      }
      const length = block.values.reduce((sum, value) => sum + expandDataValueToken(value, block.name).length, 0);
      if (length) dataLengths.set(block.name, length);
    } catch {
      // The normal pass reports the authoritative syntax or constant error.
    }
  }
  const staticLocalProcScanError = analyzeStaticLocalProcCandidates();
  if (staticLocalProcScanError) {
    return { ok: false, asmBody: "", log: staticLocalProcScanError };
  }

  function emitLoadAddressIntoIX(loadAddress) {
    const direct = loadAddress.length === 1
      ? String(loadAddress[0]).match(/^\s*ld\s+hl,\s*([^;]+?)\s*$/i)
      : null;
    if (direct && !/^\(/.test(direct[1].trim())) return [`    ld ix,${direct[1].trim()}`];
    return [...loadAddress, "    push hl", "    pop ix"];
  }

  function describeGlobalDeclaredAfterUse(sourceText, sourceLineNumber) {
    const identifiers = String(sourceText).match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    for (const identifier of identifiers) {
      const declarationLine = globalDeclarationLines.get(lowerName(identifier));
      if (Number.isInteger(declarationLine) && declarationLine > sourceLineNumber) {
        return `Global variable '${identifier}' is used before its declaration on line ${declarationLine + 1}; declare globals before main code and sub/function bodies: ${sourceText}`;
      }
    }
    return null;
  }

  function compileMachineStatement(statementLine, statementRawLine, lineNumber) {
    const result = handleMachineStatement({
      line: statementLine,
      rawLine: statementRawLine,
      emitLoadInt8ValueInto,
      emitStoreInt8FromA,
      tryEvaluateCompileTimeNumericExpression,
      hasBackdropShadow: Boolean(inferredMemoryCaps.needsBackdropShadow),
      preserveIndexRegisters: Boolean(currentProc && (() => {
        const frame = procFrames.get(currentProc);
        return frame && (frame.usesIxFrame || frame.usesIxAlias || frame.size > 0);
      })()),
      supportsColecoBios: !buildContext || buildContext.capabilities?.includes("os7"),
      guardRegisterWrite: !nmiKnownOffNow() && !vdpMarkerUnread,
      forceDirect: rawFormNow !== null,
      makeLabel: (tag) => makeGeneratedLabel(tag)
    });
    if (!result.handled || !result.ok) return result;
    if (rawFormNow !== null && result.kind === "vdp-register") {
      // `raw vdp register` / a register write in a `guard off` region: the direct form, two port
      // writes. The bytes of a register write cannot be paced, so the clause is refused.
      if (rawFormNow.explicit && rawFormNow.mode !== "fast") {
        return { ok: false, handled: true, log: `raw vdp register takes no paced clause: a register write is two control-port bytes, there is nothing to pace: ${unmarkRawText(statementRawLine).trim()}` };
      }
      rawFormHandledSpecially = true;
    }
    if (result.guarded) result.lines = applyVdpRegisterGuardPolicy(result.lines, false);
    const nmiKnownOff = knownVdpR1Value !== null && (knownVdpR1Value & 0x20) === 0;
    machineStatementSites.push({ kind: result.kind, line: lineNumber, nmiKnownOff, lexicalNmi: machineLexicalNmi, proc: currentProc || null });
    if (result.kind === "vdp-register" && result.register === 1) {
      // The straight-line R1 tracker must not keep a value this write replaced.
      flushBufferedVdpR1PureModifiers();
      resetVdpR1SemanticTracking();
      if (result.constantValue !== null) knownVdpR1Value = result.constantValue;
      // An explicit 'nmi off' batch ends here unless this write provably keeps the interrupt off.
      if (result.constantValue === null || (result.constantValue & 0x20)) nmiExplicitlyOff = false;
      machineLexicalNmi = result.constantValue === null ? "unknown" : (result.constantValue & 0x20) ? "on" : "off";
    }
    return result;
  }

  function compileFujinetStatement(statementLine, statementRawLine) {
    return handleFujinetStatement({
      line: statementLine,
      rawLine: statementRawLine,
      buildContext,
      appKeyConfig: fujinetAppKeyConfig,
      ensureFujinetPacket,
      emitLoadInt8ValueInto,
      emitLoadCountIntoBC,
      emitLoadSourceAddressIntoHL,
      emitStoreInt8FromA,
      emitStoreInt16FromHL,
      emitTextLiteral,
      getByteArrayBufferInfo,
      resolveWholeRecord: resolveStaticWholeRecord,
      getRuntimeInfo: (token) => getRuntimeInfo(normalizeExpression(token)),
      resolveValueType,
      tryEvaluateConstant: (token) => {
        const value = tryEvaluateCompileTimeNumericExpression(token);
        return Number.isFinite(value) ? value : null;
      },
      makeGeneratedLabel
    });
  }

  const rawForms = createRawFormHelpers({
    constantValue: tryEvaluateCompileTimeNumericExpression,
    loadVramAddressIntoDE: (token) => emitLoadVramAddressIntoDE(token),
    loadVramAddressIntoHL: (token) => emitLoadVramAddressIntoHL(token),
    loadSourceAddressIntoHL: (token) => emitLoadSourceAddressIntoHL(token),
    loadCountIntoBC: (token) => emitLoadCountIntoBC(token),
    loadCountIntoDE: (token) => emitLoadCountIntoDE(token),
    loadByteIntoA: (token) => emitLoadInt8ValueInto("a", token),
    storeByteFromA: (token) => emitStoreInt8FromA(token),
    valueType: (token) => resolveValueType(token),
    splitArgs: (text) => (typeof splitTopLevelArgs === "function" ? splitTopLevelArgs(text) : []),
    makeLabel: makeGeneratedLabel,
    normalizeExpression,
    getRuntimeInfo
  });
  const scroll = createScrollHelpers({
    reserveRam,
    constantValue: tryEvaluateCompileTimeNumericExpression,
    loadWord: (value) => emitLoadInt16IntoHL(value, "uint16"),
    dataBlocks,
    romData: fixedRomData,
    runtimeDeclarations,
    makeLabel: makeGeneratedLabel,
    warn: addCompilerWarning,
    supported: ["colecovision-cartridge", "colecovision-megacart"].includes(buildContext?.platform ?? "colecovision-cartridge")
  });
  const sampledVoice = createSampledVoiceHelpers({
    resolveInclude: resolveStaticAbiInclude,
    fixedData: fixedRomData,
    constantValue: tryEvaluateCompileTimeNumericExpression,
    loadByte: emitLoadInt8ValueInto,
    makeLabel: makeGeneratedLabel
  });
  const raycast = createRaycastHelpers({
    reserveRam,
    loadWord: (value) => emitLoadInt16IntoHL(value, "uint16"),
    loadByte: emitLoadInt8ValueInto,
    constantValue: tryEvaluateCompileTimeNumericExpression,
    dataBlocks,
    fixedData: fixedRomData,
    runtimeDeclarations,
    runtimeInitRecords,
    supported: ["colecovision-cartridge", "colecovision-megacart"].includes(buildContext?.platform ?? "colecovision-cartridge")
  });
  let insertedSourceMarkerCount = 0;
  for (let sourceLineNumber = 0; sourceLineNumber < lines.length; sourceLineNumber += 1) {
    activeSourceLineNumber = sourceLineNumber;
    finishVramGuardChunk();
    if (rawFormError) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber}: ${rawFormError}` };
    rawFormNow = null;
    const overlayDefinition = overlayDefinitions.get(sourceLineNumber);
    if (overlayDefinition) {
      if (currentProc || currentFunction) {
        return { ok: false, asmBody: "", log: `Overlay '${overlayDefinition.name}' must be declared at top level: ${lines[sourceLineNumber]}` };
      }
      const overlayError = allocateOverlay(overlayDefinition, lines[sourceLineNumber]);
      if (overlayError) return { ok: false, asmBody: "", log: overlayError };
      continue;
    }
    if (recordDefinitionLineNumbers.has(sourceLineNumber)) continue;
    const rawLine = lines[sourceLineNumber];
    const trimmedRawLine = rawLine.trim();
    if (/^(?:i8|u8|i16|u16|i32|u32|bcd|bool)\s+rem(?:\s*=|\s*$)/i.test(trimmedRawLine) || /^rem\s*=/i.test(trimmedRawLine)) {
      return {
        ok: false,
        asmBody: "",
        log: `Line ${sourceLineNumber + 1}: scalar name 'Rem' conflicts with the removed REM comment syntax; choose another name`
      };
    }
    if (/^rem(?:\s|$)/i.test(trimmedRawLine)) {
      return {
        ok: false,
        asmBody: "",
        log: `Line ${sourceLineNumber + 1}: 'rem' was removed; use a single-quote comment (')`
      };
    }
    let line = stripAmyInlineComment(rawLine).trim();
    const internalSourceMarker = line.match(/^debug\s+source\s+marker\s+(\d+)$/i);
    if (internalSourceMarker) {
      insertedSourceMarkerCount += 1;
      if (Number(internalSourceMarker[1]) > 0) body.push(`; @amy-source-line ${internalSourceMarker[1]}`);
      continue;
    }
    // `guard off` ... `guard on`: a compile-time region, no code. Inside a routine it ends with the
    // routine; outside any routine it is the default for everything below, routines included.
    if (/^guard\s+(?:on|off)$/i.test(line) && !inAsm && !inData) {
      flushBufferedVdpR1PureModifiers();
      const off = /off$/i.test(line);
      if (off) rawNoteLines.regions.push(sourceLineNumber + 1);
      if (currentProc || currentFunction) guardOffRoutine = off;
      else { guardOffDefault = off; guardOffRoutine = off; }
      continue;
    }
    if (/^(?:sub|function)\b/i.test(line) || /^end\s+(?:sub|function)$/i.test(line)) guardOffRoutine = guardOffDefault;
    // `pcm manual`: `wait` no longer pumps the playing clip; the program calls `pump pcm`.
    if (/^pcm\s+manual$/i.test(line) && !inAsm && !inData) {
      if (currentProc || currentFunction) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: pcm manual is a declaration; write it at top level: ${rawLine}` };
      if (!pcmManualDeclared) { pcmManualDeclared = true; rawNoteLines.pcmManual = sourceLineNumber + 1; declarations.push("AMY_PCM_MANUAL EQU 1"); }
      continue;
    }
    // `pump pcm N`: play up to N byte pairs of the current clip now, ending early at the next
    // VBlank NMI or at the end of the clip. No NO_NMI test: it works inside the VBlank hook and
    // with NMI off. NMI_FLAG is cleared for the burst and merged back.
    {
      const pump = !inAsm && !inData && /^pump\s+pcm(?:\s+(.+))?$/i.exec(line);
      if (pump) {
        if (buildContext?.platform && buildContext.platform !== "colecovision-cartridge") {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: PCM requires a standalone ColecoVision cartridge: ${rawLine}` };
        }
        if (!pump[1]) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: pump pcm needs a count of byte pairs from 1 to 255 (894 cycles each). Pumping until the next frame is what wait does without pcm manual: ${rawLine}` };
        }
        const pairs = tryEvaluateCompileTimeNumericExpression(pump[1]);
        const loadPairs = Number.isInteger(pairs) ? null : emitLoadInt8ValueInto("a", pump[1]);
        if (Number.isInteger(pairs) ? (pairs < 1 || pairs > 255) : !loadPairs) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: pump pcm takes a count of byte pairs from 1 to 255: ${rawLine}` };
        }
        const done = makeGeneratedLabel("PumpPcmDone");
        const back = makeGeneratedLabel("PumpPcmBack");
        body.push(
          ...(loadPairs ? [...loadPairs, "    ld b,a"] : []),
          "    ld de,(AMY_PCM_REMAINING)", "    ld a,d", "    or e", `    jr z,${done}`,
          "    ld hl,NMI_FLAG", "    ld a,(hl)", "    ld (hl),0", "    push af",
          `    ld hl,${back}`, "    push hl", "    push ix",
          loadPairs ? "    ld ixl,b" : `    ld ixl,${pairs}`,
          "    ld hl,(AMY_PCM_POINTER)", "    jp AMY_PCM_PAIR",
          `${back}:`, "    pop af", "    ld hl,NMI_FLAG", "    or (hl)", "    ld (hl),a", `${done}:`
        );
        continue;
      }
    }
    {
      const marked = parseRawMarker(rawLine);
      if (marked) {
        rawFormsSeen += 1;
        (marked.mode === "paced" ? rawNoteLines.paced : rawNoteLines.unpaced).push(sourceLineNumber + 1);
      }
      rawFormNow = marked
        || (guardOffRoutine && !inAsm && RAW_STATEMENT.test(line.replace(/^(?:if\b.*?\bthen|else)\s+/i, "")) ? { mode: "paced", after: "", explicit: false } : null)
        || (ownedNmiPlainRouting && !inAsm && OWNED_NMI_PLAIN_STATEMENT.test(line.replace(/^(?:if\b.*?\bthen|else)\s+/i, "")) ? { mode: "paced", after: "", explicit: false } : null);
      rawFormChunk = rawFormNow;
    }
    // State before this line: the line that ends the start-up prefix still runs with NMI off.
    startupNmiOffAtLine = startupNmiOff && startupLoopDepth === 0 && startupInEntry();
    trackStartupNmiPrefix(line, sourceLineNumber);
    // Inline ASM, `call asm` and included ASM can change VDP register 1 behind the compiler's
    // back: what was known about NMI is forgotten (the explicit `nmi off` batch stays, it is the
    // programmer's contract). A block that holds only labels and data cannot execute anything.
    if (/^(?:call\s+asm|include\s+asm|timed\s+asm)\b/i.test(line)) resetKnownVdpR1Value();
    else if (/^asm(?:\s+relax)?\s*\{$/i.test(line)) {
      let executable = false;
      for (let index = sourceLineNumber + 1; index < lines.length; index += 1) {
        const asmLine = String(lines[index]).replace(/;.*$/, "").trim();
        if (asmLine === "}") break;
        if (asmLine && !/^(?:[A-Za-z_.][A-Za-z0-9_.]*:\s*)?(?:(?:db|dw|ds|defb|defw|defs|defm|dm|equ|org|align|incbin)\b.*)?$/i.test(asmLine)) { executable = true; break; }
      }
      if (executable) resetKnownVdpR1Value();
    }
    // The `nmi off` batch is lexical and belongs to one routine: it never carries into the next
    // `sub` or `function`, which may be called with NMI on.
    if (/^(?:sub|function)\b/i.test(line) || /^end\s+(?:sub|function)$/i.test(line)) nmiExplicitlyOff = false;
    vramGuardChunkStatement = line;
    vramGuardChunkLine = sourceLineNumber + 1;
    // Display known off (R1 bit 6 clear in the straight-line register state) and NMI known off by
    // the ordinary rule (batch, start-up prefix or R1 bit 5), without the raw / guard off terms.
    if (/^(?:sub|function)\b/i.test(line) || /^end\s+(?:sub|function)$/i.test(line)) displayOffLexical = false;
    else if (!inAsm && !inData) trackDisplayOffWindow(line, sourceLineNumber, whileStack.length + doStack.length + forStack.length + selectStack.length + ifStack.length);
    else if (inAsm) displayOffLexical = false;
    vramGuardChunkDisplayOff = ((knownVdpR1Value !== null && (knownVdpR1Value & 0x40) === 0) || displayOffLexical)
      && (nmiExplicitlyOff || (knownVdpR1Value !== null && (knownVdpR1Value & 0x20) === 0) || startupNmiOffAtLine)
      && !(buildContext?.capabilities?.includes("eos") && !buildContext.capabilities.includes("os7"));
    vramGuardChunkNmiKnownOff = nmiKnownOffNow();
    vramGuardChunkExplicitOff = guardOffRoutine && !inAsm;
    if (fujinetCartridge) {
      const hazard = findFujinetCartridgeHazard(line);
      if (hazard) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${hazard}: ${rawLine}` };
    }
    // `appkey creator <id> app <id>` is a declaration: it emits nothing and was
    // read before compilation, so it must not open the implicit main program.
    if (/^appkey\s+creator\b/i.test(line)) {
      if (fujinetAppKeyConfig?.error) return { ok: false, asmBody: "", log: fujinetAppKeyConfig.error };
      const declaration = compileFujinetStatement(line, rawLine);
      if (!declaration.ok) return { ok: false, asmBody: "", log: declaration.log };
      continue;
    }

    const nativeEosWithoutNmi = !!buildContext?.capabilities?.includes("eos")
      && !buildContext.capabilities.includes("os7");
    const nativeEosPollingWait = /^wait(?:\s+.+?\s+frames?)?$/i.test(line);
    const nativeEosPollingInputWait = /^wait\s+(?:no\s+)?fire(?:\s+on\s+joypad\s+[12])?$/i.test(line)
      || /^wait\s+.+?\s+frames?\s+or\s+press(?:\s+on\s+joypad\s+[12])?$/i.test(line)
      || /^wait\s+key(?:\s*[0-9]|\s+release)(?:\s+on\s+keypad\s+[12])?$/i.test(line)
      || /^pause\s+until\s+press(?:\s+and\s+release)?(?:\s+on\s+joypad\s+[12])?$/i.test(line);
    const nativeEosCrtPause = /^pause\s+until\s+press\s+and\s+release(?:\s+on\s+joypad\s+[12])?\s+sleep\s+after\s+.+?\s+seconds?$/i.test(line);
    const nativeEosCrtChoice = /^choose\s+(?:menu|keypad)\b.*\bsleep\s+after\s+.+?\s+seconds?$/i.test(line);
    const nativeEosPollingChoice = /^choose\s+(?:menu|keypad)\b/i.test(line) && !/\bsleep\s+after\b/i.test(line);
    const nativeEosCooperativeFrameService = /^(?:timer\s+|(?:start|stop)\s+timer\b|on\s+vblank\b|play\s+song\b|stop\s+song\b|next\s+song\b)/i.test(line);
    const needsOs7FrameService = /^(?:pause\s|sleep\s+after\b|choose\s+(?:menu|keypad)\b|wipe\s+(?:screen|bitmap)\s+(?:up|down)\b|120\s+colors\s+(?:on|off)\b|play\s+song\b|timer\s+|(?:start|stop)\s+timer\b|on\s+vblank\b)/i.test(line) && !nativeEosPollingInputWait && !nativeEosCrtPause && !nativeEosCrtChoice && !nativeEosPollingChoice && !nativeEosCooperativeFrameService
      || (/^wait\b/i.test(line) && !nativeEosPollingWait && !nativeEosPollingInputWait);
    if (nativeEosWithoutNmi && needsOs7FrameService) {
      return {
        ok: false,
        asmBody: "",
        log: `Line ${sourceLineNumber + 1}: '${rawLine.trim()}' requires the OS7 frame/NMI service. Native EOS currently supports explicit polling, await key, direct PSG, and screen on no nmi instead.`
      };
    }

    const currentVdpR1Classification = classifyVdpR1SemanticStatement(line);
    // Lexical view of the VDP interrupt inside one routine, for the note about
    // on-demand services. "unknown" until a statement of the routine says.
    if ((currentProc || null) !== machineLexicalProc) {
      machineLexicalProc = currentProc || null;
      machineLexicalNmi = "unknown";
    }
    if (currentVdpR1Classification) {
      const label = currentVdpR1Classification.label;
      if (label === "nmi off" || label === "screen off" || label === "screen on no nmi") {
        machineLexicalNmi = "off";
        } else if (label === "nmi on" || label === "screen on" || label === "coleco options") {
        machineLexicalNmi = "on";
        } else if (currentVdpR1Classification.kind === "authoritative") {
        // Screen-mode statements leave the display blank and the interrupt off.
        machineLexicalNmi = "off";
        }
    }
    if (line && (!currentVdpR1Classification ||
        (currentVdpR1Classification.kind === "modifier" &&
         !isBufferableVdpR1PureModifier(currentVdpR1Classification)))) {
      // Enabling NMI can deliver a latched vblank immediately. Flush using
      // the pre-transition R1 state so these writes stay in source order.
      flushBufferedVdpR1PureModifiers();
    }
    {
      const machineDeclaration = handleMachineDeclaration({ line, rawLine, insideRoutine: Boolean(currentProc || currentFunction) });
      if (machineDeclaration.handled) {
        if (!machineDeclaration.ok) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${machineDeclaration.log}` };
        if (nativeEosWithoutNmi) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: '${rawLine.trim()}' needs the OS7 cartridge runtime and is not available on native EOS.` };
        }
        if (machineDeclaration.kind === "hook-saving") {
          if (onFrameHook && lowerName(onFrameHook.name) !== lowerName(machineDeclaration.name)) {
            return { ok: false, asmBody: "", log: `Only one on vblank hook is supported. Existing hook: ${onFrameHook.name}; offending line: ${rawLine}` };
          }
          onFrameHook = {
            name: machineDeclaration.name,
            asmLabel: ensureProcAsmSymbol(machineDeclaration.name),
            saving: machineDeclaration.registers,
            line: sourceLineNumber + 1
          };
        } else if (machineDeclaration.kind === "raw-nmi") {
          if (rawNmiHook && lowerName(rawNmiHook.name) !== lowerName(machineDeclaration.name)) {
            return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: only one 'on nmi ... raw' handler can own the NMI vector. Existing handler: ${rawNmiHook.name}.` };
          }
          rawNmiHook = {
            name: machineDeclaration.name,
            asmLabel: ensureProcAsmSymbol(machineDeclaration.name),
            line: sourceLineNumber + 1
          };
        }
        continue;
      }
      const removedOnFrame = line.match(/^on\s+frame\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (removedOnFrame) {
        return { ok: false, asmBody: "", log: `'${rawLine.trim()}' was removed at top level; use 'on vblank ${removedOnFrame[1]}'` };
      }
      const onFrameMatch = line.match(/^on\s+vblank\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (onFrameMatch) {
        if (currentProc || currentFunction) {
          return { ok: false, asmBody: "", log: `on vblank must be declared at top level: ${rawLine}` };
        }
        if (onFrameHook && lowerName(onFrameHook.name) !== lowerName(onFrameMatch[1])) {
          return { ok: false, asmBody: "", log: `Only one on vblank hook is supported. Existing hook: ${onFrameHook.name}; offending line: ${rawLine}` };
        }
        const hookName = onFrameMatch[1];
        onFrameHook = { name: hookName, asmLabel: ensureProcAsmSymbol(hookName) };
        continue;
      }
    }
    {
      const enterMatch = line.match(/^enter\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (enterMatch) {
        const scene = sceneParsing.scenes.find((entry) => lowerName(entry.name) === lowerName(enterMatch[1]));
        if (!scene) return { ok: false, asmBody: "", log: `Unknown scene '${enterMatch[1]}' at line ${sourceLineNumber + 1}` };
        if (currentProc && lowerName(currentProc) !== "start") {
          return { ok: false, asmBody: "", log: `enter ${scene.name} is only valid from mainline in Amy scene v1.` };
        }
        ensureImplicitStartForExecutable();
        if (!guardOffRoutine) body.push("    call AMY_VRAM_BEGIN");
        body.push("    xor a");
        body.push("    ld (AMY_ACTIVE_SCENE),a");
        if (debugScenePoison) body.push("    call AMY_SCENE_DEBUG_POISON");
        body.push(`    call ${ensureProcAsmSymbol(scene.enterRoutine)}`);
        body.push(`    ld a,${scene.value}`);
        body.push("    ld (AMY_ACTIVE_SCENE),a");
        if (!guardOffRoutine) body.push("    call AMY_VRAM_END");
        continue;
      }
    }
    {
      const bankRom = line.match(/^bank\s+rom\s+(64|128|256|512|1024)(?:\s*kb)?$/i);
      if (bankRom) {
        if (megaCartRomSizeKb != null) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: BANK ROM may appear only once.` };
        }
        megaCartRomSizeKb = Number(bankRom[1]);
        continue;
      }
      const bankDecompress = line.match(/^decompress\s+(amyz|amyzt|zx0|zx1|zx2|zx7|aplib|megalz|exomizer|upkr|msc1|dan1|dan2|dan3|mdkrle|pletter|lzf|bitbuster|nibble|rle)\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+bank\s+(\d+)\s+to\s+(vram\.(?:pattern|color|name|spr_pat|spr_attr)(?:\s*\+\s*.+)?|vram\s+(?:\$[0-9A-Fa-f]+|[0-9]+))$/i);
      if (bankDecompress) {
        if (megaCartRomSizeKb == null) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked DECOMPRESS requires BANK ROM first.` };
        }
        const codec = bankDecompress[1].toLowerCase() === "rle" ? "mdkrle" : bankDecompress[1].toLowerCase();
        const publicName = bankDecompress[2];
        const logicalBank = Number(bankDecompress[3]);
        const targetExpr = bankDecompress[4].trim();
        const bankCount = megaCartRomSizeKb / 16;
        if (logicalBank < 1 || logicalBank >= bankCount) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked DECOMPRESS must use bank 1-${bankCount - 1} for a ${megaCartRomSizeKb} KB MegaCart.` };
        }
        const targetCode = emitLoadVramAddressIntoDE(targetExpr);
        if (!targetCode) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: invalid VRAM decompression destination: ${rawLine}` };
        }
        ensureMegaCartCurrentBank();
        const trampolineLabel = `AMY_MEGACART_DECOMPRESS_${codec.toUpperCase()}_BANK_${logicalBank}_${publicName}`;
        ensureImplicitStartForExecutable();
        body.push(...wrapVramUploadLines([...targetCode, `    call ${trampolineLabel}`]));
        if (!megaCartImports.some((entry) => entry.kind === "data" && entry.bank === logicalBank && entry.name.toLowerCase() === publicName.toLowerCase() && entry.codec === codec)) {
          megaCartImports.push({ bank: logicalBank, name: publicName, kind: "data", operation: "decompress-vram", codec, trampolineLabel });
        }
        megaCartSelectedBanks.add(logicalBank);
        continue;
      }
      const bankCopy = line.match(/^copy\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+bank\s+(\d+)\s+count\s+([A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+)\s+to\s+(vram\.(?:pattern|color|name|spr_pat|spr_attr)(?:\s*\+\s*.+)?|vram\s+(?:\$[0-9A-Fa-f]+|[0-9]+))$/i);
      if (bankCopy) {
        if (megaCartRomSizeKb == null) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked COPY requires BANK ROM first.` };
        const publicName = bankCopy[1];
        const logicalBank = Number(bankCopy[2]);
        const countToken = bankCopy[3];
        const targetExpr = bankCopy[4].trim();
        const bankCount = megaCartRomSizeKb / 16;
        if (logicalBank < 1 || logicalBank >= bankCount) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked COPY must use bank 1-${bankCount - 1} for a ${megaCartRomSizeKb} KB MegaCart.` };
        const targetCode = emitLoadVramAddressIntoDE(targetExpr);
        const countCode = emitLoadCountIntoBC(countToken);
        if (!targetCode || !countCode) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: invalid banked COPY count or VRAM destination: ${rawLine}` };
        ensureMegaCartCurrentBank();
        const trampolineLabel = `AMY_MEGACART_COPY_BANK_${logicalBank}_${publicName}_TO_VRAM`;
        ensureImplicitStartForExecutable();
        body.push(...wrapVramUploadLines([...targetCode, ...countCode, `    call ${trampolineLabel}`]));
        if (!megaCartImports.some((entry) => entry.kind === "data" && entry.operation === "copy-vram" && entry.bank === logicalBank && entry.name.toLowerCase() === publicName.toLowerCase())) {
          megaCartImports.push({ bank: logicalBank, name: publicName, kind: "data", operation: "copy-vram", trampolineLabel });
        }
        megaCartSelectedBanks.add(logicalBank);
        continue;
      }
      const bankCopyRam = line.match(/^copy\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+bank\s+(\d+)\s+count\s+([A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+)\s+to\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (bankCopyRam) {
        if (megaCartRomSizeKb == null) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked COPY requires BANK ROM first.` };
        const publicName = bankCopyRam[1];
        const logicalBank = Number(bankCopyRam[2]);
        const countToken = bankCopyRam[3];
        const targetName = bankCopyRam[4];
        const bankCount = megaCartRomSizeKb / 16;
        if (logicalBank < 1 || logicalBank >= bankCount) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked COPY must use bank 1-${bankCount - 1} for a ${megaCartRomSizeKb} KB MegaCart.` };
        const targetInfo = getByteArrayBufferInfo(targetName, 1);
        const targetCode = targetInfo ? emitLoadArrayAddressIntoHL(targetName, "0") : null;
        const countCode = emitLoadCountIntoBC(countToken);
        if (!targetInfo || !targetCode || !countCode) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked COPY to RAM requires a byte-array destination and valid count: ${rawLine}` };
        const constantCount = tryEvaluateConstantExpression(normalizeExpression(countToken));
        if (Number.isInteger(constantCount) && constantCount > targetInfo.length) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: banked COPY count ${constantCount} exceeds ${targetName}[${targetInfo.length}].` };
        }
        ensureMegaCartCurrentBank();
        const trampolineLabel = `AMY_MEGACART_COPY_BANK_${logicalBank}_${publicName}_TO_RAM`;
        ensureImplicitStartForExecutable();
        body.push(...targetCode, "    ex de,hl", ...countCode, `    call ${trampolineLabel}`);
        if (!megaCartImports.some((entry) => entry.kind === "data" && entry.operation === "copy-ram" && entry.bank === logicalBank && entry.name.toLowerCase() === publicName.toLowerCase())) {
          megaCartImports.push({ bank: logicalBank, name: publicName, kind: "data", operation: "copy-ram", trampolineLabel });
        }
        megaCartSelectedBanks.add(logicalBank);
        continue;
      }
      const bankCall = line.match(/^call\s+bank\s+(\d+)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (bankCall) {
        if (megaCartRomSizeKb == null) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: CALL BANK requires BANK ROM first.` };
        }
        const logicalBank = Number(bankCall[1]);
        const bankCount = megaCartRomSizeKb / 16;
        if (logicalBank < 1 || logicalBank >= bankCount) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: CALL BANK must use bank 1-${bankCount - 1} for a ${megaCartRomSizeKb} KB MegaCart.` };
        }
        const publicName = bankCall[2];
        ensureMegaCartCurrentBank();
        const trampolineLabel = `AMY_MEGACART_CALL_BANK_${logicalBank}_${publicName}`;
        ensureImplicitStartForExecutable();
        body.push(`    call ${trampolineLabel}`);
        if (!megaCartImports.some((entry) => entry.kind === "procedure" && entry.bank === logicalBank && entry.name.toLowerCase() === publicName.toLowerCase())) {
          megaCartImports.push({ bank: logicalBank, name: publicName, kind: "procedure", trampolineLabel });
        }
        megaCartSelectedBanks.add(logicalBank);
        continue;
      }
      const bankSelect = line.match(/^bank\s+select\s+(\d+)$/i);
      if (bankSelect) {
        if (megaCartRomSizeKb == null) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: BANK SELECT requires BANK ROM first.` };
        }
        const logicalBank = Number(bankSelect[1]);
        const bankCount = megaCartRomSizeKb / 16;
        if (logicalBank < 1 || logicalBank >= bankCount) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: BANK SELECT must be 1-${bankCount - 1} for a ${megaCartRomSizeKb} KB MegaCart.` };
        }
        ensureMegaCartCurrentBank();
        ensureImplicitStartForExecutable();
        body.push(`    call AMY_MEGACART_SELECT_BANK_${logicalBank}`);
        if (!megaCartSelectedBanks.has(logicalBank)) {
          megaCartSelectedBanks.add(logicalBank);
          const physicalBank = logicalBank - 1;
          romData.push(`AMY_MEGACART_SELECT_BANK_${logicalBank}:`);
          romData.push("    push af");
          romData.push(`    ld a,($${(0xFFC0 + physicalBank).toString(16).toUpperCase()})`);
          romData.push("    push af");
          romData.push(`    ld a,${logicalBank}`);
          romData.push(`    ld (${megaCartCurrentBankLabel}),a`);
          romData.push("    pop af");
          romData.push("    pop af");
          romData.push("    ret");
        }
        continue;
      }
      const bankSection = line.match(/^bank\s+(\d+)$/i);
      if (bankSection) {
        return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: BANK ${bankSection[1]} is a bank-output boundary. Put that section in a switchable-bank project file until bank-aware linking is enabled.` };
      }
      if (/^(?:strip\s+\w+\s+from\b|shifted\s+tiles\b)/i.test(line) && !inData) {
        if (currentProc || currentFunction) return { ok: false, asmBody: "", log: `Scroll declarations must appear at top level: ${rawLine}` };
        const declaration = scroll.compile(line, rawLine, nmiKnownOffNow());
        if (!declaration.ok) return { ok: false, asmBody: "", log: declaration.log };
        continue;
      }
      if (/^voice\s+bank\b/i.test(line) && !inData) {
        if (currentProc || currentFunction || !sampledVoicePlatform) {
          return { ok: false, asmBody: "", log: "Voice bank requires a top-level ColecoVision cartridge or MegaCart fixed source." };
        }
        const declaration = sampledVoice.declare(line);
        if (!declaration.ok) return { ok: false, asmBody: "", log: declaration.log };
        continue;
      }
      const byteDataDeclaration = line.match(/^data\s+([A-Za-z_][A-Za-z0-9_]*)\s+bytes(?:\s|$)/i);
      if (byteDataDeclaration && !mapHasInsensitive(dataBlocks, byteDataDeclaration[1])) {
        const provisionalName = [...dataLengths.keys()].find((name) => lowerName(name) === lowerName(byteDataDeclaration[1]));
        if (provisionalName) dataLengths.delete(provisionalName);
      }
      const dataMetaStmt = handleDataMetaStatement({
        line,
        rawLine,
        body,
        quantumSlots,
        state: {
          get inData() { return inData; },
          set inData(value) { inData = value; },
          get inAsm() { return inAsm; },
          set inAsm(value) { inAsm = value; },
          get asmNeedsImplicitStart() { return asmNeedsImplicitStart; },
          set asmNeedsImplicitStart(value) { asmNeedsImplicitStart = value; },
          get asmRelax() { return asmRelax; },
          set asmRelax(value) { asmRelax = value; },
          get asmTimedDepth() { return asmTimedDepth; },
          set asmTimedDepth(value) { asmTimedDepth = value; },
          get asmBuffer() { return asmBuffer; },
          set asmBuffer(value) { asmBuffer = value; },
          get selectedMemoryProfile() { return selectedMemoryProfile; },
          set selectedMemoryProfile(value) { selectedMemoryProfile = value; },
          get ramLayout() { return ramLayout; },
          set ramLayout(value) { ramLayout = value; },
          get minUserRamStart() { return deps.minUserRamStart || 0; },
          get nextRamAddress() { return nextRamAddress; },
          set nextRamAddress(value) { nextRamAddress = value; },
          get inferredMemoryCaps() { return inferredMemoryCaps; },
          get assets() { return assets; },
          get cartridgeMeta() { return cartridgeMeta; },
          set cartridgeMeta(value) { cartridgeMeta = value; },
          get hasRamOverlay() { return overlayDefinitions.size > 0; },
          get detachedAsmData() { return romData; },
          get insideRoutine() { return Boolean(currentFunction || (currentProc && lowerName(currentProc) !== "start")); },
          get needsImplicitStart() { return !currentProc; },
          ensureImplicitStartForExecutable,
          // Debug-only statements must leave the identity of user ASM labels intact.
          get sourceLineNumber() { return sourceLineNumber + 1 - insertedSourceMarkerCount; },
          resolveAsmInclude: (includePath) => resolveStaticAbiInclude?.(includePath),
          rewriteUserSymbolsInExpression,
          rewriteUserSymbolsInAsmLine,
          registerInlineAsmSymbol: (name) => inlineAsmSymbols.add(lowerName(name)),
          describeGlobalNameCollision
        },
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
      });
      if (dataMetaStmt.handled) {
        if (!dataMetaStmt.ok) return { ok: false, asmBody: "", log: dataMetaStmt.log };
        continue;
      }
    }

    {
      const uploadPicture = line.match(/^upload\s+picture\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+with\s+nmi)?$/i);
      if (uploadPicture) {
        const emitted = emitUploadPicture(uploadPicture[1], rawLine, { keepNmi: /\s+with\s+nmi\s*$/i.test(line) });
        if (!emitted.ok) return { ok: false, asmBody: "", log: emitted.log };
        ensureImplicitStartForExecutable();
        body.push(...emitted.lines);
        continue;
      }

      const showPicture = line.match(/^show\s+picture\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (showPicture) {
        const emitted = emitShowPicture(showPicture[1], rawLine);
        if (!emitted.ok) return { ok: false, asmBody: "", log: emitted.log };
        ensureImplicitStartForExecutable();
        body.push(...emitted.lines);
        continue;
      }
    }

    {
      const tileType = line.match(/^tile\s+type\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i);
      if (tileType) {
        const typeName = tileType[1];
        const collision = validateGlobalUserName(typeName, "tile type", rawLine);
        if (collision) return { ok: false, asmBody: "", log: collision };
        const values = new Set();
        const parts = splitTopLevelArgs(tileType[2]);
        if (!parts.length) return { ok: false, asmBody: "", log: `tile type requires at least one tile value: ${rawLine}` };
        for (const partRaw of parts) {
          const part = normalizeExpression(partRaw.trim());
          const inherited = getTileTypeInfo(part);
          if (inherited) {
            for (const value of inherited.values) values.add(value);
            continue;
          }
          const numeric = tryEvaluateCompileTimeNumericExpression(part);
          if (!Number.isInteger(numeric) || numeric < 0 || numeric > 255) {
            return { ok: false, asmBody: "", log: `tile type '${typeName}' expects byte tile values or existing tile type names: ${rawLine}` };
          }
          values.add(numeric & 0xFF);
        }
        tileTypes.set(typeName, { name: typeName, values: [...values].sort((a, b) => a - b) });
        continue;
      }
    }

    {
      const hitbox = line.match(/^hitbox\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*,\s*(.+?)\s+size\s+(.+?)\s*,\s*(.+)$/i);
      if (hitbox) {
        const hitboxName = hitbox[1];
        const collision = validateGlobalUserName(hitboxName, "hitbox", rawLine);
        if (collision) return { ok: false, asmBody: "", log: collision };
        const x = tryEvaluateCompileTimeNumericExpression(normalizeExpression(hitbox[2]));
        const y = tryEvaluateCompileTimeNumericExpression(normalizeExpression(hitbox[3]));
        const width = tryEvaluateCompileTimeNumericExpression(normalizeExpression(hitbox[4]));
        const height = tryEvaluateCompileTimeNumericExpression(normalizeExpression(hitbox[5]));
        if (![x, y, width, height].every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) {
          return { ok: false, asmBody: "", log: `hitbox '${hitboxName}' expects byte constants: ${rawLine}` };
        }
        if (width === 0 || height === 0) {
          return { ok: false, asmBody: "", log: `hitbox '${hitboxName}' width and height must be greater than zero: ${rawLine}` };
        }
        hitboxes.set(hitboxName, { name: hitboxName, x: x & 0xFF, y: y & 0xFF, width: width & 0xFF, height: height & 0xFF });
        symbols.add(hitboxName);
        continue;
      }
    }

    {
      const timerDecl = line.match(/^timer\s+([A-Za-z_][A-Za-z0-9_]*)\s+(every|after)\s+(.+?)\s+ticks?(?:\s+(stopped|inactive))?$/i);
      if (timerDecl) {
        if (currentProc || currentFunction) {
          return { ok: false, asmBody: "", log: `timer declarations must be top-level: ${rawLine}` };
        }
        const timerName = timerDecl[1];
        const mode = timerDecl[2].toLowerCase() === "every" ? "repeat" : "once";
        const intervalResult = resolveTimerInterval(timerDecl[3], rawLine);
        if (!intervalResult.ok) return { ok: false, asmBody: "", log: intervalResult.log };
        const initiallyActive = !timerDecl[4];
        const defined = defineAmyTimer(timerName, mode, intervalResult.value, initiallyActive, rawLine);
        if (!defined.ok) return { ok: false, asmBody: "", log: defined.log };
        continue;
      }

      const startStopTimer = line.match(/^(start|stop)\s+timer\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (startStopTimer) {
        const timer = getTimerInfo(startStopTimer[2]);
        if (!timer) return { ok: false, asmBody: "", log: `Unknown timer '${startStopTimer[2]}': ${rawLine}` };
        ensureImplicitStartForExecutable();
        body.push(...emitSetTimerBytes(timer, startStopTimer[1].toLowerCase() === "start"));
        continue;
      }
    }

    {
      const declarationStmt = handleDeclarationStatement({
        line,
        rawLine,
        state: {
          body,
          declarations,
          runtimeDeclarations,
          runtimeVars,
          runtimeInit,
          runtimeInitRecords,
          boolPackInits,
          symbols,
          compileTimeConstants,
          rewriteUserSymbolsInExpression,
          get currentProc() { return currentProc; },
          get openedImplicitStart() { return openedImplicitStart; },
          isValidSymbolName,
          isReservedAmyIdentifier,
          describeGlobalNameCollision,
          mapHasInsensitive,
          formatIxOffset,
          get nextBoolBit() { return nextBoolBit; },
          set nextBoolBit(value) { nextBoolBit = value; },
          get boolPackCount() { return boolPackCount; },
          set boolPackCount(value) { boolPackCount = value; },
          get currentBoolPackLabel() { return currentBoolPackLabel; },
          set currentBoolPackLabel(value) { currentBoolPackLabel = value; },
          get currentBoolPackAddress() { return currentBoolPackAddress; },
          set currentBoolPackAddress(value) { currentBoolPackAddress = value; },
          isStaticLocalProcCandidate: (name) => staticLocalProcCandidates.has(name),
          isStaticAbiProcCandidate: (name) => staticAbiProcCandidates.has(name),
          get hasRuntimeRamDeclarations() { return hasRuntimeRamDeclarations; },
          set hasRuntimeRamDeclarations(value) { hasRuntimeRamDeclarations = value; },
          get hasRuntimeInit() { return hasRuntimeInit; },
          set hasRuntimeInit(value) { hasRuntimeInit = value; }
        },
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
      });
      if (declarationStmt.handled) {
        if (!declarationStmt.ok) return { ok: false, asmBody: "", log: declarationStmt.log };
        continue;
      }
    }

    {
      const normalizedFutureLine = (index) => String(lines[index] || "").replace(/'.*$/, "").trim();
      const skipDetachedAsmBlock = (index) => {
        if (!/^asm(?:\s+relax)?\s*\{/i.test(normalizedFutureLine(index))) return index;
        while (index + 1 < lines.length && !/^\s*}\s*$/.test(String(lines[index] || ""))) index += 1;
        return index + 1;
      };
      const findExplicitSubEnd = (startIndex) => {
        for (let probe = startIndex + 1; probe < lines.length; probe += 1) {
          const probeLine = normalizedFutureLine(probe);
          if (/^end\s+sub$/i.test(probeLine)) return probe;
          if (/^(?:sub|function)\s+/i.test(probeLine)) return -1;
        }
        return -1;
      };
      const findMainResumeAfterRoutineBlock = (startIndex) => {
        let routineStart = startIndex;
        for (;;) {
          const endIndex = findExplicitSubEnd(routineStart);
          if (endIndex < 0) return -1;
          let probe = endIndex + 1;
          while (probe < lines.length) {
            const probeLine = normalizedFutureLine(probe);
            if (!probeLine) { probe += 1; continue; }
            if (/^asm(?:\s+relax)?\s*\{/i.test(probeLine)) { probe = skipDetachedAsmBlock(probe); continue; }
            if (/^sub\s+/i.test(probeLine)) { routineStart = probe; break; }
            return probe;
          }
          if (probe >= lines.length) return -1;
        }
      };
      const explicitSubEnd = /^sub\s+/i.test(line) ? findExplicitSubEnd(sourceLineNumber) : -1;
      const mainResumeIndex = explicitSubEnd >= 0 ? findMainResumeAfterRoutineBlock(sourceLineNumber) : -1;
      const lastGeneratedLine = [...body].reverse().find((entry) => {
        const text = String(entry || "").trim();
        return text && !text.startsWith(";") && !/^[A-Za-z_][A-Za-z0-9_]*:$/.test(text);
      }) || "";
      const mainCanFallThrough = !/^(?:ret|reti|retn|(?:jp|jr)\s+(?:[A-Za-z]+,\s*)?[A-Za-z_][A-Za-z0-9_]*)$/i.test(String(lastGeneratedLine).trim());
      const routineEndsExplicitly = explicitSubEnd >= 0 && mainResumeIndex >= 0 && mainCanFallThrough;
      const resumesAfterThisEnd = /^end\s+sub$/i.test(line) && (() => {
        let probe = sourceLineNumber + 1;
        while (probe < lines.length) {
          const probeLine = normalizedFutureLine(probe);
          if (!probeLine) { probe += 1; continue; }
          if (/^asm(?:\s+relax)?\s*\{/i.test(probeLine)) { probe = skipDetachedAsmBlock(probe); continue; }
          return !/^sub\s+/i.test(probeLine);
        }
        return false;
      })();
      const procFunctionStmt = handleProcFunctionStatement({
        line,
        rawLine,
        body,
        state: {
          get currentProc() { return currentProc; },
          set currentProc(value) { currentProc = value; },
          get currentFunction() { return currentFunction; },
          set currentFunction(value) { currentFunction = value; },
          get openedImplicitStart() { return openedImplicitStart; },
          set openedImplicitStart(value) { openedImplicitStart = value; },
          get pendingMainContinuation() { return pendingMainContinuation; },
          set pendingMainContinuation(value) { pendingMainContinuation = value; },
          isStaticAbiProcCandidate: (name) => staticAbiProcCandidates.has(name)
        },
        isSupportedSourceTypeName,
        isRemovedSourceTypeName,
        canonicalSourceTypeList,
        emitCurrentProcReturnLines,
        emitCurrentProcReturnLinesIfNeeded,
        bodyAlreadyEndsWith,
        ensureProcAsmSymbol,
        ensureProcFrame,
        procSignatures,
        ensureProcLocalMap,
        functionReturnTypes,
        normalizeRuntimeType,
        normalizeDeclaredType,
        openStartProc,
        makeGeneratedLabel,
        allowMainContinuation: routineEndsExplicitly,
        resumeMainContinuation: resumesAfterThisEnd,
        addCompilerWarning
      });
      if (procFunctionStmt.handled) {
        if (!procFunctionStmt.ok) return { ok: false, asmBody: "", log: procFunctionStmt.log };
        resetVdpR1SemanticTracking();
        const inferredRoutineMode = currentProc
          ? inferredRoutineGraphicsModes.get(currentProc.toLowerCase())
          : null;
        currentClsModeAmbiguous = inferredRoutineMode === "ambiguous";
        currentGraphicsMode = inferredRoutineMode && inferredRoutineMode !== "ambiguous"
          ? inferredRoutineMode
          : null;
        continue;
      }
    }

    {
      const includeAsmStmt = line.match(/^include\s+asm\s+"([^"]+)"\s*$/i);
      if (includeAsmStmt) {
        const includePath = includeAsmStmt[1].replace(/\\/g, "/");
        body.push(`include "${includePath}"`);
        continue;
      }
    }

    {
      const callAsmStmt = line.match(/^call\s+asm\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+with\s+(.+))?$/i);
      if (callAsmStmt) {
        ensureImplicitStartForExecutable();
        const label = callAsmStmt[1];
        const argsText = callAsmStmt[2]?.trim();
        const lines = [];
        const usedRegs = new Set();

        function reserveAsmRegister(reg) {
          const normalized = reg.toLowerCase();
          const pairs = { h: "hl", l: "hl", d: "de", e: "de", b: "bc", c: "bc" };
          if (["hl", "de", "bc"].includes(normalized)) {
            for (const half of normalized) {
              if (usedRegs.has(half)) return `call asm cannot set ${normalized} and ${half} in the same statement.`;
            }
          } else if (pairs[normalized] && usedRegs.has(pairs[normalized])) {
            return `call asm cannot set ${normalized} and ${pairs[normalized]} in the same statement.`;
          }
          usedRegs.add(normalized);
          return null;
        }

        function emitLoadAsmRegister(reg, valueToken) {
          const normalized = reg.toLowerCase();
          const value = valueToken.trim();
          const conflict = reserveAsmRegister(normalized);
          if (conflict) return { ok: false, log: conflict };
          const addressMatch = value.match(/^address\s+of\s+(.+)$/i);
          if (addressMatch && !["hl", "de", "bc"].includes(normalized)) {
            return { ok: false, log: `call asm address arguments require hl, de, or bc, not ${normalized}.` };
          }
          if (["a", "b", "c", "d", "e", "h", "l"].includes(normalized)) {
            const load = emitLoadInt8Into(normalized, value);
            if (!load) return { ok: false, log: `cannot load ${value} into ${normalized} for '${rawLine.trim()}'` };
            return { ok: true, lines: load };
          }
          if (normalized === "hl") {
            let load = null;
            if (addressMatch) load = emitLoadSourceAddressIntoHL(addressMatch[1].trim());
            else if (/^vram(?:\.|\s+)/i.test(value)) load = emitLoadVramAddressIntoHL(value);
            if (!load) load = emitLoadInt16IntoHL(value);
            if (!load) load = emitLoadSourceAddressIntoHL(value);
            if (!load) return { ok: false, log: `cannot load ${value} into hl for '${rawLine.trim()}'` };
            return { ok: true, lines: load };
          }
          if (normalized === "de") {
            let load = null;
            if (addressMatch) {
              const hlLoad = emitLoadSourceAddressIntoHL(addressMatch[1].trim());
              if (hlLoad) load = [...hlLoad, "    ex de,hl"];
            } else if (/^vram(?:\.|\s+)/i.test(value)) load = emitLoadVramAddressIntoDE(value);
            if (!load) {
              const hlLoad = emitLoadInt16IntoHL(value) || emitLoadSourceAddressIntoHL(value);
              if (hlLoad) load = [...hlLoad, "    ex de,hl"];
            }
            if (!load) return { ok: false, log: `cannot load ${value} into de for '${rawLine.trim()}'` };
            return { ok: true, lines: load };
          }
          if (normalized === "bc") {
            let load = null;
            if (addressMatch) {
              const hlLoad = emitLoadSourceAddressIntoHL(addressMatch[1].trim());
              if (hlLoad) load = [...hlLoad, "    ld b,h", "    ld c,l"];
            }
            if (!load) load = emitLoadCountIntoBC(value) || emitLoadUnsignedInt16ValueIntoBC(value);
            if (!load) return { ok: false, log: `cannot load ${value} into bc for '${rawLine.trim()}'` };
            return { ok: true, lines: load };
          }
          return { ok: false, log: `unsupported call asm register '${reg}' in '${rawLine.trim()}'` };
        }

        function emitStageAsmArgument(reg, valueToken) {
          const normalized = reg.toLowerCase();
          const value = valueToken.trim();
          const addressMatch = value.match(/^address\s+of\s+(.+)$/i);
          if (addressMatch) {
            if (!["hl", "de", "bc"].includes(normalized)) {
              return { ok: false, log: `call asm address arguments require hl, de, or bc, not ${normalized}.` };
            }
            const load = emitLoadSourceAddressIntoHL(addressMatch[1].trim());
            return load ? { ok: true, lines: load } : { ok: false, log: `cannot take address of ${addressMatch[1].trim()}` };
          }
          if (["a", "b", "c", "d", "e", "h", "l"].includes(normalized)) {
            const load = emitLoadInt8Into("a", value);
            return load ? { ok: true, lines: [...load, "    ld l,a", "    ld h,0"] } : { ok: false, log: `cannot load ${value} for ${normalized}` };
          }
          let load = null;
          if (/^vram(?:\.|\s+)/i.test(value)) load = emitLoadVramAddressIntoHL(value);
          if (!load) load = emitLoadInt16IntoHL(value);
          if (!load) load = emitLoadSourceAddressIntoHL(value);
          return load ? { ok: true, lines: load } : { ok: false, log: `cannot load ${value} for ${normalized}` };
        }

        if (argsText) {
          const assignments = argsText.split(/\s*,\s*/).filter(Boolean);
          const parsedAssignments = [];
          for (const assignment of assignments) {
            const match = assignment.match(/^(a|b|c|d|e|h|l|hl|de|bc)\s*=\s*(.+)$/i);
            if (!match) {
              return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: invalid call asm argument '${assignment}'` };
            }
            const conflict = reserveAsmRegister(match[1]);
            if (conflict) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${conflict}` };
            parsedAssignments.push({ reg: match[1].toLowerCase(), value: match[2] });
          }
          if (parsedAssignments.length === 1) {
            usedRegs.clear();
            const loaded = emitLoadAsmRegister(parsedAssignments[0].reg, parsedAssignments[0].value);
            if (!loaded.ok) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${loaded.log}` };
            lines.push(...loaded.lines);
          } else {
            const staged = [...parsedAssignments].sort((left, right) => (left.reg === "hl" ? -1 : 0) - (right.reg === "hl" ? -1 : 0));
            for (const argument of staged) {
              const loaded = emitStageAsmArgument(argument.reg, argument.value);
              if (!loaded.ok) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${loaded.log}` };
              lines.push(...loaded.lines, "    push hl");
            }
            for (const argument of [...staged].reverse()) {
              if (["hl", "de", "bc"].includes(argument.reg)) lines.push(`    pop ${argument.reg}`);
              else lines.push("    pop hl", `    ld ${argument.reg},l`);
            }
          }
        }
        const asmCallerFrame = currentProc ? procFrames.get(currentProc) : null;
        const preserveIx = !!asmCallerFrame
          && (asmCallerFrame.usesIxFrame || asmCallerFrame.usesIxAlias || asmCallerFrame.size > 0);
        if (preserveIx) lines.push("    push ix");
        lines.push(`    call ${label}`);
        if (preserveIx) lines.push("    pop ix");
        body.push(...lines);
        continue;
      }
    }
    {
      const includeStmt = line.match(/^include\s+"([^"]+)"\s*$/i);
      if (includeStmt) {
        const lastBodyLine = String(body[body.length - 1] || "").trim();
        const bodyEndsWithTerminator = /^(?:ret|reti|retn|(?:jp|jr)\s+[A-Za-z_][A-Za-z0-9_]*)$/i.test(lastBodyLine);
        if (currentProc && currentProc !== "Start" && bodyEndsWithTerminator) {
          currentProc = null;
          currentFunction = null;
        }
        if (currentProc === "Start" && openedImplicitStart) {
          emitCurrentProcReturnLinesIfNeeded();
          currentProc = null;
          currentFunction = null;
          openedImplicitStart = false;
        }
        const includePath = includeStmt[1].replace(/\\/g, "/");
        body.push(`include "${includePath}"`);
        continue;
      }
    }
    ensureImplicitStartForExecutable();

    {
      const recordIterator = line.match(/^__amy_record_iterator\s+([A-Za-z_][A-Za-z0-9_]*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (recordIterator) {
        pendingRecordIxIterator = null;
        const arrayName = recordIterator[1];
        const indexName = recordIterator[2];
        const aliasName = recordIterator[3];
        const arrayInfo = getRuntimeInfo(arrayName);
        const frame = procFrames.get(currentProc);
        const canPrepareIx = arrayInfo?.kind === "record_array"
          && currentProc !== "Start"
          && recordIxProcCandidates.has(currentProc)
          && recordAliasStack.length === 0
          && frame
          && !frame.usesIxFrame
          && frame.size === 0;
        if (canPrepareIx) {
          const loadAddress = emitLoadArrayAddressIntoHL(arrayName, "0");
          if (!loadAddress) {
            return { ok: false, asmBody: "", log: `Internal error: invalid record iterator base for ${arrayName}` };
          }
          frame.usesIxAlias = true;
          pendingRecordIxIterator = {
            arrayName: lowerName(arrayName),
            indexName: lowerName(indexName),
            aliasName: lowerName(aliasName),
            recordSize: arrayInfo.recordSize,
            loadAddress
          };
        }
        continue;
      }

      const arrayIterator = line.match(/^__amy_array_iterator\s+([A-Za-z_][A-Za-z0-9_]*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (arrayIterator) {
        pendingArrayIxIterator = null;
        const arrayName = arrayIterator[1];
        const indexName = arrayIterator[2];
        const arrayInfo = getRuntimeInfo(arrayName);
        const frame = procFrames.get(currentProc);
        const canPrepareIx = arrayInfo?.kind === "array"
          && arrayInfo.elementType === "int8"
          && currentProc !== "Start"
          && recordIxProcCandidates.has(currentProc)
          && recordAliasStack.length === 0
          && !activeArrayIxIterator
          && frame
          && !frame.usesIxFrame
          && frame.size === 0;
        if (canPrepareIx) {
          const loadAddress = emitLoadArrayAddressIntoHL(arrayName, "0");
          if (!loadAddress) {
            return { ok: false, asmBody: "", log: `Internal error: invalid byte-array iterator base for ${arrayName}` };
          }
          frame.usesIxAlias = true;
          pendingArrayIxIterator = {
            arrayName: lowerName(arrayName),
            indexName: lowerName(indexName),
            recordSize: 1,
            loadAddress
          };
        }
        continue;
      }

      if (/^__amy_end_array_iterator$/i.test(line)) {
        activeArrayIxIterator = null;
        pendingArrayIxIterator = null;
        continue;
      }

      if (/^end\s+with$/i.test(line)) {
        const alias = recordAliasStack.pop();
        if (!alias) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: end with without a matching with` };
        runtimeVars.delete(alias.name);
        continue;
      }

      const openRecordAlias = line.match(/^with(\s+each)?\s+([A-Za-z_][A-Za-z0-9_]*)\s*\[\s*(.+)\s*\]\s+as\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?$/i);
      if (openRecordAlias) {
        const generatedForEach = !!openRecordAlias[1];
        const arrayName = openRecordAlias[2];
        const indexToken = openRecordAlias[3].trim();
        const aliasName = openRecordAlias[4];
        const arrayInfo = getRuntimeInfo(arrayName);
        if (!arrayInfo || arrayInfo.kind !== "record_array") {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: with requires a fixed record array: ${rawLine.trim()}` };
        }
        if (getRuntimeInfo(aliasName) || recordAliasStack.some((entry) => lowerName(entry.name) === lowerName(aliasName))) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: record alias '${aliasName}' conflicts with an existing name` };
        }
        const staticAliasSafe = currentProc === "Start" || staticLocalProcCandidates.has(currentProc);
        if (!staticAliasSafe && !generatedForEach) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: with record aliases currently require Start or a proven non-reentrant subroutine` };
        }
        const loadAddress = emitLoadArrayAddressIntoHL(arrayName, indexToken);
        if (!loadAddress) {
          return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: invalid record-array index in ${rawLine.trim()}` };
        }
        const ixAliasFrame = procFrames.get(currentProc);
        const useIxAlias = staticAliasSafe
          && currentProc !== "Start"
          && recordIxProcCandidates.has(currentProc)
          && recordAliasStack.length === 0
          && ixAliasFrame
          && !ixAliasFrame.usesIxFrame
          && ixAliasFrame.size === 0;
        const preparedIxIterator = useIxAlias
          && forStack[forStack.length - 1]?.recordIxIterator
          && forStack[forStack.length - 1].recordIxIterator.arrayName === lowerName(arrayName)
          && forStack[forStack.length - 1].recordIxIterator.indexName === lowerName(indexToken)
          && forStack[forStack.length - 1].recordIxIterator.aliasName === lowerName(aliasName);
        const pointerAddress = staticAliasSafe && !useIxAlias ? reserveRam(`record alias ${aliasName}`, 2, rawLine.trim()) : null;
        if (useIxAlias) {
          const frame = procFrames.get(currentProc);
          if (!frame || frame.usesIxFrame || frame.size > 0) {
            return { ok: false, asmBody: "", log: `Internal error: IX record alias conflicts with the stack frame in ${currentProc}` };
          }
          frame.usesIxAlias = true;
          if (!preparedIxIterator) body.push(...emitLoadAddressIntoIX(loadAddress));
        } else if (staticAliasSafe) {
          body.push(...loadAddress, `    ld (${formatHex16(pointerAddress)}),hl`);
        }
        runtimeVars.set(aliasName, {
          kind: "record",
          type: "record",
          declaredType: arrayInfo.recordTypeName,
          recordTypeName: arrayInfo.recordTypeName,
          recordSize: arrayInfo.recordSize,
          storage: useIxAlias ? "ix_alias" : (staticAliasSafe ? "alias_pointer" : "dynamic_record_alias"),
          isAliasPointer: staticAliasSafe && !useIxAlias,
          isIxAlias: useIxAlias,
          isDynamicRecordAlias: !staticAliasSafe,
          aliasArrayName: arrayName,
          aliasIndexToken: indexToken,
          pointerAddress
        });
        recordAliasStack.push({ name: aliasName, pointerAddress, useIxAlias });
        continue;
      }
    }

    {
      const setMetasprite = line.match(/^set\s+metasprite\s+([A-Za-z_][A-Za-z0-9_]*)\s+frame\s+(.+?)\s+to\s+(.+?)\s*,\s*(.+?)\s+using\s+sprite\s+(.+)$/i);
      if (setMetasprite) {
        const definition = metaspriteLowering.definitions.get(setMetasprite[1].toLowerCase());
        if (!definition) return { ok: false, asmBody: "", log: `Unknown metasprite data '${setMetasprite[1]}': ${rawLine}` };
        const firstSprite = tryEvaluateConstantExpression(setMetasprite[5]);
        if (!Number.isInteger(firstSprite) || firstSprite < 0 || firstSprite + definition.layers > 32) {
          return { ok: false, asmBody: "", log: `set metasprite requires a constant sprite range within 0..31: ${rawLine}` };
        }
        const frameConstant = tryEvaluateConstantExpression(setMetasprite[2]);
        if (Number.isInteger(frameConstant) && (frameConstant < 0 || frameConstant >= definition.frames)) {
          return { ok: false, asmBody: "", log: `Metasprite ${definition.name} frame ${frameConstant} is outside 0..${definition.frames - 1}.` };
        }
        const loadY = emitLoadInt8ValueIntoPreserving("b", setMetasprite[3], []);
        const loadX = emitLoadInt8ValueIntoPreserving("c", setMetasprite[4], ["b"]);
        const loadFrame = emitLoadInt8ValueIntoPreserving("a", setMetasprite[2], ["b", "c"]);
        if (!loadY || !loadX || !loadFrame) {
          return { ok: false, asmBody: "", log: `set metasprite requires byte-sized frame and coordinates: ${rawLine}` };
        }
        const stride = definition.layers * 2;
        const scaleFrame = stride === 2 ? ["    add a,a"]
          : stride === 4 ? ["    add a,a", "    add a,a"]
            : stride === 6 ? ["    ld e,a", "    add a,a", "    add a,e", "    add a,a"]
              : ["    add a,a", "    add a,a", "    add a,a"];
        const loopLabel = makeGeneratedLabel("METASPRITE_LOOP");
        body.push(
          ...loadY,
          ...loadX,
          ...loadFrame,
          ...scaleFrame,
          "    ld e,a",
          "    ld d,0",
          `    ld hl,AMY_UDATA_${definition.name}`,
          "    add hl,de",
          "    push ix",
          "    push hl",
          "    pop ix",
          `    ld hl,AMY_SPRITE_TABLE+${firstSprite * 4}`,
          `    ld d,${definition.layers}`,
          `${loopLabel}:`,
          "    ld (hl),b",
          "    inc hl",
          "    ld (hl),c",
          "    inc hl",
          "    ld a,(ix+0)",
          "    ld (hl),a",
          "    inc hl",
          "    ld a,(ix+1)",
          "    ld (hl),a",
          "    inc hl",
          "    inc ix",
          "    inc ix",
          "    dec d",
          `    jr nz,${loopLabel}`,
          "    pop ix"
        );
        continue;
      }

      if (MACHINE_STATEMENT_GATE.test(line)) {
        const machineStmt = compileMachineStatement(line, rawLine, sourceLineNumber + 1);
        if (!machineStmt.ok) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${machineStmt.log}` };
        body.push(...machineStmt.lines);
        continue;
      }
      if (rawFormNow && !inAsm) {
        const special = rawForms.compileSpecial(line, rawLine, rawFormNow, vramGuardChunkDisplayOff);
        if (special.handled) {
          if (!special.ok) return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: ${special.log}` };
          body.push(...special.lines);
          rawFormHandledSpecially = true;
          continue;
        }
      }
      const raycastStmt = raycast.compile(line, rawLine, currentGraphicsMode, nmiKnownOffNow(), rawFormNow);
      if (raycastStmt.handled) {
        if (!raycastStmt.ok) return { ok: false, asmBody: "", log: raycastStmt.log };
        body.push(...raycastStmt.lines);
        continue;
      }
      const scrollStmt = scroll.compile(line, rawLine, nmiKnownOffNow(), rawFormNow);
      if (scrollStmt.handled) {
        if (!scrollStmt.ok) return { ok: false, asmBody: "", log: scrollStmt.log };
        body.push(...scrollStmt.lines);
        continue;
      }
      const displayGraphicsSpriteStmt = compileDisplayGraphicsSpriteGuarded({
        line,
        rawLine,
        preferScreenOnNoNmi,
        currentGraphicsMode,
        emitLoadInt8Into,
        emitLoadInt8ValueInto,
        emitLoadInt16IntoHL,
        emitLoadInt8ValueIntoPreserving,
        tryEvaluateConstantExpression,
        formatHex16,
        makeGeneratedLabel,
        usesSpriteFlicker,
        clsModeAmbiguous: currentClsModeAmbiguous,
        needsCompleteDefaultAscii: inferredMemoryCaps.needsCompleteDefaultAscii,
        preserveIndexRegisters: Boolean(currentProc && (() => {
          const frame = procFrames.get(currentProc);
          return frame && (frame.usesIxFrame || frame.usesIxAlias || frame.size > 0);
        })()),
        supportsNmi: !buildContext || ["os7", "eos"].some((capability) => buildContext.capabilities?.includes(capability)),
        supportsColecoBios: !buildContext || buildContext.capabilities?.includes("os7")
      });
      if (displayGraphicsSpriteStmt.handled) {
        if (!displayGraphicsSpriteStmt.ok) return { ok: false, asmBody: "", log: displayGraphicsSpriteStmt.log };
        if (/^graphics\s+(?:mode\s+3\s+)?multicolor$/i.test(line) || /^graphics\s+mode\s+3$/i.test(line) || /^multicolor\s+screen$/i.test(line)) {
          currentGraphicsMode = "multicolor";
        } else if (/^graphics\s+mode\s+1\s+text$/i.test(line) || /^text\s+screen$/i.test(line)) {
          currentGraphicsMode = "mode1_text";
        } else if (/^graphics\s+mode\s*1(?:\s+color\s+.+)?$/i.test(line) || /^bitmap\s+screen(?:\s+color\s+.+)?$/i.test(line)) {
          currentGraphicsMode = "mode1_bitmap";
        } else if (/^tile\s+screen(?:\s+shared)?$/i.test(line)) {
          currentGraphicsMode = "mode2_tiles";
        } else if (/^graphics\s+mode\s+2\s+text$/i.test(line)
          || /^mode\s+2\s+screen$/i.test(line)
          || /^graphics\s+mode\s+2\s+screen$/i.test(line)) {
          currentGraphicsMode = "mode2_text";
        } else if (/^graphics\s+(?:mode\s+)?bitmap$/i.test(line) || /^graphics\s+mode\s+2\s+bitmap$/i.test(line) || /^picture\s+screen$/i.test(line)) {
          currentGraphicsMode = "mode2_bitmap";
        }
        if (/^(?:text\s+screen|tile\s+screen|multicolor\s+screen|picture\s+screen|bitmap\s+screen|mode\s+2\s+screen|graphics\s+)/i.test(line)) {
          currentClsModeAmbiguous = false;
        }
        // Preserve the programmer's explicit critical-section intent even when
        // the R1 optimizer later proves this particular write redundant.
        // The batch is opened by every statement that turns NMI off and closed by every statement
        // that turns it on.
        if (/^(?:nmi\s+off|disable\s+nmi|screen\s+off(?:\s+no\s+nmi)?|screen\s+on\s+no\s+nmi)$/i.test(line)) nmiExplicitlyOff = true;
        if (/^(?:nmi\s+on|enable\s+nmi)$/i.test(line)) nmiExplicitlyOff = false;
        if (/^screen\s+on$/i.test(line)) nmiExplicitlyOff = false;
        const vdpR1WarningResult = trackVdpR1SemanticWarning(line, sourceLineNumber + 1);
        if (currentVdpR1Classification?.label === "nmi off" && vdpR1WarningResult.redundant) {
          continue;
        }
        if (currentVdpR1Classification?.kind === "authoritative") {
          discardBufferedVdpR1PureModifiersBecauseOfAuthoritative(currentVdpR1Classification.label);
        }
        if (!vdpR1WarningResult?.suppressEmit) {
          if (isBufferableVdpR1PureModifier(currentVdpR1Classification)) {
            if (vdpR1WarningResult.redundant) continue;
            if (!bufferedVdpR1PureModifiers.length) {
              bufferedVdpR1StartValue = vdpR1WarningResult.knownBefore;
            }
            bufferedVdpR1PureModifiers = bufferedVdpR1PureModifiers
              .filter((entry) => entry.category !== currentVdpR1Classification.category);
            bufferedVdpR1PureModifiers.push({
              category: currentVdpR1Classification.category,
              label: currentVdpR1Classification.label,
              lineNumber: sourceLineNumber + 1,
              guardOff: guardOffRoutine,
              lines: displayGraphicsSpriteStmt.lines
            });
          } else {
            flushBufferedVdpR1PureModifiers();
            body.push(...displayGraphicsSpriteStmt.lines);
          }
        }
        continue;
      }
    }

    {
      const adamStmt = handleAdamStatement({
        line,
        rawLine,
        buildContext,
        emitLoadInt16IntoHL,
        emitLoadInt8TermIntoA,
        emitLoadInt8ValueInto,
        emitLoadSourceAddressIntoHL,
        emitStoreInt8FromA,
        emitStoreInt16FromHL,
        resolveValueType,
        resolveWholeRecord: resolveStaticWholeRecord,
        getRuntimeInfo: (token) => getRuntimeInfo(normalizeExpression(token)),
        makeGeneratedLabel
      });
      if (adamStmt.handled) {
        if (!adamStmt.ok) return { ok: false, asmBody: "", log: adamStmt.log };
        body.push(...adamStmt.lines);
        continue;
      }
    }

    {
      const fujinetStmt = compileFujinetStatement(line, rawLine);
      if (fujinetStmt.handled) {
        if (!fujinetStmt.ok) return { ok: false, asmBody: "", log: fujinetStmt.log };
        body.push(...fujinetStmt.lines);
        continue;
      }
    }

    {
      const sampledVoiceStmt = sampledVoice.say(line);
      if (sampledVoiceStmt.handled) {
        if (!sampledVoiceStmt.ok) return { ok: false, asmBody: "", log: sampledVoiceStmt.log };
        body.push(...sampledVoiceStmt.lines);
        continue;
      }
      const soundSpinnerStmt = handleSoundSpinnerStatement({
        line,
        rawLine,
        buildContext,
        emitLoadInt8Into,
        emitLoadInt8ValueInto,
        emitLoadInt16IntoHL,
        tryEvaluateCompileTimeNumericExpression,
        normalizeExpression,
        makeGeneratedLabel,
        resolveAddressSymbol,
        emitLoadSourceAddressIntoHL,
        emitStoreInt8FromA,
        tinySoundOnceEnabled,
        beepContext
      });
      if (soundSpinnerStmt.handled) {
        if (!soundSpinnerStmt.ok) return { ok: false, asmBody: "", log: soundSpinnerStmt.log };
        body.push(...soundSpinnerStmt.lines);
        continue;
      }
    }

    {
      const vramTextStmt = compileVramTextGuarded({
        line,
        rawLine,
        normalizeExpression,
        tryEvaluateConstantExpression: tryEvaluateCompileTimeNumericExpression,
        resolveAddressSymbol,
        emitLoadVramAddressIntoHL,
        emitLoadVramAddressIntoDE,
        emitLoadSourceAddressIntoHL,
        getWordTableInfo,
        assets,
        getRuntimeInfo,
        resolveValueType,
        getByteArrayBufferInfo,
        emitLoadArrayAddressIntoHL,
        emitLoadCountIntoBC,
        isDefinitelyByteSizedCount,
        runtimeTypeSize,
        symbolOrValue,
        dataLengths,
        dataRecordTables,
        precomputedSprite16Lengths,
        emitDefineCharsToPattern,
        emitDefineColorsToPattern,
        emitLoadInt8ValueInto,
        emitLoadInt8ValueIntoPreserving,
        parseRecordFieldRef,
        emitLoadRecordFieldAddressIntoHL,
        emitLoadInt16IntoHL,
        emitStoreExtended32,
        emitLoadCountIntoDE,
        parseArrayRef,
        emitStoreInt8FromA,
        currentGraphicsMode,
        getTileTypeInfo,
        makeGeneratedLabel,
        nmiExplicitlyOff: nmiKnownOffNow()
      });
      if (vramTextStmt.handled) {
        if (!vramTextStmt.ok) return { ok: false, asmBody: "", log: vramTextStmt.log };
        if (vramTextStmt.warning) addCompilerWarning(`line ${sourceLineNumber + 1}: ${vramTextStmt.warning}`);
        body.push(...vramTextStmt.lines);
        continue;
      }
    }

    {
      const printFormatStmt = handlePrintFormatStatement({
        line,
        rawLine,
        body,
        addCompilerWarning,
        splitTopLevelArgs,
        normalizeExpression,
        resolveDeclaredValueType,
        emitPrintAtDense,
        emitTextExpressionIntoBuffer,
        emitPrintLiteralAt,
        emitPrintAutoAt,
        emitPrintHexAt,
        emitFormatAutoIntoBuffer,
        emitFormatHexIntoBuffer,
        emitSqrtInt16Into,
        emitSqrtFx16Into,
        emitSqrtFp5Into,
        emitLogFp5Into,
        emitExpFp5Into,
        emitAbsFx16Into,
        emitAbsFp5Into,
        emitSgnFx16Into,
        emitSgnInt16LikeInto,
        emitSgnFp5Into,
        emitIntFp5Into,
        emitClearValue,
        emitBcdPrint,
        tryEvaluateCompileTimeNumericExpression
      });
      if (printFormatStmt.handled) {
        if (!printFormatStmt.ok) return { ok: false, asmBody: "", log: printFormatStmt.log };
        continue;
      }
    }

    const formulaAssignment = parseFormulaAssignment(line);
    if (formulaAssignment) {
      const vramSymbols = {
        pattern: "$0000",
        color: "$2000",
        name: "$1800",
        spr_pat: "$3800",
        spr_attr: "$1B00"
      };
      formulaAssignment.value = String(formulaAssignment.value).replace(
        /\bvram\.(pattern|color|name|spr_pat|spr_attr)\b/gi,
        (_match, name) => vramSymbols[String(name).toLowerCase()]
      );
    }
    const formulaShiftHandledLater = formulaAssignment
      && (formulaAssignment.op === "<<=" || formulaAssignment.op === ">>=")
      && !["int16", "u32", "i32"].includes(resolveValueType(formulaAssignment.target));
    if (formulaAssignment && !formulaShiftHandledLater) {
      const zeroDivisorOp = (formulaAssignment.op === "/=" || formulaAssignment.op === "%=")
        ? (tryEvaluateCompileTimeNumericExpression(formulaAssignment.value) === 0 ? formulaAssignment.op[0] : null)
        : findConstantZeroDivisor(formulaAssignment.value);
      if (zeroDivisorOp) {
        return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: constant ${zeroDivisorOp === "%" ? "modulo" : "division"} by zero: ${rawLine}` };
      }
      const wordTableAssignment = String(formulaAssignment.value || "").trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\[(.+)\]$/);
      if (wordTableAssignment) {
        const table = getWordTableInfo(wordTableAssignment[1]);
        const indexValue = table ? tryEvaluateCompileTimeNumericExpression(wordTableAssignment[2]) : null;
        if (table && Number.isInteger(indexValue) && (indexValue < 0 || indexValue >= table.length)) {
          return { ok: false, asmBody: "", log: `Word table ${wordTableAssignment[1]} index ${indexValue} is out-of-range (0..${table.length - 1}): ${rawLine}` };
        }
      }
      if (formulaAssignment.op === "=") {
        const targetAliasInfo = getRuntimeInfo(formulaAssignment.target);
        const sourceAliasInfo = getRuntimeInfo(formulaAssignment.value);
        if ([targetAliasInfo, sourceAliasInfo].some((info) => info?.storage === "alias_pointer" || info?.storage === "dynamic_record_alias")) {
          return {
            ok: false,
            asmBody: "",
            log: `Whole-record assignment through a pointer-backed with alias is not supported; assign its fields or use the full record operand: ${rawLine}`
          };
        }
        const targetRecord = resolveStaticWholeRecord(formulaAssignment.target);
        const sourceRecord = resolveStaticWholeRecord(formulaAssignment.value);
        if (targetRecord || sourceRecord) {
          if (!targetRecord || !sourceRecord) {
            return { ok: false, asmBody: "", log: `Whole-record assignment requires two compatible record operands: ${rawLine}` };
          }
          if (lowerName(targetRecord.recordTypeName) !== lowerName(sourceRecord.recordTypeName)
            || targetRecord.byteSize !== sourceRecord.byteSize) {
            return {
              ok: false,
              asmBody: "",
              log: `Whole-record assignment type mismatch: ${sourceRecord.recordTypeName} cannot initialize ${targetRecord.recordTypeName}: ${rawLine}`
            };
          }
          const sameStaticAddress = targetRecord.address && sourceRecord.address
            && targetRecord.address === sourceRecord.address;
          if (!sameStaticAddress) {
            if (targetRecord.address && sourceRecord.address) {
              body.push(
                `    ld hl,${sourceRecord.address}`,
                `    ld de,${targetRecord.address}`,
                `    ld bc,${targetRecord.byteSize}`,
                "    ldir"
              );
            } else {
              const sourceLoad = sourceRecord.loadLines || [`    ld hl,${sourceRecord.address}`];
              const targetLoad = targetRecord.loadLines || [`    ld hl,${targetRecord.address}`];
              body.push(...sourceLoad, "    push hl", ...targetLoad, "    ex de,hl", "    pop hl", `    ld bc,${targetRecord.byteSize}`, "    ldir");
            }
          }
          continue;
        }

        const targetDeclaredType = String(resolveDeclaredValueType(formulaAssignment.target) || "").toLowerCase();
        if (["bool", "boolean"].includes(targetDeclaredType) && /(?:<=|>=|<>|!=|==|=|<|>)/.test(formulaAssignment.value)) {
          const falseLabel = makeGeneratedLabel("BoolAssignFalse");
          const doneLabel = makeGeneratedLabel("BoolAssignDone");
          const conditionCode = emitConditionalJump(formulaAssignment.value, falseLabel, true);
          const storeTrue = emitRuntimeStore(formulaAssignment.target, "1");
          const storeFalse = emitRuntimeStore(formulaAssignment.target, "0");
          if (conditionCode.ok && storeTrue && storeFalse) {
            body.push(
              ...conditionCode.lines,
              ...storeTrue,
              `    jp ${doneLabel}`,
              `${falseLabel}:`,
              ...storeFalse,
              `${doneLabel}:`
            );
            continue;
          }
        }
      }
      const assignmentCode = emitFormulaAssignment(formulaAssignment.target, formulaAssignment.op, formulaAssignment.value);
      if (!assignmentCode) {
        const declarationOrderError = describeGlobalDeclaredAfterUse(rawLine, sourceLineNumber);
        if (declarationOrderError) {
          return { ok: false, asmBody: "", log: declarationOrderError };
        }
        const unknownName = findUnknownValueIdentifier(`${formulaAssignment.target} ${formulaAssignment.value}`);
        if (unknownName) {
          return { ok: false, asmBody: "", log: `Unknown name '${unknownName}' in assignment: ${rawLine}` };
        }
        if (/\b(?:and|or)\b/i.test(formulaAssignment.value)) {
          return {
            ok: false,
            asmBody: "",
            log: `Value expressions use '&' and '|'; 'and' and 'or' join conditions: ${rawLine}`
          };
        }
        if (formulaAssignment.op === "="
          && resolveValueType(formulaAssignment.target) === "bcd"
          && resolveValueType(formulaAssignment.value) === "bcd") {
          return { ok: false, asmBody: "", log: `BCD assignment requires same-size BCD variables: ${rawLine}` };
        }
        if ((formulaAssignment.op === "+=" || formulaAssignment.op === "-=")
          && resolveValueType(formulaAssignment.target) === "bcd"
          && resolveDeclaredValueType(formulaAssignment.value) === "u16") {
          return {
            ok: false,
            asmBody: "",
            log: `BCD ${formulaAssignment.op} u16 requires a bounded binary-to-BCD conversion that is not implemented; use a literal, u8, or a BCD value no wider than the target: ${rawLine}`
          };
        }
        const bareDataAddress = formulaAssignment.op === "="
          ? String(formulaAssignment.value).trim().match(/^([A-Za-z_][A-Za-z0-9_]*)$/)
          : null;
        if (bareDataAddress && (
          mapHasInsensitive(dataBlocks, bareDataAddress[1])
          || mapHasInsensitive(dataLengths, bareDataAddress[1])
          || mapHasInsensitive(dataWordTables, bareDataAddress[1])
        )) {
          return {
            ok: false,
            asmBody: "",
            log: `ROM data label '${bareDataAddress[1]}' is an address; use '${formulaAssignment.target} = @${bareDataAddress[1]}': ${rawLine}`
          };
        }
        return { ok: false, asmBody: "", log: `Invalid runtime assignment: ${rawLine}` };
      }
      body.push(...assignmentCode);
      continue;
    }

    {
      const vramPixelInputStmt = handleVramPixelInputStatement({
        line,
        rawLine,
        body,
        emitLoadVramAddressIntoHL,
        emitLoadInt8ValueInto,
        emitLoadInt16IntoHL,
        emitStoreInt8FromA,
        resolveValueType,
        emitLoadInt8ValueIntoPreserving,
        getRuntimeInfo,
        emitStoreInt16FromHL,
        makeGeneratedLabel,
        currentGraphicsMode,
        tryEvaluateConstantExpression: tryEvaluateCompileTimeNumericExpression,
        resolveAddressSymbol,
        getDataByteLength: getDeclaredDataByteLength,
        nmiKnownOff: knownVdpR1Value !== null && (knownVdpR1Value & 0x20) === 0,
        nativeEos: !!buildContext?.capabilities?.includes("eos") && !buildContext.capabilities.includes("os7"),
        splitTopLevelArgs
      });
      if (vramPixelInputStmt.handled) {
        if (!vramPixelInputStmt.ok) return { ok: false, asmBody: "", log: vramPixelInputStmt.log };
        continue;
      }
    }

    {
      const dataCursorStmt = handleDataCursorStatement({
        line,
        rawLine,
        ensureDataCursorVar,
        resolveAddressSymbol,
        splitTopLevelArgs,
        resolveValueType,
        parseArrayRef,
        emitLoadArrayAddressIntoHL,
        emitStoreInt8FromA,
        emitStoreInt16FromHL
      });
      if (dataCursorStmt.handled) {
        if (!dataCursorStmt.ok) return { ok: false, asmBody: "", log: dataCursorStmt.log };
        if (dataCursorStmt.sawExplicitRestore) sawExplicitRestore = true;
        body.push(...dataCursorStmt.lines);
        continue;
      }
    }

    {
      const whileStmt = handleWhileStatement({
        line,
        rawLine,
        whileStack,
        makeGeneratedLabel,
        emitConditionalJump: (conditionText, targetLabel, branchWhenFalse, directCondition = false, signedHint = "auto") => {
          if (directCondition) {
            const m = conditionText.match(/^([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?)\s*(==|!=|<=|>=|<|>)\s*([A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]+\])?|-?\$[0-9A-Fa-f]+|-?[0-9]+)$/i);
            if (!m) return { ok: false, lines: [] };
            return emitCompareGoto(m[1], m[2], m[3], targetLabel, branchWhenFalse, signedHint);
          }
          return emitConditionalJump(conditionText, targetLabel, branchWhenFalse);
        }
      });
      if (whileStmt.handled) {
        if (!whileStmt.ok) return { ok: false, asmBody: "", log: whileStmt.log };
        resetVdpR1SemanticTracking();
        body.push(...whileStmt.lines);
        continue;
      }
    }

    const compileInlineStatement = createInlineStatementCompiler({
      currentFunctionRef: () => currentFunction,
      doStack,
      whileStack,
      forStack,
      normalizeExpression,
      emitCurrentProcReturnLines,
      emitLoadInt8Into,
      emitLoadInt16IntoHL,
      emitStoreExtended32,
      emitStoreWideExpression,
      parseFormulaAssignment,
      emitFormulaAssignment,
      emitTextLiteral,
      emitLoadInt8ValueInto,
      tryEvaluateByteConstantExpression,
      tryEvaluateCompileTimeNumericExpression,
      formatHex16,
      splitTopLevelArgs,
      emitPrintAtDense,
      emitPrintAutoAt,
      emitPrintLiteralAt,
      isKnownProcedureStatementName,
      procSignatures,
      emitRoutineArgumentPushes,
      resolveJumpTarget,
      emitAdjustSpBy,
      resolveSourceJumpTarget,
      formatUnknownJumpTargetLog,
      emitClearValue,
      resolveValueType,
      emitU32Inc,
      emitArith32Op,
      emitStoreInt8FromA,
      emitStoreInt16FromHL,
      getRuntimeInfo,
      getByteArrayBufferInfo,
      dataLengths,
      emitLoadSourceAddressIntoHL,
      emitLoadArrayAddressIntoHL,
      emitLoadCountIntoBC,
      isDefinitelyByteSizedCount,
      ensureCompareScratch32,
      ensureFp5ReturnScratch,
      emitLoadFp5SourceToFpa,
      emitBcdAdd,
      emitBcdSub,
      emitArithInt8Op,
      emitArithInt16Op,
      makeGeneratedLabel,
      formatIxOffset,
      compileFujinetStatement,
      compileMachineStatement: (inlineLine, inlineRawLine) => compileMachineStatement(inlineLine, inlineRawLine, activeSourceLineNumber + 1),
      compileDisplayGraphicsSpriteStatement: (inlineLine, inlineRawLine) => compileDisplayGraphicsSpriteGuarded({
        line: inlineLine,
        rawLine: inlineRawLine,
        preferScreenOnNoNmi,
        currentGraphicsMode,
        emitLoadInt8Into,
        emitLoadInt8ValueInto,
        emitLoadInt8ValueIntoPreserving,
        tryEvaluateConstantExpression,
        formatHex16,
        makeGeneratedLabel,
        usesSpriteFlicker,
        needsCompleteDefaultAscii: inferredMemoryCaps.needsCompleteDefaultAscii,
        preserveIndexRegisters: Boolean(currentProc && (() => {
          const frame = procFrames.get(currentProc);
          return frame && (frame.usesIxFrame || frame.usesIxAlias || frame.size > 0);
        })()),
        supportsNmi: !buildContext || ["os7", "eos"].some((capability) => buildContext.capabilities?.includes(capability)),
        supportsColecoBios: !buildContext || buildContext.capabilities?.includes("os7")
      }),
      compileVramTextStatement: (inlineLine, inlineRawLine) => compileVramTextGuarded({
        line: inlineLine,
        rawLine: inlineRawLine,
        normalizeExpression,
        tryEvaluateConstantExpression,
        resolveAddressSymbol,
        emitLoadVramAddressIntoHL,
        emitLoadVramAddressIntoDE,
        emitLoadSourceAddressIntoHL,
        getWordTableInfo,
        assets,
        getRuntimeInfo,
        resolveValueType,
        getByteArrayBufferInfo,
        emitLoadArrayAddressIntoHL,
        emitLoadCountIntoBC,
        isDefinitelyByteSizedCount,
        runtimeTypeSize,
        symbolOrValue,
        dataLengths,
        dataRecordTables,
        precomputedSprite16Lengths,
        emitDefineCharsToPattern,
        emitDefineColorsToPattern,
        emitLoadInt8ValueInto,
        emitLoadInt8ValueIntoPreserving,
        parseRecordFieldRef,
        emitLoadRecordFieldAddressIntoHL,
        emitLoadInt16IntoHL,
        emitStoreExtended32,
        emitLoadCountIntoDE,
        parseArrayRef,
        emitStoreInt8FromA,
        currentGraphicsMode,
        getTileTypeInfo,
        makeGeneratedLabel,
        nmiExplicitlyOff: nmiKnownOffNow()
      }),
      compileVramPixelInputStatement: (inlineLine, inlineRawLine) => {
        const inlineBody = [];
        const result = handleVramPixelInputStatement({
          line: inlineLine,
          rawLine: inlineRawLine,
          body: inlineBody,
          emitLoadVramAddressIntoHL,
          emitLoadInt8ValueInto,
          emitLoadInt16IntoHL,
          emitStoreInt8FromA,
          resolveValueType,
          emitLoadInt8ValueIntoPreserving,
          getRuntimeInfo,
          emitStoreInt16FromHL,
          makeGeneratedLabel,
          currentGraphicsMode,
          tryEvaluateConstantExpression: tryEvaluateCompileTimeNumericExpression,
          resolveAddressSymbol,
          getDataByteLength: getDeclaredDataByteLength,
          nmiKnownOff: knownVdpR1Value !== null && (knownVdpR1Value & 0x20) === 0,
          nativeEos: !!buildContext?.capabilities?.includes("eos") && !buildContext.capabilities.includes("os7"),
          splitTopLevelArgs
        });
        return result.handled && result.ok ? { ...result, lines: inlineBody } : result;
      },
      compileMathBitStatement: (inlineLine, inlineRawLine) => handleMathBitStatement({
        line: inlineLine,
        rawLine: inlineRawLine,
        resolveValueType,
        resolveDeclaredValueType,
        isSignedDeclaredType,
        emitMultiplyInt8Op,
        emitMultiplyInt16Op,
        emitDivideInt8Op,
        getRuntimeInfo,
        makeGeneratedLabel,
        emitLoadInt8Into,
        emitStoreInt8FromA,
        emitLoadInt16IntoHL,
        emitStoreInt16FromHL,
        formatIxOffset,
        scopedRuntimeName,
        runtimeTypeSize,
        tryEvaluateCompileTimeNumericExpression,
        parseRecordFieldRef,
        emitLoadArrayAddressIntoHL
      }),
      compileRandomBounceStatement: (inlineLine, inlineRawLine) => handleRandomBounceStatement({
        line: inlineLine,
        rawLine: inlineRawLine,
        getRuntimeInfo,
        scopedRuntimeName,
        makeGeneratedLabel,
        emitLoadInt8Into,
        emitStoreInt8FromA
      }),
      compileSoundSpinnerStatement: (inlineLine, inlineRawLine) => {
        const voice = sampledVoice.say(inlineLine);
        if (voice.handled) return voice;
        return handleSoundSpinnerStatement({
          line: inlineLine,
          rawLine: inlineRawLine,
          buildContext,
          emitLoadInt8Into,
          emitLoadInt8ValueInto,
          emitLoadInt16IntoHL,
          tryEvaluateCompileTimeNumericExpression,
          normalizeExpression,
          makeGeneratedLabel,
          resolveAddressSymbol,
          emitLoadSourceAddressIntoHL,
          emitStoreInt8FromA,
          tinySoundOnceEnabled,
          beepContext
        });
      }
    });

    {
      const inlineTimerIf = line.match(/^if\s+timer\s+([A-Za-z_][A-Za-z0-9_]*)\s+then\s+(.+)$/i);
      if (inlineTimerIf) {
        const inlineTail = inlineTimerIf[2].trim();
        const inlineResult = compileInlineStatement(inlineTail, rawLine);
        if (!inlineResult.ok) return { ok: false, asmBody: "", log: inlineResult.log };
        const falseLabel = makeGeneratedLabel("TimerFalse");
        const code = emitTimerTestAndConsume(inlineTimerIf[1], falseLabel, rawLine);
        if (!code.ok) return { ok: false, asmBody: "", log: code.log };
        body.push(...code.lines, ...inlineResult.lines, `${falseLabel}:`);
        continue;
      }

      const blockTimerIf = line.match(/^if\s+timer\s+([A-Za-z_][A-Za-z0-9_]*)\s+then$/i);
      if (blockTimerIf) {
        const falseLabel = makeGeneratedLabel("TimerFalse");
        const endLabel = makeGeneratedLabel("TimerEnd");
        const code = emitTimerTestAndConsume(blockTimerIf[1], falseLabel, rawLine);
        if (!code.ok) return { ok: false, asmBody: "", log: code.log };
        ifStack.push({ falseLabel, endLabel, hasElse: false, hasEndJump: false });
        body.push(...code.lines);
        continue;
      }
    }

    {
      const ifStmt = handleIfStatement({
        line,
        rawLine,
        body,
        ifStack,
        splitTopLevelKeyword,
        compileInlineStatement,
        makeGeneratedLabel,
        emitConditionalJump
      });
      if (ifStmt.handled) {
        if (!ifStmt.ok) return { ok: false, asmBody: "", log: ifStmt.log };
        resetVdpR1SemanticTracking();
        body.push(...ifStmt.lines);
        continue;
      }
    }

    {
      const doStmt = handleDoStatement({
        line,
        rawLine,
        doStack,
        makeGeneratedLabel,
        emitConditionalJump
      });
      if (doStmt.handled) {
        if (!doStmt.ok) return { ok: false, asmBody: "", log: doStmt.log };
        resetVdpR1SemanticTracking();
        body.push(...doStmt.lines);
        continue;
      }
    }

    {
      const selectStmt = handleSelectCaseStatement({
        line,
        rawLine,
        selectStack,
        normalizeExpression,
        splitTopLevelArgs,
        makeGeneratedLabel,
        emitCompareGoto,
        getTileTypeInfo,
        emitSelectCaseEqGoto
      });
      if (selectStmt.handled) {
        if (!selectStmt.ok) return { ok: false, asmBody: "", log: selectStmt.log };
        resetVdpR1SemanticTracking();
        body.push(...selectStmt.lines);
        continue;
      }
    }

    {
      const forStmt = handleForStatement({
        line,
        rawLine,
        forStack,
        getRuntimeInfo,
        parseRecordFieldRef,
        emitRuntimeStore,
        normalizeExpression,
        makeGeneratedLabel,
        analyzeForStep,
        tryEvaluateCompileTimeNumericExpression,
        normalizeDeclaredType,
        resolveDeclaredValueType,
        emitCompareGoto,
        isSignedDeclaredType,
        emitLoadInt8Into,
        emitStoreInt8FromA,
        emitLoadInt16IntoHL,
        emitStoreInt16FromHL,
        isAnyFixedDeclaredType,
        captureForRuntimeValue,
        findUnknownValueIdentifier,
        useConstantDownStep: semanticOptimizerOptions.constantDownStep !== false
      });
      if (forStmt.handled) {
        if (!forStmt.ok) return { ok: false, asmBody: "", log: forStmt.log };
        if (pendingRecordIxIterator) {
          const loop = forStack[forStack.length - 1];
          if (!loop || lowerName(loop.name) !== pendingRecordIxIterator.indexName) {
            return { ok: false, asmBody: "", log: `Internal error: record iterator was not followed by its generated for loop` };
          }
          const { loadAddress, ...iterator } = pendingRecordIxIterator;
          loop.recordIxIterator = iterator;
          body.push(...emitLoadAddressIntoIX(loadAddress));
          pendingRecordIxIterator = null;
        }
        if (pendingArrayIxIterator) {
          const loop = forStack[forStack.length - 1];
          if (!loop || lowerName(loop.name) !== pendingArrayIxIterator.indexName) {
            return { ok: false, asmBody: "", log: `Internal error: array iterator was not followed by its generated for loop` };
          }
          const { loadAddress, ...iterator } = pendingArrayIxIterator;
          loop.recordIxIterator = iterator;
          body.push(...emitLoadAddressIntoIX(loadAddress));
          activeArrayIxIterator = iterator;
          pendingArrayIxIterator = null;
        }
        resetVdpR1SemanticTracking();
        body.push(...forStmt.lines);
        continue;
      }
    }

    {
      const randomBounceStmt = handleRandomBounceStatement({
        line,
        rawLine,
        getRuntimeInfo,
        scopedRuntimeName,
        makeGeneratedLabel,
        emitLoadInt8Into,
        emitStoreInt8FromA
      });
      if (randomBounceStmt.handled) {
        if (!randomBounceStmt.ok) return { ok: false, asmBody: "", log: randomBounceStmt.log };
        body.push(...randomBounceStmt.lines);
        continue;
      }
    }

    {
      const specialIfGotoStmt = handleSpecialIfGotoStatement({
        line,
        rawLine,
        resolveSourceJumpTarget,
        formatUnknownJumpTargetLog,
        emitConditionalJump,
        normalizeExpression,
        getRuntimeInfo,
        emitLoadInt8Into
      });
      if (specialIfGotoStmt.handled) {
        if (!specialIfGotoStmt.ok) return { ok: false, asmBody: "", log: specialIfGotoStmt.log };
        resetVdpR1SemanticTracking();
        body.push(...specialIfGotoStmt.lines);
        continue;
      }
    }

    {
      const dispatchLabelStmt = handleDispatchLabelStatement({
        line,
        rawLine,
        ensureNumericFormatVars,
        emitLoadInt8ValueInto,
        normalizeExpression,
        parseRoutineInvocation,
        resolveValueType,
        isSafeExpression,
        emitRuntimeStore,
        splitTopLevelArgs,
        emitOnIndexedJump,
        insideRoutine: Boolean(currentFunction || (currentProc && lowerName(currentProc) !== "start")),
        isDeclaredRoutine: (name) => mapHasInsensitive(procAsmSymbols, name),
        ensureLabelAsmSymbol,
        resolveSourceJumpTarget,
        formatUnknownJumpTargetLog
      });
      if (dispatchLabelStmt.handled) {
        if (!dispatchLabelStmt.ok) return { ok: false, asmBody: "", log: dispatchLabelStmt.log };
        resetVdpR1SemanticTracking();
        body.push(...dispatchLabelStmt.lines);
        continue;
      }
    }

    {
      const routineStmt = handleRoutineStatement({
        line,
        rawLine,
        body,
        normalizeExpression,
        parseRoutineInvocation,
        resolveValueType,
        isSafeExpression,
        emitRuntimeStore,
        currentFunction,
        emitCurrentProcReturnLines,
        emitLoadInt8Into,
        emitLoadInt8ValueInto,
        emitLoadInt8ValueIntoPreserving,
        emitLoadInt16IntoHL,
        emitStoreExtended32,
        emitStoreWideExpression,
        ensureCompareScratch32,
        ensureFp5ReturnScratch,
        emitLoadFp5SourceToFpa,
        makeGeneratedLabel,
        isKnownProcedureStatementName,
        procSignatures,
        splitTopLevelArgs,
        emitRoutineArgumentPushes,
        resolveJumpTarget,
        emitAdjustSpBy
      });
      if (routineStmt.handled) {
        if (!routineStmt.ok) return { ok: false, asmBody: "", log: routineStmt.log };
        if (currentFunction && /^return\s+.+$/i.test(line)
          && !ifStack.length && !whileStack.length && !doStack.length && !forStack.length && !selectStack.length) {
          currentProc = null;
          currentFunction = null;
        }
        resetVdpR1SemanticTracking();
        continue;
      }
    }

    {
      const mutateStmt = handleMutateStatement({
        line,
        rawLine,
        parseArrayRef,
        parseRecordFieldRef,
        getRuntimeInfo,
        resolveValueType,
        scopedRuntimeName,
        emitLoadArrayAddressIntoHL,
        ensureCompareScratch32,
        emitStoreExtended32,
        emitStoreMemory32ToTarget,
        makeGeneratedLabel,
        formatIxOffset,
        emitU32Inc,
        emitArith32Op,
        emitFx16ArithOp,
        emitLoadInt16IntoHL,
        emitStoreInt16FromHL,
        normalizeExpression,
        emitBcdAdd,
        emitBcdSub,
        emitArithInt8Op,
        emitArithInt16Op,
        emitShiftVar,
        emitShiftVarByN,
        emitLoadInt8Into,
        emitStoreInt8FromA
      });
      if (mutateStmt.handled) {
        if (!mutateStmt.ok) return { ok: false, asmBody: "", log: mutateStmt.log };
        body.push(...mutateStmt.lines);
        continue;
      }
    }

    {
      const mathBitStmt = handleMathBitStatement({
        line,
        rawLine,
        resolveValueType,
        resolveDeclaredValueType,
        isSignedDeclaredType,
        emitMultiplyInt8Op,
        emitMultiplyInt16Op,
        emitDivideInt8Op,
        getRuntimeInfo,
        makeGeneratedLabel,
        emitLoadInt8Into,
        emitStoreInt8FromA,
        emitLoadInt16IntoHL,
        emitStoreInt16FromHL,
        formatIxOffset,
        scopedRuntimeName,
        runtimeTypeSize,
        tryEvaluateCompileTimeNumericExpression,
        parseRecordFieldRef,
        emitLoadArrayAddressIntoHL
      });
      if (mathBitStmt.handled) {
        if (!mathBitStmt.ok) return { ok: false, asmBody: "", log: mathBitStmt.log };
        body.push(...mathBitStmt.lines);
        continue;
      }
    }

    {
      const arrayBulkStmt = handleArrayBulkStatement({
        line,
        rawLine,
        getRuntimeInfo,
        runtimeTypeSize,
        symbolOrValue,
        emitLoadInt8Into,
        emitLoadInt8ValueInto,
        emitLoadInt16IntoHL,
        emitLoadArrayAddressIntoHL,
        getByteArrayBufferInfo,
        parseRecordFieldRef,
        emitStoreInt8FromA,
        resolveValueType,
        makeGeneratedLabel,
        getTileTypeInfo,
        getRecordTypeInfo
      });
      if (arrayBulkStmt.handled) {
        if (!arrayBulkStmt.ok) return { ok: false, asmBody: "", log: arrayBulkStmt.log };
        body.push(...arrayBulkStmt.lines);
        continue;
      }
    }

    {
      const includeStmt = line.match(/^include\s+"([^"]+)"\s*$/i);
      if (includeStmt) {
        const includePath = includeStmt[1].replace(/\\/g, "/");
        body.push(`include "${includePath}"`);
        continue;
      }
    }

    return { ok: false, asmBody: "", log: `Line ${sourceLineNumber + 1}: unknown statement: ${rawLine}` };
  }
  finishVramGuardChunk();

  if (recordAliasStack.length) {
    return { ok: false, asmBody: "", log: `with ${recordAliasStack[recordAliasStack.length - 1].name} is missing end with` };
  }

  flushBufferedVdpR1PureModifiers();

  if (sceneParsing.scenes.length && onFrameHook) {
    return { ok: false, asmBody: "", log: "Amy scenes own the single on frame hook; remove the separate top-level on frame declaration." };
  }

  for (const scene of sceneParsing.scenes) {
    for (const [role, routineName] of [["on enter", scene.enterRoutine], ["on frame", scene.frameRoutine]]) {
      const routineLower = lowerName(routineName);
      if ([...functionReturnTypes.keys()].some((name) => lowerName(name) === routineLower)) {
        return { ok: false, asmBody: "", log: `Scene '${scene.name}' ${role} must target a subroutine, not a function.` };
      }
      const signatureEntry = [...procSignatures.entries()].find(([name]) => lowerName(name) === routineLower);
      const hasSub = lines.some((candidateRaw) => {
        const candidate = stripAmyInlineComment(candidateRaw).trim();
        const match = candidate.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\([^)]*\)|\s*:)?\s*$/i);
        return match && lowerName(match[1]) === routineLower;
      });
      if (!hasSub) {
        return { ok: false, asmBody: "", log: `Scene '${scene.name}' ${role} target '${routineName}' was not found.` };
      }
      if (signatureEntry?.[1]?.length) {
        return { ok: false, asmBody: "", log: `Scene '${scene.name}' ${role} target '${routineName}' must not have parameters.` };
      }
    }
  }

  if (onFrameHook) {
    const hookLower = lowerName(onFrameHook.name);
    const functionMatch = [...functionReturnTypes.keys()].some((name) => lowerName(name) === hookLower);
    if (functionMatch) {
      return { ok: false, asmBody: "", log: `on frame '${onFrameHook.name}' must target a subroutine, not a function.` };
    }
    const signatureEntry = [...procSignatures.entries()].find(([name]) => lowerName(name) === hookLower);
    if (signatureEntry && signatureEntry[1]?.length) {
      return { ok: false, asmBody: "", log: `on frame '${onFrameHook.name}' must target a subroutine without parameters.` };
    }
    const hasBareSub = lines.some((candidateRaw) => {
      const candidate = stripAmyInlineComment(candidateRaw).trim();
      const match = candidate.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)\s*:?\s*$/i);
      return match && lowerName(match[1]) === hookLower;
    });
    if (!hasBareSub) {
      return { ok: false, asmBody: "", log: `on frame hook target '${onFrameHook.name}' was not found as a parameterless subroutine.` };
    }
  }

  for (const [name, params] of staticAbiParams) {
    for (const param of params) {
      const info = runtimeVars.get(param.mangledName);
      if (!info || Number.isInteger(info.address)) continue;
      const address = reserveRam(`${name}.${param.name}`, runtimeTypeSize(param.type), `static ABI parameter ${name}.${param.name}`);
      info.address = address;
      param.address = address;
      runtimeDeclarations.push(`${param.asmName} EQU ${formatHex16(address)}`);
      hasRuntimeRamDeclarations = true;
    }
  }

  const staticAbiRoutineKeys = new Set([...staticAbiProcCandidates].map((name) => lowerName(name)));
  const staticAbiParamBytes = [...staticAbiParams.values()]
    .flat()
    .reduce((total, param) => total + runtimeTypeSize(param.type), 0);
  const staticAbiLocalBytes = [...runtimeVars.values()]
    .filter((info) => info?.storage === "static"
      && /^AMY_LVAR_/i.test(info.asmName || "")
      && staticAbiRoutineKeys.has(lowerName(info.scope || "")))
    .reduce((total, info) => total + runtimeTypeSize(info.type), 0);
  const staticAbiRamUsage = {
    routineCount: staticAbiProcCandidates.size,
    parameterBytes: staticAbiParamBytes,
    localBytes: staticAbiLocalBytes,
    totalBytes: staticAbiParamBytes + staticAbiLocalBytes
  };

  if (inferredMemoryCaps.needsPcm && onFrameHook) {
    const analysis = analyzeStaticAbiEligibility(lines, { resolveInclude: resolveStaticAbiInclude });
    const handlers = new Set([lowerName(onFrameHook.name), ...analysis.nmiReachable]);
    for (const key of handlers) {
      const routine = analysis.routines.get(key);
      if (routine?.body.some((line) =>
        /(?:^|\bthen\s+|\belse\s+)\s*(?:play|stop)\s+pcm\b/i.test(line)
        || (inferredMemoryCaps.needsSampledVoice
          && /(?:^|\bthen[\t ]+|\belse[\t ]+)[\t ]*say[\t ]+[A-Za-z_]\w*\b/i.test(line)))) {
        return { ok: false, asmBody: "", log: `PCM playback commands must run outside on vblank. Move the command out of '${routine.name}'.` };
      }
    }
  }

  if (raycast.active && onFrameHook) {
    const analysis = analyzeStaticAbiEligibility(lines, { resolveInclude: resolveStaticAbiInclude });
    const handlers = new Set([lowerName(onFrameHook.name), ...analysis.nmiReachable]);
    for (const key of handlers) {
      const routine = analysis.routines.get(key);
      if (routine?.body.some((line) => /^\s*(?:raycast\s+view|draw\s+columns)\b/i.test(line))) {
        return { ok: false, asmBody: "", log: `Raycasting must run outside on vblank. Move the command out of '${routine.name}'.` };
      }
    }
  }

  // A FujiNet transaction from the NMI would interleave with one the main
  // program has in flight, so no NMI-driven path may contain one.
  if (buildContext?.capabilities?.includes("fujinet") || buildContext?.singleSourceBankedSubs) {
    const nmiRoots = [];
    if (onFrameHook && !onFrameHook.generated) nmiRoots.push(["on vblank", onFrameHook.name]);
    for (const scene of sceneParsing.scenes) {
      nmiRoots.push([`scene '${scene.name}' on enter`, scene.enterRoutine], [`scene '${scene.name}' on frame`, scene.frameRoutine]);
    }
    if (nmiRoots.length) {
      const analysis = analyzeStaticAbiEligibility(lines, { resolveInclude: resolveStaticAbiInclude });
      for (const [role, rootName] of nmiRoots) {
        const visited = new Set();
        const inspect = (key) => {
          if (visited.has(key)) return null;
          visited.add(key);
          const routine = analysis.routines.get(key);
          if (!routine) return null;
          const blocked = routine.body.find((candidate) => buildContext.singleSourceBankedSubs
            ? /\b(?:call\s+bank|bank\s+select)\b/i.test(candidate)
            : FUJINET_STATEMENT_SEARCH.test(candidate));
          if (blocked) return `'${blocked}' in '${routine.name}'`;
          for (const next of analysis.graph.get(key) || []) {
            const reason = inspect(next);
            if (reason) return reason;
          }
          return null;
        };
        const reason = inspect(lowerName(rootName));
        if (reason) {
          const operation = buildContext.singleSourceBankedSubs ? "MegaCart bank switches" : "FujiNet statements";
          return { ok: false, asmBody: "", log: `${operation} cannot run from the NMI (${role} path): ${reason}.` };
        }
      }
    }
  }

  if (sceneParsing.scenes.length) {
    const analysis = analyzeStaticAbiEligibility(lines, { resolveInclude: resolveStaticAbiInclude });
    const enterUnsafe = /^(?:wait\b|pause\b|nmi\s+on\b|screen\s+on\b)/i;
    const frameUnsafe = /^(?:wait\b|pause\b|nmi\b|screen\b|display\b|enter\b)/i;
    const routineSceneOwners = new Map();
    const markSceneOwnership = (rootName, scene) => {
      const visited = new Set();
      const visit = (key) => {
        if (visited.has(key)) return;
        visited.add(key);
        if (!routineSceneOwners.has(key)) routineSceneOwners.set(key, new Set());
        routineSceneOwners.get(key).add(lowerName(scene.partName));
        for (const next of analysis.graph.get(key) || []) visit(next);
      };
      visit(lowerName(rootName));
    };
    for (const scene of sceneParsing.scenes) {
      markSceneOwnership(scene.enterRoutine, scene);
      markSceneOwnership(scene.frameRoutine, scene);
    }
    for (const scene of sceneParsing.scenes) {
      const inspectPath = (rootName, unsafePattern) => {
        const visited = new Set();
        const inspect = (key) => {
          if (visited.has(key)) return null;
          visited.add(key);
          const routine = analysis.routines.get(key);
          if (!routine) return `unknown routine '${key}'`;
          if (routine.asm.length) return `inline ASM in '${routine.name}'`;
          const blockedLine = routine.body.find((candidate) => unsafePattern.test(candidate));
          if (blockedLine) return `'${blockedLine}' in '${routine.name}'`;
          for (const next of analysis.graph.get(key) || []) {
            const reason = inspect(next);
            if (reason) return reason;
          }
          return null;
        };
        return inspect(lowerName(rootName));
      };
      const enterReason = inspectPath(scene.enterRoutine, enterUnsafe);
      if (enterReason) return { ok: false, asmBody: "", log: `Scene '${scene.name}' on enter path is not NMI-safe: ${enterReason}.` };
      const frameReason = inspectPath(scene.frameRoutine, frameUnsafe);
      if (frameReason) return { ok: false, asmBody: "", log: `Scene '${scene.name}' on frame path is not NMI-safe: ${frameReason}.` };
    }

    const overlayAccess = new RegExp(`\\b${sceneParsing.overlayName}\\.([A-Za-z_][A-Za-z0-9_]*)\\.`, "ig");
    for (const routine of analysis.routines.values()) {
      const referencedParts = new Set();
      for (const statement of routine.body) {
        overlayAccess.lastIndex = 0;
        for (const match of statement.matchAll(overlayAccess)) referencedParts.add(lowerName(match[1]));
      }
      if (!referencedParts.size) continue;
      const owners = routineSceneOwners.get(routine.key) || new Set();
      if (owners.size !== 1) {
        const ownership = owners.size ? [...owners].join(", ") : "no scene";
        return {
          ok: false,
          asmBody: "",
          log: `Routine '${routine.name}' accesses scene overlay storage but is reachable from ${ownership}; scene-owned overlay access requires exactly one owning scene.`
        };
      }
      const [owner] = owners;
      for (const referencedPart of referencedParts) {
        if (referencedPart !== owner) {
          return {
            ok: false,
            asmBody: "",
            log: `Routine '${routine.name}' belongs to scene '${owner}' but accesses overlay part '${referencedPart}'.`
          };
        }
      }
    }

    const dispatcherLabel = "AMY_SCENE_FRAME_DISPATCH";
    body.push(`${dispatcherLabel}:`);
    body.push("    ld a,(AMY_ACTIVE_SCENE)");
    for (const scene of sceneParsing.scenes) {
      body.push("    dec a");
      body.push(`    jp z,AMY_SCENE_FRAME_${scene.value}`);
    }
    body.push("    ret");
    for (const scene of sceneParsing.scenes) {
      body.push(`AMY_SCENE_FRAME_${scene.value}:`);
      body.push(`    jp ${ensureProcAsmSymbol(scene.frameRoutine)}`);
    }
    onFrameHook = { name: "Scenes", asmLabel: dispatcherLabel, generated: true };

    if (debugScenePoison) {
      const layout = overlayLayouts.find((entry) => lowerName(entry.name) === lowerName(sceneParsing.overlayName));
      if (!layout) return { ok: false, asmBody: "", log: `Scene debug poison cannot resolve overlay '${sceneParsing.overlayName}'.` };
      body.push("AMY_SCENE_DEBUG_POISON:");
      body.push(`    ld hl,${formatHex16(layout.address)}`);
      body.push("    ld (hl),$CD");
      if (layout.reservedBytes > 1) {
        body.push(`    ld de,${formatHex16(layout.address + 1)}`);
        body.push(`    ld bc,${layout.reservedBytes - 1}`);
        body.push("    ldir");
      }
      body.push("    ret");
    }
  }

  for (const binding of stateMachineLowering.overlayBindings.values()) {
    const layout = overlayLayouts.find((entry) => lowerName(entry.name) === lowerName(binding.overlayName));
    if (!layout) {
      return { ok: false, asmBody: "", log: `Active-part binding at line ${binding.line} references unknown overlay '${binding.overlayName}'.` };
    }
    let selector = getRuntimeInfo(binding.selectorName);
    if (!selector && binding.internalSelector) {
      const address = reserveRam("active scene", 1, "implicit scene active selector");
      selector = { type: "int8", declaredType: "u8", kind: "int8", address, scope: "global", asmName: "AMY_ACTIVE_SCENE", internal: true };
      runtimeVars.set(binding.selectorName, selector);
      runtimeDeclarations.push(`AMY_ACTIVE_SCENE EQU ${formatHex16(address)}`);
      hasRuntimeRamDeclarations = true;
    }
    if (!selector || selector.declaredType !== "u8" || selector.scope !== "global" || !Number.isInteger(selector.address)) {
      return { ok: false, asmBody: "", log: `Overlay '${layout.name}' active-part selector '${binding.selectorName}' must be a global u8 variable.` };
    }
    for (const part of layout.parts) {
      const state = binding.machine.states.get(lowerName(part.name));
      if (!state) {
        return { ok: false, asmBody: "", log: `Overlay part '${layout.name}.${part.name}' has no matching state '${binding.machine.name}.${part.name}'.` };
      }
      part.activeWhen = { symbol: selector.asmName, equals: state.value };
      for (const field of part.fields) field.activeWhen = { ...part.activeWhen };
    }
    layout.activeBinding = {
      selectorName: binding.selectorName,
      symbol: selector.asmName,
      machineName: binding.machine.name
    };
    if (binding.internalSelector) layout.scenes = sceneParsing.scenes.map((scene) => ({ ...scene }));
  }

  for (const warning of analyzeGlobalScratchClobbers(conditionalPrepass.lines.join("\n"), stripAmyInlineComment)) {
    addCompilerWarning(warning);
  }

  if (machine.active || machine.usesReadVdpStatus || rawNmiHook || onFrameHook?.saving || inferredMemoryCaps.needsControllers) {
    let machineAnalysis = null;
    const subDeclarationLines = new Map();
    for (const candidateRaw of lines) {
      const candidate = stripAmyInlineComment(candidateRaw).trim();
      const match = candidate.match(/^sub\s+([A-Za-z_][A-Za-z0-9_]*)\b(.*)$/i);
      if (match && !subDeclarationLines.has(lowerName(match[1]))) subDeclarationLines.set(lowerName(match[1]), candidate);
    }
    const contract = checkMachineContract({
      machine,
      codeLines: machineCodeStatements(lines.join("\n")),
      caps: inferredMemoryCaps,
      onFrameHook,
      rawNmiHook,
      hasScenes: sceneParsing.scenes.length > 0,
      timerCount: amyTimers ? amyTimers.size : 0,
      procFrames,
      subDeclarationLines,
      analysis: () => (machineAnalysis ||= analyzeStaticAbiEligibility(lines, { resolveInclude: resolveStaticAbiInclude })),
      sites: machineStatementSites,
      guardedLines: vdpGuardedSourceLines,
      userRamBytes: Math.max(0, nextRamAddress - (ramLayout?.userRamStart ?? nextRamAddress)),
      hasTitleScreen: Boolean(cartridgeMeta)
    });
    if (!contract.ok) return { ok: false, asmBody: "", log: contract.log };
    for (const warning of contract.warnings) addCompilerWarning(warning);
    for (const note of contract.notes) if (!compilerNotes.includes(note)) compilerNotes.push(note);
  }

  if (rawFormError) return { ok: false, asmBody: "", log: rawFormError };
  if (rawFormsSeen !== rawFormMarking.count) {
    return { ok: false, asmBody: "", log: `Internal error: ${rawFormMarking.count} raw statement(s) were written and ${rawFormsSeen} reached the compiler. A raw form is not supported inside this construct.` };
  }
  // Raw forms speak like the other machine-level forms: one note that says what was taken away
  // and what the programmer now guarantees. Codes M207 and M208 (diagnostics.js).
  {
    const listLines = (numbers) => {
      const shown = numbers.slice(0, 12).join(", ");
      return numbers.length > 12 ? `${shown} and ${numbers.length - 12} more` : shown;
    };
    const rawCount = rawNoteLines.unpaced.length + rawNoteLines.paced.length;
    if (rawCount || rawNoteLines.regions.length) {
      const first = Math.min(...rawNoteLines.unpaced, ...rawNoteLines.paced, ...rawNoteLines.regions);
      const parts = [];
      if (rawNoteLines.unpaced.length) parts.push(`${rawNoteLines.unpaced.length} raw statement(s) with unpaced data bytes (line${rawNoteLines.unpaced.length > 1 ? "s" : ""} ${listLines(rawNoteLines.unpaced)})`);
      if (rawNoteLines.paced.length) parts.push(`${rawNoteLines.paced.length} raw ... paced statement(s) (line${rawNoteLines.paced.length > 1 ? "s" : ""} ${listLines(rawNoteLines.paced)})`);
      if (rawNoteLines.regions.length) parts.push(`${rawNoteLines.regions.length} guard off region(s) (from line${rawNoteLines.regions.length > 1 ? "s" : ""} ${listLines(rawNoteLines.regions)}), compiled as raw ... paced`);
      const note = `line ${first}: raw forms: ${parts.join("; ")}. These are the bare VDP operations: no VRAM wrapper, no $701F marker, no guarded register write, no BIOS call, and a mode statement in a guard off region is not preceded by the interrupt-off write. You guarantee that no VBlank NMI arrives inside one of these statements (run them in the VBlank routine, right after wait, or with the interrupt or the display off)${rawNoteLines.unpaced.length ? ", and that the unpaced ones run in the vertical blank or with the display off (in the picture the VDP drops bytes that come less than 29 cycles apart)" : ""}.`;
      if (!compilerNotes.includes(note)) compilerNotes.push(note);
    }
    if (rawNoteLines.pcmManual) {
      const note = `pcm manual (line ${rawNoteLines.pcmManual}): wait no longer feeds the PCM clip. The clip advances only in 'pump pcm N' (N byte pairs, 894 cycles each, 324 for the statement); a clip that is not pumped stays silent and never ends.`;
      if (!compilerNotes.includes(note)) compilerNotes.push(note);
    }
  }

  const scrollError = scroll.finish();
  if (scrollError) return { ok: false, asmBody: "", log: scrollError };
  const raycastError = raycast.finish();
  if (raycastError) return { ok: false, asmBody: "", log: raycastError };
  sampledVoice.finish();
  boxListCollision.finish();
  // The raw routines go to the ordinary ROM data pool. The fixed-data section must end below
  // $C000 (it is the MegaCart fixed window), which a large 32K program cannot promise; only a
  // MegaCart build needs them there.
  rawForms.sharePacedCopies(body);
  rawForms.finish([...body, ...romData, ...fixedRomData], buildContext?.platform === "colecovision-megacart" ? fixedRomData : romData);
  const finalized = finalizeAmyTranspile({
    state: {
      inAsm,
      whileStack,
      doStack,
      forStack,
      selectStack,
      ifStack,
      currentFunction,
      get currentProc() { return currentProc; },
      set currentProc(value) { currentProc = value; },
      set currentFunction(value) { currentFunction = value; },
      dataCursorName,
      sawExplicitRestore,
      dataBlocks,
      procFrames,
      boolPackInits,
      hasRuntimeInit,
      startRuntimeInitInsertIndex,
      runtimeInit,
      runtimeInitRecords,
      compilerWarnings,
      declarations,
      runtimeDeclarations,
      body,
      textData,
      romData,
      fixedRomData,
      assets,
      cartridgeMeta,
      megaCartRomSizeKb,
      megaCartSelectedBanks,
      megaCartImports,
      megaCartCurrentBankLabel,
      onFrameHook,
      amyTimers,
      hasExternalAsmInclude,
      buildContext,
      nextRamAddress,
      overlayLayouts,
      ramLayout,
      runtimeVars,
      boolPackCount,
      staticAbiRamUsage,
      needsNumericPostprocessHelpers,
      needsNumericPostprocessWidthHelper,
      needsNumericDefaultWidthHelper,
      needsNumericCompactHelper,
      needsFp5FriendlyFormatHelper,
      numericPadCharName,
      numericDigitBaseName,
      fp5FriendlyFirstIntName,
      fp5FriendlyDotName,
      fp5FriendlyLastFracName,
      compilerNotes,
      machineRuntime: (machine.active || rawNmiHook || onFrameHook?.saving) ? {
        rawNmi: rawNmiHook ? { name: rawNmiHook.name, asmLabel: rawNmiHook.asmLabel } : null,
        hookSaving: onFrameHook?.saving ? [...onFrameHook.saving] : null,
        controllersManual: machine.controllersManual,
        vdpMarkerUnread,
        startupSkip: [...machine.startupSkip]
      } : null,
      activeSourceText: conditionalPrepass.lines.join("\n")
    },
    helpers: {
      emitCurrentProcReturnLines,
      bodyAlreadyEndsWith,
      emitCurrentProcReturnLinesIfNeeded,
      flushDataBlock,
      resolveAddressSymbol,
      formatHex16,
      openStartProc,
      inlineSingleCallUserProcedures,
      simplifyStartTailForeverGoto,
      removeDeadReturnsAfterJumps,
      optimizeTransientDrawCoordinateTemps,
      optimizeSharedRecordPutCharLoads,
      optimizeSharedAdjacentArrayIndex,
      optimizeRepeatedArrayReadComparisons,
      optimizePutFrameSharedCoordinateIndex,
      optimizeFactoredHlBranchTails,
      optimizeUnsignedCompareElseIfTails,
      optimizeSequentialAbsoluteByteStores,
      optimizeRedundantImmediateLoads,
      optimizeRepeatedBitTestLoads
    }
  });
  if (finalized && finalized.ok !== false) finalized.guardReport = guardReportEntries;
  return finalized;
}
