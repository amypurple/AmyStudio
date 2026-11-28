// Project drafts per browser tab.
//
// Studio keeps the working project in localStorage, which every tab of the
// same origin shares. With two Studio tabs open, a reload of one tab used to
// restore whatever the other tab saved last. This module gives each tab its
// own draft while keeping the single-tab behaviour exactly as it was.
//
// Rules
//   - One tab is the owner of a key and uses the original key, in the
//     original format. A single-tab user sees no change and stores one copy.
//   - Any other tab keeps its own draft under "<key>::tab::<tabId>". It opens
//     with a copy of the saved project and never writes the owner's key.
//   - The tab id lives in sessionStorage, so a reload keeps the tab's draft.
//   - Ownership of the original key moves only when the owner is KNOWN to be
//     gone: its page lock is free (Web Locks), or, without Web Locks, it
//     said goodbye on pagehide. A missed heartbeat proves nothing (the
//     browser may have suspended the page) and never moves ownership.
//   - Nothing here deletes a draft on its own: no pruning by age, none when
//     storage is full. A failed save throws, is reported through
//     onSaveError, and leaves every stored draft as it was.
//   - Drafts that are not open in this tab can be listed, opened here or
//     deleted, each only by an explicit call (listDrafts / recover / discard).
//
// Liveness
//   With Web Locks, each page holds a lock named after its tab id for as long
//   as it exists. The browser releases it when the page is closed, crashes or
//   is discarded, and keeps it while the page is frozen. Start-up decisions
//   are taken inside one short exclusive lock so two tabs cannot both claim.
//   Without Web Locks (insecure origin, old browser) a tab is taken to be
//   open until it wrote its pagehide mark.

const TAB_ID_KEY = "amy_studio_tab_id";
const TAB_RECORD_PREFIX = "amy_studio_tab::";
const SETUP_LOCK = "amy_studio_tab_setup";

function randomId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) || "null"); } catch { return null; }
}

const lockNameOf = (id) => TAB_RECORD_PREFIX + id;

async function heldTabLocks(locks) {
  const state = await locks.query();
  return new Set((state?.held || []).map((entry) => entry.name));
}

// Takes the page lock for a tab id and keeps it until the page goes away.
function holdTabLock(locks, id) {
  return new Promise((resolveHeld) => {
    locks.request(lockNameOf(id), { ifAvailable: true }, (lock) => {
      resolveHeld(Boolean(lock));
      return lock ? new Promise(() => {}) : undefined;
    }).catch(() => resolveHeld(false));
  });
}

/**
 * Synchronous core. `held` is the set of tab lock names held right now, or
 * null when Web Locks cannot be used. Prefer openTabScopedStorage().
 */
export function createTabScopedStorage({
  local,
  session,
  scopedKeys = [],
  now = () => Date.now(),
  instance = randomId("instance"),
  held = null,
  heartbeatMs = 5000,
  staleMs = 90000,
  onSaveError = null
} = {}) {
  const scoped = new Set(scopedKeys);
  const primaryKey = scopedKeys[0];
  const ownerKey = (key) => `${key}::owner`;
  const draftKey = (key, id) => `${key}::tab::${id}`;
  const recordKey = (id) => TAB_RECORD_PREFIX + id;
  const recordOf = (id) => readJson(local, recordKey(id));
  const ownerOf = (key) => { try { return local.getItem(ownerKey(key)); } catch { return null; } };
  let heldNow = held;
  let lastSaveError = null;
  let tabId = null;

  // Known to be gone. Without locks: it wrote its pagehide mark, or it never
  // existed. A silent tab is NOT known to be gone.
  function provenClosed(id) {
    if (!id || id === tabId) return false;
    const record = recordOf(id);
    // A page that runs without locks (it says so in its record) holds none,
    // so a free lock says nothing about it: go by its goodbye mark.
    if (heldNow && !record?.nolocks) return !heldNow.has(lockNameOf(id));
    return !record || Boolean(record.left);
  }
  // Only for wording and for the choice of a starting draft; never for
  // ownership. True when a tab that did not say goodbye has been silent.
  function silent(id) {
    const record = recordOf(id);
    return Boolean(record && !record.left && now() - (Number(record.beat) || 0) > staleMs);
  }
  const savedAt = (id) => Number(recordOf(id)?.saved) || 0;
  const sourceOf = (key, id) => local.getItem(ownerOf(key) === id ? key : draftKey(key, id));

  function reportSaveError(key, error) {
    lastSaveError = { key, message: String(error?.message || error), at: now() };
    if (typeof onSaveError === "function") { try { onSaveError(lastSaveError); } catch { /* reporting must not break saving */ } }
  }
  function writeRecord(id, patch) {
    try { local.setItem(recordKey(id), JSON.stringify({ ...(recordOf(id) || {}), ...patch })); } catch { /* a record is not project data */ }
  }

  // --- Who am I? ---
  let sessionId = null;
  try { sessionId = session.getItem(TAB_ID_KEY); } catch { sessionId = null; }
  let copyFrom = null;
  if (sessionId) {
    const record = recordOf(sessionId);
    const takenByLivePage = heldNow && !record?.nolocks
      ? heldNow.has(lockNameOf(sessionId))
      : Boolean(record && !record.left && record.instance !== instance);
    if (takenByLivePage) {
      // A duplicated tab (the browser copied sessionStorage), or, without
      // locks, possibly a page that died without a goodbye. Either way the
      // id is not ours to share: take a new one and start from a copy.
      copyFrom = sessionId;
      tabId = randomId("tab");
    } else {
      tabId = sessionId;
    }
  } else if (!heldNow && primaryKey) {
    // Without locks a dead owner can never be told from a suspended one, so
    // its key stays out of reach. To keep a single-tab user on one draft
    // after that, a fresh tab continues the most recently saved draft that
    // was closed properly, when that is newer than the silent owner's.
    const owner = ownerOf(primaryKey);
    if (owner && !provenClosed(owner) && silent(owner)) {
      let best = null;
      for (let index = 0; index < local.length; index += 1) {
        const name = local.key(index) || "";
        const prefix = `${primaryKey}::tab::`;
        if (!name.startsWith(prefix)) continue;
        const id = name.slice(prefix.length);
        if (provenClosed(id) && savedAt(id) > savedAt(owner) && (!best || savedAt(id) > savedAt(best))) best = id;
      }
      if (best) tabId = best;
    }
  }
  if (!tabId) tabId = randomId("tab");
  try { session.setItem(TAB_ID_KEY, tabId); } catch { /* private mode: the id lives for this page only */ }

  function beat() {
    const record = recordOf(tabId) || {};
    delete record.left;
    if (heldNow) delete record.nolocks; else record.nolocks = true;
    try { local.setItem(recordKey(tabId), JSON.stringify({ ...record, instance, beat: now() })); } catch { /* not project data */ }
  }
  function release() {
    writeRecord(tabId, { instance, left: now() });
  }
  beat();

  // --- Which stored draft is this tab's? Decided once, at start. ---
  const usesOriginalKey = new Map();
  const unsavedCopy = new Map();
  for (const key of scoped) {
    let original = false;
    if (local.getItem(draftKey(key, tabId)) == null && !copyFrom) {
      const owner = ownerOf(key);
      if (owner === tabId) original = true;
      else if (!owner || provenClosed(owner)) {
        try { local.setItem(ownerKey(key), tabId); original = true; } catch (error) { reportSaveError(key, error); }
      }
    }
    usesOriginalKey.set(key, original);
    if (!original && local.getItem(draftKey(key, tabId)) == null) {
      // Start from a copy: of the tab this one duplicates, else of the saved
      // project. Stored now, so a reload shows the same thing later.
      const copy = copyFrom ? sourceOf(key, copyFrom) : local.getItem(key);
      if (copy != null) {
        try { local.setItem(draftKey(key, tabId), copy); } catch (error) { unsavedCopy.set(key, copy); reportSaveError(key, error); }
      }
    }
  }
  // The original key is ours only while the owner mark still says so. If the
  // page was set aside (back/forward cache) and another tab took over, this
  // tab continues on its own draft instead of writing over the new owner's.
  const onOriginal = (key) => usesOriginalKey.get(key) === true && ownerOf(key) === tabId;

  function draftIds() {
    const ids = new Set();
    for (let index = 0; index < local.length; index += 1) {
      const name = local.key(index) || "";
      for (const key of scoped) {
        const prefix = `${key}::tab::`;
        if (name.startsWith(prefix)) ids.add(name.slice(prefix.length));
      }
    }
    for (const key of scoped) {
      const owner = ownerOf(key);
      if (owner && local.getItem(key) != null) ids.add(owner);
    }
    ids.delete(tabId);
    return [...ids];
  }

  /** Drafts stored for other tabs. Reads only. */
  function listDrafts() {
    return draftIds().map((id) => {
      const text = primaryKey ? sourceOf(primaryKey, id) : null;
      let size = 0;
      for (const key of scoped) size += (sourceOf(key, id) || "").length;
      const record = recordOf(id);
      const closed = provenClosed(id);
      return {
        id,
        text,
        size,
        savedAt: Number(record?.saved) || 0,
        lastSeen: Math.max(Number(record?.beat) || 0, Number(record?.left) || 0),
        original: primaryKey ? ownerOf(primaryKey) === id : false,
        // "open": a page holds it. "closed": known to be gone.
        // "unknown": no goodbye and no way to tell (no Web Locks).
        state: closed ? "closed" : (heldNow && !record?.nolocks ? "open" : (silent(id) ? "unknown" : "open"))
      };
    }).sort((a, b) => b.savedAt - a.savedAt);
  }

  /**
   * Makes this tab show another draft after the next reload. A draft known
   * to be closed is continued in place; one that may still be open is
   * copied, so no two pages ever write the same draft. The draft this tab
   * had stays stored and can be recovered the same way.
   */
  function recover(id) {
    if (!draftIds().includes(id)) throw new Error("That draft is no longer stored.");
    let next = id;
    if (!provenClosed(id)) {
      next = randomId("tab");
      const written = [];
      try {
        for (const key of scoped) {
          const copy = sourceOf(key, id);
          if (copy != null) { local.setItem(draftKey(key, next), copy); written.push(draftKey(key, next)); }
        }
      } catch (error) {
        for (const name of written) { try { local.removeItem(name); } catch { /* own partial copy */ } }
        reportSaveError(primaryKey, error);
        throw error;
      }
      writeRecord(next, { instance: "copy", saved: savedAt(id), left: now() });
    }
    session.setItem(TAB_ID_KEY, next);
    release();
    return next;
  }

  /** Deletes one stored draft. Only ever called for an explicit user choice. */
  function discard(id) {
    if (id === tabId) throw new Error("This is the draft open in this tab.");
    if (!provenClosed(id) && !((!heldNow || recordOf(id)?.nolocks) && silent(id))) throw new Error("That draft is open in another tab.");
    for (const key of scoped) {
      if (ownerOf(key) === id) { local.removeItem(key); local.removeItem(ownerKey(key)); }
      local.removeItem(draftKey(key, id));
    }
    local.removeItem(recordKey(id));
  }

  let timer = null;
  let listening = false;
  return {
    get tabId() { return tabId; },
    get usesLocks() { return Boolean(heldNow); },
    get lastSaveError() { return lastSaveError; },
    isOwner: onOriginal,
    beat,
    release,
    listDrafts,
    recover,
    discard,
    /** For openTabScopedStorage: a newer picture of which pages exist. */
    setHeld(next) { heldNow = next; },
    // Starts the heartbeat. Kept separate so tests can drive time by hand.
    start(target = globalThis) {
      if (timer == null && typeof setInterval === "function") timer = setInterval(beat, heartbeatMs);
      if (!listening && target && typeof target.addEventListener === "function") {
        listening = true;
        target.addEventListener("pagehide", () => release());
        // A page restored from the back/forward cache is open again.
        target.addEventListener("pageshow", () => beat());
      }
      return this;
    },
    stop() {
      if (timer != null) clearInterval(timer);
      timer = null;
    },
    getItem(key) {
      if (!scoped.has(key)) return local.getItem(key);
      if (onOriginal(key)) return local.getItem(key);
      const own = local.getItem(draftKey(key, tabId));
      if (own != null) return own;
      return unsavedCopy.has(key) ? unsavedCopy.get(key) : null;
    },
    setItem(key, value) {
      if (!scoped.has(key)) { local.setItem(key, value); return; }
      try {
        local.setItem(onOriginal(key) ? key : draftKey(key, tabId), value);
      } catch (error) {
        // The previous stored draft is intact; nothing else is touched.
        reportSaveError(key, error);
        throw error;
      }
      unsavedCopy.delete(key);
      if (lastSaveError && lastSaveError.key === key) lastSaveError = null;
      writeRecord(tabId, { instance, saved: now() });
    },
    removeItem(key) {
      if (!scoped.has(key)) { local.removeItem(key); return; }
      local.removeItem(onOriginal(key) ? key : draftKey(key, tabId));
      unsavedCopy.delete(key);
    },
    key(index) { return local.key(index); },
    get length() { return local.length; }
  };
}

/**
 * Opens the per-tab storage. Uses Web Locks when the browser offers them and
 * they answer in time; otherwise falls back to pagehide marks.
 */
export async function openTabScopedStorage({ locks = globalThis.navigator?.locks, lockTimeoutMs = 1500, ...options } = {}) {
  if (!locks || typeof locks.request !== "function" || typeof locks.query !== "function") {
    return createTabScopedStorage({ ...options, held: null });
  }
  // Exactly one of two things happens: the lock path commits (from then on
  // it is waited for, whatever the clock says), or the timeout gives up on
  // it. After giving up, a late lock callback must do nothing at all: no
  // store, no storage write, no lifetime lock.
  let phase = "pending"; // "pending" | "committed" | "gaveUp"
  let timer = null;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const gaveUp = new Promise((resolveGaveUp) => {
    timer = setTimeout(() => {
      if (phase !== "pending") return;
      phase = "gaveUp";
      try { controller?.abort(); } catch { /* the guards below still hold */ }
      resolveGaveUp(null);
    }, lockTimeoutMs);
  });
  const setup = async () => {
    if (phase !== "pending") return null;
    let held = null;
    try { held = await heldTabLocks(locks); } catch { held = null; }
    if (phase !== "pending") return null;
    if (!held) { phase = "gaveUp"; return null; }
    // No await between this check and the construction below.
    phase = "committed";
    const candidate = createTabScopedStorage({ ...options, held });
    if (await holdTabLock(locks, candidate.tabId)) held.add(lockNameOf(candidate.tabId));
    else { candidate.setHeld(null); candidate.beat(); } // run on goodbye marks, and say so
    return candidate;
  };
  let request;
  try { request = locks.request(SETUP_LOCK, controller ? { signal: controller.signal } : {}, setup); } catch { request = Promise.resolve(null); }
  const withLocks = Promise.resolve(request).catch(() => null);
  let opened = await Promise.race([withLocks, gaveUp]);
  if (!opened && phase === "committed") opened = await withLocks;
  clearTimeout(timer);
  if (!opened) {
    phase = "gaveUp";
    opened = createTabScopedStorage({ ...options, held: null });
  }
  /** Call before listing, recovering or deleting: which pages exist now. */
  opened.refresh = async () => {
    if (!opened.usesLocks) return;
    try { opened.setHeld(await heldTabLocks(locks)); } catch { /* keep the last picture */ }
  };
  return opened;
}
