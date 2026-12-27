import { getEditorAdapter } from "./editorAdapter.js";
import { extractProjectSymbols, placeholderRanges, rankCompletions } from "./autocompleteEngine.js?v=20261127-engine";

export const AMY_AUTOCOMPLETE_STORAGE_KEY = "amy_studio_autocomplete_v1";

export function loadAutocompletePreference(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(AMY_AUTOCOMPLETE_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveAutocompletePreference(enabled, storage = globalThis.localStorage) {
  try {
    storage?.setItem(AMY_AUTOCOMPLETE_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Storage can be unavailable in private or embedded browser contexts.
  }
}

export function currentLineInfo(text, caret) {
  const lineStart = text.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
  const lineEndRaw = text.indexOf("\n", caret);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const line = text.slice(lineStart, lineEnd);
  return { lineStart, lineEnd, line };
}

export function currentWordInfo(text, caret) {
  let start = caret;
  let end = caret;
  while (start > 0 && /[A-Za-z0-9_$]/.test(text[start - 1])) start -= 1;
  while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
  return {
    start,
    end,
    word: text.slice(start, end)
  };
}

export function createAutocompleteController(ctx) {
  const {
    els,
    stripAmyInlineComment,
    isSupportedSourceTypeName,
    autocompleteCommandBias,
    AMY_AUTOCOMPLETE,
    getState,
    setState,
    onSourceMutated,
    onAutocompleteApplied,
    onScheduleInsightsRefresh,
    isEnabled = () => true
  } = ctx;
  const sourceEditor = getEditorAdapter(els.sourceEditor);

  let cachedSymbolSource = null;
  let cachedSymbolItems = [];

  function extractProjectAutocompleteItems(sourceText) {
    const normalizedSource = String(sourceText || "");
    if (normalizedSource === cachedSymbolSource) return cachedSymbolItems;
    cachedSymbolSource = normalizedSource;
    cachedSymbolItems = extractProjectSymbols(normalizedSource, isSupportedSourceTypeName);
    return cachedSymbolItems;
  }

  // After a statement is inserted, its example names are visited with Tab.
  let placeholderSession = null;

  function selectPlaceholder(lineStart, fromColumn) {
    const text = sourceEditor.getText();
    const { lineEnd } = currentLineInfo(text, lineStart);
    const known = new Set(extractProjectAutocompleteItems(text).map((symbol) => symbol.name.toLowerCase()));
    const range = placeholderRanges(text.slice(lineStart, lineEnd), known).find((item) => item.start >= fromColumn);
    if (!range) return false;
    sourceEditor.setSelection(lineStart + range.start, lineStart + range.end);
    return true;
  }

  function jumpToNextPlaceholder() {
    if (!placeholderSession) return false;
    const selection = sourceEditor.getSelection();
    const { lineStart } = currentLineInfo(sourceEditor.getText(), selection.start);
    if (lineStart !== placeholderSession.lineStart) { placeholderSession = null; return false; }
    if (selectPlaceholder(lineStart, selection.end - lineStart + (selection.end > selection.start ? 0 : 1))) return true;
    placeholderSession = null;
    return false;
  }

  els.sourceEditor.addEventListener("keydown", (event) => {
    if (!placeholderSession) return;
    if (event.key === "Escape" || event.key === "Enter" || event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (els.sourceAutocomplete.classList.contains("hidden")) placeholderSession = null;
      return;
    }
    if (event.key !== "Tab" || event.shiftKey || !els.sourceAutocomplete.classList.contains("hidden")) return;
    if (jumpToNextPlaceholder()) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  els.sourceEditor.addEventListener("mousedown", () => { placeholderSession = null; });

  function closeAutocomplete() {
    setState({
      autocompleteItems: [],
      autocompleteIndex: 0,
      autocompleteWordStart: 0,
      autocompleteWordEnd: 0
    });
    els.sourceAutocomplete.innerHTML = "";
    els.sourceAutocomplete.classList.add("hidden");
  }

  function applyAutocomplete(item) {
    const caretPos = sourceEditor.getSelection().start;
    const editorText = sourceEditor.getText();
    const state = getState();
    if (item.mode === "symbol") {
      const caret = state.autocompleteWordStart + item.snippet.length;
      sourceEditor.replaceRange(item.snippet, state.autocompleteWordStart, state.autocompleteWordEnd, {
        selection: { start: caret, end: caret },
        notify: false
      });
    } else {
      const { lineStart, lineEnd } = currentLineInfo(editorText, caretPos);
      const indent = (/^\s*/.exec(editorText.slice(lineStart, lineEnd)) || [""])[0];
      const replacement = indent + item.snippet;
      const caret = lineStart + replacement.length;
      sourceEditor.replaceRange(replacement, lineStart, lineEnd, {
        selection: { start: caret, end: caret },
        notify: false
      });
      placeholderSession = selectPlaceholder(lineStart, indent.length) ? { lineStart } : null;
    }
    onSourceMutated(sourceEditor.getText());
    closeAutocomplete();
    onScheduleInsightsRefresh();
    if (onAutocompleteApplied) onAutocompleteApplied(item);
  }

  function renderAutocomplete(items) {
    setState({
      autocompleteItems: items,
      autocompleteIndex: 0
    });
    if (!items.length) {
      closeAutocomplete();
      return;
    }
    els.sourceAutocomplete.innerHTML = "";
    for (const [index, item] of items.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `autocomplete__item${index === 0 ? " autocomplete__item--active" : ""}`;
      // Text nodes, not innerHTML: statements such as "if X < 10 then" must
      // show their "<" instead of being parsed as markup.
      const label = document.createElement("div");
      label.className = "autocomplete__label";
      label.textContent = item.snippet;
      if (item.mode === "symbol" && item.kind) {
        const badge = document.createElement("span");
        badge.className = "autocomplete__kind autocomplete__kind--" + item.kind;
        badge.textContent = item.kind;
        label.appendChild(badge);
      }
      const detail = document.createElement("div");
      detail.className = "autocomplete__detail";
      detail.textContent = item.detail || "";
      if (item.level) button.dataset.level = item.level;
      button.append(label, detail);
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        applyAutocomplete(item);
      });
      els.sourceAutocomplete.appendChild(button);
    }
    els.sourceAutocomplete.classList.remove("hidden");
  }

  function syncAutocompleteSelection() {
    const { autocompleteIndex } = getState();
    const buttons = [...els.sourceAutocomplete.querySelectorAll(".autocomplete__item")];
    buttons.forEach((button, index) => {
      button.classList.toggle("autocomplete__item--active", index === autocompleteIndex);
    });
  }

  function updateAutocomplete({ force = false } = {}) {
    if (!isEnabled()) {
      closeAutocomplete();
      return;
    }
    const editorText = sourceEditor.getText();
    const caret = sourceEditor.getSelection().start;
    const { line } = currentLineInfo(editorText, caret);
    const wordInfo = currentWordInfo(editorText, caret);
    setState({
      autocompleteWordStart: wordInfo.start,
      autocompleteWordEnd: wordInfo.end
    });
    const trimmed = line.trim();
    if ((!trimmed && !force && !wordInfo.word) || /[:{}]$/.test(trimmed)) {
      closeAutocomplete();
      return;
    }
    const { lineStart } = currentLineInfo(editorText, caret);
    const matches = rankCompletions({
      line,
      column: caret - lineStart,
      word: editorText.slice(wordInfo.start, caret),
      force,
      catalog: AMY_AUTOCOMPLETE,
      symbols: extractProjectAutocompleteItems(editorText),
      commandBias: autocompleteCommandBias
    });
    renderAutocomplete(matches);
  }

  return {
    currentLineInfo,
    currentWordInfo,
    closeAutocomplete,
    applyAutocomplete,
    renderAutocomplete,
    syncAutocompleteSelection,
    updateAutocomplete,
    jumpToNextPlaceholder
  };
}
