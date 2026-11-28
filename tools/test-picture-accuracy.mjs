#!/usr/bin/env node
// Drawing -> graphics data accuracy. A picture that already obeys the TMS9918A
// rules (15 colours, two per 8x1 tile row) must come out of the converter
// pixel for pixel, in every colour mode and dither mode; and when a row has a
// third colour it must go to the nearer of the two colours that are kept.
import assert from "node:assert/strict";
import { colecoBitmapTablesToImageData, rgbaToColecoBitmapTables } from "../studio/core/pictureConvert.js";

const PALETTE = [[0, 0, 0], [0, 0, 0], [0x21, 0xC8, 0x42], [0x5E, 0xDC, 0x78], [0x54, 0x55, 0xED], [0x7D, 0x76, 0xFC], [0xD4, 0x52, 0x4D], [0x42, 0xEB, 0xF5],
  [0xFC, 0x55, 0x54], [0xFF, 0x79, 0x78], [0xD4, 0xC1, 0x54], [0xE5, 0xCE, 0x80], [0x21, 0xB0, 0x3B], [0xC9, 0x5A, 0xA9], [0xCC, 0xCC, 0xCC], [0xFF, 0xFF, 0xFF]];
let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
const put = (rgba, pixel, color) => { rgba[pixel * 4] = color[0]; rgba[pixel * 4 + 1] = color[1]; rgba[pixel * 4 + 2] = color[2]; rgba[pixel * 4 + 3] = 255; };
const decode = (tables) => { const image = colecoBitmapTablesToImageData(tables); return image.data || image; };
const wrongPixels = (left, right) => {
  let count = 0;
  for (let pixel = 0; pixel < 256 * 192; pixel += 1) {
    if (left[pixel * 4] !== right[pixel * 4] || left[pixel * 4 + 1] !== right[pixel * 4 + 1] || left[pixel * 4 + 2] !== right[pixel * 4 + 2]) count += 1;
  }
  return count;
};

const legal = new Uint8ClampedArray(256 * 192 * 4);
for (let y = 0; y < 192; y += 1) {
  for (let tile = 0; tile < 32; tile += 1) {
    const first = 1 + Math.floor(random() * 15);
    const second = 1 + Math.floor(random() * 15);
    for (let bit = 0; bit < 8; bit += 1) put(legal, y * 256 + tile * 8 + bit, PALETTE[random() < 0.5 ? first : second]);
  }
}
let combinations = 0;
for (const colorMode of ["row8x1", "legacy"]) {
  for (const ditherMode of ["none", "error-diffusion", "ordered-2x2", "ordered-4x4", "ordered-8x8"]) {
    const tables = rgbaToColecoBitmapTables(legal, 256, 192, { colorMode, ditherMode });
    assert.equal(tables.pattern.length, 6144);
    assert.equal(tables.color.length, 6144);
    assert.equal(wrongPixels(legal, decode(tables)), 0, colorMode + "/" + ditherMode + " changed a picture that was already legal");
    combinations += 1;
  }
}

// Row: white x4, black x2, light grey x2. Grey is nearer to white than black.
const three = new Uint8ClampedArray(256 * 192 * 4);
for (let pixel = 0; pixel < 256 * 192; pixel += 1) {
  const column = pixel % 8;
  put(three, pixel, PALETTE[column < 4 ? 15 : column < 6 ? 1 : 14]);
}
for (const colorMode of ["row8x1", "legacy"]) {
  const out = decode(rgbaToColecoBitmapTables(three, 256, 192, { colorMode, ditherMode: "none" }));
  const row = Array.from({ length: 8 }, (_, bit) => PALETTE.findIndex((color, index) => index > 0 && color[0] === out[bit * 4] && color[1] === out[bit * 4 + 1] && color[2] === out[bit * 4 + 2]));
  assert.deepEqual(row, [15, 15, 15, 15, 1, 1, 15, 15], colorMode + ": the third colour goes to its nearest kept colour");
}
console.log("PASS: picture accuracy (" + combinations + " colour/dither combinations reproduce a legal 256x192 picture exactly; third colours go to the nearest kept colour)");
