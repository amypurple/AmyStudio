// Tool bridge: lets a tool that runs in its own tab (Object Composer, the music
// tracker, future editors) read the project open in Studio and write generated
// source and project files back into it. Transport is a same-origin
// BroadcastChannel, so nothing leaves the browser.
//
// A tool owns "managed blocks" in the Amy source. A block is replaced as a
// whole each time the tool sends it again, so a drawing can be edited many
// times without leaving stale copies of its data behind.

export const TOOL_BRIDGE_CHANNEL = "amy-studio-tool-bridge-v2";

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function isValidManagedBlockId(id) {
  return /^[a-z][a-z0-9-]*:[A-Za-z][A-Za-z0-9_]*$/.test(String(id || ""));
}

export function managedBlockMarkers(id) {
  return { begin: `' >>> amy-tool ${id}`, end: `' <<< amy-tool ${id}` };
}

export function findManagedBlock(sourceText, id) {
  const { begin, end } = managedBlockMarkers(id);
  const pattern = new RegExp(`^${escapeRegExp(begin)}[^\\n]*\\n[\\s\\S]*?^${escapeRegExp(end)}[^\\n]*$`, "m");
  const match = pattern.exec(String(sourceText || ""));
  return match ? { start: match.index, end: match.index + match[0].length, text: match[0] } : null;
}

export function listManagedBlocks(sourceText) {
  const ids = [];
  const pattern = /^' >>> amy-tool ([a-z][a-z0-9-]*:[A-Za-z][A-Za-z0-9_]*)/gm;
  let match;
  while ((match = pattern.exec(String(sourceText || "")))) ids.push(match[1]);
  return ids;
}

// Replaces the block when it exists. A new block goes before the first routine,
// where data declarations normally live, or at the end of a routine-free source.
export function upsertManagedBlock(sourceText, id, body) {
  if (!isValidManagedBlockId(id)) throw new Error(`Invalid managed block id '${id}'.`);
  const source = String(sourceText || "");
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const { begin, end } = managedBlockMarkers(id);
  const content = String(body || "").replace(/\r?\n/g, "\n").replace(/\n+$/, "");
  if (/^' (?:>>>|<<<) amy-tool /m.test(content)) throw new Error("A managed block cannot contain another block marker.");
  const block = [`${begin} (generated; edit it in the tool, not here)`, content, end].join("\n").replace(/\n/g, newline);
  const existing = findManagedBlock(source, id);
  if (existing) {
    return { text: source.slice(0, existing.start) + block + source.slice(existing.end), replaced: true };
  }
  // A managed block may itself contain routines (a loader), so a new block goes
  // after the last managed block when there is one, never inside it.
  const endMarker = /^' <<< amy-tool [^\n]*$/gm;
  let lastEnd = -1;
  for (let match = endMarker.exec(source); match; match = endMarker.exec(source)) lastEnd = match.index + match[0].length;
  if (lastEnd >= 0) {
    return { text: source.slice(0, lastEnd) + newline + newline + block + source.slice(lastEnd), replaced: false };
  }
  const firstRoutine = source.search(/^(?:sub|function)\b/m);
  if (firstRoutine < 0) {
    return { text: source.replace(/\s*$/, "") + (source.trim() ? newline + newline : "") + block + newline, replaced: false };
  }
  const before = source.slice(0, firstRoutine).replace(/\s*$/, "");
  return {
    text: (before ? before + newline + newline : "") + block + newline + newline + source.slice(firstRoutine),
    replaced: false
  };
}

export function removeManagedBlock(sourceText, id) {
  const source = String(sourceText || "");
  const existing = findManagedBlock(source, id);
  if (!existing) return { text: source, removed: false };
  const before = source.slice(0, existing.start).replace(/\n\n$/, "\n");
  return { text: before + source.slice(existing.end).replace(/^(?:\r?\n){1,2}/, ""), removed: true };
}

const utf8ToBase64 = (text) => {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const base64ToUtf8 = (base64) => {
  const binary = atob(String(base64 || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
};
export const toolBridgeText = Object.freeze({ toBase64: utf8ToBase64, fromBase64: base64ToUtf8 });

const SAFE_TOOL_PATH = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,119}$/;

function defaultChannel() {
  return typeof BroadcastChannel === "function" ? new BroadcastChannel(TOOL_BRIDGE_CHANNEL) : null;
}

// Studio side. `applySourceText` must update the main Amy source even when
// another project file is open in the editor.
export function createToolBridgeHost({ getProject, applySourceText, upsertProjectFile, setStatus = () => {}, channel = defaultChannel() }) {
  if (!channel) return { available: false, close() {} };
  const hostId = crypto.randomUUID();
  let lastProject, projectId;
  function target() {
    const project = getProject();
    if (project !== lastProject || !projectId) {
      lastProject = project;
      projectId = crypto.randomUUID();
    }
    return { hostId, projectId };
  }
  const reply = (request, payload) => channel.postMessage({ kind: "reply", requestId: request.requestId, ...payload });

  function handle(request) {
    const project = getProject() || {};
    if (request.type === "hello") {
      return { ok: true, projectName: String(project.projectName || ""), blocks: listManagedBlocks(project.sourceText) };
    }
    if (request.type === "list-files") {
      const suffix = String(request.suffix || "").toLowerCase();
      const files = (project.projectFiles || [])
        .filter((file) => !suffix || String(file.path).toLowerCase().endsWith(suffix))
        .map((file) => ({ path: file.path, kind: file.kind }));
      return { ok: true, files };
    }
    if (request.type === "read-file") {
      const wanted = String(request.path || "").replace(/^@project\//i, "").toLowerCase();
      const file = (project.projectFiles || []).find((entry) => String(entry.path).replace(/^@project\//i, "").toLowerCase() === wanted);
      return file ? { ok: true, path: file.path, base64: file.base64 } : { ok: false, error: `No project file named ${request.path}.` };
    }
    if (request.type === "apply") {
      const blocks = Array.isArray(request.blocks) ? request.blocks : [];
      const files = Array.isArray(request.files) ? request.files : [];
      for (const file of files) {
        if (!SAFE_TOOL_PATH.test(String(file.path || "")) || String(file.path).includes("..")) {
          return { ok: false, error: `Refused project file path '${file.path}'.` };
        }
        if (typeof file.base64 !== "string" || !file.base64) return { ok: false, error: `Project file '${file.path}' is empty.` };
      }
      // Build the whole new source first, so a bad block changes nothing.
      let nextSource = String(project.sourceText || "");
      let replaced = 0;
      for (const block of blocks) {
        const result = upsertManagedBlock(nextSource, block.id, block.text);
        nextSource = result.text;
        if (result.replaced) replaced += 1;
      }
      for (const file of files) upsertProjectFile({ path: file.path, base64: file.base64, kind: file.kind || "asset", source: "tool" });
      if (blocks.length) applySourceText(nextSource);
      const summary = [
        blocks.length ? `${blocks.length} source block${blocks.length === 1 ? "" : "s"} (${replaced} replaced, ${blocks.length - replaced} added)` : "",
        files.length ? `${files.length} project file${files.length === 1 ? "" : "s"}` : ""
      ].filter(Boolean).join(" and ");
      setStatus(`${request.tool || "A tool"} updated ${summary || "nothing"} in ${project.projectName || "this project"}. Compile to see the result.`);
      return { ok: true, projectName: String(project.projectName || ""), summary };
    }
    return { ok: false, error: `Unknown tool bridge request '${request.type}'.` };
  }

  const onMessage = (event) => {
    const request = event.data;
    if (!request || request.kind !== "request" || !request.requestId) return;
    if (request.hostId && request.hostId !== hostId) return;
    if (request.type !== "hello" && request.hostId !== hostId) return;
    const current = target();
    let result;
    try {
      result = request.projectId && request.projectId !== current.projectId
        ? { ok: false, error: "The Studio project changed. Reopen this tool from the intended project." }
        : request.type !== "hello" && !request.projectId
          ? { ok: false, error: "No Studio project selected." }
          : handle(request);
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    reply(request, { ...result, ...current });
  };
  channel.addEventListener("message", onMessage);
  return {
    available: true,
    target,
    close() {
      channel.removeEventListener("message", onMessage);
      channel.close?.();
    }
  };
}

// A tool launched from Studio is pinned to that project. Standalone tools
// can discover a sole Studio tab, but never broadcast their edits.
export function createToolBridgeClient({ tool, channel = defaultChannel(), timeoutMs = 1500,
  search = globalThis.location?.search || "" } = {}) {
  const pending = new Map();
  const params = new URLSearchParams(search);
  let target = params.has("studioHost") && params.has("studioProject")
    ? { hostId: params.get("studioHost"), projectId: params.get("studioProject") } : null;
  let connecting;
  channel?.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || message.kind !== "reply") return;
    const entry = pending.get(message.requestId);
    if (!entry) return;
    if (entry.discovery) {
      if (message.ok && message.hostId && message.projectId) entry.replies.set(message.hostId, message);
      return;
    }
    if (message.hostId !== target?.hostId) return;
    pending.delete(message.requestId);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message);
    else entry.reject(new Error(message.error || "Studio refused the request."));
  });
  function request(type, payload = {}, discovery = false) {
    if (!channel) return Promise.reject(new Error("This browser cannot link tool tabs to Studio."));
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const replies = new Map();
      const timer = setTimeout(() => {
        pending.delete(requestId);
        if (discovery && replies.size === 1) return resolve(replies.values().next().value);
        if (discovery && replies.size > 1) return reject(new Error("Multiple Studio tabs answered. Open the tool from the intended Studio project."));
        reject(new Error("Amy Studio did not answer. Open Studio in another tab of this browser, then try again."));
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer, discovery, replies });
      channel.postMessage({ kind: "request", requestId, tool, type, ...payload, ...target });
    });
  }
  async function send(type, payload) {
    if (!target) {
      connecting ??= request("hello", {}, true).then(reply => {
        target = { hostId: reply.hostId, projectId: reply.projectId };
        return reply;
      }).finally(() => { connecting = null; });
      const reply = await connecting;
      if (type === "hello") return reply;
    }
    return request(type, payload);
  }
  return {
    hello: () => send("hello"),
    listFiles: (suffix) => send("list-files", { suffix }),
    readFile: (path) => send("read-file", { path }),
    apply: ({ blocks = [], files = [] }) => send("apply", { blocks, files })
  };
}
