import { checkSoundDeprecation } from "./deprecations.js";

function splitTopLevelCommaExpressions(text) {
  const expressions = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === "," && depth === 0) {
      expressions.push(text.slice(start, index).trim());
      start = index + 1;
    }
    if (depth < 0) return null;
  }
  if (depth !== 0) return null;
  expressions.push(text.slice(start).trim());
  return expressions.every(Boolean) ? expressions : null;
}

export function handleSoundSpinnerStatement({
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
  tinySoundOnceEnabled = false,
  beepContext = null
}) {
  const _dep = checkSoundDeprecation(line, rawLine);
  if (_dep.handled) return _dep;

  // beep [hz Frequency | Period] [for N frames]
  // The first sound: no table, no data. It is exactly these four statements,
  //   psg tone 0, Period / psg volume 0, 2 / wait N frames / psg volume 0, 15
  // so it adds no runtime routine of its own. A program that already has a
  // sub, label or variable called "beep" keeps its own meaning.
  const beep = beepContext?.enabled ? line.match(/^beep(?:\s+(?!for\b)(.+?))?(?:\s+for\s+(.+?)\s+frames?)?$/i) : null;
  if (beep) {
    if (beepContext.os7SoundLine) {
      return {
        ok: false, handled: true,
        log: `beep cannot be heard in a program that uses the OS7 sound engine ("${beepContext.os7SoundText}" on line ${beepContext.os7SoundLine}): the engine silences every channel it is not playing, 60 times a second. Use play sound N for effects next to music, or drive the chip yourself with sound runtime off and psg tone / psg volume: ${rawLine}`
      };
    }
    let period = "127";
    const pitch = (beep[1] || "").trim();
    const hertz = pitch.match(/^hz\s+(.+)$/i);
    if (hertz) {
      const frequency = tryEvaluateCompileTimeNumericExpression(hertz[1]);
      if (!Number.isFinite(frequency) || frequency < 110 || frequency > 20000) {
        return { ok: false, handled: true, log: `beep hz takes a constant frequency from 110 to 20000 hertz (440 is the note A): ${rawLine}` };
      }
      // SN76489 at 3.579545 MHz: frequency = 111861 / period, period 1..1023.
      period = String(Math.max(1, Math.min(1023, Math.round(111861 / frequency))));
    } else if (pitch) {
      const constantPeriod = tryEvaluateCompileTimeNumericExpression(pitch);
      if (Number.isFinite(constantPeriod) && (!Number.isInteger(constantPeriod) || constantPeriod < 1 || constantPeriod > 1023)) {
        return { ok: false, handled: true, log: `beep takes a tone period from 1 (highest) to 1023 (lowest), or "hz" and a frequency, as in beep hz 440: ${rawLine}` };
      }
      period = pitch;
    }
    const frames = (beep[2] || "6").trim();
    const constantFrames = tryEvaluateCompileTimeNumericExpression(frames);
    if (Number.isFinite(constantFrames) && (!Number.isInteger(constantFrames) || constantFrames < 1 || constantFrames > 65535)) {
      return { ok: false, handled: true, log: `beep ... for N frames takes a whole number of frames from 1 to 65535 (60 frames are one second): ${rawLine}` };
    }
    const lines = [];
    for (const statement of [`psg tone 0, ${period}`, "psg volume 0, 2", `wait ${frames} frames`, "psg volume 0, 15"]) {
      const part = handleSoundSpinnerStatement({
        line: statement, rawLine, buildContext, emitLoadInt8Into, emitLoadInt8ValueInto, emitLoadInt16IntoHL,
        tryEvaluateCompileTimeNumericExpression, normalizeExpression, makeGeneratedLabel, resolveAddressSymbol,
        emitLoadSourceAddressIntoHL, emitStoreInt8FromA, tinySoundOnceEnabled
      });
      if (!part?.handled || !part.ok) {
        return { ok: false, handled: true, log: `beep takes a tone period or "hz" and a frequency, then optionally "for N frames", as in beep hz 440 for 12 frames: ${rawLine}` };
      }
      lines.push(...part.lines);
    }
    return { ok: true, handled: true, lines };
  }

  const validateSoundIndex = (expression) => {
    const value = tryEvaluateCompileTimeNumericExpression(expression);
    if (value === null || value === undefined || !Number.isFinite(value)) return null;
    if (!Number.isInteger(value) || value < 1 || value > 61) {
      return `Coleco BIOS sound indexes must be 1..61; index 62 marks a special effect and 63 is reserved: ${rawLine}`;
    }
    return null;
  };

  const emitSoundCall = (routine, expression) => {
    if (Number.isInteger(tryEvaluateCompileTimeNumericExpression(expression))) {
      return [`    call ${routine}`];
    }
    // (B - 1) modulo 256 is below 61 exactly when B is in 1..61.
    return ["    ld a,b", "    dec a", "    cp 61", `    call c,${routine}`];
  };

  const requireCapability = (capability, feature) => {
    if (!buildContext || buildContext.capabilities?.includes(capability)) return null;
    return `${feature} requires an SGM project with '${capability}' support: ${rawLine}`;
  };

  // Friendly AY-3-8910 forms. They compile to the same port writes as
  // `ay write`, inline, so they cost no runtime routine.
  const ayRegisterWrite = (register, valueRegister = "c") => [
    `    ld a,${register}`, "    out (SGM_AY_REG_PORT),a", `    ld a,${valueRegister}`, "    out (SGM_AY_WRITE_PORT),a"
  ];
  const ayChannel = (expression) => {
    const value = tryEvaluateCompileTimeNumericExpression(expression);
    return Number.isInteger(value) && value >= 0 && value <= 2 ? value : null;
  };
  const ayFriendly = /^ay\s+(tone|volume|noise|mix|envelope)\b/i.exec(line);
  if (ayFriendly) {
    const capabilityError = requireCapability("sgm-ay", "AY sound");
    if (capabilityError) return { ok: false, handled: true, log: capabilityError };
    const fail = (log) => ({ ok: false, handled: true, log: `${log}: ${rawLine}` });
    const ayTone = line.match(/^ay\s+tone\s+(.+?)\s*,\s*(.+)$/i);
    if (ayTone) {
      const channel = ayChannel(ayTone[1]);
      if (channel === null) return fail("ay tone needs a constant channel 0, 1 or 2");
      let periodExpression = ayTone[2].trim();
      const hertz = /^hz\s+(.+)$/i.exec(periodExpression);
      if (hertz) {
        const frequency = tryEvaluateCompileTimeNumericExpression(hertz[1]);
        if (!Number.isFinite(frequency) || frequency <= 0) return fail("ay tone ... hz needs a constant frequency");
        // The SGM clocks its AY at 1.7897725 MHz; tone period = clock / (16 * Hz).
        const period = Math.round(1789772.5 / (16 * frequency));
        if (period < 1 || period > 4095) return fail(`ay tone hz ${frequency} is outside the chip's range (28 Hz to 111 kHz)`);
        periodExpression = String(period);
      }
      const loadPeriod = emitLoadInt16IntoHL(periodExpression);
      if (!loadPeriod) return fail("ay tone needs a 16-bit period or 'hz Frequency'");
      return { ok: true, handled: true, lines: [...loadPeriod, ...ayRegisterWrite(channel * 2, "l"), ...ayRegisterWrite(channel * 2 + 1, "h")] };
    }
    const ayVolume = line.match(/^ay\s+volume\s+(.+?)\s*,\s*(.+)$/i);
    if (ayVolume) {
      const channel = ayChannel(ayVolume[1]);
      if (channel === null) return fail("ay volume needs a constant channel 0, 1 or 2");
      const constantLevel = tryEvaluateCompileTimeNumericExpression(ayVolume[2]);
      if (Number.isFinite(constantLevel) && (constantLevel < 0 || constantLevel > 16)) {
        return fail("ay volume levels are 0 (silent) to 15 (loudest), or 16 to follow the envelope");
      }
      const loadLevel = emitLoadInt8Into("c", ayVolume[2]);
      if (!loadLevel) return fail("ay volume needs a byte level");
      return { ok: true, handled: true, lines: [...loadLevel, ...ayRegisterWrite(8 + channel)] };
    }
    const ayNoise = line.match(/^ay\s+noise\s+(.+)$/i);
    if (ayNoise) {
      const constantPeriod = tryEvaluateCompileTimeNumericExpression(ayNoise[1]);
      if (Number.isFinite(constantPeriod) && (constantPeriod < 0 || constantPeriod > 31)) return fail("ay noise periods are 0 to 31");
      const loadPeriod = emitLoadInt8Into("c", ayNoise[1]);
      if (!loadPeriod) return fail("ay noise needs a byte period");
      return { ok: true, handled: true, lines: [...loadPeriod, ...ayRegisterWrite(6)] };
    }
    const ayMix = line.match(/^ay\s+mix\s+tone\s+(.+?)\s+noise\s+(.+)$/i);
    if (ayMix) {
      const tone = tryEvaluateCompileTimeNumericExpression(ayMix[1]);
      const noise = tryEvaluateCompileTimeNumericExpression(ayMix[2]);
      if (![tone, noise].every((mask) => Number.isInteger(mask) && mask >= 0 && mask <= 7)) {
        return fail("ay mix needs constant masks 0 to 7 (1 = channel 0, 2 = channel 1, 4 = channel 2)");
      }
      // Register 7 is active low: a 0 bit lets the tone or the noise through.
      return { ok: true, handled: true, lines: [`    ld c,${((~tone & 7) | ((~noise & 7) << 3)) & 0x3F}`, ...ayRegisterWrite(7)] };
    }
    const ayEnvelope = line.match(/^ay\s+envelope\s+(.+?)\s*,\s*(.+)$/i);
    if (ayEnvelope) {
      const constantShape = tryEvaluateCompileTimeNumericExpression(ayEnvelope[1]);
      if (Number.isFinite(constantShape) && (constantShape < 0 || constantShape > 15)) return fail("ay envelope shapes are 0 to 15");
      const loadPeriod = emitLoadInt16IntoHL(ayEnvelope[2]);
      const loadShape = emitLoadInt8Into("c", ayEnvelope[1]);
      if (!loadPeriod || !loadShape) return fail("ay envelope needs a byte shape and a 16-bit period");
      // Writing the shape register last restarts the envelope.
      return { ok: true, handled: true, lines: [...loadPeriod, ...ayRegisterWrite(11, "l"), ...ayRegisterWrite(12, "h"), ...loadShape, ...ayRegisterWrite(13)] };
    }
    return fail("Expected 'ay tone Channel, Period', 'ay tone Channel, hz Frequency', 'ay volume Channel, Level', 'ay noise Period', 'ay mix tone Mask noise Mask' or 'ay envelope Shape, Period'");
  }

  const ayWrite = line.match(/^ay\s+write\s+(.+?)\s*,\s*(.+)$/i);
  if (ayWrite) {
    const capabilityError = requireCapability("sgm-ay", "AY sound");
    if (capabilityError) return { ok: false, handled: true, log: capabilityError };
    const loadRegister = emitLoadInt8Into("b", ayWrite[1]);
    const loadValue = emitLoadInt8Into("c", ayWrite[2]);
    if (!loadRegister || !loadValue) return { ok: false, handled: true, log: `ay write requires byte register and value expressions: ${rawLine}` };
    return {
      ok: true,
      handled: true,
      lines: [...loadRegister, ...loadValue, "    ld a,b", "    out (SGM_AY_REG_PORT),a", "    ld a,c", "    out (SGM_AY_WRITE_PORT),a"]
    };
  }

  const ayRead = line.match(/^ay\s+read\s+(.+?)\s*,\s*(.+)$/i);
  if (ayRead) {
    const capabilityError = requireCapability("sgm-ay", "AY sound");
    if (capabilityError) return { ok: false, handled: true, log: capabilityError };
    const loadRegister = emitLoadInt8Into("a", ayRead[1]);
    const store = emitStoreInt8FromA?.(ayRead[2].trim());
    if (!loadRegister || !store) return { ok: false, handled: true, log: `ay read requires a byte register expression and byte destination: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadRegister, "    out (SGM_AY_REG_PORT),a", "    in a,(SGM_AY_READ_PORT)", ...store] };
  }

  if (/^ay\s+mute$/i.test(line)) {
    const capabilityError = requireCapability("sgm-ay", "AY sound");
    if (capabilityError) return { ok: false, handled: true, log: capabilityError };
    const loopLabel = makeGeneratedLabel("AyMuteLoop");
    return {
      ok: true,
      handled: true,
      lines: [
        "    xor a", "    ld c,a", "    ld b,8",
        `${loopLabel}:`,
        "    ld a,b", "    out (SGM_AY_REG_PORT),a", "    ld a,c", "    out (SGM_AY_WRITE_PORT),a",
        "    inc b", "    ld a,b", "    cp 11", `    jp c,${loopLabel}`
      ]
    };
  }

  const psgTone = line.match(/^psg\s+tone\s+(.+?)\s*,\s*(.+)$/i);
  if (psgTone) {
    const loadPeriod = emitLoadInt16IntoHL(psgTone[2]);
    const loadChannel = emitLoadInt8Into("b", psgTone[1]);
    if (!loadPeriod || !loadChannel) return { ok: false, handled: true, log: `psg tone requires a byte channel and 16-bit period: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadPeriod, ...loadChannel, "    call AMY_PSG_TONE"] };
  }

  const psgVolume = line.match(/^psg\s+volume\s+(.+?)\s*,\s*(.+)$/i);
  if (psgVolume) {
    const loadAttenuation = emitLoadInt8Into("c", psgVolume[2]);
    const loadChannel = emitLoadInt8Into("b", psgVolume[1]);
    if (!loadAttenuation || !loadChannel) return { ok: false, handled: true, log: `psg volume requires byte channel and attenuation values: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadAttenuation, ...loadChannel, "    call AMY_PSG_VOLUME"] };
  }

  const psgNoise = line.match(/^psg\s+noise\s+(.+?)\s*,\s*(.+)$/i);
  if (psgNoise) {
    const loadRate = emitLoadInt8Into("c", psgNoise[2]);
    const loadMode = emitLoadInt8Into("b", psgNoise[1]);
    if (!loadRate || !loadMode) return { ok: false, handled: true, log: `psg noise requires byte mode and rate values: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadRate, ...loadMode, "    call AMY_PSG_NOISE"] };
  }

  const voiceDetect = line.match(/^voice\s+detect\s+into\s+(.+)$/i);
  if (voiceDetect) {
    const store = emitStoreInt8FromA?.(voiceDetect[1].trim());
    if (!store) return { ok: false, handled: true, log: `voice detect into requires a byte variable: ${rawLine}` };
    return { ok: true, handled: true, lines: ["    call AMY_VOICE_DETECT", ...store] };
  }

  const voiceSpeak = line.match(/^voice\s+speak\s+(.+?)\s+using\s+(.+)$/i);
  if (voiceSpeak) {
    const loadModule = emitLoadInt8Into("b", voiceSpeak[2]);
    const loadPhrase = emitLoadSourceAddressIntoHL?.(voiceSpeak[1]);
    if (!loadModule || !loadPhrase) return { ok: false, handled: true, log: `voice speak requires a data block or word-table entry and a byte module value: ${rawLine}` };
    return {
      ok: true,
      handled: true,
      lines: [...loadPhrase, ...loadModule, "    call AMY_VOICE_SPEAK"]
    };
  }

  const voiceStart = line.match(/^voice\s+start\s+(.+?)\s+using\s+(.+)$/i);
  if (voiceStart) {
    const loadModule = emitLoadInt8Into("b", voiceStart[2]);
    const loadPhrase = emitLoadSourceAddressIntoHL?.(voiceStart[1]);
    if (!loadModule || !loadPhrase) return { ok: false, handled: true, log: `voice start requires a data block or word-table entry and a byte module value: ${rawLine}` };
    return {
      ok: true,
      handled: true,
      lines: [
        "    ld a,(NO_NMI)", "    push af", "    ld a,1", "    ld (NO_NMI),a",
        ...loadPhrase, ...loadModule, "    call AMY_VOICE_START",
        "    pop af", "    ld (NO_NMI),a"
      ]
    };
  }

  if (/^voice\s+stop$/i.test(line)) {
    return {
      ok: true,
      handled: true,
      lines: ["    ld a,(NO_NMI)", "    push af", "    ld a,1", "    ld (NO_NMI),a", "    call AMY_VOICE_STOP", "    pop af", "    ld (NO_NMI),a"]
    };
  }

  const voiceSpeaking = line.match(/^voice\s+speaking\s+into\s+(.+)$/i);
  if (voiceSpeaking) {
    const store = emitStoreInt8FromA?.(voiceSpeaking[1].trim());
    if (!store) return { ok: false, handled: true, log: `voice speaking into requires a byte variable: ${rawLine}` };
    return { ok: true, handled: true, lines: ["    call AMY_VOICE_SPEAKING", ...store] };
  }

  const voiceAllophone = line.match(/^voice\s+allophone\s+(.+?)\s+using\s+(.+)$/i);
  if (voiceAllophone) {
    const loadCode = emitLoadInt8Into("c", voiceAllophone[1]);
    const loadModule = emitLoadInt8Into("b", voiceAllophone[2]);
    if (!loadCode || !loadModule) return { ok: false, handled: true, log: `voice allophone requires byte allophone and module values: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadCode, ...loadModule, "    call AMY_VOICE_ALLOPHONE"] };
  }

  const voiceReady = line.match(/^voice\s+ready\s+(.+?)\s+into\s+(.+)$/i);
  if (voiceReady) {
    const loadModule = emitLoadInt8Into("b", voiceReady[1]);
    const store = emitStoreInt8FromA?.(voiceReady[2].trim());
    if (!loadModule || !store) return { ok: false, handled: true, log: `voice ready requires a byte module value and byte destination: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadModule, "    call AMY_VOICE_READY", ...store] };
  }

  const voiceReset = line.match(/^voice\s+reset\s+(.+)$/i);
  if (voiceReset) {
    const loadModule = emitLoadInt8Into("b", voiceReset[1]);
    if (!loadModule) return { ok: false, handled: true, log: `voice reset requires a byte module value: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadModule, "    call AMY_VOICE_RESET"] };
  }

  const setSoundTable = line.match(/^set\s+sound\s+table\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+areas\s+([A-Za-z_][A-Za-z0-9_]*|\$[0-9A-Fa-f]+|[0-9]+))?$/i);
  if (setSoundTable) {
    const lines = [];
    if (setSoundTable[2]) {
      const loadAreaCount = emitLoadInt8Into("a", setSoundTable[2]);
      if (!loadAreaCount) return { ok: false, handled: true, log: `set sound table areas requires a byte count: ${rawLine}` };
      lines.push(...loadAreaCount, "    ld (AMY_SOUND_AREA_COUNT),a");
    }
    lines.push(`    ld hl,${resolveAddressSymbol(setSoundTable[1])}`);
    lines.push("    call AMY_SET_SOUND_TABLE");
    lines.push("    ld a,1");
    lines.push("    ld (AMY_SOUND_ENABLED),a");
    return { ok: true, handled: true, lines };
  }

  const playSong = line.match(/^play\s+song\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+(once))?$/i);
  if (playSong) {
    const playOnce = !!playSong[2];
    const guardNmi = buildContext?.memoryProfile !== "adam-eos-application";
    return {
      ok: true,
      handled: true,
      lines: [
        // Publish the entire first row before the OS7 frame handler can read it.
        ...(guardNmi ? ["    ld a,(NO_NMI)", "    push af"] : []),
        "    ld a,1",
        ...(guardNmi ? ["    ld (NO_NMI),a"] : []),
        `    ld hl,${resolveAddressSymbol(playSong[1])}`,
        "    ld (AMY_SOUND_ENABLED),a",
        "    ld (AMY_MUSIC_ENABLED),a",
        ...(tinySoundOnceEnabled
          ? [`    call ${playOnce ? "AMY_TINY_SOUND_ONCE_MODE" : "AMY_TINY_SOUND_LOOP_MODE"}`]
          : []),
        "    call AMY_PLAY_SONG",
        ...(guardNmi ? ["    pop af", "    ld (NO_NMI),a"] : [])
      ]
    };
  }

  if (/^stop\s+song$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    xor a", "    ld (AMY_MUSIC_ENABLED),a", "    call AMY_STOP_SONG"] };
  }

  if (/^sound\s+runtime\s+on$/i.test(line) || /^music\s+runtime\s+on$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    ld a,1", "    ld (AMY_SOUND_ENABLED),a"] };
  }

  if (/^sound\s+runtime\s+off$/i.test(line) || /^music\s+runtime\s+off$/i.test(line)) {
    return {
      ok: true,
      handled: true,
      lines: ["    xor a", "    ld (AMY_SOUND_ENABLED),a", "    ld (AMY_MUSIC_ENABLED),a", "    call TURN_OFF_SOUND"]
    };
  }

  if (/^enable\s+spinner$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_ENABLE_SPINNER"] };
  }
  if (/^disable\s+spinner$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_DISABLE_SPINNER"] };
  }
  if (/^reset\s+spinner\s+1$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_RESET_SPINNER1"] };
  }
  if (/^reset\s+spinner\s+2$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_RESET_SPINNER2"] };
  }
  if (/^reset\s+spinners$/i.test(line)) {
    return { ok: true, handled: true, lines: ["    call AMY_RESET_SPINNERS"] };
  }

  const playSounds = line.match(/^play\s+sounds\s+(.+)$/i);
  if (playSounds) {
    const soundExpressions = splitTopLevelCommaExpressions(playSounds[1]);
    if (!soundExpressions || soundExpressions.length < 2) {
      return { ok: false, handled: true, log: `play sounds requires at least two comma-separated byte sound indexes: ${rawLine}` };
    }
    const lines = ["    ld a,1", "    ld (AMY_SOUND_ENABLED),a"];
    for (const expression of soundExpressions) {
      const rangeError = validateSoundIndex(expression);
      if (rangeError) return { ok: false, handled: true, log: rangeError };
      const loadSound = emitLoadInt8Into("b", expression);
      if (!loadSound) return { ok: false, handled: true, log: `play sounds requires byte sound indexes: ${rawLine}` };
      lines.push(...loadSound, ...emitSoundCall("AMY_PLAY_SOUND", expression));
    }
    return { ok: true, handled: true, lines };
  }

  const playSound = line.match(/^play\s+sound\s+(.+)$/i);
  if (playSound) {
    const soundExpressions = splitTopLevelCommaExpressions(playSound[1]);
    if (soundExpressions?.length > 1) {
      return { ok: false, handled: true, log: `play sound accepts one index; use play sounds for a comma-separated list: ${rawLine}` };
    }
    const rangeError = validateSoundIndex(playSound[1]);
    if (rangeError) return { ok: false, handled: true, log: rangeError };
    const loadSound = emitLoadInt8Into("b", playSound[1]);
    if (!loadSound) return { ok: false, handled: true, log: `play sound requires a byte sound index: ${rawLine}` };
    return {
      ok: true,
      handled: true,
      lines: ["    ld a,1", "    ld (AMY_SOUND_ENABLED),a", ...loadSound, ...emitSoundCall("AMY_PLAY_SOUND", playSound[1])]
    };
  }

  const stopSound = line.match(/^stop\s+sound\s+(.+)$/i);
  if (stopSound) {
    const rangeError = validateSoundIndex(stopSound[1]);
    if (rangeError) return { ok: false, handled: true, log: rangeError };
    const loadSound = emitLoadInt8Into("b", stopSound[1]);
    if (!loadSound) return { ok: false, handled: true, log: `stop sound requires a byte sound index: ${rawLine}` };
    return { ok: true, handled: true, lines: [...loadSound, ...emitSoundCall("AMY_STOP_SOUND", stopSound[1])] };
  }

  if (/^stop\s+all(?:\s+sounds?)?$/i.test(line)) {
    return {
      ok: true,
      handled: true,
      lines: ["    xor a", "    ld (AMY_MUSIC_ENABLED),a", "    call AMY_STOP_SONG", "    call AMY_MUTE_ALL"]
    };
  }

  if (/^mute\s+all$/i.test(line)) {
    return {
      ok: true,
      handled: true,
      lines: ["    xor a", "    ld (AMY_MUSIC_ENABLED),a", "    call AMY_MUTE_ALL"]
    };
  }

  const playPcm = line.match(/^play\s+pcm\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+count\s+(.+))?$/i);
  const stopPcm = /^stop\s+pcm$/i.test(line);
  if (playPcm || stopPcm) {
    if (buildContext?.platform && buildContext.platform !== "colecovision-cartridge") {
      return { ok: false, handled: true, log: `PCM requires a standalone ColecoVision cartridge: ${rawLine}` };
    }
    if (stopPcm) return { ok: true, handled: true, lines: ["    call AMY_PCM_STOP"] };
    const label = resolveAddressSymbol(playPcm[1]);
    const literalCount = playPcm[2] ? tryEvaluateCompileTimeNumericExpression(playPcm[2]) : null;
    if (Number.isFinite(literalCount) && (!Number.isInteger(literalCount) || literalCount < 0 || literalCount > 65535)) {
      return { ok: false, handled: true, log: `play pcm count must be 0..65535 packed bytes: ${rawLine}` };
    }
    const count = playPcm[2]
      ? emitLoadInt16IntoHL(playPcm[2], "u16")
      : [`    ld hl,${label}_AMY_PCM_END - ${label}`];
    if (!count) return { ok: false, handled: true, log: `play pcm requires a 16-bit packed byte count: ${rawLine}` };
    return { ok: true, handled: true, lines: [...count, "    ex de,hl", `    ld hl,${label}`, "    call AMY_PCM_START"] };
  }

  // The language reference documents `halt` (stop until the next NMI). It is
  // the bare Z80 instruction: with NMI off it never returns, so `wait` is the
  // statement for ordinary frame timing.
  if (/^halt$/i.test(line)) return { ok: true, handled: true, lines: ["    halt"] };

  const waitAlone = line.match(/^wait$/i);
  const waitVblank = waitAlone
    || line.match(/^wait\s+(.+?)\s+frames?$/i);
  if (waitVblank) {
    const countToken = normalizeExpression(waitVblank[1] || "1");
    const constantCount = typeof tryEvaluateCompileTimeNumericExpression === "function"
      ? tryEvaluateCompileTimeNumericExpression(countToken)
      : null;
    if (Number.isInteger(constantCount)) {
      if (constantCount <= 0) return { ok: true, handled: true, lines: [] };
      if (constantCount > 0xFFFF) return { ok: false, handled: true, log: `wait frames requires a 16-bit frame count: ${rawLine}` };
      return { ok: true, handled: true, lines: [`    ld hl,${constantCount}`, "    call AMY_WAIT_FRAMES_SAFE"] };
    }
    const loadCount = emitLoadInt16IntoHL ? emitLoadInt16IntoHL(countToken) : null;
    if (!loadCount) return { ok: false, handled: true, log: `wait frames requires a 16-bit frame count: ${rawLine}` };
    return {
      ok: true,
      handled: true,
      lines: [
        ...loadCount,
        "    call AMY_WAIT_FRAMES_SAFE"
      ]
    };
  }

  const playDSound = line.match(/^play\s+dsound\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+step\s+(\d+|\$[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*))?$/i);
  if (playDSound) {
    const step = playDSound[2] !== undefined
      ? tryEvaluateCompileTimeNumericExpression(playDSound[2])
      : 0;
    if (!Number.isInteger(step) || step < 0 || step > 255) {
      return { ok: false, handled: true, log: `play dsound step requires a compile-time byte constant: ${rawLine}` };
    }
    return {
      ok: true,
      handled: true,
      lines: [
        // Managed wrapper: NMI off at the VDP for the timed playback, previous state restored
        // afterwards without reading the status, so a pending VBlank is served.
        "    call AMY_VRAM_BEGIN",
        `    ld hl,${resolveAddressSymbol(playDSound[1])}`,
        `    ld c,${step}`,
        "    call AMY_PLAY_DSOUND",
        "    call AMY_VRAM_END"
      ]
    };
  }

  const playTriPcm = line.match(/^play\s+tripcm\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
  const playVoxPcmIndexed = line.match(/^play\s+voxpcm\s+([A-Za-z_][A-Za-z0-9_]*)\[(.+)\]$/i);
  const playVoxPcm = line.match(/^play\s+voxpcm\s+([A-Za-z_][A-Za-z0-9_]*)$/i);
  if (playTriPcm || playVoxPcm || playVoxPcmIndexed) {
    const dataSymbol = playVoxPcmIndexed?.[1] || playVoxPcm?.[1] || playTriPcm[1];
    const player = playVoxPcm || playVoxPcmIndexed
      ? "AMY_PLAY_TRIPCM_SEQUENCE"
      : "AMY_PLAY_TRIPCM";
    const indexedLoad = playVoxPcmIndexed
      ? emitLoadInt8Into("a", playVoxPcmIndexed[2])
      : null;
    if (playVoxPcmIndexed && !indexedLoad) {
      return { ok: false, handled: true, log: `play voxpcm table index must be a byte expression: ${rawLine}` };
    }
    const loadSequence = indexedLoad
      ? [
          ...indexedLoad,
          "    ld l,a",
          "    ld h,0",
          "    add hl,hl",
          `    ld de,${resolveAddressSymbol(dataSymbol)}`,
          "    add hl,de",
          "    ld e,(hl)",
          "    inc hl",
          "    ld d,(hl)",
          "    ex de,hl"
        ]
      : [`    ld hl,${resolveAddressSymbol(dataSymbol)}`];
    const nativeEos = !!buildContext?.capabilities?.includes("eos")
      && !buildContext.capabilities.includes("os7");
    if (nativeEos) {
      return {
        ok: true,
        handled: true,
        lines: [
          "    di",
          ...loadSequence,
          `    call ${player}`
        ]
      };
    }
    return {
      ok: true,
      handled: true,
      lines: [
        // Managed wrapper: NMI off at the VDP for the timed playback, previous state restored
        // afterwards without reading the status, so a pending VBlank is served.
        "    call AMY_VRAM_BEGIN",
        ...loadSequence,
        `    call ${player}`,
        "    call AMY_VRAM_END"
      ]
    };
  }

  return { handled: false };
}
