// Saved drafts of other Studio tabs: list them, open one in this tab, or
// delete one. Nothing is deleted except by the Delete button, and only after
// a second click on the same row. Also shows a standing warning while this
// tab's draft could not be saved in the browser.

export function describeDraft(draft, { now = Date.now(), currentText = null } = {}) {
  let name = "Untitled project";
  let files = 0;
  try {
    const project = JSON.parse(draft.text || "null");
    if (project && typeof project === "object") {
      if (project.projectName) name = String(project.projectName);
      files = Array.isArray(project.projectFiles) ? project.projectFiles.length : 0;
    }
  } catch { name = "Unreadable draft"; }
  const stamp = draft.savedAt || draft.lastSeen;
  const state = draft.state === "open" ? "open in another tab"
    : draft.state === "unknown" ? "may still be open in another tab"
      : "tab closed";
  return {
    name,
    detail: [
      stamp ? `saved ${formatAge(now - stamp)}` : "saved earlier",
      `${Math.max(1, Math.round(draft.size / 1024))} KB`,
      files ? `${files} file${files === 1 ? "" : "s"}` : "",
      currentText != null && currentText === draft.text ? "same as this tab's project" : "",
      state
    ].filter(Boolean).join(" · ")
  };
}

export function formatAge(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function createDraftRecoveryUi({ storage, primaryKey = null, dialog, list, empty, closeButton, openButton, warning, setStatus = () => {}, reload = () => globalThis.location.reload() }) {
  let armed = null;

  async function render() {
    await storage.refresh?.();
    const drafts = storage.listDrafts();
    list.textContent = "";
    empty.hidden = drafts.length > 0;
    for (const draft of drafts) {
      const text = describeDraft(draft, { currentText: primaryKey ? storage.getItem(primaryKey) : null });
      const row = document.createElement("li");
      row.className = "draft-recovery__row";
      row.dataset.draftId = draft.id;
      const label = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = text.name;
      const detail = document.createElement("small");
      detail.textContent = text.detail;
      label.append(title, detail);
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = draft.state === "closed" ? "Open in this tab" : "Open a copy in this tab";
      open.dataset.action = "open";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.dataset.action = "delete";
      remove.textContent = armed === draft.id ? "Really delete?" : "Delete";
      remove.disabled = draft.state === "open";
      if (remove.disabled) remove.title = "Close the tab that has this draft open first.";
      row.append(label, open, remove);
      list.append(row);
    }
    return drafts;
  }

  list.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    const id = button?.closest("[data-draft-id]")?.dataset.draftId;
    if (!id) return;
    try {
      await storage.refresh?.();
      if (button.dataset.action === "open") {
        storage.recover(id);
        // The project this tab had stays saved and appears in this list.
        reload();
        return;
      }
      if (armed !== id) { armed = id; await render(); return; }
      armed = null;
      storage.discard(id);
      setStatus("Draft deleted.");
    } catch (error) {
      armed = null;
      setStatus(`Drafts: ${error?.message || error}`);
    }
    await render();
  });
  closeButton.addEventListener("click", () => dialog.close());
  openButton.addEventListener("click", async () => {
    armed = null;
    await render();
    dialog.showModal();
  });

  function showSaveState() {
    const problem = storage.lastSaveError;
    warning.hidden = !problem;
    return problem;
  }
  const timer = setInterval(showSaveState, 2000);

  return {
    render,
    showSaveState,
    stop() { clearInterval(timer); },
    // Tells the user once, at start, that another draft is newer than the
    // project this tab opened. It never switches on its own.
    async announce() {
      if (showSaveState()) return;
      await storage.refresh?.();
      const waiting = storage.listDrafts().filter((draft) => draft.state !== "open");
      if (waiting.length) setStatus(`${waiting.length} saved draft${waiting.length === 1 ? "" : "s"} from other tabs: Main menu › File › Recover Drafts.`);
    }
  };
}
