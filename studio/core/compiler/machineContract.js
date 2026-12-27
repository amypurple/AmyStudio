// Compile-time contract for the machine-level forms (see
// machineStatementHelpers.js). Nothing here emits code: it refuses the
// combinations that cannot work and states, as notes, which automatic
// services the programmer has taken over.

const BLOCKING_INPUT_RE = /(?:^|\bthen\s+|\belse\s+)\s*(wait\s+(?:no\s+)?fire\b|wait\s+key\b|wait\s+.+?\s+frames?\s+or\s+press\b|pause\s+until\s+press\b|choose\s+(?:menu|keypad)\b|sleep\s+after\b)/i;
const FRAME_WAIT_RE = /(?:^|\bthen\s+|\belse\s+)\s*wait(?:\s+.+?\s+frames?)?\s*$/i;
const POLLS_RE = /(?:^|\bthen\s+|\belse\s+)\s*(?:poll\s+controllers|service\s+vblank)\s*$/i;
const ENABLES_NMI_RE = /^\s*(?:screen\s+on|nmi\s+on|show\s+coleco\s+options|show\s+picture\b.*)\s*$/im;

function lower(name) {
  return String(name || "").toLowerCase();
}

function firstLine(codeLines, re) {
  for (const entry of codeLines) if (re.test(entry.text)) return entry;
  return null;
}

function reachableRoutines(analysis, rootName) {
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key) || !analysis.routines.has(key)) return;
    seen.add(key);
    for (const next of analysis.graph.get(key) || []) visit(next);
  };
  visit(lower(rootName));
  return [...seen].map((key) => analysis.routines.get(key));
}

function handlerPolls(analysis, rootName, manual) {
  if (!rootName) return false;
  const re = manual ? /(?:^|\bthen\s+|\belse\s+)\s*poll\s+controllers\s*$/i : POLLS_RE;
  return reachableRoutines(analysis, rootName).some((routine) => routine.body.some((line) => re.test(line)));
}

export function checkMachineContract({
  machine,
  codeLines,            // [{ text, line }] comment-stripped Amy statements outside asm blocks
  caps,                 // source-level capability inference
  onFrameHook,
  rawNmiHook,
  hasScenes,
  timerCount,
  procFrames,
  subDeclarationLines,  // Map lowerName -> raw declaration text
  analysis,             // lazily computed static call graph: () => analysis
  sites,                // statement sites recorded while compiling
  guardedLines = [],    // source lines compiled with the $701F guard
  userRamBytes,
  hasTitleScreen = false
}) {
  const notes = [];
  const warnings = [];
  const fail = (log) => ({ ok: false, log, notes, warnings });
  const raw = rawNmiHook;
  const manual = machine.controllersManual;
  const servesVblank = machine.usesServiceVblank;
  const servesSound = machine.usesServiceVblank || machine.usesServiceSound;
  const pollsSomewhere = machine.usesPollControllers || (machine.usesServiceVblank && !manual);
  const blocking = firstLine(codeLines, BLOCKING_INPUT_RE);
  const frameWait = firstLine(codeLines, FRAME_WAIT_RE);
  const usesEdges = caps.usesJoypadPressed1 || caps.usesJoypadPressed2 || caps.usesJoypadReleased1 || caps.usesJoypadReleased2;

  // --- start-up -----------------------------------------------------------
  if (machine.startupSkip.length) {
    if (machine.startupSkip.includes("interrupts") && caps.needsSpinner) {
      return fail("startup skip interrupts cannot be combined with the spinner: the spinner is read from the maskable interrupt, which needs 'im 1' and 'ei' at start-up. Remove 'interrupts' from the list.");
    }
    if (machine.startupSkip.includes("video") && !hasTitleScreen) {
      // Measured: without MODE_1 these leave a blank or scrambled screen, because
      // they load the font and tables through OS7's table pointers ($73F2-$73FB).
      const needsPointers = firstLine(codeLines, /(?:^|\bthen\s+|\belse\s+)\s*(text\s+screen|tile\s+screen(?:\s+shared)?|load\s+default\s+ascii\b.*)$/i);
      if (needsPointers) {
        return fail(`Line ${needsPointers.line}: '${needsPointers.text}' cannot be used with 'startup skip video' in a cartridge that has no title screen: it loads the font and tables through the OS7 table pointers at $73F2-$73FB, which only MODE_1 (or the OS7 title screen) sets. Keep 'video', add a 'cartridge "..."' title, or set the mode and the pointers yourself.`);
      }
    }
    const parts = [];
    if (machine.startupSkip.includes("interrupts")) parts.push("interrupts: 'im 1' and 'ei' are not emitted; nothing in this program uses the maskable interrupt");
    if (machine.startupSkip.includes("sound")) {
      parts.push(hasTitleScreen
        ? "sound: TURN_OFF_SOUND is not called; the OS7 title screen has already silenced the sound chip"
        : "sound: TURN_OFF_SOUND is not called; OS7 enters a cartridge that has no title screen without touching the sound chip, so silence it yourself before the first frame");
    }
    if (machine.startupSkip.includes("video")) {
      parts.push(hasTitleScreen
        ? "video: MODE_1 is not called; the OS7 title screen leaves its own register set (display and interrupt off, register 1 = $80) and a matching copy at $73C4"
        : "video: MODE_1 is not called, so the VDP registers, the register copies at $73C3/$73C4 and the OS7 table pointers at $73F2-$73FB hold nothing defined; before the first screen, display, nmi or sprites statement select a mode that sets its own registers (mode 2 screen, bitmap screen, graphics mode 1 text) or write registers 0 to 7 yourself, and set the table pointers before any statement that uses them (define chars, put frame, ...)");
    }
    if (machine.startupSkip.includes("ram")) parts.push(`ram: the ${Number.isInteger(userRamBytes) ? `${userRamBytes} byte(s) of ` : ""}program variables are not cleared; assign each variable before reading it. A declared non-zero initial value ('u8 Lives = 3') is still applied; '= 0' and no initial value both meant "cleared at start-up" and now mean "undefined"`);
    notes.push(`startup skips ${machine.startupSkip.join(", ")}. ${parts.join(". ")}. Amy still sets up the runtime cells of the services this program uses.`);
  }

  // --- owned NMI ----------------------------------------------------------
  if (raw) {
    const where = `Line ${raw.line}: on nmi ${raw.name} raw`;
    if (onFrameHook && !onFrameHook.generated) {
      return fail(`${where} cannot be combined with 'on vblank ${onFrameHook.name}': 'on vblank' is called from the generated handler, and 'on nmi ... raw' removes that handler. Call ${onFrameHook.name} from ${raw.name}, or keep only 'on vblank'.`);
    }
    if (hasScenes) return fail(`${where} cannot be combined with scenes: scenes run from the generated frame handler.`);
    const key = lower(raw.name);
    const declaration = subDeclarationLines.get(key);
    if (!declaration) return fail(`${where}: '${raw.name}' was not found as a parameterless sub.`);
    if (/\(/.test(declaration) && !/\(\s*\)/.test(declaration)) return fail(`${where}: the handler must be a sub without parameters.`);
    if (/\bin\s+bank\b/i.test(declaration)) return fail(`${where}: the handler must stay in the fixed part of the cartridge, not in a switchable bank.`);
    const frame = [...procFrames.entries()].find(([name]) => lower(name) === key)?.[1];
    if (frame && (frame.usesIxFrame || frame.usesIxAlias || frame.size > 0)) {
      return fail(`${where}: the handler cannot declare local variables or use record aliases, because their set-up code would run before your own register saving. Use global variables.`);
    }
    if (caps.needsPcm) return fail(`${where} cannot be combined with play pcm / say: that playback is driven by the generated handler together with wait.`);
    const needVblankService = [];
    if (timerCount) needVblankService.push("timers");
    if (caps.needsFrameCounter) needVblankService.push(caps.needsTinySound ? "the frame counter (used by Tiny Sound)" : caps.needsSpriteFlicker ? "the frame counter (used by sprite flicker)" : "the frame counter");
    if (caps.needs120c) needVblankService.push("120 colors");
    if (caps.needsVoiceQueue) needVblankService.push("the voice queue");
    if (needVblankService.length && !servesVblank) {
      return fail(`${where}: ${needVblankService.join(", ")} advance${needVblankService.length === 1 && !/s$/.test(needVblankService[0]) ? "s" : ""} only in the generated frame handler, which this program no longer has. Run 'service vblank' once per frame (from ${raw.name} or from the main loop), or remove the feature.`);
    }
    if (caps.needsSound && !servesSound) {
      return fail(`${where}: sound and music are played by the generated frame handler, which this program no longer has. Run 'service sound' (or 'service vblank') once per frame, or the program stays silent.`);
    }
    if (caps.needsControllers && !pollsSomewhere) {
      return fail(`${where}: joypad(), keypad() and the input waits read values that only the generated frame handler refreshed. Run 'poll controllers'${manual ? "" : " (or 'service vblank')"} before reading them.`);
    }
    if (blocking && !handlerPolls(analysis(), raw.name, manual)) {
      return fail(`Line ${blocking.line}: '${blocking.text}' waits for input inside one statement, so the controllers must be polled from the NMI handler while it waits. Put 'poll controllers' (or 'service vblank') in ${raw.name}, or poll in your own loop instead of using this statement.`);
    }
    if (frameWait && !machine.setsNmiFlagInAsm) {
      return fail(`Line ${frameWait.line}: 'wait' sees a new frame through NMI_FLAG, which only the generated handler set. Either store the status byte there in ${raw.name} ('ld (NMI_FLAG),a' after reading the VDP status), or use 'halt', which resumes when ${raw.name} returns.`);
    }
    const duties = [
      `${raw.name} is entered straight from the NMI vector: no generated wrapper, no register saving, no VDP status read`,
      `${raw.name} must read the VDP status once ('poll vdp status' or 'in a,(VDP_CTRL_PORT)'), or no further NMI arrives, must restore every register it changes, and returns with the sub's own return`
    ];
    const off = [];
    if (machine.mentionsVdpGuardMarker) {
      off.push("VRAM and register statements that run with the interrupt on set the marker $701F = $A5 around their control-port bytes; this source mentions the marker, so they are compiled guarded and it is your handler's job to honour it: when it reads $A5 there it must leave the VDP alone (no status read) and store 1 in VDP_GUARD_PENDING, so that the statement acknowledges the interrupt itself when it has finished. VDP_GUARD_PENDING exists only in a program that has at least one guarded statement");
    } else {
      off.push(`nothing in this source reads the VDP guard marker ($701F), so print, put, fill, cls and the register statements are compiled without it (plain OS7 calls); put char, vpoke, vpeek, fill ... at and update sprites are compiled as their paced raw forms${caps.needsVdpGuardPending ? "; get char, a partial update sprites and sprites flicker still set the marker, to no effect" : ""}. A status read in ${raw.name} between the two control-port bytes of one of those statements misdirects it: do VDP work right after the frame starts, keep the interrupt off around it, or test $701F in ${raw.name}`);
    }
    if (/\bvdp\.status\b/i.test(codeLines.map((entry) => entry.text).join("\n")) || firstLine(codeLines, /\bany\s+collision\b/i)) {
      off.push("vdp.status and 'any collision' read the VDP_STATUS cell, which only your handler can now fill");
    }
    if (frameWait) off.push("wait works only because your handler stores into NMI_FLAG");
    if (caps.needsSpinner) off.push("the spinner needs 'ei' before your handler returns");
    const covered = [];
    if (caps.needsSound) covered.push(`sound and music by ${machine.usesServiceVblank ? "'service vblank'" : "'service sound'"}`);
    if (needVblankService.length) covered.push(`${needVblankService.join(", ")} by 'service vblank'`);
    if (caps.needsControllers) covered.push(`controllers by ${machine.usesPollControllers ? "'poll controllers'" : "'service vblank'"}${usesEdges ? " (which also latches .pressed/.released)" : ""}`);
    notes.push(`on nmi ${raw.name} raw (line ${raw.line}): ${duties.join("; ")}. Automatic services now off: controller refresh, frame counter, timers, music and sound updates, VDP guard deferral, the NO_NMI gate.${covered.length ? ` This program runs them itself: ${covered.join("; ")}.` : ""}${off.length ? ` Mind: ${off.join("; ")}.` : ""}`);
  }

  // --- hook with a register list ------------------------------------------
  if (onFrameHook?.saving && !raw) {
    notes.push(`on vblank ${onFrameHook.name} saving ${onFrameHook.saving.join(", ")} (line ${onFrameHook.line}): around the hook the handler saves only these registers, plus those its own services need (the exact list is the comment above 'Nmi:' in the listing). ${onFrameHook.name} and everything it calls must change no other register. There is no re-entry guard: ${onFrameHook.name} must return before the next VBlank.`);
  }

  // --- controllers --------------------------------------------------------
  if (manual) {
    if (!caps.needsControllers) {
      notes.push("controllers manual has no effect: this program reads no controller.");
    } else {
      if (!machine.usesPollControllers) {
        return fail("controllers manual: nothing in this program polls the controllers, so joypad() and keypad() would never change. Add 'poll controllers' where you want them read.");
      }
      if (blocking && !raw && !handlerPolls(analysis(), onFrameHook?.name, true)) {
        return fail(`Line ${blocking.line}: '${blocking.text}' waits for input inside one statement, and with 'controllers manual' nothing refreshes the controllers while it waits. Put 'poll controllers' in an 'on vblank' hook, or remove 'controllers manual'.`);
      }
      if (!raw) {
        notes.push(`controllers manual: the frame handler no longer polls or decodes the controllers. joypad() and keypad()${usesEdges ? ", and .pressed/.released," : ""} change only when 'poll controllers' runs.`);
      }
    }
  }

  // --- stale controller reads with the automatic handler -------------------
  if (!raw && !manual && caps.needsControllers) {
    const sourceText = codeLines.map((entry) => entry.text).join("\n");
    const firstRead = firstLine(codeLines, /\b(?:joypad|keypad)\s*\(/i);
    // Only the certain case is reported: no statement in the whole program
    // can turn the interrupt on. A read inside an `nmi off` region is not
    // flagged, because the usual pattern (a called sub turns the interrupt on
    // for one frame) cannot be told from a stale read without flow analysis.
    if (firstRead && !pollsSomewhere && !ENABLES_NMI_RE.test(sourceText) && !machine.asmMayEnableNmi) {
      warnings.push(`line ${firstRead.line}: joypad() and keypad() are refreshed by the frame handler, but this program never turns the VDP interrupt on (no 'screen on' or 'nmi on'), so they will not change. Add 'poll controllers' before reading them.`);
    }
  }

  // --- services on demand, yet statements compiled with the VDP guard -------
  // The guard is for an interrupt that may be on. A program that runs its
  // services itself usually keeps it off; the compiler knows that only inside
  // the routine that holds 'screen on no nmi' / 'nmi off', after that line.
  if (!raw && (servesVblank || machine.usesServiceSound) && guardedLines.length
      && !ENABLES_NMI_RE.test(codeLines.map((entry) => entry.text).join("\n")) && !machine.asmMayEnableNmi) {
    const ordered = [...guardedLines].sort((a, b) => a - b);
    const shown = ordered.slice(0, 4).join(", ");
    notes.push(`line ${ordered[0]}: ${guardedLines.length} statement(s) (line${guardedLines.length > 1 ? "s" : ""} ${shown}${guardedLines.length > 4 ? ", ..." : ""}) are compiled with the VDP guard (marker $701F), although nothing in this program turns the VDP interrupt on. The compiler knows the interrupt is off only in start-up code and, inside one routine, after 'screen on no nmi', 'screen off' or 'nmi off'. Move these statements there, or write 'nmi off' at the top of their routine, to get the plain OS7 forms.`);
  }

  // --- statements whose service already runs -------------------------------
  if (!raw) {
    for (const site of sites) {
      if (!["poll", "service-vblank", "service-sound"].includes(site.kind)) continue;
      if (site.kind === "poll" && manual) continue;
      // Reported only when an earlier statement of the same routine turned the interrupt on.
      if (site.nmiKnownOff || site.lexicalNmi !== "on") continue;
      const what = site.kind === "poll" ? "poll controllers" : site.kind === "service-vblank" ? "service vblank" : "service sound";
      notes.push(`line ${site.line}: '${what}' runs work that the frame handler also does, and the VDP interrupt was turned on earlier in this routine. The statement is meant for code that runs with the interrupt off: with it on, the handler can run the same service in the middle of this one.`);
    }
  }

  return { ok: true, notes, warnings };
}
