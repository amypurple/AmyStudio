// Machine-level ("pro floor") forms: the programmer takes over work that the
// generated frame handler and the cartridge start-up otherwise do.
//
// Everything here is opt-in. A source that uses none of these forms produces
// the same bytes as before; scanMachineDeclarations() then returns `active:
// false` and no caller changes its output.

const REGISTER_PAIRS = ["af", "bc", "de", "hl", "ix", "iy", "alt"];
const STARTUP_PARTS = ["interrupts", "sound", "video", "ram"];

const IDENT = "[A-Za-z_][A-Za-z0-9_]*";
const RAW_NMI_RE = new RegExp(`^on\\s+nmi\\s+(${IDENT})\\s+raw$`, "i");
const HOOK_SAVING_RE = new RegExp(`^on\\s+vblank\\s+(${IDENT})\\s+saving\\s+(.+)$`, "i");
const CONTROLLERS_RE = /^controllers\s+(manual|automatic)$/i;
const STARTUP_RE = /^startup\s+(minimal|skip\s+(.+))$/i;
const POLL_RE = /^poll\s+controllers$/i;
const SERVICE_RE = /^service\s+(vblank|sound)$/i;
// `raw vdp register N = V` is the same form as `vdp register N = V direct` (the raw family's
// spelling of "exactly the two port writes"). In the main pass the word `raw` has already been
// taken off by the raw marker pass and arrives as `forceDirect`; the optional prefix here is for
// the scans that read the source text as written.
const VDP_REGISTER_RE = /^(?:raw\s+)?vdp\s+register\s+(.+?)\s*=\s*(.+?)(\s+direct)?$/i;
const READ_STATUS_RE = /^poll\s+vdp\s+status(?:\s+into\s+(.+))?$/i;

export const MACHINE_STATEMENT_GATE = /^(?:poll\s+controllers|service\s+(?:vblank|sound)|(?:raw\s+)?vdp\s+register\b|poll\s+vdp\s+status\b)/i;
export const MACHINE_DECLARATION_GATE = /^(?:on\s+nmi\b|on\s+vblank\s+[A-Za-z_][A-Za-z0-9_]*\s+saving\b|controllers\s+(?:manual|automatic)$|startup\s+(?:minimal|skip\b))/i;

function stripComment(rawLine) {
  let inString = false;
  const text = String(rawLine || "");
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '"') inString = !inString;
    else if (ch === "'" && !inString) return text.slice(0, index);
  }
  return text;
}

// Amy source lines outside asm { } blocks, comments removed, with each
// statement that follows `then` / `else` on its own entry.
export function machineCodeStatements(sourceText) {
  const out = [];
  let inAsm = false;
  String(sourceText || "").split(/\r?\n/).forEach((rawLine, index) => {
    const trimmedRaw = rawLine.trim();
    if (!inAsm && /^(?:timed\s+)?asm(?:\s+relax)?\b[^{]*\{\s*$/i.test(trimmedRaw)) { inAsm = true; return; }
    if (inAsm) { if (trimmedRaw === "}") inAsm = false; return; }
    const text = stripComment(rawLine).trim();
    if (!text) return;
    out.push({ text, line: index + 1, top: true });
    const withoutStrings = text.replace(/"(?:[^"]|"")*"/g, '""');
    for (const match of withoutStrings.matchAll(/\b(?:then|else)\s+(\S.*?)(?=\s+else\b|$)/gi)) {
      out.push({ text: match[1].trim(), line: index + 1, top: false });
    }
  });
  return out;
}

export function parseSavingList(text) {
  const names = String(text || "").split(/\s*,\s*|\s+/).map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (!names.length) return { ok: false, log: "the saving list is empty; write at least 'saving af'" };
  const seen = new Set();
  for (const name of names) {
    if (!REGISTER_PAIRS.includes(name)) {
      return { ok: false, log: `unknown register '${name}' in the saving list; use af, bc, de, hl, ix, iy or alt (alt = AF', BC', DE', HL')` };
    }
    if (seen.has(name)) return { ok: false, log: `register '${name}' is listed twice in the saving list` };
    seen.add(name);
  }
  seen.add("af");
  return { ok: true, registers: REGISTER_PAIRS.filter((name) => seen.has(name)) };
}

export function parseStartupSkip(text) {
  const names = String(text || "").split(/\s*,\s*|\s+/).map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (!names.length) return { ok: false, log: "startup skip needs a list: interrupts, sound, video, ram" };
  for (const name of names) {
    if (!STARTUP_PARTS.includes(name)) {
      return { ok: false, log: `unknown start-up step '${name}'; the steps that can be skipped are interrupts, sound, video and ram` };
    }
  }
  return { ok: true, parts: STARTUP_PARTS.filter((name) => names.includes(name)) };
}

// One pass over the source, before code generation: the start-up sequence is
// emitted when the first executable statement is met, so it must already know.
// Malformed declarations are reported later by handleMachineDeclaration(), on
// the line where they stand.
export function scanMachineDeclarations(sourceText) {
  const result = {
    active: false,
    rawNmi: null,
    hookSaving: null,
    controllersManual: false,
    startupSkip: [],
    usesPollControllers: false,
    usesServiceVblank: false,
    usesServiceSound: false,
    usesReadVdpStatus: false,
    usesVdpRegister: false,
    setsNmiFlagInAsm: /\bNMI_FLAG\b/.test(String(sourceText || "")),
    // An owned handler can only honour the VDP guard marker if the source reads
    // it somewhere: by address ($701F) or through the pending cell. Code brought
    // in with 'include asm' is not visible here, so it counts as a possible reader.
    mentionsVdpGuardMarker: /701F\b|\bVDP_GUARD_PENDING\b/i.test(String(sourceText || ""))
      || /^\s*include\s+asm\b/im.test(String(sourceText || "")),
    // Hand-written code that could turn the VDP interrupt on behind the compiler's back.
    asmMayEnableNmi: /\b(?:WRITE_REGISTER|AMY_SCREEN_ON_NMI|AMY_ENABLE_NMI|AMY_VRAM_END|VDP_CTRL_PORT|VDP_R1_SHADOW)\b|\$(?:BF|73C4|1FD9)\b|\b0BFh\b|^\s*(?:call|include)\s+asm\b/im.test(String(sourceText || ""))
  };
  for (const { text, line, top } of machineCodeStatements(sourceText)) {
    if (POLL_RE.test(text)) result.usesPollControllers = true;
    else if (SERVICE_RE.test(text)) {
      if (/vblank$/i.test(text)) result.usesServiceVblank = true;
      else result.usesServiceSound = true;
    } else if (READ_STATUS_RE.test(text)) result.usesReadVdpStatus = true;
    else if (VDP_REGISTER_RE.test(text)) result.usesVdpRegister = true;
    if (!top) continue;
    const raw = text.match(RAW_NMI_RE);
    if (raw && !result.rawNmi) result.rawNmi = { name: raw[1], line };
    const saving = text.match(HOOK_SAVING_RE);
    if (saving && !result.hookSaving) {
      const parsed = parseSavingList(saving[2]);
      if (parsed.ok) result.hookSaving = { name: saving[1], registers: parsed.registers, line };
    }
    const controllers = text.match(CONTROLLERS_RE);
    if (controllers) result.controllersManual = controllers[1].toLowerCase() === "manual";
    const startup = text.match(STARTUP_RE);
    if (startup) {
      const parsed = /^minimal$/i.test(startup[1]) ? { ok: true, parts: [...STARTUP_PARTS] } : parseStartupSkip(startup[2]);
      if (parsed.ok) result.startupSkip = [...new Set([...result.startupSkip, ...parsed.parts])];
    }
  }
  result.active = Boolean(result.rawNmi || result.hookSaving || result.controllersManual || result.startupSkip.length
    || result.usesPollControllers || result.usesServiceVblank || result.usesServiceSound);
  return result;
}

export function sourceDeclaresFrameHook(codeText) {
  return /^\s*on\s+(?:vblank|frame)\s+[A-Za-z_][A-Za-z0-9_]*(?:\s+saving\s+[A-Za-z, \t]+?)?\s*(?:'.*)?$/im.test(String(codeText || ""));
}

export function sourceDeclaresRawNmi(codeText) {
  return /^\s*on\s+nmi\s+[A-Za-z_][A-Za-z0-9_]*\s+raw\s*(?:'.*)?$/im.test(String(codeText || ""));
}

// True when the program polls controllers through a machine-level form. The
// poll routine uses the general four-cell controller layout, so the compact
// two-segment layout must not be chosen for such a program.
export function sourceUsesMachineControllers(codeText) {
  return /\b(?:poll\s+controllers|service\s+vblank)\b|^\s*controllers\s+manual\b|^\s*on\s+nmi\s+[A-Za-z_][A-Za-z0-9_]*\s+raw\b/im.test(String(codeText || ""));
}

function hex2(value) {
  return `$${(value & 0xFF).toString(16).toUpperCase().padStart(2, "0")}`;
}

// Statements. Returns { handled:false } when the line is not one of ours.
export function handleMachineStatement({
  line,
  rawLine,
  emitLoadInt8ValueInto,
  emitStoreInt8FromA,
  tryEvaluateCompileTimeNumericExpression,
  hasBackdropShadow = false,
  preserveIndexRegisters = false,
  supportsColecoBios = true,
  // True where the VBlank NMI may be enabled and a handler reads the $701F
  // marker: the non-direct register write then goes through the guarded writer.
  guardRegisterWrite = false,
  // True for `raw vdp register ...` and for `vdp register ...` inside a `guard off` region.
  forceDirect = false,
  makeLabel = null
}) {
  if (!MACHINE_STATEMENT_GATE.test(line)) return { handled: false };
  if (!supportsColecoBios) {
    return { ok: false, handled: true, log: `'${rawLine.trim()}' is an OS7 cartridge form and is not available on this target.` };
  }
  const guardIndexRegisters = (lines) => preserveIndexRegisters
    ? ["    push ix", "    push iy", ...lines, "    pop iy", "    pop ix"]
    : lines;

  if (POLL_RE.test(line)) {
    return { ok: true, handled: true, kind: "poll", lines: guardIndexRegisters(["    call AMY_POLL_CONTROLLERS"]) };
  }

  const service = line.match(SERVICE_RE);
  if (service) {
    const which = service[1].toLowerCase();
    return {
      ok: true,
      handled: true,
      kind: which === "vblank" ? "service-vblank" : "service-sound",
      lines: guardIndexRegisters([`    call AMY_SERVICE_${which.toUpperCase()}`])
    };
  }

  const readStatus = line.match(READ_STATUS_RE);
  if (readStatus) {
    const lines = ["    in a,(VDP_CTRL_PORT)"];
    if (readStatus[1]) {
      const store = emitStoreInt8FromA(readStatus[1].trim());
      if (!store) {
        return { ok: false, handled: true, log: `poll vdp status into needs a byte variable: ${rawLine}` };
      }
      lines.push(...store);
    }
    return { ok: true, handled: true, kind: "read-status", lines };
  }

  const register = line.match(VDP_REGISTER_RE);
  if (register) {
    const direct = Boolean(register[3]) || forceDirect || /^raw\s/i.test(line);
    const number = tryEvaluateCompileTimeNumericExpression(register[1]);
    if (!Number.isInteger(number) || number < 0 || number > 7) {
      return { ok: false, handled: true, log: `vdp register needs a constant register number 0..7: ${rawLine}` };
    }
    const constant = tryEvaluateCompileTimeNumericExpression(register[2]);
    const isConstant = Number.isInteger(constant);
    if (isConstant && (constant < 0 || constant > 255)) {
      return { ok: false, handled: true, log: `vdp register value must fit in one byte (0..255): ${rawLine}` };
    }
    // OS7 keeps registers 0 and 1 in $73C3/$73C4; WRITE_REGISTER maintains
    // both. The direct form must do it itself. Register 7 has an Amy shadow
    // only in programs that use `backdrop` or the sleep service.
    const shadowStore = number === 7 && hasBackdropShadow ? "    ld (AMY_VDP_R7_SHADOW),a"
      : direct && number === 0 ? "    ld ($73C3),a"
      : direct && number === 1 ? "    ld (VDP_R1_SHADOW),a"
      : null;
    let lines;
    if (!direct && guardRegisterWrite) {
      // The VBlank NMI may be enabled here. OS7 WRITE_REGISTER sends two
      // control-port bytes that the handler's status read would split, so the
      // write goes through AMY_VDP_WRITE_REG ($701F marker). That routine does
      // not maintain the OS7 copies: registers 0 and 1 are stored here.
      const guardedShadow = number === 7 && hasBackdropShadow ? "    ld (AMY_VDP_R7_SHADOW),a"
        : number === 0 ? "    ld ($73C3),a"
        : null;
      const load = isConstant ? [`    ld a,${hex2(constant)}`] : emitLoadInt8ValueInto("a", register[2]);
      if (!load) return { ok: false, handled: true, log: `vdp register value must be a byte expression: ${rawLine}` };
      if (number === 1) {
        // Register 1 holds the interrupt enable bit. Where the interrupt is off
        // at run time the plain OS7 write is used: if this write turns it on, a
        // VBlank that is already pending must fire right after the write and
        // not inside the marker.
        const offLabel = makeLabel("VDPREG1_OFF");
        const doneLabel = makeLabel("VDPREG1_DONE");
        lines = [
          ...load,
          "    ld c,a",
          "    ld b,1",
          "    ld a,(VDP_R1_SHADOW)",
          "    and $20",
          "    ld a,c",
          `    jr z,${offLabel}`,
          "    ld (VDP_R1_SHADOW),a",
          "    call AMY_VDP_WRITE_REG",
          `    jr ${doneLabel}`,
          `${offLabel}:`,
          "    call WRITE_REGISTER",
          `${doneLabel}:`
        ];
      } else if (isConstant && !guardedShadow) {
        lines = [`    ld bc,$${((number << 8) | constant).toString(16).toUpperCase().padStart(4, "0")}`, "    call AMY_VDP_WRITE_REG"];
      } else {
        lines = [...load, ...(guardedShadow ? [guardedShadow] : []), "    ld c,a", `    ld b,${number}`, "    call AMY_VDP_WRITE_REG"];
      }
      return { ok: true, handled: true, kind: "vdp-register", register: number, constantValue: isConstant ? constant : null, guarded: true, lines };
    }
    if (direct) {
      const load = isConstant ? [`    ld a,${hex2(constant)}`] : emitLoadInt8ValueInto("a", register[2]);
      if (!load) return { ok: false, handled: true, log: `vdp register value must be a byte expression: ${rawLine}` };
      lines = [
        ...load,
        ...(shadowStore ? [shadowStore] : []),
        "    out (VDP_CTRL_PORT),a",
        `    ld a,${hex2(0x80 | number)}`,
        "    out (VDP_CTRL_PORT),a"
      ];
    } else if (isConstant && !shadowStore) {
      lines = [`    ld bc,$${((number << 8) | constant).toString(16).toUpperCase().padStart(4, "0")}`, "    call WRITE_REGISTER"];
    } else {
      const load = isConstant ? [`    ld a,${hex2(constant)}`] : emitLoadInt8ValueInto("a", register[2]);
      if (!load) return { ok: false, handled: true, log: `vdp register value must be a byte expression: ${rawLine}` };
      lines = [
        ...load,
        ...(shadowStore ? [shadowStore] : []),
        "    ld c,a",
        `    ld b,${number}`,
        "    call WRITE_REGISTER"
      ];
    }
    return {
      ok: true,
      handled: true,
      kind: "vdp-register",
      register: number,
      constantValue: isConstant ? constant : null,
      lines
    };
  }

  return { ok: false, handled: true, log: `Unsupported machine statement: ${rawLine}` };
}

// Top-level declarations. The scan has already recorded them; this validates
// the spelling on the line and returns the parsed form.
export function handleMachineDeclaration({ line, rawLine, insideRoutine }) {
  if (!MACHINE_DECLARATION_GATE.test(line)) return { handled: false };
  const fail = (log) => ({ ok: false, handled: true, log });
  if (insideRoutine) return fail(`'${rawLine.trim()}' is a whole-program declaration and must be written at top level, outside any sub or function.`);

  if (/^on\s+nmi\b/i.test(line)) {
    const raw = line.match(RAW_NMI_RE);
    if (!raw) return fail(`Expected 'on nmi SubName raw': ${rawLine.trim()}. The word 'raw' is required: the routine becomes the NMI handler itself, with no generated wrapper.`);
    return { ok: true, handled: true, kind: "raw-nmi", name: raw[1] };
  }
  const saving = line.match(HOOK_SAVING_RE);
  if (saving) {
    const parsed = parseSavingList(saving[2]);
    if (!parsed.ok) return fail(`on vblank ${saving[1]} saving: ${parsed.log}: ${rawLine.trim()}`);
    return { ok: true, handled: true, kind: "hook-saving", name: saving[1], registers: parsed.registers };
  }
  const controllers = line.match(CONTROLLERS_RE);
  if (controllers) return { ok: true, handled: true, kind: "controllers", manual: controllers[1].toLowerCase() === "manual" };
  const startup = line.match(STARTUP_RE);
  if (startup) {
    if (/^minimal$/i.test(startup[1])) return { ok: true, handled: true, kind: "startup", parts: [...STARTUP_PARTS] };
    const parsed = parseStartupSkip(startup[2]);
    if (!parsed.ok) return fail(`${parsed.log}: ${rawLine.trim()}`);
    return { ok: true, handled: true, kind: "startup", parts: parsed.parts };
  }
  return fail(`Unsupported declaration: ${rawLine.trim()}`);
}

export const MACHINE_STARTUP_PARTS = STARTUP_PARTS;
export const MACHINE_REGISTER_PAIRS = REGISTER_PAIRS;
