// Context help: finds the catalog entries that describe the statement under the
// caret, so the editor can show its syntax and meaning without a search.
// Lower-case words in a catalog snippet are language words; capitalised words
// and numbers are placeholders (`draw object Knight frame Pose at TileX,TileY`).

const WORD = /[A-Za-z_][A-Za-z0-9_$]*/g;

function languageWords(snippet) {
  const code = String(snippet || "").replace(/"[^"]*"/g, " ").replace(/'.*$/, "");
  return (code.match(WORD) || []).filter((word) => word === word.toLowerCase());
}

export function buildHelpIndex(catalog) {
  const entries = [];
  const vocabulary = new Set();
  for (const item of catalog || []) {
    const words = languageWords(item.snippet);
    if (!words.length) continue;
    for (const word of words) vocabulary.add(word);
    entries.push({ snippet: item.snippet, detail: item.detail || "", level: item.level || "", words });
  }
  return { entries, vocabulary };
}

export function stripAmyComment(line) {
  let inString = false;
  const text = String(line || "");
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '"') inString = !inString;
    else if (text[index] === "'" && !inString) return text.slice(0, index);
  }
  return /^\s*rem\b/i.test(text) ? "" : text;
}

// How many of the entry's words appear in the line, in order.
function orderedMatches(entryWords, lineWords) {
  let cursor = 0;
  let matched = 0;
  for (const word of entryWords) {
    const found = lineWords.indexOf(word, cursor);
    if (found < 0) continue;
    matched += 1;
    cursor = found + 1;
  }
  return matched;
}

export function findContextHelp(line, index, { caretWord = "", limit = 3 } = {}) {
  if (!index?.entries?.length) return [];
  // The target of an assignment is the user's own name, never a language word.
  const withoutStrings = stripAmyComment(line).replace(/"[^"]*"/g, " ");
  const code = withoutStrings.replace(/^\s*[A-Za-z_][A-Za-z0-9_.]*(?:\[[^\]]*\])?\s*[-+*\/]?=(?!=)/, " ");
  const isAssignment = code !== withoutStrings;
  // Amy ignores case, but a capitalised word in the middle of a line is far
  // more often a variable (Tile, Line, Key) than a keyword, so only the first
  // word of a statement is matched whatever its case.
  const lineWords = (code.match(WORD) || [])
    .filter((word, position) => word === word.toLowerCase() || (position === 0 && !isAssignment))
    .map((word) => word.toLowerCase())
    .filter((word) => index.vocabulary.has(word));
  if (!lineWords.length) return [];
  const first = lineWords[0];
  const focus = String(caretWord || "").toLowerCase();
  const scored = [];
  for (const entry of index.entries) {
    const sameLead = entry.words[0] === first;
    const mentionsFocus = focus && index.vocabulary.has(focus) && entry.words.includes(focus);
    if (!sameLead && !mentionsFocus) continue;
    const matched = orderedMatches(entry.words, lineWords);
    if (!matched) continue;
    const missing = entry.words.length - matched;
    // A statement the line fully spells out beats one it only starts like.
    const score = (sameLead ? 100 : 0) + matched * 10 - missing * 3 + (mentionsFocus ? 4 : 0);
    scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.snippet.length - b.entry.snippet.length);
  const seen = new Set();
  const results = [];
  for (const { entry } of scored) {
    if (seen.has(entry.snippet)) continue;
    seen.add(entry.snippet);
    results.push({ syntax: entry.snippet, detail: entry.detail, level: entry.level, docQuery: entry.words.slice(0, 2).join(" ") });
    if (results.length >= limit) break;
  }
  return results;
}

export function lineAndWordAt(text, caret) {
  const source = String(text || "");
  const position = Math.max(0, Math.min(source.length, caret | 0));
  const start = source.lastIndexOf("\n", position - 1) + 1;
  const endRaw = source.indexOf("\n", position);
  const line = source.slice(start, endRaw < 0 ? source.length : endRaw);
  let wordStart = position;
  let wordEnd = position;
  while (wordStart > start && /[A-Za-z0-9_$]/.test(source[wordStart - 1])) wordStart -= 1;
  while (wordEnd < source.length && /[A-Za-z0-9_$]/.test(source[wordEnd])) wordEnd += 1;
  return { line, caretWord: source.slice(wordStart, wordEnd) };
}

// Binds the help strip under the source editor. F1 opens the documentation
// search for the statement; the strip's buttons do the same for touch screens.
export function createContextHelpUi({ editor, strip, catalog, openDocs }) {
  if (!editor || !strip) return { refresh() {} };
  const index = buildHelpIndex(catalog);
  const documentRef = strip.ownerDocument;
  const syntax = documentRef.createElement("code");
  syntax.className = "source-help__syntax";
  const detail = documentRef.createElement("span");
  detail.className = "source-help__detail";
  const more = documentRef.createElement("button");
  more.type = "button";
  more.className = "source-help__more";
  const docs = documentRef.createElement("button");
  docs.type = "button";
  docs.className = "source-help__docs";
  docs.textContent = "Docs (F1)";
  strip.append(syntax, detail, more, docs);
  let results = [];
  let shown = 0;
  let lastKey = "";

  function render() {
    const current = results[shown];
    strip.dataset.empty = String(!current);
    syntax.textContent = current ? current.syntax : "";
    detail.textContent = current ? current.detail : "Put the cursor on a statement to see how it is written.";
    // Which rung of the ladder this form belongs to (beginner / game / machine).
    if (current?.level) strip.dataset.level = current.level;
    else delete strip.dataset.level;
    detail.title = current?.level ? `${current.level} form` : "";
    more.hidden = results.length < 2;
    more.textContent = results.length > 1 ? `${shown + 1} of ${results.length}` : "";
    more.title = "Show the next matching form";
    docs.hidden = !current;
  }

  function refresh() {
    const { line, caretWord } = lineAndWordAt(editor.value, editor.selectionStart);
    const key = `${line}\u0000${caretWord}`;
    if (key === lastKey) return;
    lastKey = key;
    results = findContextHelp(line, index, { caretWord });
    shown = 0;
    render();
  }

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    (globalThis.requestAnimationFrame || setTimeout)(() => { scheduled = false; refresh(); });
  };
  for (const type of ["input", "keyup", "click", "focus", "select"]) editor.addEventListener(type, schedule);
  more.addEventListener("click", () => { shown = (shown + 1) % results.length; render(); });
  docs.addEventListener("click", () => { if (results[shown]) openDocs?.(results[shown].docQuery); });
  editor.addEventListener("keydown", (event) => {
    if (event.key !== "F1") return;
    event.preventDefault();
    refresh();
    if (results[shown]) openDocs?.(results[shown].docQuery);
  });
  render();
  return { refresh };
}
