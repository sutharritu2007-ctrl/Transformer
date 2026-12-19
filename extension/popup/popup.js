// src/popup/popup.js
//
// Popup UI for Transformer.
// Handles: page inspection, API key management, plan generation, preview, and download.

const MessageType = {
  INSPECT_PAGE: 'INSPECT_PAGE',
  GENERATE_PLAN: 'GENERATE_PLAN',
  SET_API_KEY: 'SET_API_KEY',
  GET_API_KEY_STATUS: 'GET_API_KEY_STATUS',
};

// DOM Elements
const inspectButton = document.getElementById("inspect");
const downloadButton = document.getElementById("download");
const submitButton = document.getElementById("submit");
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
const planJson = document.getElementById("plan-json");

const mainSection = document.getElementById("main-section");
const settingsSection = document.getElementById("settings-section");
const planPreviewSection = document.getElementById("plan-preview-section");

let latestBlueprint = null;
let latestPlan = null;

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.style.color = isError ? '#991b1b' : '#231942';
}

function setKeyStatus(message, isError = false) {
  keyStatus.textContent = message;
  keyStatus.className = 'status ' + (isError ? 'error' : 'success');
}

function showSection(section) {
  [mainSection, settingsSection, planPreviewSection].forEach(s => s.classList.add('hidden'));
  section.classList.remove('hidden');
}

function updateSubmitButtonState() {
  submitButton.disabled = !latestBlueprint || !promptInput.value.trim();
}

function updateTransformUI(ready) {
  submitButton.textContent = ready ? 'Transform' : 'Transform';
  submitButton.disabled = !ready;
}

async function checkApiKeyStatus() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: MessageType.GET_API_KEY_STATUS },
      (response) => resolve(response || { success: false, configured: false, valid: false })
    );
  });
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

// Inspect Page
inspectButton.addEventListener("click", async () => {
  inspectButton.textContent = "Inspecting...";
  inspectButton.disabled = true;
  downloadButton.disabled = true;
  submitButton.disabled = true;
  latestBlueprint = null;
  latestPlan = null;
  setStatus("Inspecting page...");

  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true
    });
    if (!tab?.id) {
      throw new Error("No active webpage was found.");
    }

    // Ensure content scripts are injected
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content/inspector.bundle.js", "content/content.js"]
    });

    const response = await chrome.tabs.sendMessage(tab.id, {
      type: MessageType.INSPECT_PAGE
    });

    if (!response?.success) {
      throw new Error(response?.error || "The page inspection failed.");
    }

    latestBlueprint = response.data;
    downloadButton.disabled = false;
    updateSubmitButtonState();
    setStatus(`Ready: ${latestBlueprint.limits.nodesKept} elements. Enter a prompt and click Transform.`);

  } catch (error) {
    console.error("Transformer inspection error:", error);
    setStatus(`Inspection failed: ${error.message}`, true);
  } finally {
    inspectButton.textContent = "Inspect Page";
    inspectButton.disabled = false;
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

// Generate Plan
submitButton.addEventListener("click", async () => {
  const prompt = promptInput.value.trim();
  if (!prompt || !latestBlueprint) {
    setStatus("Inspect a page and enter a prompt first.", true);
    return;
  }

  submitButton.textContent = "Generating...";
  submitButton.disabled = true;
  inspectButton.disabled = true;
  setStatus("Generating transformation plan...");

  try {
    const response = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: MessageType.GENERATE_PLAN,
          payload: { blueprint: latestBlueprint, prompt }
        },
        resolve
      );
    });

    if (!response?.success) {
      throw new Error(response?.error || 'Plan generation failed');
    }

    latestPlan = response.plan;
    showPlanPreview();

  } catch (error) {
    console.error("Plan generation error:", error);
    setStatus(`Generation failed: ${error.message}`, true);
    submitButton.textContent = "Transform";
    submitButton.disabled = false;
    inspectButton.disabled = false;
  }
});

// Settings Navigation
settingsButton.addEventListener("click", () => {
  showSection(settingsSection);
  updateApiKeyUI();
});

backButton.addEventListener("click", () => {
  showSection(mainSection);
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
    const response = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: MessageType.SET_API_KEY, payload: { apiKey: key } },
        resolve
      );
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
    // Also reset the adapter in background
    await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'CLEAR_API_KEY' }, resolve);
    });
    setKeyStatus("API key cleared");
    updateApiKeyUI();
  } catch (error) {
    setKeyStatus(`Failed: ${error.message}`, true);
  }
});

// Plan Preview
function showPlanPreview() {
  if (!latestPlan) return;

  planIntent.textContent = `Intent: ${latestPlan.intent}`;
  const opCount = latestPlan.operations?.length || 0;
  const globalVars = latestPlan.global?.cssVariables ? Object.keys(latestPlan.global.cssVariables).length : 0;
  planSummary.textContent = `${opCount} operations${globalVars ? `, ${globalVars} CSS variables` : ''}${latestPlan.global?.colorScheme ? `, colorScheme: ${latestPlan.global.colorScheme}` : ''}`;
  planJson.textContent = JSON.stringify(latestPlan, null, 2);

  showSection(planPreviewSection);
  submitButton.textContent = "Transform";
  submitButton.disabled = false;
  inspectButton.disabled = false;
}

cancelPlanButton.addEventListener("click", () => {
  latestPlan = null;
  showSection(mainSection);
  updateSubmitButtonState();
});

// Apply Plan (placeholder - will be implemented in next phase)
applyPlanButton.addEventListener("click", () => {
  setStatus("Plan application not yet implemented. This will be added in the next phase.");
  // TODO: Send plan to content script for execution
});

// Prompt input handling
promptInput.addEventListener("input", () => {
  updateSubmitButtonState();
});

// Initialize
async function init() {
  await updateApiKeyUI();
  updateSubmitButtonState();
  showSection(mainSection);
}

init();