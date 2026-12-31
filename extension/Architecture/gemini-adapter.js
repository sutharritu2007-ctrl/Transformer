// src/architecture/gemini-adapter.js
//
// Gemini API Adapter for Transformer.
// Uses the GenerateContent REST API with structured JSON output.
// Handles retries, rate limits, and response parsing.
// Model: gemini-4-hydrogen (free tier, 1M context, structured output)

import { AIProviderAdapter, AIProviderError, AI_PROVIDER_CONFIG, validateModelConfig } from './ai-provider.js';
import {
  PLAN_JSON_SCHEMA,
  toGeminiJsonSchema,
  toGeminiJsonSchemaV2,
  validatePlan,
  validatePlanV2,
  PLAN_VERSION,
  PLAN_VERSION_V2,
  V2_OPERATION_TYPES,
  DEFAULT_V2_EXECUTABLE_OPS,
  DEFAULT_V3_MIXED_EXECUTABLE_OPS,
} from './transform-plan.js';
import { buildSystemPrompt, buildSystemPromptV2, buildSystemPromptV3 } from './ai-provider.js';

const ALL_V2_OP_NAMES = new Set(Object.values(V2_OPERATION_TYPES));
const VALID_PLANNER_MODES = new Set(['structural', 'mixed']);
const HAS_OWN = Object.prototype.hasOwnProperty;

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveGenerationOptions(options) {
  if (options === undefined) {
    return { planVersion: PLAN_VERSION, allowedOps: null, includeGlobal: true, plannerMode: 'v1' };
  }
  if (!isStrictPlainObject(options)) {
    throw new AIProviderError('Generation options must be a plain object', 'INVALID_OPTIONS');
  }

  const planVersion = HAS_OWN.call(options, 'planVersion') && options.planVersion !== undefined
    ? options.planVersion
    : PLAN_VERSION;
  if (planVersion === PLAN_VERSION) {
    return { planVersion: PLAN_VERSION, allowedOps: null, includeGlobal: true, plannerMode: 'v1' };
  }
  if (planVersion !== PLAN_VERSION_V2) {
    throw new AIProviderError(
      `Unsupported plan version: ${String(planVersion)}`,
      'UNSUPPORTED_PLAN_VERSION',
      { planVersion }
    );
  }

  const plannerMode = HAS_OWN.call(options, 'plannerMode') && options.plannerMode !== undefined
    ? options.plannerMode
    : 'structural';
  if (typeof plannerMode !== 'string' || !VALID_PLANNER_MODES.has(plannerMode)) {
    throw new AIProviderError(
      `Unsupported planner mode: ${String(plannerMode)}`,
      'INVALID_PLANNER_MODE',
      { plannerMode }
    );
  }

  const isMixed = plannerMode === 'mixed';
  const defaultIncludeGlobal = isMixed;
  let includeGlobal = defaultIncludeGlobal;
  if (HAS_OWN.call(options, 'includeGlobal') && options.includeGlobal !== undefined) {
    if (typeof options.includeGlobal !== 'boolean') {
      throw new AIProviderError(
        'includeGlobal must be a boolean when provided',
        'INVALID_OPTIONS'
      );
    }
    includeGlobal = options.includeGlobal;
  }

  const rawAllowed = HAS_OWN.call(options, 'allowedOps') && options.allowedOps !== undefined
    ? options.allowedOps
    : (isMixed ? [...DEFAULT_V3_MIXED_EXECUTABLE_OPS] : [...DEFAULT_V2_EXECUTABLE_OPS]);
  if (!Array.isArray(rawAllowed) || rawAllowed.length === 0) {
    throw new AIProviderError(
      'allowedOps must be a non-empty array of V2 operation names',
      'INVALID_ALLOWED_OPS'
    );
  }
  const uniqueAllowed = [];
  const seen = new Set();
  for (let i = 0; i < rawAllowed.length; i++) {
    if (!HAS_OWN.call(rawAllowed, i)) {
      throw new AIProviderError(
        'allowedOps must not be a sparse array',
        'INVALID_ALLOWED_OPS'
      );
    }
    const opName = rawAllowed[i];
    if (typeof opName !== 'string' || !ALL_V2_OP_NAMES.has(opName)) {
      throw new AIProviderError(
        `Invalid V2 operation "${String(opName)}" in allowedOps`,
        'INVALID_ALLOWED_OPS',
        { op: opName }
      );
    }
    if (seen.has(opName)) {
      throw new AIProviderError(
        `Duplicate V2 operation "${opName}" in allowedOps`,
        'INVALID_ALLOWED_OPS',
        { op: opName }
      );
    }
    seen.add(opName);
    uniqueAllowed.push(opName);
  }
  return { planVersion: PLAN_VERSION_V2, allowedOps: uniqueAllowed, includeGlobal, plannerMode };
}

/** Default configuration for Gemini adapter. */
export const GEMINI_CONFIG = {
  ...AI_PROVIDER_CONFIG,
  /** API endpoint path for GenerateContent. */
  endpointPath: '/models/{model}:generateContent',
};

/**
 * HTTP status codes that are retryable (transient server errors).
 * 429 = rate limited, 500 = server error, 502 = bad gateway, 503 = unavailable, 504 = gateway timeout
 */
export const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);

/**
 * Checks if an HTTP status code is retryable.
 */
export function isRetryableStatus(status) {
  return RETRYABLE_STATUS_CODES.has(status);
}

/**
 * Sleeps for the specified milliseconds.
 * @param {number} ms
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Calculates exponential backoff delay with jitter.
 * @param {number} attempt - Current attempt number (0-indexed).
 * @param {number} baseDelay - Base delay in ms.
 * @param {number} maxDelay - Maximum delay in ms.
 * @returns {number} Delay in ms.
 */
function calculateBackoff(attempt, baseDelay, maxDelay) {
  const exponentialDelay = baseDelay * Math.pow(2, attempt);
  const jitter = Math.random() * 0.3 * exponentialDelay; // 0-30% jitter
  return Math.min(exponentialDelay + jitter, maxDelay);
}

/**
 * Sanitizes blueprint for AI consumption (removes debug/internal fields).
 * @param {object} blueprint
 * @returns {object} Sanitized blueprint.
 */
function sanitizeBlueprintForAI(blueprint) {
  const { diag, ...plannerView } = blueprint;
  return plannerView;
}

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox',
  'checkbox', 'radio', 'menuitem', 'tab',
]);

const MAX_TRUNCATION_ANCESTOR_DEPTH = 5;

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Truncates blueprint if it exceeds token budget.
 * Preserves (in deterministic priority order, strictly bounded by maxNodes):
 * root, landmark region nodes (`region.nodes`), repeated group parents &
 * representative members (`group.parent`, `group.members`), headings,
 * interactive elements, CSS-variable nodes, and bounded ancestor chains.
 * Does NOT mutate the input blueprint; caller retains the full blueprint for compilation.
 * Rough heuristic: 1 token ≈ 4 chars for JSON.
 * @param {object} blueprint
 * @param {number} maxTokens - Approximate token budget.
 * @returns {object} Original blueprint (if within budget) or a new truncated copy.
 */
export function maybeTruncateBlueprint(blueprint, maxTokens = 100000) {
  if (!blueprint || typeof blueprint !== 'object') {
    return blueprint;
  }

  const json = JSON.stringify(blueprint);
  const estimatedTokens = json.length / 4;

  if (estimatedTokens <= maxTokens) {
    return blueprint;
  }

  const nodes = (blueprint.nodes && typeof blueprint.nodes === 'object' && !Array.isArray(blueprint.nodes))
    ? blueprint.nodes
    : {};
  const nodeEntries = Object.entries(nodes);
  const totalNodes = nodeEntries.length;

  // Calculate max nodes we can afford (~200 chars per node average)
  const maxNodes = Math.max(0, Math.floor(maxTokens * 4 / 200));

  if (totalNodes <= maxNodes) {
    return blueprint;
  }

  const keptIds = new Set();
  const addIfAllowed = (id) => {
    if (keptIds.size >= maxNodes) return false;
    if (typeof id !== 'string' || !hasOwn(nodes, id)) return false;
    const node = nodes[id];
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    if (keptIds.has(id)) return false;
    keptIds.add(id);
    return true;
  };

  // 1. Preserve root node
  if (blueprint.root) {
    addIfAllowed(blueprint.root);
  }

  // 2. Preserve landmark region nodes (Inspector v0.1 uses `region.nodes`)
  const regions = Array.isArray(blueprint.inferred?.regions) ? blueprint.inferred.regions : [];
  for (const region of regions) {
    if (!region || !Array.isArray(region.nodes)) continue;
    for (const id of region.nodes) {
      addIfAllowed(id);
    }
  }

  // 3. Preserve repeated groups (Inspector v0.1 uses `group.parent` and `group.members`)
  // Pass A: parent + first representative member for each group so every group stays represented
  const groups = Array.isArray(blueprint.inferred?.groups) ? blueprint.inferred.groups : [];
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    if (group.parent) addIfAllowed(group.parent);
    if (Array.isArray(group.members) && group.members.length > 0) {
      addIfAllowed(group.members[0]);
    }
  }
  // Pass B: remaining members in deterministic order
  for (const group of groups) {
    if (!group || !Array.isArray(group.members)) continue;
    for (let i = 1; i < group.members.length; i++) {
      addIfAllowed(group.members[i]);
    }
  }

  // 4. Preserve heading elements (for semantic structure)
  for (const [id, node] of nodeEntries) {
    if (node && node.lv >= 1 && node.lv <= 6) {
      addIfAllowed(id);
    }
  }

  // 5. Preserve interactive elements (buttons, links, inputs, etc.)
  for (const [id, node] of nodeEntries) {
    if (node && (node.ik || INTERACTIVE_ROLES.has(node.r))) {
      addIfAllowed(id);
    }
  }

  // 6. Preserve nodes with CSS variables or custom properties (theming targets)
  const styles = (blueprint.styles && typeof blueprint.styles === 'object') ? blueprint.styles : {};
  for (const [id, node] of nodeEntries) {
    if (node && node.st && hasOwn(styles, node.st)) {
      const style = styles[node.st];
      if (style && style.vars && typeof style.vars === 'object' && Object.keys(style.vars).length > 0) {
        addIfAllowed(id);
      }
    }
  }

  // 7. Preserve bounded ancestor chains without mutating the seed list during iteration
  const parentMap = new Map();
  for (const [id, node] of nodeEntries) {
    if (node && Array.isArray(node.c)) {
      for (const childId of node.c) {
        if (typeof childId === 'string' && !parentMap.has(childId)) {
          parentMap.set(childId, id);
        }
      }
    }
  }

  const seedIds = [...keptIds];
  const ancestorIds = new Set();
  for (const seedId of seedIds) {
    let current = seedId;
    for (let depth = 0; depth < MAX_TRUNCATION_ANCESTOR_DEPTH; depth++) {
      const parent = parentMap.get(current);
      if (!parent || parent === current || keptIds.has(parent) || ancestorIds.has(parent)) {
        break;
      }
      ancestorIds.add(parent);
      current = parent;
    }
  }

  let structuralCount = 0;
  for (const ancestorId of ancestorIds) {
    if (addIfAllowed(ancestorId)) {
      structuralCount++;
    }
  }

  // 8. Fill remaining budget with nodes in original document order
  if (keptIds.size < maxNodes) {
    for (const [id] of nodeEntries) {
      addIfAllowed(id);
      if (keptIds.size >= maxNodes) break;
    }
  }

  // Build deterministic truncated nodes map (without mutating original node objects)
  const keptEntries = [];
  for (const [id, node] of nodeEntries) {
    if (!keptIds.has(id)) continue;
    if (node && Array.isArray(node.c)) {
      const filteredChildren = node.c.filter(childId => keptIds.has(childId));
      const droppedCount = node.c.length - filteredChildren.length;
      if (droppedCount === 0) {
        keptEntries.push([id, node]);
      } else {
        const existingOmit = Number.isInteger(node.omit) && node.omit >= 0 ? node.omit : 0;
        keptEntries.push([
          id,
          { ...node, c: filteredChildren, omit: existingOmit + droppedCount },
        ]);
      }
    } else {
      keptEntries.push([id, node]);
    }
  }

  // Rebuild inferred references to point only at kept nodes (without mutating original)
  let truncatedInferred = blueprint.inferred;
  if (blueprint.inferred && typeof blueprint.inferred === 'object') {
    const keptRegions = [];
    for (const region of regions) {
      if (!region || !Array.isArray(region.nodes)) continue;
      const keptRegionNodes = region.nodes.filter(id => keptIds.has(id));
      if (keptRegionNodes.length > 0) {
        keptRegions.push({ ...region, nodes: keptRegionNodes });
      }
    }

    const keptGroups = [];
    for (const group of groups) {
      if (!group || typeof group !== 'object') continue;
      const hasKeptParent = Boolean(group.parent && keptIds.has(group.parent));
      const keptMembers = Array.isArray(group.members)
        ? group.members.filter(id => keptIds.has(id))
        : [];
      if (hasKeptParent || keptMembers.length > 0) {
        const nextGroup = { ...group, members: keptMembers };
        if (!hasKeptParent) {
          delete nextGroup.parent;
        }
        keptGroups.push(nextGroup);
      }
    }

    truncatedInferred = {
      ...blueprint.inferred,
      regions: keptRegions,
      groups: keptGroups,
    };
  }

  const preservedRegions = Array.isArray(truncatedInferred?.regions) ? truncatedInferred.regions.length : 0;
  const preservedGroups = Array.isArray(truncatedInferred?.groups) ? truncatedInferred.groups.length : 0;

  const truncated = {
    ...blueprint,
    nodes: Object.fromEntries(keptEntries),
    inferred: truncatedInferred,
    limits: {
      ...(blueprint.limits && typeof blueprint.limits === 'object' ? blueprint.limits : {}),
      nodesKept: keptEntries.length,
      totalElements: totalNodes,
      truncated: true,
      preserved: {
        regions: preservedRegions,
        groups: preservedGroups,
        interactive: keptEntries.filter(([, node]) => Boolean(node?.ik)).length,
        structural: structuralCount,
      },
    },
  };

  if (blueprint.root && !keptIds.has(blueprint.root)) {
    truncated.root = null;
  }

  return truncated;
}

/** Gemini Adapter Implementation. */
export class GeminiAdapter extends AIProviderAdapter {
  constructor(config = {}) {
    super({ ...GEMINI_CONFIG, ...config });
    this.apiKey = null;
    this._validateConfig();
  }

  _validateConfig() {
    const { valid, warnings } = validateModelConfig(this.config);
    if (!valid) {
      throw new Error('Invalid model configuration');
    }
    for (const w of warnings) {
      console.warn('[GeminiAdapter]', w);
    }
  }

  /** Sets the API key (typically from secure storage). */
  setApiKey(key) {
    if (!key || typeof key !== 'string' || key.trim().length === 0) {
      throw new Error('API key must be a non-empty string');
    }
    this.apiKey = key.trim();
  }

  /** Checks if the adapter is configured with an API key. */
  isConfigured() {
    return !!this.apiKey;
  }

  /** Builds the request URL (API key sent via x-goog-api-key header). */
  _buildUrl() {
    const { baseUrl, apiVersion, modelId } = this.config;
    return `${baseUrl}/${apiVersion}/models/${modelId}:generateContent`;
  }

  /** Builds the request body for the GenerateContent API. */
  _buildRequestBody(blueprint, userPrompt, options = undefined) {
    const resolved = resolveGenerationOptions(options);
    const sanitizedBlueprint = sanitizeBlueprintForAI(blueprint);
    const truncatedBlueprint = maybeTruncateBlueprint(sanitizedBlueprint);

    const systemPrompt = resolved.planVersion === PLAN_VERSION_V2
      ? (resolved.plannerMode === 'mixed'
          ? buildSystemPromptV3({ allowedOps: resolved.allowedOps })
          : buildSystemPromptV2({ allowedOps: resolved.allowedOps }))
      : buildSystemPrompt(PLAN_JSON_SCHEMA);

    const responseJsonSchema = resolved.planVersion === PLAN_VERSION_V2
      ? toGeminiJsonSchemaV2({ allowedOps: resolved.allowedOps, includeGlobal: resolved.includeGlobal })
      : toGeminiJsonSchema();

    // Build the blueprint summary for the prompt
    const blueprintSummary = this._createBlueprintSummary(truncatedBlueprint);

    const userContent = `## User Instruction
${userPrompt}

## Page Blueprint
${blueprintSummary}

## Full Blueprint (JSON)
${JSON.stringify(truncatedBlueprint, null, 2)}

Generate a complete transformation plan as JSON matching the schema.`;

    const body = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: systemPrompt },
            { text: userContent },
          ],
        },
      ],
      generationConfig: {
        temperature: this.config.temperature,
        maxOutputTokens: this.config.maxOutputTokens,
        responseMimeType: 'application/json',
        responseJsonSchema,
      },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
      ],
    };

    return body;
  }

  /** Creates a concise blueprint summary for the prompt. */
  _createBlueprintSummary(blueprint) {
    const lines = [];
    const meta = blueprint.meta || {};
    lines.push(`Host: ${meta.host || 'unknown'}`);
    lines.push(`Viewport: ${meta.viewport ? meta.viewport.join('x') : 'unknown'}`);
    lines.push(`Color scheme: ${meta.colorScheme || 'unknown'}`);
    lines.push(`Root CSS vars: ${meta.rootVars ? Object.keys(meta.rootVars).length : 0}`);

    const limits = blueprint.limits || {};
    lines.push(`Nodes: ${limits.nodesKept || 0} kept of ${limits.totalElements || '?'} total`);

    const regions = blueprint.inferred?.regions || [];
    if (regions.length) {
      lines.push(`Regions: ${regions.map(r => `${r.role}(${r.conf})`).join(', ')}`);
    }

    const groups = blueprint.inferred?.groups || [];
    if (groups.length) {
      lines.push(`Groups: ${groups.map(g => `${g.kind} x${g.count}`).join(', ')}`);
    }

    const styleCount = Object.keys(blueprint.styles || {}).length;
    lines.push(`Style entries: ${styleCount}`);

    return lines.join('\n');
  }

  /** Makes the HTTP request with retry logic. */
  async _requestWithRetry(body, options = {}) {
    const {
      maxRetries,
      baseRetryDelayMs,
      maxRetryDelayMs,
      timeoutMs,
      healthCheckTimeoutMs
    } = this.config;
    const url = this._buildUrl();

    if (!this.apiKey) {
      throw new AIProviderError('API key not configured', 'NOT_CONFIGURED');
    }

    // Use shorter timeout for health checks if specified
    const effectiveTimeoutMs = options.isHealthCheck && healthCheckTimeoutMs
      ? healthCheckTimeoutMs
      : timeoutMs;

    let lastError;
    let bestError = null; // Most informative error (prefer provider errors with HTTP status)
    let consecutiveTimeouts = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), effectiveTimeoutMs);

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        const responseBody = await response.json().catch(() => ({}));

        if (!response.ok) {
          // An HTTP response was received; break any consecutive-timeout streak.
          consecutiveTimeouts = 0;
          const error = AIProviderError.fromResponse(response.status, responseBody, { attempt });
          // Track the best error (provider errors with HTTP status are most informative)
          if (!bestError || (error.details.status && !bestError.details?.status)) {
            bestError = error;
          }
          // Don't retry client errors (4xx except retryable ones)
          if (response.status >= 400 && response.status < 500 && !isRetryableStatus(response.status)) {
            throw error;
          }
          // For retryable status codes, retry
          if (attempt < maxRetries && isRetryableStatus(response.status)) {
            const delay = calculateBackoff(attempt, baseRetryDelayMs, maxRetryDelayMs);
            console.warn(`[GeminiAdapter] Request failed (${error.code}), retrying in ${Math.round(delay)}ms...`);
            await sleep(delay);
            continue;
          }
          throw error;
        }

        // Success - reset consecutive timeout counter
        consecutiveTimeouts = 0;
        return responseBody;

      } catch (error) {
        clearTimeout(timeoutId);

        if (error instanceof AIProviderError) {
          // Provider error (from response) - already thrown above for non-retryable,
          // but if we reach here it's a retryable one that exhausted retries
          if (!bestError || (error.details.status && !bestError.details?.status)) {
            bestError = error;
          }
          throw error;
        }

        // Distinguish our intentional timeout from external abort/network errors
        const isOurTimeout = error.name === 'AbortError' && controller.signal.aborted;
        const errorInfo = {
          attempt,
          isTimeout: isOurTimeout,
          isAbort: error.name === 'AbortError',
          message: error.message,
        };

        // Network error, timeout, etc.
        lastError = error;

        // Track consecutive timeouts to detect path failures
        if (isOurTimeout) {
          consecutiveTimeouts++;
        } else {
          consecutiveTimeouts = 0;
        }

        // Track best error: prefer provider errors (with HTTP status), then our timeout, then other network errors
        const bestErrorHasHttpStatus = bestError?.details?.status != null;
        if (!bestError) {
          bestError = new AIProviderError(
            isOurTimeout ? `Request timed out after ${effectiveTimeoutMs}ms` : `Network error: ${error.message}`,
            isOurTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
            { ...errorInfo, originalError: error, consecutiveTimeouts }
          );
        } else if (isOurTimeout && !bestErrorHasHttpStatus && !bestError.details?.isTimeout) {
          // Upgrade to timeout only if previous best was a generic network error (no HTTP status)
          bestError = new AIProviderError(
            `Request timed out after ${effectiveTimeoutMs}ms`,
            'TIMEOUT',
            { ...errorInfo, originalError: error, consecutiveTimeouts }
          );
        } else if (isOurTimeout) {
          // Update consecutive timeouts on existing timeout error
          bestError.details.consecutiveTimeouts = consecutiveTimeouts;
        }

        // Circuit breaker: stop retrying after 2 consecutive timeouts within this call.
        if (consecutiveTimeouts >= 2) {
          console.warn(`[GeminiAdapter] ${consecutiveTimeouts} consecutive timeouts detected; stopping retries.`);
          break;
        }

        if (attempt < maxRetries) {
          const delay = calculateBackoff(attempt, baseRetryDelayMs, maxRetryDelayMs);
          console.warn(`[GeminiAdapter] ${isOurTimeout ? 'Timeout' : 'Network error'}, retrying in ${Math.round(delay)}ms:`, error.message);
          await sleep(delay);
          continue;
        }
      }
    }

    // Exhausted retries - throw the most informative error
    throw bestError || lastError || new AIProviderError('Max retries exceeded', 'MAX_RETRIES_EXCEEDED');
  }

  /** Parses and validates the AI response. */
  _parseResponse(responseBody, options = undefined) {
    const resolved = resolveGenerationOptions(options);
    // GenerateContent API returns: { candidates: [{ content: { parts: [{ text: '...' }] } }] }
    // With structured output, the text should be valid JSON matching the schema
    const candidate = responseBody?.candidates?.[0];
    const part = candidate?.content?.parts?.[0];

    if (!part?.text) {
      throw new AIProviderError(
        'Empty response from Gemini',
        'EMPTY_RESPONSE',
        { responseBody }
      );
    }

    let plan;
    try {
      plan = JSON.parse(part.text);
    } catch (e) {
      throw new AIProviderError(
        'Failed to parse AI response as JSON',
        'INVALID_JSON',
        { rawText: part.text.slice(0, 500), error: e.message }
      );
    }

    if (resolved.planVersion === PLAN_VERSION_V2) {
      const { valid, errors, errorDetails } = validatePlanV2(plan);
      if (!valid) {
        throw new AIProviderError(
          `Plan validation failed: ${errors.join('; ')}`,
          'PLAN_VALIDATION_FAILED',
          { errors, errorDetails, plan, planVersion: PLAN_VERSION_V2 }
        );
      }
      const allowedSet = new Set(resolved.allowedOps);
      for (const opObj of plan.operations) {
        if (!allowedSet.has(opObj.op)) {
          throw new AIProviderError(
            `Unsupported runtime operation "${opObj.op}". Allowed: ${resolved.allowedOps.join(', ')}`,
            'UNSUPPORTED_RUNTIME_OPERATION',
            { op: opObj.op, operationId: opObj.operationId, allowedOps: resolved.allowedOps, plan }
          );
        }
      }
      return plan;
    }

    // Validate against V1 schema (unchanged)
    const { valid, errors } = validatePlan(plan);
    if (!valid) {
      throw new AIProviderError(
        `Plan validation failed: ${errors.join('; ')}`,
        'PLAN_VALIDATION_FAILED',
        { errors, plan }
      );
    }

    return plan;
  }

  /** Generates a transformation plan. */
  async generatePlan(blueprint, userPrompt, options = undefined) {
    const resolved = resolveGenerationOptions(options);

    if (!this.isConfigured()) {
      throw new AIProviderError(
        'API key not configured. Call setApiKey() first.',
        'NOT_CONFIGURED'
      );
    }

    if (!blueprint || typeof blueprint !== 'object') {
      throw new AIProviderError('Invalid blueprint', 'INVALID_BLUEPRINT');
    }

    if (!userPrompt || typeof userPrompt !== 'string' || userPrompt.trim().length === 0) {
      throw new AIProviderError('Empty user prompt', 'EMPTY_PROMPT');
    }

    const body = this._buildRequestBody(blueprint, userPrompt.trim(), resolved);
    const response = await this._requestWithRetry(body);
    return this._parseResponse(response, resolved);
  }

  /** Health check - validates API key and model access. */
  async healthCheck() {
    if (!this.isConfigured()) {
      return { healthy: false, reason: 'No API key configured', code: 'NOT_CONFIGURED' };
    }

    try {
      // Minimal test request
      const body = {
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        generationConfig: { maxOutputTokens: 5 },
      };
      await this._requestWithRetry(body, { isHealthCheck: true });
      return { healthy: true };
    } catch (error) {
      // Return clear, actionable error with full context
      if (error instanceof AIProviderError) {
        return {
          healthy: false,
          reason: error.message,
          code: error.code,
          status: error.details?.status,
          retryable: error.details?.retryable,
          isTimeout: error.details?.isTimeout,
          consecutiveTimeouts: error.details?.consecutiveTimeouts,
        };
      }
      return {
        healthy: false,
        reason: error.message,
        code: 'UNKNOWN_ERROR',
      };
    }
  }
}

/** Factory function to create a configured Gemini adapter. */
export function createGeminiAdapter(options = {}) {
  const adapter = new GeminiAdapter(options.config);
  if (options.apiKey) {
    adapter.setApiKey(options.apiKey);
  }
  return adapter;
}