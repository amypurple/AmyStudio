import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { GearcolecoTestCore, GEARCOLECO_TEST_REGION } from "../studio/core/gearcolecoTestCore.js";

const bios = readFileSync(process.env.AMY_COLECO_BIOS || process.env.COLECO_BIOS
  || new URL("../studio/bios/colecovision.rom", import.meta.url));
const rasterPath = process.argv[2];
const raster = rasterPath ? readFileSync(rasterPath) : null;

function toneRom({ period = 254, attenuation = 0, noise = false } = {}) {
  const rom = new Uint8Array(0x4000).fill(0xff);
  rom.fill(0, 0, 0x24);
  rom.set([0x55, 0xaa], 0);
  rom.set([0x24, 0x80], 10);
  const writes = [0x9f, 0xbf, 0xdf, 0xff];
  if (noise) writes.push(0xe4, 0xf0 | attenuation);
  else writes.push(0x80 | (period & 15), period >> 4, 0x90 | attenuation);
  // DI, followed by LD A/value and OUT to the PSG for each write.
  rom.set([0xf3, ...writes.flatMap(value => [0x3e, value, 0xd3, 0xff]), 0x18, 0xfe], 0x24);
  return rom;
}

async function load(rom, region = GEARCOLECO_TEST_REGION.NTSC) {
  const core = await GearcolecoTestCore.create({ seed: 0x629 });
  try {
    core.loadBios(bios);
    core.loadRom(rom, { region });
    return core;
  } catch (error) {
    core.destroy();
    throw error;
  }
}

async function rms(options, model = "sn76489") {
  const core = await load(toneRom(options));
  try {
    assert.equal(core.getPsgModel(), "sn76489");
    core.setPsgModel(model);
    assert.equal(core.getPsgModel(), model);
    for (let frame = 0; frame < 120; frame++) core.runFrame();
    let sum = 0, power = 0, count = 0;
    for (let frame = 0; frame < 60; frame++) {
      core.runFrame();
      const { samples, sampleRate } = core.getAudioFrame();
      assert.equal(sampleRate, 44100);
      for (let i = 0; i < samples.length; i += 2) {
        const sample = samples[i];
        sum += sample;
        power += sample * sample;
        count++;
      }
    }
    assert.ok(count > 0, "PSG produced no samples");
    return Math.sqrt(power / count - (sum / count) ** 2);
  } finally {
    core.destroy();
  }
}

const full = await rms({});
const attenuation = 20 * Math.log10((await rms({ attenuation: 10 })) / full);
const noise = 20 * Math.log10((await rms({ noise: true })) / full);
assert.ok(Math.abs(attenuation + 20) < 0.4, `Attenuation 10: ${attenuation} dB`);
assert.ok(Math.abs(noise) < 1, `White noise: ${noise} dB relative to tone`);
for (const period of [6, 7, 8]) {
  assert.ok(await rms({ period }) > 20, `SN76489 period ${period} should oscillate`);
  assert.ok(await rms({ period }, "blargg") < 2, `Legacy period ${period} should stay silent`);
}
console.log(`PSG: attenuation 10 ${attenuation.toFixed(2)} dB, noise ${noise.toFixed(2)} dB, periods 6–8 oscillate`);

function replay(core) {
  return Array.from({ length: 8 }, () => {
    const previous = core.getMasterClockCycles();
    core.runFrame();
    const { pixels } = core.getFramebufferView();
    const { samples } = core.getAudioFrame();
    const hash = createHash("sha256")
      .update(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength))
      .update(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength))
      .digest("hex");
    return [core.getMasterClockCycles() - previous, hash];
  });
}

for (const [profile, region, line, frame] of [
  ["stock", GEARCOLECO_TEST_REGION.NTSC, 228, 59736],
  ["stock", GEARCOLECO_TEST_REGION.PAL, 228, 71364],
  ["f18a", GEARCOLECO_TEST_REGION.NTSC, 227.3727, 59685.334],
  [227.5, GEARCOLECO_TEST_REGION.NTSC, 227.5, 59605]
]) {
  const core = await load(toneRom(), region);
  try {
    core.setVideoTiming(profile);
    const timing = core.getVideoTiming();
    assert.ok(Math.abs(timing.cyclesPerLine - line) < 0.002);
    assert.ok(Math.abs(timing.cyclesPerFrame - frame) < 0.01);
    for (let i = 0; i < 70; i++) core.runFrame();
    const previous = core.getMasterClockCycles();
    for (let i = 0; i < 60; i++) core.runFrame();
    const cycles = (core.getMasterClockCycles() - previous) / 60;
    assert.ok(Math.abs(cycles - frame) < 0.2, `${profile}: ${cycles} cycles per frame`);
    const state = core.saveState();
    const expected = replay(core);
    core.runFrame();
    core.runFrame();
    core.runFrame();
    core.loadState(state);
    assert.deepEqual(replay(core), expected, `${profile}: rewind changed pixels, audio or cycle timing`);
    console.log(`Raster ${profile}/${region}: ${cycles.toFixed(3)} cycles/frame, rewind identical`);
  } finally {
    core.destroy();
  }
}

if (raster) {
  async function edges(profile, enabled) {
    const core = await load(raster);
    try {
      core.setVideoTiming(profile);
      core.setMidLineRegisterEffects(enabled);
      assert.equal(core.getVideoTiming().midLineRegisterEffects, enabled);
      for (let i = 0; i < 240; i++) core.runFrame();
      const { width, height, pixels } = core.getFramebufferView();
      const positions = [];
      for (let y = 5; y < Math.min(height, 135); y++) {
        const row = pixels.subarray(y * width, (y + 1) * width);
        if (row[32] === row[width - 33]) continue;
        const edge = row.findIndex((color, x) => x > 32 && color !== row[32]);
        if (edge >= 33 && edge < width - 33) positions.push(edge);
      }
      const counts = new Map();
      for (const position of positions) counts.set(position, (counts.get(position) ?? 0) + 1);
      return {
        rows: positions.length,
        dominant: Math.max(0, ...counts.values()),
        span: positions.length ? Math.max(...positions) - Math.min(...positions) : 0
      };
    } finally {
      core.destroy();
    }
  }
  const stock = await edges("stock", true);
  const f18a = await edges("f18a", true);
  const disabled = await edges("stock", false);
  assert.ok(stock.dominant >= 100, "stock raster edge should be nearly vertical");
  assert.ok(f18a.rows >= 35 && f18a.span >= 15, "F18A raster edge should step across scanlines");
  assert.ok(disabled.rows < 10, "disabling mid-line effects should suppress the raster edge");
  console.log(`Register 7: ${stock.dominant} rows at the stock edge, F18A edges span ${f18a.span} px, disabled ${disabled.rows} rows`);
}
