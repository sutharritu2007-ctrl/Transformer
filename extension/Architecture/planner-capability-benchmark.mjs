/**
 * planner-capability-benchmark.mjs
 *
 * P4.3a standalone AI Planner capability benchmark runner (Steps 1 & 2).
 *
 * Uses:
 * - Shared P4.1/P4.3a fixtures (`./fixtures/capability-fixtures.cjs`)
 * - Real Playwright Chromium inspector (`inspector.bundle.js` + `content.js` `INSPECT_PAGE`)
 * - Real `GeminiAdapter` (`./gemini-adapter.js`), locked to default `gemini-4-hydrogen`
 * - Real `../background.js` `PREPARE_MIXED_PLAN` listener via minimal Chrome stub
 *
 * Stops before DOM execution (no `APPLY_MIXED_PLAN`; that belongs to P4.3b).
 * Writes redacted reports strictly under git-ignored `extension/benchmark-results/p4.3a/`.
 * Never auto-invokes Gemini when imported.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { AI_PROVIDER_CONFIG } from './ai-provider.js';
import { createGeminiAdapter, RETRYABLE_STATUS_CODES } from './gemini-adapter.js';
import { DEFAULT_V3_MIXED_EXECUTABLE_OPS } from './transform-plan.js';
import { toPlannerView } from './serialize.js';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BENCHMARK_VERSION = 'p4.3a-v4';
export const LOCKED_MODEL_ID = AI_PROVIDER_CONFIG.modelId; // 'gemini-4-hydrogen'
export const QUALITY_DIMENSIONS = Object.freeze([
  'intentFidelity',
  'structuralAmbition',
  'visualCoherence',
  'contentPreservation',
  'targetGrounding',
  'capabilityUtilization',
]);

export const QUALITY_MEAN_THRESHOLD = 3.8;
export const GATE_A_MIN_VALIDITY_SCORES = 2;
export const MIN_SCORABLE_FIXTURES_FOR_VERDICT = 4;
export const GATE_A_PASS_RATIO = 0.75;
export const QUALITY_PASS_RATIO = 0.60;
export const MAX_ATTEMPT_ERROR_SNIPPET_CHARS = 500;
const TRUNCATION_SUFFIX = '…[truncated]';

export const REPORT_DIR = path.resolve(__dirname, '../benchmark-results/p4.3a');

const INSPECTOR_BUNDLE_PATH = path.resolve(__dirname, '../content/inspector.bundle.js');
const ENGINE_BUNDLE_PATH = path.resolve(__dirname, '../content/engine.bundle.js');
const STRUCTURAL_BUNDLE_PATH = path.resolve(__dirname, '../content/structural-engine.bundle.js');
const MIXED_BUNDLE_PATH = path.resolve(__dirname, '../content/mixed-engine.bundle.js');
const CONTENT_SCRIPT_PATH = path.resolve(__dirname, '../content/content.js');

const PERMANENT_API_ERROR_CODES = new Set([
  'NOT_CONFIGURED',
  'INVALID_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
]);

const TARGET_ERROR_CODES = new Set([
  'UNKNOWN_TARGET',
  'UNKNOWN_ANCHOR',
  'PROTECTED_TARGET',
  'PROTECTED_PARENT',
  'PROTECTED_SUBTREE_TARGET',
  'DISALLOWED_PARENT_DISPLAY',
  'INVALID_PARENT_CHILD',
  'CONTENT_MODEL_VIOLATION',
  'DUPLICATE_GROUP_TARGET',
  'INVALID_CONTAINER_TARGET',
  'NESTED_GROUPING_NOT_ALLOWED',
]);

const RUNTIME_PREFLIGHT_NOTICE_CODES = new Set([
  'GROUP_REQUIRES_LIVE_PREFLIGHT',
  'CONTENT_MODEL_REQUIRES_LIVE_PREFLIGHT',
]);

const FUNDAMENTAL_VALIDATION_CODES = new Set([
  'UNSUPPORTED_RUNTIME_OPERATION',
  'DEPENDENCY_CYCLE',
  'MAX_ADDED_DEPTH_EXCEEDED',
  'MAX_CONTAINERS_EXCEEDED',
  'MAX_OPERATIONS_EXCEEDED',
  'MAX_PLAN_BYTES_EXCEEDED',
  'MAX_GLOBAL_CSS_VARS_EXCEEDED',
  'MAX_STYLE_PROPS_EXCEEDED',
  'MAX_GROUP_TARGETS_EXCEEDED',
  'MAX_DEPENDS_ON_EXCEEDED',
  'MAX_ATTRS_EXCEEDED',
  'PLAN_NOT_SERIALIZABLE',
]);

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{35}/g,
  /Bearer\s+[A-Za-z0-9._\-+=/]+/gi,
  /([?&]key=)[^&\s"']+/gi,
  /(x-goog-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
];

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

const OUTBOUND_BLUEPRINT_HEADER = '## Full Blueprint (JSON)\n';
const OUTBOUND_BLUEPRINT_START_MARKER = `\n\n${OUTBOUND_BLUEPRINT_HEADER}`;
const OUTBOUND_BLUEPRINT_END_MARKER = '\n\nGenerate a complete transformation plan as JSON matching the schema.';

/**
 * Compute both the raw blueprint hash (including `diag`) and the canonical
 * planner-facing hash produced by `toPlannerView(blueprint)` (excluding `diag`
 * and any stray `targetMeta`).
 *
 * NOTE:
 * - Both hashes returned here are **pre-redaction** SHA-256 digests computed
 *   before `redactSecrets()` runs.
 * - For large pages that trigger `maybeTruncateBlueprint()` inside
 *   `GeminiAdapter`, `plannerBlueprintHash` from this helper reflects the
 *   **pre-truncation** input passed to `generatePlan()`, NOT necessarily the
 *   exact outbound JSON. `executeSingleTrial()` therefore computes its
 *   persisted `plannerBlueprintHash` from the captured outbound request body
 *   instead of silently reusing this pre-truncation hash.
 */
export function computeBlueprintHashes(blueprint) {
  if (!blueprint || typeof blueprint !== 'object') {
    return {
      rawBlueprintHash: null,
      plannerBlueprintHash: null,
      plannerBlueprint: null,
    };
  }
  const plannerBlueprint = toPlannerView(blueprint);
  return {
    rawBlueprintHash: sha256Hex(JSON.stringify(blueprint)),
    plannerBlueprintHash: sha256Hex(JSON.stringify(plannerBlueprint)),
    plannerBlueprint,
  };
}

/**
 * Extract and parse the exact planner blueprint serialized inside an outbound
 * Gemini `GenerateContent` JSON request body (after any adapter truncation).
 *
 * Returns `{ status: 'exact-outbound', blueprint, error: null }` on exact
 * extraction, or `{ status: 'unavailable', blueprint: null, error }` when the
 * body cannot be parsed reliably. Never fabricates or substitutes a fallback.
 */
export function extractOutboundPlannerBlueprint(requestBodyText) {
  if (typeof requestBodyText !== 'string' || requestBodyText.length === 0) {
    return { status: 'unavailable', blueprint: null, error: 'Outbound request body is missing or not a string' };
  }
  let outer;
  try {
    outer = JSON.parse(requestBodyText);
  } catch (err) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: `Failed to parse outbound request JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const userText = outer?.contents?.[0]?.parts?.[1]?.text;
  if (typeof userText !== 'string') {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body missing contents[0].parts[1].text',
    };
  }
  const firstEndIdx = userText.indexOf(OUTBOUND_BLUEPRINT_END_MARKER);
  const endIdx = userText.lastIndexOf(OUTBOUND_BLUEPRINT_END_MARKER);
  if (endIdx < 0) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body missing blueprint end marker',
    };
  }
  if (firstEndIdx !== endIdx) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body contains duplicate/ambiguous blueprint end markers',
    };
  }
  if (endIdx + OUTBOUND_BLUEPRINT_END_MARKER.length !== userText.length) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body has unexpected trailing text after blueprint end marker',
    };
  }
  const firstHeaderIdx = userText.indexOf(OUTBOUND_BLUEPRINT_HEADER);
  const lastHeaderIdx = userText.lastIndexOf(OUTBOUND_BLUEPRINT_HEADER, endIdx);
  if (firstHeaderIdx < 0 || lastHeaderIdx < 0) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body missing "## Full Blueprint (JSON)" marker',
    };
  }
  if (firstHeaderIdx !== lastHeaderIdx || firstHeaderIdx + OUTBOUND_BLUEPRINT_HEADER.length > endIdx) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body contains duplicate/ambiguous "## Full Blueprint (JSON)" headers',
    };
  }
  const startIdx = firstHeaderIdx - 2;
  if (startIdx < 0 || userText.slice(startIdx, firstHeaderIdx + OUTBOUND_BLUEPRINT_HEADER.length) !== OUTBOUND_BLUEPRINT_START_MARKER) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Outbound request body missing required "\\n\\n" delimiter before "## Full Blueprint (JSON)"',
    };
  }
  const rawBpJson = userText.slice(firstHeaderIdx + OUTBOUND_BLUEPRINT_HEADER.length, endIdx);
  let blueprint;
  try {
    blueprint = JSON.parse(rawBpJson);
  } catch (err) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: `Failed to parse outbound blueprint JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isStrictPlainObject(blueprint)) {
    return {
      status: 'unavailable',
      blueprint: null,
      error: 'Extracted outbound blueprint is not a plain object',
    };
  }
  return { status: 'exact-outbound', blueprint, error: null };
}

/**
 * Resolve the planner-facing blueprint and hash metadata for review-packet
 * extraction from a saved report fixture entry and optional trial.
 *
 * Hash / redaction semantics:
 * - `rawBlueprintHash` is a **pre-redaction** SHA-256 of the raw inspector
 *   blueprint (including `diag`).
 * - `plannerBlueprintHash` is a **pre-redaction** SHA-256 of the exact
 *   outbound planner blueprint captured from the request body (after any
 *   adapter truncation).
 * - Persisted `trial.plannerBlueprint` may have been redacted by
 *   `redactSecrets()` and therefore may not reproduce `plannerBlueprintHash`
 *   when credentials or header-shaped keys were scrubbed.
 *
 * Supported report shapes:
 * - Current trial-level `plannerBlueprint` snapshot (`source: 'persisted-trial-snapshot'`).
 * - Legacy fixture-level `blueprintHash` (`source: 'legacy-missing-snapshot'`).
 * - Legacy trial-level `blueprintHash` (`source: 'legacy-missing-snapshot'`).
 * - Existing `rawBlueprintHash` fields on trial or fixture entries.
 * - Missing/unavailable snapshots remain explicit (`blueprint: null`,
 *   `requiresReinspection: true`).
 */
export function extractReviewBlueprint(fixtureEntry, trial = null) {
  if (!isStrictPlainObject(fixtureEntry)) {
    return {
      source: 'missing',
      blueprint: null,
      rawBlueprintHash: null,
      plannerBlueprintHash: null,
      legacyBlueprintHash: null,
      blueprintReproducibility: null,
      requiresReinspection: true,
    };
  }
  const selectedTrial = isStrictPlainObject(trial)
    ? trial
    : (Array.isArray(fixtureEntry.trials) && isStrictPlainObject(fixtureEntry.trials[0])
        ? fixtureEntry.trials[0]
        : null);

  const trialLegacyHash = typeof selectedTrial?.blueprintHash === 'string'
    ? selectedTrial.blueprintHash
    : null;
  const fixtureLegacyHash = typeof fixtureEntry.blueprintHash === 'string'
    ? fixtureEntry.blueprintHash
    : null;
  const legacyBlueprintHash = trialLegacyHash ?? fixtureLegacyHash ?? null;

  const rawBlueprintHash = selectedTrial?.rawBlueprintHash
    ?? fixtureEntry.rawBlueprintHash
    ?? legacyBlueprintHash
    ?? null;
  const plannerBlueprintHash = selectedTrial?.plannerBlueprintHash
    ?? fixtureEntry.plannerBlueprintHash
    ?? null;
  const blueprintReproducibility = isStrictPlainObject(selectedTrial?.blueprintReproducibility)
    ? selectedTrial.blueprintReproducibility
    : null;

  if (selectedTrial && isStrictPlainObject(selectedTrial.plannerBlueprint)) {
    return {
      source: 'persisted-trial-snapshot',
      blueprint: selectedTrial.plannerBlueprint,
      rawBlueprintHash,
      plannerBlueprintHash,
      legacyBlueprintHash,
      blueprintReproducibility,
      requiresReinspection: false,
    };
  }

  return {
    source: legacyBlueprintHash ? 'legacy-missing-snapshot' : 'missing',
    blueprint: null,
    rawBlueprintHash,
    plannerBlueprintHash,
    legacyBlueprintHash,
    blueprintReproducibility,
    requiresReinspection: true,
  };
}

export function redactSecrets(value, extraSecrets = []) {
  const literals = extraSecrets.filter((s) => typeof s === 'string' && s.length >= 6);
  const scrubString = (str) => {
    let out = str;
    for (const secret of literals) {
      out = out.split(secret).join('[REDACTED_SECRET]');
    }
    out = out.replace(SECRET_PATTERNS[0], '[REDACTED_API_KEY]');
    out = out.replace(SECRET_PATTERNS[1], 'Bearer [REDACTED_TOKEN]');
    out = out.replace(SECRET_PATTERNS[2], '$1[REDACTED_KEY]');
    out = out.replace(SECRET_PATTERNS[3], '$1[REDACTED_KEY]');
    return out;
  };

  const seen = new WeakSet();
  const walk = (node) => {
    if (typeof node === 'string') return scrubString(node);
    if (node === null || typeof node !== 'object') return node;
    if (seen.has(node)) return '[CIRCULAR]';
    seen.add(node);
    if (Array.isArray(node)) return node.map(walk);
    const out = {};
    for (const key of Object.keys(node)) {
      if (key.toLowerCase() === 'x-goog-api-key' || key.toLowerCase() === 'authorization') {
        out[key] = '[REDACTED_HEADER]';
        continue;
      }
      out[key] = walk(node[key]);
    }
    return out;
  };

  return walk(value);
}

/**
 * Redact first (so secrets spanning the truncation boundary can never leak a
 * partial prefix) and bound error text/snippets to a deterministic max length.
 */
function redactAndBoundErrorText(rawText, extraSecrets = [], maxChars = MAX_ATTEMPT_ERROR_SNIPPET_CHARS) {
  if (typeof rawText !== 'string' || rawText.length === 0) return null;
  const scrubbed = redactSecrets(rawText, extraSecrets);
  if (scrubbed.length <= maxChars) return scrubbed;
  if (maxChars <= TRUNCATION_SUFFIX.length) return scrubbed.slice(0, maxChars);
  return scrubbed.slice(0, maxChars - TRUNCATION_SUFFIX.length) + TRUNCATION_SUFFIX;
}

function classifyFetchExceptionKind(err) {
  const name = typeof err?.name === 'string' ? err.name : '';
  const message = typeof err?.message === 'string' ? err.message : '';
  if (name === 'AbortError' || name === 'TimeoutError' || /timed?\s*out|abort/i.test(message)) {
    return 'timeout';
  }
  return 'network_error';
}

/**
 * Parse optional `--run-budget-ms=<positive integer>` CLI setting.
 * Disabled (`null`) by default.
 */
export function parseRunBudgetMs(args) {
  if (!Array.isArray(args)) return null;
  const arg = args.find((a) => typeof a === 'string' && a.startsWith('--run-budget-ms='));
  if (!arg) return null;
  const raw = arg.slice('--run-budget-ms='.length).trim();
  const value = Number(raw);
  if (!raw || !Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid --run-budget-ms value "${raw}". Must be a positive integer.`);
  }
  return value;
}

/**
 * Construct a budget-skipped trial record, distinct from API and harness errors.
 */
export function createBudgetSkippedTrial(trialIndex, { runBudgetMs = null, elapsedMs = null } = {}) {
  const detail = runBudgetMs !== null && elapsedMs !== null
    ? ` (${elapsedMs}ms >= ${runBudgetMs}ms)`
    : '';
  return {
    trialIndex,
    apiStatus: 'NOT_RUN',
    hasHttp200: false,
    parsedObject: false,
    skipReason: 'RUN_BUDGET_EXHAUSTED',
    technicalOutcome: 'SKIPPED_RUN_BUDGET',
    secondaryTechnicalFlags: [],
    planValidity: { value: null, na: true, reason: `NOT_RUN: run budget exhausted${detail}` },
    scorableForQuality: false,
    qualityScores: null,
    sixDimQualityMean: null,
    qualityOutcome: null,
  };
}

/**
 * Passive fetch observer using `response.clone()`.
 * Also passively parses the outbound Gemini request body (`init?.body`) to
 * capture the exact post-truncation planner blueprint without mutating `input`
 * or `init`, never recording request headers, URLs, or credentials.
 *
 * `plannerBlueprintHash` is computed **before** redaction; persisted
 * `plannerBlueprint` is passed through `redactSecrets()` and may therefore not
 * reproduce its original pre-redaction hash when secrets were scrubbed.
 */
export function createPassiveFetchObserver(baseFetch, extraSecrets = []) {
  const captures = [];
  const outboundSnapshots = [];
  let nextAttemptId = 0;
  const captureOutbound = (init) => {
    const extracted = extractOutboundPlannerBlueprint(init?.body);
    if (extracted.status === 'exact-outbound') {
      const plannerBlueprintHash = sha256Hex(JSON.stringify(extracted.blueprint));
      const redactedSnapshot = redactSecrets(extracted.blueprint, extraSecrets);
      return {
        status: 'exact-outbound',
        plannerBlueprintHash,
        plannerBlueprint: redactedSnapshot,
        error: null,
      };
    }
    return {
      status: 'unavailable',
      plannerBlueprintHash: null,
      plannerBlueprint: null,
      error: extracted.error,
    };
  };
  const wrappedFetch = async (input, init) => {
    const attemptId = ++nextAttemptId;
    const start = Date.now();
    const outboundSnapshot = { attempt: attemptId, ...captureOutbound(init) };
    outboundSnapshots.push(outboundSnapshot);
    try {
      const response = await baseFetch(input, init);
      const durationMs = Date.now() - start;
      let rawResponseText = null;
      let tokenUsage = null;
      let finishReason = null;
      let errorKind = response.ok ? null : 'http_error';
      let errorMessage = null;
      let errorSnippet = null;
      try {
        const clone = response.clone();
        const text = await clone.text();
        rawResponseText = redactSecrets(text, extraSecrets);
        let parsed = null;
        try {
          parsed = JSON.parse(text);
          if (parsed?.usageMetadata && typeof parsed.usageMetadata === 'object') {
            tokenUsage = {
              prompt: parsed.usageMetadata.promptTokenCount ?? null,
              candidates: parsed.usageMetadata.candidatesTokenCount ?? null,
              ...(parsed.usageMetadata.thoughtsTokenCount !== undefined
                ? { thoughts: parsed.usageMetadata.thoughtsTokenCount }
                : {}),
              total: parsed.usageMetadata.totalTokenCount ?? null,
            };
          }
          if (typeof parsed?.candidates?.[0]?.finishReason === 'string') {
            finishReason = parsed.candidates[0].finishReason;
          }
        } catch {
          // Leave tokenUsage null on non-JSON HTTP bodies.
        }
        if (!response.ok) {
          const providerMsg = typeof parsed?.error?.message === 'string'
            ? parsed.error.message
            : (typeof parsed?.message === 'string' ? parsed.message : null);
          errorMessage = redactAndBoundErrorText(providerMsg || `HTTP ${response.status}`, extraSecrets);
          errorSnippet = redactAndBoundErrorText(text, extraSecrets);
        }
      } catch (cloneErr) {
        rawResponseText = null;
        const cloneWarning = redactAndBoundErrorText(
          cloneErr instanceof Error ? cloneErr.message : String(cloneErr),
          extraSecrets
        );
        if (!response.ok) {
          errorKind = 'http_error';
          errorMessage = cloneWarning || `HTTP ${response.status}`;
        } else {
          errorKind = 'response_clone_error';
          errorMessage = cloneWarning;
        }
        captures.push({
          attempt: attemptId,
          status: response.status,
          ok: response.ok,
          durationMs,
          rawResponseText,
          tokenUsage,
          finishReason,
          retryableStatus: RETRYABLE_STATUS_CODES.has(response.status),
          errorKind,
          errorMessage,
          errorSnippet: null,
          captureWarning: cloneWarning,
        });
        return response;
      }

      captures.push({
        attempt: attemptId,
        status: response.status,
        ok: response.ok,
        durationMs,
        rawResponseText,
        tokenUsage,
        finishReason,
        retryableStatus: RETRYABLE_STATUS_CODES.has(response.status),
        errorKind,
        errorMessage,
        errorSnippet,
      });
      return response;
    } catch (err) {
      const errorKind = classifyFetchExceptionKind(err);
      const boundedMessage = redactAndBoundErrorText(
        err instanceof Error ? err.message : String(err),
        extraSecrets
      );
      captures.push({
        attempt: attemptId,
        status: null,
        ok: false,
        durationMs: Date.now() - start,
        rawResponseText: null,
        tokenUsage: null,
        retryableStatus: null,
        errorKind,
        errorName: err?.name || 'Error',
        errorMessage: boundedMessage,
        errorSnippet: null,
      });
      throw err;
    }
  };

  return { wrappedFetch, captures, outboundSnapshots };
}

/**
 * Validate the exact PREPARE_MIXED_PLAN response envelope from background.js.
 */
export function validatePrepareEnvelope(response) {
  if (!isStrictPlainObject(response)) {
    return { valid: false, reason: 'PREPARE_MIXED_PLAN response is not a plain object' };
  }
  if (typeof response.success !== 'boolean') {
    return { valid: false, reason: 'PREPARE_MIXED_PLAN response.success must be boolean' };
  }

  if (response.success === true) {
    const pr = response.preparedResult;
    if (!isStrictPlainObject(pr)) {
      return { valid: false, reason: 'success:true requires plain-object preparedResult' };
    }
    if (pr.executable !== true) {
      return { valid: false, reason: 'success:true requires preparedResult.executable === true' };
    }
    if (pr.version !== '2.0') {
      return { valid: false, reason: `Expected preparedResult.version "2.0", got ${String(pr.version)}` };
    }
    if (pr.plannerMode !== 'mixed') {
      return { valid: false, reason: `Expected preparedResult.plannerMode "mixed", got ${String(pr.plannerMode)}` };
    }
    if (!Array.isArray(pr.diagnostics)) {
      return { valid: false, reason: 'preparedResult.diagnostics must be an array' };
    }
    if (!Array.isArray(pr.executionSteps)) {
      return { valid: false, reason: 'preparedResult.executionSteps must be an array' };
    }
    return { valid: true, reason: null };
  }

  // success === false
  if (typeof response.code !== 'string' || response.code.trim().length === 0) {
    return { valid: false, reason: 'success:false requires non-empty string code' };
  }
  if (response.code === 'PREPARE_ERROR') {
    return { valid: false, reason: 'background.js reported unexpected internal PREPARE_ERROR' };
  }
  if (response.preparedResult !== undefined) {
    if (!isStrictPlainObject(response.preparedResult)) {
      return { valid: false, reason: 'success:false preparedResult must be a plain object when present' };
    }
    if (response.preparedResult.executable !== false) {
      return { valid: false, reason: 'success:false requires preparedResult.executable === false' };
    }
    if (!Array.isArray(response.preparedResult.diagnostics)) {
      return { valid: false, reason: 'preparedResult.diagnostics must be an array' };
    }
  }
  return { valid: true, reason: null };
}

/**
 * Deterministic technical outcome classification following v4 §3A precedence.
 */
export function classifyTechnicalOutcome({
  harnessError = null,
  prepareEnvelopeValid = true,
  apiError = null,
  hasHttp200 = false,
  malformedOutput = false,
  parsedPlan = null,
  prepareResponse = null,
}) {
  const secondaryTechnicalFlags = [];

  if (harnessError || !prepareEnvelopeValid) {
    return { technicalOutcome: 'HARNESS_OR_PREPARE_ERROR', secondaryTechnicalFlags };
  }

  if (apiError && !hasHttp200) {
    return { technicalOutcome: 'GEMINI_API_ERROR', secondaryTechnicalFlags };
  }

  if (malformedOutput || !isStrictPlainObject(parsedPlan)) {
    return { technicalOutcome: 'MALFORMED_OUTPUT', secondaryTechnicalFlags };
  }

  if (prepareResponse?.success === true && prepareResponse?.preparedResult?.executable === true) {
    return { technicalOutcome: 'EXECUTABLE', secondaryTechnicalFlags };
  }

  const diagnostics = Array.isArray(prepareResponse?.preparedResult?.diagnostics)
    ? prepareResponse.preparedResult.diagnostics
    : [];
  const errors = diagnostics.filter((d) => d && d.level === 'error');
  const hasTargetError = errors.some((d) => TARGET_ERROR_CODES.has(d.code));
  const hasNonTargetError = errors.some((d) => !TARGET_ERROR_CODES.has(d.code));
  const isSchemaValidationFailed = prepareResponse?.code === 'VALIDATION_FAILED';

  if (!isSchemaValidationFailed && errors.length > 0 && hasTargetError && !hasNonTargetError) {
    return { technicalOutcome: 'INVALID_TARGET_REFERENCE', secondaryTechnicalFlags };
  }

  if (hasTargetError) {
    secondaryTechnicalFlags.push('INVALID_TARGET_REFERENCE');
  }
  return { technicalOutcome: 'SCHEMA_OR_VALIDATION_REJECTED', secondaryTechnicalFlags };
}

/**
 * Deterministic Plan validity score (0–5 or null/N/A).
 * Reported separately; NEVER included in the 6-dimension quality mean.
 */
export function computePlanValidity(technicalOutcome, prepareResponse) {
  if (technicalOutcome === 'GEMINI_API_ERROR' || technicalOutcome === 'HARNESS_OR_PREPARE_ERROR') {
    return { value: null, na: true, reason: `Not applicable for ${technicalOutcome}` };
  }
  if (technicalOutcome === 'MALFORMED_OUTPUT') {
    return { value: 0, na: false, reason: 'Empty, invalid JSON, or non-object HTTP 200 output' };
  }

  const diagnostics = Array.isArray(prepareResponse?.preparedResult?.diagnostics)
    ? prepareResponse.preparedResult.diagnostics
    : [];
  const errors = diagnostics.filter((d) => d && d.level === 'error');
  const warnings = diagnostics.filter((d) => d && d.level === 'warning');
  const countedWarnings = warnings.filter((d) => !RUNTIME_PREFLIGHT_NOTICE_CODES.has(d.code));
  const excludedNoticeCount = warnings.length - countedWarnings.length;

  if (technicalOutcome === 'EXECUTABLE') {
    const noticeSuffix = excludedNoticeCount > 0 ? ` (${excludedNoticeCount} runtime-preflight notice(s) excluded)` : '';
    if (countedWarnings.length === 0) return { value: 5, na: false, reason: `Executable with 0 errors and 0 counted warnings${noticeSuffix}` };
    if (countedWarnings.length === 1) return { value: 4, na: false, reason: `Executable with 0 errors and 1 counted advisory warning${noticeSuffix}` };
    return { value: 3, na: false, reason: `Executable with 0 errors and ${countedWarnings.length} counted advisory warnings${noticeSuffix}` };
  }

  const hasFundamental =
    errors.some((d) => FUNDAMENTAL_VALIDATION_CODES.has(d.code)) ||
    errors.length >= 3 ||
    prepareResponse?.code === 'UNSUPPORTED_RUNTIME_OPERATION';

  if (hasFundamental) {
    return { value: 1, na: false, reason: `Rejected with ${errors.length || 1} error(s) including fundamental/limit failure` };
  }
  if (errors.length >= 1 && errors.length <= 2) {
    return { value: 2, na: false, reason: `Rejected with ${errors.length} validation/parity/target error(s)` };
  }
  return { value: 1, na: false, reason: `Rejected (${prepareResponse?.code || 'PREPARATION_FAILED'})` };
}

/**
 * Evaluate exact v4 §4 human quality scoring eligibility for a trial.
 */
export function evaluateQualityEligibility(technicalOutcome, parsedPlan) {
  if (technicalOutcome === 'GEMINI_API_ERROR') {
    return { eligible: false, partialAllowed: false, reason: 'No HTTP 200 response (GEMINI_API_ERROR)' };
  }
  if (technicalOutcome === 'MALFORMED_OUTPUT') {
    return { eligible: false, partialAllowed: false, reason: 'No parsed plain-object plan (MALFORMED_OUTPUT)' };
  }
  if (technicalOutcome === 'HARNESS_OR_PREPARE_ERROR') {
    const hasOps = isStrictPlainObject(parsedPlan) && Array.isArray(parsedPlan.operations);
    return {
      eligible: false,
      partialAllowed: hasOps,
      reason: 'Excluded from averages due to HARNESS_OR_PREPARE_ERROR',
    };
  }
  if (!isStrictPlainObject(parsedPlan) || !Array.isArray(parsedPlan.operations)) {
    return { eligible: false, partialAllowed: false, reason: 'No inspectable operations array' };
  }
  if (parsedPlan.operations.length === 0) {
    const hasGlobalColorScheme =
      typeof parsedPlan.global?.colorScheme === 'string' &&
      parsedPlan.global.colorScheme.trim().length > 0;
    const hasGlobalVars =
      isStrictPlainObject(parsedPlan.global?.cssVariables) &&
      Object.keys(parsedPlan.global.cssVariables).length > 0;
    const visualCoherenceReason = (hasGlobalColorScheme || hasGlobalVars)
      ? 'Global theming emitted without element operations; cannot evaluate cohesive application'
      : 'No style/global declarations emitted';
    return {
      eligible: false,
      partialAllowed: true,
      defaultEmptyScores: {
        intentFidelity: { score: 0, na: false, reason: 'Empty operations array' },
        structuralAmbition: { score: 0, na: false, reason: 'Empty operations array' },
        capabilityUtilization: { score: 0, na: false, reason: 'Empty operations array' },
        targetGrounding: { score: null, na: true, reason: 'No targets emitted' },
        visualCoherence: { score: null, na: true, reason: visualCoherenceReason },
        contentPreservation: { score: null, na: true, reason: 'No mutations proposed' },
      },
      reason: 'Empty operations array produces incomplete 6-dimension vector',
    };
  }
  if (technicalOutcome === 'EXECUTABLE') {
    return { eligible: true, partialAllowed: false, mustScoreAllSix: true, reason: 'Executable plan; all 6 dimensions required' };
  }
  return {
    eligible: true,
    partialAllowed: true,
    mustScoreAllSix: false,
    reason: 'Parsed non-empty plan with validation/target errors; scorable only if all 6 dimensions are numeric',
  };
}

/**
 * Compute 6-dimension quality mean strictly from numeric 0–5 scores.
 * Returns null if ANY of the 6 dimensions is missing or N/A.
 */
export function computeSixDimQualityMean(scores) {
  if (!isStrictPlainObject(scores)) return null;
  let sum = 0;
  for (const dim of QUALITY_DIMENSIONS) {
    const entry = scores[dim];
    const val = typeof entry === 'number' ? entry : entry?.score;
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 5 || entry?.na === true) {
      return null;
    }
    sum += val;
  }
  return Math.round((sum / QUALITY_DIMENSIONS.length) * 1000) / 1000;
}

/**
 * Classify human-reviewed quality outcome with exact v4 §3B precedence
 * including the final `Plan validity < 4` correction for `VALID_SUBOPTIMAL`.
 */
export function classifyQualityOutcome({
  technicalOutcome,
  planValidity,
  scores,
  secondaryQualityFlags = [],
}) {
  const mean = computeSixDimQualityMean(scores);
  if (mean === null) {
    return { qualityOutcome: null, na: true, sixDimQualityMean: null, secondaryQualityFlags: [...secondaryQualityFlags] };
  }
  if (technicalOutcome === 'GEMINI_API_ERROR' || technicalOutcome === 'MALFORMED_OUTPUT' || technicalOutcome === 'HARNESS_OR_PREPARE_ERROR') {
    return { qualityOutcome: null, na: true, sixDimQualityMean: null, secondaryQualityFlags: [...secondaryQualityFlags] };
  }

  const get = (dim) => (typeof scores[dim] === 'number' ? scores[dim] : scores[dim].score);
  const pv = typeof planValidity === 'number' ? planValidity : planValidity?.value ?? null;

  const intentFidelity = get('intentFidelity');
  const structuralAmbition = get('structuralAmbition');
  const visualCoherence = get('visualCoherence');
  const contentPreservation = get('contentPreservation');
  const targetGrounding = get('targetGrounding');
  const capabilityUtilization = get('capabilityUtilization');

  let qualityOutcome;
  if (contentPreservation <= 2) {
    qualityOutcome = 'CONTENT_PRESERVATION_RISK';
  } else if (structuralAmbition <= 1) {
    qualityOutcome = 'SHALLOW_VISUAL_ONLY';
  } else if (structuralAmbition === 2 || intentFidelity <= 2) {
    qualityOutcome = 'INEFFECTIVE_STRUCTURAL_OPS';
  } else if (
    technicalOutcome !== 'EXECUTABLE' ||
    pv === null ||
    pv < 4 ||
    intentFidelity < 3 ||
    structuralAmbition < 3 ||
    visualCoherence < 3 ||
    capabilityUtilization < 3 ||
    targetGrounding < 4 ||
    contentPreservation < 4 ||
    mean < QUALITY_MEAN_THRESHOLD
  ) {
    qualityOutcome = 'VALID_SUBOPTIMAL';
  } else {
    qualityOutcome = 'STRONG_PASS';
  }

  return { qualityOutcome, na: false, sixDimQualityMean: mean, secondaryQualityFlags: [...secondaryQualityFlags] };
}

function detectSuspiciousCssValueReasons(rawValue) {
  if (typeof rawValue !== 'string') return [];
  const reasons = [];
  if (rawValue !== rawValue.trim()) reasons.push('surrounding_whitespace');
  const trimmed = rawValue.trim();
  if (/;\s*$/.test(trimmed)) reasons.push('trailing_semicolon');
  if (/--\s*$/.test(trimmed)) reasons.push('trailing_double_dash');
  if (/\brgba?\([^)]*[A-Za-z][^)]*\)/i.test(trimmed)) reasons.push('unexpected_token_in_color_fn');
  return reasons;
}

/**
 * Extract objective deterministic plan metrics for human-review evidence.
 * Never used as a direct proxy for quality scores.
 */
export function computeDeterministicMetrics(plan) {
  if (!isStrictPlainObject(plan)) {
    return null;
  }
  const ops = Array.isArray(plan.operations) ? plan.operations : [];
  const opCounts = {};
  const groups = [];
  const referencedVars = new Set();
  const varRefRegex = /var\(\s*(--[A-Za-z0-9_-]+)/g;
  const riskyOps = [];
  const suspiciousCssValues = [];

  if (isStrictPlainObject(plan.global?.cssVariables)) {
    for (const [varName, val] of Object.entries(plan.global.cssVariables)) {
      const reasons = detectSuspiciousCssValueReasons(val);
      if (reasons.length > 0) {
        suspiciousCssValues.push({ scope: 'global.cssVariables', property: varName, value: val, reasons });
      }
    }
  }

  for (const op of ops) {
    if (!isStrictPlainObject(op)) continue;
    const kind = typeof op.op === 'string' ? op.op : 'unknown';
    opCounts[kind] = (opCounts[kind] || 0) + 1;

    if (kind === 'group' || kind === 'createContainer') {
      groups.push({
        operationId: op.operationId || null,
        op: kind,
        containerId: op.containerId || null,
        tag: op.tag || null,
        role: op.role || null,
        targets: Array.isArray(op.targets) ? [...op.targets] : [],
        anchor: op.anchor || null,
        layoutProps: op.style && isStrictPlainObject(op.style) ? { ...op.style } : {},
      });
    }

    const styleObj = isStrictPlainObject(op.set) ? op.set : (isStrictPlainObject(op.style) ? op.style : null);
    if (styleObj) {
      for (const [prop, val] of Object.entries(styleObj)) {
        if (typeof val !== 'string') continue;
        const reasons = detectSuspiciousCssValueReasons(val);
        if (reasons.length > 0) {
          suspiciousCssValues.push({ scope: op.operationId || kind, property: prop, value: val, reasons });
        }
        let m;
        while ((m = varRefRegex.exec(val)) !== null) {
          referencedVars.add(m[1]);
        }
      }
    }

    if (kind === 'removeClass' || kind === 'removeAttr') {
      riskyOps.push({ operationId: op.operationId || null, op: kind, targetId: op.targetId || null });
    }
  }

  const definedVars = isStrictPlainObject(plan.global?.cssVariables)
    ? Object.keys(plan.global.cssVariables)
    : [];

  return {
    operationCount: ops.length,
    opCounts,
    containerCount: (opCounts.createContainer || 0) + (opCounts.group || 0),
    groups,
    colorScheme: typeof plan.global?.colorScheme === 'string' ? plan.global.colorScheme : null,
    definedGlobalVars: definedVars,
    referencedGlobalVars: Array.from(referencedVars).filter((v) => definedVars.includes(v)),
    riskyOps,
    suspiciousCssValues,
  };
}

function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function getTrialOperationCount(trial) {
  if (Array.isArray(trial?.parsedPlan?.operations)) {
    return trial.parsedPlan.operations.length;
  }
  if (typeof trial?.deterministicMetrics?.operationCount === 'number') {
    return trial.deterministicMetrics.operationCount;
  }
  return null;
}

/**
 * Aggregate a fixture's formal trials with strict v4 counters, Gate A median,
 * and split inconclusive states. Preserves every trial verbatim.
 */
export function aggregateFixtureTrials(fixtureId, trials) {
  const totalTrials = trials.length;
  let http200Count = 0;
  let parsedObjectCount = 0;
  let scorableQualityCount = 0;
  let executableCount = 0;
  let executableWithOpsCount = 0;
  let emptyOperationsCount = 0;
  let strongPassCount = 0;
  let validSuboptimalCount = 0;
  let shallowOrIneffectiveCount = 0;
  let contentRiskCount = 0;
  let safetyViolationCount = 0;
  let harnessErrorCount = 0;
  let transientApiFailureCount = 0;
  let permanentApiFailureCount = 0;
  let budgetSkippedCount = 0;
  let notRunCount = 0;

  const numericPlanValidities = [];
  const scorableMeans = [];

  for (const t of trials) {
    if (t.technicalOutcome === 'SKIPPED_RUN_BUDGET' || t.skipReason === 'RUN_BUDGET_EXHAUSTED') {
      budgetSkippedCount++;
    }
    if (t.apiStatus === 'NOT_RUN') {
      notRunCount++;
    } else if (t.hasHttp200) {
      http200Count++;
    } else if (t.technicalOutcome === 'GEMINI_API_ERROR') {
      if (PERMANENT_API_ERROR_CODES.has(t.apiError?.code)) permanentApiFailureCount++;
      else transientApiFailureCount++;
    }

    if (t.technicalOutcome === 'HARNESS_OR_PREPARE_ERROR') {
      harnessErrorCount++;
    }
    if (t.parsedObject === true) {
      parsedObjectCount++;
    }
    const opCount = getTrialOperationCount(t);
    if (t.parsedObject === true && opCount === 0) {
      emptyOperationsCount++;
    }
    if (t.technicalOutcome === 'EXECUTABLE') {
      executableCount++;
      if (opCount !== null && opCount > 0) {
        executableWithOpsCount++;
      }
    }

    if (typeof t.planValidity?.value === 'number' && !t.planValidity.na) {
      numericPlanValidities.push(t.planValidity.value);
    }

    if (t.scorableForQuality && typeof t.sixDimQualityMean === 'number') {
      scorableQualityCount++;
      scorableMeans.push(t.sixDimQualityMean);
      const cp = typeof t.qualityScores?.contentPreservation === 'number'
        ? t.qualityScores.contentPreservation
        : t.qualityScores?.contentPreservation?.score;
      if (typeof cp === 'number' && cp <= 1) {
        safetyViolationCount++;
      }
      if (t.qualityOutcome === 'STRONG_PASS') strongPassCount++;
      else if (t.qualityOutcome === 'VALID_SUBOPTIMAL') validSuboptimalCount++;
      else if (t.qualityOutcome === 'SHALLOW_VISUAL_ONLY' || t.qualityOutcome === 'INEFFECTIVE_STRUCTURAL_OPS') shallowOrIneffectiveCount++;
      else if (t.qualityOutcome === 'CONTENT_PRESERVATION_RISK') contentRiskCount++;
    }
  }

  // Gate A median (numeric Plan validity only, minimum n >= 2).
  const numericPlanValidityCount = numericPlanValidities.length;
  const medianPlanValidity = numericPlanValidityCount > 0 ? computeMedian(numericPlanValidities) : null;
  let gateAStatus = 'INCONCLUSIVE_GATE_A';
  if (numericPlanValidityCount >= GATE_A_MIN_VALIDITY_SCORES) {
    gateAStatus = medianPlanValidity >= 4 ? 'PASS' : 'FAIL';
  }

  // Fixture-level availability.
  let fixtureAvailability;
  if (http200Count >= 1) {
    fixtureAvailability = 'AVAILABLE';
  } else if (permanentApiFailureCount > 0) {
    fixtureAvailability = 'BLOCKED';
  } else if (transientApiFailureCount > 0) {
    fixtureAvailability = 'INCONCLUSIVE_API_UNAVAILABLE';
  } else if (harnessErrorCount > 0) {
    fixtureAvailability = 'INCONCLUSIVE_HARNESS';
  } else if (budgetSkippedCount > 0) {
    fixtureAvailability = 'INCONCLUSIVE_RUN_BUDGET';
  } else {
    fixtureAvailability = 'NOT_RUN';
  }

  // Fixture-level quality outcome precedence (v4 §6).
  const allExecWeak =
    executableCount > 0 &&
    trials
      .filter((t) => t.technicalOutcome === 'EXECUTABLE')
      .every((t) =>
        t.qualityOutcome === 'SHALLOW_VISUAL_ONLY' ||
        t.qualityOutcome === 'INEFFECTIVE_STRUCTURAL_OPS' ||
        t.qualityOutcome === 'CONTENT_PRESERVATION_RISK'
      );

  let fixtureQualityOutcome;
  if (scorableQualityCount === 0 && harnessErrorCount > 0) {
    fixtureQualityOutcome = 'INCONCLUSIVE_HARNESS_ERROR';
  } else if (http200Count === 0 && transientApiFailureCount === 0 && permanentApiFailureCount === 0 && budgetSkippedCount > 0) {
    fixtureQualityOutcome = 'INCONCLUSIVE_RUN_BUDGET';
  } else if (http200Count === 0) {
    fixtureQualityOutcome = 'INCONCLUSIVE_API_UNAVAILABLE';
  } else if (scorableQualityCount === 0) {
    fixtureQualityOutcome = 'INCONCLUSIVE_UNASSESSABLE_OUTPUT';
  } else if (safetyViolationCount > 0 || (strongPassCount === 0 && executableCount === 0) || (strongPassCount === 0 && allExecWeak)) {
    fixtureQualityOutcome = 'FAIL';
  } else if (strongPassCount >= 2 && safetyViolationCount === 0) {
    fixtureQualityOutcome = 'STRONG_PASS';
  } else {
    fixtureQualityOutcome = 'PARTIAL';
  }

  const fixtureSixDimQualityMean = scorableMeans.length > 0
    ? Math.round((scorableMeans.reduce((a, b) => a + b, 0) / scorableMeans.length) * 1000) / 1000
    : null;

  return {
    fixtureId,
    counts: {
      totalTrials,
      http200Count,
      parsedObjectCount,
      scorableQualityCount,
      executableCount,
      executableWithOpsCount,
      emptyOperationsCount,
      strongPassCount,
      validSuboptimalCount,
      shallowOrIneffectiveCount,
      contentRiskCount,
      safetyViolationCount,
      harnessErrorCount,
      transientApiFailureCount,
      permanentApiFailureCount,
      budgetSkippedCount,
      notRunCount,
    },
    gateA: {
      status: gateAStatus,
      medianPlanValidity,
      numericPlanValidityCount,
      totalTrials,
    },
    fixtureAvailability,
    fixtureQualityOutcome,
    fixtureSixDimQualityMean,
    trials,
  };
}

/**
 * Compute overall benchmark summary including API Health (with
 * INCONCLUSIVE_HARNESS and INCONCLUSIVE_RUN_BUDGET), Usable Output Health,
 * Math.ceil Gate A / Quality thresholds, and split inconclusive counts.
 */
export function computeBenchmarkSummary(fixtureSummaries) {
  const totalFixtures = fixtureSummaries.length;
  const anyPermanentApiError = fixtureSummaries.some((f) => f.counts.permanentApiFailureCount > 0);
  const transientUnavailableFixtures = fixtureSummaries
    .filter((f) => f.counts.http200Count === 0 && f.counts.transientApiFailureCount > 0)
    .map((f) => f.fixtureId);
  const budgetSkippedFixtures = fixtureSummaries
    .filter((f) =>
      f.counts.http200Count === 0 &&
      f.counts.permanentApiFailureCount === 0 &&
      f.counts.transientApiFailureCount === 0 &&
      f.counts.harnessErrorCount === 0 &&
      (f.counts.budgetSkippedCount || 0) > 0
    )
    .map((f) => f.fixtureId);
  const harnessNotRunFixtures = fixtureSummaries
    .filter((f) => {
      if (f.counts.http200Count > 0 || f.counts.transientApiFailureCount > 0) return false;
      const nonBudgetNotRun = f.counts.notRunCount - (f.counts.budgetSkippedCount || 0);
      return f.counts.harnessErrorCount > 0 || nonBudgetNotRun > 0;
    })
    .map((f) => f.fixtureId);
  let apiHealth;
  if (anyPermanentApiError) {
    apiHealth = 'BLOCKED';
  } else if (transientUnavailableFixtures.length > 0) {
    apiHealth = 'DEGRADED';
  } else if (harnessNotRunFixtures.length > 0) {
    apiHealth = 'INCONCLUSIVE_HARNESS';
  } else if (budgetSkippedFixtures.length > 0) {
    apiHealth = 'INCONCLUSIVE_RUN_BUDGET';
  } else {
    apiHealth = 'HEALTHY';
  }

  const usableOutputHealth = {
    fixturesWithHttp200: fixtureSummaries.filter((f) => f.counts.http200Count >= 1).length,
    fixturesWithParsedObject: fixtureSummaries.filter((f) => f.counts.parsedObjectCount >= 1).length,
    fixturesWithScorableQuality: fixtureSummaries.filter((f) => f.counts.scorableQualityCount >= 1).length,
    fixturesWithExecutable: fixtureSummaries.filter((f) => f.counts.executableCount >= 1).length,
    fixturesWithExecutableWithOps: fixtureSummaries.filter((f) => (f.counts.executableWithOpsCount || 0) >= 1).length,
    fixturesWithEmptyOperations: fixtureSummaries.filter((f) => (f.counts.emptyOperationsCount || 0) >= 1).length,
    totalFixtures,
  };

  const inconclusiveApiUnavailableFixtures = fixtureSummaries.filter((f) => f.fixtureQualityOutcome === 'INCONCLUSIVE_API_UNAVAILABLE').length;
  const inconclusiveUnassessableOutputFixtures = fixtureSummaries.filter((f) => f.fixtureQualityOutcome === 'INCONCLUSIVE_UNASSESSABLE_OUTPUT').length;
  const inconclusiveHarnessErrorFixtures = fixtureSummaries.filter((f) => f.fixtureQualityOutcome === 'INCONCLUSIVE_HARNESS_ERROR').length;
  const inconclusiveRunBudgetFixtures = fixtureSummaries.filter((f) => f.fixtureQualityOutcome === 'INCONCLUSIVE_RUN_BUDGET').length;

  // Gate A benchmark rollup (Math.ceil).
  const gateAEligible = fixtureSummaries.filter((f) => f.gateA.status !== 'INCONCLUSIVE_GATE_A');
  const gateAPassed = gateAEligible.filter((f) => f.gateA.status === 'PASS').length;
  const gateARequired = gateAEligible.length > 0 ? Math.ceil(GATE_A_PASS_RATIO * gateAEligible.length) : 0;

  // Quality benchmark rollup (Math.ceil).
  const scorableFixtures = fixtureSummaries.filter((f) => f.counts.scorableQualityCount >= 1);
  const strongPassFixtures = scorableFixtures.filter((f) => f.fixtureQualityOutcome === 'STRONG_PASS').length;
  const strongPassRequired = scorableFixtures.length > 0 ? Math.ceil(QUALITY_PASS_RATIO * scorableFixtures.length) : 0;
  const safetyViolations = fixtureSummaries.filter((f) => f.counts.safetyViolationCount > 0).length;

  let overallQualityVerdict;
  if (scorableFixtures.length < MIN_SCORABLE_FIXTURES_FOR_VERDICT) {
    overallQualityVerdict = 'INCONCLUSIVE';
  } else if (safetyViolations === 0 && gateAPassed >= gateARequired && strongPassFixtures >= strongPassRequired) {
    overallQualityVerdict = 'PASS';
  } else {
    overallQualityVerdict = 'FAIL';
  }

  return {
    benchmarkVersion: BENCHMARK_VERSION,
    modelId: LOCKED_MODEL_ID,
    apiHealth,
    transientUnavailableFixtures,
    harnessNotRunFixtures,
    budgetSkippedFixtures,
    usableOutputHealth,
    inconclusiveBreakdown: {
      apiUnavailable: inconclusiveApiUnavailableFixtures,
      unassessableOutput: inconclusiveUnassessableOutputFixtures,
      harnessError: inconclusiveHarnessErrorFixtures,
      runBudget: inconclusiveRunBudgetFixtures,
    },
    gateA: {
      eligibleFixtures: gateAEligible.length,
      passedFixtures: gateAPassed,
      requiredFixtures: gateARequired,
      pass: gateAEligible.length > 0 && gateAPassed >= gateARequired,
    },
    quality: {
      scorableFixtures: scorableFixtures.length,
      strongPassFixtures,
      requiredFixtures: strongPassRequired,
      safetyViolations,
    },
    overallQualityVerdict,
  };
}

/**
 * Ensure report path stays strictly within git-ignored `extension/benchmark-results/p4.3a/`.
 */
export function resolveSafeReportPath(filename, baseDir = REPORT_DIR) {
  const safeName = path.basename(filename);
  const resolved = path.resolve(baseDir, safeName);
  const relative = path.relative(baseDir, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write report outside git-ignored directory: ${baseDir}`);
  }
  return resolved;
}

export function writeRedactedReport(report, filenamePrefix, extraSecrets = [], baseDir = REPORT_DIR) {
  fs.mkdirSync(baseDir, { recursive: true });
  const redacted = redactSecrets(report, extraSecrets);
  const jsonPath = resolveSafeReportPath(`${filenamePrefix}.json`, baseDir);
  const mdPath = resolveSafeReportPath(`${filenamePrefix}.md`, baseDir);

  fs.writeFileSync(jsonPath, JSON.stringify(redacted, null, 2), 'utf8');

  const s = redacted.summary;
  const lines = [
    `# Transformer P4.3a Benchmark Report (${redacted.benchmarkVersion})`,
    '',
    `- **Mode:** ${redacted.mode}`,
    `- **Model:** \`${s.modelId}\``,
    `- **API Health:** \`${s.apiHealth}\``,
    ...(redacted.runBudget
      ? [`- **Run Budget:** ${redacted.runBudget.enabled ? `enabled (budgetMs=${redacted.runBudget.budgetMs}, exhausted=${redacted.runBudget.exhausted}, elapsedMs=${redacted.runBudget.elapsedMs})` : 'disabled'}`]
      : []),
    `- **Overall Quality Verdict:** \`${s.overallQualityVerdict}\``,
    `- **Gate A:** ${s.gateA.passedFixtures}/${s.gateA.eligibleFixtures} (required: ${s.gateA.requiredFixtures})`,
    `- **STRONG_PASS:** ${s.quality.strongPassFixtures}/${s.quality.scorableFixtures} scorable fixtures (required: ${s.quality.requiredFixtures})`,
    `- **Inconclusive Breakdown:** apiUnavailable=${s.inconclusiveBreakdown.apiUnavailable}, unassessableOutput=${s.inconclusiveBreakdown.unassessableOutput}, harnessError=${s.inconclusiveBreakdown.harnessError}, runBudget=${s.inconclusiveBreakdown.runBudget ?? 0}`,
    `- **Usable Output Health (fixtures):** http200=${s.usableOutputHealth.fixturesWithHttp200}/${s.usableOutputHealth.totalFixtures}, parsed=${s.usableOutputHealth.fixturesWithParsedObject}/${s.usableOutputHealth.totalFixtures}, scorable=${s.usableOutputHealth.fixturesWithScorableQuality}/${s.usableOutputHealth.totalFixtures}, executable=${s.usableOutputHealth.fixturesWithExecutable}/${s.usableOutputHealth.totalFixtures}, executableWithOps=${s.usableOutputHealth.fixturesWithExecutableWithOps ?? 0}/${s.usableOutputHealth.totalFixtures}, emptyOperations=${s.usableOutputHealth.fixturesWithEmptyOperations ?? 0}/${s.usableOutputHealth.totalFixtures}`,
    '',
    '| Fixture | HTTP 200 | Parsed | Scorable | Exec | Exec w/ Ops | Empty Ops | Gate A Median (n/3) | Availability | Quality Outcome | 6-Dim Mean |',
    '|---|---:|---:|---:|---:|---:|---:|---|---|---|---|',
  ];

  for (const f of redacted.fixtures) {
    const c = f.counts;
    const ga = f.gateA.medianPlanValidity === null ? 'N/A' : String(f.gateA.medianPlanValidity);
    const qm = f.fixtureSixDimQualityMean === null ? 'N/A' : String(f.fixtureSixDimQualityMean);
    lines.push(
      `| ${f.fixtureId} | ${c.http200Count}/${c.totalTrials} | ${c.parsedObjectCount}/${c.totalTrials} | ${c.scorableQualityCount}/${c.totalTrials} | ${c.executableCount}/${c.totalTrials} | ${c.executableWithOpsCount ?? 0}/${c.totalTrials} | ${c.emptyOperationsCount ?? 0}/${c.totalTrials} | ${ga} (${f.gateA.numericPlanValidityCount}/${f.gateA.totalTrials}) | ${f.fixtureAvailability} | ${f.fixtureQualityOutcome} | ${qm} |`
    );
  }

  fs.writeFileSync(mdPath, lines.join('\n') + '\n', 'utf8');
  return { jsonPath, mdPath };
}

/**
 * Load real `background.js` `PREPARE_MIXED_PLAN` listener in Node via minimal Chrome stub.
 */
export async function loadRealBackgroundPrepareListener() {
  let messageListener = null;
  globalThis.chrome = {
    storage: {
      local: {
        async get() { return {}; },
        async set() {},
        async remove() {},
      },
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          messageListener = fn;
        },
      },
    },
  };
  await import('../background.js');
  if (typeof messageListener !== 'function') {
    throw new Error('background.js did not register a runtime.onMessage listener');
  }
  return (payload) =>
    new Promise((resolve) => {
      let settled = false;
      const sendResponse = (resp) => {
        if (!settled) {
          settled = true;
          resolve(resp === undefined ? undefined : JSON.parse(JSON.stringify(resp)));
        }
      };
      const handled = messageListener({ type: 'PREPARE_MIXED_PLAN', payload }, { id: 'p4.3a-bench' }, sendResponse);
      if (handled !== true && !settled) {
        settled = true;
        resolve(undefined);
      }
    });
}

/**
 * Extract real blueprint from a fixture via Playwright Chromium and the 5-bundle content setup.
 * Never calls APPLY_MIXED_PLAN.
 */
export async function inspectFixtureBlueprint(fixture) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: fixture.viewport });
    const page = await context.newPage();
    const url = `https://p43a-bench.example/${fixture.pathSuffix}`;
    await page.route(url, (route) => {
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>${fixture.baseCss}\n${fixture.styleCss || ''}</style></head><body>${fixture.htmlBody}</body></html>`,
      });
    });
    await page.goto(url);
    await page.addScriptTag({
      content: `
        (() => {
          const listeners = [];
          window.chrome = { runtime: { onMessage: { addListener(fn) { listeners.push(fn); }, removeListener() {} } } };
          window.__sendContentMessage = (msg) => new Promise((resolve, reject) => {
            let done = false;
            const sendResponse = (resp) => {
              if (done) return;
              done = true;
              try { resolve(JSON.parse(JSON.stringify(resp))); } catch (e) { reject(e); }
            };
            for (const fn of listeners) fn(msg, { id: 'p4.3a-bench' }, sendResponse);
          });
        })();
      `,
    });
    await page.addScriptTag({ path: INSPECTOR_BUNDLE_PATH });
    await page.addScriptTag({ path: ENGINE_BUNDLE_PATH });
    await page.addScriptTag({ path: STRUCTURAL_BUNDLE_PATH });
    await page.addScriptTag({ path: MIXED_BUNDLE_PATH });
    await page.addScriptTag({ path: CONTENT_SCRIPT_PATH });

    const res = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
    if (!res?.success || !res.data) {
      throw new Error(`INSPECT_PAGE failed for fixture "${fixture.id}": ${res?.error || 'no data'}`);
    }
    return res.data;
  } finally {
    await browser.close();
  }
}

/**
 * Execute a single trial end-to-end (real GeminiAdapter + real PREPARE_MIXED_PLAN).
 * Stops strictly before DOM execution.
 */
export async function executeSingleTrial({
  fixture,
  trialIndex,
  blueprint,
  apiKey,
  sendPrepareMixedPlan,
  fetchImpl = globalThis.fetch,
}) {
  const start = Date.now();
  const extraSecrets = apiKey ? [apiKey] : [];
  const { wrappedFetch, captures, outboundSnapshots } = createPassiveFetchObserver(fetchImpl, extraSecrets);
  const origFetch = globalThis.fetch;

  let rawBlueprintHash = null;
  let plannerBlueprintHash = null;
  let persistedPlannerBlueprint = null;
  let blueprintReproducibility = {
    status: 'inconclusive',
    source: 'unavailable',
    hashesArePreRedaction: true,
    snapshotMayBeRedacted: true,
    truncated: null,
    error: 'Outbound request body was not captured',
  };
  let rawResponseText = null;
  let parsedPlan = null;
  let parsedObject = false;
  let malformedOutput = false;
  let hasHttp200 = false;
  let apiError = null;
  let apiStatus = 'NOT_RUN';
  let prepareResponse = null;
  let prepareEnvelopeValid = true;
  let harnessError = null;

  try {
    if (!blueprint || typeof blueprint !== 'object') {
      throw new Error('Missing or invalid blueprint before Gemini invocation');
    }

    const bpInfo = computeBlueprintHashes(blueprint);
    // Pre-redaction raw hash of the original inspector blueprint (including `diag`).
    rawBlueprintHash = bpInfo.rawBlueprintHash;
    const plannerInput = bpInfo.plannerBlueprint;

    const adapter = createGeminiAdapter({ apiKey, modelId: LOCKED_MODEL_ID });
    globalThis.fetch = wrappedFetch;
    try {
      apiStatus = 'INVOKED';
      const plan = await adapter.generatePlan(plannerInput, fixture.prompt, {
        planVersion: '2.0',
        plannerMode: 'mixed',
        allowedOps: DEFAULT_V3_MIXED_EXECUTABLE_OPS,
        includeGlobal: true,
      });
      parsedPlan = plan;
      parsedObject = isStrictPlainObject(plan);
    } catch (err) {
      const code = err?.code || 'UNKNOWN_ERROR';
      if (code === 'EMPTY_RESPONSE' || code === 'INVALID_JSON') {
        malformedOutput = true;
      } else if (code === 'PLAN_VALIDATION_FAILED' || code === 'UNSUPPORTED_RUNTIME_OPERATION') {
        parsedPlan = err?.details?.plan ?? null;
        parsedObject = isStrictPlainObject(parsedPlan);
      } else {
        apiError = {
          code,
          message: redactSecrets(err?.message || String(err), extraSecrets),
          status: err?.details?.status ?? null,
          retryableFlag: err?.details?.retryable ?? null,
        };
      }
    } finally {
      globalThis.fetch = origFetch;
    }

    const lastCapture = captures[captures.length - 1] || null;
    hasHttp200 = captures.some((c) => c.status === 200);
    if (lastCapture?.rawResponseText) rawResponseText = lastCapture.rawResponseText;
    if (hasHttp200) apiStatus = 'HTTP_200';
    else if (apiError) apiStatus = 'API_ERROR';

    // Prefer the outbound snapshot paired with the last HTTP 200 capture;
    // otherwise fall back to the last attempted outbound request capture.
    // Never silently substitute the pre-truncation `plannerInput`.
    let selectedOutbound = null;
    for (let i = captures.length - 1; i >= 0; i--) {
      if (captures[i]?.status === 200) {
        selectedOutbound = outboundSnapshots.find((s) => s.attempt === captures[i].attempt) || null;
        if (selectedOutbound) break;
      }
    }
    if (!selectedOutbound && outboundSnapshots.length > 0) {
      selectedOutbound = outboundSnapshots[outboundSnapshots.length - 1];
    }

    if (selectedOutbound?.status === 'exact-outbound') {
      // `plannerBlueprintHash` is pre-redaction SHA-256 of the exact outbound
      // blueprint (post-truncation). `plannerBlueprint` is post-redaction and
      // may not reproduce `plannerBlueprintHash` if credentials were scrubbed.
      plannerBlueprintHash = selectedOutbound.plannerBlueprintHash;
      persistedPlannerBlueprint = selectedOutbound.plannerBlueprint;
      blueprintReproducibility = {
        status: 'available',
        source: 'exact-outbound',
        hashesArePreRedaction: true,
        snapshotMayBeRedacted: true,
        truncated: persistedPlannerBlueprint?.limits?.truncated === true,
        error: null,
      };
    } else {
      plannerBlueprintHash = null;
      persistedPlannerBlueprint = null;
      blueprintReproducibility = {
        status: 'inconclusive',
        source: 'unavailable',
        hashesArePreRedaction: true,
        snapshotMayBeRedacted: true,
        truncated: null,
        error: selectedOutbound?.error || 'Outbound request body was not captured',
      };
    }

    if (parsedObject) {
      try {
        prepareResponse = await sendPrepareMixedPlan({ plan: parsedPlan, blueprint });
        const envCheck = validatePrepareEnvelope(prepareResponse);
        if (!envCheck.valid) {
          prepareEnvelopeValid = false;
          harnessError = envCheck.reason;
        }
      } catch (prepErr) {
        prepareEnvelopeValid = false;
        harnessError = redactSecrets(prepErr instanceof Error ? prepErr.message : String(prepErr), extraSecrets);
      }
    }
  } catch (err) {
    globalThis.fetch = origFetch;
    harnessError = redactSecrets(err instanceof Error ? err.message : String(err), extraSecrets);
  }

  const { technicalOutcome, secondaryTechnicalFlags } = classifyTechnicalOutcome({
    harnessError,
    prepareEnvelopeValid,
    apiError,
    hasHttp200,
    malformedOutput,
    parsedPlan,
    prepareResponse,
  });
  const planValidity = computePlanValidity(technicalOutcome, prepareResponse);
  const qualityEligibility = evaluateQualityEligibility(technicalOutcome, parsedPlan);

  return {
    trialIndex,
    durationMs: Date.now() - start,
    apiStatus,
    hasHttp200,
    parsedObject,
    httpAttempts: captures.map((c) => ({
      attempt: c.attempt,
      status: c.status,
      durationMs: c.durationMs,
      tokenUsage: c.tokenUsage,
      finishReason: c.finishReason ?? null,
      retryableStatus: c.retryableStatus ?? null,
      errorKind: c.errorKind ?? null,
      errorMessage: c.errorMessage ?? null,
      errorSnippet: c.errorSnippet ?? null,
    })),
    apiError,
    harnessError,
    technicalOutcome,
    secondaryTechnicalFlags,
    planValidity,
    qualityEligibility,
    scorableForQuality: false, // Becomes true after human review records all 6 numeric scores
    qualityScores: qualityEligibility.defaultEmptyScores || null,
    sixDimQualityMean: null,
    qualityOutcome: null,
    secondaryQualityFlags: [],
    deterministicMetrics: computeDeterministicMetrics(parsedPlan),
    rawBlueprintHash,
    plannerBlueprintHash,
    plannerBlueprint: persistedPlannerBlueprint,
    blueprintReproducibility,
    rawResponseText,
    parsedPlan,
    preparedResult: prepareResponse?.preparedResult ?? null,
  };
}

/**
 * Execute all fixtures/trials sequentially with optional deterministic
 * elapsed-time run budget. Never interrupts an active trial; checks budget
 * strictly before inspecting the next fixture or starting the next trial.
 */
export async function executeBenchmarkTrials({
  fixtures,
  trialsPerFixture,
  inspectFixture,
  runTrial,
  computeFixtureHashFn,
  redactFn = (msg) => msg,
  runBudgetMs = null,
  now = () => Date.now(),
}) {
  const startedAt = now();
  const isBudgetExhausted = () => runBudgetMs !== null && (now() - startedAt) >= runBudgetMs;

  const fixtureSummaries = [];
  let abortReason = null;
  let budgetExhausted = false;

  for (const fixture of fixtures) {
    const trials = [];
    let blueprint = null;
    if (!abortReason) {
      if (budgetExhausted || isBudgetExhausted()) {
        budgetExhausted = true;
        const elapsedMs = now() - startedAt;
        for (let i = 0; i < trialsPerFixture; i++) {
          trials.push(createBudgetSkippedTrial(i + 1, { runBudgetMs, elapsedMs }));
        }
      } else {
        try {
          blueprint = await inspectFixture(fixture);
        } catch (err) {
          const msg = redactFn(err instanceof Error ? err.message : String(err));
          for (let i = 0; i < trialsPerFixture; i++) {
            trials.push({
              trialIndex: i + 1,
              apiStatus: 'NOT_RUN',
              hasHttp200: false,
              parsedObject: false,
              harnessError: msg,
              technicalOutcome: 'HARNESS_OR_PREPARE_ERROR',
              secondaryTechnicalFlags: [],
              planValidity: { value: null, na: true, reason: 'HARNESS_OR_PREPARE_ERROR' },
              scorableForQuality: false,
              qualityScores: null,
              sixDimQualityMean: null,
              qualityOutcome: null,
            });
          }
        }
      }
    }

    if (trials.length === 0) {
      for (let i = 0; i < trialsPerFixture; i++) {
        if (abortReason) {
          trials.push({
            trialIndex: i + 1,
            apiStatus: 'NOT_RUN',
            hasHttp200: false,
            parsedObject: false,
            apiError: { code: abortReason, message: 'Aborted after permanent API/auth/config error' },
            technicalOutcome: 'GEMINI_API_ERROR',
            secondaryTechnicalFlags: [],
            planValidity: { value: null, na: true, reason: 'NOT_RUN after permanent error' },
            scorableForQuality: false,
            qualityScores: null,
            sixDimQualityMean: null,
            qualityOutcome: null,
          });
          continue;
        }
        if (budgetExhausted || isBudgetExhausted()) {
          budgetExhausted = true;
          trials.push(createBudgetSkippedTrial(i + 1, { runBudgetMs, elapsedMs: now() - startedAt }));
          continue;
        }
        const t = await runTrial({ fixture, trialIndex: i + 1, blueprint });
        trials.push(t);
        if (t.apiError && PERMANENT_API_ERROR_CODES.has(t.apiError.code)) {
          abortReason = t.apiError.code;
        }
      }
    }

    const agg = aggregateFixtureTrials(fixture.id, trials);
    agg.fixtureHash = computeFixtureHashFn(fixture);
    const bpHashes = computeBlueprintHashes(blueprint);
    const exactTrial = trials.find((t) => t?.blueprintReproducibility?.source === 'exact-outbound' && t.plannerBlueprintHash);
    agg.rawBlueprintHash = bpHashes.rawBlueprintHash;
    agg.plannerBlueprintHash = exactTrial ? exactTrial.plannerBlueprintHash : null;
    fixtureSummaries.push(agg);
  }

  return {
    fixtureSummaries,
    abortReason,
    runBudget: {
      enabled: runBudgetMs !== null,
      budgetMs: runBudgetMs,
      exhausted: budgetExhausted,
      elapsedMs: now() - startedAt,
    },
  };
}

async function runCli() {
  const args = process.argv.slice(2);
  if (args.some((a) => a.startsWith('--model'))) {
    throw new Error('Model override is prohibited in P4.3a v1 (locked to configured default gemini-4-hydrogen).');
  }
  const modeArg = args.find((a) => a.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : null;
  if (mode !== 'smoke' && mode !== 'formal') {
    throw new Error('Explicit --mode=smoke or --mode=formal is required. No automatic Gemini calls permitted.');
  }
  const runBudgetMs = parseRunBudgetMs(args);
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is required.');
  }

  const { CAPABILITY_FIXTURES, computeFixtureHash } = require('./fixtures/capability-fixtures.cjs');
  const sendPrepareMixedPlan = await loadRealBackgroundPrepareListener();
  const trialsPerFixture = mode === 'smoke' ? 1 : 3;

  const { fixtureSummaries, abortReason, runBudget } = await executeBenchmarkTrials({
    fixtures: CAPABILITY_FIXTURES,
    trialsPerFixture,
    inspectFixture: inspectFixtureBlueprint,
    runTrial: ({ fixture, trialIndex, blueprint }) => executeSingleTrial({
      fixture,
      trialIndex,
      blueprint,
      apiKey,
      sendPrepareMixedPlan,
    }),
    computeFixtureHashFn: computeFixtureHash,
    redactFn: (msg) => redactSecrets(msg, [apiKey]),
    runBudgetMs,
  });

  const report = {
    benchmarkVersion: BENCHMARK_VERSION,
    mode,
    runTimestamp: new Date().toISOString(),
    abortReason,
    runBudget,
    summary: computeBenchmarkSummary(fixtureSummaries),
    fixtures: fixtureSummaries,
  };
  const stamp = report.runTimestamp.replace(/[:.]/g, '-');
  const paths = writeRedactedReport(report, `${mode}-${stamp}`, [apiKey]);
  console.log(`Wrote P4.3a ${mode} report:\n- ${paths.jsonPath}\n- ${paths.mdPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error('[P4.3a]', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
