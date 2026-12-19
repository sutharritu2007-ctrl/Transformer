// src/architecture/ai-provider.js
//
// AI Provider abstraction for Transformer.
// Supports pluggable providers (Gemini, future: OpenAI, local, etc.).
// Centralizes configuration and request/response handling.

/** Base error class for AI provider errors. */
export class AIProviderError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = 'AIProviderError';
    this.code = code;           // Machine-readable error code
    this.details = details;     // Additional context (retryable, status, etc.)
  }

  static fromResponse(status, body, context = {}) {
    const codes = {
      400: 'INVALID_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      429: 'RATE_LIMITED',
      500: 'SERVER_ERROR',
      503: 'UNAVAILABLE',
    };
    const code = codes[status] || `HTTP_${status}`;
    const retryable = [429, 500, 503].includes(status);
    return new AIProviderError(
      `AI provider error (${status}): ${body?.error?.message || body?.message || 'Unknown error'}`,
      code,
      { status, retryable, ...context }
    );
  }
}

/** Configuration for AI provider. */
export const AI_PROVIDER_CONFIG = {
  /** Provider identifier. */
  provider: 'gemini',

  /** Model ID (must be verified for availability and free-tier access). */
  modelId: 'gemini-4-hydrogen',

  /** Base URL for the API. */
  baseUrl: 'https://generativelanguage.googleapis.com',

  /** API version. */
  apiVersion: 'v1beta',

  /** Request timeout in milliseconds (for generatePlan). */
  timeoutMs: 60000,

  /** Health check timeout in milliseconds (shorter for fast feedback). */
  healthCheckTimeoutMs: 10000,

  /** Maximum retries for transient failures. */
  maxRetries: 3,

  /** Base delay for exponential backoff (ms). */
  baseRetryDelayMs: 1000,

  /** Maximum delay between retries (ms). */
  maxRetryDelayMs: 10000,

  /** Temperature for generation (low for structured output). */
  temperature: 0.2,

  /** Maximum output tokens. */
  maxOutputTokens: 32768,

  /** Whether to use structured output (JSON schema). */
  useStructuredOutput: true,
};

/** Validates that the configured model is available and supported. */
export function validateModelConfig(config) {
  const supportedModels = [
    'gemini-4-hydrogen',    // Free tier, structured output, 1M context
    'gemini-3.8-flash',     // Free tier, structured output, 1M context
    'gemini-3.6-flash',     // Free tier (structured output assumed)
    'gemini-3.5-flash-lite', // Free tier
    'gemini-3.1-flash-lite', // Free tier
  ];

  const freeTierModels = [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
  ];

  const warnings = [];
  if (!supportedModels.includes(config.modelId)) {
    warnings.push(`Model "${config.modelId}" is not in the verified supported list.`);
  }
  if (!freeTierModels.includes(config.modelId)) {
    warnings.push(`Model "${config.modelId}" may not have free tier access. Verify in AI Studio.`);
  }

  return { valid: true, warnings };
}

import { OPERATION_TYPES } from './transform-plan.js';

/** Interface for AI provider adapters. */
export class AIProviderAdapter {
  constructor(config = {}) {
    this.config = { ...AI_PROVIDER_CONFIG, ...config };
  }

  /** Generates a transformation plan from a blueprint and user prompt.
   *  @param {object} blueprint - The page blueprint from the inspector.
   *  @param {string} userPrompt - Natural language transformation instruction.
   *  @returns {Promise<object>} Validated transformation plan.
   */
  async generatePlan(blueprint, userPrompt) {
    throw new Error('generatePlan() must be implemented by subclass');
  }

  /** Checks if the provider is configured and ready. */
  async healthCheck() {
    throw new Error('healthCheck() must be implemented by subclass');
  }
}

/** Builds the system prompt for the AI Design Planner. */
export function buildSystemPrompt(planSchema) {
  return `You are the AI Design Planner for Transformer, a browser extension that transforms webpage UIs based on natural-language instructions.

## Your Task
Analyze the provided webpage blueprint and user instruction, then generate a complete, declarative transformation plan as JSON.

## Constraints & Rules
1. **Site-agnostic**: Never assume a specific website, framework, or page type. Work only with what the blueprint provides.
2. **Preserve content & functionality**: Do not remove, hide, or break interactive elements (buttons, links, inputs, forms). Do not change text content except via explicit replaceText (not yet supported).
3. **Use only blueprint IDs**: Element targets must be IDs from the blueprint (e.g., "e12"). Never invent IDs.
4. **Declarative operations only**: Use only the allowed operation types. No JavaScript, no arbitrary CSS, no HTML injection.
4. **Complete plan in one response**: Return the full plan. No streaming or partial plans.
5. **Schema compliance**: Output must match the provided JSON schema exactly.

## Blueprint Structure
The blueprint contains:
- meta: Page metadata (host, viewport, colorScheme, CSS variables from :root)
- nodes: Flat map of elements by ID. Each node has:
  - t: tag name
  - c: child IDs
  - r: semantic role (banner, navigation, main, complementary, contentinfo, heading, button, link, etc.)
  - lv: heading level (1-6)
  - n: accessible name
  - tx/tl: own text snippet / full length
  - bx: [x, y, width, height] in page coordinates
  - v: visibility (absent=visible, 'hidden', 'zero')
  - pos: position (fixed, sticky, absolute)
  - st: style reference ID
  - ik: interactive kind (button, link, text, email, password, checkbox, radio, select, etc.)
  - dis/req: disabled/required
  - lk: link kind (internal, external, anchor, mail, tel)
  - p: protected content reason (frame, editable, sensitive)
  - sr: shadow root (open, closed)
  - omit/rep/cw: budget/truncation info
- styles: Interned style table (display, flow, font, fs, fw, color, bg, bgImg, radius, z, op, vars)
- inferred.regions: Detected landmarks (header, nav, main, aside, footer, overlay) with confidence & evidence
- inferred.groups: Repeated component groups (cards, lists, rows) with exemplars
- overview: High-level page summary

## Operation Types
${Object.values(OPERATION_TYPES).map(op => `- ${op}`).join('\n')}

## Strategy
1. Identify the user's intent (theme, layout, component style).
2. Map intent to relevant regions/groups in the blueprint.
3. For visual themes: use global.cssVariables + style operations on region roots.
4. For layout: use style operations (display, grid, flex, gap, etc.) on containers.
5. For component styling: target group exemplars or container elements.
6. Prefer CSS variables for colors/spacing to enable consistent theming.
7. Minimize operations — batch related changes.
8. Never target protected elements (p: "frame", "editable", "sensitive").

## Critical Requirements
- **Every 'style' operation MUST have a non-empty 'set' object** with at least one allowed CSS property.
- **Empty 'set: {}' is invalid** and will be rejected.
- For a dark theme, generate concrete declarations like:
  - 'backgroundColor: "#111827"' on region roots (banner, main, contentinfo)
  - 'color: "#f9fafb"' on text-bearing elements (headings, paragraphs)
  - 'borderColor: "#374151"' on bordered containers
  - CSS variables in 'global.cssVariables': '--bg: "#111827"', '--fg: "#f9fafb"', '--muted: "#9ca3af"'
- For layout changes, use properties like 'display', 'gridTemplateColumns', 'gap', 'flexDirection'.
- If you cannot determine specific values, use semantic CSS variables and apply them via 'style' operations referencing those variables.

## Output
Return ONLY the JSON plan matching the schema. No explanations, no markdown.`;
}