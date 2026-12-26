const ramLayouts = {
  colecovision_legacy_sdcc: {
    id: "colecovision_legacy_sdcc",
    label: "ColecoVision Legacy SDCC",
    userRamStart: 0x7132,
    userRamEndExclusive: 0x73B8,
    stackTop: 0x73B9,
    recommendedStackReserveBytes: 64,
    reserved: [
      { start: 0x7000, endExclusive: 0x7020, label: "_buffer32" },
      { start: 0x7020, endExclusive: 0x702B, label: "snd_addr" },
      { start: 0x702B, endExclusive: 0x707C, label: "snd_areas (8 x 10-byte slots + terminator)" },
      { start: 0x707C, endExclusive: 0x7080, label: "reserved gap / alignment" },
      { start: 0x7080, endExclusive: 0x7091, label: "Amy runtime state" },
      { start: 0x7091, endExclusive: 0x7092, label: "Amy sprite count" },
      { start: 0x7092, endExclusive: 0x7112, label: "Amy sprite shadow" },
      { start: 0x7112, endExclusive: 0x7132, label: "Amy tiny sound state (2 x 16-byte slots)" },
      { start: 0x73C4, endExclusive: 0x73FC, label: "BIOS/getput11 shadow state" }
    ]
  },
  "adam-eos-application": {
    id: "adam-eos-application",
    label: "ADAM Native EOS Application",
    userRamStart: 0x2100,
    userRamEndExclusive: 0x2F00,
    reserved: [
      { start: 0x2000, endExclusive: 0x2020, label: "AMY_BUFFER32 native EOS scratch" },
      { start: 0x2020, endExclusive: 0x2100, label: "Amy native EOS runtime state" },
      { start: 0x2F00, endExclusive: 0x3000, label: "Amy native EOS stack page (SP starts at $2FF0)" }
    ]
  },
  "adam-os7-eos-drivers": {
    id: "adam-os7-eos-drivers",
    label: "ADAM OS7 + EOS Hybrid",
    userRamStart: 0x2100,
    userRamEndExclusive: 0x4000,
    reserved: [
      { start: 0x2000, endExclusive: 0x2100, label: "ADAM hybrid loader/runtime reserve" },
      { start: 0x4000, endExclusive: 0x4D00, label: "EOS named-file FCB and workspace" },
      { start: 0x7000, endExclusive: 0x7400, label: "OS7 and Amy compatibility runtime state" }
    ]
  }
};

function cloneLayout(layout) {
  return {
    ...layout,
    reserved: (layout.reserved || []).map((region) => ({ ...region }))
  };
}

export function buildColecoLegacyRuntimeMap(capabilities = null) {
  const caps = capabilities || {};
  const needsSound = !!caps.needsSound;
  const needsMusic = !!caps.needsMusic;
  const needsSprites = !!caps.needsSprites;
  const needsSpriteFlicker = !!caps.needsSpriteFlicker;
  const needsControllers = !!caps.needsControllers;
  const controllerBackend = String(caps.controllerBackend || "amy");
  const usesJoypadPressed1 = !!caps.usesJoypadPressed1;
  const usesJoypadPressed2 = !!caps.usesJoypadPressed2;
  const usesJoypadReleased1 = !!caps.usesJoypadReleased1;
  const usesJoypadReleased2 = !!caps.usesJoypadReleased2;
  const needsSpinner = !!caps.needsSpinner;
  const needsFrameCounter = !!caps.needsFrameCounter;
  const needsNmi = !!caps.needsNmi;
  const needsNmiFlagShadow = !!caps.needsNmiFlagShadow;
  const needsVdpStatusShadow = !!caps.needsVdpStatusShadow;
  const needsVdpGuardPending = !!caps.needsVdpGuardPending;
  const needsUserFrameHook = !!caps.needsUserFrameHook;
  const needsAmyTimers = !!caps.needsAmyTimers;
  const needs120c = !!caps.needs120c;
  const needsBackdropShadow = !!caps.needsBackdropShadow;
  const needsSleepState = !!caps.needsSleepState;
  // External song tables are resolved after Amy variables are allocated. A
  // `play song` project can therefore reveal sndtiny_1/2 too late for the
  // transpiler unless music conservatively reserves both Tiny Sound slots.
  const needsTinySound = !!caps.needsTinySound || !!caps.usesTinySound || needsMusic;
  const needsExomizer = !!caps.needsExomizer;
  const needsUpkr = !!caps.needsUpkr;
  const needsVoiceQueue = !!caps.needsVoiceQueue;
  const needsEnlargePattern = !!caps.needsEnlargePattern;
  const needsRuntimeState =
    needsControllers ||
    needsSpinner ||
    needsSound ||
    needsMusic ||
    needsFrameCounter ||
    needsNmi ||
    needsNmiFlagShadow ||
    needsVdpStatusShadow ||
    needsUserFrameHook ||
    needsAmyTimers ||
    needsSleepState ||
    needsBackdropShadow ||
    needsVoiceQueue;

  const needsSoundState = !!caps.needsSoundState || needsSound || needsMusic;

  const usesFixedEnlargeBuffer = needsEnlargePattern && !needsSound;
  const workBufferEnd = usesFixedEnlargeBuffer ? 0x7028 : 0x7020;
  const reserved = [
    { start: 0x7000, endExclusive: workBufferEnd, label: usesFixedEnlargeBuffer ? "OS7 ENLARGE work buffer (40 bytes)" : "_buffer32" }
  ];
  const addresses = {
    buffer32: 0x7000,
    os7_work_buffer: 0x7000
  };
  let current = workBufferEnd;

  if (needsSound) {
    const soundAreaCount = Math.max(8, Math.min(32, Number.isInteger(caps.soundAreaCount) ? caps.soundAreaCount : 0));
    const soundAreasEnd = 0x702B + (soundAreaCount * 10) + 1;
    const alignedSoundEnd = (soundAreasEnd + 3) & ~3;
    addresses.snd_addr = 0x7020;
    addresses.snd_areas = 0x702B;
    reserved.push(
      { start: 0x7020, endExclusive: 0x702B, label: "snd_addr" },
      { start: 0x702B, endExclusive: soundAreasEnd, label: `snd_areas (${soundAreaCount} x 10-byte slots + terminator)` }
    );
    if (alignedSoundEnd > soundAreasEnd) {
      reserved.push({ start: soundAreasEnd, endExclusive: alignedSoundEnd, label: "reserved gap / alignment" });
    }
    current = alignedSoundEnd;
  }

  if (needsRuntimeState) {
    addresses.no_nmi = current;
    addresses.vdp_status = current + 1;
    addresses.nmi_flag = current + 2;
    current += 3;
    if (needsVdpGuardPending) {
      addresses.vdp_guard_pending = current++;
    }
    reserved.push({
      start: addresses.no_nmi,
      endExclusive: current,
      label: needsVdpGuardPending ? "Amy runtime state + VDP guard pending" : "Amy runtime state"
    });
  }

  if (needsBackdropShadow) {
    addresses.vdp_r7_shadow = current;
    reserved.push({ start: current, endExclusive: current + 1, label: "Amy VDP R7 backdrop shadow" });
    current += 1;
  }

  if (needs120c) {
    addresses.effect_120c_enabled = current;
    addresses.effect_120c_phase = current + 1;
    reserved.push({ start: current, endExclusive: current + 2, label: "Amy 120-color effect state" });
    current += 2;
  }

  if (needsControllers) {
    if (controllerBackend === "bios_decoder" || controllerBackend === "bios_cont_scan_compact") {
      const start = current;
      for (const port of [1, 2]) {
        if (caps[`decoderNeedsJoypad${port}`]) addresses[`joypad_${port}`] = current++;
        if (caps[`decoderNeedsKeypad${port}`]) addresses[`keypad_${port}`] = current++;
      }
      reserved.push({ start, endExclusive: current, label: "Amy controller state (BIOS DECODER)" });
    } else {
      addresses.joypad_1 = current;
      addresses.keypad_1 = current + 1;
      addresses.joypad_2 = current + 2;
      addresses.keypad_2 = current + 3;
      reserved.push({ start: current, endExclusive: current + 4, label: "Amy controller state" });
      current += 4;
    }
  }

  if (needsVoiceQueue) {
    addresses.voice_module = current;
    addresses.voice_pointer = current + 1;
    reserved.push({ start: current, endExclusive: current + 3, label: "Amy SP0256 voice queue state" });
    current += 3;
  }

  if (usesJoypadPressed1 || usesJoypadReleased1) {
    const start = current;
    addresses.joypad_previous_1 = current;
    current += 1;
    if (usesJoypadPressed1) addresses.joypad_pressed_1 = current++;
    if (usesJoypadReleased1) addresses.joypad_released_1 = current++;
    reserved.push({ start, endExclusive: current, label: "Amy joypad 1 edge state" });
  }
  if (usesJoypadPressed2 || usesJoypadReleased2) {
    const start = current;
    addresses.joypad_previous_2 = current;
    current += 1;
    if (usesJoypadPressed2) addresses.joypad_pressed_2 = current++;
    if (usesJoypadReleased2) addresses.joypad_released_2 = current++;
    reserved.push({ start, endExclusive: current, label: "Amy joypad 2 edge state" });
  }

  if (needsSleepState) {
    addresses.sleep_idle_ticks = current;
    reserved.push({ start: current, endExclusive: current + 2, label: "Amy menu sleep inactivity counter" });
    current += 2;
  }

  if (needsSpinner) {
    addresses.spinner_enabled = current;
    reserved.push({ start: current, endExclusive: current + 1, label: "Amy spinner enable flag" });
    current += 1;
  }

  if (needsSoundState) {
    addresses.sound_enabled = current;
    addresses.music_enabled = current + 1;
    addresses.music_pointer = current + 2;
    addresses.music_counter = current + 4;
    addresses.sound_area_count = current + 6;
    addresses.sound_table_pointer = current + 7;
    addresses.screen_view_pointer = current + 9;
    reserved.push({ start: current, endExclusive: current + 11, label: "Amy sound/music runtime state" });
    current += 11;
  }

  // OS7 ENLARGE uses 40 bytes through the cartridge-header work-buffer
  // pointer. SOUND_INIT owns $7020-$702A, so move only this conflicting
  // combination into compiler-managed RAM instead of rejecting it or
  // corrupting the fixed BIOS sound state.
  if (needsEnlargePattern && needsSound) {
    addresses.os7_work_buffer = current;
    reserved.push({ start: current, endExclusive: current + 40, label: "OS7 ENLARGE work buffer (40 bytes)" });
    current += 40;
  }

  if (needsSpriteFlicker) {
    addresses.sprite_flicker_enabled = current;
    addresses.sprite_flicker_phase = current + 1;
    reserved.push({ start: current, endExclusive: current + 2, label: "Amy sprite flicker state" });
    current += 2;
  }

  if (caps.needsPcm) {
    addresses.pcm_pointer = current;
    addresses.pcm_remaining = current + 2;
    addresses.pcm_carrier = current + 4;
    reserved.push({ start: current, endExclusive: current + 9, label: "Amy PCM state and PSG carrier" });
    current += 9;
  }
  if (caps.needsSampledVoice) {
    addresses.sample_voice_line = current;
    addresses.sample_voice_bias = current + 2;
    addresses.sample_voice_gap = current + 3;
    addresses.sample_voice_delay = current + 4;
    reserved.push({ start: current, endExclusive: current + 5, label: "Amy sampled voice sequencer" });
    current += 5;
  }
  const lowRuntimeEnd = current;

  if (needsSprites) {
    addresses.sprite_count = current;
    addresses.sprite_table = current + 1;
    reserved.push(
      { start: current, endExclusive: current + 1, label: "Amy sprite count" },
      { start: current + 1, endExclusive: current + 0x81, label: "Amy sprite shadow" }
    );
    current += 0x81;
  }

  if (needsTinySound) {
    addresses.tinysound_slot_1 = current;
    addresses.tinysound_slot_2 = current + 0x10;
    reserved.push({ start: current, endExclusive: current + 0x20, label: "Amy tiny sound state (2 x 16-byte slots)" });
    current += 0x20;
  }

  if (needsExomizer) {
    const aligned = (current + 0xff) & ~0xff;
    if (aligned > current) {
      reserved.push({ start: current, endExclusive: aligned, label: "Exomizer alignment gap" });
    }
    addresses.exomizer_table = aligned;
    reserved.push({ start: aligned, endExclusive: aligned + 156, label: "Exomizer 2 temporary table" });
    current = aligned + 156;
  }

  if (needsUpkr) {
    const aligned = (current + 0xff) & ~0xff;
    if (aligned > current) {
      reserved.push({ start: current, endExclusive: aligned, label: "UPKR alignment gap" });
    }
    addresses.upkr_probs = aligned;
    reserved.push({ start: aligned, endExclusive: aligned + 322, label: "UPKR probability workspace" });
    current = aligned + 322;
  }

  if (needsFrameCounter) {
    addresses.frame_counter = 0x73BA;
    reserved.push({ start: 0x73BA, endExclusive: 0x73BC, label: "Amy frame counter (reusing Pascal parameter area)" });
  }

  reserved.push({ start: 0x73C4, endExclusive: 0x73FC, label: "BIOS/getput11 shadow state" });

  return {
    addresses,
    lowRuntimeEnd,
    reserved,
    userRamStart: current,
    userRamEndExclusive: 0x73B8,
    stackTop: 0x73B9,
    recommendedStackReserveBytes: 64
  };
}

function buildColecoLegacyLayout(capabilities = null) {
  if (!capabilities) {
    return cloneLayout(ramLayouts.colecovision_legacy_sdcc);
  }
  const runtime = buildColecoLegacyRuntimeMap(capabilities);
  return {
    ...ramLayouts.colecovision_legacy_sdcc,
    userRamStart: runtime.userRamStart,
    userRamEndExclusive: runtime.userRamEndExclusive,
    reserved: runtime.reserved.map((region) => ({ ...region }))
  };
}

// Super Game Module: the 24 KB of expansion RAM at $2000-$7FFF replaces the
// console's 1 KB. OS7 and the Amy runtime keep their addresses at $7000 and up
// (the startup code copies them across), and program variables get $2000-$6FFF.
export const SGM_USER_RAM_START = 0x2000;
export const SGM_USER_RAM_END_EXCLUSIVE = 0x7000;

function buildColecoSgmLayout(capabilities = null) {
  const legacy = buildColecoLegacyLayout(capabilities || {});
  return {
    ...legacy,
    id: "colecovision-sgm",
    label: "ColecoVision + Super Game Module RAM",
    userRamStart: SGM_USER_RAM_START,
    userRamEndExclusive: SGM_USER_RAM_END_EXCLUSIVE,
    // The stack still grows down from $73B9 toward the end of the runtime state.
    stackFloor: legacy.userRamStart,
    reserved: [
      ...legacy.reserved,
      { start: legacy.userRamStart, endExclusive: 0x73B8, label: "OS7 stack space (former 1 KB user window)" }
    ]
  };
}

export function getRamLayout(profileId, capabilities = null) {
  if (profileId === "colecovision-sgm") return buildColecoSgmLayout(capabilities);
  if (profileId === "colecovision_legacy_sdcc"
    || profileId === "colecovision-cartridge"
    || profileId === "colecovision-megacart"
    || profileId === "colecovision-fujinet"
    || profileId === "colecovision-fujinet-appbank") {
    return buildColecoLegacyLayout(capabilities);
  }
  if (profileId === "adam-eos-application") {
    const layout = cloneLayout(ramLayouts[profileId]);
    const needsExomizer = !!capabilities?.needsExomizer;
    const needsUpkr = !!capabilities?.needsUpkr;
    let codecRam = 0x2100;
    const runtimeAddresses = { buffer32: 0x2000 };
    if (needsExomizer) {
      runtimeAddresses.exomizerTable = codecRam;
      layout.reserved.push({ start: codecRam, endExclusive: codecRam + 156, label: "Exomizer 2 temporary table" });
      codecRam += 156;
    }
    if (needsUpkr) {
      codecRam = (codecRam + 0xff) & ~0xff;
      runtimeAddresses.upkrProbs = codecRam;
      layout.reserved.push({ start: codecRam, endExclusive: codecRam + 322, label: "UPKR probability workspace" });
      codecRam += 322;
    }
    if (needsExomizer || needsUpkr) layout.userRamStart = codecRam;
    return {
      ...layout,
      runtimeAddresses: {
        ...runtimeAddresses,
        vdpRegister1Shadow: 0xFD62,
        spritePatternShadow: 0xFD66,
        nameTableShadow: 0xFD68,
        patternTableShadow: 0xFD6A,
        colorTableShadow: 0xFD6C
      }
    };
  }
  return ramLayouts[profileId] ? cloneLayout(ramLayouts[profileId]) : null;
}

export { ramLayouts };
