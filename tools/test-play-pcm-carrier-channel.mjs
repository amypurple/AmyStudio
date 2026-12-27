#!/usr/bin/env node
// While a PCM clip plays, OS7 PLAY_SOUNDS must be given the PCM carrier for TONE 3 (the DAC
// channel). OS7 keeps its channel pointers at $7022 (noise), $7024, $7026, $7028 (tones 1 to 3).
// At cd3b01a AMY_PCM_PLAY_SOUNDS swapped the carrier into $7026: the song's tone-2 voice was
// replaced by a period-1 tone at the sample level and tone 3 was muted at every NMI.
// This test reads the bytes OS7 sends to the PSG inside the NMI, not the pointer.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileAmy, loadSymbols, bootRom, biosBytes } from "./nmi-race-support.mjs";

const temp = mkdtempSync(join(tmpdir(), "amy-pcm-carrier-"));
try {
  writeFileSync(join(temp, "tone.pcm4"), new Uint8Array(4000).map((_, index) => ((index >> 2) & 1 ? 0x2D : 0xD2)));
  writeFileSync(join(temp, "carrier.alexis"), `cartridge "PCM CARRIER/TEST/2026"
asset Clip from "@project/tone.pcm4" codec raw
u8 Stage = 0
  tile screen
  set sound table SndTable areas 2
  screen on
  play sounds 1, 2
  wait 5 frames
  Stage = 1
  play pcm Clip
Idle:
  wait
  goto Idle
asm {
SndTable:
    dw V1,$702B
    dw V2,$7035
    dw 0
V1:
    db $40,$60,$31,200,$58
V2:
    db $80,$80,$32,200,$98
}
`);
  compileAmy(join(temp, "carrier.alexis"), join(temp, "carrier.rom"), join(temp, "carrier.sym"), { extraArgs: ["--project-dir", temp] });
  const symbols = loadSymbols(join(temp, "carrier.sym"));
  const bios = biosBytes();
  const core = await bootRom(new Uint8Array(readFileSync(join(temp, "carrier.rom"))));
  try {
    const stage = () => core.readRam(symbols.AMY_UVAR_Stage, 1)[0];
    // PSG bytes written by OS7 (out ($FF),a below $2000) during one NMI.
    const nmiWrites = () => {
      core.setExecuteBreakpoint(symbols.Nmi);
      let hit = false;
      for (let frame = 0; frame < 10 && !hit; frame += 1) hit = core.runFrame().breakpointHit;
      core.clearAllBreakpoints();
      assert.ok(hit, "no NMI");
      const sp = core.getSp();
      const bytes = [];
      core.stepInstruction();
      for (let step = 0; step < 200000 && (core.getSp() <= sp - 2 || core.getPc() < 0x2000); step += 1) {
        const pc = core.getPc();
        if (pc < 0x2000 && bios[pc] === 0xD3 && bios[pc + 1] === 0xFF) bytes.push(core.getCpuState().af >> 8);
        core.stepInstruction();
      }
      return bytes;
    };
    const channelOf = (bytes) => {
      const seen = {};
      for (const value of bytes) if (value & 0x80) seen[["t1p", "t1v", "t2p", "t2v", "t3p", "t3v", "nc", "nv"][(value >> 4) & 7]] = value & 15;
      return seen;
    };
    for (let frame = 0; frame < 2000 && stage() !== 0; frame += 1) core.runFrame();
    for (let frame = 0; frame < 600 && stage() !== 1; frame += 1) core.runFrame();
    assert.equal(stage(), 1, "clip did not start");
    nmiWrites();
    let carrierFrames = 0;
    for (let frame = 0; frame < 3; frame += 1) {
      const bytes = nmiWrites();
      const text = bytes.map((value) => `$${value.toString(16).toUpperCase().padStart(2, "0")}`).join(" ");
      const seen = channelOf(bytes);
      assert.equal(seen.t1v, 3, `tone 1 keeps its note during the clip: ${text}`);
      assert.equal(seen.t2v, 3, `tone 2 keeps its note during the clip (it received the PCM carrier at cd3b01a): ${text}`);
      assert.equal(seen.t2p, 0, `tone 2 keeps its period during the clip: ${text}`);
      assert.equal(seen.t3p, 1, `tone 3 is the PCM carrier (period 1) during the clip: ${text}`);
      assert.notEqual(seen.t3v, undefined, `tone 3 level is written during the clip: ${text}`);
      carrierFrames += 1;
    }
    console.log(`play pcm carrier channel: PASS (${carrierFrames} NMIs: tones 1 and 2 keep the music, tone 3 carries the clip)`);
  } finally {
    core.destroy();
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
