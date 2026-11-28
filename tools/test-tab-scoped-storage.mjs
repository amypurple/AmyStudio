#!/usr/bin/env node
// Project drafts per browser tab, with simulated storage, clock and page
// locks. What must hold:
//   - a single tab behaves as before (original key, one copy, recovery)
//   - two tabs never load or overwrite each other's draft, on reload, when
//     the owner is suspended past any timeout, or when ownership moved
//   - no draft is ever deleted except by an explicit discard()
//   - a failed save throws, is reported, and leaves stored drafts intact
//   - a draft that is not the owner's can be recovered by an explicit call
import assert from "node:assert/strict";
import { createTabScopedStorage, openTabScopedStorage } from "../studio/core/tabScopedStorage.js";

class FakeStorage {
  constructor(quota = Infinity) { this.map = new Map(); this.quota = quota; }
  get length() { return this.map.size; }
  key(index) { return [...this.map.keys()][index] ?? null; }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) {
    const next = new Map(this.map); next.set(key, String(value));
    let size = 0; for (const [k, v] of next) size += k.length + v.length;
    if (size > this.quota) throw new Error("QuotaExceededError");
    this.map = next;
  }
  removeItem(key) { this.map.delete(key); }
  clone() { const copy = new FakeStorage(this.quota); copy.map = new Map(this.map); return copy; }
}
// Web Locks, as far as the module uses them. kill(name) is the browser
// releasing a page's lock because the page is gone.
class FakeLocks {
  constructor() { this.held = new Set(); }
  async query() { return { held: [...this.held].map((name) => ({ name })) }; }
  async request(name, options, callback) {
    if (typeof options === "function") { callback = options; options = {}; }
    if (this.held.has(name)) {
      if (options.ifAvailable) return callback(null);
      throw new Error("test locks do not queue");
    }
    this.held.add(name);
    try { return await Promise.race([callback({ name }), new Promise((done) => { this["release:" + name] = done; })]); }
    finally { this.held.delete(name); }
  }
  kill(name) { this["release:" + name]?.(); this.held.delete(name); }
}

const KEY = "amy_studio_project_v1";
const DAY = 24 * 60 * 60 * 1000;
let clock = 1_000_000;
const now = () => clock;
let serial = 0;
const draftNames = (local) => [...local.map.keys()].filter((name) => name.includes("::tab::")).sort();
const snapshot = (local) => JSON.stringify([...local.map].filter(([name]) => name === KEY || name.includes("::tab::")).sort());

function world({ withLocks, quota = Infinity }) {
  const local = new FakeStorage(quota);
  const locks = withLocks ? new FakeLocks() : null;
  const errors = [];
  async function open(session = new FakeStorage()) {
    const options = { local, session, scopedKeys: [KEY], now, instance: "instance-" + (serial += 1), onSaveError: (error) => errors.push(error) };
    const store = withLocks ? await openTabScopedStorage({ ...options, locks }) : createTabScopedStorage({ ...options, held: null });
    return { session, store, lock: "amy_studio_tab::" + store.tabId };
  }
  // Closed properly: pagehide ran, then the page (and its lock) is gone.
  const close = (tab) => { tab.store.release(); locks?.kill(tab.lock); };
  // Gone without a goodbye: crash, kill, discard.
  const crash = (tab) => { locks?.kill(tab.lock); };
  const reload = async (tab) => { close(tab); return open(tab.session); };
  return { local, locks, errors, open, close, crash, reload };
}

for (const withLocks of [true, false]) {
  const label = withLocks ? "[Web Locks] " : "[no Web Locks] ";
  const { local, open, close, reload } = world({ withLocks });

  // --- Single tab: exactly the old behaviour ---
  let a = await open();
  assert.equal(a.store.usesLocks, withLocks);
  assert.equal(a.store.getItem(KEY), null);
  a.store.setItem(KEY, "alpha-1");
  assert.equal(local.getItem(KEY), "alpha-1", label + "a single tab writes the original key");
  assert.deepEqual(draftNames(local), [], label + "and stores no second copy");
  a = await reload(a);
  assert.equal(a.store.getItem(KEY), "alpha-1", label + "reload keeps the draft");
  a.store.setItem("unrelated", "x");
  assert.equal(local.getItem("unrelated"), "x", label + "other keys pass through");

  // --- Second tab while the first is open ---
  let b = await open();
  assert.notEqual(b.store.tabId, a.store.tabId);
  assert.equal(b.store.getItem(KEY), "alpha-1", label + "a second tab starts from a copy");
  b.store.setItem(KEY, "beta-1");
  assert.equal(local.getItem(KEY), "alpha-1", label + "the second tab does not overwrite the first");
  a.store.setItem(KEY, "alpha-2");
  assert.equal(b.store.getItem(KEY), "beta-1", label + "nor the first the second");

  // --- The acceptance case: reload either tab ---
  b = await reload(b);
  assert.equal(b.store.getItem(KEY), "beta-1", label + "reloading BETA gives BETA back");
  a = await reload(a);
  assert.equal(a.store.getItem(KEY), "alpha-2", label + "reloading ALPHA gives ALPHA back");

  // --- A second tab that never edits reloads to what it showed ---
  let c = await open();
  assert.equal(c.store.getItem(KEY), "alpha-2");
  a.store.setItem(KEY, "alpha-3");
  c = await reload(c);
  assert.equal(c.store.getItem(KEY), "alpha-2", label + "an unedited second tab reloads to the copy it started from");
  close(c);

  // --- Owner suspended far past any timeout, with no goodbye ---
  clock += 30 * DAY;
  const stranger = await open();
  assert.equal(stranger.store.isOwner(KEY), false, label + "a silent owner is not a closed owner: its key is not claimed");
  assert.equal(stranger.store.getItem(KEY), "alpha-3", label + "the new tab starts from a copy");
  stranger.store.setItem(KEY, "stranger-1");
  assert.equal(local.getItem(KEY), "alpha-3", label + "and does not overwrite the suspended owner's draft");
  // The owner resumes and carries on.
  a.store.beat();
  a.store.setItem(KEY, "alpha-4");
  assert.equal(local.getItem(KEY), "alpha-4", label + "the resumed owner still saves to its own key");
  assert.equal(stranger.store.getItem(KEY), "stranger-1", label + "the other tab still reads its own draft");
  assert.equal((await reload(stranger)).store.getItem(KEY), "stranger-1");
  assert.equal(b.store.getItem(KEY), "beta-1", label + "a third, equally old tab is untouched too");

  // --- Nothing was deleted along the way, however old ---
  const names = draftNames(local);
  assert.equal(names.length, 3, label + "every tab's draft is still stored after 30 days: " + names.join(", "));

  // --- Duplicated tab: same sessionStorage, original still open ---
  const duplicate = await open(a.session.clone());
  assert.notEqual(duplicate.store.tabId, a.store.tabId, label + "a duplicate does not share the original's id");
  assert.equal(duplicate.store.getItem(KEY), "alpha-4", label + "it starts from what the original showed");
  duplicate.store.setItem(KEY, "dup-1");
  assert.equal(a.store.getItem(KEY), "alpha-4", label + "and saves separately");

  // --- Everything closed properly; a normal return ---
  for (const tab of [a, b, duplicate]) close(tab);
  const later = await open();
  assert.equal(later.store.isOwner(KEY), true, label + "a fresh tab takes over from an owner that closed");
  assert.equal(later.store.getItem(KEY), "alpha-4", label + "a normal return recovers the owner's last draft");

  // --- Recovering a draft that is not the owner's ---
  const drafts = later.store.listDrafts();
  const beta = drafts.find((draft) => draft.text === "beta-1");
  assert.ok(beta, label + "BETA's draft is listed: " + drafts.map((draft) => draft.text).join(", "));
  assert.equal(beta.state, "closed");
  const before = snapshot(local);
  later.store.recover(beta.id);
  assert.equal(snapshot(local), before, label + "recovering a closed draft copies and deletes nothing");
  const recovered = await reload(later);
  assert.equal(recovered.store.tabId, beta.id, label + "the closed draft is continued in place");
  assert.equal(recovered.store.getItem(KEY), "beta-1", label + "the tab now shows the recovered draft");
  recovered.store.setItem(KEY, "beta-2");
  assert.equal(local.getItem(KEY), "alpha-4", label + "the draft this tab had before is still stored");
  assert.ok(recovered.store.listDrafts().some((draft) => draft.text === "alpha-4" && draft.original), label + "and is listed for recovery in turn");

  // --- A draft open elsewhere: recovered as a copy, cannot be deleted ---
  const other = await open();
  const open1 = other.store.listDrafts().find((draft) => draft.id === recovered.store.tabId);
  assert.equal(open1.state, "open");
  assert.throws(() => other.store.discard(open1.id), /open in another tab/, label + "an open draft cannot be deleted");
  const copyId = other.store.recover(open1.id);
  assert.notEqual(copyId, open1.id, label + "an open draft is copied, never shared");
  const onCopy = await reload(other);
  assert.equal(onCopy.store.getItem(KEY), "beta-2");
  onCopy.store.setItem(KEY, "copy-1");
  assert.equal(recovered.store.getItem(KEY), "beta-2", label + "the open original is untouched by the copy");

  // --- Deleting happens only on request, and only that draft ---
  const victim = onCopy.store.listDrafts().find((draft) => draft.text === "dup-1");
  const count = draftNames(local).length;
  onCopy.store.discard(victim.id);
  assert.equal(draftNames(local).length, count - 1, label + "discard removes exactly one draft");
  assert.ok(!onCopy.store.listDrafts().some((draft) => draft.text === "dup-1"));
  assert.equal(local.getItem(KEY), "alpha-4");
}

// --- Web Locks: the owner is known to be gone without a goodbye ---
{
  const { local, open, crash } = world({ withLocks: true });
  const owner = await open();
  owner.store.setItem(KEY, "owner-1");
  crash(owner);
  const next = await open();
  assert.equal(next.store.isOwner(KEY), true, "[Web Locks] a crashed owner's key is taken over at once");
  assert.equal(next.store.getItem(KEY), "owner-1");
  next.store.setItem(KEY, "next-1");
  // The crashed tab comes back (session restore, Reopen Closed Tab).
  const back = await open(owner.session);
  assert.equal(back.store.tabId, owner.store.tabId);
  assert.equal(back.store.isOwner(KEY), false, "[Web Locks] the returning tab does not take the key back");
  back.store.setItem(KEY, "back-1");
  assert.equal(local.getItem(KEY), "next-1", "[Web Locks] and does not overwrite the new owner");
  assert.equal(next.store.getItem(KEY), "next-1");
  assert.equal(back.store.getItem(KEY), "back-1");
}

// --- No Web Locks: owner said goodbye, another tab claimed, owner returns ---
{
  const { local, open, close } = world({ withLocks: false });
  const owner = await open();
  owner.store.setItem(KEY, "owner-1");
  owner.store.release();                    // pagehide into the back/forward cache
  const claimer = await open();
  assert.equal(claimer.store.isOwner(KEY), true);
  claimer.store.setItem(KEY, "claimer-1");
  owner.store.beat();                       // pageshow: the old page is back, state in memory
  assert.equal(owner.store.isOwner(KEY), false, "[no Web Locks] the returning page sees it is no longer the owner");
  clock += 1000;
  owner.store.setItem(KEY, "owner-2");
  assert.equal(local.getItem(KEY), "claimer-1", "[no Web Locks] and saves beside the new owner, not over it");
  assert.equal(owner.store.getItem(KEY), "owner-2");
  assert.equal(claimer.store.getItem(KEY), "claimer-1");

  // A dead owner cannot be told from a suspended one here. Later sessions
  // continue one draft instead of adding a new one each time.
  close(owner);
  clock += 2 * DAY;                         // claimer died without a goodbye
  const s1 = await open();
  assert.equal(s1.store.isOwner(KEY), false);
  assert.equal(s1.store.getItem(KEY), "owner-2", "[no Web Locks] a fresh tab continues the newest properly closed draft");
  s1.store.setItem(KEY, "session-1");
  close(s1);
  const countAfterOne = draftNames(local).length;
  clock += DAY;
  const s2 = await open();
  assert.equal(s2.store.getItem(KEY), "session-1", "[no Web Locks] the next session continues it");
  s2.store.setItem(KEY, "session-2");
  assert.equal(draftNames(local).length, countAfterOne, "[no Web Locks] sessions do not pile up drafts");
  assert.equal(local.getItem(KEY), "claimer-1", "[no Web Locks] the silent owner's draft is still there");
  const silentDraft = s2.store.listDrafts().find((draft) => draft.original);
  assert.equal(silentDraft.state, "unknown", "[no Web Locks] and is listed as possibly open");
}

// --- Storage full: the save fails loudly and nothing stored changes ---
for (const withLocks of [true, false]) {
  const label = withLocks ? "[Web Locks] " : "[no Web Locks] ";
  const { local, errors, open, close } = world({ withLocks, quota: 900 });
  const first = await open();
  first.store.setItem(KEY, "x".repeat(80));
  const second = await open();
  second.store.setItem(KEY, "y".repeat(80));
  close(second);                            // a closed tab's only saved draft
  clock += 30 * DAY;
  const third = await open();
  third.store.setItem(KEY, "small");
  const before = snapshot(local);
  assert.throws(() => third.store.setItem(KEY, "z".repeat(400)), /Quota/, label + "a save that does not fit throws");
  assert.equal(errors.at(-1)?.key, KEY, label + "and is reported");
  assert.equal(third.store.lastSaveError?.key, KEY);
  assert.equal(snapshot(local), before, label + "no stored draft changed: not the closed tab's, not this tab's previous one");
  assert.equal(third.store.getItem(KEY), "small");
  third.store.setItem(KEY, "fits");
  assert.equal(third.store.lastSaveError, null, label + "a later save that fits clears the error");
  // The user makes room by deleting a draft they chose.
  third.store.discard(third.store.listDrafts().find((draft) => draft.text === "y".repeat(80)).id);
  third.store.setItem(KEY, "z".repeat(150));
  assert.equal(third.store.getItem(KEY), "z".repeat(150));
  assert.equal(first.store.getItem(KEY), "x".repeat(80));
}

// --- Web Locks that answer too late: the fallback store stands alone ---
// The lock path may wake up at three points after the timeout already gave
// up: before its callback runs, during the lock query, or (if the manager
// ignores the abort signal) with the callback still queued. In each case
// nothing may be written, no second store built, no lifetime lock taken.
{
  const tick = (ms) => new Promise((done) => setTimeout(done, ms));
  const picture = (...stores) => JSON.stringify(stores.map((store) => [...store.map].sort()));
  const variants = {
    "request queued, honours abort": { requestDelay: 120, queryDelay: 0, honoursAbort: true },
    "request queued, ignores abort": { requestDelay: 120, queryDelay: 0, honoursAbort: false },
    "lock query slow": { requestDelay: 0, queryDelay: 120, honoursAbort: false },
    "request and query slow": { requestDelay: 60, queryDelay: 120, honoursAbort: false }
  };
  for (const [name, { requestDelay, queryDelay, honoursAbort }] of Object.entries(variants)) {
    const local = new FakeStorage();
    const session = new FakeStorage();
    // Another tab's saved project and owner mark are already there.
    local.setItem(KEY, "existing");
    local.setItem(KEY + "::owner", "tab-someone");
    local.setItem("amy_studio_tab::tab-someone", JSON.stringify({ instance: "other", beat: clock }));
    const seen = { callbacks: 0, queries: 0, held: new Set(), aborted: 0 };
    const slow = {
      async query() { seen.queries += 1; await tick(queryDelay); return { held: [...seen.held].map((held) => ({ name: held })) }; },
      request(lockName, options, callback) {
        if (typeof options === "function") { callback = options; options = {}; }
        return new Promise((resolveRequest, rejectRequest) => {
          const run = async () => {
            if (honoursAbort && options.signal?.aborted) return;
            if (options.ifAvailable && seen.held.has(lockName)) { resolveRequest(await callback(null)); return; }
            seen.callbacks += 1;
            seen.held.add(lockName);
            try { resolveRequest(await callback({ name: lockName })); } finally { seen.held.delete(lockName); }
          };
          if (honoursAbort) options.signal?.addEventListener("abort", () => { seen.aborted += 1; rejectRequest(new Error("AbortError")); });
          setTimeout(run, lockName === "amy_studio_tab_setup" ? requestDelay : 0);
        });
      }
    };
    const store = await openTabScopedStorage({ local, session, scopedKeys: [KEY], now, instance: "late-" + name, locks: slow, lockTimeoutMs: 30 });
    assert.equal(store.usesLocks, false, name + ": a lock manager that is too slow falls back");
    assert.equal(store.isOwner(KEY), false, name + ": and the fallback tab does not take a live owner's key");
    const after = picture(local, session);
    clock += 5000;                          // a late write would carry a new time
    await tick(400);                        // every pending callback has had its turn
    assert.equal(picture(local, session), after, name + ": neither store changed when the pending lock callback completed");
    assert.deepEqual([...seen.held], [], name + ": no lock is held afterwards (no lifetime lock for a second store)");
    assert.ok(![...local.map.keys()].some((key) => key.startsWith("amy_studio_tab::") && !key.endsWith(store.tabId) && !key.endsWith("tab-someone")), name + ": no record of a second tab id appeared");
    if (honoursAbort) assert.equal(seen.callbacks, 0, name + ": the queued request was aborted and its callback never ran");
    if (honoursAbort) assert.equal(seen.aborted, 1);
    store.setItem(KEY, "mine");
    assert.equal(local.getItem(KEY), "existing", name + ": the fallback store works and keeps to its own draft");
  }

  // The other side of the same rule: once the lock path has committed, the
  // timeout does not start a fallback beside it.
  const local = new FakeStorage();
  const session = new FakeStorage();
  const held = new Set();
  let builds = 0;
  const slowGrant = {
    async query() { return { held: [...held].map((name) => ({ name })) }; },
    async request(lockName, options, callback) {
      if (typeof options === "function") { callback = options; options = {}; }
      if (lockName !== "amy_studio_tab_setup") { builds += 1; await tick(120); }
      held.add(lockName);
      try { return await Promise.race([callback({ name: lockName }), new Promise(() => {})]); } finally { held.delete(lockName); }
    }
  };
  const committed = await openTabScopedStorage({ local, session, scopedKeys: [KEY], now, locks: slowGrant, lockTimeoutMs: 30 });
  assert.equal(committed.usesLocks, true, "a lock path that has committed is waited for, not abandoned");
  assert.equal(builds, 1);
  assert.equal([...local.map.keys()].filter((key) => key.startsWith("amy_studio_tab::")).length, 1, "one tab record: no second store was built");
  assert.equal(session.getItem("amy_studio_tab_id"), committed.tabId);
}

// --- A tab on goodbye marks beside tabs on Web Locks ---
{
  const { local, locks, open } = world({ withLocks: true });
  const plain = createTabScopedStorage({ local, session: new FakeStorage(), scopedKeys: [KEY], now, instance: "plain", held: null });
  plain.setItem(KEY, "plain-1");
  assert.equal(plain.isOwner(KEY), true);
  const locked = await open();
  assert.equal(locked.store.isOwner(KEY), false, "a tab without a lock is not taken for closed by a tab that uses locks");
  locked.store.setItem(KEY, "locked-1");
  assert.equal(local.getItem(KEY), "plain-1");
  assert.equal(locked.store.listDrafts().find((draft) => draft.original).state, "open");
  plain.release();
  locks.kill(locked.lock); locked.store.release();
  assert.equal((await open()).store.isOwner(KEY), true, "after its goodbye its key can be taken over");
}

console.log("PASS: tab-scoped project drafts, with and without Web Locks (single tab unchanged; reloads isolated; suspended owner never displaced; returning owner never overwrites or is overwritten; nothing deleted without discard; late lock callback after fallback changes nothing; failed save throws and changes nothing; drafts listed and recovered)");
