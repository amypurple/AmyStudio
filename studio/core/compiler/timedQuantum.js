// ColecoVision instruction costs include one wait state per opcode fetch.
// The immediate PSG write includes the additional 32-cycle READY stall.
const byte = "(?:a|b|c|d|e|h|l)";
const half = "(?:ixh|ixl|iyh|iyl)";
const word = "(?:bc|de|hl|sp)";
const index = "(?:ix|iy)";
const indexed = "\\(i[xy][+-][^(),]+\\)";
const imm = "[^(), ]+";
const abs = "\\([^(),]+\\)";
const matchers = [
  ["nop|exx|ex de,hl|cpl|rlca|rrca|rla|rra|scf|ccf", 5],
  ["neg", 10],
  [`ld ${byte},${byte}`, 5],
  [`ld ${byte},\\(hl\\)|ld \\(hl\\),${byte}|ld a,\\((?:bc|de)\\)|ld \\((?:bc|de)\\),a`, 8],
  [`ld ${byte},${half}|ld ${half},${byte}`, 10],
  [`ld ${byte},${indexed}|ld ${indexed},${byte}`, 21],
  [`ld ${indexed},${imm}`, 21],
  [`ld \\(hl\\),${imm}`, 11],
  [`ld a,${abs}|ld ${abs},a`, 14],
  [`ld hl,${abs}|ld ${abs},hl`, 17],
  [`ld (?:bc|de|sp|ix|iy),${abs}|ld ${abs},(?:bc|de|sp|ix|iy)`, 22],
  [`ld ${half},${imm}`, 13],
  [`ld ${index},${imm}`, 16],
  ["ld sp,hl", 7],
  ["ld sp,ix", 12],
  [`ld ${word},${imm}`, 11],
  [`ld ${byte},${imm}`, 8],
  [`(?:add|adc|sub|sbc|and|or|xor|cp) (?:a,)?${byte}`, 5],
  ["(?:add|adc|sub|sbc|and|or|xor|cp) (?:a,)?\\(hl\\)", 8],
  [`(?:add|adc|sub|sbc|and|or|xor|cp) (?:a,)?${half}`, 10],
  [`(?:add|adc|sub|sbc|and|or|xor|cp) (?:a,)?${indexed}`, 21],
  [`add hl,${word}`, 12],
  [`(?:adc|sbc) hl,${word}`, 17],
  [`add ${index},(?:bc|de|ix|iy|sp)`, 17],
  [`(?:inc|dec) ${byte}`, 5],
  [`(?:inc|dec) ${half}`, 10],
  ["(?:inc|dec) \\(hl\\)", 12],
  [`(?:inc|dec) ${word}`, 7],
  [`(?:inc|dec) ${index}`, 12],
  [`(?:inc|dec) ${indexed}`, 25],
  [`(?:rlc|rrc|rl|rr|sla|sra|srl) ${byte}`, 10],
  [`(?:bit|set|res) [0-7],${byte}`, 10],
  ["bit [0-7],\\(hl\\)", 14],
  ["(?:set|res) [0-7],\\(hl\\)", 17],
  ["push (?:af|bc|de|hl)", 12],
  ["pop (?:af|bc|de|hl)", 11],
  [`push ${index}`, 17],
  [`pop ${index}`, 16],
  ["out \\(\\$[ef][0-9a-f]\\),a", 44],
  ["out \\(\\$[89abcd][0-9a-f]\\),a|in a,\\(\\$[0-9a-f]{2}\\)", 12],
  [`(?:add|adc|sub|sbc|and|or|xor|cp) (?:a,)?${imm}`, 8]
].map(([pattern, cost]) => [new RegExp(`^(?:${pattern})$`), cost]);

function instruction(text) {
  const code = text.toLowerCase().trim().replace(/\s+/g, " ").replace(/ *, */g, ",");
  const branch = /^(jp|jr) (?:(nz|z|nc|c|po|pe|p|m),)?([a-z_][\w]*|\$\+[23])$/.exec(code);
  if (branch) {
    const [, op, condition, target] = branch;
    // The assembler may widen a symbolic JR after addresses are resolved.
    // Internal control flow uses JP, whose cost is the same on both paths.
    if (op === "jr" && target !== "$+2") return null;
    if (target.startsWith("$") && (condition || target !== (op === "jr" ? "$+2" : "$+3"))) return null;
    const taken = op === "jp" ? 11 : 13;
    const fall = condition ? 11 : null;
    return { target, taken, fall, cost: taken, readsFlags: Boolean(condition && !/^(?:c|nc)$/.test(condition)) };
  }
  if (code === "ret") return { cost: 11, exit: true };
  const cost = matchers.find(([pattern]) => pattern.test(code))?.[1];
  if (!cost || /\biyl\b/.test(code) ||
    /^(?:ld iy,|inc iy$|dec iy$|pop iy$|add iy,|ld a,(?:i|r)$|ld sp,iy$)/.test(code)) return null;
  const readsFlags = code === "push af";
  const writesFlags = /^(?:adc|sbc|add|sub|and|or|xor|cp|rlc|rrc|rl|rr|sla|sra|srl|bit|neg|pop af)\b/.test(code)
    && !/^add (?:hl|ix|iy),/.test(code)
    || /^(?:inc|dec) (?:a|b|c|d|e|h|l|ixh|ixl|iyh|\(.+\))$/.test(code);
  return { cost, readsFlags, writesFlags };
}

function padding(cycles) {
  const pads = new Array(cycles + 1).fill(null);
  pads[0] = [];
  for (let n = 1; n <= cycles; n += 1) {
    for (const [cost, asm] of [[13, "jr $+2"], [11, "jp $+3"], [5, "nop"]]) {
      if (n >= cost && pads[n - cost] !== null) {
        pads[n] = [...pads[n - cost], asm];
        break;
      }
    }
  }
  return pads[cycles];
}

function compileBlock(lines, start, end, budget, emitter, stripComment) {
  const nodes = [];
  const labels = new Map();
  const fail = (line, message) => { throw new Error(`Line ${line + 1}: timed asm quantum: ${message}`); };
  for (let line = start + 1; line < end; line += 1) {
    const code = stripComment(lines[line]).split(";", 1)[0].trim();
    if (!code) continue;
    const label = /^([a-z_][\w]*):$/i.exec(code)?.[1];
    if (label) {
      const key = label.toLowerCase();
      if (labels.has(key)) fail(line, "duplicate label " + label);
      labels.set(key, nodes.length);
    }
    const slot = /^\.quantum$/i.test(code);
    const op = label || slot ? { cost: 0 } : instruction(code);
    if (!op) fail(line, "cannot prove the timing or register effects of '" + code + "'.");
    nodes.push({ ...op, code, line, slot });
  }
  nodes.push({ line: end, close: true, cost: 0 });
  const work = [[0, 0, false]];
  const reached = new Map();
  const expansions = new Map();
  for (let cursor = 0; cursor < work.length; cursor += 1) {
    const [i, phase, dirtyFlags] = work[cursor];
    const node = nodes[i];
    const known = reached.get(i);
    if (known && known.phase !== phase) fail(node.line, `control-flow paths arrive at ${phase} and ${known.phase} T-states.`);
    if (known && (known.dirtyFlags || !dirtyFlags)) continue;
    reached.set(i, { phase, dirtyFlags });
    if (node.readsFlags && dirtyFlags) fail(node.line, "flags from before a sample slot cannot be used here.");
    if (node.close || node.slot) {
      if (node.slot || phase) {
        const pad = padding(budget - phase);
        if (!pad) fail(node.line, `cannot pad exactly from ${phase} to ${budget} T-states.`);
        expansions.set(node.line, [
          `; quantum ${phase} + ${budget - phase} pad = ${budget} T-states, sample slot +21 when not due`,
          ...pad, "dec iyl", "call z," + emitter
        ]);
      }
      if (!node.close) work.push([i + 1, 0, true]);
      continue;
    }
    const enqueue = (destination, cycles) => {
      if (phase + cycles > budget) fail(node.line, `work exceeds the ${budget}-T-state budget. Insert a .quantum before this instruction.`);
      work.push([destination, phase + cycles, dirtyFlags && !node.writesFlags]);
    };
    if (node.exit) {
      if (phase + node.cost > budget) fail(node.line, "return exceeds the quantum budget.");
    } else if (node.target && !node.target.startsWith("$")) {
      const destination = labels.get(node.target);
      if (destination === undefined) fail(node.line, "jump target must be a label in the same timed block.");
      enqueue(destination, node.taken);
      if (node.fall !== null) enqueue(i + 1, node.fall);
    } else {
      enqueue(i + 1, node.cost);
    }
  }
  for (const [i, node] of nodes.entries()) {
    if (node.close) continue;
    if (!reached.has(i)) fail(node.line, "unreachable instruction or label inside the timed block.");
    if (!node.slot) lines[node.line] += ` ; quantum ${reached.get(i).phase} T-states before this line`;
  }
  lines[start] = "asm {";
  return expansions;
}

export function lowerTimedQuanta(source, stripComment) {
  const slots = new Map();
  if (!source.some((line) => /^\s*timed\s+asm\b/i.test(line))) return { lines: source, slots };
  const lines = source.slice();
  let normalAsm = false;
  for (let i = 0; i < lines.length; i += 1) {
    const text = stripComment(lines[i]).trim();
    if (normalAsm) {
      if (text === "}") normalAsm = false;
      continue;
    }
    if (/^asm(?:\s+relax)?\s*\{$/i.test(text)) {
      normalAsm = true;
      continue;
    }
    if (!/^timed\s+asm\b/i.test(text)) continue;
    const header = /^timed\s+asm\s+quantum\s+(\d+)(?:\s+using\s+([a-z_]\w*))?\s*\{$/i.exec(text);
    const budget = Number(header?.[1]);
    if (!header || budget < 5 || budget > 255) {
      throw new Error(`Line ${i + 1}: Use timed asm quantum N { with a budget of 5..255 T-states.`);
    }
    let end = i + 1;
    while (end < lines.length && stripComment(lines[end]).trim() !== "}") end += 1;
    if (end === lines.length) throw new Error(`Line ${i + 1}: Unclosed timed asm quantum block.`);
    for (const [line, expansion] of compileBlock(lines, i, end, budget, header[2] || "Emit", stripComment)) {
      slots.set(line + 1, expansion);
      lines[line] = (line === end ? "}" : "nop") + " ' @amy-quantum-slot " + (line + 1);
    }
    i = end;
  }
  return { lines, slots };
}
