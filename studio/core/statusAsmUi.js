export function createStatusAsmUiHelpers({
  els,
  getLastStatusText,
  setLastStatusText,
  getLastLibResolution,
  getAsmViewMode,
  getExpandedAsm,
  getCompiledListing,
  getCompiledMemoryMap,
  getProject,
  transpileSource,
  inferAmyMemoryCapabilities,
  sourceHintsTinySound,
  studioSourceLang,
  studioMemoryProfile,
  getRamLayout,
  formatHex16,
  formatRamBytes,
  getCompressionCatalog,
  onUpdateStatusPanel
}) {
  function setStatus(text) {
    setLastStatusText(text);
    updateStatusPanel();
  }

  function classifyStatusText(text) {
    const lower = String(text || "").toLowerCase();
    if (lower.includes("compile failed") || lower.includes("failed:") || lower.includes("[error]")) return "error";
    if (lower.includes("[warn]") || lower.includes("warning") || lower.includes("migration hints")) return "warn";
    if (lower.startsWith("compile ok") || lower.startsWith("asm generated") || lower.startsWith("ready")) return "ok";
    return "info";
  }

  function summarizeStatusText(text) {
    const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) return "Ready.";
    const lines = normalized.split("\n").map((line) => line.trim()).filter(Boolean);
    const firstLine = lines[0] || "Ready.";
    if (firstLine.startsWith("BANKED ROM WARNING:")) {
      return "Banked ROM warning · place AMY_ROM_DATA_HERE: in the fixed window";
    }
    if (/compile failed/i.test(firstLine)) {
      const useful = lines.find((line) => /(?:\[error\]|\berror\b|line\s+\d+)/i.test(line) && !/^compile failed\.?$/i.test(line));
      const message = useful ? useful.replace(/^\[error\]\s*/i, "") : firstLine;
      return `Failed: ${message.replace(/^compile failed[:.]?\s*/i, "")}`.slice(0, 96);
    }
    if (firstLine.startsWith("Compile OK:")) {
      const size = firstLine.match(/Compile OK:\s*([\d,]+\s+bytes)/i)?.[1];
      const warnings = normalized.match(/Hints:\s*(\d+)/i)?.[1];
      return `Built${size ? ` · ${size}` : ""}${warnings ? ` · ${warnings} hint${warnings === "1" ? "" : "s"}` : ""}`;
    }
    const simple = firstLine
      .replace(/^Compiling with AmysCVAssembly\.\.\.$/i, "Compiling…")
      .replace(/^No project open\.\s*/i, "No project · ");
    return simple.length <= 92 ? simple : `${simple.slice(0, 89)}...`;
  }

  function renderLibraryResolution() {
    if (!els.libResolution) return;
    const replacements = getLastLibResolution()?.replacements || [];
    if (!replacements.length) {
      els.libResolution.textContent = "Method 2: no rewrite detected yet.";
      return;
    }
    els.libResolution.textContent = replacements
      .map((item) => `${item.umbrella} -> ${item.resolved.join(", ")}`)
      .join("\n");
  }

  function getAsmViewState() {
    const project = getProject();
    switch (getAsmViewMode()) {
      case "expanded":
        return {
          text: getExpandedAsm() || project.generatedAsm || "",
          hint: "Generated ASM with includes expanded inline."
        };
      case "optimized":
        return {
          text: getCompiledListing() || "; Compile ROM to generate the post-optimization assembler listing.\n",
          hint: "Post-opt ASM listing from AmysCVAssembly."
        };
      case "memoryMap":
        return {
          text: getCompiledMemoryMap() || "; Compile ROM to generate the memory map.\n",
          hint: "Build summary, file map, and symbols."
        };
      case "generated":
      default:
        return {
          text: project.generatedAsm || "",
          hint: "ASM generated from the current source."
        };
    }
  }

  function buildRamSummary(projectState, transpileResult = null) {
    const inferredCaps = studioSourceLang === "amy"
      ? inferAmyMemoryCapabilities(projectState.sourceText || "", sourceHintsTinySound)
      : null;
    // A `memory "colecovision-sgm"` line in the source selects the module's RAM.
    const requestsSgmRam = studioSourceLang === "amy"
      && /^[ \t]*memory[ \t]+["']colecovision-sgm["']/im.test(String(projectState.sourceText || ""));
    const ramLayout = getRamLayout(requestsSgmRam ? "colecovision-sgm" : studioMemoryProfile, inferredCaps);
    if (!ramLayout) {
      return {
        windowText: "Unknown",
        usedText: "-",
        freeText: "-",
        detailText: "No RAM layout is associated with the selected memory profile."
      };
    }
    const totalBytes = ramLayout.userRamEndExclusive - ramLayout.userRamStart;
    const windowText = `${formatHex16(ramLayout.userRamStart)}-${formatHex16(ramLayout.userRamEndExclusive - 1)}`;
    if (studioSourceLang !== "amy") {
      return {
        windowText,
        usedText: "manual",
        freeText: formatRamBytes(totalBytes),
        detailText: `Z80 ASM projects do not expose RAM allocations automatically yet. User window: ${formatRamBytes(totalBytes)}.`
      };
    }
    if (!transpileResult || !transpileResult.ok || !transpileResult.ramUsage) {
      return {
        windowText,
        usedText: "-",
        freeText: formatRamBytes(totalBytes),
        detailText: transpileResult?.ok === false
          ? `RAM estimate unavailable until the source transpiles cleanly: ${transpileResult.log}`
          : `Available user RAM: ${formatRamBytes(totalBytes)}.`
      };
    }
    const usedBytes = transpileResult.ramUsage.usedBytes;
    const freeBytes = Math.max(0, totalBytes - usedBytes);
    const vars = transpileResult.ramUsage.variableCount;
    const packs = transpileResult.ramUsage.booleanPackCount;
    const overlaySaved = transpileResult.ramUsage.overlaySavedBytes || 0;
    const overlayCount = transpileResult.ramUsage.overlays?.length || 0;
    const percent = totalBytes ? Math.round((usedBytes / totalBytes) * 100) : 0;
    return {
      windowText,
      usedText: `${formatRamBytes(usedBytes)} (${percent}%)`,
      freeText: formatRamBytes(freeBytes),
      detailText: `${vars} RAM symbol${vars === 1 ? "" : "s"} allocated${packs ? `, including ${packs} packed boolean byte${packs === 1 ? "" : "s"}` : ""}${overlayCount ? `; ${overlayCount} overlay${overlayCount === 1 ? "" : "s"} saves ${formatRamBytes(overlaySaved)} (${formatRamBytes(transpileResult.ramUsage.overlayLogicalBytes)} logical stored in ${formatRamBytes(transpileResult.ramUsage.overlayPhysicalBytes)} physical)` : ""}.`
    };
  }

  function renderRamSummary(summary) {
    if (els.ramWindow) els.ramWindow.textContent = summary.windowText;
    if (els.ramUsed) els.ramUsed.textContent = summary.usedText;
    if (els.ramFree) els.ramFree.textContent = summary.freeText;
    if (els.ramDetail) els.ramDetail.textContent = summary.detailText;
    updateStatusPanel(summary);
  }

  function updateStatusPanel(summary = null) {
    const project = getProject();
    const currentSummary = summary || buildRamSummary(project, transpileSource(studioSourceLang, project.sourceText));
    const ramLine = `RAM: ${currentSummary.usedText} used, ${currentSummary.freeText} free, window ${currentSummary.windowText}`;
    const statusText = getLastStatusText();
    const fullText = statusText ? `${statusText}\n${ramLine}` : ramLine;
    if (els.status) els.status.textContent = fullText;
    if (els.statusSummary) {
      const statusKind = classifyStatusText(statusText || ramLine);
      els.statusSummary.textContent = statusText ? summarizeStatusText(statusText) : ramLine;
      els.statusSummary.className = `status-summary status-summary--${statusKind}`;
      if (els.projectCompactStatus) {
        els.projectCompactStatus.textContent = els.statusSummary.textContent;
        els.projectCompactStatus.title = els.statusSummary.textContent;
      }
      if (els.projectPortraitStatus) {
        els.projectPortraitStatus.textContent = els.statusSummary.textContent;
        els.projectPortraitStatus.title = els.statusSummary.textContent;
      }
    }
    if (els.statusDetails) {
      const statusKind = classifyStatusText(statusText || "");
      els.statusDetails.open = statusKind === "error" || statusText?.startsWith("BANKED ROM WARNING:");
    }
    if (onUpdateStatusPanel) onUpdateStatusPanel(currentSummary);
  }

  function refreshEditorInsights() {
    const project = getProject();
    const result = transpileSource(studioSourceLang, project.sourceText);
    renderRamSummary(buildRamSummary(project, result));
  }

  function syncAsmEditor() {
    const view = getAsmViewState();
    els.asmEditor.value = view.text;
    if (els.asmViewHint) els.asmViewHint.textContent = view.hint;
    els.btnViewGeneratedAsm.classList.toggle("button--active", getAsmViewMode() === "generated");
    els.btnViewExpandedAsm.classList.toggle("button--active", getAsmViewMode() === "expanded");
    els.btnViewOptimizedAsm.classList.toggle("button--active", getAsmViewMode() === "optimized");
    els.btnViewMemoryMap.classList.toggle("button--active", getAsmViewMode() === "memoryMap");
  }

  function codecStatusLine() {
    const catalog = getCompressionCatalog();
    const names = catalog.map((c) => c.name || c.codecId).join(", ");
    return `RetroCompress engines available on demand: ${names}`;
  }

  return {
    setStatus,
    renderLibraryResolution,
    getAsmViewState,
    buildRamSummary,
    renderRamSummary,
    updateStatusPanel,
    refreshEditorInsights,
    syncAsmEditor,
    codecStatusLine
  };
}
