// CRT persistence of the emulator display: the mixing function is a pure
// function on an RGB565 frame and an RGBA output buffer.
import assert from "node:assert/strict";
import {
  DEFAULT_FRAME_PERSISTENCE,
  FRAME_PERSISTENCE_STORAGE_KEY,
  blendFrameRgb565,
  createFramePersistenceState,
  loadFramePersistenceSettings,
  normalizeFramePersistence,
  saveFramePersistenceSettings
} from "../studio/core/framePersistence.js";

const W = 16;
const H = 4;
const rgb565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
const solid = (value) => new Uint16Array(W * H).fill(value);
// What the recorder's raw display writes (romTestRecorderUi.js, renderRgb565).
const rgb5To8 = Uint8Array.from({ length: 32 }, (_, value) => value * 255 / 31);
const rgb6To8 = Uint8Array.from({ length: 64 }, (_, value) => value * 255 / 63);
function plain(pixels) {
  const out = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach((pixel, index) => {
    out[index * 4] = rgb5To8[(pixel >>> 11) & 0x1F];
    out[index * 4 + 1] = rgb6To8[(pixel >>> 5) & 0x3F];
    out[index * 4 + 2] = rgb5To8[pixel & 0x1F];
    out[index * 4 + 3] = 255;
  });
  return out;
}
const toLinear = (v8) => { const v = v8 / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb8 = (l) => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
const draw = (state, pixels, settings, frame) => {
  const out = new Uint8ClampedArray(W * H * 4);
  const mixed = blendFrameRgb565(state, pixels, W, H, out, settings, frame);
  return { out, mixed };
};

// A varied test frame: every 5-bit and 6-bit channel value appears.
const ramp = new Uint16Array(W * H);
for (let index = 0; index < ramp.length; index += 1) ramp[index] = rgb565(index * 4, 255 - index * 4, (index * 37) & 255);
const allCodes = new Uint16Array(W * H);
for (let index = 0; index < allCodes.length; index += 1) allCodes[index] = ((index & 31) << 11) | (index << 5) | (31 - (index & 31));

// 1. Settings: default is off; bad values fall back; amount is limited.
assert.deepEqual(DEFAULT_FRAME_PERSISTENCE, { mode: "off", amount: 50 });
assert.deepEqual(normalizeFramePersistence(), { mode: "off", amount: 50 });
assert.deepEqual(normalizeFramePersistence({ mode: "ghost", amount: "x" }), { mode: "off", amount: 50 });
assert.deepEqual(normalizeFramePersistence({ mode: "decay", amount: 100 }), { mode: "decay", amount: 95 });
{
  const memory = new Map();
  const storage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  assert.deepEqual(loadFramePersistenceSettings(storage), { mode: "off", amount: 50 });
  saveFramePersistenceSettings({ mode: "average", amount: 50 }, storage);
  assert.ok(memory.has(FRAME_PERSISTENCE_STORAGE_KEY));
  assert.deepEqual(loadFramePersistenceSettings(storage), { mode: "average", amount: 50 });
  memory.set(FRAME_PERSISTENCE_STORAGE_KEY, "{broken");
  assert.deepEqual(loadFramePersistenceSettings(storage), { mode: "off", amount: 50 });
  assert.deepEqual(loadFramePersistenceSettings({ getItem() { throw new Error("denied"); } }), { mode: "off", amount: 50 });
}

// 2. Off: byte-identical to the raw display, whatever came before, and the
//    source frame is never written to.
for (const frame of [ramp, allCodes]) {
  const state = createFramePersistenceState();
  const before = frame.slice();
  draw(state, solid(rgb565(255, 0, 0)), { mode: "average", amount: 50 }, 1);
  const { out, mixed } = draw(state, frame, { mode: "off" }, 2);
  assert.deepEqual(out, plain(frame));
  assert.equal(mixed, false);
  assert.deepEqual(frame, before);
}

// 3. A picture that does not change is drawn exactly as without the effect,
//    in both modes, from the first frame on.
for (const mode of ["average", "decay"]) {
  for (const frame of [ramp, allCodes]) {
    const state = createFramePersistenceState();
    for (let n = 0; n < 4; n += 1) {
      const { out, mixed } = draw(state, frame, { mode, amount: 50 }, n);
      assert.deepEqual(out, plain(frame), `${mode}: still picture, frame ${n}`);
      assert.equal(mixed, false);
    }
  }
}

// 4. Average at 50 %: two alternating pictures give one steady picture, the
//    exact 50/50 mix in linear light, the same on even and odd frames.
{
  const red = rgb565(255, 0, 0);
  const blue = rgb565(0, 0, 255);
  const state = createFramePersistenceState();
  draw(state, solid(red), { mode: "average", amount: 50 }, 0);
  const odd = draw(state, solid(blue), { mode: "average", amount: 50 }, 1);
  const even = draw(state, solid(red), { mode: "average", amount: 50 }, 2);
  assert.equal(odd.mixed, true);
  assert.deepEqual(odd.out, even.out);
  // Half of full light is sRGB 188, not 128 (128 would be a mix of the encoded values).
  assert.deepEqual([...odd.out.slice(0, 4)], [188, 0, 188, 255]);

  // Any pair: every channel is the nearest 8-bit value to the mean light.
  const a = ramp;
  const b = allCodes;
  const s2 = createFramePersistenceState();
  draw(s2, a, { mode: "average", amount: 50 }, 0);
  const ab = draw(s2, b, { mode: "average", amount: 50 }, 1).out;
  const ba = draw(s2, a, { mode: "average", amount: 50 }, 2).out;
  assert.deepEqual(ab, ba);
  const pa = plain(a);
  const pb = plain(b);
  for (let i = 0; i < ab.length; i += 1) {
    if ((i & 3) === 3) { assert.equal(ab[i], 255); continue; }
    const mean = (toLinear(pa[i]) + toLinear(pb[i])) / 2;
    // within one 16-bit rounding step of the exact answer: the nearest code, or its neighbour on a tie
    assert.ok(Math.abs(toLinear(ab[i]) - mean) <= Math.abs(toLinear(toSrgb8(mean)) - mean) + 2 / 65535,
      `channel ${i}: ${pa[i]} + ${pb[i]} gave ${ab[i]}, expected ${toSrgb8(mean)}`);
  }
}

// 5. Average: after one frame of a new still picture, the ghost is gone.
{
  const state = createFramePersistenceState();
  draw(state, ramp, { mode: "average", amount: 50 }, 0);
  assert.equal(draw(state, allCodes, { mode: "average", amount: 50 }, 1).mixed, true);
  const settled = draw(state, allCodes, { mode: "average", amount: 50 }, 2);
  assert.deepEqual(settled.out, plain(allCodes));
  assert.equal(settled.mixed, false);
}

// 6. Decay: a new still picture is approached steadily and reached exactly.
for (const amount of [25, 50, 75, 95]) {
  const state = createFramePersistenceState();
  const from = solid(rgb565(0, 0, 0));
  const to = solid(rgb565(255, 255, 255));
  draw(state, from, { mode: "decay", amount }, 0);
  let last = 0;
  let frames = 0;
  for (;;) {
    frames += 1;
    const { out, mixed } = draw(state, to, { mode: "decay", amount }, frames);
    assert.ok(out[0] >= last, "decay must not go backwards");
    last = out[0];
    if (frames === 1) {
      // first frame after black: (1 - amount) of full light
      const expected = toSrgb8(1 - Math.trunc(amount * 256 / 100) / 256);
      assert.ok(Math.abs(out[0] - expected) <= 1, `decay ${amount}: first frame ${out[0]}, expected ${expected}`);
    }
    if (!mixed) { assert.deepEqual(out, plain(to)); break; }
    assert.ok(frames < 400, `decay ${amount} did not converge`);
  }
  // 95 % needs the most frames; all must settle.
  assert.ok(frames >= 2);
}

// 7. Decay at 50 % on two alternating pictures: 2/3 of the current one and
//    1/3 of the other (so some flicker remains).
{
  const state = createFramePersistenceState();
  const black = solid(0);
  const white = solid(0xFFFF);
  let out;
  for (let n = 0; n < 40; n += 1) out = draw(state, n & 1 ? white : black, { mode: "decay", amount: 50 }, n).out;
  assert.ok(Math.abs(out[0] - toSrgb8(2 / 3)) <= 1, `bright phase ${out[0]}`);
  out = draw(state, black, { mode: "decay", amount: 50 }, 40).out;
  assert.ok(Math.abs(out[0] - toSrgb8(1 / 3)) <= 1, `dark phase ${out[0]}`);
}

// 8. Frame numbers: the same frame again redraws what was shown (a paused
//    picture keeps its mix); a jump (rewind, load) starts afresh.
{
  const state = createFramePersistenceState();
  const settings = { mode: "average", amount: 50 };
  draw(state, solid(rgb565(255, 0, 0)), settings, 10);
  const shown = draw(state, solid(rgb565(0, 0, 255)), settings, 11).out;
  assert.deepEqual(draw(state, solid(rgb565(0, 0, 255)), settings, 11).out, shown);
  const jumped = draw(state, ramp, settings, 3);
  assert.deepEqual(jumped.out, plain(ramp));
  assert.equal(jumped.mixed, false);
  // a change of size also starts afresh
  const small = new Uint8ClampedArray(4 * 4);
  assert.equal(blendFrameRgb565(state, new Uint16Array(4).fill(0xFFFF), 2, 2, small, settings, 4), false);
  assert.deepEqual([...small.slice(0, 4)], [255, 255, 255, 255]);
}

console.log("frame persistence: ok");
