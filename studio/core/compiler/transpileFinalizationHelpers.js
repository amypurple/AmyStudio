import { callClobbersRegister } from "./optimizerEffectHelpers.js";

function pruneDeadInitRecords(records, runtimeVars, body) {
  if (!records.length) return records;

  const SCALAR_KINDS = new Set(["int8", "int16", "u32", "i32"]);
  const TYPE_SIZES = { int8: 1, int16: 2, u32: 4, i32: 4 };

  const EXCLUDED_KINDS = new Set(["bcd", "fp5", "array", "packed_bool", "fix16_16", "fix8_8", "ufix8_8"]);

  const addressToVar = new Map();
  for (const [, info] of runtimeVars) {
    if (info.scope !== "global") continue;
    if (!info.asmName || typeof info.address !== "number") continue;
    if (info.kind !== undefined && EXCLUDED_KINDS.has(info.kind)) continue;
    if (!SCALAR_KINDS.has(info.type)) continue;
    addressToVar.set(info.address, { asmName: info.asmName, typeSize: TYPE_SIZES[info.type] });
  }
  if (!addressToVar.size) return records;

  const procLabelRe = /^(Start|AMY_UPROC_[A-Za-z0-9_]+):$/;
  const procBlocks = [];
  for (let i = 0; i < body.length; i++) {
    const t = String(body[i] || "").trim();
    const m = t.match(procLabelRe);
    if (m) procBlocks.push({ label: m[1], start: i });
  }
  for (let i = 0; i < procBlocks.length; i++) {
    procBlocks[i].end = procBlocks[i + 1]?.start ?? body.length;
  }

  function containingProc(idx) {
    for (let i = procBlocks.length - 1; i >= 0; i--) {
      if (idx >= procBlocks[i].start && idx < procBlocks[i].end) return procBlocks[i];
    }
    return null;
  }

  const labelRe = /^[A-Za-z_][A-Za-z0-9_]*:$/;
  const topLevelRegionLabelRe = /^(Start|Nmi|AMY_UPROC_[A-Za-z0-9_]+|AMY_ULBL_[A-Za-z0-9_]+):$/;
  const internalAmyLabelRe = /^AMY_(?!ULBL_|UPROC_)[A-Za-z0-9_]+:$/;

  function hasWriteBefore(lineIdx, nameLower) {
    const writePat = `(${nameLower}),`;
    for (let i = lineIdx - 1; i >= 0; i--) {
      const t = String(body[i] || "").trim();
      if (!t) continue;
      if (labelRe.test(t)) break;
      const tl = t.toLowerCase();
      if (tl.startsWith("ld (") && tl.includes(writePat)) return true;
    }
    return false;
  }

  function parseDirectAccessKind(line, nameLower) {
    const text = String(line || "").trim().toLowerCase();
    if (!text.includes(nameLower)) return null;
    if (/^ld\s+\([a-z0-9_]+\),/.test(text) && text.includes(`(${nameLower}),`)) return "write";
    if (/^ld\s+[a-z]{1,2}\s*,/.test(text) && text.includes(`(${nameLower})`) && !text.includes(`(${nameLower}),`)) return "read";
    if (/^ld\s+(hl|de|bc|ix|iy)\s*,/.test(text) && new RegExp(`\\b${nameLower}\\b`).test(text)) return "read";
    return "other";
  }

  function parseJumpTarget(line) {
    const text = String(line || "").trim();
    const match = text.match(/^(jp|jr|call|djnz)\s+(.+)$/i);
    if (!match) return null;
    const operand = match[2].split(",").pop()?.trim();
    if (!operand) return null;
    if (/^\(.*\)$/.test(operand)) return null;
    return operand.replace(/:$/, "");
  }

  const regions = [];
  for (let i = 0; i < body.length; i++) {
    const t = String(body[i] || "").trim();
    const match = t.match(topLevelRegionLabelRe);
    if (match) regions.push({ label: match[1], start: i });
  }
  for (let i = 0; i < regions.length; i++) {
    regions[i].end = regions[i + 1]?.start ?? body.length;
  }

  function containingRegion(idx) {
    for (let i = regions.length - 1; i >= 0; i--) {
      if (idx >= regions[i].start && idx < regions[i].end) return regions[i];
    }
    return null;
  }

  function isDeadRecordV2(asmName) {
    const nameLower = asmName.toLowerCase();
    const refs = [];

    for (let i = 0; i < body.length; i++) {
      const kind = parseDirectAccessKind(body[i], nameLower);
      if (!kind) continue;
      if (kind === "other") return false;
      refs.push({ index: i, kind, region: containingRegion(i) });
    }

    if (!refs.length) return true;

    const reads = refs.filter(ref => ref.kind === "read");
    if (!reads.length) return true;

    for (const ref of refs) {
      if (!ref.region) return false;
      if (ref.region.label === "Start" || ref.region.label === "Nmi") return false;
      if (!ref.region.label.startsWith("AMY_ULBL_")) return false;
    }

    const regionMap = new Map();
    for (const ref of refs) {
      if (!regionMap.has(ref.region.label)) regionMap.set(ref.region.label, ref.region);
    }

    for (const region of regionMap.values()) {
      const regionRefs = refs.filter(ref => ref.region.label === region.label);
      if (!regionRefs.some(ref => ref.kind === "read")) continue;

      let seenWrite = false;
      for (let i = region.start + 1; i < region.end; i++) {
        const t = String(body[i] || "").trim();
        if (!t) continue;
        if (i === regionRefs[0].index) {
          if (regionRefs[0].kind !== "write") return false;
        }
        if (!seenWrite && /^(jp|jr|call|djnz)\b/i.test(t)) return false;
        const kind = parseDirectAccessKind(t, nameLower);
        if (!kind) continue;
        if (kind === "other") return false;
        if (kind === "read" && !seenWrite) return false;
        if (kind === "write" && !seenWrite) seenWrite = true;
      }
      if (!seenWrite) return false;

      const internalLabels = [];
      for (let i = region.start + 1; i < region.end; i++) {
        const t = String(body[i] || "").trim();
        if (internalAmyLabelRe.test(t)) internalLabels.push(t.slice(0, -1));
      }

      for (const label of internalLabels) {
        for (let i = 0; i < body.length; i++) {
          const target = parseJumpTarget(body[i]);
          if (!target || target.toLowerCase() !== label.toLowerCase()) continue;
          if (i < region.start || i >= region.end) return false;
        }
      }
    }

    return true;
  }

  function isDeadRecord(asmName) {
    const nameLower = asmName.toLowerCase();
    const readPat = `(${nameLower})`;
    const writePat = `(${nameLower}),`;

    const readIdxs = [];
    for (let i = 0; i < body.length; i++) {
      const t = String(body[i] || "").trim().toLowerCase();
      if (t.includes(writePat)) continue;
      if (t.includes(readPat) && /^ld\s+[a-z]{1,2}\s*,/.test(t)) {
        readIdxs.push(i);
        continue;
      }
      if (t.includes(nameLower) && /^ld\s+(hl|de|bc|ix|iy)\s*,/.test(t) && new RegExp(`\\b${nameLower}\\b`).test(t)) {
        readIdxs.push(i);
      }
    }

    if (!readIdxs.length) return true;

    for (const readIdx of readIdxs) {
      const proc = containingProc(readIdx);
      if (!proc) return false;

      if (proc.label === "Start" || !proc.label.startsWith("AMY_UPROC_")) {
        if (!hasWriteBefore(readIdx, nameLower)) return false;
        continue;
      }

      const callTarget = `call ${proc.label}`.toLowerCase();
      let foundCall = false;
      for (let i = 0; i < body.length; i++) {
        const t = String(body[i] || "").trim().toLowerCase();
        if (t !== callTarget) continue;
        foundCall = true;
        if (!hasWriteBefore(i, nameLower)) return false;
      }
      if (!foundCall) return false;
    }

    return true;
  }

  return records.filter(record => {
    const varInfo = addressToVar.get(record.address);
    if (!varInfo) return true;
    if (record.bytes.length !== varInfo.typeSize) return true;
    const matchingRecords = records.filter(candidate => candidate.address === record.address);
    if (matchingRecords.length !== 1) return true;
    if (isDeadRecord(varInfo.asmName)) return false;
    return !isDeadRecordV2(varInfo.asmName);
  });
}

function coalesceAdjacentVramUploadGuards(lines) {
  const output = [];
  for (let index = 0; index < lines.length; index += 1) {
    const current = String(lines[index] || "").trim().toLowerCase();
    const next = String(lines[index + 1] || "").trim().toLowerCase();
    if (current === "call amy_vram_end" && next === "call amy_vram_begin") {
      index += 1;
      continue;
    }
    output.push(lines[index]);
  }
  return output;
}
function optimizeGeneratedControlFlow(lines) {
  const invertCondition = {
    z: "nz",
    nz: "z",
    c: "nc",
    nc: "c",
    m: "p",
    p: "m",
    pe: "po",
    po: "pe"
  };
  const labelLineFor = (label) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:$`, "i");
  const isUnconditionalJumpTo = (line) => String(line || "").trim().match(/^(jp|jr)\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
  const isConditionalJumpTo = (line) => String(line || "").trim().match(/^(jp|jr)\s+([a-z]{1,2})\s*,\s*([A-Za-z_][A-Za-z0-9_]*)$/i);

  function foldJumpPairs(sourceLines) {
    const optimized = [];
    for (let index = 0; index < sourceLines.length; index += 1) {
      const conditional = isConditionalJumpTo(sourceLines[index]);
      const unconditional = isUnconditionalJumpTo(sourceLines[index + 1]);
      const falseLabel = conditional?.[3];
      const inverted = invertCondition[String(conditional?.[2] || "").toLowerCase()];
      if (
        conditional &&
        unconditional &&
        inverted &&
        falseLabel &&
        labelLineFor(falseLabel).test(String(sourceLines[index + 2] || "").trim())
      ) {
        optimized.push(`    ${conditional[1].toLowerCase()} ${inverted},${unconditional[2]}`);
        index += 1;
        continue;
      }

      const jump = isUnconditionalJumpTo(sourceLines[index]);
      if (jump && labelLineFor(jump[2]).test(String(sourceLines[index + 1] || "").trim())) {
        continue;
      }

      optimized.push(sourceLines[index]);
    }
    return optimized;
  }

  function removeDeadGeneratedIfLabels(sourceLines) {
    const referencedLabels = new Set();
    for (const line of sourceLines) {
      const text = String(line || "").trim();
      const branch = text.match(/^(?:jp|jr|call|djnz)\s+(?:[a-z]{1,2}\s*,\s*)?([A-Za-z_][A-Za-z0-9_]*)$/i);
      if (branch) {
        referencedLabels.add(branch[1].toLowerCase());
        continue;
      }
      const dataWords = text.match(/^(?:dw|\.dw)\s+(.+)$/i);
      if (dataWords) {
        for (const token of dataWords[1].split(",")) {
          const label = token.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)$/);
          if (label) referencedLabels.add(label[1].toLowerCase());
        }
      }
    }

    return sourceLines.filter((line) => {
      const label = String(line || "").trim().match(/^(AMY_IF_(?:FALSE|END)_[0-9]+):$/i);
      return !label || referencedLabels.has(label[1].toLowerCase());
    });
  }

  let current = lines;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = removeDeadGeneratedIfLabels(foldJumpPairs(current));
    if (next.length === current.length && next.every((line, index) => line === current[index])) return next;
    current = next;
  }
  return current;
}


function removeUnreachableAfterTerminators(lines) {
  const optimized = [];
  let skipping = false;
  const labelLine = /^\s*[A-Za-z_][A-Za-z0-9_]*:\s*$/;
  const unconditionalTerminator = /^\s*(?:ret|reti|retn|(?:jp|jr)\s+[A-Za-z_][A-Za-z0-9_]*)\s*$/i;
  const directiveBarrier = /^\s*(?:include\b|(?:\.?d[bsw]|defb|defw|equ|org)\b)/i;

  for (const line of lines) {
    const text = String(line || "").trim();
    if (skipping) {
      if (labelLine.test(line) || directiveBarrier.test(line)) {
        skipping = false;
      } else {
        continue;
      }
    }

    optimized.push(line);
    if (text && unconditionalTerminator.test(line)) {
      skipping = true;
    }
  }

  return optimized;
}

function optimizeGeneratedDecAndBranch(lines) {
  const label = /^[A-Za-z_][A-Za-z0-9_]*:\s*$/;
  const loadHlDirect = /^\s*ld\s+hl\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/i;
  const decAtHl = /^\s*dec\s+\(hl\)\s*$/i;
  const orA = /^\s*or\s+a\s*$/i;
  const branchOnZero = /^\s*(jp|jr)\s+(z|nz)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/i;

  function escapeRegExp(value) {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  const optimized = [];
  for (let index = 0; index < lines.length; index += 1) {
    const loadHL = String(lines[index] || "").trim().match(loadHlDirect);
    const decLine = String(lines[index + 1] || "").trim();
    const reloadLine = String(lines[index + 2] || "").trim();
    const orLine = String(lines[index + 3] || "").trim();
    const branchLine = String(lines[index + 4] || "").trim();

    if (loadHL && decAtHl.test(decLine) && orA.test(orLine)) {
      const symbol = loadHL[1];
      const reload = reloadLine.match(new RegExp(`^ld\\s+a\\s*,\\s*\\(${escapeRegExp(symbol)}\\)\\s*$`, "i")) || /^ld\s+a\s*,\s*\(hl\)\s*$/i.test(reloadLine);
      const branch = branchLine.match(branchOnZero);
      const hasEmbeddedLabel = [decLine, reloadLine, orLine, branchLine].some((line) => label.test(line));
      if (reload && branch && !hasEmbeddedLabel) {
        optimized.push(lines[index], lines[index + 1], lines[index + 4]);
        index += 4;
        continue;
      }
    }

    optimized.push(lines[index]);
  }
  return optimized;
}
const USER_ROUTINE_REGISTER_FAMILIES = Object.freeze(["af", "bc", "de", "hl", "ix", "iy"]);

export function inferGeneratedUserRoutineClobbers(lines) {
  const routineLabel = /^(AMY_UPROC_[A-Za-z0-9_]+):$/i;
  const anyTopLevelLabel = /^(?:Start|Nmi|AMY_UPROC_[A-Za-z0-9_]+):$/i;
  const directCall = /^call(?:\s+[a-z]+\s*,)?\s+([A-Za-z_.$?@][\w.$?@]*)$/i;
  const routines = new Map();
  let current = null;

  for (const line of lines) {
    const text = String(line || "").replace(/;.*$/, "").trim();
    const routineMatch = text.match(routineLabel);
    if (routineMatch) {
      current = { name: routineMatch[1].toUpperCase(), lines: [], calls: new Set(), direct: new Set(), opaque: false };
      routines.set(current.name, current);
      continue;
    }
    if (anyTopLevelLabel.test(text)) {
      current = null;
      continue;
    }
    if (current) current.lines.push(text);
  }

  const markAll = (routine) => {
    for (const family of USER_ROUTINE_REGISTER_FAMILIES) routine.direct.add(family);
  };
  const mark = (routine, ...families) => families.forEach((family) => routine.direct.add(family));

  for (const routine of routines.values()) {
    for (const text of routine.lines) {
      if (!text || /^[A-Za-z_.$?@][\w.$?@]*:$/.test(text) || /^\.(?:db|dw|byte|word)\b/i.test(text)) continue;
      const call = text.match(directCall);
      if (call) {
        const target = call[1].toUpperCase();
        if (target.startsWith("AMY_UPROC_")) routine.calls.add(target);
        else {
          for (const family of USER_ROUTINE_REGISTER_FAMILIES) {
            if (callClobbersRegister(target, family)) routine.direct.add(family);
          }
        }
        continue;
      }
      if (/^(?:ret|reti|retn|nop|scf|ccf|di|ei|halt)\b/i.test(text)) {
        if (/^(?:scf|ccf)\b/i.test(text)) mark(routine, "af");
        continue;
      }
      if (/^(?:jp|jr|djnz)\b/i.test(text)) {
        if (/^(?:jp|jr)\s*\(/i.test(text)) {
          routine.opaque = true;
          markAll(routine);
        }
        if (/^djnz\b/i.test(text)) mark(routine, "bc", "af");
        continue;
      }
      if (/^push\s+(?:af|bc|de|hl|ix|iy)\b/i.test(text)) continue;
      const pop = text.match(/^pop\s+(af|bc|de|hl|ix|iy)\b/i);
      if (pop) {
        mark(routine, pop[1].toLowerCase());
        continue;
      }
      const ld = text.match(/^ld\s+([^,]+),/i);
      if (ld) {
        const destination = ld[1].trim().toLowerCase();
        if (/^(?:a|f)$/.test(destination)) mark(routine, "af");
        else if (/^(?:b|c|bc)$/.test(destination)) mark(routine, "bc");
        else if (/^(?:d|e|de)$/.test(destination)) mark(routine, "de");
        else if (/^(?:h|l|hl)$/.test(destination)) mark(routine, "hl");
        else if (/^(?:ix|ixh|ixl)$/.test(destination)) mark(routine, "ix");
        else if (/^(?:iy|iyh|iyl)$/.test(destination)) mark(routine, "iy");
        continue;
      }
      const incDec = text.match(/^(?:inc|dec)\s+(a|b|c|bc|d|e|de|h|l|hl|ix|iy)\b/i);
      if (incDec) {
        const operand = incDec[1].toLowerCase();
        mark(routine, "af", operand === "a" ? "af" : operand.includes("b") || operand === "c" ? "bc" : operand.includes("d") || operand === "e" ? "de" : operand.startsWith("i") ? operand : "hl");
        continue;
      }
      if (/^(?:cp|bit)\b/i.test(text)) { mark(routine, "af"); continue; }
      if (/^(?:add|adc|sub|sbc|and|or|xor|neg|cpl|daa|rlca|rla|rrca|rra|rld|rrd)\b/i.test(text)) {
        mark(routine, "af");
        if (/^(?:add|adc|sbc)\s+hl\b/i.test(text)) mark(routine, "hl");
        else if (/^(?:add|adc)\s+ix\b/i.test(text)) mark(routine, "ix");
        else if (/^(?:add|adc)\s+iy\b/i.test(text)) mark(routine, "iy");
        continue;
      }
      const rotate = text.match(/^(?:rl|rr|rlc|rrc|sla|sra|srl|sll|res\s+\d+\s*,|set\s+\d+\s*,)\s*(a|b|c|d|e|h|l|ixh|ixl|iyh|iyl)\b/i);
      if (rotate) {
        const operand = rotate[1].toLowerCase();
        mark(routine, "af", operand === "a" ? "af" : /^[bc]$/.test(operand) ? "bc" : /^[de]$/.test(operand) ? "de" : /^[hl]$/.test(operand) ? "hl" : operand.startsWith("ix") ? "ix" : "iy");
        continue;
      }
      if (/^exx\b/i.test(text)) { mark(routine, "bc", "de", "hl"); continue; }
      if (/^ex\s+af\s*,\s*af'/i.test(text)) { mark(routine, "af"); continue; }
      if (/^ex\s+de\s*,\s*hl/i.test(text)) { mark(routine, "de", "hl"); continue; }
      if (/^ex\s+\(sp\)\s*,\s*(hl|ix|iy)/i.test(text)) { mark(routine, text.match(/(hl|ix|iy)\s*$/i)[1].toLowerCase()); continue; }
      if (/^(?:ldi|ldir|ldd|lddr|cpi|cpir|cpd|cpdr)\b/i.test(text)) { mark(routine, "af", "bc", "de", "hl"); continue; }
      if (/^(?:ini|inir|ind|indr|outi|otir|outd|otdr)\b/i.test(text)) { markAll(routine); continue; }
      if (/^(?:in|out|rst|im\b|asm\b|__asm|amy_inline_asm)/i.test(text)) { markAll(routine); routine.opaque = true; continue; }
      routine.opaque = true;
      markAll(routine);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  const recursive = new Set();
  function findCycles(name, path = []) {
    if (visiting.has(name)) {
      const cycleStart = path.indexOf(name);
      for (const member of path.slice(Math.max(0, cycleStart))) recursive.add(member);
      recursive.add(name);
      return;
    }
    if (visited.has(name)) return;
    visiting.add(name);
    const routine = routines.get(name);
    for (const target of routine?.calls || []) if (routines.has(target)) findCycles(target, [...path, name]);
    visiting.delete(name);
    visited.add(name);
  }
  for (const name of routines.keys()) findCycles(name);
  for (const name of recursive) markAll(routines.get(name));

  let changed = true;
  while (changed) {
    changed = false;
    for (const routine of routines.values()) {
      for (const target of routine.calls) {
        const callee = routines.get(target);
        if (!callee) {
          const before = routine.direct.size;
          markAll(routine);
          changed ||= routine.direct.size !== before;
          continue;
        }
        for (const family of callee.direct) {
          if (!routine.direct.has(family)) {
            routine.direct.add(family);
            changed = true;
          }
        }
      }
    }
  }

  return new Map([...routines].map(([name, routine]) => [name, new Set(routine.direct)]));
}

export function optimizeGeneratedMemoryLoads(lines, userRoutineClobbers = null) {
  const directLoadA = /^\s*ld\s+a,\s*\(([A-Za-z_][A-Za-z0-9_]*)\)\s*$/i;
  const directLoadHL = /^\s*ld\s+hl,\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/i;
  const anyLoadHL = /^\s*ld\s+hl\s*,/i;
  const partialLoadHL = /^\s*ld\s+[hl]\s*,/i;
  const loadAFromHL = /^\s*ld\s+a,\s*\(hl\)\s*$/i;
  const directStore = /^\s*ld\s+\(([A-Za-z_][A-Za-z0-9_]*)\)\s*,/i;
  const label = /^[A-Za-z_][A-Za-z0-9_]*:\s*$/;
  const branch = /^\s*(?:jr|jp|djnz)\b/i;
  const conditionalBranch = /^\s*(?:jr|jp)\s+[a-z]{1,2}\s*,/i;
  const hardBarrier = /^\s*(?:ret|reti|retn)\b/i;
  const hlClobber = /^\s*(?:ld\s+hl,|inc\s+hl|dec\s+hl|add\s+hl,|adc\s+hl,|sbc\s+hl,|pop\s+hl|ex\s+de\s*,\s*hl|ex\s+\(sp\)\s*,\s*hl|ldi\b|ldir\b|ldd\b|lddr\b|cpi\b|cpir\b|cpd\b|cpdr\b|ini\b|inir\b|ind\b|indr\b|outi\b|otir\b|outd\b|otdr\b)/i;
  const aClobber = /^\s*(?:ld\s+a\s*,|inc\s+a\b|dec\s+a\b|add\s+a\s*,|adc\s+a\s*,|sub\b|sbc\s+a\s*,|and\b|or\b|xor\b|in\s+a\s*,|pop\s+af\b|neg\b|cpl\b|daa\b|rld\b|rrd\b|ex\s+af\s*,\s*af'(?:\s|$)|rlca\b|rla\b|rrca\b|rra\b|(?:rlc|rl|rrc|rr|sla|sra|srl|res\s+\d+\s*,|set\s+\d+\s*,)\s*a\b)/i;
  const memoryAtHlMutation = /^\s*(?:inc|dec)\s+\(hl\)\s*$/i;

  function findKnownHlSymbolBefore(sourceLines, startIndex) {
    for (let index = startIndex; index >= 0; index -= 1) {
      const text = String(sourceLines[index] || "").trim();
      if (!text) continue;
      const loadHL = text.match(directLoadHL);
      if (loadHL) return loadHL[1].toLowerCase();
      if (label.test(text) || hardBarrier.test(text) || (branch.test(text) && !conditionalBranch.test(text)) || hlClobber.test(text)) return null;
    }
    return null;
  }

  function removeReloadsAfterCompareBranches(sourceLines) {
    return sourceLines.filter((line, index) => {
      const loadA = String(line || "").trim().match(directLoadA);
      if (!loadA || !/^\s*cp\b/i.test(String(sourceLines[index + 1] || "").trim())) return true;
      const symbol = loadA[1].toLowerCase();
      const previousLoad = String(sourceLines[index - 3] || "").trim();
      const previousCompare = String(sourceLines[index - 2] || "").trim();
      const previousBranch = String(sourceLines[index - 1] || "").trim();
      if (!/^\s*cp\b/i.test(previousCompare) || !conditionalBranch.test(previousBranch)) return true;

      const previousDirectLoad = previousLoad.match(directLoadA);
      if (previousDirectLoad && previousDirectLoad[1].toLowerCase() === symbol) return false;

      if (loadAFromHL.test(previousLoad) && findKnownHlSymbolBefore(sourceLines, index - 3) === symbol) return false;

      return true;
    });
  }

  const optimized = [];
  let knownHL = null;
  let knownA = null;

  function clearAIfSymbol(symbol) {
    if (knownA && knownA === String(symbol || "").toLowerCase()) knownA = null;
  }

  for (const line of lines) {
    const text = String(line || "").trim();
    if (!text) {
      optimized.push(line);
      continue;
    }
    if (label.test(text) || hardBarrier.test(text)) {
      knownHL = null;
      knownA = null;
      optimized.push(line);
      continue;
    }

    if (/^\s*call\b/i.test(text)) {
      const target = text.match(/^call(?:\s+[a-z]+\s*,)?\s+([A-Za-z_.$?@][\w.$?@]*)$/i)?.[1]?.toUpperCase() || null;
      const inferred = target?.startsWith("AMY_UPROC_") ? userRoutineClobbers?.get(target) : null;
      if (inferred ? inferred.has("hl") : callClobbersRegister(text, "hl")) knownHL = null;
      // A cached byte is also a claim about memory. A callee may preserve AF
      // while changing that memory through another register, so calls always
      // invalidate knownA until memory-write effects are inferred separately.
      knownA = null;
      optimized.push(line);
      continue;
    }

    if (anyLoadHL.test(text)) {
      const loadHL = text.match(directLoadHL);
      const loadedSymbol = loadHL ? loadHL[1].toLowerCase() : null;
      if (loadedSymbol && knownHL === loadedSymbol) {
        continue;
      }
      knownHL = loadedSymbol;
      knownA = null;
      optimized.push(line);
      continue;
    }

    if (partialLoadHL.test(text)) {
      knownHL = null;
      optimized.push(line);
      continue;
    }

    if (loadAFromHL.test(text)) {
      knownA = knownHL;
      optimized.push(line);
      continue;
    }

    const loadA = text.match(directLoadA);
    if (loadA) {
      const symbol = loadA[1].toLowerCase();
      if (knownA === symbol) {
        continue;
      }
      if (knownHL === symbol) {
        knownA = symbol;
        optimized.push("    ld a,(hl)");
        continue;
      }
      knownA = symbol;
      optimized.push(line);
      continue;
    }

    if (memoryAtHlMutation.test(text)) {
      clearAIfSymbol(knownHL);
      optimized.push(line);
      continue;
    }

    const store = text.match(directStore);
    if (store) {
      clearAIfSymbol(store[1]);
      optimized.push(line);
      continue;
    }

    if (/^\s*cp\b/i.test(text) || conditionalBranch.test(text)) {
      optimized.push(line);
      continue;
    }

    if (hlClobber.test(text)) knownHL = null;
    if (aClobber.test(text)) knownA = null;
    if (branch.test(text) && !conditionalBranch.test(text)) {
      knownHL = null;
      knownA = null;
    }
    optimized.push(line);
  }

  return removeReloadsAfterCompareBranches(optimized);
}

function optimizeGeneratedTailCalls(lines) {
  const optimized = [];
  for (let index = 0; index < lines.length; index += 1) {
    const call = String(lines[index] || "").trim().match(/^call\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
    if (call && /^ret$/i.test(String(lines[index + 1] || "").trim())) {
      const target = call[1];
      if (/^AMY_VRAM_END$/i.test(target)) {
        optimized.push(lines[index]);
        continue;
      }
      optimized.push(`    jp ${target}`);
      index += 1;
      continue;
    }
    optimized.push(lines[index]);
  }
  return optimized;
}

export function finalizeAmyTranspile({
  state,
  helpers
}) {
  const {
    inAsm,
    whileStack,
    doStack,
    forStack,
    selectStack,
    ifStack,
    currentFunction,
    currentProc,
    dataCursorName,
    sawExplicitRestore,
    dataBlocks,
    procFrames,
    boolPackInits,
    hasRuntimeInit,
    startRuntimeInitInsertIndex,
    runtimeInit,
    runtimeInitRecords,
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
    compilerWarnings,
    compilerNotes,
    machineRuntime,
    activeSourceText
  } = state;

  const {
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
  } = helpers;

  if (inAsm) {
    return { ok: false, asmBody: "", log: "Unclosed inline ASM block." };
  }
  if (whileStack.length) {
    return { ok: false, asmBody: "", log: "Unclosed while block." };
  }
  if (doStack.length) {
    return { ok: false, asmBody: "", log: "Unclosed do/loop block." };
  }
  if (forStack.length) {
    return { ok: false, asmBody: "", log: "Unclosed for block." };
  }
  if (selectStack.length) {
    return { ok: false, asmBody: "", log: "Unclosed select case block." };
  }
  if (ifStack.length) {
    return { ok: false, asmBody: "", log: "Unclosed if block." };
  }
  if (currentFunction) {
    const returnLines = emitCurrentProcReturnLines();
    if (!bodyAlreadyEndsWith(returnLines)) {
      return { ok: false, asmBody: "", log: `Function '${currentProc}' must end with 'return Value'.` };
    }
    state.currentProc = null;
    state.currentFunction = null;
  } else if (currentProc) {
    emitCurrentProcReturnLinesIfNeeded();
    state.currentProc = null;
    state.currentFunction = null;
  }
  try {
    flushDataBlock();
  } catch (error) {
    return { ok: false, asmBody: "", log: String(error.message || error) };
  }
  if (dataCursorName && !sawExplicitRestore && dataBlocks.size) {
    const firstBlock = [...dataBlocks.keys()][0];
    runtimeInit.unshift(`    ld hl,${resolveAddressSymbol(firstBlock)}`, `    ld (${dataCursorName}),hl`);
  }

  const bankLocalModule = buildContext?.platform === "colecovision-megacart-bank";
  if (bankLocalModule && (body.includes("Start:") || hasRuntimeInit || runtimeInit.length)) {
    return {
      ok: false,
      asmBody: "",
      log: "MegaCart bank-local Amy files may contain procedures and ROM data, but not top-level executable statements or global runtime initialization."
    };
  }

  // A function-only prefix may leave Start creation until finalization. Bank-local
  // modules deliberately have no cartridge entry point or implicit startup loop.
  if (!bankLocalModule && !body.includes("Start:")) {
    openStartProc();
  }

  const stackFrames = [...procFrames.entries()]
    .filter(([, frame]) => frame.usesIxFrame || frame.usesIxAlias || frame.size > 0)
    .sort((a, b) => b[1].insertIndex - a[1].insertIndex);
  for (const [, frame] of stackFrames) {
    const prologue = ["    push ix"];
    if (!frame.usesIxAlias || frame.usesIxFrame || frame.size > 0) {
      prologue.push("    ld ix,0", "    add ix,sp");
    }
    if (frame.size > 0) {
      prologue.push(`    ld hl,-${frame.size}`);
      prologue.push("    add hl,sp");
      prologue.push("    ld sp,hl");
    }
    prologue.push(...frame.init);
    body.splice(frame.insertIndex, 0, ...prologue);
  }

  for (let index = 0; index < body.length; index += 1) {
    const marker = String(body[index] || "").match(/^; AMY_PROC_RETURN ([A-Za-z_][A-Za-z0-9_]*) (\d+)$/);
    if (!marker) continue;
    const frame = procFrames.get(marker[1]);
    const provisionalLength = Number.parseInt(marker[2], 10);
    const epilogue = [];
    if (frame?.usesIxAlias && !frame.usesIxFrame && frame.size === 0) {
      epilogue.push("    pop ix");
    } else if (frame && (frame.usesIxFrame || frame.size > 0)) {
      epilogue.push("    ld sp,ix", "    pop ix");
    }
    epilogue.push("    ret");
    body.splice(index, provisionalLength + 1, ...epilogue);
    index += epilogue.length - 1;
  }

  for (const [packLabel, bitmask] of boolPackInits) {
    if (!bitmask) continue;
    runtimeInit.unshift(`    ld (${packLabel}),a`);
    runtimeInit.unshift(`    ld a,$${bitmask.toString(16).toUpperCase().padStart(2, "0")}`);
  }
  const uploadsSprites = body.some((line) => /\bcall\s+AMY_UPDATE_SPRITES(?:_FLICKER)?\b/i.test(String(line || "")));
  const establishesSpriteCount = body.some((line) =>
    /\bld\s+\(AMY_SPRITE_COUNT\)\s*,/i.test(String(line || "")) ||
    /\bcall\s+AMY_CLEAR_SPRITES\b/i.test(String(line || ""))
  );
  const needsSpriteCountInit = uploadsSprites && !establishesSpriteCount;
  if (needsSpriteCountInit && !runtimeInit.some((line) => /\(AMY_SPRITE_COUNT\)/i.test(String(line || "")))) {
    runtimeInit.unshift("    xor a", "    ld (AMY_SPRITE_COUNT),a");
  }
  // Global initialization is observable through inline ASM, indirect accesses,
  // symbols, and the debugger even when generated Amy code has no direct read.
  // Keep every declared initializer unless a future whole-program analysis can
  // prove those external observation paths impossible.
  const safeInitRecords = runtimeInitRecords;
  const effectiveHasRuntimeInit = (hasRuntimeInit || needsSpriteCountInit) && (safeInitRecords.length > 0 || runtimeInit.length > 0);

  const runtimeInitMarker = "; AMY_RUNTIME_INIT_INSERT";
  const runtimeInitMarkerIndex = body.indexOf(runtimeInitMarker);
  if (runtimeInitMarkerIndex >= 0) {
    if (effectiveHasRuntimeInit) body[runtimeInitMarkerIndex] = "    call AMY_INIT_RAM";
    else body.splice(runtimeInitMarkerIndex, 1);
  } else if (effectiveHasRuntimeInit && startRuntimeInitInsertIndex >= 0) {
    throw new Error("Internal compiler error: missing Start runtime-init marker");
  }

  function buildRuntimeInitBlocks(records) {
    const normalized = (records || [])
      .filter((record) => Number.isInteger(record?.address) && Array.isArray(record?.bytes) && record.bytes.length)
      .map((record) => ({
        address: record.address,
        bytes: record.bytes.map((byte) => byte & 0xFF)
      }))
      .sort((left, right) => left.address - right.address);
    if (!normalized.length) return [];

    const spans = [];
    let currentSpan = null;
    for (const record of normalized) {
      const recordEnd = record.address + record.bytes.length;
      if (!currentSpan) {
        currentSpan = { start: record.address, bytes: [...record.bytes] };
        continue;
      }
      const currentEnd = currentSpan.start + currentSpan.bytes.length;
      if (record.address >= currentEnd) {
        currentSpan.bytes.push(...Array(record.address - currentEnd).fill(0));
        currentSpan.bytes.push(...record.bytes);
        continue;
      }
      const overlapOffset = record.address - currentSpan.start;
      for (let index = 0; index < record.bytes.length; index += 1) {
        currentSpan.bytes[overlapOffset + index] = record.bytes[index];
      }
      if (recordEnd > currentEnd) {
        currentSpan.bytes.push(...record.bytes.slice(currentEnd - record.address));
      }
    }
    if (currentSpan) spans.push(currentSpan);

    const result = [];
    const DIRECT_1_COST = 5;
    const DIRECT_2_COST = 6;
    const LDIR_BASE_COST = 11;

    for (const span of spans) {
      const bytes = span.bytes;
      const length = bytes.length;
      const dp = Array(length + 1).fill(Infinity);
      const next = Array(length + 1).fill(null);
      dp[length] = 0;
      for (let index = length - 1; index >= 0; index -= 1) {
        if (bytes[index] === 0) {
          let zeroEnd = index + 1;
          while (zeroEnd < length && bytes[zeroEnd] === 0) zeroEnd += 1;
          if (dp[zeroEnd] < dp[index]) {
            dp[index] = dp[zeroEnd];
            next[index] = { mode: "skip", end: zeroEnd };
          }
        }
        if (bytes[index] !== 0 && index + 1 <= length) {
          const cost = DIRECT_1_COST + dp[index + 1];
          if (cost < dp[index]) {
            dp[index] = cost;
            next[index] = { mode: "direct1", end: index + 1 };
          }
        }
        if (index + 2 <= length && (bytes[index] !== 0 || bytes[index + 1] !== 0)) {
          const cost = DIRECT_2_COST + dp[index + 2];
          if (cost < dp[index]) {
            dp[index] = cost;
            next[index] = { mode: "direct2", end: index + 2 };
          }
        }
        for (let end = index + 3; end <= length; end += 1) {
          const cost = LDIR_BASE_COST + (end - index) + dp[end];
          if (cost < dp[index]) {
            dp[index] = cost;
            next[index] = { mode: "ldir", end };
          }
        }
      }

      let index = 0;
      while (index < length) {
        const choice = next[index];
        if (!choice) break;
        if (choice.mode !== "skip") {
          result.push({
            mode: choice.mode,
            address: span.start + index,
            bytes: bytes.slice(index, choice.end)
          });
        }
        index = choice.end;
      }
    }
    return result;
  }

  const runtimeInitBlocks = buildRuntimeInitBlocks(safeInitRecords);
  const runtimeInitLines = [];
  const runtimeInitData = [];
  let lastInitAByte = null;
  for (let index = 0; index < runtimeInitBlocks.length; index += 1) {
    const block = runtimeInitBlocks[index];
    const label = `AMY_INIT_RAM_DATA_${index}`;
    if (block.mode === "direct1" || block.bytes.length === 1) {
      const byteValue = block.bytes[0] & 0xFF;
      if (lastInitAByte !== byteValue) {
        runtimeInitLines.push(
          `    ld a,$${byteValue.toString(16).toUpperCase().padStart(2, "0")}`
        );
        lastInitAByte = byteValue;
      }
      runtimeInitLines.push(`    ld (${formatHex16(block.address)}),a`);
    } else if (block.mode === "direct2" || block.bytes.length === 2) {
      const low = block.bytes[0] & 0xFF;
      const high = block.bytes[1] & 0xFF;
      runtimeInitLines.push(
        `    ld hl,$${high.toString(16).toUpperCase().padStart(2, "0")}${low.toString(16).toUpperCase().padStart(2, "0")}`,
        `    ld (${formatHex16(block.address)}),hl`
      );
    } else {
      runtimeInitLines.push(
        `    ld hl,${label}`,
        `    ld de,${formatHex16(block.address)}`,
        `    ld bc,${formatHex16(block.bytes.length)}`,
        "    ldir"
      );
      runtimeInitData.push(`${label}:`);
      for (let offset = 0; offset < block.bytes.length; offset += 16) {
        const chunk = block.bytes
          .slice(offset, offset + 16)
          .map((byte) => `$${byte.toString(16).toUpperCase().padStart(2, "0")}`)
          .join(",");
        runtimeInitData.push(`    db ${chunk}`);
      }
    }
  }

  const initRoutine = effectiveHasRuntimeInit
    ? [
        "",
        "; --- Amy runtime RAM init ---",
        "AMY_INIT_RAM:",
        ...runtimeInitLines,
        ...runtimeInit,
        "    ret",
        ...(runtimeInitData.length ? ["", ...runtimeInitData] : [])
      ].join("\n")
    : "";

  const numericHelperBlock = needsNumericPostprocessHelpers
    ? [
        "",
        "; --- Amy numeric glyph remap helpers ---",
        "AMY_NUMERIC_POSTPROCESS:",
        "    ld a,b",
        "    or a",
        "    ret z",
        "AMY_NUMERIC_POSTPROCESS_LOOP:",
        "    ld a,(hl)",
        "    cp $20",
        "    jr nz,AMY_NUMERIC_POSTPROCESS_NOT_SPACE",
        `    ld a,(${numericPadCharName})`,
        "    ld (hl),a",
        "    jr AMY_NUMERIC_POSTPROCESS_NEXT",
        "AMY_NUMERIC_POSTPROCESS_NOT_SPACE:",
        "    cp $30",
        "    jr c,AMY_NUMERIC_POSTPROCESS_NEXT",
        "    cp $3A",
        "    jr nc,AMY_NUMERIC_POSTPROCESS_NEXT",
        "    sub $30",
        "    ld e,a",
        `    ld a,(${numericDigitBaseName})`,
        "    add a,e",
        "    ld (hl),a",
        "AMY_NUMERIC_POSTPROCESS_NEXT:",
        "    inc hl",
        "    djnz AMY_NUMERIC_POSTPROCESS_LOOP",
        "    ret",
        ...(needsNumericPostprocessWidthHelper
          ? [
              "",
              "AMY_NUMERIC_POSTPROCESS_WIDTH:",
              "    ld a,b",
              "    or a",
              "    ret z",
              "    push hl",
              "    push bc",
              "    ld a,(hl)",
              "    cp $2D",
              "    jr z,AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE",
              "    cp $20",
              "    jr nz,AMY_NUMERIC_POSTPROCESS_WIDTH_LEADING",
              "    inc hl",
              "    dec b",
              "AMY_NUMERIC_POSTPROCESS_WIDTH_LEADING:",
              "    ld a,b",
              "    dec a",
              "    jr z,AMY_NUMERIC_POSTPROCESS_WIDTH_DONE_LEADING",
              "    ld a,(hl)",
              "    cp $30",
              "    jr nz,AMY_NUMERIC_POSTPROCESS_WIDTH_DONE_LEADING",
              "    ld (hl),$20",
              "    inc hl",
              "    djnz AMY_NUMERIC_POSTPROCESS_WIDTH_LEADING",
              "    jr AMY_NUMERIC_POSTPROCESS_WIDTH_DONE_LEADING",
              "AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE:",
              "    ld (hl),$20",
              "    inc hl",
              "    dec b",
              "AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE_LEADING:",
              "    ld a,b",
              "    dec a",
              "    jr z,AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE_SIGN",
              "    ld a,(hl)",
              "    cp $30",
              "    jr nz,AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE_SIGN",
              "    ld (hl),$20",
              "    inc hl",
              "    dec b",
              "    jr AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE_LEADING",
              "AMY_NUMERIC_POSTPROCESS_WIDTH_NEGATIVE_SIGN:",
              "    dec hl",
              "    ld (hl),$2D",
              "AMY_NUMERIC_POSTPROCESS_WIDTH_DONE_LEADING:",
              "    pop bc",
              "    pop hl",
              "    jp AMY_NUMERIC_POSTPROCESS"
            ]
          : [])
      ].join("\n")
    : "";

  const numericDefaultWidthHelperBlock = needsNumericDefaultWidthHelper
    ? [
        "",
        "; --- Amy default ASCII numeric width helper ---",
        "AMY_NUMERIC_DEFAULT_WIDTH:",
        "    ld a,b",
        "    or a",
        "    ret z",
        "    ld a,(hl)",
        "    cp $2D",
        "    jr z,AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE",
        "    cp $20",
        "    jr nz,AMY_NUMERIC_DEFAULT_WIDTH_LOOP",
        "    inc hl",
        "    dec b",
        "    ret z",
        "AMY_NUMERIC_DEFAULT_WIDTH_LOOP:",
        "    dec b",
        "    ret z",
        "    ld a,(hl)",
        "    cp $30",
        "    ret nz",
        "    ld (hl),$20",
        "    inc hl",
        "    jr AMY_NUMERIC_DEFAULT_WIDTH_LOOP",
        "AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE:",
        "    ld (hl),$20",
        "    inc hl",
        "    dec b",
        "AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE_LOOP:",
        "    ld a,b",
        "    dec a",
        "    jr z,AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE_SIGN",
        "    ld a,(hl)",
        "    cp $30",
        "    jr nz,AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE_SIGN",
        "    ld (hl),$20",
        "    inc hl",
        "    dec b",
        "    jr AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE_LOOP",
        "AMY_NUMERIC_DEFAULT_WIDTH_NEGATIVE_SIGN:",
        "    dec hl",
        "    ld (hl),$2D",
        "    ret"
      ].join("\n")
    : "";

  const numericCompactHelperBlock = needsNumericCompactHelper
    ? [
        "",
        "; --- Amy unpadded numeric text helper ---",
        "; Input: HL = fixed-width text, B = width. Output: HL/B = compact text.",
        "AMY_NUMERIC_COMPACT:",
        ...(numericPadCharName
          ? [`    ld a,(${numericPadCharName})`, "    ld c,a"]
          : ["    ld c,$20"]),
        "AMY_NUMERIC_COMPACT_LEADING:",
        "    ld a,b",
        "    or a",
        "    ret z",
        "    ld a,(hl)",
        "    cp c",
        "    jr nz,AMY_NUMERIC_COMPACT_TRAILING_SETUP",
        "    inc hl",
        "    dec b",
        "    jr AMY_NUMERIC_COMPACT_LEADING",
        "AMY_NUMERIC_COMPACT_TRAILING_SETUP:",
        "    push hl",
        "    ld d,0",
        "    ld e,b",
        "    add hl,de",
        "    dec hl",
        "AMY_NUMERIC_COMPACT_TRAILING:",
        "    ld a,(hl)",
        "    cp c",
        "    jr nz,AMY_NUMERIC_COMPACT_DONE",
        "    dec hl",
        "    djnz AMY_NUMERIC_COMPACT_TRAILING",
        "AMY_NUMERIC_COMPACT_DONE:",
        "    pop hl",
        "    ret"
      ].join("\n")
    : "";

  const fp5FriendlyHelperBlock = needsFp5FriendlyFormatHelper
    ? [
        "",
        "; --- Amy friendly fp5 string helper ---",
        "; Input: HL = exact 16-char fp5 text buffer",
        ";        DE = destination 16-byte buffer",
        "; Output: writes a left-aligned friendly decimal string padded with spaces",
        "AMY_FP5_TO_FRIENDLY_ASCII16:",
        "    xor a",
        `    ld (${fp5FriendlyFirstIntName}),a`,
        `    ld (${fp5FriendlyDotName}),a`,
        `    ld (${fp5FriendlyLastFracName}),a`,
        "    push hl",
        "    ld b,16",
        "    ld c,0",
        "AMY_FP5_TO_FRIENDLY_FIND_DOT:",
        "    ld a,(hl)",
        "    cp $2E",
        "    jr z,AMY_FP5_TO_FRIENDLY_STORE_DOT",
        "    inc hl",
        "    inc c",
        "    djnz AMY_FP5_TO_FRIENDLY_FIND_DOT",
        "    pop hl",
        "    ret",
        "AMY_FP5_TO_FRIENDLY_STORE_DOT:",
        "    ld a,c",
        `    ld (${fp5FriendlyDotName}),a`,
        "    pop hl",
        "    push hl",
        "    inc hl",
        `    ld a,(${fp5FriendlyDotName})`,
        "    dec a",
        "    ld b,a",
        "    ld c,1",
        "AMY_FP5_TO_FRIENDLY_FIND_INT:",
        "    ld a,b",
        "    or a",
        "    jr z,AMY_FP5_TO_FRIENDLY_DONE_INT",
        "    ld a,(hl)",
        "    cp $30",
        "    jr nz,AMY_FP5_TO_FRIENDLY_STORE_INT",
        "    inc hl",
        "    dec b",
        "    inc c",
        "    jr AMY_FP5_TO_FRIENDLY_FIND_INT",
        "AMY_FP5_TO_FRIENDLY_STORE_INT:",
        "    ld a,c",
        `    ld (${fp5FriendlyFirstIntName}),a`,
        "AMY_FP5_TO_FRIENDLY_DONE_INT:",
        "    pop hl",
        "    push hl",
        "    ld bc,15",
        "    add hl,bc",
        `    ld a,(${fp5FriendlyDotName})`,
        "    ld c,a",
        "    ld a,15",
        "    sub c",
        "    ld b,a",
        "    ld c,15",
        "AMY_FP5_TO_FRIENDLY_FIND_FRAC:",
        "    ld a,b",
        "    or a",
        "    jr z,AMY_FP5_TO_FRIENDLY_DONE_FRAC",
        "    ld a,(hl)",
        "    cp $30",
        "    jr nz,AMY_FP5_TO_FRIENDLY_STORE_FRAC",
        "    dec hl",
        "    dec c",
        "    dec b",
        "    jr AMY_FP5_TO_FRIENDLY_FIND_FRAC",
        "AMY_FP5_TO_FRIENDLY_STORE_FRAC:",
        "    ld a,c",
        `    ld (${fp5FriendlyLastFracName}),a`,
        "AMY_FP5_TO_FRIENDLY_DONE_FRAC:",
        "    pop hl",
        "    ld b,16",
        `    ld a,(${fp5FriendlyFirstIntName})`,
        "    or a",
        "    jr nz,AMY_FP5_TO_FRIENDLY_NONZERO",
        `    ld a,(${fp5FriendlyLastFracName})`,
        "    or a",
        "    jr nz,AMY_FP5_TO_FRIENDLY_NONZERO",
        "    ld a,$30",
        "    ld (de),a",
        "    inc de",
        "    dec b",
        "    jr AMY_FP5_TO_FRIENDLY_PAD",
        "AMY_FP5_TO_FRIENDLY_NONZERO:",
        "    ld a,(hl)",
        "    cp $2D",
        "    jr nz,AMY_FP5_TO_FRIENDLY_WRITE_INT",
        "    ld (de),a",
        "    inc de",
        "    dec b",
        "AMY_FP5_TO_FRIENDLY_WRITE_INT:",
        `    ld a,(${fp5FriendlyFirstIntName})`,
        "    or a",
        "    jr nz,AMY_FP5_TO_FRIENDLY_COPY_INT",
        "    ld a,$30",
        "    ld (de),a",
        "    inc de",
        "    dec b",
        "    jr AMY_FP5_TO_FRIENDLY_AFTER_INT",
        "AMY_FP5_TO_FRIENDLY_COPY_INT:",
        "    push hl",
        "    push bc",
        `    ld a,(${fp5FriendlyFirstIntName})`,
        "    ld c,a",
        "    ld b,0",
        "    add hl,bc",
        `    ld a,(${fp5FriendlyDotName})`,
        "    sub c",
        "    pop bc",
        "    ld c,a",
        "AMY_FP5_TO_FRIENDLY_COPY_INT_LOOP:",
        "    ld a,(hl)",
        "    ld (de),a",
        "    inc hl",
        "    inc de",
        "    dec b",
        "    dec c",
        "    jr nz,AMY_FP5_TO_FRIENDLY_COPY_INT_LOOP",
        "    pop hl",
        "AMY_FP5_TO_FRIENDLY_AFTER_INT:",
        `    ld a,(${fp5FriendlyLastFracName})`,
        "    or a",
        "    jr z,AMY_FP5_TO_FRIENDLY_PAD",
        "    ld a,$2E",
        "    ld (de),a",
        "    inc de",
        "    dec b",
        "    push hl",
        "    push bc",
        `    ld a,(${fp5FriendlyDotName})`,
        "    ld c,a",
        "    ld b,0",
        "    add hl,bc",
        "    inc hl",
        "    pop bc",
        `    ld a,(${fp5FriendlyDotName})`,
        "    ld c,a",
        `    ld a,(${fp5FriendlyLastFracName})`,
        "    sub c",
        "    ld c,a",
        "AMY_FP5_TO_FRIENDLY_COPY_FRAC_LOOP:",
        "    ld a,(hl)",
        "    ld (de),a",
        "    inc hl",
        "    inc de",
        "    dec b",
        "    dec c",
        "    jr nz,AMY_FP5_TO_FRIENDLY_COPY_FRAC_LOOP",
        "    pop hl",
        "AMY_FP5_TO_FRIENDLY_PAD:",
        "    ld a,b",
        "    or a",
        "    ret z",
        "    ld a,$20",
        "AMY_FP5_TO_FRIENDLY_PAD_LOOP:",
        "    ld (de),a",
        "    inc de",
        "    djnz AMY_FP5_TO_FRIENDLY_PAD_LOOP",
        "    ret"
      ].join("\n")
    : "";

  const textDataBlock = textData.length
    ? ["", "; --- Amy text literals ---", ...textData].join("\n")
    : "";
  const romDataBlock = romData.length
    ? ["", "; --- Amy ROM data ---", ...romData].join("\n")
    : "";

  const headerBlocks = [];
  if (declarations.length) headerBlocks.push(declarations.join("\n"));
  // Tells the link step to emit the Super Game Module RAM startup.
  if (ramLayout?.id === "colecovision-sgm") headerBlocks.push("AMY_SGM_RAM EQU 1");
  if (runtimeDeclarations.length) {
    const layoutLines = ["; --- Amy runtime RAM variables ---"];
    if (ramLayout) {
      layoutLines.push(`; User RAM window: ${formatHex16(ramLayout.userRamStart)}-${formatHex16(ramLayout.userRamEndExclusive - 1)}`);
      layoutLines.push(`AMY_RAM_BASE EQU ${formatHex16(ramLayout.userRamStart)}`);
      layoutLines.push(`AMY_RAM_LIMIT EQU ${formatHex16(ramLayout.userRamEndExclusive)}`);
      if (buildContext?.platform === "adam-native-program") {
        layoutLines.push(`AMY_RAM_USED_END EQU ${formatHex16(Math.max(ramLayout.userRamStart + 1, nextRamAddress))}`);
      }
    } else {
      layoutLines.push("AMY_RAM_BASE EQU $7100");
    }
    layoutLines.push(...runtimeDeclarations);
    headerBlocks.push(layoutLines.join("\n"));
  }

  if (state.currentProc === "Start") {
    emitCurrentProcReturnLinesIfNeeded();
  }

  function extractSourceMarkerPlan(lines) {
    const clean = [];
    const blocks = [];
    let current = null;
    for (const rawLine of lines) {
      const line = String(rawLine || "");
      const marker = line.match(/^\s*;\s*@amy-source-line\s+(\d+)\s*$/i);
      if (marker) {
        current = { sourceLine: Number(marker[1]), candidateIndexes: [] };
        blocks.push(current);
        continue;
      }
      clean.push(rawLine);
      if (current && line.trim() && !line.trimStart().startsWith(";") && !/^\s*[A-Za-z_][A-Za-z0-9_]*:\s*$/.test(line)) {
        current.candidateIndexes.push(clean.length - 1);
      }
    }
    return { clean, blocks };
  }

  function alignRetainedSourceLines(sourceLines, outputLines) {
    const outputPositions = new Map();
    for (let index = 0; index < outputLines.length; index += 1) {
      const line = String(outputLines[index] || "");
      if (!line.trim() || line.trimStart().startsWith(";")) continue;
      const positions = outputPositions.get(line) || [];
      positions.push(index);
      outputPositions.set(line, positions);
    }

    // Hunt-Szymanski LCS alignment avoids greedy jumps to a later duplicate
    // when a generated instruction was removed by a compiler transform.
    const nodes = [];
    const tails = [];
    const tailNodes = [];
    for (let sourceIndex = 0; sourceIndex < sourceLines.length; sourceIndex += 1) {
      const sourceLine = String(sourceLines[sourceIndex] || "");
      if (!sourceLine.trim() || sourceLine.trimStart().startsWith(";")) continue;
      const positions = outputPositions.get(sourceLine);
      if (!positions) continue;
      for (let positionIndex = positions.length - 1; positionIndex >= 0; positionIndex -= 1) {
        const outputIndex = positions[positionIndex];
        let low = 0;
        let high = tails.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (tails[middle] < outputIndex) low = middle + 1;
          else high = middle;
        }
        const nodeIndex = nodes.length;
        nodes.push({
          sourceIndex,
          outputIndex,
          previous: low > 0 ? tailNodes[low - 1] : -1
        });
        tails[low] = outputIndex;
        tailNodes[low] = nodeIndex;
      }
    }

    const aligned = new Map();
    let nodeIndex = tailNodes[tails.length - 1] ?? -1;
    while (nodeIndex >= 0) {
      const node = nodes[nodeIndex];
      aligned.set(node.sourceIndex, node.outputIndex);
      nodeIndex = node.previous;
    }
    return aligned;
  }

  function restoreSourceMarkers(lines, plan) {
    const { clean, blocks } = plan;
    if (!blocks.length) return lines;
    const aligned = alignRetainedSourceLines(clean, lines);
    const blockAddresses = blocks.map((block) => {
      let best;
      for (const candidateIndex of block.candidateIndexes) {
        const found = aligned.get(candidateIndex);
        if (found !== undefined && (best === undefined || found < best)) best = found;
      }
      return best;
    });
    const markersAt = new Map();
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
      const block = blocks[blockIndex];
      let best = blockAddresses[blockIndex];
      if (best === undefined && block.candidateIndexes.length === 0) {
        for (let next = blockIndex + 1; next < blocks.length; next += 1) {
          if (blockAddresses[next] === undefined) continue;
          best = blockAddresses[next];
          break;
        }
      }
      if (best === undefined) continue;
      const markers = markersAt.get(best) || [];
      markers.push(`; @amy-source-line ${block.sourceLine}`);
      markersAt.set(best, markers);
    }
    const restored = [];
    for (let index = 0; index < lines.length; index += 1) {
      restored.push(...(markersAt.get(index) || []), lines[index]);
    }
    return restored;
  }

  const sourceMarkerPlan = extractSourceMarkerPlan(body);

  function shieldUserAsmRegions(lines) {
    const protectedBlocks = [];
    const shielded = [];
    let block = null;
    for (const rawLine of lines) {
      const line = String(rawLine || "");
      if (block) {
        block.push(rawLine);
        if (/^AMY_OPTIMIZER_TIMING_END_USER_ASM_\d+:\s*$/i.test(line.trim())) {
          protectedBlocks.push(block);
          shielded.push(`AMY_COMPILER_PROTECTED_USER_ASM_${protectedBlocks.length - 1}:`);
          block = null;
        }
        continue;
      }
      if (/^AMY_OPTIMIZER_TIMING_BEGIN_USER_ASM_\d+:\s*$/i.test(line.trim())) {
        block = [rawLine];
        continue;
      }
      shielded.push(rawLine);
    }
    if (block) shielded.push(...block);
    return { shielded, protectedBlocks };
  }

  function restoreUserAsmRegions(lines, protectedBlocks) {
    const restored = [];
    for (const rawLine of lines) {
      const match = String(rawLine || "").trim().match(/^AMY_COMPILER_PROTECTED_USER_ASM_(\d+):$/i);
      if (!match) {
        restored.push(rawLine);
        continue;
      }
      restored.push(...(protectedBlocks[Number(match[1])] || [rawLine]));
    }
    return restored;
  }

  const userAsmPlan = shieldUserAsmRegions(sourceMarkerPlan.clean);

  function consolidateU8Formatters(lines) {
    const usesOne = lines.some((line) => /\bcall AMY_U8_TO_ASCII1_MOD\b/.test(String(line)));
    const usesTwo = lines.some((line) => /\bcall AMY_U8_TO_ASCII2_MOD\b/.test(String(line)));
    const usesThree = lines.some((line) => /\bcall AMY_U8_TO_ASCII3\b/.test(String(line)));
    if (!usesThree && !(usesOne && usesTwo)) return lines;
    const result = [...lines];
    for (let index = 0; index < result.length; index += 1) {
      const call = String(result[index]);
      const offset = /\bcall AMY_U8_TO_ASCII1_MOD\b/.test(call)
        ? 2
        : (/\bcall AMY_U8_TO_ASCII2_MOD\b/.test(call) ? 1 : 0);
      if (!offset) continue;
      if (String(result[index - 1] || "").trim() !== `ld de,AMY_BUFFER32+${offset}`) continue;
      result[index - 1] = "    ld de,AMY_BUFFER32";
      result[index] = "    call AMY_U8_TO_ASCII3";
    }
    return result;
  }

  const preInlineBody = simplifyStartTailForeverGoto(
    removeDeadReturnsAfterJumps(
      optimizeRedundantImmediateLoads(
        optimizeSequentialAbsoluteByteStores(
          optimizeUnsignedCompareElseIfTails(
            optimizeFactoredHlBranchTails(
              optimizePutFrameSharedCoordinateIndex(
                optimizeRepeatedArrayReadComparisons(
                  optimizeSharedAdjacentArrayIndex(
                    optimizeSharedRecordPutCharLoads(
                      optimizeTransientDrawCoordinateTemps(optimizeRepeatedBitTestLoads(consolidateU8Formatters(userAsmPlan.shielded)))
                    )
                  )
                )
              )
            )
          )
        )
      )
    ),
    { preserveStartSink: hasExternalAsmInclude }
  );
  // External ASM includes can legally call AMY_UPROC_* labels. The compiler
  // cannot see those references before assembly-time include expansion, so
  // user-procedure inlining must stay off to preserve exported labels.
  // Let procedure analysis see calls made by user ASM, while refusing to inline
  // routines that themselves contain an opaque ASM region. Shield the regions
  // again before later generated-code transforms inspect individual lines.
  const restoredPreInlineBody = restoreUserAsmRegions(preInlineBody, userAsmPlan.protectedBlocks);
  const generatedBody = hasExternalAsmInclude || buildContext?.singleSourceBankedModule
    ? restoredPreInlineBody
    : inlineSingleCallUserProcedures(restoredPreInlineBody);
  const generatedUserAsmPlan = shieldUserAsmRegions(generatedBody);
  const runtimeInitCallIndexes = [];
  for (let index = 0; index < generatedUserAsmPlan.shielded.length; index += 1) {
    if (/^\s*call\s+AMY_INIT_RAM\s*$/i.test(String(generatedUserAsmPlan.shielded[index] || ""))) {
      runtimeInitCallIndexes.push(index);
    }
  }
  const inlineGeneratedRuntimeInit = effectiveHasRuntimeInit &&
    !hasExternalAsmInclude &&
    runtimeInitCallIndexes.length === 1;
  const generatedBodyWithInit = inlineGeneratedRuntimeInit
    ? [
        ...generatedUserAsmPlan.shielded.slice(0, runtimeInitCallIndexes[0]),
        ...runtimeInitLines,
        ...runtimeInit,
        ...generatedUserAsmPlan.shielded.slice(runtimeInitCallIndexes[0] + 1)
      ]
    : generatedUserAsmPlan.shielded;
  const reachableBody = removeUnreachableAfterTerminators(generatedBodyWithInit);
  // Run memory-load tracking once, after control-flow rewrites. Reapplying it
  // to its own output can discard the load that originally invalidated A.
  const bodyBeforeMemoryLoads = coalesceAdjacentVramUploadGuards(
      optimizeGeneratedControlFlow(
        optimizeGeneratedTailCalls(
          optimizeGeneratedDecAndBranch(
            reachableBody
          )
        )
      )
    );
  const optimizedGeneratedBody = optimizeGeneratedMemoryLoads(
    bodyBeforeMemoryLoads,
    hasExternalAsmInclude || /(^|\n)\s*asm(?:\s+relax)?\s*\{/i.test(String(activeSourceText || ""))
      ? null
      : inferGeneratedUserRoutineClobbers(bodyBeforeMemoryLoads)
  );
  const optimizedBody = restoreUserAsmRegions(optimizedGeneratedBody, generatedUserAsmPlan.protectedBlocks);
  const needsFrameCounter = optimizedBody.some((line) => /\bAMY_FRAME_COUNTER\b/.test(String(line || "")));
  const needsMode2ThirdsHelper = optimizedBody.some((line) => /\bAMY_DEFINE_MODE2_THIRDS\b/.test(String(line || "")));
  const mode2ThirdsHelperBlock = needsMode2ThirdsHelper ? [
    "AMY_DEFINE_MODE2_THIRDS:",
    "    ld a,3",
    "AMY_DEFINE_MODE2_THIRDS_LOOP:",
    "    push af",
    "    push bc",
    "    push de",
    "    push hl",
    "    call AMY_COPY_BYTES_TO_VRAM",
    "    pop hl",
    "    pop de",
    "    pop bc",
    "    ld a,d",
    "    add a,8",
    "    ld d,a",
    "    pop af",
    "    dec a",
    "    jr nz,AMY_DEFINE_MODE2_THIRDS_LOOP",
    "    ret"
  ].join("\n") : "";
  const needsMode2ColorFillHelper = optimizedBody.some((line) => /\bAMY_FILL_MODE2_COLOR_THIRDS\b/.test(String(line || "")));
  const mode2ColorFillHelperBlock = needsMode2ColorFillHelper ? [
    "AMY_FILL_MODE2_COLOR_THIRDS:",
    "    ld c,3",
    "AMY_FILL_MODE2_COLOR_THIRDS_LOOP:",
    "    push bc",
    "    push hl",
    "    push de",
    "    push af",
    "    call FILL_VRAM",
    "    pop af",
    "    pop de",
    "    pop hl",
    "    push af",
    "    ld a,h",
    "    add a,8",
    "    ld h,a",
    "    pop af",
    "    pop bc",
    "    dec c",
    "    jr nz,AMY_FILL_MODE2_COLOR_THIRDS_LOOP",
    "    ret"
  ].join("\n") : "";
  const mappedOptimizedBody = restoreSourceMarkers(optimizedBody, sourceMarkerPlan);
  const runtimeMarkers = needsFrameCounter
    ? ["; AMY runtime requirement: AMY_FRAME_COUNTER"]
    : [];
  const emittedInitRoutine = inlineGeneratedRuntimeInit
    ? (runtimeInitData.length
        ? ["; --- Amy runtime RAM init data ---", ...runtimeInitData].join("\n")
        : "")
    : initRoutine;
  const poolAnchor = /^\s*AMY_ROM_DATA_HERE:\s*$/i;
  const poolAnchors = mappedOptimizedBody.filter(line => poolAnchor.test(line));
  if (poolAnchors.length > 1) throw new Error("AMY_ROM_DATA_HERE may appear only once.");
  const placementHint = poolAnchors.length
    ? "AMY_ROM_DATA_HERE must be in the ColecoVision fixed window"
    : "--fixed-rom-data: Amy ROM data pool must fit within $8000-$BFFF; place AMY_ROM_DATA_HERE: in the fixed window";
  const overflowMessage = "Amy ROM data pool exceeds the fixed window ending at $BFFF"
    + (poolAnchors.length ? "" : ". " + placementHint);
  const pool = [
    "AMY_ROM_DATA_POOL_START:",
    textDataBlock,
    romDataBlock,
    '    ASSERT AMY_ROM_DATA_POOL_START >= $8000, "' + placementHint + '"',
    '    ASSERT AMY_ROM_DATA_POOL_START < $C000, "' + placementHint + '"',
    '    ASSERT $ <= $C000, "' + overflowMessage + '"'
  ].filter(Boolean).join("\n\n");
  const bodyWithPool = poolAnchors.length
    ? mappedOptimizedBody.map(line => poolAnchor.test(line) ? [line, pool].filter(Boolean).join("\n") : line)
    : mappedOptimizedBody;
  const trailingPool = poolAnchors.length ? [] : buildContext?.requireFixedRomData && (textDataBlock || romDataBlock) ? [pool] : [textDataBlock, romDataBlock];
  // Place explicit fixed tables before any origins in the user program.
  const fixedDataBlock = fixedRomData.length ? [
    "; --- Amy fixed ROM data ---",
    '    ASSERT $ >= $8000, "Amy fixed data must start at or above $8000"',
    "    jp AMY_FIXED_DATA_END",
    ...fixedRomData,
    '    ASSERT $ <= $C000, "Amy fixed data exceeds the fixed window ending at $BFFF"',
    "AMY_FIXED_DATA_END:"
  ].join("\n") : "";
  const asmBody = [headerBlocks.join("\n\n"), runtimeMarkers.join("\n"), fixedDataBlock, bodyWithPool.join("\n"), emittedInitRoutine, mode2ThirdsHelperBlock, mode2ColorFillHelperBlock, numericHelperBlock, numericDefaultWidthHelperBlock, numericCompactHelperBlock, fp5FriendlyHelperBlock, ...trailingPool].filter(Boolean).join("\n\n");
  const stackHeadroomBytes = ramLayout?.stackTop != null
    ? Math.max(0, ramLayout.stackTop - (ramLayout.stackFloor ?? nextRamAddress))
    : null;
  const recommendedStackReserveBytes = ramLayout?.recommendedStackReserveBytes || 0;
  if (stackHeadroomBytes != null && recommendedStackReserveBytes > 0 && stackHeadroomBytes < recommendedStackReserveBytes) {
    const measuredTypicalStackBytes = 40;
    const dangerStart = Math.max(ramLayout.userRamStart || 0, ramLayout.stackTop - measuredTypicalStackBytes);
    const addressedVariables = [...runtimeVars.entries()]
      .filter(([, info]) => Number.isInteger(info?.address) && info.address < nextRamAddress)
      .sort((left, right) => left[1].address - right[1].address);
    const distinctAddresses = [...new Set(addressedVariables.map(([, info]) => info.address))];
    const riskyNames = addressedVariables
      .filter(([, info]) => {
        const addressIndex = distinctAddresses.indexOf(info.address);
        const endAddress = distinctAddresses[addressIndex + 1] ?? nextRamAddress;
        return endAddress > dangerStart;
      })
      .map(([name]) => name)
      .filter((name, index, names) => names.indexOf(name) === index);
    const visibleRiskNames = riskyNames.slice(-8);
    const riskSuffix = visibleRiskNames.length
      ? ` A 40-byte stack would overlap: ${visibleRiskNames.join(", ")}${riskyNames.length > visibleRiskNames.length ? ` (and ${riskyNames.length - visibleRiskNames.length} more)` : ""}.`
      : "";
    compilerWarnings.push(`Only ${stackHeadroomBytes} byte(s) remain below the initial OS7 stack pointer; ${recommendedStackReserveBytes} are recommended. Measured OS7 games commonly reached 36-38 bytes. This is an advisory budget, not a guaranteed maximum stack depth.${riskSuffix}`);
  }
  const summaryLog = `Amy transpiler generated ${declarations.length} constant(s), ${runtimeVars.size} RAM variable(s), ${body.length} ASM lines and ${assets.length} asset block(s).`;
  const warningLog = Array.isArray(compilerWarnings) && compilerWarnings.length
    ? `\n\nWarnings:\n${compilerWarnings.map((warning) => `- ${warning}`).join("\n")}`
    : "";
  const noteLog = Array.isArray(compilerNotes) && compilerNotes.length
    ? `\n\nNotes:\n${compilerNotes.map((note) => `- ${note}`).join("\n")}`
    : "";

  const normalizedOverlayLayouts = Array.isArray(overlayLayouts) ? overlayLayouts : [];
  const overlayPhysicalBytes = normalizedOverlayLayouts.reduce((sum, overlay) => sum + overlay.reservedBytes, 0);
  const overlayLogicalBytes = normalizedOverlayLayouts.reduce((sum, overlay) => sum + overlay.logicalBytes, 0);
  const overlaySavedBytes = normalizedOverlayLayouts.reduce((sum, overlay) => sum + overlay.savedBytes, 0);
  const totalPhysicalBytes = Math.max(0, nextRamAddress - (ramLayout?.userRamStart ?? 0x7100));
  const totalCapacityBytes = Math.max(0, (ramLayout?.userRamEndExclusive ?? 0x7400) - (ramLayout?.userRamStart ?? 0x7100));

  return {
    ok: true,
    asmBody,
    assets,
    warnings: Array.isArray(compilerWarnings) ? [...compilerWarnings] : [],
    ...(Array.isArray(compilerNotes) && compilerNotes.length ? { notes: [...compilerNotes] } : {}),
    metadata: {
      cartridge: cartridgeMeta,
      activeSourceText,
      ...(megaCartRomSizeKb != null ? {
        megaCart: {
          romSizeKb: megaCartRomSizeKb,
          bankSizeKb: 16,
          selectedLogicalBanks: [...megaCartSelectedBanks].sort((a, b) => a - b),
          imports: (megaCartImports || []).map((entry) => ({ ...entry })),
          currentBankLabel: megaCartCurrentBankLabel || null
        }
      } : {}),
      onFrameHook,
      ...(machineRuntime ? { machineRuntime } : {}),
      amyTimers: amyTimers ? [...amyTimers.values()] : [],
      ...(normalizedOverlayLayouts.length
        ? { ramOverlays: normalizedOverlayLayouts.map((overlay) => ({ ...overlay })) }
        : {}),
      needsFrameCounter,
      ...(buildContext?.capabilities?.includes("fujinet-cartridge") ? { fujinetCartridgeImage: true } : {})
    },
    ramUsage: {
      usedBytes: totalPhysicalBytes,
      capacityBytes: totalCapacityBytes,
      freeBytes: Math.max(0, totalCapacityBytes - totalPhysicalBytes),
      stackHeadroomBytes,
      recommendedStackReserveBytes,
      ...(normalizedOverlayLayouts.length ? {
        permanentBytes: totalPhysicalBytes - overlayPhysicalBytes,
        logicalBytes: totalPhysicalBytes - overlayPhysicalBytes + overlayLogicalBytes,
        overlayPhysicalBytes,
        overlayLogicalBytes,
        overlaySavedBytes,
        overlays: normalizedOverlayLayouts.map((overlay) => ({ ...overlay }))
      } : {}),
      variableCount: runtimeVars.size,
      booleanPackCount: boolPackCount,
      staticAbi: staticAbiRamUsage || {
        routineCount: 0,
        parameterBytes: 0,
        localBytes: 0,
        totalBytes: 0
      }
    },
    log: `${summaryLog}${warningLog}${noteLog}`
  };
}






