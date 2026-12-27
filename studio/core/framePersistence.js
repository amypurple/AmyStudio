// CRT persistence for the emulator display (presentation only).
//
// A CRT television, with the eye behind it, mixes pictures that alternate
// every frame: two pictures shown in turn for more colours (`120 colors on`),
// sprite flicker, raster colours that move one line a frame. A flat monitor
// shows each frame alone. This module mixes the previous picture into the one
// being put on the canvas.
//
// It works on the RGB565 framebuffer copy that is about to be drawn and writes
// RGBA for the canvas. It never touches the emulator core, the framebuffer
// that tests hash, or the video/GIF exporters, which read the core directly.
//
// The mix is made in linear light (a tube adds light, and so does the eye over
// two frames): each channel goes through the sRGB curve to 16 bits, is mixed
// there, and comes back. A picture that does not change is drawn exactly as
// without the effect.
//
//   average: shown = current x (1 - a) + previous frame x a
//            At a = 50 % two alternating pictures give one steady picture,
//            their exact 50/50 mix. A moving object leaves one ghost.
//   decay:   shown = current x (1 - a) + previous shown x a
//            Fades like phosphor, longer trails; two alternating pictures
//            keep some flicker (at 50 %: 2/3 of one, 1/3 of the other).

export const FRAME_PERSISTENCE_STORAGE_KEY = "amy-studio.emulator-display.v1";
export const FRAME_PERSISTENCE_MODES = Object.freeze(["off", "average", "decay"]);
export const DEFAULT_FRAME_PERSISTENCE = Object.freeze({ mode: "off", amount: 50 });
export const FRAME_PERSISTENCE_MAX_AMOUNT = 95;

// Same 5/6-bit to 8-bit expansion as the recorder's raw display.
const RGB5_TO_8 = Uint8Array.from({ length: 32 }, (_, value) => value * 255 / 31);
const RGB6_TO_8 = Uint8Array.from({ length: 64 }, (_, value) => value * 255 / 63);

function srgbToLinear(value8) {
  const v = value8 / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

const LINEAR_OF_8 = Uint16Array.from({ length: 256 }, (_, value) => Math.round(srgbToLinear(value) * 65535));
const LINEAR_OF_5 = Uint16Array.from({ length: 32 }, (_, value) => LINEAR_OF_8[RGB5_TO_8[value]]);
const LINEAR_OF_6 = Uint16Array.from({ length: 64 }, (_, value) => LINEAR_OF_8[RGB6_TO_8[value]]);
// Linear 16-bit value to the nearest 8-bit sRGB value.
const SRGB8_OF_LINEAR = (() => {
  const table = new Uint8Array(65536);
  let code = 0;
  for (let linear = 0; linear < 65536; linear += 1) {
    while (code < 255 && linear - LINEAR_OF_8[code] > LINEAR_OF_8[code + 1] - linear) code += 1;
    table[linear] = code;
  }
  return table;
})();

export function normalizeFramePersistence(settings = {}) {
  const mode = FRAME_PERSISTENCE_MODES.includes(settings?.mode) ? settings.mode : DEFAULT_FRAME_PERSISTENCE.mode;
  const raw = Number(settings?.amount);
  const amount = Number.isFinite(raw)
    ? Math.max(0, Math.min(FRAME_PERSISTENCE_MAX_AMOUNT, Math.round(raw)))
    : DEFAULT_FRAME_PERSISTENCE.amount;
  return { mode, amount };
}

export function loadFramePersistenceSettings(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(FRAME_PERSISTENCE_STORAGE_KEY);
    return normalizeFramePersistence(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_FRAME_PERSISTENCE };
  }
}

export function saveFramePersistenceSettings(settings, storage = globalThis.localStorage) {
  const normalized = normalizeFramePersistence(settings);
  try {
    storage?.setItem(FRAME_PERSISTENCE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Storage full or unavailable: the setting lasts for this page only.
  }
  return normalized;
}

export function createFramePersistenceState() {
  return { width: 0, height: 0, mode: "off", frame: null, previous: null, light: null, shown: null };
}

export function resetFramePersistence(state) {
  if (!state) return;
  state.width = 0;
  state.height = 0;
  state.frame = null;
  state.previous = null;
  state.light = null;
  state.shown = null;
}

function writePlain(pixels, rgba) {
  for (let index = 0, offset = 0; index < pixels.length; index += 1, offset += 4) {
    const pixel = pixels[index];
    rgba[offset] = RGB5_TO_8[(pixel >>> 11) & 0x1F];
    rgba[offset + 1] = RGB6_TO_8[(pixel >>> 5) & 0x3F];
    rgba[offset + 2] = RGB5_TO_8[pixel & 0x1F];
    rgba[offset + 3] = 255;
  }
}

/**
 * Convert an RGB565 frame to RGBA for display, mixed with the picture before it.
 *
 * @param {object} state        from createFramePersistenceState(); holds the history
 * @param {Uint16Array} pixels  the frame, RGB565; never modified
 * @param {number} width
 * @param {number} height
 * @param {Uint8ClampedArray|Uint8Array} rgba  width x height x 4, written
 * @param {object} settings     { mode: "off" | "average" | "decay", amount: 0..95 }
 * @param {number|null} frame   the emulator's frame number, if known. The history is
 *                              used only when this is the frame after the last one
 *                              drawn; the same number again redraws what was shown
 *                              (a paused picture keeps its mix); any other number
 *                              (rewind, load, reset) starts afresh.
 * @returns {boolean} true when the picture written differs from the plain frame
 */
export function blendFrameRgb565(state, pixels, width, height, rgba, settings, frame = null) {
  const { mode, amount } = normalizeFramePersistence(settings);
  const count = width * height;
  if (mode === "off" || amount <= 0 || !state) {
    resetFramePersistence(state);
    writePlain(pixels, rgba);
    return false;
  }
  const fresh = state.width !== width || state.height !== height || state.mode !== mode || !state.previous;
  if (!fresh && frame !== null && frame === state.frame && state.shown) {
    rgba.set(state.shown);
    return true;
  }
  const consecutive = !fresh && (frame === null || state.frame === null || frame === state.frame + 1);
  if (fresh) {
    state.width = width;
    state.height = height;
    state.mode = mode;
    state.previous = new Uint16Array(count);
    state.light = mode === "decay" ? new Uint16Array(count * 3) : null;
    state.shown = new Uint8ClampedArray(count * 4);
  }
  state.frame = frame;
  const previous = state.previous;
  if (!consecutive) {
    writePlain(pixels, rgba);
    previous.set(pixels);
    if (state.light) {
      const light = state.light;
      for (let index = 0, at = 0; index < count; index += 1, at += 3) {
        const pixel = pixels[index];
        light[at] = LINEAR_OF_5[(pixel >>> 11) & 0x1F];
        light[at + 1] = LINEAR_OF_6[(pixel >>> 5) & 0x3F];
        light[at + 2] = LINEAR_OF_5[pixel & 0x1F];
      }
    }
    state.shown.set(rgba.subarray(0, count * 4));
    return false;
  }
  const weightPrevious = Math.trunc(amount * 256 / 100);
  const weightCurrent = 256 - weightPrevious;
  let mixed = false;
  if (mode === "average") {
    for (let index = 0, offset = 0; index < count; index += 1, offset += 4) {
      const pixel = pixels[index];
      const before = previous[index];
      if (pixel === before) {
        rgba[offset] = RGB5_TO_8[(pixel >>> 11) & 0x1F];
        rgba[offset + 1] = RGB6_TO_8[(pixel >>> 5) & 0x3F];
        rgba[offset + 2] = RGB5_TO_8[pixel & 0x1F];
      } else {
        mixed = true;
        previous[index] = pixel;
        rgba[offset] = SRGB8_OF_LINEAR[(LINEAR_OF_5[(pixel >>> 11) & 0x1F] * weightCurrent
          + LINEAR_OF_5[(before >>> 11) & 0x1F] * weightPrevious + 128) >>> 8];
        rgba[offset + 1] = SRGB8_OF_LINEAR[(LINEAR_OF_6[(pixel >>> 5) & 0x3F] * weightCurrent
          + LINEAR_OF_6[(before >>> 5) & 0x3F] * weightPrevious + 128) >>> 8];
        rgba[offset + 2] = SRGB8_OF_LINEAR[(LINEAR_OF_5[pixel & 0x1F] * weightCurrent
          + LINEAR_OF_5[before & 0x1F] * weightPrevious + 128) >>> 8];
      }
      rgba[offset + 3] = 255;
    }
  } else {
    const light = state.light;
    for (let index = 0, offset = 0, at = 0; index < count; index += 1, offset += 4, at += 3) {
      const pixel = pixels[index];
      const r8 = RGB5_TO_8[(pixel >>> 11) & 0x1F];
      const g8 = RGB6_TO_8[(pixel >>> 5) & 0x3F];
      const b8 = RGB5_TO_8[pixel & 0x1F];
      const r = LINEAR_OF_8[r8];
      const g = LINEAR_OF_8[g8];
      const b = LINEAR_OF_8[b8];
      rgba[offset + 3] = 255;
      if (light[at] === r && light[at + 1] === g && light[at + 2] === b) {
        rgba[offset] = r8;
        rgba[offset + 1] = g8;
        rgba[offset + 2] = b8;
        continue;
      }
      const nr = (r * weightCurrent + light[at] * weightPrevious + 128) >>> 8;
      const ng = (g * weightCurrent + light[at + 1] * weightPrevious + 128) >>> 8;
      const nb = (b * weightCurrent + light[at + 2] * weightPrevious + 128) >>> 8;
      const or = SRGB8_OF_LINEAR[nr];
      const og = SRGB8_OF_LINEAR[ng];
      const ob = SRGB8_OF_LINEAR[nb];
      rgba[offset] = or;
      rgba[offset + 1] = og;
      rgba[offset + 2] = ob;
      if (or === r8 && og === g8 && ob === b8) {
        // Close enough to show the frame's own colour: finish there, so that the
        // rounding of the weights cannot leave the history a hair off for ever.
        light[at] = r;
        light[at + 1] = g;
        light[at + 2] = b;
      } else {
        mixed = true;
        light[at] = nr;
        light[at + 1] = ng;
        light[at + 2] = nb;
      }
    }
  }
  state.shown.set(rgba.subarray(0, count * 4));
  return mixed;
}

export { RGB5_TO_8 as FRAME_PERSISTENCE_RGB5_TO_8, RGB6_TO_8 as FRAME_PERSISTENCE_RGB6_TO_8 };
