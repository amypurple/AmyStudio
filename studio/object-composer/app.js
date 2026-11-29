// Object Composer UI. Draws with mouse, pen, or finger through pointer events.
import * as core from "./core.js?v=20261127-object-composer";
import { createToolBridgeClient, toolBridgeText } from "../core/toolBridge.js?v=20261127-tool-bridge";

const STORAGE_KEY = "amy_object_composer_v1";
const UNDO_LIMIT = 100;
const $ = (id) => document.getElementById(id);
const els = Object.fromEntries([
  "objectName", "objectWidth", "objectHeight", "layerCount", "btnNew", "btnOpenFile", "btnSaveFile", "btnOpenStudio",
  "btnSendStudio", "fileInput", "targets", "palette", "colorHint", "btnUndo", "btnRedo", "btnZoomOut", "btnZoomIn",
  "zoomLabel", "btnGrid", "backdrop", "cursorLabel", "stageScroll", "stageCanvas", "status", "frames", "btnAddFrame",
  "btnCopyFrame", "btnDeleteFrame", "btnPlay", "frameMs", "layerPanel", "layerOffset", "baseTile", "blankTile",
  "baseSpritePattern", "firstSprite", "checks", "code", "btnCopyCode", "btnDownloadCode", "studioDialog", "studioFiles",
  "btnImportPicture", "pictureInput", "btnCopyLayer", "btnPasteLayer", "btnOnion", "btnDemo", "demoDialog", "demoCode",
  "btnCopyDemo", "btnDownloadDemo"
].map((id) => [id, $(id)]));

const bridge = createToolBridgeClient({ tool: "Object Composer" });
const studioTarget = new URLSearchParams(location.search);
$("backToStudio").addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  // Close Studio's tool tab when allowed; the link is the fallback.
  if (studioTarget.has("studioHost") && studioTarget.has("studioProject")) window.close();
});
const cssColor = (index) => `rgb(${core.TMS_PALETTE[index].join(",")})`;

const state = {
  model: core.createObject(),
  frame: 0,
  target: "tiles",
  tool: "pencil",
  color: 15,
  zoom: 12,
  grid: true,
  backdrop: 1,
  onion: false,
  clip: null,
  undo: [],
  redo: [],
  playing: null
};

function loadSaved() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) state.model = core.deserializeObject(saved);
  } catch {
    // Storage can be blocked or hold an older draft; start with a new object.
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, core.serializeObject(state.model));
  } catch {
    // Not fatal: Save file and Send to Studio still keep the work.
  }
}

function setStatus(text, kind = "") {
  els.status.textContent = text;
  els.status.dataset.kind = kind;
}

const currentFrame = () => state.model.frames[state.frame];
const currentLayer = () => state.target === "tiles" ? null : currentFrame().layers[state.target];

// ---- Undo ----
function restore(from, to) {
  if (!from.length) return;
  to.push(core.serializeObject(state.model));
  state.model = core.deserializeObject(from.pop());
  normalizeSelection();
  refreshAll();
}

function normalizeSelection() {
  state.frame = Math.min(state.frame, state.model.frames.length - 1);
  if (state.target !== "tiles" && state.target >= state.model.layerCount) state.target = state.model.width ? "tiles" : 0;
  if (state.target === "tiles" && !state.model.width) state.target = 0;
}

// Runs one structural change with undo and a full refresh.
function change(action) {
  const before = core.serializeObject(state.model);
  try {
    action();
  } catch (error) {
    state.model = core.deserializeObject(before);
    setStatus(error.message, "error");
    refreshAll();
    return;
  }
  if (core.serializeObject(state.model) !== before) {
    state.undo.push(before);
    if (state.undo.length > UNDO_LIMIT) state.undo.shift();
    state.redo.length = 0;
  }
  normalizeSelection();
  refreshAll();
}

// ---- Drawing surface ----
const stageContext = els.stageCanvas.getContext("2d");
const scratch = document.createElement("canvas");

function paintIndexedImage(context, rendered, backdrop, checker) {
  const image = context.createImageData(rendered.width, rendered.height);
  for (let index = 0; index < rendered.pixels.length; index += 1) {
    const color = rendered.pixels[index];
    let rgb;
    if (color) rgb = core.TMS_PALETTE[color];
    else if (backdrop) rgb = core.TMS_PALETTE[backdrop];
    else {
      const x = index % rendered.width;
      const y = (index / rendered.width) | 0;
      rgb = checker && ((x >> 2) + (y >> 2)) % 2 ? [30, 34, 43] : [20, 23, 30];
    }
    image.data[index * 4] = rgb[0];
    image.data[index * 4 + 1] = rgb[1];
    image.data[index * 4 + 2] = rgb[2];
    image.data[index * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function drawStage() {
  const model = state.model;
  const rendered = core.renderFrame(model, currentFrame());
  const zoom = state.zoom;
  scratch.width = rendered.width;
  scratch.height = rendered.height;
  paintIndexedImage(scratch.getContext("2d"), rendered, state.backdrop, true);
  els.stageCanvas.width = rendered.width * zoom;
  els.stageCanvas.height = rendered.height * zoom;
  stageContext.imageSmoothingEnabled = false;
  stageContext.drawImage(scratch, 0, 0, els.stageCanvas.width, els.stageCanvas.height);
  if (state.onion && model.frames.length > 1) {
    // The previous frame, faint, so movement between frames can be judged.
    const previous = core.renderFrame(model, model.frames[(state.frame + model.frames.length - 1) % model.frames.length]);
    const ghost = document.createElement("canvas");
    ghost.width = previous.width;
    ghost.height = previous.height;
    const ghostContext = ghost.getContext("2d");
    const image = ghostContext.createImageData(previous.width, previous.height);
    for (let index = 0; index < previous.pixels.length; index += 1) {
      if (!previous.pixels[index]) continue;
      image.data.set(core.TMS_PALETTE[previous.pixels[index]], index * 4);
      image.data[index * 4 + 3] = 255;
    }
    ghostContext.putImageData(image, 0, 0);
    stageContext.globalAlpha = 0.28;
    stageContext.drawImage(ghost, 0, 0, els.stageCanvas.width, els.stageCanvas.height);
    stageContext.globalAlpha = 1;
  }
  const margin = core.STAGE_MARGIN * zoom;
  if (state.grid && zoom >= 6) {
    stageContext.strokeStyle = "rgb(255 255 255 / .08)";
    stageContext.lineWidth = 1;
    stageContext.beginPath();
    for (let x = 0; x <= rendered.width; x += 1) { stageContext.moveTo(x * zoom + .5, 0); stageContext.lineTo(x * zoom + .5, els.stageCanvas.height); }
    for (let y = 0; y <= rendered.height; y += 1) { stageContext.moveTo(0, y * zoom + .5); stageContext.lineTo(els.stageCanvas.width, y * zoom + .5); }
    stageContext.stroke();
  }
  if (model.width) {
    // Tile boundaries: a third colour only clashes inside one 8x1 row of a tile.
    stageContext.strokeStyle = "rgb(76 201 240 / .55)";
    stageContext.beginPath();
    for (let x = 0; x <= model.width; x += 1) { stageContext.moveTo(margin + x * 8 * zoom + .5, margin); stageContext.lineTo(margin + x * 8 * zoom + .5, margin + model.height * 8 * zoom); }
    for (let y = 0; y <= model.height; y += 1) { stageContext.moveTo(margin, margin + y * 8 * zoom + .5); stageContext.lineTo(margin + model.width * 8 * zoom, margin + y * 8 * zoom + .5); }
    stageContext.stroke();
  }
  const layer = currentLayer();
  if (layer) {
    stageContext.strokeStyle = "#f2c14e";
    stageContext.setLineDash([4, 3]);
    stageContext.strokeRect(margin + layer.dx * zoom + .5, margin + layer.dy * zoom + .5, 16 * zoom, 16 * zoom);
    stageContext.setLineDash([]);
  }
}

function stagePoint(event) {
  const bounds = els.stageCanvas.getBoundingClientRect();
  const scaleX = els.stageCanvas.width / bounds.width;
  const scaleY = els.stageCanvas.height / bounds.height;
  return {
    x: Math.floor((event.clientX - bounds.left) * scaleX / state.zoom) - core.STAGE_MARGIN,
    y: Math.floor((event.clientY - bounds.top) * scaleY / state.zoom) - core.STAGE_MARGIN
  };
}

function applyTool(x, y) {
  const model = state.model;
  const frame = currentFrame();
  const layer = currentLayer();
  if (state.tool === "pencil" || state.tool === "eraser") {
    const erase = state.tool === "eraser";
    return layer ? core.paintSpritePixel(layer, x, y, !erase) : core.paintTilePixel(model, frame, x, y, erase ? 0 : state.color);
  }
  if (state.tool === "fill") {
    return core.floodFill(model, frame, state.target, x, y, layer ? 1 : state.color);
  }
  return false;
}

let stroke = null;

els.stageCanvas.addEventListener("pointerdown", (event) => {
  if (event.button > 0) return;
  event.preventDefault();
  const point = stagePoint(event);
  if (state.tool === "pick") {
    const picked = core.renderFrame(state.model, currentFrame());
    const px = point.x + core.STAGE_MARGIN;
    const py = point.y + core.STAGE_MARGIN;
    if (px >= 0 && py >= 0 && px < picked.width && py < picked.height) {
      state.color = picked.pixels[py * picked.width + px];
      refreshPalette();
    }
    return;
  }
  const layer = currentLayer();
  if (state.tool === "move" && !layer) {
    setStatus("Move shifts a sprite layer. Choose a sprite layer under Draw on.", "error");
    return;
  }
  els.stageCanvas.setPointerCapture(event.pointerId);
  stroke = { pointerId: event.pointerId, last: point, before: core.serializeObject(state.model), changed: false,
    origin: layer ? { x: point.x, y: point.y, dx: layer.dx, dy: layer.dy } : null };
  if (state.tool !== "move" && applyTool(point.x, point.y)) stroke.changed = true;
  drawStage();
});

els.stageCanvas.addEventListener("pointermove", (event) => {
  const point = stagePoint(event);
  els.cursorLabel.textContent = `x ${point.x}  y ${point.y}`;
  if (!stroke || stroke.pointerId !== event.pointerId) return;
  if (state.tool === "move") {
    const layer = currentLayer();
    const dx = Math.max(-128, Math.min(127, stroke.origin.dx + point.x - stroke.origin.x));
    const dy = Math.max(-128, Math.min(127, stroke.origin.dy + point.y - stroke.origin.y));
    if (dx !== layer.dx || dy !== layer.dy) { layer.dx = dx; layer.dy = dy; stroke.changed = true; }
  } else if (state.tool !== "fill") {
    // Browsers batch fast pointer movement; draw through every sample.
    const samples = event.getCoalescedEvents?.() || [];
    for (const sample of samples.length ? samples : [event]) {
      const next = stagePoint(sample);
      for (const [x, y] of core.linePixels(stroke.last.x, stroke.last.y, next.x, next.y)) {
        if (applyTool(x, y)) stroke.changed = true;
      }
      stroke.last = next;
    }
  }
  drawStage();
});

function endStroke(event) {
  if (!stroke || stroke.pointerId !== event.pointerId) return;
  if (stroke.changed) {
    state.undo.push(stroke.before);
    if (state.undo.length > UNDO_LIMIT) state.undo.shift();
    state.redo.length = 0;
  }
  stroke = null;
  refreshAll();
}
els.stageCanvas.addEventListener("pointerup", endStroke);
els.stageCanvas.addEventListener("pointercancel", endStroke);
els.stageCanvas.addEventListener("pointerleave", () => { els.cursorLabel.textContent = ""; });

// ---- Panels ----
function fillSelect(select, from, to, labelFor = (value) => String(value)) {
  select.textContent = "";
  for (let value = from; value <= to; value += 1) {
    const option = document.createElement("option");
    option.value = String(value);
    option.textContent = labelFor(value);
    select.append(option);
  }
}

function refreshTargets() {
  els.targets.textContent = "";
  const add = (value, label, swatch) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "target";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(state.target === value));
    if (swatch !== null) {
      const chip = document.createElement("span");
      chip.className = "target__swatch";
      chip.style.background = swatch;
      button.append(chip);
    }
    button.append(label);
    button.addEventListener("click", () => { state.target = value; refreshAll(); });
    els.targets.append(button);
  };
  if (state.model.width) add("tiles", `Tiles ${state.model.width}x${state.model.height}`, null);
  currentFrame().layers.forEach((layer, index) => add(index, `Sprite ${index + 1}`, layer.color ? cssColor(layer.color) : "transparent"));
}

function refreshPalette() {
  const layer = currentLayer();
  const active = layer ? layer.color : state.color;
  els.palette.textContent = "";
  for (let index = 0; index < 16; index += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = index ? "swatch" : "swatch swatch--clear";
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(index === active));
    button.setAttribute("aria-label", `${index} ${core.TMS_COLOR_NAMES[index]}`);
    button.title = `${index}: ${core.TMS_COLOR_NAMES[index]}`;
    if (index) button.style.backgroundColor = cssColor(index);
    button.addEventListener("click", () => {
      const target = currentLayer();
      if (target) change(() => { target.color = index; });
      else { state.color = index; refreshPalette(); }
    });
    els.palette.append(button);
  }
  els.colorHint.textContent = layer
    ? "A sprite layer has one colour. Picking a colour recolours this layer in this frame."
    : "Tiles hold two colours in each 8-pixel row. A third colour replaces the less-used one.";
}

function refreshFrames() {
  els.frames.textContent = "";
  state.model.frames.forEach((frame, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "frame";
    button.setAttribute("aria-pressed", String(index === state.frame));
    button.setAttribute("aria-label", `Frame ${index}`);
    const canvas = document.createElement("canvas");
    const rendered = core.renderFrame(state.model, frame);
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    canvas.style.width = `${rendered.width * 1.5}px`;
    paintIndexedImage(canvas.getContext("2d"), rendered, state.backdrop, false);
    const label = document.createElement("span");
    label.textContent = String(index);
    button.append(canvas, label);
    button.addEventListener("click", () => { state.frame = index; refreshAll(); });
    els.frames.append(button);
  });
  els.btnDeleteFrame.disabled = state.model.frames.length < 2;
}

function refreshChecks() {
  const model = state.model;
  const items = [];
  const { problems } = core.validateObject(model);
  for (const problem of problems) items.push(["error", problem]);
  const scan = core.scanlineReport(model);
  if (model.layerCount) {
    items.push(scan.ok
      ? ["", `At most ${scan.worst} of this object's sprites share a scanline (the TMS9918A shows 4).`]
      : ["warn", `${scan.worst} sprites share a scanline in frame ${scan.worstFrame}. The TMS9918A shows only 4, so the last ones disappear. Spread the layers vertically.`]);
  }
  if (!problems.length) {
    const cost = core.romCost(model);
    items.push(["", `${cost.tiles} tile${cost.tiles === 1 ? "" : "s"}, ${cost.spritePatterns} sprite pattern${cost.spritePatterns === 1 ? "" : "s"}, about ${cost.bytes} bytes of ROM data.`]);
  }
  els.checks.textContent = "";
  for (const [kind, text] of items) {
    const item = document.createElement("li");
    if (kind) item.dataset.kind = kind;
    item.textContent = text;
    els.checks.append(item);
  }
  let code = "";
  try {
    code = core.generateAmy(model);
  } catch (error) {
    code = `' Not ready: ${error.message}`;
  }
  els.code.textContent = code;
  els.btnSendStudio.disabled = problems.length > 0;
  els.btnDemo.disabled = problems.length > 0;
  els.btnCopyCode.disabled = els.btnDownloadCode.disabled = problems.length > 0;
}

function refreshAll() {
  const model = state.model;
  if (document.activeElement !== els.objectName) els.objectName.value = model.name;
  els.objectWidth.value = String(model.width);
  els.objectHeight.value = String(model.height);
  els.layerCount.value = String(model.layerCount);
  els.frameMs.value = String(model.frameMs);
  for (const key of ["baseTile", "blankTile", "baseSpritePattern", "firstSprite"]) {
    if (document.activeElement !== els[key]) els[key].value = String(model[key]);
  }
  for (const button of document.querySelectorAll(".tool")) button.setAttribute("aria-checked", String(button.dataset.tool === state.tool));
  els.zoomLabel.textContent = `${state.zoom}x`;
  els.btnGrid.setAttribute("aria-pressed", String(state.grid));
  els.btnOnion.setAttribute("aria-pressed", String(state.onion));
  els.btnOnion.disabled = state.model.frames.length < 2;
  els.btnPasteLayer.disabled = !state.clip;
  els.btnImportPicture.disabled = !state.model.width;
  els.btnUndo.disabled = !state.undo.length;
  els.btnRedo.disabled = !state.redo.length;
  const layer = currentLayer();
  els.layerPanel.dataset.empty = String(!layer);
  els.layerOffset.textContent = layer ? `x ${layer.dx}  y ${layer.dy}` : "choose a sprite layer";
  for (const button of els.layerPanel.querySelectorAll("button")) button.disabled = !layer;
  refreshTargets();
  refreshPalette();
  refreshFrames();
  refreshChecks();
  drawStage();
  persist();
}

// ---- Controls ----
fillSelect(els.objectWidth, 0, 8, (value) => value ? String(value) : "none");
fillSelect(els.objectHeight, 0, 8, (value) => value ? String(value) : "none");
fillSelect(els.layerCount, 0, core.MAX_SPRITE_LAYERS);
fillSelect(els.backdrop, 0, 15, (value) => value ? `${value} ${core.TMS_COLOR_NAMES[value]}` : "show transparency");
els.backdrop.value = String(state.backdrop);

els.objectName.addEventListener("change", () => {
  const name = els.objectName.value.trim();
  if (!core.isValidObjectName(name)) {
    setStatus("Use letters and digits for the name, starting with a letter (it becomes an Amy data name).", "error");
    els.objectName.value = state.model.name;
    return;
  }
  change(() => { state.model.name = name; });
});
els.objectWidth.addEventListener("change", () => change(() => core.resizeObject(state.model, Number(els.objectWidth.value), Number(els.objectHeight.value) || (Number(els.objectWidth.value) ? 1 : 0))));
els.objectHeight.addEventListener("change", () => change(() => core.resizeObject(state.model, Number(els.objectWidth.value) || (Number(els.objectHeight.value) ? 1 : 0), Number(els.objectHeight.value))));
els.layerCount.addEventListener("change", () => change(() => core.setLayerCount(state.model, Number(els.layerCount.value))));
els.frameMs.addEventListener("change", () => change(() => { state.model.frameMs = Math.max(20, Math.min(2000, Number(els.frameMs.value) || 160)); }));
for (const [key, minimum, maximum] of [["baseTile", 0, 255], ["blankTile", 0, 255], ["baseSpritePattern", 0, 252], ["firstSprite", 0, 31]]) {
  els[key].addEventListener("change", () => change(() => {
    let value = Math.max(minimum, Math.min(maximum, Math.trunc(Number(els[key].value)) || 0));
    if (key === "baseSpritePattern") value &= 0xFC;
    state.model[key] = value;
  }));
}

for (const button of document.querySelectorAll(".tool")) {
  button.addEventListener("click", () => { state.tool = button.dataset.tool; refreshAll(); });
}
for (const button of els.layerPanel.querySelectorAll("[data-nudge]")) {
  button.addEventListener("click", () => {
    const [dx, dy] = button.dataset.nudge.split(",").map(Number);
    const layer = currentLayer();
    if (layer) change(() => { layer.dx = Math.max(-128, Math.min(127, layer.dx + dx)); layer.dy = Math.max(-128, Math.min(127, layer.dy + dy)); });
  });
}

els.btnUndo.addEventListener("click", () => restore(state.undo, state.redo));
els.btnRedo.addEventListener("click", () => restore(state.redo, state.undo));
els.btnZoomIn.addEventListener("click", () => { state.zoom = Math.min(32, state.zoom + 2); refreshAll(); });
els.btnZoomOut.addEventListener("click", () => { state.zoom = Math.max(2, state.zoom - 2); refreshAll(); });
els.btnGrid.addEventListener("click", () => { state.grid = !state.grid; refreshAll(); });
els.btnOnion.addEventListener("click", () => { state.onion = !state.onion; refreshAll(); });

// ---- Flip, shift, clear, copy and paste the layer being drawn on ----
for (const button of document.querySelectorAll("[data-transform]")) {
  button.addEventListener("click", () => change(() => core.transformTarget(state.model, currentFrame(), state.target, button.dataset.transform)));
}
function copyLayer() {
  state.clip = core.copyTarget(state.model, currentFrame(), state.target);
  setStatus(state.target === "tiles" ? "Copied the tiles of this frame." : `Copied sprite layer ${state.target + 1} of this frame.`, "ok");
  refreshAll();
}
function pasteLayer() {
  if (!state.clip) return;
  let pasted = false;
  change(() => { pasted = core.pasteTarget(state.model, currentFrame(), state.target, state.clip); });
  if (!pasted) setStatus(state.clip.kind === "tiles" ? "The copy holds tiles of another size, or a sprite layer is selected. Choose Tiles under Draw on." : "The copy holds a sprite layer. Choose a sprite layer under Draw on.", "error");
}
els.btnCopyLayer.addEventListener("click", copyLayer);
els.btnPasteLayer.addEventListener("click", pasteLayer);

// ---- Import a picture into the tiles of this frame ----
els.btnImportPicture.addEventListener("click", () => els.pictureInput.click());
async function importPictureFile(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const picture = context.getImageData(0, 0, bitmap.width, bitmap.height);
  let report = null;
  change(() => {
    // An untouched object takes the picture's size; a drawn one keeps its own.
    const untouched = state.model.frames.length === 1 && core.tilePixelGrid(state.model, currentFrame()).every((value) => value === 0);
    if (untouched) {
      const size = core.tileSizeForPicture(bitmap.width, bitmap.height);
      core.resizeObject(state.model, size.width, size.height);
    }
    report = core.importPicture(state.model, currentFrame(), picture);
  });
  if (!report) return;
  const size = `${state.model.width * 8}x${state.model.height * 8}`;
  if (!report.changed) setStatus(`Imported ${file.name} at ${size}. Every pixel kept its colour.`, "ok");
  else if (!report.remaining) setStatus(`Imported ${file.name} at ${size}. ${report.changed} pixels did not fit two colours per tile row; the sprite layers now show them.`, "ok");
  else setStatus(`Imported ${file.name} at ${size}. ${report.remaining} pixels changed colour because a tile row holds two colours${state.model.layerCount ? " and the sprite layers are full" : "; add sprite layers and import again to keep them"}.`);
}
els.pictureInput.addEventListener("change", async () => {
  const file = els.pictureInput.files?.[0];
  els.pictureInput.value = "";
  if (!file) return;
  try {
    await importPictureFile(file);
  } catch (error) {
    setStatus(`Cannot import ${file.name}: ${error.message}`, "error");
  }
});

// ---- Demo program ----
els.btnDemo.addEventListener("click", () => {
  try {
    els.demoCode.textContent = core.generateDemoProgram(state.model);
    els.demoDialog.showModal();
  } catch (error) {
    setStatus(error.message, "error");
  }
});
els.btnCopyDemo.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.demoCode.textContent);
    setStatus("Demo program copied. Paste it into a new Studio project.", "ok");
  } catch {
    setStatus("The browser blocked the clipboard. Use Download instead.", "error");
  }
});
els.btnDownloadDemo.addEventListener("click", () => download(`${state.model.name}-demo.alexis`, els.demoCode.textContent, "text/plain"));
els.backdrop.addEventListener("change", () => { state.backdrop = Number(els.backdrop.value); refreshAll(); });

els.btnAddFrame.addEventListener("click", () => change(() => { state.model.frames.splice(state.frame + 1, 0, core.createFrame(state.model)); state.frame += 1; }));
els.btnCopyFrame.addEventListener("click", () => change(() => { state.model.frames.splice(state.frame + 1, 0, core.cloneFrame(currentFrame())); state.frame += 1; }));
els.btnDeleteFrame.addEventListener("click", () => change(() => { if (state.model.frames.length > 1) state.model.frames.splice(state.frame, 1); }));
els.btnPlay.addEventListener("click", () => {
  if (state.playing) {
    clearInterval(state.playing);
    state.playing = null;
  } else {
    state.playing = setInterval(() => { state.frame = (state.frame + 1) % state.model.frames.length; refreshFrames(); drawStage(); }, state.model.frameMs);
  }
  els.btnPlay.setAttribute("aria-pressed", String(Boolean(state.playing)));
  els.btnPlay.textContent = state.playing ? "Stop" : "Play";
});

els.btnNew.addEventListener("click", () => change(() => { state.model = core.createObject(); state.frame = 0; state.target = "tiles"; }));
els.btnSaveFile.addEventListener("click", () => download(`${state.model.name}.amyobj.json`, core.serializeObject(state.model), "application/json"));
els.btnOpenFile.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", async () => {
  const file = els.fileInput.files?.[0];
  els.fileInput.value = "";
  if (!file) return;
  try {
    const loaded = core.deserializeObject(await file.text());
    change(() => { state.model = loaded; state.frame = 0; });
    setStatus(`Opened ${file.name}.`, "ok");
  } catch (error) {
    setStatus(`Cannot open ${file.name}: ${error.message}`, "error");
  }
});

function download(name, text, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

els.btnCopyCode.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.code.textContent);
    setStatus("Amy source copied.", "ok");
  } catch {
    setStatus("The browser blocked the clipboard. Select the source and copy it, or use Download.", "error");
  }
});
els.btnDownloadCode.addEventListener("click", () => download(`${state.model.name}.object.alexis`, `${els.code.textContent}\n`, "text/plain"));

els.btnSendStudio.addEventListener("click", async () => {
  try {
    const model = state.model;
    const result = await bridge.apply({
      blocks: [{ id: core.managedBlockId(model), text: core.generateAmy(model) }],
      files: [{ path: core.objectFilePath(model), base64: toolBridgeText.toBase64(core.serializeObject(model)), kind: "asset" }]
    });
    setStatus(`Sent ${model.name} to ${result.projectName || "Studio"}: ${result.summary}.`, "ok");
  } catch (error) {
    setStatus(error.message, "error");
  }
});

els.btnOpenStudio.addEventListener("click", async () => {
  try {
    const { files } = await bridge.listFiles(".amyobj.json");
    els.studioFiles.textContent = "";
    if (!files.length) {
      setStatus("The project open in Studio has no objects yet. Draw one and use Send to Studio.");
      return;
    }
    for (const file of files) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = file.path.replace(/^@project\//i, "");
      button.addEventListener("click", async () => {
        els.studioDialog.close();
        try {
          const loaded = core.deserializeObject(toolBridgeText.fromBase64((await bridge.readFile(file.path)).base64));
          change(() => { state.model = loaded; state.frame = 0; });
          setStatus(`Opened ${button.textContent} from Studio.`, "ok");
        } catch (error) {
          setStatus(error.message, "error");
        }
      });
      els.studioFiles.append(button);
    }
    els.studioDialog.showModal();
  } catch (error) {
    setStatus(error.message, "error");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && key === "z") { event.preventDefault(); restore(event.shiftKey ? state.redo : state.undo, event.shiftKey ? state.undo : state.redo); return; }
  if ((event.ctrlKey || event.metaKey) && key === "y") { event.preventDefault(); restore(state.redo, state.undo); return; }
  if ((event.ctrlKey || event.metaKey) && key === "c" && !String(getSelection())) { event.preventDefault(); copyLayer(); return; }
  if ((event.ctrlKey || event.metaKey) && key === "v") { event.preventDefault(); pasteLayer(); return; }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tool = { b: "pencil", e: "eraser", f: "fill", i: "pick", m: "move" }[key];
  if (tool) { state.tool = tool; refreshAll(); }
});

async function openFromStudio(path) {
  const loaded = core.deserializeObject(toolBridgeText.fromBase64((await bridge.readFile(path)).base64));
  state.undo.length = 0;
  state.redo.length = 0;
  state.model = loaded;
  state.frame = 0;
  normalizeSelection();
  refreshAll();
  setStatus(`Opened ${path} from Studio.`, "ok");
}

// Links from Studio's Assets panel: ?open=objects/Name.amyobj.json or ?new=1.
const launch = new URLSearchParams(location.search);
if (launch.get("new")) state.model = core.createObject();
else loadSaved();
normalizeSelection();
refreshAll();
setStatus("Draw the tiles, add sprite layers for extra colours, then Send to Studio.");
if (launch.get("open")) openFromStudio(launch.get("open")).catch((error) => setStatus(error.message, "error"));
window.__amyObjectComposer = { state, core };
