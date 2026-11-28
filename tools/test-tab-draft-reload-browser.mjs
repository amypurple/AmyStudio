#!/usr/bin/env node
// Two Studio tabs, two projects, real browser storage: each tab reloads to
// its own project, a single tab still writes the original key only, and
// coming back in a fresh tab after everything was closed recovers the draft.
// Needs no tool bridge, so it runs the same on any bridge version.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { launchBrowser, loadPlaywright, serveRepository, watchPage } from "./browser-test-support.mjs";

const playwright = loadPlaywright("tab draft reload browser test");
const root = resolve(import.meta.dirname, "..");
const server = await serveRepository(root);
const browser = await launchBrowser(playwright);
const problems = [];
const external = [];
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const KEY = "amy_studio_project_v1";

const program = (name) => `project "${name}"\nu8 Marker${name} = 1\nsub start:\n  tile screen\n  screen on\n  loop forever\nend sub\n`;
async function openStudio() {
  const page = await context.newPage();
  watchPage(page, problems, external);
  await page.goto(`${server.base}/studio/`);
  await page.waitForSelector("#sourceEditor", { timeout: 30000 });
  await page.waitForTimeout(1500);
  return page;
}
async function type(page, name) {
  await page.evaluate((text) => {
    const editor = document.getElementById("sourceEditor");
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, program(name));
  await page.waitForTimeout(1200);
}
async function reload(page) {
  await page.reload();
  await page.waitForSelector("#sourceEditor");
  await page.waitForTimeout(1500);
}
const sourceOf = (page) => page.evaluate(() => document.getElementById("sourceEditor").value);
const draftKeys = (page) => page.evaluate((key) => Object.keys(localStorage).filter((name) => name.startsWith(key + "::tab::")), KEY);

try {
  // ---- Single tab: as before, one copy under the original key ----
  const alpha = await openStudio();
  await type(alpha, "ALPHA");
  assert.match(await alpha.evaluate((key) => localStorage.getItem(key) || "", KEY), /MarkerALPHA/, "a single tab saves under the original key");
  assert.deepEqual(await draftKeys(alpha), [], "a single tab stores no per-tab copy");
  await reload(alpha);
  assert.match(await sourceOf(alpha), /MarkerALPHA/, "single tab: reload keeps the project");

  // ---- Second tab: starts from the saved project, then diverges ----
  const beta = await openStudio();
  assert.match(await sourceOf(beta), /MarkerALPHA/, "a second tab opens the saved project");
  await type(beta, "BETA");
  assert.match(await sourceOf(alpha), /MarkerALPHA/);

  // ---- The acceptance case: reload either tab ----
  const betaBefore = await sourceOf(beta);
  await reload(beta);
  assert.doesNotMatch(await sourceOf(beta), /MarkerALPHA/, "after reload BETA does not show ALPHA's project");
  assert.equal(await sourceOf(beta), betaBefore, "after reload BETA is the project it was");
  await type(alpha, "ALPHA");
  const alphaBefore = await sourceOf(alpha);
  await reload(alpha);
  assert.equal(await sourceOf(alpha), alphaBefore, "after reload ALPHA is the project it was");
  await reload(beta);
  assert.equal(await sourceOf(beta), betaBefore, "BETA again, after ALPHA saved and reloaded");
  assert.match(await alpha.evaluate((key) => localStorage.getItem(key) || "", KEY), /MarkerALPHA/, "the original key still holds the first tab's project");

  // ---- A second tab that changes nothing reloads to what it showed ----
  const viewer = await openStudio();
  const viewerBefore = await sourceOf(viewer);
  await type(alpha, "ALPHA2");
  await reload(viewer);
  assert.equal(await sourceOf(viewer), viewerBefore, "an unedited second tab reloads to the project it opened with");
  await viewer.close({ runBeforeUnload: true });

  // ---- An owner that went silent is not an owner that closed ----
  assert.equal(await alpha.evaluate(() => window.__amyStudioDrafts.usesLocks), true, "the browser's Web Locks are in use");
  await alpha.evaluate((key) => {
    // Make ALPHA look a month silent, as a suspended page would.
    const name = "amy_studio_tab::" + window.__amyStudioDrafts.tabId;
    window.__amyStudioDrafts.stop();
    localStorage.setItem(name, JSON.stringify({ ...JSON.parse(localStorage.getItem(name)), beat: Date.now() - 30 * 24 * 3600 * 1000 }));
  }, KEY);
  const stranger = await openStudio();
  assert.equal(await stranger.evaluate((key) => window.__amyStudioDrafts.isOwner(key), KEY), false, "a new tab does not take over from a silent owner that is still open");
  await type(stranger, "STRANGER");
  assert.match(await alpha.evaluate((key) => localStorage.getItem(key) || "", KEY), /MarkerALPHA2/, "the silent owner's draft is not overwritten");
  await type(alpha, "ALPHA3");
  await reload(stranger);
  assert.match(await sourceOf(stranger), /MarkerSTRANGER/, "the new tab keeps its own project when the owner resumes saving");
  await reload(alpha);
  assert.match(await sourceOf(alpha), /MarkerALPHA3/, "the resumed owner keeps its own project");
  await stranger.close({ runBeforeUnload: true });

  // ---- Everything closed, then a normal return ----
  await beta.close({ runBeforeUnload: true });
  await alpha.close({ runBeforeUnload: true });
  await new Promise((done) => setTimeout(done, 500));
  let later = await openStudio();
  assert.match(await sourceOf(later), /MarkerALPHA3/, "a fresh tab after closing everything recovers the first tab's last draft");
  assert.equal(await later.evaluate((key) => window.__amyStudioDrafts.isOwner(key), KEY), true, "and takes over the original key");

  // ---- Nothing was deleted: every closed tab's draft is still stored ----
  const stored = await later.evaluate(() => window.__amyStudioDrafts.listDrafts().map((draft) => ({ id: draft.id, state: draft.state, marker: (draft.text.match(/Marker[A-Z0-9]+/) || [""])[0] })));
  for (const marker of ["MarkerBETA", "MarkerSTRANGER", "MarkerALPHA"]) assert.ok(stored.some((draft) => draft.marker === marker && draft.state === "closed"), `${marker} is still stored: ${JSON.stringify(stored)}`);

  // ---- Recover BETA's draft from the menu, without Reopen Closed Tab ----
  const betaDraft = stored.find((draft) => draft.marker === "MarkerBETA");
  await later.evaluate(() => document.getElementById("btnRecoverDrafts").click());
  await later.waitForSelector("#draftRecoveryDialog[open]");
  assert.equal(await later.locator("#draftRecoveryList li").count(), stored.length, "the dialog lists every stored draft");
  await Promise.all([
    later.waitForEvent("load"),
    later.locator(`#draftRecoveryList li[data-draft-id="${betaDraft.id}"] button[data-action="open"]`).click()
  ]);
  await later.waitForSelector("#sourceEditor");
  await later.waitForTimeout(1500);
  assert.equal(await sourceOf(later), betaBefore, "the tab now shows BETA's draft exactly");
  const afterRecover = await later.evaluate(() => window.__amyStudioDrafts.listDrafts().map((draft) => (draft.text.match(/Marker[A-Z0-9]+/) || [""])[0]));
  assert.ok(afterRecover.includes("MarkerALPHA3"), "the project the tab had before is still stored: " + afterRecover.join(", "));

  // ---- Delete needs two clicks and removes only that draft ----
  const victim = stored.find((draft) => draft.marker === "MarkerSTRANGER");
  await later.evaluate(() => document.getElementById("btnRecoverDrafts").click());
  await later.waitForSelector("#draftRecoveryDialog[open]");
  const rows = await later.locator("#draftRecoveryList li").count();
  const remove = later.locator(`#draftRecoveryList li[data-draft-id="${victim.id}"] button[data-action="delete"]`);
  await remove.click();
  await later.waitForTimeout(300);
  assert.equal(await later.locator("#draftRecoveryList li").count(), rows, "one click on Delete deletes nothing");
  assert.equal((await remove.textContent()).trim(), "Really delete?");
  await remove.click();
  await later.waitForTimeout(300);
  assert.equal(await later.locator("#draftRecoveryList li").count(), rows - 1, "the second click deletes that draft only");
  await later.locator("#btnCloseDraftRecovery").click();

  // ---- Storage full: warning shown, stored drafts unchanged ----
  const pick = () => Object.fromEntries(Object.keys(localStorage).filter((name) => name.startsWith("amy_studio_project_v1")).map((name) => [name, localStorage.getItem(name)]));
  const beforeFull = await later.evaluate(`(${pick})()`);
  await later.evaluate(() => {
    let chunk = "x".repeat(1024 * 1024);
    let index = 0;
    while (chunk.length >= 16) {
      try { localStorage.setItem("test_filler_" + index, chunk); index += 1; } catch { chunk = chunk.slice(0, chunk.length / 2); }
    }
  });
  assert.equal(await later.locator("#draftSaveWarning").isVisible(), false);
  const expectedErrors = problems.length;
  await later.evaluate((text) => {
    const editor = document.getElementById("sourceEditor");
    editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }, program("TOOBIG") + ("' padding line that does not fit\n").repeat(3000));
  await later.waitForTimeout(2500);
  assert.equal(await later.locator("#draftSaveWarning").isVisible(), true, "a failed save shows a standing warning");
  assert.deepEqual(await later.evaluate(`(${pick})()`), beforeFull, "no stored draft was changed or deleted by the failed save");
  problems.length = expectedErrors; // the quota error itself is expected here
  await later.evaluate(() => { for (const name of Object.keys(localStorage)) if (name.startsWith("test_filler_")) localStorage.removeItem(name); });
  await type(later, "FITS");
  await later.waitForTimeout(2500);
  assert.equal(await later.locator("#draftSaveWarning").isVisible(), false, "the warning goes once a save succeeds");
  await reload(later);
  assert.match(await sourceOf(later), /MarkerFITS/);

  assert.deepEqual(problems, [], problems.join("\n"));
  console.log("PASS: tab drafts (single tab unchanged; two tabs each reload to their own project; silent owner not displaced; fresh tab recovers the owner draft; other drafts kept, recovered from the menu, deleted only on request; failed save warned without touching stored drafts)");
} finally {
  await browser.close();
  server.close();
}
