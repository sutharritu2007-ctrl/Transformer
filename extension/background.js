// src/background.js
//
// Background service worker for Transformer.
// Handles AI provider requests, API key management, and plan validation.
// Runs in isolated background context - API key never leaves here.

import { createGeminiAdapter } from './Architecture/gemini-adapter.js';
import { validatePlan } from './Architecture/transform-plan.js';

// Message types
const MessageType = {
  INSPECT_PAGE: 'INSPECT_PAGE',
  GENERATE_PLAN: 'GENERATE_PLAN',
  SET_API_KEY: 'SET_API_KEY',
  GET_API_KEY_STATUS: 'GET_API_KEY_STATUS',
  CLEAR_API_KEY: 'CLEAR_API_KEY',
};

// In-memory adapter instance (recreated when key changes)
let geminiAdapter = createGeminiAdapter();

// Load API key from storage on startup
async function loadApiKey() {
  try {
    const result = await chrome.storage.local.get('geminiApiKey');
    if (result.geminiApiKey) {
      geminiAdapter.setApiKey(result.geminiApiKey);
      console.log('[Background] API key loaded from storage');
    }
  } catch (e) {
    console.error('[Background] Failed to load API key:', e);
  }
}

// Save API key to storage
async function saveApiKey(key) {
  await chrome.storage.local.set({ geminiApiKey: key });
}

// Clear API key from storage
async function clearApiKey() {
  await chrome.storage.local.remove('geminiApiKey');
  geminiAdapter = createGeminiAdapter();
}

/** Handles GENERATE_PLAN request from popup. */
async function handleGeneratePlan(message, sendResponse) {
  const { blueprint, prompt } = message.payload || {};

  if (!blueprint) {
    sendResponse({ success: false, error: 'Missing blueprint' });
    return;
  }

  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    sendResponse({ success: false, error: 'Empty prompt' });
    return;
  }

  if (!geminiAdapter.isConfigured()) {
    sendResponse({ success: false, error: 'API key not configured. Open settings to add your Gemini API key.' });
    return;
  }

  try {
    console.log('[Background] Generating plan for prompt:', prompt.slice(0, 100));
    const plan = await geminiAdapter.generatePlan(blueprint, prompt.trim());

    // Additional validation (belt and suspenders)
    const { valid, errors } = validatePlan(plan);
    if (!valid) {
      console.error('[Background] Plan validation failed:', errors);
      sendResponse({ success: false, error: `Plan validation failed: ${errors.join('; ')}` });
      return;
    }

    console.log('[Background] Plan generated successfully:', plan.operations.length, 'operations');
    sendResponse({ success: true, plan });

  } catch (error) {
    console.error('[Background] Plan generation failed:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const errorCode = error.code || 'UNKNOWN_ERROR';
    sendResponse({ success: false, error: errorMessage, code: errorCode, retryable: error.details?.retryable });
  }
}

/** Handles SET_API_KEY request. */
async function handleSetApiKey(message, sendResponse) {
  const { apiKey } = message.payload || {};

  if (!apiKey || typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    sendResponse({ success: false, error: 'Invalid API key' });
    return;
  }

  const trimmedKey = apiKey.trim();

  try {
    // 1. Validate & set in-memory adapter
    geminiAdapter.setApiKey(trimmedKey);

    // 2. Persist to Chrome storage BEFORE health check
    // Key is valid format; network issues shouldn't prevent storage
    await saveApiKey(trimmedKey);
  } catch (error) {
    // Storage failed - key not persisted, recreate adapter without key
    console.error('[Background] Failed to save API key:', error);
    geminiAdapter = createGeminiAdapter();
    sendResponse({ success: false, error: 'Failed to save API key' });
    return;
  }

  // 3. Run health check separately - failures don't affect stored key
  try {
    const health = await geminiAdapter.healthCheck();

    if (!health.healthy) {
      // Warn but don't block - the key might work on other networks
      // Sanitize: don't leak provider internals in logs or response
      console.warn('[Background] Health check failed, but key saved');
      sendResponse({
        success: true,
        warning: 'Key saved but health check failed. This may be a network issue.',
        // Only return generic status, not provider internals
        health: { healthy: false }
      });
      return;
    }

    sendResponse({ success: true });
  } catch (error) {
    // healthCheck() should never throw (it catches internally), but guard anyway
    // Key is already saved, adapter remains configured
    console.error('[Background] Unexpected health check error:', error);
    sendResponse({
      success: true,
      warning: 'Key saved but health check encountered an error.',
      health: { healthy: false }
    });
  }
}

/** Handles GET_API_KEY_STATUS request. */
async function handleGetApiKeyStatus(message, sendResponse) {
  const configured = geminiAdapter.isConfigured();
  let valid = false;
  let health = null;

  if (configured) {
    health = await geminiAdapter.healthCheck();
    valid = health.healthy;
  }

  sendResponse({ success: true, configured, valid, health });
}

// Main message listener
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, payload } = message || {};

  switch (type) {
    case MessageType.GENERATE_PLAN:
      handleGeneratePlan(message, sendResponse);
      return true; // Async response

    case MessageType.SET_API_KEY:
      handleSetApiKey(message, sendResponse);
      return true;

    case MessageType.GET_API_KEY_STATUS:
      handleGetApiKeyStatus(message, sendResponse);
      return true;

    case MessageType.CLEAR_API_KEY:
      geminiAdapter = createGeminiAdapter();
      sendResponse({ success: true });
      return true;

    default:
      // Don't handle INSPECT_PAGE here - that goes to content script
      return false;
  }
});

// Initialize on startup
loadApiKey();

console.log('[Background] Transformer background service worker started');