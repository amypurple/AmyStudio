import { manifest } from "./manifest.js";
import { createToolBridgeHost } from "./core/toolBridge.js?v=20261127-tool-bridge";
import { createContextHelpUi } from "./core/editor/contextHelp.js?v=20261127-context-help";
import { createAssetHubUi } from "./core/assetHub.js?v=20261127-asset-hub";
import { getRamLayout } from "./ramLayouts.js";
import { compressBytes, decompressBytes, detectCodecFromName, getCompressionCatalog } from "./core/compression.js";
import {
  createAutocompleteController,
  loadAutocompletePreference,
  saveAutocompletePreference
} from "./core/editor/autocomplete.js?v=20261127-engine";
import {
  amySyntaxColorWord,
  createAmySyntaxOverlay,
  loadAmySyntaxColorsPreference,
  saveAmySyntaxColorsPreference
} from "./core/editor/sourceSyntaxOverlay.js?v=20260805-overlay-native-pitch";
import { AMY_AUTOCOMPLETE, autocompleteCommandBias, isAutocompleteSourceTypeName } from "./core/editor/autocompleteCatalog.js?v=20261118-fujinet";
import {
  createSourceBreakpointController,
  instrumentAmySourceWithSourceMarkers,
  stripGeneratedSourceMarkers
} from "./core/editor/sourceBreakpoints.js?v=20261229-source-breakpoints";
import {
  DEFAULT_BIOS_CANDIDATES,
  getActiveEmulatorBackend,
  resolveEmulatorBackendUrls
} from "./core/emulatorBackends.js";
import { createEmulatorShellHelpers } from "./core/emulatorShell.js?v=20260802-open-rom-no-compile11";
import { loadColecoBiosFromBrowser, saveColecoBiosToBrowser } from "./core/colecoBiosStorage.js?v=20260805-local-bios";
import { createExamplePickerHelpers } from "./core/examplePicker.js?v=20260707-live-examples-index";
import {
  inferAmyMemoryCapabilities,
  parseCartridgeDirective as parseCartridgeDirectiveCore,
  parseExpressionAst as parseExpressionAstCore,
  renderExpressionAst as renderExpressionAstCore,
  rewriteImmediateByteTempCoordinateUses as rewriteImmediateByteTempCoordinateUsesCore
} from "./core/compilerFrontend.js?v=20260609-show-picture-nmi1";
import { emitSafeCall as emitSafeCallCore } from "./core/compiler/runtimeCallHelpers.js";
import { createBcdHelpers } from "./core/compiler/bcdHelpers.js";
import { createAddressHelpers } from "./core/compiler/addressHelpers.js?v=20261103-literal-vram-offset";
import { handleArrayBulkStatement } from "./core/compiler/arrayBulkStatementHelpers.js?v=20261104-fill-data-table";
import { handleAdamStatement } from "./core/compiler/adamStatementHelpers.js";
import { createAssignmentArithmeticHelpers } from "./core/compiler/assignmentArithmeticHelpers.js?v=20261103-rom-table-compound";
import { createFx16Helpers } from "./core/compiler/fx16Helpers.js";
import { createByteLoadHelpers } from "./core/compiler/byteLoadHelpers.js?v=20261103-preserve-all-live-pairs";
import { createCompareLiteralHelpers } from "./core/compiler/compareLiteralHelpers.js";
import { createCompilerShellHelpers } from "./core/compiler/compilerShellHelpers.js?v=20261007-adam-dual-reset1";
import { createDataHelpers } from "./core/compiler/dataHelpers.js?v=20261103-data-expressions";
import { handleDataMetaStatement } from "./core/compiler/dataMetaStatementHelpers.js?v=20260715-asm-label-collision";
import { handleDataCursorStatement } from "./core/compiler/dataCursorStatementHelpers.js";
import { handleDeclarationStatement } from "./core/compiler/declarationStatementHelpers.js";
import { createControlFlowHelpers } from "./core/compiler/controlFlowHelpers.js?v=20261103-abs-i16-compare";
import { createExpressionComputeHelpers } from "./core/compiler/expressionComputeHelpers.js?v=20261103-wide-modulo";
import { scanAmyFirstPass } from "./core/compiler/firstPassScanHelpers.js?v=20261103-param-diagnostic";
import { handleDisplayGraphicsSpriteStatement } from "./core/compiler/displayGraphicsSpriteStatementHelpers.js?v=20260803-120-colors";
import { handleForStatement } from "./core/compiler/forStatementHelpers.js";
import { handleIfStatement } from "./core/compiler/ifStatementHelpers.js";
import { createInlineStatementCompiler } from "./core/compiler/inlineStatementHelpers.js";
import { createLoadStoreHelpers } from "./core/compiler/loadStoreHelpers.js";
import { handleDoStatement, handleWhileStatement } from "./core/compiler/loopStatementHelpers.js";
import { handleMathBitStatement } from "./core/compiler/mathBitStatementHelpers.js";
import { handleMutateStatement } from "./core/compiler/mutateStatementHelpers.js?v=20261103-claude-open6";
import { createPrintHelpers } from "./core/compiler/printHelpers.js";
import { handlePrintFormatStatement } from "./core/compiler/printFormatStatementHelpers.js?v=20261103-value-at-name";
import { createProcHelpers } from "./core/compiler/procHelpers.js?v=20260715-asm-label-collision";
import { handleProcFunctionStatement } from "./core/compiler/procFunctionStatementHelpers.js";
import { handleDispatchLabelStatement } from "./core/compiler/dispatchLabelStatementHelpers.js?v=20260731-source-marker-alignment";
import { handleRandomBounceStatement } from "./core/compiler/randomBounceStatementHelpers.js";
import { handleRoutineStatement } from "./core/compiler/routineStatementHelpers.js?v=20261103-byte-return-expressions";
import { handleSpecialIfGotoStatement } from "./core/compiler/specialIfGotoStatementHelpers.js";
import { createRuntimeValueHelpers } from "./core/compiler/runtimeValueHelpers.js?v=20261103-wide-byte-args";
import { handleSelectCaseStatement } from "./core/compiler/selectCaseStatementHelpers.js?v=20261103-relational-case";
import { createSimpleArithmeticHelpers } from "./core/compiler/simpleArithmeticHelpers.js?v=20260714-record-fixed-source-preserve";
import { handleSoundSpinnerStatement } from "./core/compiler/soundSpinnerStatementHelpers.js?v=20260911-tripcm";
import { createTypeSymbolHelpers } from "./core/compiler/typeSymbolHelpers.js?v=20260605-dsound-asset-fix";
import { createU32Helpers } from "./core/compiler/u32Helpers.js";
import { createValueParseHelpers } from "./core/compiler/valueParseHelpers.js?v=20261103-claude-open6";
import { finalizeAmyTranspile } from "./core/compiler/transpileFinalizationHelpers.js?v=20261220-fujinet-merge";
import { handleVramTextStatement } from "./core/compiler/vramTextStatementHelpers.js?v=20261204-amyz";
import { handleVramPixelInputStatement } from "./core/compiler/vramPixelInputStatementHelpers.js?v=20260802-keypad-blank";
import { transpileAmySource } from "./core/amyCompiler.js?v=20260621-source-lang-amy";
import {
  getOptimizationProfile,
  normalizeOptimizationLevel,
  optimizationUsesRecordIx,
  OPTIMIZATION_LEVELS,
  sourceHintsTinySound
} from "./core/optimization.js";
import {
  inspectColecoBinary,
  previewColecoBiosTitleScreen,
  previewDinaBiosTitleScreen,
  previewColecoBiosTitleFromMetadata,
  previewDinaBiosTitleFromMetadata
} from "./core/colecoBiosPreview.js?v=20260721-diamond-sprite-frames";
import { analyzeLibraryResolution, generateAsm } from "./core/project.js?v=20261220-fujinet-merge";
import { createProjectFileUiHelpers } from "./core/projectFileUi.js?v=20261129-timing-sort";
import { createMode2RepackerUi } from "./core/mode2RepackerUi.js?v=20261012-mode2-repacker1";
import { createProjectFileAddonBundle } from "./core/addons/projectFileAddonBundle.js?v=20260729-reversi-menu-preview";
import { createProjectEditorUiHelpers } from "./core/projectEditorUi.js?v=20260708-bunny-v2-aliases";
import { createProjectBridgeHelpers } from "./core/projectBridgeHelpers.js";
import { createProjectTabs } from "./core/projectTabs.js";
import { openTabScopedStorage } from "./core/tabScopedStorage.js";
import { createDraftRecoveryUi } from "./core/draftRecoveryUi.js";
import { createProjectFromTemplate } from "./core/newProjectTemplates.js?v=20260929-new-project-wizard1";
import { getBuildContextDefines, resolveAmyBuildContext } from "./core/projectTargets.js";
import {
  buildProjectFromExample as buildProjectFromExampleCore,
  defaultSourceText as defaultSourceTextCore,
  ensureProjectFilePathCandidate as ensureProjectFilePathCandidateCore,
  loadProject as loadProjectCore,
  migrateProject as migrateProjectCore,
  newProject as newProjectCore,
  refreshProjectGraph as refreshProjectGraphCore,
  saveProjectToStorage as saveProjectToStorageCore
} from "./core/projectLifecycle.js";
import { createPreviewShellHelpers } from "./core/previewShell.js";
import { exportProject as exportProjectCore, importProjectObject as importProjectObjectCore } from "./core/projectPersistence.js";
import { createStatusAsmUiHelpers } from "./core/statusAsmUi.js?v=20261228-banked-rom-warning";
import { transpileAmyCore } from "./core/compiler/transpileAmyCore.js?v=20261229-source-breakpoints";
import { bindAsmViewEvents, bindTopUiEvents, bindStudioRuntimeEvents } from "./core/uiEvents.js?v=20261228-banked-rom-warning";
import { bindStudioShellEvents } from "./core/bindStudioEvents.js?v=20261226-typed-speech";
import { bytesToBase64, formatByteSize } from "./core/utils/bytes.js";
import { getCartridgeNormalizationWarning, appendCartridgeNormalizationWarning } from "./core/utils/cartridgeMeta.js";
import { bundleAmySource } from "./core/amySourceBundle.js";
import { bytesToDataUrl } from "./core/utils/dataUrls.js";
import { downloadBinary, downloadText } from "./core/utils/downloads.js";
import { formatHex16, formatRamBytes } from "./core/utils/formatters.js";
import {
  PROJECT_FILE_PREFIX,
  normalizeProjectFilePath,
  projectFileBytes,
  assetNameFromProjectPath,
  fileKindFromPath,
  normalizeProjectFiles
} from "./core/utils/projectFiles.js";

const els = {
  btnNew: document.getElementById("btnNew"),
  newProjectDialog: document.getElementById("newProjectDialog"),
  newProjectForm: document.getElementById("newProjectForm"),
  btnCancelNewProjectTop: document.getElementById("btnCancelNewProjectTop"),
  btnCancelNewProject: document.getElementById("btnCancelNewProject"),
  newProjectName: document.getElementById("newProjectName"),
  newProjectMediumField: document.getElementById("newProjectMediumField"),
  newProjectMedium: document.getElementById("newProjectMedium"),
  newProjectSupportNote: document.getElementById("newProjectSupportNote"),
  btnCreateProject: document.getElementById("btnCreateProject"),
  projectTabs: document.getElementById("projectTabs"),
  btnOpen: document.getElementById("btnOpen"),
  btnSave: document.getElementById("btnSave"),
  btnTranspile: document.getElementById("btnTranspile"),
  btnGenerate: document.getElementById("btnGenerate"),
  btnCompile: document.getElementById("btnCompile"),
  btnDownloadRom: document.getElementById("btnDownloadRom"),
  btnRunEmulator: document.getElementById("btnRunEmulator"),
  btnLoadBios: document.getElementById("btnLoadBios"),
  btnResetEmulator: document.getElementById("btnResetEmulator"),
  btnDownloadAsm: document.getElementById("btnDownloadAsm"),
  btnDownloadMap: document.getElementById("btnDownloadMap"),
  btnDownloadSymbols: document.getElementById("btnDownloadSymbols"),
  btnDownloadListing: document.getElementById("btnDownloadListing"),
  btnPreviewColecoTitle: document.getElementById("btnPreviewColecoTitle"),
  btnPreviewDinaTitle: document.getElementById("btnPreviewDinaTitle"),
  btnCopyAsm: document.getElementById("btnCopyAsm"),
  btnViewGeneratedAsm: document.getElementById("btnViewGeneratedAsm"),
  btnViewExpandedAsm: document.getElementById("btnViewExpandedAsm"),
  btnViewOptimizedAsm: document.getElementById("btnViewOptimizedAsm"),
  btnViewMemoryMap: document.getElementById("btnViewMemoryMap"),
  btnToggleAsm: document.getElementById("btnToggleAsm"),
  btnShowAsm: document.getElementById("btnShowAsm"),
  btnInspectSourceSounds: document.getElementById("btnInspectSourceSounds"),
  btnInspectSourceGraphics: document.getElementById("btnInspectSourceGraphics"),
  layoutEl: document.querySelector(".layout"),
  topbarMenu: document.querySelector(".topbar__menu--quiet"),
  optimizationMenu: document.querySelector(".topbar__menu--opt"),
  optimizationSummary: document.getElementById("optimizationSummary"),
  optimizationChoices: document.querySelectorAll("[data-opt-level]"),
  btnOpenExamples: document.getElementById("btnOpenExamples"),
  btnOpenExamplesMenu: document.getElementById("btnOpenExamplesMenu"),
  examplesDialog: document.getElementById("examplesDialog"),
  currentExampleSummary: document.getElementById("currentExampleSummary"),
  exampleSearchInput: document.getElementById("exampleSearchInput"),
  exampleCategorySelect: document.getElementById("exampleCategorySelect"),
  exampleTagSelect: document.getElementById("exampleTagSelect"),
  exampleSelect: document.getElementById("exampleSelect"),
  btnLoadExample: document.getElementById("btnLoadExample"),
  btnReloadExample: document.getElementById("btnReloadExample"),
  exampleDetail: document.getElementById("exampleDetail"),
  exampleMeta: document.getElementById("exampleMeta"),
  projectPanelTabProject: document.getElementById("projectPanelTabProject"),
  projectPanelTabFiles: document.getElementById("projectPanelTabFiles"),
  projectPanelTabDocs: document.getElementById("projectPanelTabDocs"),
  projectPanelTabAssistant: document.getElementById("projectPanelTabAssistant"),
  projectPanelProject: document.getElementById("projectPanelProject"),
  projectPanelFiles: document.getElementById("projectPanelFiles"),
  projectPanelDocs: document.getElementById("projectPanelDocs"),
  projectPanelAssistant: document.getElementById("projectPanelAssistant"),
  projectFilesSummary: document.getElementById("projectFilesSummary"),
  projectFilesList: document.getElementById("projectFilesList"),
  docsSelect: document.getElementById("docsSelect"),
  docsSearch: document.getElementById("docsSearch"),
  docsStatus: document.getElementById("docsStatus"),
  docsContent: document.getElementById("docsContent"),
  btnDocsRefresh: document.getElementById("btnDocsRefresh"),
  assistantInput: document.getElementById("assistantInput"),
  assistantRun: document.getElementById("assistantRun"),
  assistantStatus: document.getElementById("assistantStatus"),
  assistantOutput: document.getElementById("assistantOutput"),
  btnAddProjectFile: document.getElementById("btnAddProjectFile"),
  btnNewAmyFile: document.getElementById("btnNewAmyFile"),
  btnNewTileSet: document.getElementById("btnNewTileSet"),
  btnNewBitmap: document.getElementById("btnNewBitmap"),
  btnProjectAudio: document.getElementById("btnProjectAudio"),
  btnProjectPicture: document.getElementById("btnProjectPicture"),
  libResolution: document.getElementById("libResolution"),
  ramWindow: document.getElementById("ramWindow"),
  ramUsed: document.getElementById("ramUsed"),
  ramFree: document.getElementById("ramFree"),
  ramDetail: document.getElementById("ramDetail"),
  projectName: document.getElementById("projectName"),
  optimizationHint: document.getElementById("optimizationHint"),
  projectGraph: document.getElementById("projectGraph"),
  sourceEditor: document.getElementById("sourceEditor"),
  sourcePanelTitle: document.getElementById("sourcePanelTitle"),
  sourceDocumentTabs: document.getElementById("sourceDocumentTabs"),
  btnToggleAutocomplete: document.getElementById("btnToggleAutocomplete"),
  btnToggleSyntaxColors: document.getElementById("btnToggleSyntaxColors"),
  sourceAutocomplete: document.getElementById("sourceAutocomplete"),
  sourceBreakpointGutter: document.getElementById("sourceBreakpointGutter"),
  sourceBreakpointLines: document.getElementById("sourceBreakpointLines"),
  sourceBreakpointPopover: document.getElementById("sourceBreakpointPopover"),
  sourceBreakpointCondition: document.getElementById("sourceBreakpointCondition"),
  sourceBreakpointValueType: document.getElementById("sourceBreakpointValueType"),
  btnSaveSourceBreakpoint: document.getElementById("btnSaveSourceBreakpoint"),
  btnRemoveSourceBreakpoint: document.getElementById("btnRemoveSourceBreakpoint"),
  btnCloseSourceBreakpoint: document.getElementById("btnCloseSourceBreakpoint"),
  asmEditor: document.getElementById("asmEditor"),
  asmViewHint: document.getElementById("asmViewHint"),
  emulatorMeta: document.getElementById("emulatorMeta"),
  emulatorHost: document.getElementById("emulatorHost"),
  emulatorPlaceholder: document.getElementById("emulatorPlaceholder"),
  emulatorFrame: document.getElementById("emulatorFrame"),
  btnRomTestRecorder: document.getElementById("btnRomTestRecorder"),
  statusSummary: document.getElementById("statusSummary"),
  statusDetails: document.getElementById("statusDetails"),
  status: document.getElementById("status"),
  projectPanel: document.getElementById("projectPanel"),
  projectCompactStatus: document.getElementById("projectCompactStatus"),
  projectPortraitStatus: document.getElementById("projectPortraitStatus"),
  btnToggleProjectCompact: document.getElementById("btnToggleProjectCompact"),
  sourcePanel: document.getElementById("sourcePanel"),
  fileImport: document.getElementById("fileImport"),
  projectFileImport: document.getElementById("projectFileImport"),
  biosImport: document.getElementById("biosImport"),
  studioView: document.getElementById("studioView"),
  btnWavConverter: document.getElementById("btnWavConverter"),
  btnOpenGraphicsEditors: document.getElementById("btnOpenGraphicsEditors"),
  btnMode2Repacker: document.getElementById("btnMode2Repacker"),
  btnCreateEditorsJson: document.getElementById("btnCreateEditorsJson"),
  btnScanEditorsJson: document.getElementById("btnScanEditorsJson"),
  wavConverterDialog: document.getElementById("wavConverterDialog"),
  wavFile: document.getElementById("wavFile"),
  wavSpeechText: document.getElementById("wavSpeechText"),
  wavSpeechMode: document.getElementById("wavSpeechMode"),
  wavSpeechMood: document.getElementById("wavSpeechMood"),
  wavSpeechStatus: document.getElementById("wavSpeechStatus"),
  btnWavConvertSpeech: document.getElementById("btnWavConvertSpeech"),
  btnWavQuickAddSpeech: document.getElementById("btnWavQuickAddSpeech"),
  btnWavGenerateSp0256: document.getElementById("btnWavGenerateSp0256"),
  btnWavInsertSp0256: document.getElementById("btnWavInsertSp0256"),
  wavSp0256OutputWrap: document.getElementById("wavSp0256OutputWrap"),
  wavSp0256Output: document.getElementById("wavSp0256Output"),
  btnWavQuickAddFile: document.getElementById("btnWavQuickAddFile"),
  btnWavConvertPsg: document.getElementById("btnWavConvertPsg"),
  btnWavRecordStart: document.getElementById("btnWavRecordStart"),
  btnWavRecordStop: document.getElementById("btnWavRecordStop"),
  btnWavUseRecording: document.getElementById("btnWavUseRecording"),
  btnWavQuickAddRecording: document.getElementById("btnWavQuickAddRecording"),
  wavRecordStatus: document.getElementById("wavRecordStatus"),
  wavRecordingPreview: document.getElementById("wavRecordingPreview"),
  wavStep: document.getElementById("wavStep"),
  wavDigitalFormat: document.getElementById("wavDigitalFormat"),
  wavStepValue: document.getElementById("wavStepValue"),
  wavSampleRateHint: document.getElementById("wavSampleRateHint"),
  wavAmp: document.getElementById("wavAmp"),
  wavTriPcmDither: document.getElementById("wavTriPcmDither"),
  wavVoxPcmOptions: document.getElementById("wavVoxPcmOptions"),
  wavVoxPcmMinimum: document.getElementById("wavVoxPcmMinimum"),
  wavVoxPcmMaximum: document.getElementById("wavVoxPcmMaximum"),
  wavVoxPcmSegment: document.getElementById("wavVoxPcmSegment"),
  wavPsgRegion: document.getElementById("wavPsgRegion"),
  wavPsgVoices: document.getElementById("wavPsgVoices"),
  wavPsgNoise: document.getElementById("wavPsgNoise"),
  wavPsgSpeech: document.getElementById("wavPsgSpeech"),
  wavLabel: document.getElementById("wavLabel"),
  btnWavConvert: document.getElementById("btnWavConvert"),
  wavStatus: document.getElementById("wavStatus"),
  wavOutputWrap: document.getElementById("wavOutputWrap"),
  wavStats: document.getElementById("wavStats"),
  wavDsoundPreview: document.getElementById("wavDsoundPreview"),
  wavOutput: document.getElementById("wavOutput"),
  btnWavPreviewOutput: document.getElementById("btnWavPreviewOutput"),
  btnWavCopyOutput: document.getElementById("btnWavCopyOutput"),
  btnWavInsertIntoEditor: document.getElementById("btnWavInsertIntoEditor"),
  btnWavSaveProjectFile: document.getElementById("btnWavSaveProjectFile"),
  btnWavSaveAndInsertPlay: document.getElementById("btnWavSaveAndInsertPlay"),
};

const sourceSyntaxOverlay = createAmySyntaxOverlay(els.sourceEditor, {
  enabled: loadAmySyntaxColorsPreference()
});
function syncSyntaxColorsButton() {
  const enabled = sourceSyntaxOverlay.isEnabled();
  const colorWord = amySyntaxColorWord();
  els.btnToggleSyntaxColors?.setAttribute("aria-checked", String(enabled));
  if (els.btnToggleSyntaxColors) {
    els.btnToggleSyntaxColors.setAttribute("aria-label", `Amy syntax ${colorWord}`);
    els.btnToggleSyntaxColors.title = `${enabled ? "Disable" : "Enable"} Amy syntax ${colorWord}`;
  }
}
els.btnToggleSyntaxColors?.addEventListener("click", () => {
  const enabled = !sourceSyntaxOverlay.isEnabled();
  sourceSyntaxOverlay.setEnabled(enabled);
  saveAmySyntaxColorsPreference(enabled);
  syncSyntaxColorsButton();
});
syncSyntaxColorsButton();

const STORAGE_KEY = "amy_studio_project_v1";
const PROJECT_TABS_STORAGE_KEY = "amy_studio_project_tabs_v1";
// Two Studio tabs must not restore each other's project on reload. One tab
// keeps the original keys (so a normal single-tab return works as before);
// any other tab open at the same time keeps its own draft. No draft is
// deleted automatically; see Main menu > File > Recover Drafts.
const DRAFT_NOT_SAVED = "Project NOT saved in this browser (storage is full). Use Export Project to keep your work, or delete a draft in Recover Drafts.";
const projectDraftStorage = (await openTabScopedStorage({
  local: localStorage,
  session: sessionStorage,
  scopedKeys: [STORAGE_KEY, PROJECT_TABS_STORAGE_KEY],
  onSaveError: () => {
    document.getElementById("draftSaveWarning")?.removeAttribute("hidden");
    try { setStatus(DRAFT_NOT_SAVED); } catch (_) { /* before the status bar exists; announced at the end of start-up */ }
  },
})).start(window);
const LEGACY_WARRIOR_TEMPLATE_MARKER = "project \"RLE Picture Demo\"";
const STUDIO_SOURCE_LANG = "amy";
const STUDIO_MEMORY_PROFILE = manifest.defaults?.memoryProfile || "colecovision_legacy_sdcc";
let compiledRom = null;
let compiledAdamDisk = null;
let compiledMemoryMap = "";
let compiledSymbols = "";
let compiledListing = "";
let compiledMetadata = {};
let expandedAsm = "";
let asmViewMode = "generated";
let exampleCategoryFilter = "all";
let exampleTagFilter = "all";
let emulatorRomObjectUrl = "";
let exampleSearchFilter = "";
let autocompleteItems = [];
let autocompleteIndex = 0;
let autocompleteWordStart = 0;
let autocompleteWordEnd = 0;
let autocompleteEnabled = loadAutocompletePreference();
let lastStatusText = "";
let lastLibResolution = null;
let emulatorBios = null;
let emulatorBiosName = "";
let emulatorBiosSourceUrl = "";
let emulatorWindow = null;
let insightRefreshTimer = 0;
let compiledColecoHeaderInfo = null;
let sourceCartridgeMeta = null;
const exampleCategoryOrder = [];
const exampleManifest = [];
let examplesIndexSynced = false;
let examplesModulePromise = null;
let examplesModuleRevision = "";
let wavToDsoundModulePromise = null;
let threeChannelPcmModulePromise = null;

function debugExampleBrowser(stage, extra = {}) {
  const payload = {
    manifest: exampleManifest.length,
    categories: exampleCategoryOrder.length,
    synced: examplesIndexSynced,
    revision: examplesModuleRevision,
    selectOptions: els.exampleSelect?.options?.length ?? null,
    categoryOptions: els.exampleCategorySelect?.options?.length ?? null,
    ...extra
  };
  window.AMY_EXAMPLE_BROWSER_DEBUG = window.AMY_EXAMPLE_BROWSER_DEBUG || [];
  window.AMY_EXAMPLE_BROWSER_DEBUG.push({ stage, payload });
  if (window.AMY_EXAMPLE_BROWSER_DEBUG.length > 80) window.AMY_EXAMPLE_BROWSER_DEBUG.shift();
  document.documentElement.dataset.exampleBrowserDebugCount = String(window.AMY_EXAMPLE_BROWSER_DEBUG.length);
  document.documentElement.dataset.exampleBrowserDebugLast = stage;
}
let internalCompilerModulePromise = null;
const {
  updateOptimizationHint,
  updatePreviewActions,
  refreshSourceCartridgeMeta
} = createPreviewShellHelpers({
  els,
  getProject: () => project,
  getOptimizationProfile,
  optimizationLevels: OPTIMIZATION_LEVELS,
  getCompiledColecoHeaderInfo: () => compiledColecoHeaderInfo,
  getCompiledRom: () => compiledRom,
  getSourceCartridgeMeta: () => sourceCartridgeMeta,
  transpileSource: (...args) => transpileSource(...args),
  studioSourceLang: STUDIO_SOURCE_LANG,
  getCartridgeNormalizationWarning,
  setSourceCartridgeMeta: (next) => { sourceCartridgeMeta = next; },
  setStatus: (...args) => setStatus(...args)
});


let assetHub = null;

function setupProjectPanelTabs() {
  const tabs = [
    { button: els.projectPanelTabProject, panel: els.projectPanelProject },
    { button: els.projectPanelTabFiles, panel: els.projectPanelFiles },
    { button: document.getElementById("projectPanelTabAssets"), panel: document.getElementById("projectPanelAssets") },
    { button: els.projectPanelTabDocs, panel: els.projectPanelDocs },
    { button: els.projectPanelTabAssistant, panel: els.projectPanelAssistant }
  ];
  if (tabs.some((tab) => !tab.button || !tab.panel)) return;

  function activate(targetButton) {
    for (const tab of tabs) {
      const active = tab.button === targetButton;
      tab.button.classList.toggle("side-tab--active", active);
      tab.button.setAttribute("aria-selected", active ? "true" : "false");
      tab.panel.classList.toggle("hidden", !active);
    }
    if (targetButton === els.projectPanelTabDocs) void ensureDocsUi();
    if (targetButton === els.projectPanelTabAssistant) void ensureAssistantUi();
    if (targetButton?.id === "projectPanelTabAssets") void assetHub?.refresh();
  }

  for (const tab of tabs) {
    tab.button.addEventListener("click", () => activate(tab.button));
  }
}


function syncExampleIndexFromModule(examples, { force = false } = {}) {
  debugExampleBrowser("sync:before", {
    force,
    incomingManifest: examples?.exampleManifest?.length ?? null,
    incomingCategories: examples?.exampleCategoryOrder?.length ?? null
  });
  if (!examples || (examplesIndexSynced && !force)) {
    debugExampleBrowser("sync:skipped", { force, hasExamples: !!examples });
    return false;
  }
  if (Array.isArray(examples.exampleCategoryOrder)) {
    exampleCategoryOrder.splice(0, exampleCategoryOrder.length, ...examples.exampleCategoryOrder);
  }
  if (Array.isArray(examples.exampleManifest)) {
    exampleManifest.splice(0, exampleManifest.length, ...examples.exampleManifest);
  }
  examplesIndexSynced = true;
  debugExampleBrowser("sync:after");
  return true;
}

async function ensureExamplesLoaded(options = {}) {
  debugExampleBrowser("ensure:before", { options });
  const examples = await loadExamplesModule(options);
  syncExampleIndexFromModule(examples, { force: !!options.forceFresh });
  refreshExampleBrowserUi();
  debugExampleBrowser("ensure:after", {
    loadedManifest: examples?.exampleManifest?.length ?? null,
    loadedCatalog: examples?.exampleCatalog?.length ?? null
  });
  return examples;
}

function refreshExampleBrowserUi() {
  debugExampleBrowser("refresh:before");
  if (els.exampleCategorySelect) {
    const categories = ["all", ...exampleCategoryOrder.filter((category) => exampleManifest.some((item) => item.category === category))];
    els.exampleCategorySelect.textContent = "";
    for (const category of categories) {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = category === "all" ? `All examples (${exampleManifest.length})` : category;
      if (category === exampleCategoryFilter) option.selected = true;
      els.exampleCategorySelect.appendChild(option);
    }
  }
  if (els.exampleTagSelect) {
    const tags = ["all", ...getExampleTagOrder()];
    els.exampleTagSelect.textContent = "";
    for (const tag of tags) {
      const option = document.createElement("option");
      option.value = tag;
      if (tag === "all") {
        option.textContent = "All tags and origins";
      } else if (tag.startsWith("origin:")) {
        const originKind = tag.slice("origin:".length);
        const originLabel = exampleManifest.find((item) => item.originKind === originKind)?.originLabel || originKind;
        option.textContent = `Origin: ${originLabel}`;
      } else {
        const publicationLabels = {
          "ahoy!": "Magazine: Ahoy!",
          "compute!": "Magazine: COMPUTE!",
          gazette: "Magazine: COMPUTE!'s Gazette"
        };
        const count = exampleManifest.filter((item) => (item.tags || []).includes(tag)).length;
        option.textContent = `${publicationLabels[tag] || `Tag: ${tag}`} (${count})`;
      }
      if (tag === exampleTagFilter) option.selected = true;
      els.exampleTagSelect.appendChild(option);
    }
  }
  renderExamplePicker();
  debugExampleBrowser("refresh:after");
}


function currentExamplesRevision() {
  const pageVersion = new URLSearchParams(window.location.search || "").get("v") || "";
  return pageVersion || "20260811-dacman2-graphics";
}

function loadExamplesModule({ forceFresh = false } = {}) {
  if (!forceFresh && examplesModulePromise) {
    debugExampleBrowser("load:reuse", { revision: examplesModuleRevision });
    return examplesModulePromise;
  }

  const revision = forceFresh ? `${currentExamplesRevision()}-${Date.now()}` : currentExamplesRevision();
  debugExampleBrowser("load:request", { forceFresh, requestedRevision: revision });
  examplesModuleRevision = revision;
  debugExampleBrowser("load:import:before", { revision });
  examplesModulePromise = import(`./examples.js?v=${encodeURIComponent(revision)}`)
    .then((examples) => {
      debugExampleBrowser("load:import:after", {
        revision,
        importedCatalog: examples.exampleCatalog?.length ?? null,
        importedManifest: examples.exampleManifest?.length ?? null,
        importedCategories: examples.exampleCategoryOrder?.length ?? null
      });
      syncExampleIndexFromModule(examples, { force: forceFresh });
      return examples;
    });
  return examplesModulePromise;
}
async function getExampleById(id) {
  const examples = await loadExamplesModule();
  const example = examples.exampleCatalog.find((item) => item.id === id) || null;
  // Listings are not preloaded in the browser: fetch this one on demand.
  if (example && !example.sourceText && typeof examples.loadExampleSourceById === "function") {
    try { await examples.loadExampleSourceById(id); } catch (error) { setStatus(`Cannot load example source: ${error?.message || error}`); }
  }
  return example;
}

function loadWavToDsoundModule() {
  if (!wavToDsoundModulePromise) {
    wavToDsoundModulePromise = import("./core/wavToDsound.js");
  }
  return wavToDsoundModulePromise;
}

function cvSampleRate(step) {
  return 3010000 / (step * 13 + 146);
}

async function wavToDsound(...args) {
  return (await loadWavToDsoundModule()).wavToDsound(...args);
}

async function audioBufferToDsound(...args) {
  return (await loadWavToDsoundModule()).audioBufferToDsound(...args);
}

async function dsoundBytesToPreviewSamples(...args) {
  return (await loadWavToDsoundModule()).dsoundBytesToPreviewSamples(...args);
}

async function decodeAudioBufferToMono(audioBuffer) {
  return (await loadWavToDsoundModule()).audioBufferToMonoSamples(audioBuffer);
}

async function parseWavAudio(buffer) {
  return (await loadWavToDsoundModule()).parseWav(buffer);
}

function loadThreeChannelPcmModule() {
  if (!threeChannelPcmModulePromise) threeChannelPcmModulePromise = import("./core/colecoThreeChannelPcm.js");
  return threeChannelPcmModulePromise;
}

async function samplesToThreeChannelPcm(...args) {
  return (await loadThreeChannelPcmModule()).samplesToThreeChannelPcm(...args);
}

async function threeChannelPcmBytesToPreviewSamples(...args) {
  return (await loadThreeChannelPcmModule()).threeChannelPcmBytesToPreviewSamples(...args);
}

let voxPcmModulePromise = null;
function loadVoxPcmModule() {
  if (!voxPcmModulePromise) voxPcmModulePromise = import("./core/colecoVoxPcm.js");
  return voxPcmModulePromise;
}

async function encodeVoxPcmSegments(...args) {
  return (await loadVoxPcmModule()).encodeVoxPcmSegments(...args);
}

async function voxPcmToPreviewSamples(...args) {
  return (await loadVoxPcmModule()).voxPcmToPreviewSamples(...args);
}

async function voxPcmSequenceAsm(...args) {
  return (await loadVoxPcmModule()).voxPcmSequenceAsm(...args);
}

function loadInternalCompilerModule() {
  if (!internalCompilerModulePromise) {
    internalCompilerModulePromise = import("./core/internalCompilerClient.js?v=20260827-compile-worker");
  }
  return internalCompilerModulePromise;
}

async function expandAsmIncludes(...args) {
  return (await loadInternalCompilerModule()).expandAsmIncludes(...args);
}

async function compileGeneratedAsm(...args) {
  return (await loadInternalCompilerModule()).compileGeneratedAsm(...args);
}

function getExampleManifestById(id) {
  return exampleManifest.find((item) => item.id === id) || null;
}

function getManifestLabels(section, ids = []) {
  const entries = Array.isArray(manifest?.[section]) ? manifest[section] : [];
  const labels = new Map(entries.map((item) => [item.id, item.label || item.id]));
  return ids.map((id) => labels.get(id) || id);
}

const {
  getExampleTagOrder,
  getFilteredExampleManifest,
  renderExampleMeta,
  renderExamplePicker
} = createExamplePickerHelpers({
  els,
  exampleManifest,
  getActiveExampleId: () => project.exampleId || "",
  getManifestLabels,
  getExampleManifestById,
  getExampleCategoryFilter: () => exampleCategoryFilter,
  getExampleTagFilter: () => exampleTagFilter,
  getExampleSearchFilter: () => exampleSearchFilter
});

function stripAmyInlineComment(rawLine) {
  const text = String(rawLine || "");
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "\"") {
      if (inString && text[index + 1] === "\"") {
        index += 1;
        continue;
      }
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "'" || ch === ";") return text.slice(0, index).trimEnd();
    if ((ch === "r" || ch === "R") && text.slice(index, index + 3).toLowerCase() === "rem") {
      const prev = index === 0 ? "" : text[index - 1];
      const next = index + 3 >= text.length ? "" : text[index + 3];
      const prevOk = !prev || /\s/.test(prev);
      const nextOk = !next || /\s/.test(next);
      if (prevOk && nextOk) return text.slice(0, index).trimEnd();
    }
  }
  return text;
}

const autocompleteController = createAutocompleteController({
  els,
  stripAmyInlineComment,
  isSupportedSourceTypeName: isAutocompleteSourceTypeName,
  autocompleteCommandBias,
  AMY_AUTOCOMPLETE,
  getState: () => ({
    autocompleteItems,
    autocompleteIndex,
    autocompleteWordStart,
    autocompleteWordEnd
  }),
  setState: (next) => {
    if (Object.prototype.hasOwnProperty.call(next, "autocompleteItems")) autocompleteItems = next.autocompleteItems;
    if (Object.prototype.hasOwnProperty.call(next, "autocompleteIndex")) autocompleteIndex = next.autocompleteIndex;
    if (Object.prototype.hasOwnProperty.call(next, "autocompleteWordStart")) autocompleteWordStart = next.autocompleteWordStart;
    if (Object.prototype.hasOwnProperty.call(next, "autocompleteWordEnd")) autocompleteWordEnd = next.autocompleteWordEnd;
  },
  onSourceMutated: (nextText) => {
    sourceBreakpointController.sourceChanged();
    updateActiveSourceDocument(nextText);
    expandedAsm = "";
    asmViewMode = "generated";
    clearCompiledArtifacts();
    if (!activeSourceFilePath) refreshSourceCartridgeMeta(project.sourceText);
    saveProjectToStorage(project);
  },
  onScheduleInsightsRefresh: () => {
    scheduleEditorInsightsRefresh();
  },
  isEnabled: () => autocompleteEnabled
});

const {
  closeAutocomplete,
  applyAutocomplete,
  syncAutocompleteSelection,
  updateAutocomplete
} = autocompleteController;

function syncAutocompleteButton() {
  els.btnToggleAutocomplete?.setAttribute("aria-checked", String(autocompleteEnabled));
  if (els.btnToggleAutocomplete) {
    els.btnToggleAutocomplete.title = `${autocompleteEnabled ? "Disable" : "Enable"} autocomplete`;
  }
}
els.btnToggleAutocomplete?.addEventListener("click", () => {
  autocompleteEnabled = !autocompleteEnabled;
  saveAutocompletePreference(autocompleteEnabled);
  if (!autocompleteEnabled) closeAutocomplete();
  syncAutocompleteButton();
});
syncAutocompleteButton();

function scheduleEditorInsightsRefresh() {
  clearTimeout(insightRefreshTimer);
  insightRefreshTimer = window.setTimeout(() => {
    refreshEditorInsights();
  }, 120);
}

function closeTopbarMenu() {
  if (els.topbarMenu) els.topbarMenu.open = false;
  if (els.optimizationMenu) els.optimizationMenu.open = false;
}

const {
  setStatus,
  renderLibraryResolution,
  getAsmViewState,
  buildRamSummary,
  renderRamSummary,
  updateStatusPanel,
  refreshEditorInsights,
  syncAsmEditor,
  codecStatusLine
} = createStatusAsmUiHelpers({
  els,
  getLastStatusText: () => lastStatusText,
  setLastStatusText: (next) => { lastStatusText = next; },
  getLastLibResolution: () => lastLibResolution,
  getAsmViewMode: () => asmViewMode,
  getExpandedAsm: () => expandedAsm,
  getCompiledListing: () => compiledListing,
  getCompiledMemoryMap: () => compiledMemoryMap,
  getProject: () => project,
  transpileSource: (...args) => transpileSource(...args),
  inferAmyMemoryCapabilities,
  sourceHintsTinySound,
  studioSourceLang: STUDIO_SOURCE_LANG,
  studioMemoryProfile: STUDIO_MEMORY_PROFILE,
  getRamLayout,
  formatHex16,
  formatRamBytes,
  getCompressionCatalog
});

const {
  defaultSourceText,
  newProject,
  buildProjectFromExample,
  migrateProject,
  loadProject,
  ensureProjectFilePathCandidate,
  saveProjectToStorage: saveSingleProjectToStorage,
  refreshProjectGraph,
  exportProject,
  importProjectObject
} = createProjectBridgeHelpers({
  manifestDefaults: manifest.defaults,
  sourceLang: STUDIO_SOURCE_LANG,
  memoryProfile: STUDIO_MEMORY_PROFILE,
  defaultSourceTextCore,
  newProjectCore,
  buildProjectFromExampleCore,
  migrateProjectCore,
  loadProjectCore,
  ensureProjectFilePathCandidateCore,
  saveProjectToStorageCore,
  refreshProjectGraphCore,
  exportProjectCore,
  importProjectObjectCore,
  storageKey: STORAGE_KEY,
  localStorageObj: projectDraftStorage,
  legacyWarriorTemplateMarker: LEGACY_WARRIOR_TEMPLATE_MARKER,
  exampleSources: { amy: defaultSourceTextCore() },
  normalizeProjectFiles,
  normalizeProjectFilePath,
  normalizeOptimizationLevel,
  getProject: () => project
});

let projectTabsController = null;
function saveProjectToStorage(projectToSave) {
  saveSingleProjectToStorage(projectToSave);
  projectTabsController?.projectChanged();
}

const {
  updateEmulatorUi,
  revokeEmulatorRomObjectUrl,
  bytesToObjectUrl,
  resetEmbeddedEmulator,
  clearCompiledArtifacts,
  buildEmulatorSrcdoc,
  runEmbeddedEmulator,
  tryAutoLoadBios,
  setView
} = createEmulatorShellHelpers({
  els,
  getCompiledRom: () => compiledRom,
  setCompiledRom: (next) => { compiledRom = next; },
  getCompiledMemoryMap: () => compiledMemoryMap,
  setCompiledMemoryMap: (next) => { compiledMemoryMap = next; },
  getCompiledSymbols: () => compiledSymbols,
  setCompiledSymbols: (next) => { compiledSymbols = next; },
  getCompiledListing: () => compiledListing,
  setCompiledListing: (next) => { compiledListing = next; },
  setCompiledMetadata: (next) => { compiledMetadata = next || {}; },
  getCompiledColecoHeaderInfo: () => compiledColecoHeaderInfo,
  setCompiledColecoHeaderInfo: (next) => { compiledColecoHeaderInfo = next; },
  getEmulatorBios: () => emulatorBios,
  setEmulatorBios: (next) => { emulatorBios = next; },
  getEmulatorBiosName: () => emulatorBiosName,
  setEmulatorBiosName: (next) => { emulatorBiosName = next; },
  getEmulatorBiosSourceUrl: () => emulatorBiosSourceUrl,
  setEmulatorBiosSourceUrl: (next) => { emulatorBiosSourceUrl = next; },
  getEmulatorWindow: () => emulatorWindow,
  setEmulatorWindow: (next) => { emulatorWindow = next; },
  getEmulatorRomObjectUrl: () => emulatorRomObjectUrl,
  setEmulatorRomObjectUrl: (next) => { emulatorRomObjectUrl = next; },
  getProject: () => project,
  updatePreviewActions,
  refreshProjectGraph,
  setStatus,
  getActiveEmulatorBackend,
  resolveEmulatorBackendUrls,
  bytesToDataUrl,
  defaultBiosCandidates: DEFAULT_BIOS_CANDIDATES
});

let romTestRecorderUi = null;
let romTestRecorderPromise = null;
async function ensureRomTestRecorderUi() {
  if (romTestRecorderUi) return romTestRecorderUi;
  if (!romTestRecorderPromise) {
    romTestRecorderPromise = import("./core/romTestRecorderUi.js?v=20261227-crt-persistence")
      .then(({ createRomTestRecorderUi }) => createRomTestRecorderUi({
        getCompiledRom: () => compiledRom,
        getCompiledAdamDisk: () => compiledAdamDisk,
        getCompiledMemoryMap: () => compiledMemoryMap,
        getCompiledSymbols: () => compiledSymbols,
        getCompiledMetadata: () => compiledMetadata,
        getEmulatorBios: () => emulatorBios,
        requestEmulatorBios: () => {
          if (els.biosImport) els.biosImport.value = "";
          els.biosImport?.click();
        },
        getProject: () => project,
        setStatus,
        onSourceBreakpointHit: (line) => sourceBreakpointController.revealLine(line)
      }))
      .then((ui) => (romTestRecorderUi = ui));
  }
  return romTestRecorderPromise;
}
function syncRecorderSourceBreakpoints() {
  romTestRecorderUi?.syncSourceBreakpoints?.();
}
function notifyRecorderBiosChanged() {
  romTestRecorderUi?.biosChanged?.();
}
async function openDebuggerWithBiosPrompt() {
  els.btnRomTestRecorder?.closest("details")?.removeAttribute("open");
  setStatus("Loading ROM debugger...");
  try {
    (await ensureRomTestRecorderUi()).open();
  } catch (error) {
    setStatus(`Cannot open ROM debugger: ${error?.message || error}`);
  }
}
els.btnRomTestRecorder?.addEventListener("click", openDebuggerWithBiosPrompt);
const transpileSource = (sourceLang, sourceText, options = {}) => transpileAmySource({
  sourceLang,
  sourceText,
  transpileAmy,
  options
});
function activeBuildManifest() {
  const entry = (project?.projectFiles || []).find((file) => normalizeProjectFilePath(file?.path).toLowerCase() === "project.amy.json");
  if (!entry) return null;
  try { return JSON.parse(new TextDecoder().decode(projectFileBytes(entry))); }
  catch { return null; }
}
function transpileAmy(sourceText, options = {}) {
  let bundled;
  try {
    bundled = bundleAmySource(sourceText, project?.projectFiles || []);
  } catch (error) {
    return { ok: false, asmBody: "", assets: [], metadata: {}, ramUsage: null, log: String(error?.message || error) };
  }
  const effectiveSource = options.sourceMarkers ? instrumentAmySourceWithSourceMarkers(bundled.sourceText) : bundled.sourceText;
  const buildContext = options.buildContext || resolveAmyBuildContext(project, activeBuildManifest());
  const optimizationProfile = getOptimizationProfile(project?.optimizationLevel || "auto", sourceText || "");
  const result = transpileAmyCore(effectiveSource, {
    buildContext,
    experimentalRecordIx: optimizationUsesRecordIx(optimizationProfile.effectiveLevel),
    predefinedSymbols: getBuildContextDefines(buildContext),
    resolveStaticAbiInclude: (includePath) => {
      const normalized = normalizeProjectFilePath(includePath);
      const entry = (project?.projectFiles || []).find((file) => normalizeProjectFilePath(file?.path).toLowerCase() === normalized.toLowerCase());
      return entry ? new TextDecoder().decode(projectFileBytes(entry)) : null;
    },
    rewriteImmediateByteTempCoordinateUsesCore,
    inferAmyMemoryCapabilities,
    sourceHintsTinySound,
    getRamLayout,
    emitSafeCallCore,
    parseCartridgeDirectiveCore,
    parseExpressionAstCore,
    renderExpressionAstCore,
    createTypeSymbolHelpers,
    createProcHelpers,
    createValueParseHelpers,
    createExpressionComputeHelpers,
    createRuntimeValueHelpers,
    createCompareLiteralHelpers,
    createPrintHelpers,
    createBcdHelpers,
    createControlFlowHelpers,
    createCompilerShellHelpers,
    createDataHelpers,
    createLoadStoreHelpers,
    createByteLoadHelpers,
    createAddressHelpers,
    createU32Helpers,
    createFx16Helpers,
    createSimpleArithmeticHelpers,
    createAssignmentArithmeticHelpers,
    scanAmyFirstPass,
    handleDataMetaStatement,
    handleDeclarationStatement,
    handleProcFunctionStatement,
    handleDisplayGraphicsSpriteStatement,
    handleSoundSpinnerStatement,
    handleAdamStatement,
    handleVramTextStatement,
    handlePrintFormatStatement,
    handleVramPixelInputStatement,
    handleDataCursorStatement,
    handleWhileStatement,
    handleDoStatement,
    handleIfStatement,
    handleSelectCaseStatement,
    handleForStatement,
    handleRandomBounceStatement,
    handleSpecialIfGotoStatement,
    handleDispatchLabelStatement,
    handleRoutineStatement,
    handleMutateStatement,
    handleMathBitStatement,
    handleArrayBulkStatement,
    createInlineStatementCompiler,
    finalizeAmyTranspile,
    stripAmyInlineComment
  });
  result.metadata = { ...(result.metadata || {}), buildTarget: buildContext };
  result.sourceDependencyGraph = bundled.dependencyGraph;
  return result;
}

function buildSourceMarkedAsm(projectToBuild, normalAsm, normalTranspile) {
  const marked = transpileAmy(projectToBuild.sourceText || "", { sourceMarkers: true });
  if (!marked.ok) {
    return { ok: false, reason: marked.log || "Source-marker transpilation failed." };
  }
  const markedAsm = generateAsm(projectToBuild, marked.asmBody, marked.assets || [], marked.metadata || {});
  const strippedAsm = stripGeneratedSourceMarkers(markedAsm).trimEnd();
  const strippedBody = stripGeneratedSourceMarkers(marked.asmBody);
  // Inline ASM emits source-line comments in both transpilation modes.
  const normalBody = stripGeneratedSourceMarkers(normalTranspile.asmBody);
  const normalAsmWithoutMarkers = stripGeneratedSourceMarkers(normalAsm).trimEnd();
  if (strippedBody !== normalBody) {
    const normalLines = normalBody.split(/\r?\n/);
    const strippedLines = strippedBody.split(/\r?\n/);
    const mismatch = normalLines.findIndex((line, index) => line !== strippedLines[index]);
    return {
      ok: false,
      reason: `Source markers changed transpiler output at body line ${mismatch + 1}: "${normalLines[mismatch] || "<none>"}" vs "${strippedLines[mismatch] || "<none>"}".`
    };
  }

  if (strippedAsm !== normalAsmWithoutMarkers) {
    const normalLines = normalAsmWithoutMarkers.split(/\r?\n/);
    const strippedLines = strippedAsm.split(/\r?\n/);
    const mismatch = normalLines.findIndex((line, index) => line !== strippedLines[index]);
    const detail = mismatch >= 0
      ? ` First mismatch at generated ASM line ${mismatch + 1}: "${normalLines[mismatch] || "<none>"}" vs "${strippedLines[mismatch] || "<none>"}".`
      : "";
    return {
      ok: false,
      reason: `Source markers changed generated ASM; source debugging was disabled for this build.${detail}`
    };
  }
  return { ok: true, asm: markedAsm };
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
}

let project = loadProject();
let toolBridgeHost;
let activeSourceFilePath = "";

function findActiveSourceFile(path = activeSourceFilePath) {
  const target = normalizeProjectFilePath(path).toLowerCase();
  return (project.projectFiles || []).find((entry) => normalizeProjectFilePath(entry.path).toLowerCase() === target) || null;
}

function renderSourceDocumentTabs() {
  if (!els.sourceDocumentTabs) return;
  els.sourceDocumentTabs.textContent = "";
  const groupOrder = ["AMY SOURCE", "ASSEMBLY", "DATA PACKS", "PROJECT", "OTHER TEXT"];
  const documents = [
    { path: "", label: "MAIN", group: "MAIN", depth: 0, kind: "AMY" },
    ...(project.projectFiles || [])
      .filter((entry) => /\.(?:amy|alexis|asm|s|inc|json|md|txt|csv|tsv)$/i.test(entry.path || ""))
      .map((entry) => {
        const path = normalizeProjectFilePath(entry.path);
        const label = path.slice("@project/".length);
        const extension = label.split(".").pop().toLowerCase();
        const group = ["amy", "alexis"].includes(extension) ? "AMY SOURCE"
          : (["asm", "s", "inc"].includes(extension) ? "ASSEMBLY"
            : (label.startsWith("packs/") ? "DATA PACKS"
              : (/^(?:project\.amy|editors)\.json$/i.test(label) ? "PROJECT" : "OTHER TEXT")));
        return { path, label, group, depth: Math.max(0, label.split("/").length - 1), kind: extension.toUpperCase() };
      })
      .sort((left, right) => groupOrder.indexOf(left.group) - groupOrder.indexOf(right.group) || left.label.localeCompare(right.label))
  ];

  const active = documents.find((entry) => entry.path.toLowerCase() === activeSourceFilePath.toLowerCase()) || documents[0];
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "source-document-picker__trigger";
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
  trigger.title = active.path || "Main Amy source";
  trigger.innerHTML = `<span class="source-document-picker__caption">FILE</span><span class="source-document-picker__current"></span><span class="source-document-picker__chevron" aria-hidden="true">&#x25BE;</span>`;
  trigger.querySelector(".source-document-picker__current").textContent = active.label;

  const popup = document.createElement("div");
  popup.className = "source-document-picker__popup hidden";
  popup.setAttribute("role", "menu");
  popup.setAttribute("aria-label", "Project files");
  let previousGroup = "";
  for (const sourceDocument of documents) {
    if (sourceDocument.group !== previousGroup) {
      const heading = document.createElement("div");
      heading.className = "source-document-picker__group";
      heading.textContent = sourceDocument.group;
      popup.appendChild(heading);
      previousGroup = sourceDocument.group;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "source-document-picker__item";
    button.classList.toggle("source-document-picker__item--active", sourceDocument.path.toLowerCase() === activeSourceFilePath.toLowerCase());
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-checked", String(sourceDocument.path.toLowerCase() === activeSourceFilePath.toLowerCase()));
    button.style.setProperty("--source-depth", sourceDocument.depth);
    button.title = sourceDocument.path || "Main Amy source";
    const name = document.createElement("span");
    name.className = "source-document-picker__name";
    name.textContent = sourceDocument.label;
    const kind = document.createElement("span");
    kind.className = "source-document-picker__kind";
    kind.textContent = sourceDocument.kind;
    button.append(name, kind);
    button.addEventListener("click", () => {
      popup.classList.add("hidden");
      openSourceDocument(sourceDocument.path);
    });
    popup.appendChild(button);
  }
  trigger.addEventListener("click", () => {
    const opening = popup.classList.contains("hidden");
    popup.classList.toggle("hidden", !opening);
    trigger.setAttribute("aria-expanded", String(opening));
    if (opening) popup.querySelector(".source-document-picker__item--active")?.focus();
  });
  popup.addEventListener("keydown", (event) => {
    const items = [...popup.querySelectorAll(".source-document-picker__item")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      popup.classList.add("hidden");
      trigger.setAttribute("aria-expanded", "false");
      trigger.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    }
  });
  els.sourceDocumentTabs.append(trigger, popup);
}

document.addEventListener("pointerdown", (event) => {
  if (!els.sourceDocumentTabs || els.sourceDocumentTabs.contains(event.target)) return;
  const popup = els.sourceDocumentTabs.querySelector(".source-document-picker__popup");
  const trigger = els.sourceDocumentTabs.querySelector(".source-document-picker__trigger");
  popup?.classList.add("hidden");
  trigger?.setAttribute("aria-expanded", "false");
});

function openSourceDocument(path = "") {
  const normalized = path ? normalizeProjectFilePath(path) : "";
  const entry = normalized ? findActiveSourceFile(normalized) : null;
  if (normalized && !entry) {
    setStatus(`Cannot open ${normalized}: project file not found.`);
    return;
  }
  activeSourceFilePath = normalized;
  const extension = normalized.split(".").pop().toLowerCase();
  const language = !normalized || ["amy", "alexis"].includes(extension) ? "AMY"
    : (["asm", "s", "inc"].includes(extension) ? "Z80 ASM" : extension.toUpperCase());
  if (els.sourcePanelTitle) els.sourcePanelTitle.textContent = `SOURCE · ${language}`;
  els.sourceEditor.value = entry ? new TextDecoder().decode(projectFileBytes(entry)) : String(project.sourceText || "");
  els.sourceEditor.scrollTop = 0;
  els.sourceEditor.scrollLeft = 0;
  sourceSyntaxOverlay.refresh();
  sourceBreakpointController?.sync?.();
  closeAutocomplete();
  renderSourceDocumentTabs();
  els.sourceEditor.focus();
  setStatus(entry ? `Editing ${normalized} in the Amy source editor.` : "Editing main Amy source.");
}

function updateActiveSourceDocument(nextText) {
  if (!activeSourceFilePath) {
    project.sourceText = nextText;
    refreshSourceCartridgeMeta(project.sourceText);
    return;
  }
  const entry = findActiveSourceFile();
  if (!entry) return;
  const replacement = {
    ...entry,
    path: activeSourceFilePath,
    kind: "amy-source",
    base64: bytesToBase64(new TextEncoder().encode(nextText))
  };
  project.projectFiles = normalizeProjectFiles((project.projectFiles || []).map((candidate) =>
    normalizeProjectFilePath(candidate.path).toLowerCase() === activeSourceFilePath.toLowerCase() ? replacement : candidate));
}

const projectFileAddons = createProjectFileAddonBundle();

const {
  insertProjectFileAssetSnippet,
  insertProjectFilePlaySnippet,
  createNewTileSetProjectFiles,
  createNewBitmapProjectFiles,
  createNewAmySourceFile,
  openGraphicsEditorsFromProject,
  createEditorsJsonProjectFile,
  scanEditorsJsonProjectFile,
  upsertProjectFile,
  removeProjectFile,
  renderProjectFiles,
  addImportedProjectFiles,
  inspectSourceSoundTables,
  openSourceSoundInspector,
  openSourceSoundTableCreator
} = createProjectFileUiHelpers({
  els,
  getProject: () => project,
  setProjectFiles: (files) => { project.projectFiles = files; },
  clearCompiledArtifacts,
  saveProjectToStorage,
  insertTextIntoSource: (...args) => insertTextIntoSource(...args),
  commitProjectSourceText: (...args) => commitProjectSourceText(...args),
  openProjectSourceFile: (entry) => openSourceDocument(entry.path),
  setStatus: (...args) => setStatus(...args),
  ensureProjectFilePathCandidate,
  assetNameFromProjectPath,
  normalizeProjectFilePath,
  normalizeProjectFiles,
  fileKindFromPath,
  formatByteSize,
  projectFileBytes,
  bytesToBase64,
  dsoundBytesToPreviewSamples,
  threeChannelPcmBytesToPreviewSamples,
  cvSampleRate,
  detectCodecFromName,
  decompressBytes,
  compressBytes,
  ...projectFileAddons
});
els.btnNewAmyFile?.addEventListener("click", () => createNewAmySourceFile());

els.btnInspectSourceSounds?.addEventListener("click", () => {
  const analysis = inspectSourceSoundTables(els.sourceEditor.value);
  if (!analysis) {
    openSourceSoundTableCreator(els.sourceEditor.value);
    return;
  }
  openSourceSoundInspector(analysis);
});

els.btnInspectSourceGraphics?.addEventListener("click", openGraphicsEditorsFromProject);

window.__amyStudioGraphicsEditors = {
  open: openGraphicsEditorsFromProject,
  create: createEditorsJsonProjectFile,
  scan: scanEditorsJsonProjectFile,
  // Read-only view of the saved config, for tools and browser tests.
  config: () => {
    const entry = (project.projectFiles || []).find((file) => /(^|\/)editors\.json$/i.test(String(file.path || "")));
    if (!entry) return null;
    try { return JSON.parse(new TextDecoder().decode(projectFileBytes(entry))); } catch { return null; }
  }
};

createMode2RepackerUi({
  button: els.btnMode2Repacker,
  getProject: () => project,
  projectFileBytes,
  detectCodecFromName,
  decompressBytes,
  compressBytes,
  upsertProjectFile,
  bytesToBase64,
  closeTopbarMenu,
  setStatus: (...args) => setStatus(...args)
});

let docsUiPromise = null;
function ensureDocsUi() {
  if (!docsUiPromise) {
    docsUiPromise = import("./core/docsUi.js?v=20260903-tools-gallery").then((module) => {
      const docsUi = module.createDocsUi({
        els,
        setStatus: (...args) => setStatus(...args)
      });
      docsUi.bind();
      return docsUi;
    });
  }
  return docsUiPromise;
}

let assistantUiPromise = null;
function ensureAssistantUi() {
  if (!assistantUiPromise) {
    assistantUiPromise = import("./core/assistantUi.js?v=20260819-readonly-project-lab2").then((module) => {
      const assistantUi = module.createAssistantUi({
        els,
        openDocument: async (docId, query) => {
          els.projectPanelTabDocs.click();
          await ensureDocsUi();
          els.docsSelect.value = docId;
          els.docsSearch.value = query || "";
          els.docsSelect.dispatchEvent(new Event("change"));
        },
        inspectExample: async (exampleId) => {
          await ensureExamplesLoaded({ forceFresh: false });
          renderExamplePicker();
          els.exampleSelect.value = exampleId;
          renderExampleMeta(exampleId);
          els.examplesDialog.showModal();
        },
        openExample: async (exampleId) => {
          const example = await getExampleById(exampleId);
          if (!example) throw new Error(`Unknown example: ${exampleId}`);
          const nextProject = buildProjectFromExample(example);
          nextProject.exampleId = example.id;
          const result = openExampleInTab(nextProject, { clean: true });
          setStatus(result.reused ? `Example already open: ${example.label}` : `Opened example: ${example.label}`);
        },
        getProject: () => project,
        goToSourceLine: (lineNumber) => {
          const lines = els.sourceEditor.value.split("\n");
          const line = Math.max(1, Math.min(lines.length, Number(lineNumber) || 1));
          const start = lines.slice(0, line - 1).reduce((total, value) => total + value.length + 1, 0);
          const end = start + (lines[line - 1]?.length || 0);
          els.sourceEditor.focus();
          els.sourceEditor.setSelectionRange(start, end);
          const lineHeight = parseFloat(getComputedStyle(els.sourceEditor).lineHeight) || 20;
          els.sourceEditor.scrollTop = Math.max(0, (line - 4) * lineHeight);
        },
        showProjectFiles: () => els.projectPanelTabFiles?.click(),
        setStatus: (...args) => setStatus(...args)
      });
      assistantUi.bind();
      return assistantUi;
    });
  }
  return assistantUiPromise;
}

const {
  commitProjectSourceText,
  insertTextIntoSource,
  syncUiFromProject: syncProjectEditorUi
} = createProjectEditorUiHelpers({
  els,
  getProject: () => project,
  setProject: (next) => { project = next; },
  getExpandedAsm: () => expandedAsm,
  setExpandedAsm: (next) => { expandedAsm = next; },
  getAsmViewMode: () => asmViewMode,
  setAsmViewMode: (next) => { asmViewMode = next; },
  getExampleCategoryFilter: () => exampleCategoryFilter,
  getExampleTagFilter: () => exampleTagFilter,
  getExampleSearchFilter: () => exampleSearchFilter,
  exampleCategoryOrder,
  exampleManifest,
  getActiveExampleId: () => project.exampleId || "",
  clearCompiledArtifacts,
  refreshSourceCartridgeMeta,
  saveProjectToStorage,
  sourceBreakpointsChanged: () => sourceBreakpointController.sourceChanged(),
  updateAutocomplete,
  updateOptimizationHint,
  scheduleEditorInsightsRefresh,
  renderExamplePicker,
  getExampleTagOrder,
  renderProjectFiles,
  renderLibraryResolution,
  closeAutocomplete,
  syncAsmEditor,
  refreshEditorInsights,
  refreshProjectGraph,
  updateEmulatorUi
});

const sourceBreakpointController = createSourceBreakpointController({
  editor: els.sourceEditor,
  gutterLines: els.sourceBreakpointLines,
  popover: els.sourceBreakpointPopover,
  conditionInput: els.sourceBreakpointCondition,
  valueTypeSelect: els.sourceBreakpointValueType,
  saveButton: els.btnSaveSourceBreakpoint,
  removeButton: els.btnRemoveSourceBreakpoint,
  closeButton: els.btnCloseSourceBreakpoint,
  getProject: () => project,
  onBreakpointsChanged: () => {
    saveProjectToStorage(project);
    syncRecorderSourceBreakpoints();
    setStatus(compiledRom ? "Source breakpoints updated without recompiling." : "Source breakpoint saved. Compile to activate it.");
  }
});

function syncUiFromProject() {
  activeSourceFilePath = "";
  if (els.sourcePanelTitle) els.sourcePanelTitle.textContent = "SOURCE · AMY";
  syncProjectEditorUi();
  renderSourceDocumentTabs();
  sourceBreakpointController.sync();
}

function captureProjectTabView() {
  return {
    selectionStart: els.sourceEditor.selectionStart || 0,
    selectionEnd: els.sourceEditor.selectionEnd || 0,
    scrollTop: els.sourceEditor.scrollTop || 0,
    scrollLeft: els.sourceEditor.scrollLeft || 0
  };
}

function captureProjectTabRuntime() {
  return {
    compiledRom,
    compiledMemoryMap,
    compiledSymbols,
    compiledListing,
    compiledMetadata,
    compiledColecoHeaderInfo,
    expandedAsm,
    asmViewMode,
    lastLibResolution,
    sourceCartridgeMeta
  };
}

function setProjectWorkspaceEnabled(enabled) {
  for (const element of [
    els.projectName,
    els.sourceEditor,
    els.btnSave,
    els.btnTranspile,
    els.btnGenerate,
    els.btnCompile,
    els.btnRunEmulator,
    els.btnAddProjectFile,
    els.btnProjectAudio,
    els.btnProjectPicture
  ]) {
    if (element) element.disabled = !enabled;
  }
}

function activateProjectTab(nextProject, viewState = {}, runtimeState = {}) {
  setProjectWorkspaceEnabled(true);
  project = nextProject;
  toolBridgeHost?.target();
  clearCompiledArtifacts();
  compiledRom = runtimeState.compiledRom || null;
  compiledMemoryMap = runtimeState.compiledMemoryMap || "";
  compiledSymbols = runtimeState.compiledSymbols || "";
  compiledListing = runtimeState.compiledListing || "";
  compiledMetadata = runtimeState.compiledMetadata || {};
  compiledColecoHeaderInfo = runtimeState.compiledColecoHeaderInfo || null;
  lastLibResolution = runtimeState.lastLibResolution || null;
  expandedAsm = runtimeState.expandedAsm || "";
  asmViewMode = runtimeState.asmViewMode || "generated";
  sourceCartridgeMeta = runtimeState.sourceCartridgeMeta || null;
  syncUiFromProject();
  requestAnimationFrame(() => {
    const length = els.sourceEditor.value.length;
    const start = Math.min(length, Math.max(0, viewState.selectionStart || 0));
    const end = Math.min(length, Math.max(start, viewState.selectionEnd || start));
    els.sourceEditor.setSelectionRange(start, end);
    els.sourceEditor.scrollTop = viewState.scrollTop || 0;
    els.sourceEditor.scrollLeft = viewState.scrollLeft || 0;
  });
  setStatus(`Active project: ${project.projectName}`);
}

function activateEmptyWorkspace() {
  project = { ...newProject(), projectName: "No project", sourceText: "", projectFiles: [] };
  toolBridgeHost?.target();
  clearCompiledArtifacts();
  syncUiFromProject();
  setProjectWorkspaceEnabled(false);
  setStatus("No project open. Choose New, Open, or Browse examples.");
}

projectTabsController = createProjectTabs({
  storage: projectDraftStorage,
  storageKey: PROJECT_TABS_STORAGE_KEY,
  container: els.projectTabs,
  initialProject: project,
  migrateProject,
  onBeforeActivate: captureProjectTabView,
  captureTransientState: captureProjectTabRuntime,
  snapshotProject: exportProject,
  onActivate: activateProjectTab,
  onEmpty: activateEmptyWorkspace
});
project = projectTabsController.getActiveProject() || project;

function openProjectInTab(nextProject, options) {
  projectTabsController.openProject(nextProject, options);
}

function openExampleInTab(nextProject, options) {
  return projectTabsController.openExampleProject(nextProject, options);
}

function bindEvents() {
  bindStudioShellEvents({
    bindAsmViewEvents,
    bindTopUiEvents,
    bindStudioRuntimeEvents,
    args: {
      els,
      projectState: {
        getProject: () => project,
        setProject: (next) => { project = next; }
      },
      autocompleteState: {
        get: () => ({
          autocompleteItems,
          autocompleteIndex,
          autocompleteWordStart,
          autocompleteWordEnd
        }),
        set: (next) => {
          if (Object.prototype.hasOwnProperty.call(next, "autocompleteItems")) autocompleteItems = next.autocompleteItems;
          if (Object.prototype.hasOwnProperty.call(next, "autocompleteIndex")) autocompleteIndex = next.autocompleteIndex;
          if (Object.prototype.hasOwnProperty.call(next, "autocompleteWordStart")) autocompleteWordStart = next.autocompleteWordStart;
          if (Object.prototype.hasOwnProperty.call(next, "autocompleteWordEnd")) autocompleteWordEnd = next.autocompleteWordEnd;
        }
      },
      helpers: {
        normalizeOptimizationLevel,
        renderExamplePicker,
        renderExampleMeta,
        getExampleById,
        ensureExamplesLoaded,
        buildProjectFromExample,
        clearCompiledArtifacts,
        closeTopbarMenu,
        closeAutocomplete,
        updateAutocomplete,
        syncAutocompleteSelection,
        applyAutocomplete,
        refreshProjectGraph,
        renderProjectFiles,
        refreshSourceCartridgeMeta,
        saveProjectToStorage,
        updateOptimizationHint,
        scheduleEditorInsightsRefresh,
        updateActiveSourceDocument,
        getActiveSourceFilePath: () => activeSourceFilePath,
        isActiveAmySource: () => !activeSourceFilePath || /\.(?:amy|alexis)$/i.test(activeSourceFilePath),
        syncUiFromProject,
        openProjectInTab,
        openExampleInTab,
        markActiveProjectClean: () => projectTabsController.markActiveClean(),
        setStatus: (...args) => setStatus(...args),
        newProject,
        createProjectFromTemplate,
        expandAsmIncludes,
        syncAsmEditor,
        importProjectObject,
        exportProject,
        downloadText,
        transpileSource: (...args) => transpileSource(...args),
        transpileAmy: (...args) => transpileAmy(...args),
        analyzeLibraryResolution,
        updatePreviewActions,
        generateAsm,
        buildSourceMarkedAsm,
        renderLibraryResolution,
        appendCartridgeNormalizationWarning,
        compileGeneratedAsm,
        getOptimizationProfile,
        inspectColecoBinary,
        updateEmulatorUi,
        previewColecoBiosTitleScreen,
        previewColecoBiosTitleFromMetadata,
        previewDinaBiosTitleScreen,
        previewDinaBiosTitleFromMetadata,
        runEmbeddedEmulator: openDebuggerWithBiosPrompt,
        resetEmbeddedEmulator,
        downloadBinary,
        copyText,
        cvSampleRate,
        wavToDsound,
        audioBufferToDsound,
        dsoundBytesToPreviewSamples,
        samplesToThreeChannelPcm,
        threeChannelPcmBytesToPreviewSamples,
        encodeVoxPcmSegments,
        voxPcmToPreviewSamples,
        voxPcmSequenceAsm,
        decodeAudioBufferToMono,
        parseWavAudio,
        insertTextIntoSource: (...args) => insertTextIntoSource(...args),
        ensureProjectFilePathCandidate,
        upsertProjectFile,
        bytesToBase64,
        createNewTileSetProjectFiles,
        createNewBitmapProjectFiles,
        openGraphicsEditorsFromProject,
        createEditorsJsonProjectFile,
        scanEditorsJsonProjectFile,
        addImportedProjectFiles
      },
      runtime: {
        getExpandedAsm: () => expandedAsm,
        setExpandedAsm: (next) => { expandedAsm = next; },
        getAsmViewMode: () => asmViewMode,
        setAsmViewMode: (next) => { asmViewMode = next; },
        setLastLibResolution: (next) => { lastLibResolution = next; },
        setExampleCategoryFilter: (next) => { exampleCategoryFilter = next; },
        setExampleTagFilter: (next) => { exampleTagFilter = next; },
        setExampleSearchFilter: (next) => { exampleSearchFilter = next; },
        setSourceCartridgeMeta: (next) => { sourceCartridgeMeta = next; },
        getSourceCartridgeMeta: () => sourceCartridgeMeta,
        setCompiledOutputs: ({ compiledRom: nextRom, compiledAdamDisk: nextAdamDisk = null, compiledMemoryMap: nextMap, compiledSymbols: nextSymbols, compiledListing: nextListing, compiledColecoHeaderInfo: nextHeader, compiledMetadata: nextMetadata }) => {
          compiledRom = nextRom;
          compiledAdamDisk = nextAdamDisk;
          compiledMemoryMap = nextMap;
          compiledSymbols = nextSymbols;
          compiledListing = nextListing;
          compiledColecoHeaderInfo = nextHeader;
          compiledMetadata = nextMetadata || {};
        },
        getCompiledRom: () => compiledRom,
        setEmulatorBios: ({ bytes, name, sourceUrl }) => {
          emulatorBios = saveColecoBiosToBrowser(bytes, name);
          emulatorBiosName = name;
          emulatorBiosSourceUrl = sourceUrl;
          queueMicrotask(notifyRecorderBiosChanged);
        },
        getCompiledMemoryMap: () => compiledMemoryMap,
        getCompiledSymbols: () => compiledSymbols,
        getCompiledListing: () => compiledListing
      },
      constants: {
        studioSourceLang: STUDIO_SOURCE_LANG
      }
    }
  });
}

function hideStudioLoading() {
  const splash = document.getElementById("studioLoading");
  if (!splash) return;
  splash.classList.add("studio-loading--hidden");
  window.setTimeout(() => splash.remove(), 360);
}
setupProjectPanelTabs();
bindEvents();

(function setupAsmPanelToggle() {
  const layout = els.layoutEl;
  const STORAGE_KEY = "amy_asm_panel_collapsed";
  function setCollapsed(collapsed) {
    document.documentElement.classList.toggle("asm-panel-expanded", !collapsed);
    layout.classList.toggle("layout--asm-collapsed", collapsed);
    try { localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0"); } catch (_) {}
  }
  if (els.btnToggleAsm) els.btnToggleAsm.addEventListener("click", () => setCollapsed(true));
  if (els.btnShowAsm) els.btnShowAsm.addEventListener("click", () => setCollapsed(false));
  try { if (localStorage.getItem(STORAGE_KEY) !== "0") setCollapsed(true); } catch (_) {}
})();

(function setupPortraitProjectToggle() {
  const panel = els.projectPanel;
  const button = els.btnToggleProjectCompact;
  if (!panel || !button) return;
  function setCompact(compact) {
    panel.classList.toggle("project-panel--compact", compact);
    button.setAttribute("aria-expanded", compact ? "false" : "true");
    button.title = compact ? "Expand project summary" : "Collapse project summary";
  }
  button.addEventListener("click", () => setCompact(!panel.classList.contains("project-panel--compact")));
})();

(function setupPortraitPanelFocus() {
  const portrait = window.matchMedia("(max-width: 1100px) and (orientation: portrait)");
  const layout = els.layoutEl;
  const projectPanel = els.projectPanel;
  const sourcePanel = els.sourcePanel;
  const projectTabs = [
    els.projectPanelTabProject,
    els.projectPanelTabFiles,
    document.getElementById("projectPanelTabAssets"),
    els.projectPanelTabDocs,
    els.projectPanelTabAssistant
  ].filter(Boolean);
  function focusProject() {
    if (!portrait.matches) return;
    layout.classList.add("layout--project-focused");
    projectPanel.classList.add("project-panel--focused");
  }
  function focusSource() {
    layout.classList.remove("layout--project-focused");
    projectPanel.classList.remove("project-panel--focused");
  }
  for (const tab of projectTabs) tab.addEventListener("click", focusProject);
  const sourceBar = sourcePanel?.querySelector(".panel-bar");
  sourceBar?.addEventListener("click", focusSource);
  sourceBar?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    focusSource();
  });
  portrait.addEventListener?.("change", (event) => { if (!event.matches) focusSource(); });
})();

// Help strip under the editor: syntax and meaning of the statement at the
// cursor. F1 or its Docs button searches the language reference for it.
createContextHelpUi({
  editor: els.sourceEditor,
  strip: document.getElementById("sourceHelp"),
  catalog: AMY_AUTOCOMPLETE,
  openDocs(query) {
    els.projectPanelTabDocs?.click();
    const select = document.getElementById("docsSelect");
    const search = document.getElementById("docsSearch");
    const apply = () => {
      if (select && select.value !== "language" && [...select.options].some((option) => option.value === "language")) {
        select.value = "language";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (search) {
        search.value = query;
        search.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    // The Docs panel fills its document list the first time it opens.
    if (select?.options.length) apply();
    else setTimeout(apply, 400);
  }
});

// Assets panel: objects, songs and effects the tools have put in the project.
const applyMainSourceText = (nextText) => {
  if (!activeSourceFilePath) {
    commitProjectSourceText(nextText);
    return;
  }
  project.sourceText = nextText;
  clearCompiledArtifacts();
  saveProjectToStorage(project);
};
assetHub = createAssetHubUi({
  container: document.getElementById("assetHub"),
  editor: els.sourceEditor,
  getProject: () => project,
  applySourceText: applyMainSourceText,
  removeProjectFile,
  setStatus: (...args) => setStatus(...args)
});

// Tools that run in their own tab (Object Composer) write into this project
// through the tool bridge. The main Amy source is updated even when another
// project file is the one open in the editor.
toolBridgeHost = createToolBridgeHost({
  getProject: () => project,
  applySourceText(nextText) {
    applyMainSourceText(nextText);
    void assetHub?.refresh();
  },
  upsertProjectFile,
  setStatus: (...args) => setStatus(...args)
});

function bindToolLink(event) {
  const link = event.target.closest?.("a[href]");
  if (!link || !toolBridgeHost.available) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || !/\/(?:os7-tracker|object-composer)\/(?:index\.html)?$/.test(url.pathname)) return;
  const { hostId, projectId } = toolBridgeHost.target();
  url.searchParams.set("studioHost", hostId);
  url.searchParams.set("studioProject", projectId);
  link.href = url.href;
}
document.addEventListener("click", bindToolLink, { capture: true });
document.addEventListener("auxclick", bindToolLink, { capture: true });

syncUiFromProject();
setView("studio");
setStatus(`Ready. ${codecStatusLine()}\nTip: Generate ASM, then compile the ROM in Amy.`);
const savedColecoBios = loadColecoBiosFromBrowser();
if (savedColecoBios) {
  emulatorBios = savedColecoBios.bytes;
  emulatorBiosName = savedColecoBios.name;
  emulatorBiosSourceUrl = "";
  updateEmulatorUi();
} else {
  tryAutoLoadBios();
}
const draftRecoveryUi = createDraftRecoveryUi({
  storage: projectDraftStorage,
  primaryKey: STORAGE_KEY,
  dialog: document.getElementById("draftRecoveryDialog"),
  list: document.getElementById("draftRecoveryList"),
  empty: document.getElementById("draftRecoveryEmpty"),
  closeButton: document.getElementById("btnCloseDraftRecovery"),
  openButton: document.getElementById("btnRecoverDrafts"),
  warning: document.getElementById("draftSaveWarning"),
  setStatus,
});
if (projectDraftStorage.lastSaveError) setStatus(DRAFT_NOT_SAVED);
draftRecoveryUi.announce();
window.__amyStudioDrafts = projectDraftStorage;
hideStudioLoading();

async function openLinkedExample(id) {
  try {
    const example = await getExampleById(id);
    if (!example?.sourceText) {
      setStatus(`Example unavailable: ${id}`);
      return;
    }
    const nextProject = buildProjectFromExample(example);
    nextProject.exampleId = example.id;
    openExampleInTab(nextProject, { clean: true });
    syncUiFromProject();
    setStatus(`Loaded: ${example.label}`);
  } catch (error) {
    setStatus(`Cannot open example: ${error?.message || error}`);
  }
}

const linkedExample = new URLSearchParams(window.location.search).get("example");
if (linkedExample) void openLinkedExample(linkedExample);
