export function handleFujiNetStatement({
  line, rawLine, buildContext, emitLoadInt8ValueInto, emitLoadInt8TermIntoA,
  emitLoadInt16IntoHL, emitLoadSourceAddressIntoHL, emitStoreInt8FromA,
  emitStoreInt16FromHL, makeGeneratedLabel
}) {
  const query = line.match(/^(.+?)\s*=\s*fujinet\s+(present|poll|reply length|reply byte)(?:\s+(.+))?$/i);
  const command = line.match(/^fujinet\s+(begin|param8|param16|send|post)\s+(.+)$/i);
  if (!query && !command) return { handled: false };
  if (query?.[2]?.toLowerCase() === "present" &&
      buildContext?.capabilities?.some(capability => capability === "fujinet-cartridge" || capability === "fujinet-adamnet")) {
    return { handled: false };
  }
  const fail = message => ({ ok: false, handled: true, log: `${message}: ${rawLine}` });
  if (!buildContext?.capabilities?.includes("fujinet")) {
    return fail("FujiNet statements require a ColecoVision FujiNet target");
  }
  const done = lines => ({ ok: true, handled: true, lines: ["; Amy native FujiNet mailbox", ...lines] });
  const loadByte = value => emitLoadInt8ValueInto?.("a", value) || emitLoadInt8TermIntoA(value);
  const addressOfByte = token => /^[A-Za-z_]\w*$/.test(token) && emitStoreInt8FromA(token)
    ? emitLoadSourceAddressIntoHL(token)
    : null;

  if (query) {
    const [, destination, spelling, argument] = query;
    const operation = spelling.toLowerCase();
    const store = operation === "reply length" ? emitStoreInt16FromHL(destination) : emitStoreInt8FromA(destination);
    if (!store) return fail("FujiNet query requires a destination of the correct size");
    if (operation === "poll") {
      const address = argument && addressOfByte(argument.trim());
      return address ? done([...address, "    call FN_POLL", ...store]) : fail("FujiNet poll requires a writable byte variable holding the sequence");
    }
    if (operation === "reply byte") {
      const index = argument && loadByte(argument.trim());
      return index ? done([...index, "    ld l,a", "    ld h,$F8", "    ld a,(hl)", ...store])
        : fail("FujiNet reply byte requires an 8-bit index");
    }
    if (argument) return fail("This FujiNet query takes no arguments");
    if (operation === "reply length") return done(["    call FN_REPLY_LENGTH", ...store]);
    const absent = makeGeneratedLabel("FujiNetAbsent");
    const finish = makeGeneratedLabel("FujiNetPresentDone");
    return done(["    call FN_PRESENT", `    jr nz,${absent}`, "    ld a,1",
      `    jr ${finish}`, `${absent}:`, "    xor a", `${finish}:`, ...store]);
  }

  const [, spelling, argument] = command;
  const operation = spelling.toLowerCase();
  const value = argument.trim();
  if (operation === "post") {
    const address = addressOfByte(value);
    return address ? done([...address, "    call FN_COMMIT_BEGIN"]) : fail("FujiNet post requires a writable byte variable for the sequence");
  }
  if (operation === "begin") {
    const argumentsList = value.split(",").map(part => part.trim());
    if (argumentsList.length !== 3 || argumentsList.some(part => !part)) {
      return fail("Expected fujinet begin device, command, parameterCount");
    }
    const [device, opcode, count] = argumentsList.map(loadByte);
    if (!device || !opcode || !count) return fail("FujiNet begin requires three byte values");
    return done([...device, "    push af", ...opcode, "    push af", ...count, "    ld b,a",
      "    pop af", "    ld e,a", "    pop af", "    ld d,a", "    call FN_BEGIN"]);
  }
  const load = operation === "param16" ? emitLoadInt16IntoHL(value) : loadByte(value);
  const routine = { param8: "FN_PARAM8", param16: "FN_PARAM16", send: "FN_TX_BYTE" }[operation];
  return load ? done([...load, `    call ${routine}`]) : fail("FujiNet parameter has an invalid value or size");
}
