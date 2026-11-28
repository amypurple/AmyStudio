// Assets panel: everything the tools have put into the project, in one place.
// Objects from the Object Composer show as animated thumbnails; songs and sound
// effects from the music tracker play on a click. Each asset can be opened in
// its tool, used in the source at the cursor, or removed with its data.
import { deserializeObject, managedBlockId, renderFrame, romCost, TMS_PALETTE } from "../object-composer/core.js?v=20261127-object-composer";
import { findManagedBlock, removeManagedBlock, toolBridgeText } from "./toolBridge.js?v=20261127-tool-bridge";

export const OBJECT_FILE_SUFFIX = ".amyobj.json";
export const TRACKER_FILE = "music/tracker.os7.json";
export const TRACKER_BLOCK_ID = "os7-tracker:Sound";

const barePath = (path) => String(path || "").replace(/^@project\//i, "");

// ---- Model (no DOM) ----

export function collectObjectAssets(project) {
  const source = String(project?.sourceText || "");
  const assets = [];
  for (const file of project?.projectFiles || []) {
    const path = barePath(file.path);
    if (!path.toLowerCase().endsWith(OBJECT_FILE_SUFFIX)) continue;
    try {
      const model = deserializeObject(toolBridgeText.fromBase64(file.base64));
      assets.push({ path, name: model.name, model, inSource: !!findManagedBlock(source, managedBlockId(model)) });
    } catch (error) {
      assets.push({ path, name: path.split("/").pop().replace(OBJECT_FILE_SUFFIX, ""), model: null, error: error.message, inSource: false });
    }
  }
  return assets.sort((a, b) => a.name.localeCompare(b.name));
}

export function findTrackerFile(project) {
  return (project?.projectFiles || []).find((file) => barePath(file.path).toLowerCase() === TRACKER_FILE) || null;
}

export function objectSummary(model) {
  const parts = [];
  if (model.width) parts.push(`${model.width}x${model.height} tiles`);
  if (model.layerCount) parts.push(`${model.layerCount} sprite${model.layerCount === 1 ? "" : "s"}`);
  parts.push(`${model.frames.length} frame${model.frames.length === 1 ? "" : "s"}`);
  return parts.join(", ");
}

// The lines a program needs to show an object: load once, then draw.
export function objectUsageLines(model) {
  const sprite = model.layerCount ? ` using sprite ${model.firstSprite}` : "";
  const lines = [`Load${model.name}Graphics`];
  lines.push(model.width
    ? `draw object ${model.name} frame 0 at 14,10${sprite}`
    : `draw object ${model.name} frame 0 to 88,120${sprite}`);
  if (model.layerCount) lines.push("update sprites");
  return lines;
}

// Inserts whole lines above the line holding the caret, indented like it.
export function insertLinesAtCaret(text, caret, lines) {
  const source = String(text || "");
  const position = Math.max(0, Math.min(source.length, caret | 0));
  const lineStart = source.lastIndexOf("\n", position - 1) + 1;
  const lineEndRaw = source.indexOf("\n", position);
  const currentLine = source.slice(lineStart, lineEndRaw < 0 ? source.length : lineEndRaw);
  const indent = /^[ \t]*/.exec(currentLine)[0];
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const block = lines.map((line) => indent + line).join(newline) + newline;
  return { text: source.slice(0, lineStart) + block + source.slice(lineStart), caret: lineStart + block.length };
}

export function removeObjectFromSource(sourceText, model) {
  return removeManagedBlock(sourceText, managedBlockId(model));
}

// ---- Panel ----

function element(documentRef, tag, className, text) {
  const node = documentRef.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function paintThumbnail(canvas, model, frameIndex) {
  const rendered = renderFrame(model, model.frames[frameIndex % model.frames.length]);
  canvas.width = rendered.width;
  canvas.height = rendered.height;
  const context = canvas.getContext("2d");
  const image = context.createImageData(rendered.width, rendered.height);
  for (let index = 0; index < rendered.pixels.length; index += 1) {
    const rgb = TMS_PALETTE[rendered.pixels[index] || 1];
    image.data[index * 4] = rgb[0];
    image.data[index * 4 + 1] = rgb[1];
    image.data[index * 4 + 2] = rgb[2];
    image.data[index * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

export function createAssetHubUi({
  container, editor, getProject, applySourceText, removeProjectFile, setStatus = () => {},
  loadTrackerLink = () => import("../os7-tracker/studio-link.js?v=20261127-studio-link")
}) {
  if (!container) return { refresh() {} };
  const documentRef = container.ownerDocument;
  const view = documentRef.defaultView;
  let animationTimer = null;
  let audio = null;
  let playingButton = null;
  let renderSerial = 0;

  function stopAudio() {
    if (audio) { audio.pause(); view.URL.revokeObjectURL(audio.src); audio = null; }
    if (playingButton) { playingButton.textContent = "Play"; playingButton.setAttribute("aria-pressed", "false"); playingButton = null; }
  }

  function playWav(button, makeBytes) {
    const wasPlaying = playingButton === button;
    stopAudio();
    if (wasPlaying) return;
    try {
      const url = view.URL.createObjectURL(new view.Blob([makeBytes()], { type: "audio/wav" }));
      audio = new view.Audio(url);
      audio.addEventListener("ended", stopAudio);
      playingButton = button;
      button.textContent = "Stop";
      button.setAttribute("aria-pressed", "true");
      audio.play().catch((error) => { stopAudio(); setStatus(`The browser did not start the sound: ${error.message}`); });
    } catch (error) {
      stopAudio();
      setStatus(`Cannot play this sound: ${error.message}`);
    }
  }

  function insertIntoSource(lines, what) {
    if (!editor) return;
    const result = insertLinesAtCaret(editor.value, editor.selectionStart, lines);
    editor.value = result.text;
    editor.setSelectionRange(result.caret, result.caret);
    editor.dispatchEvent(new view.Event("input", { bubbles: true }));
    editor.focus();
    setStatus(`Inserted ${what} above the cursor line.`);
  }

  function actionButton(label, title, onClick, className = "") {
    const button = element(documentRef, "button", className, label);
    button.type = "button";
    button.title = title;
    button.addEventListener("click", onClick);
    return button;
  }

  function toolLink(label, href, title) {
    const link = element(documentRef, "a", "asset-hub__tool", label);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    link.title = title;
    return link;
  }

  function objectCard(asset) {
    const card = element(documentRef, "div", "asset-card");
    card.dataset.asset = asset.name;
    if (!asset.model) {
      card.append(element(documentRef, "strong", "", asset.name), element(documentRef, "p", "asset-card__note", `This file cannot be read: ${asset.error}`));
      return { card };
    }
    const model = asset.model;
    const canvas = element(documentRef, "canvas", "asset-card__thumb");
    canvas.setAttribute("aria-label", `${model.name} preview`);
    paintThumbnail(canvas, model, 0);
    const body = element(documentRef, "div", "asset-card__body");
    let cost = "";
    try { cost = `, ${romCost(model).bytes} bytes`; } catch { cost = ""; }
    body.append(element(documentRef, "strong", "", model.name), element(documentRef, "span", "asset-card__meta", objectSummary(model) + cost));
    if (!asset.inSource) body.append(element(documentRef, "span", "asset-card__note", "Not in the source yet. Open it and use Send to Studio."));
    const actions = element(documentRef, "div", "asset-card__actions");
    actions.append(toolLink("Edit", `./object-composer/?open=${encodeURIComponent(asset.path)}`, "Open this object in the Object Composer"));
    if (asset.inSource) actions.append(actionButton("Use", "Insert the lines that load and draw this object above the cursor line", () => insertIntoSource(objectUsageLines(model), `${model.name}`)));
    const remove = actionButton("Remove", "Remove this object's data from the source and its file from the project", () => {
      if (remove.dataset.armed !== "true") {
        remove.dataset.armed = "true";
        remove.textContent = "Remove for good?";
        view.setTimeout(() => { remove.dataset.armed = "false"; remove.textContent = "Remove"; }, 4000);
        return;
      }
      const project = getProject();
      const result = removeObjectFromSource(project.sourceText, model);
      if (result.removed) applySourceText(result.text);
      removeProjectFile(asset.path);
      setStatus(`Removed ${model.name}. Lines that still draw it will no longer compile.`);
      refresh();
    });
    actions.append(remove);
    body.append(actions);
    card.append(canvas, body);
    return { card, canvas, model };
  }

  async function musicSection(project, serial) {
    const section = element(documentRef, "section", "asset-hub__section");
    const head = element(documentRef, "div", "asset-hub__head");
    head.append(element(documentRef, "h3", "", "Music and sounds"));
    const file = findTrackerFile(project);
    head.append(toolLink(file ? "Edit in tracker" : "Open the tracker", file ? "./os7-tracker/?from=studio" : "./os7-tracker/", "Open the OS7 Music Tracker"));
    section.append(head);
    if (!file) {
      section.append(element(documentRef, "p", "asset-card__note", "No music in this project yet. Compose in the tracker, then use its Send to Studio button."));
      return section;
    }
    let link;
    let description;
    try {
      link = await loadTrackerLink();
      description = link.describeProject(link.parseTrackerProject(toolBridgeText.fromBase64(file.base64)));
    } catch (error) {
      section.append(element(documentRef, "p", "asset-card__note", `The tracker file cannot be read: ${error.message}`));
      return section;
    }
    if (serial !== renderSerial) return section;
    const inSource = !!findManagedBlock(project.sourceText, TRACKER_BLOCK_ID);
    if (!inSource) section.append(element(documentRef, "p", "asset-card__note", "The sound data is not in the source. Open the tracker and use Send to Studio."));
    const setup = element(documentRef, "div", "asset-row");
    setup.append(element(documentRef, "code", "", `set sound table ${description.table} areas ${description.areas}`));
    if (inSource) setup.append(actionButton("Use", "Insert this line above the cursor line. It is needed once, before any sound plays", () => insertIntoSource([`set sound table ${description.table} areas ${description.areas}`], "the sound table line")));
    section.append(setup);
    const addRow = (label, detail, line, makeBytes) => {
      const row = element(documentRef, "div", "asset-row");
      row.dataset.sound = label;
      const play = actionButton("Play", `Hear ${label}`, () => playWav(play, makeBytes), "asset-row__play");
      play.setAttribute("aria-pressed", "false");
      const name = element(documentRef, "span", "asset-row__name", label);
      name.title = line;
      row.append(play, name, element(documentRef, "span", "asset-card__meta", detail));
      if (inSource) row.append(actionButton("Use", `Insert: ${line}`, () => insertIntoSource([line], label)));
      section.append(row);
    };
    for (const song of description.songs) {
      const seconds = (song.frames / 59.92).toFixed(1);
      addRow(song.title, `${seconds} s${song.loops ? ", loops" : ""}`, link.playLineForSong(song), () => link.songWav(song));
    }
    if (description.effects.length) section.append(element(documentRef, "h4", "", "Sound effects"));
    for (const effect of description.effects) {
      addRow(effect.name.replace(/^Snd/, ""), "", `play sound ${effect.name}`, () => link.effectWav(effect));
    }
    return section;
  }

  async function refresh() {
    const serial = renderSerial += 1;
    stopAudio();
    view.clearInterval(animationTimer);
    const project = getProject() || {};
    const objects = collectObjectAssets(project);
    const objectSection = element(documentRef, "section", "asset-hub__section");
    const head = element(documentRef, "div", "asset-hub__head");
    head.append(element(documentRef, "h3", "", "Objects"), toolLink("New object", "./object-composer/?new=1", "Draw a new tile and sprite object"));
    objectSection.append(head);
    if (!objects.length) objectSection.append(element(documentRef, "p", "asset-card__note", "No objects yet. Draw one in the Object Composer, then use its Send to Studio button."));
    const animated = [];
    for (const asset of objects) {
      const built = objectCard(asset);
      objectSection.append(built.card);
      if (built.canvas && built.model.frames.length > 1) animated.push(built);
    }
    const music = await musicSection(project, serial);
    if (serial !== renderSerial) return;
    container.textContent = "";
    container.append(objectSection, music);
    if (animated.length) {
      let tick = 0;
      animationTimer = view.setInterval(() => {
        if (!container.isConnected || container.closest(".hidden")) return;
        tick += 1;
        for (const { canvas, model } of animated) paintThumbnail(canvas, model, tick);
      }, 220);
    }
  }

  view.addEventListener("amy-project-file-updated", () => { void refresh(); });
  return { refresh };
}
