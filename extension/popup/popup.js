// src/popup/popup.js
//
// Popup UI for Transformer.
// Handles: page inspection, API key management, plan generation, compilation,
// preview, apply, undo, and blueprint download.

const MessageType = {
  INSPECT_PAGE: 'INSPECT_PAGE',
  GENERATE_PLAN: 'GENERATE_PLAN',
  COMPILE_PLAN: 'COMPILE_PLAN',
  PREPARE_STRUCTURAL_PLAN: 'PREPARE_STRUCTURAL_PLAN',
  PREPARE_MIXED_PLAN: 'PREPARE_MIXED_PLAN',
  APPLY_PLAN: 'APPLY_PLAN',
  APPLY_STRUCTURAL_PLAN: 'APPLY_STRUCTURAL_PLAN',
  APPLY_MIXED_PLAN: 'APPLY_MIXED_PLAN',
  UNDO_LAST: 'UNDO_LAST',
  GET_UNDO_STATUS: 'GET_UNDO_STATUS',
  GET_AMBIENT_THEME: 'GET_AMBIENT_THEME',
  SET_API_KEY: 'SET_API_KEY',
  GET_API_KEY_STATUS: 'GET_API_KEY_STATUS',
  CLEAR_API_KEY: 'CLEAR_API_KEY',
};

const PLAN_VERSION_V1 = '1.0';
const PLAN_VERSION_V2 = '2.0';
const PLAN_MODE_MIXED = 'mixed';
const MAX_PREVIEW_JSON_BYTES = 65536; // Matches V3_MIXED_LIMITS.MAX_PREVIEW_JSON_BYTES (display only)
const LIVE_PREFLIGHT_NOTICE =
  'Final checks run against the live page before DOM changes. Preparation does not guarantee that the transformation will succeed.';

const CONTENT_SCRIPT_FILES = [
  "content/inspector.bundle.js",
  "content/engine.bundle.js",
  "content/structural-engine.bundle.js",
  "content/mixed-engine.bundle.js",
  "content/content.js",
];

// DOM Elements
const inspectButton = document.getElementById("inspect");
const undoButton = document.getElementById("undo-btn");
const undoMeta = document.getElementById("undo-meta");
const downloadButton = document.getElementById("download");
const submitButton = document.getElementById("submit");
const planModeSelect = document.getElementById("plan-mode");
const promptInput = document.getElementById("prompt");
const statusMessage = document.getElementById("status");
const settingsButton = document.getElementById("settings-btn");
const backButton = document.getElementById("back-btn");
const saveKeyButton = document.getElementById("save-key");
const clearKeyButton = document.getElementById("clear-key");
const apiKeyInput = document.getElementById("api-key");
const keyStatus = document.getElementById("key-status");
const applyPlanButton = document.getElementById("apply-plan");
const cancelPlanButton = document.getElementById("cancel-plan");
const planIntent = document.getElementById("plan-intent");
const planSummary = document.getElementById("plan-summary");
const compileDiagnostics = document.getElementById("compile-diagnostics");
const v2PreviewDetails = document.getElementById("v2-preview-details");
const previewStatus = document.getElementById("preview-status");
const planJson = document.getElementById("plan-json");

const mainSection = document.getElementById("main-section");
const settingsSection = document.getElementById("settings-section");
const planPreviewSection = document.getElementById("plan-preview-section");

// Ephemeral UI state only (never stores DOM refs, registries, WeakRefs, or undo records).
let selectedPlanVersion = PLAN_VERSION_V1;
let latestBlueprint = null;
let latestPlan = null;
let latestPlanVersion = null;
let latestCompileResult = null;
let latestPreparedResult = null;
let activeInspectionTabId = null;
let stateGeneration = 0;
let canUndo = false;
let undoDepth = 0;
let topUndoVersion = null;
let topUndoRetryable = null;
let topUndoMovable = null;
let glassController = null;

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle('status-error', Boolean(isError));
}

function setPreviewStatus(message, isError = false) {
  previewStatus.textContent = message;
  previewStatus.className = message ? 'status ' + (isError ? 'error' : 'success') : 'status';
}

function setCompileDiagnostics(message, isError = false) {
  compileDiagnostics.textContent = message;
  compileDiagnostics.className = message ? 'status ' + (isError ? 'error' : 'success') : 'status';
}

function setKeyStatus(message, isError = false) {
  keyStatus.textContent = message;
  keyStatus.className = 'status ' + (isError ? 'error' : 'success');
}

function showSection(section) {
  [mainSection, settingsSection, planPreviewSection].forEach(s => s.classList.add('hidden'));
  section.classList.remove('hidden');
  if (glassController) {
    glassController.refreshBounds();
  }
}

function formatJsonForPreview(obj) {
  const full = JSON.stringify(obj, null, 2);
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  const fullBytes = encoder ? encoder.encode(full).length : full.length;
  if (fullBytes <= MAX_PREVIEW_JSON_BYTES) {
    return full;
  }
  let sliced = full.slice(0, MAX_PREVIEW_JSON_BYTES);
  if (encoder) {
    while (encoder.encode(sliced).length > MAX_PREVIEW_JSON_BYTES && sliced.length > 0) {
      sliced = sliced.slice(0, Math.floor(sliced.length * 0.9));
    }
  }
  return `${sliced}\n\n... [Preview truncated at ${MAX_PREVIEW_JSON_BYTES} bytes of ${fullBytes} total bytes. The full plan will still be used for execution.]`;
}

function updateUndoUI(nextCanUndo, nextUndoDepth, meta = {}) {
  canUndo = Boolean(nextCanUndo);
  undoDepth = Number.isInteger(nextUndoDepth) && nextUndoDepth >= 0 ? nextUndoDepth : 0;
  if (!canUndo) {
    topUndoVersion = null;
    topUndoRetryable = null;
    topUndoMovable = null;
  } else {
    topUndoVersion =
      meta.topUndoVersion === 1 || meta.topUndoVersion === 2 || meta.topUndoVersion === 3
        ? meta.topUndoVersion
        : null;
    topUndoRetryable =
      (topUndoVersion === 2 || topUndoVersion === 3) && typeof meta.topUndoRetryable === 'boolean'
        ? meta.topUndoRetryable
        : null;
    topUndoMovable =
      (topUndoVersion === 2 || topUndoVersion === 3) && typeof meta.topUndoMovable === 'boolean'
        ? meta.topUndoMovable
        : null;
  }
  undoButton.disabled = !canUndo;
  undoButton.textContent = undoDepth > 0 ? `Undo Last (${undoDepth})` : 'Undo Last';

  if (!canUndo || topUndoVersion === null) {
    undoMeta.textContent = '';
    return;
  }
  if (topUndoVersion === 1) {
    undoMeta.textContent = 'Next undo: Visual change (V1)';
    return;
  }
  const retryText =
    topUndoRetryable === true
      ? 'retryable'
      : topUndoRetryable === false
        ? 'not retryable'
        : 'retry status unknown';
  const movableText =
    topUndoMovable === true
      ? ', movable'
      : topUndoMovable === false
        ? ', not movable'
        : '';
  const label = topUndoVersion === 3 ? 'Mixed change (V3' : 'Structural change (V2';
  undoMeta.textContent = `Next undo: ${label}, ${retryText}${movableText})`;
}

function isRequestCurrent(gen, blueprintSnapshot, requestedVersion) {
  return (
    gen === stateGeneration &&
    latestBlueprint === blueprintSnapshot &&
    selectedPlanVersion === requestedVersion
  );
}

function isCompileResultCurrent() {
  if (selectedPlanVersion !== PLAN_VERSION_V1 || latestPlanVersion !== PLAN_VERSION_V1) {
    return false;
  }
  if (!latestBlueprint || !latestPlan || !latestCompileResult) {
    return false;
  }
  if (latestCompileResult.success !== true) {
    return false;
  }
  const meta = latestCompileResult.blueprintMetadata;
  if (!meta) {
    return false;
  }
  if (meta.epoch !== latestBlueprint.meta?.epoch) {
    return false;
  }
  if (typeof latestBlueprint.meta?.host === 'string' && meta.host !== latestBlueprint.meta.host) {
    return false;
  }
  return true;
}

function isPreparedResultCurrent() {
  if (selectedPlanVersion !== PLAN_VERSION_V2 || latestPlanVersion !== PLAN_VERSION_V2) {
    return false;
  }
  if (!latestBlueprint || !latestPlan || !latestPreparedResult) {
    return false;
  }
  if (latestPreparedResult.version !== PLAN_VERSION_V2 || latestPreparedResult.executable !== true) {
    return false;
  }
  const meta = latestPreparedResult.blueprintMetadata;
  if (!meta) {
    return false;
  }
  if (meta.epoch !== latestBlueprint.meta?.epoch) {
    return false;
  }
  if (typeof latestBlueprint.meta?.host === 'string' && meta.host !== latestBlueprint.meta.host) {
    return false;
  }
  return true;
}

function isPreparedMixedResultCurrent() {
  if (selectedPlanVersion !== PLAN_MODE_MIXED || latestPlanVersion !== PLAN_MODE_MIXED) {
    return false;
  }
  if (!latestBlueprint || !latestPlan || !latestPreparedResult) {
    return false;
  }
  if (
    latestPreparedResult.version !== PLAN_VERSION_V2 ||
    latestPreparedResult.plannerMode !== PLAN_MODE_MIXED ||
    latestPreparedResult.executable !== true
  ) {
    return false;
  }
  const meta = latestPreparedResult.blueprintMetadata;
  if (!meta) {
    return false;
  }
  if (meta.epoch !== latestBlueprint.meta?.epoch) {
    return false;
  }
  if (typeof latestBlueprint.meta?.host === 'string' && meta.host !== latestBlueprint.meta.host) {
    return false;
  }
  return true;
}

function isActivePlanCurrent() {
  if (latestPlanVersion === PLAN_MODE_MIXED) return isPreparedMixedResultCurrent();
  return latestPlanVersion === PLAN_VERSION_V2 ? isPreparedResultCurrent() : isCompileResultCurrent();
}

function updateApplyButtonState() {
  applyPlanButton.disabled = !isActivePlanCurrent();
}

function clearV2Preview() {
  v2PreviewDetails.textContent = '';
  v2PreviewDetails.classList.add('hidden');
  planIntent.classList.remove('hidden');
  planSummary.classList.remove('hidden');
  compileDiagnostics.classList.remove('hidden');
}

function resetPlanState() {
  latestPlan = null;
  latestPlanVersion = null;
  latestCompileResult = null;
  latestPreparedResult = null;
  setCompileDiagnostics('');
  setPreviewStatus('');
  clearV2Preview();
  updateApplyButtonState();
}

function resetInspectionState() {
  latestBlueprint = null;
  activeInspectionTabId = null;
  downloadButton.disabled = true;
  resetPlanState();
  updateSubmitButtonState();
}

function updateSubmitButtonState() {
  submitButton.disabled = !latestBlueprint || !promptInput.value.trim();
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const lastError = chrome.runtime?.lastError;
      if (lastError) {
        reject(new Error(lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function isMissingReceiverError(error) {
  const msg = error?.message || String(error || '');
  return (
    msg.includes('Could not establish connection') ||
    msg.includes('Receiving end does not exist')
  );
}

function isRestrictedUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^(chrome|chrome-extension|edge|about|view-source|devtools|moz-extension):/i.test(url) ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com');
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  if (!tab?.id) {
    throw new Error("No active webpage was found.");
  }
  return tab;
}

async function sendTabMessageWithInjection(tab, message) {
  if (isRestrictedUrl(tab.url)) {
    throw new Error("Transformer cannot run on browser-internal or restricted pages.");
  }

  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    if (!isMissingReceiverError(error)) {
      throw error;
    }
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: CONTENT_SCRIPT_FILES,
    });
  } catch (injectError) {
    const detail = injectError?.message || String(injectError);
    throw new Error(`Cannot access this page: ${detail}`);
  }

  return chrome.tabs.sendMessage(tab.id, message);
}

async function refreshAmbientTheme(tabId = null) {
  const glass = globalThis.TransformerPopupGlass;
  if (!glass) return;
  try {
    let targetTabId = tabId;
    if (targetTabId === null) {
      const tab = await getActiveTab();
      if (!tab || isRestrictedUrl(tab.url)) {
        glass.applyAmbientTheme(glass.DEFAULT_AMBIENT_THEME);
        return;
      }
      targetTabId = tab.id;
    }
    const response = await chrome.tabs.sendMessage(targetTabId, {
      type: MessageType.GET_AMBIENT_THEME,
    });
    if (response?.success && response.theme) {
      glass.applyAmbientTheme(response.theme);
    } else {
      glass.applyAmbientTheme(glass.DEFAULT_AMBIENT_THEME);
    }
  } catch (_) {
    glass.applyAmbientTheme(glass.DEFAULT_AMBIENT_THEME);
  }
}

async function refreshUndoStatus(tabId = null) {
  try {
    let targetTabId = tabId;
    if (targetTabId === null) {
      const tab = await getActiveTab();
      if (isRestrictedUrl(tab.url)) {
        updateUndoUI(false, 0);
        return;
      }
      targetTabId = tab.id;
    }

    const response = await chrome.tabs.sendMessage(targetTabId, {
      type: MessageType.GET_UNDO_STATUS,
    });
    if (response?.success) {
      updateUndoUI(response.canUndo, response.undoDepth, {
        topUndoVersion: response.topUndoVersion,
        topUndoRetryable: response.topUndoRetryable,
        topUndoMovable: response.topUndoMovable,
      });
    } else {
      updateUndoUI(false, 0);
    }
  } catch (_) {
    updateUndoUI(false, 0);
  }
}

async function checkApiKeyStatus() {
  try {
    const response = await sendRuntimeMessage({ type: MessageType.GET_API_KEY_STATUS });
    return response || { success: false, configured: false, valid: false };
  } catch (_) {
    return { success: false, configured: false, valid: false };
  }
}

async function updateApiKeyUI() {
  const status = await checkApiKeyStatus();
  if (status.success && status.configured) {
    apiKeyInput.value = '';
    apiKeyInput.placeholder = status.valid ? 'Key configured ✓' : 'Key configured (invalid)';
    setKeyStatus(status.valid ? 'API key is valid' : 'API key configured but validation failed', !status.valid);
  } else {
    apiKeyInput.value = '';
    apiKeyInput.placeholder = 'Enter your Gemini API key';
    setKeyStatus('No API key configured');
  }
}

function formatExecutionSummary(label, response) {
  const status = response?.status || (response?.success ? 'ok' : 'failed');
  const report = response?.report || {};
  const parts = [];
  if (Number.isInteger(response?.appliedCount)) parts.push(`${response.appliedCount} applied`);
  if (Number.isInteger(response?.noopCount) && response.noopCount > 0) parts.push(`${response.noopCount} unchanged`);
  if (Number.isInteger(response?.failedCount) && response.failedCount > 0) parts.push(`${response.failedCount} failed`);
  if (Number.isInteger(response?.restoredCount)) parts.push(`${response.restoredCount} restored`);
  if (Number.isInteger(response?.conflictCount) && response.conflictCount > 0) parts.push(`${response.conflictCount} conflict`);

  const detail = report.error?.message || response?.error || '';
  const base = parts.length > 0 ? `${label}: ${status} (${parts.join(', ')})` : `${label}: ${status}`;
  return detail ? `${base}. ${detail}` : `${base}.`;
}

function formatStructuralApplySummary(response) {
  const status = response?.status || (response?.success ? 'applied' : 'failed');
  const report = response?.report || {};
  const parts = [];
  if (Number.isInteger(response?.createdCount)) parts.push(`${response.createdCount} created`);
  if (Number.isInteger(response?.movedCount)) parts.push(`${response.movedCount} moved`);
  if (Number.isInteger(response?.skippedCount) && response.skippedCount > 0) parts.push(`${response.skippedCount} skipped`);
  if (Number.isInteger(response?.failedCount) && response.failedCount > 0) parts.push(`${response.failedCount} failed`);

  let prefix = `Structural apply: ${status}`;
  if (status === 'noop') prefix = 'Structural apply: noop (no DOM changes made)';
  else if (status === 'partial') prefix = 'Structural apply: partial (some changes applied before failure)';
  else if (status === 'rolled-back') prefix = 'Structural apply: rolled-back (changes were rolled back; transformation did not succeed)';

  const detail = response?.error || report.error?.message || '';
  const base = parts.length > 0 ? `${prefix} (${parts.join(', ')})` : prefix;
  return detail ? `${base}. ${detail}` : `${base}.`;
}

function formatMixedApplySummary(response) {
  const status = response?.status || (response?.success ? 'applied' : 'failed');
  const report = response?.report || {};
  const parts = [];
  if (Number.isInteger(response?.createdCount)) parts.push(`${response.createdCount} created`);
  if (Number.isInteger(response?.movedCount)) parts.push(`${response.movedCount} moved`);
  if (Number.isInteger(response?.visualCount)) parts.push(`${response.visualCount} visual`);
  if (Number.isInteger(response?.globalCount) && response.globalCount > 0) {
    parts.push(`${response.globalCount} global`);
  }
  if (Number.isInteger(response?.skippedCount) && response.skippedCount > 0) {
    parts.push(`${response.skippedCount} skipped`);
  }
  if (Number.isInteger(response?.failedCount) && response.failedCount > 0) {
    parts.push(`${response.failedCount} failed`);
  }

  let prefix = `Mixed apply: ${status}`;
  if (status === 'noop') prefix = 'Mixed apply: noop (no DOM changes made)';
  else if (status === 'partial') prefix = 'Mixed apply: partial (some changes applied before failure)';
  else if (status === 'rolled-back') prefix = 'Mixed apply: rolled-back (changes were rolled back; transformation did not succeed)';

  const detail = response?.error || report.error?.message || '';
  const base = parts.length > 0 ? `${prefix} (${parts.join(', ')})` : prefix;
  return detail ? `${base}. ${detail}` : `${base}.`;
}

function formatUndoSummary(response) {
  const isJournaledUndo =
    response?.report?.schemaVersion === 2 ||
    response?.report?.schemaVersion === 3 ||
    typeof response?.alreadyRestoredCount === 'number' ||
    typeof response?.retryable === 'boolean' ||
    typeof response?.movable === 'boolean';

  if (!isJournaledUndo) {
    return formatExecutionSummary('Undo', response);
  }

  const status = response?.status || (response?.success ? 'restored' : 'failed');
  const parts = [];
  if (Number.isInteger(response?.restoredCount)) parts.push(`${response.restoredCount} restored`);
  if (Number.isInteger(response?.alreadyRestoredCount) && response.alreadyRestoredCount > 0) {
    parts.push(`${response.alreadyRestoredCount} already restored`);
  }
  if (Number.isInteger(response?.conflictCount) && response.conflictCount > 0) {
    parts.push(`${response.conflictCount} conflict`);
  }
  if (Number.isInteger(response?.failedCount) && response.failedCount > 0) {
    parts.push(`${response.failedCount} failed`);
  }

  const notes = [];
  if (status === 'conflict' || status === 'partial' || status === 'failed' || response?.report?.hasResidualUndoRecord) {
    if (typeof response?.retryable === 'boolean') {
      notes.push(response.retryable ? 'retryable' : 'not retryable');
    }
    if (typeof response?.movable === 'boolean') {
      notes.push(response.movable ? 'movable' : 'not movable');
    }
  }

  const detail = response?.error || response?.report?.error?.message || '';
  const base = parts.length > 0 ? `Undo: ${status} (${parts.join(', ')})` : `Undo: ${status}`;
  const withNotes = notes.length > 0 ? `${base} [${notes.join(', ')}]` : base;
  return detail ? `${withNotes}. ${detail}` : `${withNotes}.`;
}

// Inspect Page
inspectButton.addEventListener("click", async () => {
  const gen = ++stateGeneration;
  inspectButton.textContent = "Inspecting...";
  inspectButton.disabled = true;
  submitButton.textContent = "Transform";
  submitButton.disabled = true;
  resetInspectionState();
  setStatus("Inspecting page...");

  try {
    const tab = await getActiveTab();
    const response = await sendTabMessageWithInjection(tab, {
      type: MessageType.INSPECT_PAGE,
    });

    if (gen !== stateGeneration) {
      return;
    }

    if (!response?.success) {
      throw new Error(response?.error || "The page inspection failed.");
    }

    latestBlueprint = response.data;
    activeInspectionTabId = tab.id;
    downloadButton.disabled = false;
    updateSubmitButtonState();
    setStatus(`Ready: ${latestBlueprint.limits.nodesKept} elements (epoch ${latestBlueprint.meta?.epoch ?? '?'}). Enter a prompt and click Transform.`);
    await refreshUndoStatus(tab.id);
    refreshAmbientTheme(tab.id);

  } catch (error) {
    if (gen !== stateGeneration) {
      return;
    }
    console.error("Transformer inspection error:", error);
    setStatus(`Inspection failed: ${error.message}`, true);
    await refreshUndoStatus();
  } finally {
    if (gen === stateGeneration) {
      inspectButton.textContent = "Inspect Page";
      inspectButton.disabled = false;
    }
  }
});

// Download Blueprint
downloadButton.addEventListener("click", () => {
  if (!latestBlueprint) {
    setStatus("Inspect a page first, then download its JSON.", true);
    downloadButton.disabled = true;
    return;
  }

  try {
    const blob = new Blob([JSON.stringify(latestBlueprint, null, 2)], {
      type: "application/json"
    });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const host = latestBlueprint.meta.host || "page";
    const filename = `transformer-${host}-blueprint.json`;
    link.href = downloadUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    setStatus(`Download started: ${filename}`);
  } catch (error) {
    console.error("Transformer download error:", error);
    setStatus(`Download failed: ${error.message}`, true);
  }
});

// Generate Plan -> Compile (V1) or Prepare (V2) -> Preview
submitButton.addEventListener("click", async () => {
  const prompt = promptInput.value.trim();
  if (!prompt || !latestBlueprint) {
    setStatus("Inspect a page and enter a prompt first.", true);
    return;
  }

  const gen = ++stateGeneration;
  const blueprintSnapshot = latestBlueprint;
  const requestedVersion = selectedPlanVersion;
  resetPlanState();

  submitButton.textContent = "Generating...";
  submitButton.disabled = true;
  inspectButton.disabled = true;
  setStatus(
    requestedVersion === PLAN_MODE_MIXED
      ? "Generating mixed transformation plan..."
      : requestedVersion === PLAN_VERSION_V2
        ? "Generating structural transformation plan..."
        : "Generating transformation plan..."
  );

  try {
    const generatePayload = requestedVersion === PLAN_MODE_MIXED
      ? { blueprint: blueprintSnapshot, prompt, planVersion: PLAN_VERSION_V2, plannerMode: PLAN_MODE_MIXED }
      : requestedVersion === PLAN_VERSION_V2
        ? { blueprint: blueprintSnapshot, prompt, planVersion: PLAN_VERSION_V2 }
        : { blueprint: blueprintSnapshot, prompt };

    const generateResponse = await sendRuntimeMessage({
      type: MessageType.GENERATE_PLAN,
      payload: generatePayload,
    });

    if (!isRequestCurrent(gen, blueprintSnapshot, requestedVersion)) {
      return;
    }

    if (!generateResponse?.success) {
      throw new Error(generateResponse?.error || 'Plan generation failed');
    }

    latestPlan = generateResponse.plan;
    latestPlanVersion = requestedVersion;

    if (requestedVersion === PLAN_MODE_MIXED) {
      submitButton.textContent = "Preparing...";
      setStatus("Preparing mixed plan...");

      const prepareResponse = await sendRuntimeMessage({
        type: MessageType.PREPARE_MIXED_PLAN,
        payload: { plan: latestPlan, blueprint: blueprintSnapshot },
      });

      if (!isRequestCurrent(gen, blueprintSnapshot, requestedVersion)) {
        return;
      }

      if (!prepareResponse) {
        throw new Error('No response received from mixed preparation');
      }

      latestPreparedResult = prepareResponse.preparedResult || null;
      if (!prepareResponse.success && !latestPreparedResult) {
        throw new Error(prepareResponse.error || 'Mixed plan preparation failed');
      }

      showMixedPreview();
      return;
    }

    if (requestedVersion === PLAN_VERSION_V2) {
      submitButton.textContent = "Preparing...";
      setStatus("Preparing structural plan...");

      const prepareResponse = await sendRuntimeMessage({
        type: MessageType.PREPARE_STRUCTURAL_PLAN,
        payload: { plan: latestPlan, blueprint: blueprintSnapshot },
      });

      if (!isRequestCurrent(gen, blueprintSnapshot, requestedVersion)) {
        return;
      }

      if (!prepareResponse) {
        throw new Error('No response received from structural preparation');
      }

      latestPreparedResult = prepareResponse.preparedResult || null;
      if (!prepareResponse.success && !latestPreparedResult) {
        throw new Error(prepareResponse.error || 'Structural plan preparation failed');
      }

      showStructuralPreview();
      return;
    }

    submitButton.textContent = "Compiling...";
    setStatus("Compiling transformation plan...");

    const compileResponse = await sendRuntimeMessage({
      type: MessageType.COMPILE_PLAN,
      payload: { plan: latestPlan, blueprint: blueprintSnapshot },
    });

    if (!isRequestCurrent(gen, blueprintSnapshot, requestedVersion)) {
      return;
    }

    if (!compileResponse) {
      throw new Error('No response received from compiler');
    }

    latestCompileResult = compileResponse.compileResult || null;
    if (!compileResponse.success && !latestCompileResult) {
      throw new Error(compileResponse.error || 'Plan compilation failed');
    }

    showPlanPreview();

  } catch (error) {
    if (!isRequestCurrent(gen, blueprintSnapshot, requestedVersion)) {
      return;
    }
    resetPlanState();
    console.error("Plan generation/compilation error:", error);
    setStatus(`Failed: ${error.message}`, true);
  } finally {
    if (gen === stateGeneration) {
      submitButton.textContent = "Transform";
      updateSubmitButtonState();
      inspectButton.disabled = false;
    }
  }
});

// Settings Navigation
settingsButton.addEventListener("click", () => {
  showSection(settingsSection);
  updateApiKeyUI();
});

backButton.addEventListener("click", () => {
  showSection(mainSection);
  refreshUndoStatus();
});

// Save API Key
saveKeyButton.addEventListener("click", async () => {
  const key = apiKeyInput.value.trim();
  if (!key) {
    setKeyStatus("Please enter an API key", true);
    return;
  }

  saveKeyButton.textContent = "Validating...";
  saveKeyButton.disabled = true;
  setKeyStatus("Validating key...");

  try {
    const response = await sendRuntimeMessage({
      type: MessageType.SET_API_KEY,
      payload: { apiKey: key },
    });

    if (!response?.success) {
      throw new Error(response?.error || 'Failed to save key');
    }

    setKeyStatus("API key saved and validated ✓");
    saveKeyButton.textContent = "Save Key";
    saveKeyButton.disabled = false;
    apiKeyInput.value = '';
    updateApiKeyUI();

  } catch (error) {
    console.error("Save key error:", error);
    setKeyStatus(`Failed: ${error.message}`, true);
    saveKeyButton.textContent = "Save Key";
    saveKeyButton.disabled = false;
  }
});

// Clear API Key
clearKeyButton.addEventListener("click", async () => {
  try {
    await chrome.storage.local.remove('geminiApiKey');
    await sendRuntimeMessage({ type: MessageType.CLEAR_API_KEY });
    setKeyStatus("API key cleared");
    updateApiKeyUI();
  } catch (error) {
    setKeyStatus(`Failed: ${error.message}`, true);
  }
});

// Plan & CompileResult Preview (textContent only; no innerHTML)
function showPlanPreview() {
  if (!latestPlan) return;
  clearV2Preview();

  planIntent.textContent = `Intent: ${latestPlan.intent}`;

  const compiled = latestCompileResult;
  const instrCount = compiled?.instructions?.length ?? 0;
  const globalVars = compiled?.global?.cssVariables
    ? Object.keys(compiled.global.cssVariables).length
    : 0;
  const colorScheme = compiled?.global?.colorScheme || '';
  const diagnostics = Array.isArray(compiled?.diagnostics) ? compiled.diagnostics : [];
  const errors = diagnostics.filter((d) => d.level === 'error');
  const warnings = diagnostics.filter((d) => d.level === 'warning');

  const summaryParts = [`${instrCount} compiled instruction${instrCount === 1 ? '' : 's'}`];
  if (globalVars > 0) summaryParts.push(`${globalVars} CSS variable${globalVars === 1 ? '' : 's'}`);
  if (colorScheme) summaryParts.push(`colorScheme: ${colorScheme}`);
  planSummary.textContent = summaryParts.join(', ');

  if (errors.length > 0) {
    const preview = errors.slice(0, 3).map((d) => d.message).join('; ');
    setCompileDiagnostics(`Compilation failed (${errors.length} error${errors.length === 1 ? '' : 's'}): ${preview}`, true);
  } else if (warnings.length > 0) {
    const preview = warnings.slice(0, 3).map((d) => d.message).join('; ');
    setCompileDiagnostics(`Compiled with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}: ${preview}`, false);
  } else if (compiled?.success) {
    setCompileDiagnostics('Compiled cleanly and ready to apply.', false);
  } else {
    setCompileDiagnostics('Compilation failed. Cannot apply plan.', true);
  }

  setPreviewStatus('');
  planJson.textContent = JSON.stringify({ plan: latestPlan, compileResult: compiled }, null, 2);

  updateApplyButtonState();
  showSection(planPreviewSection);
}

function createPreviewBlock(title, extraClass = '') {
  const block = document.createElement('div');
  block.className = extraClass ? `v2-preview-block ${extraClass}` : 'v2-preview-block';
  const heading = document.createElement('h4');
  heading.className = 'v2-preview-title';
  heading.textContent = title;
  block.appendChild(heading);
  return block;
}

function formatPlannedOpDescription(op, allowMixedOps = false) {
  const id = typeof op?.operationId === 'string' && op.operationId ? op.operationId : '?';
  const details = [];
  if (typeof op?.role === 'string' && op.role) details.push(`role: ${op.role}`);
  if (Array.isArray(op?.styleKeys) && op.styleKeys.length > 0) {
    details.push(`${op.styleKeys.length} style key${op.styleKeys.length === 1 ? '' : 's'}`);
  }
  if (Array.isArray(op?.attrKeys) && op.attrKeys.length > 0) {
    details.push(`${op.attrKeys.length} attr key${op.attrKeys.length === 1 ? '' : 's'}`);
  }
  const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';

  if (op?.op === 'createContainer') {
    const tag = typeof op.tag === 'string' ? op.tag : 'container';
    const cid = typeof op.containerId === 'string' ? op.containerId : '?';
    const anchor = typeof op.anchor === 'string' ? op.anchor : '?';
    return {
      text: `${id}: Create <${tag}> container ${cid} before ${anchor}${suffix}`,
      unsupported: false,
    };
  }
  if (op?.op === 'group') {
    const tag = typeof op.tag === 'string' ? op.tag : 'container';
    const cid = typeof op.containerId === 'string' ? op.containerId : '?';
    const targets = Array.isArray(op.targets) && op.targets.length > 0 ? op.targets.join(', ') : '(none)';
    const anchor = typeof op.anchor === 'string' ? op.anchor : '?';
    return {
      text: `${id}: Group ${targets} inside new <${tag}> container ${cid} before ${anchor}${suffix}`,
      unsupported: false,
    };
  }
  if (allowMixedOps && op?.op === 'style') {
    const target = typeof op.targetId === 'string' ? op.targetId : '?';
    return {
      text: `${id}: Style ${target}${suffix}`,
      unsupported: false,
    };
  }
  if (allowMixedOps && (op?.op === 'addClass' || op?.op === 'removeClass')) {
    const target = typeof op.targetId === 'string' ? op.targetId : '?';
    const cls = typeof op.class === 'string' ? op.class : '?';
    const verb = op.op === 'addClass' ? 'Add class' : 'Remove class';
    return {
      text: `${id}: ${verb} "${cls}" on ${target}`,
      unsupported: false,
    };
  }
  if (allowMixedOps && (op?.op === 'setAttr' || op?.op === 'removeAttr')) {
    const target = typeof op.targetId === 'string' ? op.targetId : '?';
    const verb = op.op === 'setAttr' ? 'Set attributes' : 'Remove attributes';
    return {
      text: `${id}: ${verb} on ${target}${suffix}`,
      unsupported: false,
    };
  }
  const opName = typeof op?.op === 'string' ? op.op : 'unknown';
  return {
    text: `${id}: Unsupported operation "${opName}"${typeof op?.targetId === 'string' ? ` targeting ${op.targetId}` : ''}`,
    unsupported: true,
  };
}

function getOrderedPlannedOperations(prepared) {
  const originalOps = Array.isArray(prepared?.originalOperations) ? prepared.originalOperations : [];
  const orderedIds = Array.isArray(prepared?.orderedOperationIds) ? prepared.orderedOperationIds : [];
  const byId = new Map();
  for (const op of originalOps) {
    if (op && typeof op.operationId === 'string') {
      byId.set(op.operationId, op);
    }
  }
  const ordered = [];
  const seen = new Set();
  for (const id of orderedIds) {
    if (byId.has(id) && !seen.has(id)) {
      ordered.push(byId.get(id));
      seen.add(id);
    }
  }
  for (const op of originalOps) {
    if (!seen.has(op?.operationId)) {
      ordered.push(op);
    }
  }
  return ordered;
}

// Structured V2 preview (createElement + textContent only; no innerHTML)
function showStructuralPreview() {
  if (!latestPlan) return;
  const prepared = latestPreparedResult;

  // Hide V1 summary lines so the four V2 sections stand cleanly without duplication.
  planIntent.classList.add('hidden');
  planSummary.classList.add('hidden');
  compileDiagnostics.classList.add('hidden');
  v2PreviewDetails.textContent = '';
  v2PreviewDetails.classList.remove('hidden');

  // A. Planned Changes
  const plannedBlock = createPreviewBlock('A. Planned Changes');
  const intentEl = document.createElement('p');
  intentEl.className = 'v2-preview-text';
  intentEl.textContent = `Intent: ${latestPlan.intent}`;
  plannedBlock.appendChild(intentEl);

  const orderedOps = getOrderedPlannedOperations(prepared);
  if (orderedOps.length === 0) {
    const emptyEl = document.createElement('p');
    emptyEl.className = 'v2-preview-text';
    emptyEl.textContent = 'No structural operations.';
    plannedBlock.appendChild(emptyEl);
  } else {
    const opList = document.createElement('ul');
    opList.className = 'v2-preview-list';
    for (const op of orderedOps) {
      const desc = formatPlannedOpDescription(op);
      const li = document.createElement('li');
      li.textContent = desc.text;
      if (desc.unsupported) li.className = 'v2-unsupported';
      opList.appendChild(li);
    }
    plannedBlock.appendChild(opList);
  }
  v2PreviewDetails.appendChild(plannedBlock);

  // B. Execution Steps
  const stepsBlock = createPreviewBlock('B. Execution Steps');
  const lowered = Array.isArray(prepared?.loweredInstructions) ? prepared.loweredInstructions : [];
  if (prepared?.executable !== true) {
    const blockedEl = document.createElement('p');
    blockedEl.className = 'v2-preview-text v2-diag-error';
    blockedEl.textContent = 'Not executable: 0 runtime steps will execute.';
    stepsBlock.appendChild(blockedEl);
  } else if (lowered.length === 0) {
    const emptyStepsEl = document.createElement('p');
    emptyStepsEl.className = 'v2-preview-text';
    emptyStepsEl.textContent = '0 runtime steps will execute.';
    stepsBlock.appendChild(emptyStepsEl);
  } else {
    const stepList = document.createElement('ul');
    stepList.className = 'v2-preview-list';
    for (const step of lowered) {
      const li = document.createElement('li');
      if (step?.type === 'createContainer') {
        const tag = typeof step.tag === 'string' ? step.tag : 'container';
        const cid = typeof step.containerId === 'string' ? step.containerId : '?';
        const anchor = typeof step.anchor === 'string' ? step.anchor : '?';
        li.textContent = `Create container: <${tag}> ${cid} before ${anchor}`;
      } else if (step?.type === 'move') {
        const target = typeof step.targetId === 'string' ? step.targetId : '?';
        const parentCid = typeof step.parentContainerId === 'string' ? step.parentContainerId : '?';
        const pos = Number.isInteger(step.moveIndex) ? ` (step ${step.moveIndex + 1})` : '';
        li.textContent = `Move target: ${target} into ${parentCid}${pos}`;
      } else {
        li.textContent = `${typeof step?.type === 'string' ? step.type : 'step'}: ${typeof step?.id === 'string' ? step.id : '?'}`;
      }
      stepList.appendChild(li);
    }
    stepsBlock.appendChild(stepList);
  }
  v2PreviewDetails.appendChild(stepsBlock);

  // C. Diagnostics
  const diagBlock = createPreviewBlock('C. Diagnostics');
  const diagnostics = Array.isArray(prepared?.diagnostics) ? prepared.diagnostics : [];
  if (diagnostics.length === 0) {
    const noneEl = document.createElement('p');
    noneEl.className = 'v2-preview-text';
    noneEl.textContent = 'No warnings or errors reported.';
    diagBlock.appendChild(noneEl);
  } else {
    const diagList = document.createElement('ul');
    diagList.className = 'v2-preview-list';
    for (const d of diagnostics) {
      const li = document.createElement('li');
      const level = typeof d?.level === 'string' ? d.level : 'info';
      const code = typeof d?.code === 'string' && d.code ? d.code : 'UNKNOWN';
      const message = typeof d?.message === 'string' ? d.message : '';
      li.textContent = `[${level.toUpperCase()}] ${code}: ${message}`;
      if (level === 'error') li.className = 'v2-diag-error';
      else if (level === 'warning') li.className = 'v2-diag-warning';
      diagList.appendChild(li);
    }
    diagBlock.appendChild(diagList);
  }
  v2PreviewDetails.appendChild(diagBlock);

  // D. Live Preflight
  if (prepared?.requiresLivePreflight !== false) {
    const preflightBlock = createPreviewBlock('D. Live Preflight', 'v2-preflight-notice');
    const noticeEl = document.createElement('p');
    noticeEl.className = 'v2-preview-text';
    noticeEl.textContent = LIVE_PREFLIGHT_NOTICE;
    preflightBlock.appendChild(noticeEl);
    v2PreviewDetails.appendChild(preflightBlock);
  }

  setPreviewStatus('');
  planJson.textContent = formatJsonForPreview({ plan: latestPlan, preparedResult: prepared });

  updateApplyButtonState();
  showSection(planPreviewSection);
}

// Structured V3 mixed preview (createElement + textContent only; no innerHTML)
function showMixedPreview() {
  if (!latestPlan) return;
  const prepared = latestPreparedResult;

  planIntent.classList.add('hidden');
  planSummary.classList.add('hidden');
  compileDiagnostics.classList.add('hidden');
  v2PreviewDetails.textContent = '';
  v2PreviewDetails.classList.remove('hidden');

  // A. Planned Changes (Global + DAG operations)
  const plannedBlock = createPreviewBlock('A. Planned Changes');
  const intentEl = document.createElement('p');
  intentEl.className = 'v2-preview-text';
  intentEl.textContent = `Intent: ${latestPlan.intent}`;
  plannedBlock.appendChild(intentEl);

  const gc = prepared?.globalConfig;
  if (gc && (gc.colorScheme || (Array.isArray(gc.cssVariableKeys) && gc.cssVariableKeys.length > 0))) {
    const globalParts = [];
    if (gc.colorScheme) globalParts.push(`colorScheme: ${gc.colorScheme}`);
    if (Array.isArray(gc.cssVariableKeys) && gc.cssVariableKeys.length > 0) {
      globalParts.push(`${gc.cssVariableKeys.length} CSS variable${gc.cssVariableKeys.length === 1 ? '' : 's'}`);
    }
    const globalEl = document.createElement('p');
    globalEl.className = 'v2-preview-text';
    globalEl.textContent = `Global theme: ${globalParts.join(', ')}`;
    plannedBlock.appendChild(globalEl);
  }

  const orderedOps = getOrderedPlannedOperations(prepared);
  if (orderedOps.length === 0) {
    const emptyEl = document.createElement('p');
    emptyEl.className = 'v2-preview-text';
    emptyEl.textContent = 'No operations.';
    plannedBlock.appendChild(emptyEl);
  } else {
    const opList = document.createElement('ul');
    opList.className = 'v2-preview-list';
    for (const op of orderedOps) {
      const desc = formatPlannedOpDescription(op, true);
      const li = document.createElement('li');
      li.textContent = desc.text;
      if (desc.unsupported) li.className = 'v2-unsupported';
      opList.appendChild(li);
    }
    plannedBlock.appendChild(opList);
  }
  v2PreviewDetails.appendChild(plannedBlock);

  // B. Execution Steps (complete global, structural, visual, class, and attribute preview)
  const stepsBlock = createPreviewBlock('B. Execution Steps');
  const steps = Array.isArray(prepared?.executionSteps) ? prepared.executionSteps : [];
  if (prepared?.executable !== true) {
    const blockedEl = document.createElement('p');
    blockedEl.className = 'v2-preview-text v2-diag-error';
    blockedEl.textContent = 'Not executable: 0 runtime steps will execute.';
    stepsBlock.appendChild(blockedEl);
  } else if (steps.length === 0) {
    const emptyStepsEl = document.createElement('p');
    emptyStepsEl.className = 'v2-preview-text';
    emptyStepsEl.textContent = '0 runtime steps will execute.';
    stepsBlock.appendChild(emptyStepsEl);
  } else {
    const stepList = document.createElement('ul');
    stepList.className = 'v2-preview-list';
    for (const step of steps) {
      const li = document.createElement('li');
      const kind = typeof step?.kind === 'string' ? step.kind : 'step';
      if (kind === 'global.colorScheme') {
        li.textContent = `Global color scheme: ${step.colorScheme || '?'}`;
      } else if (kind === 'global.cssVariable') {
        li.textContent = `Global CSS variable: ${step.variable || '?'}`;
      } else if (kind === 'createContainer') {
        li.textContent = `Create container: <${step.tag || 'container'}> ${step.containerId || '?'} before ${step.anchor || '?'}`;
      } else if (kind === 'move') {
        const pos = Number.isInteger(step.moveIndex) ? ` (step ${step.moveIndex + 1})` : '';
        li.textContent = `Move target: ${step.targetId || '?'} into ${step.parentContainerId || '?'}${pos}`;
      } else if (kind === 'style') {
        const count = Array.isArray(step.styleKeys) ? step.styleKeys.length : 0;
        li.textContent = `Style ${step.targetId || '?'} (${count} propert${count === 1 ? 'y' : 'ies'})`;
      } else if (kind === 'addClass' || kind === 'removeClass') {
        li.textContent = `${kind === 'addClass' ? 'Add' : 'Remove'} class "${step.class || '?'}" on ${step.targetId || '?'}`;
      } else if (kind === 'setAttr' || kind === 'removeAttr') {
        const count = Array.isArray(step.attrKeys) ? step.attrKeys.length : 0;
        li.textContent = `${kind === 'setAttr' ? 'Set' : 'Remove'} ${count} attr${count === 1 ? '' : 's'} on ${step.targetId || '?'}`;
      } else {
        li.textContent = `${kind}: ${step.operationId || step.id || '?'}`;
      }
      stepList.appendChild(li);
    }
    stepsBlock.appendChild(stepList);
  }
  v2PreviewDetails.appendChild(stepsBlock);

  // C. Diagnostics
  const diagBlock = createPreviewBlock('C. Diagnostics');
  const diagnostics = Array.isArray(prepared?.diagnostics) ? prepared.diagnostics : [];
  if (diagnostics.length === 0) {
    const noneEl = document.createElement('p');
    noneEl.className = 'v2-preview-text';
    noneEl.textContent = 'No warnings or errors reported.';
    diagBlock.appendChild(noneEl);
  } else {
    const diagList = document.createElement('ul');
    diagList.className = 'v2-preview-list';
    for (const d of diagnostics) {
      const li = document.createElement('li');
      const level = typeof d?.level === 'string' ? d.level : 'info';
      const code = typeof d?.code === 'string' && d.code ? d.code : 'UNKNOWN';
      const message = typeof d?.message === 'string' ? d.message : '';
      li.textContent = `[${level.toUpperCase()}] ${code}: ${message}`;
      if (level === 'error') li.className = 'v2-diag-error';
      else if (level === 'warning') li.className = 'v2-diag-warning';
      diagList.appendChild(li);
    }
    diagBlock.appendChild(diagList);
  }
  v2PreviewDetails.appendChild(diagBlock);

  // D. Live Preflight
  if (prepared?.requiresLivePreflight !== false) {
    const preflightBlock = createPreviewBlock('D. Live Preflight', 'v2-preflight-notice');
    const noticeEl = document.createElement('p');
    noticeEl.className = 'v2-preview-text';
    noticeEl.textContent = LIVE_PREFLIGHT_NOTICE;
    preflightBlock.appendChild(noticeEl);
    v2PreviewDetails.appendChild(preflightBlock);
  }

  setPreviewStatus('');
  planJson.textContent = formatJsonForPreview({ plan: latestPlan, preparedResult: prepared });

  updateApplyButtonState();
  showSection(planPreviewSection);
}

cancelPlanButton.addEventListener("click", () => {
  stateGeneration++;
  resetPlanState();
  showSection(mainSection);
  updateSubmitButtonState();
  refreshUndoStatus();
});

// Apply Compiled V1 Plan or V2 Structural Plan
applyPlanButton.addEventListener("click", async () => {
  if (!isActivePlanCurrent()) {
    updateApplyButtonState();
    setPreviewStatus(
      latestPlanVersion === PLAN_MODE_MIXED
        ? 'Prepared mixed plan is missing, invalid, or stale. Inspect and generate again.'
        : latestPlanVersion === PLAN_VERSION_V2
          ? 'Prepared structural plan is missing, invalid, or stale. Inspect and generate again.'
          : 'Compiled plan is missing, invalid, or stale. Inspect and generate again.',
      true
    );
    return;
  }

  const applyGen = stateGeneration;
  const applyBlueprint = latestBlueprint;
  const applyVersion = latestPlanVersion;
  const applyPlan = latestPlan;
  const applyCompileResult = latestCompileResult;

  applyPlanButton.disabled = true;
  cancelPlanButton.disabled = true;
  applyPlanButton.textContent = "Applying...";
  setPreviewStatus("Applying transformation...");

  try {
    const tab = await getActiveTab();
    if (activeInspectionTabId !== null && tab.id !== activeInspectionTabId) {
      throw new Error("Active tab changed since inspection. Inspect this page again.");
    }

    if (applyVersion === PLAN_MODE_MIXED) {
      // Send original plan only (never lowered/preview executionSteps).
      const response = await sendTabMessageWithInjection(tab, {
        type: MessageType.APPLY_MIXED_PLAN,
        payload: {
          plan: applyPlan,
          expectedEpoch: applyBlueprint.meta?.epoch,
          expectedHost: applyBlueprint.meta?.host,
        },
      });

      if (!response) {
        throw new Error("No response received from page script.");
      }

      if (typeof response.canUndo === 'boolean') {
        updateUndoUI(response.canUndo, response.undoDepth, {
          topUndoVersion: response.topUndoVersion,
          topUndoRetryable: response.topUndoRetryable,
          topUndoMovable: response.topUndoMovable,
        });
      }

      await refreshUndoStatus(tab.id);

      if (!isRequestCurrent(applyGen, applyBlueprint, applyVersion)) {
        return;
      }

      const status = response.status || (response.success ? 'applied' : 'failed');
      const message = formatMixedApplySummary(response);

      if (status === 'applied' || status === 'noop') {
        stateGeneration++;
        resetPlanState();
        setStatus(message, false);
        showSection(mainSection);
        updateSubmitButtonState();
      } else if (status === 'partial' || status === 'rolled-back') {
        stateGeneration++;
        resetPlanState();
        setStatus(message, true);
        showSection(mainSection);
        updateSubmitButtonState();
      } else {
        setPreviewStatus(message, true);
        setStatus(message, true);
        const staleCode = response.report?.error?.code || response.code;
        if (staleCode === 'STALE_INSPECTION' || staleCode === 'HOST_MISMATCH' || staleCode === 'MISSING_REGISTRY') {
          latestPreparedResult = null;
        }
      }
      return;
    }

    if (applyVersion === PLAN_VERSION_V2) {
      const response = await sendTabMessageWithInjection(tab, {
        type: MessageType.APPLY_STRUCTURAL_PLAN,
        payload: {
          plan: applyPlan,
          expectedEpoch: applyBlueprint.meta?.epoch,
          expectedHost: applyBlueprint.meta?.host,
        },
      });

      if (!response) {
        throw new Error("No response received from page script.");
      }

      if (typeof response.canUndo === 'boolean') {
        updateUndoUI(response.canUndo, response.undoDepth, {
          topUndoVersion: response.topUndoVersion,
          topUndoRetryable: response.topUndoRetryable,
          topUndoMovable: response.topUndoMovable,
        });
      }

      await refreshUndoStatus(tab.id);

      if (!isRequestCurrent(applyGen, applyBlueprint, applyVersion)) {
        return;
      }

      const status = response.status || (response.success ? 'applied' : 'failed');
      const message = formatStructuralApplySummary(response);

      if (status === 'applied' || status === 'noop') {
        stateGeneration++;
        resetPlanState();
        setStatus(message, false);
        showSection(mainSection);
        updateSubmitButtonState();
      } else if (status === 'partial' || status === 'rolled-back') {
        stateGeneration++;
        resetPlanState();
        setStatus(message, true);
        showSection(mainSection);
        updateSubmitButtonState();
      } else {
        setPreviewStatus(message, true);
        setStatus(message, true);
        const staleCode = response.report?.error?.code || response.code;
        if (staleCode === 'STALE_INSPECTION' || staleCode === 'HOST_MISMATCH' || staleCode === 'MISSING_REGISTRY') {
          latestPreparedResult = null;
        }
      }
      return;
    }

    const response = await sendTabMessageWithInjection(tab, {
      type: MessageType.APPLY_PLAN,
      payload: { compileResult: applyCompileResult },
    });

    if (!response) {
      throw new Error("No response received from page script.");
    }

    if (typeof response.canUndo === 'boolean') {
      updateUndoUI(response.canUndo, response.undoDepth, {
        topUndoVersion: response.topUndoVersion,
        topUndoRetryable: response.topUndoRetryable,
        topUndoMovable: response.topUndoMovable,
      });
    }

    await refreshUndoStatus(tab.id);

    if (!isRequestCurrent(applyGen, applyBlueprint, applyVersion)) {
      return;
    }

    const message = formatExecutionSummary('Apply', response);
    const isError = response.status === 'failed' || response.status === 'partial' || !response.success;

    if (response.status === 'applied' || response.status === 'noop' || response.status === 'partial') {
      stateGeneration++;
      resetPlanState();
      setStatus(message, isError);
      showSection(mainSection);
      updateSubmitButtonState();
    } else {
      setPreviewStatus(message, true);
      setStatus(message, true);
      const staleCode = response.report?.error?.code || response.code;
      if (staleCode === 'STALE_INSPECTION' || staleCode === 'HOST_MISMATCH' || staleCode === 'MISSING_REGISTRY') {
        latestCompileResult = null;
      }
    }
  } catch (error) {
    console.error("Transformer apply error:", error);
    if (!isRequestCurrent(applyGen, applyBlueprint, applyVersion)) {
      return;
    }
    const errMsg = `Apply failed: ${error.message}`;
    setPreviewStatus(errMsg, true);
    setStatus(errMsg, true);
  } finally {
    applyPlanButton.textContent = "Apply Plan";
    cancelPlanButton.disabled = false;
    updateApplyButtonState();
  }
});

// Undo Last Transformation
undoButton.addEventListener("click", async () => {
  if (!canUndo) {
    return;
  }

  undoButton.disabled = true;
  undoButton.textContent = "Undoing...";
  setStatus("Undoing last transformation...");

  try {
    const tab = await getActiveTab();
    if (isRestrictedUrl(tab.url)) {
      throw new Error("Transformer cannot run on browser-internal or restricted pages.");
    }

    const response = await chrome.tabs.sendMessage(tab.id, {
      type: MessageType.UNDO_LAST,
    });

    if (!response) {
      throw new Error("No response received from page script.");
    }

    if (typeof response.canUndo === 'boolean') {
      updateUndoUI(response.canUndo, response.undoDepth, {
        topUndoVersion: response.topUndoVersion,
        topUndoRetryable: response.topUndoRetryable,
        topUndoMovable: response.topUndoMovable,
      });
    }

    const message = formatUndoSummary(response);
    const isError = !response.success || response.status === 'conflict' || response.status === 'partial' || response.status === 'failed';
    setStatus(message, isError);
    await refreshUndoStatus(tab.id);
  } catch (error) {
    console.error("Transformer undo error:", error);
    setStatus(`Undo failed: ${error.message}`, true);
    await refreshUndoStatus();
  } finally {
    updateUndoUI(canUndo, undoDepth, {
      topUndoVersion,
      topUndoRetryable,
      topUndoMovable,
    });
  }
});

// Mode selector handling
planModeSelect.addEventListener("change", () => {
  selectedPlanVersion =
    planModeSelect.value === PLAN_MODE_MIXED
      ? PLAN_MODE_MIXED
      : planModeSelect.value === PLAN_VERSION_V2
        ? PLAN_VERSION_V2
        : PLAN_VERSION_V1;
  stateGeneration++;
  resetPlanState();
  submitButton.textContent = "Transform";
  inspectButton.disabled = false;
  promptInput.placeholder =
    selectedPlanVersion === PLAN_MODE_MIXED
      ? "e.g., reorganize into modern card grid with dark theme"
      : selectedPlanVersion === PLAN_VERSION_V2
        ? "e.g., group related cards into a section container"
        : "e.g., modern dark dashboard with sidebar";
  if (!planPreviewSection.classList.contains('hidden')) {
    showSection(mainSection);
  }
  updateSubmitButtonState();
  if (latestBlueprint) {
    setStatus(
      selectedPlanVersion === PLAN_MODE_MIXED
        ? "Mixed (V3) mode selected. Enter a prompt and click Transform."
        : selectedPlanVersion === PLAN_VERSION_V2
          ? "Structural (V2) mode selected. Enter a prompt and click Transform."
          : "Visual (V1) mode selected. Enter a prompt and click Transform."
    );
  }
});

// Prompt input handling
promptInput.addEventListener("input", () => {
  updateSubmitButtonState();
});

// Initialize
async function init() {
  const glass = globalThis.TransformerPopupGlass;
  if (glass) {
    glass.applyAmbientTheme(glass.DEFAULT_AMBIENT_THEME);
    glassController = glass.createCursorLightController();
  }
  await updateApiKeyUI();
  updateSubmitButtonState();
  await refreshUndoStatus();
  refreshAmbientTheme();
  showSection(mainSection);
}

init();
