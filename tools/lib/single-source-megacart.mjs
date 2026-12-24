const annotation = /^sub\s+([A-Za-z_][\w]*)(?:\s*\(\s*\))?\s+in\s+bank\s+(\d+)\s*:\s*$/i;
const annotationPrefix = /^sub\b[^:]*\bin\s+bank\b/i;
const conditionalStart = /^(?:#?ifn?def\b|if\s+(?:not\s+)?defined?\b)/i;
const conditionalEnd = /^(?:#endif|end\s+(?:ifn?def|defined))$/i;

export function splitSingleSourceMegaCart(source, { sizeKb, stripComment }) {
  if (!/^\s*sub\b[^:\r\n]*\bin\s+bank\b/im.test(source)) return null;
  const fixed = source.split(/\r?\n/);
  const banks = new Map();
  const exports = new Set();
  let routine = null;
  let inlineAsm = false;
  let conditionalDepth = 0;
  const fail = (index, message) => { throw new Error(`Amy line ${index + 1}: ${message}`); };

  for (let index = 0; index < fixed.length; index += 1) {
    const raw = fixed[index];
    const code = stripComment(raw).trim();
    if (!inlineAsm && /^asm(?:\s+relax)?\s*\{$/i.test(code)) inlineAsm = true;
    if (!inlineAsm && conditionalStart.test(code)) conditionalDepth += 1;
    if (!inlineAsm && conditionalEnd.test(code)) conditionalDepth = Math.max(0, conditionalDepth - 1);

    if (routine) {
      if (!inlineAsm && /^(?:sub|function)\b/i.test(code)) fail(index, "End the banked sub before declaring another routine.");
      if (!inlineAsm && (conditionalStart.test(code) || /(?:^|\bthen\s+)(?:bank\s+(?:rom|select)|call\s+bank)\b|^#?define\s+\w+$/i.test(code))) {
        fail(index, "A banked sub cannot change banks or contain compile-time directives.");
      }
      routine.bank.lines[index] = raw;
      fixed[index] = "";
      if (!inlineAsm && /^end\s+sub$/i.test(code)) routine = null;
    } else if (!inlineAsm && annotationPrefix.test(code)) {
      const declaration = code.match(annotation);
      if (!declaration) fail(index, "Use 'sub Name in bank N:' for a parameterless banked sub.");
      if (conditionalDepth) fail(index, "Declare banked subs outside compile-time conditionals.");
      if (!sizeKb) fail(index, "A banked sub requires BANK ROM or a MegaCart target.");
      const [, name, bankNumber] = declaration;
      const logicalBank = Number(bankNumber);
      const lastBank = sizeKb / 16 - 1;
      if (logicalBank < 1 || logicalBank > lastBank) fail(index, `Bank must be from 1 through ${lastBank}.`);
      if (exports.has(name.toLowerCase())) fail(index, `Banked sub '${name}' is already declared.`);
      exports.add(name.toLowerCase());
      if (!banks.has(logicalBank)) banks.set(logicalBank, { logicalBank, lines: Array(fixed.length).fill(""), exports: [] });
      const bank = banks.get(logicalBank);
      bank.exports.push(name);
      bank.lines[index] = `sub ${name}:`;
      fixed[index] = "";
      routine = { bank, index, name };
    }
    if (inlineAsm && code === "}") inlineAsm = false;
  }
  if (routine) fail(routine.index, `Banked sub '${routine.name}' is missing END SUB.`);
  if (!banks.size) return null;

  // Compile ordinary calls through fixed wrappers. Calls within a bank resolve
  // directly to the original routines in that bank's module.
  const wrappers = [...banks.values()].flatMap(({ logicalBank, exports }) => exports.map((name) =>
    `sub ${name}:\n  call bank ${logicalBank}, ${name}\nend sub`));
  const hasRomDeclaration = fixed.some((line) => /^bank\s+rom\b/i.test(stripComment(line).trim()));
  return {
    fixedSource: [...fixed, ...wrappers].join("\n"),
    defaultRomSizeKb: hasRomDeclaration ? null : sizeKb,
    banks: [...banks.values()].map(({ logicalBank, lines, exports }) => ({ logicalBank, source: lines.join("\n"), exports }))
  };
}
