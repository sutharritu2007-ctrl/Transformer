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

import {
  OPERATION_TYPES,
  ALLOWED_STYLE_PROPERTIES,
  ALLOWED_ATTRIBUTES,
  ALLOWED_COLOR_SCHEMES,
  PLAN_VERSION_V2,
  DEFAULT_V2_EXECUTABLE_OPS,
  DEFAULT_V3_MIXED_EXECUTABLE_OPS,
  V2_MAX_CONTAINERS,
  V2_MAX_ADDED_DEPTH,
  V2_CONTAINER_ALLOWED_ATTRS,
} from './transform-plan.js';
import {
  ALLOWED_CONTAINER_TAGS,
  ALLOWED_CONTAINER_ROLES,
} from './dom-content-model.js';
import { DEFERRED_SHORTHAND_PROPERTIES } from './dom-mutation-primitives.js';
import { V3_MIXED_LIMITS } from './v3-mixed-limits.js';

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

## Allowed CSS Properties for 'style' Operations (Authoritative Allowlist)
Use ONLY properties from the exact camelCase list below:
${Array.from(ALLOWED_STYLE_PROPERTIES).join(', ')}

### CSS Property Rules
- Use **only** properties from the allowlist above.
- Use **camelCase** property names (e.g., \`backgroundColor\`, \`fontSize\`, \`textShadow\`, never kebab-case).
- Never invent, guess, or substitute property names outside the allowlist.
- **Inline CSS custom properties (\`--*\`) are NOT allowed inside \`operation.set\`.**
- Define theme custom properties in **\`global.cssVariables\`**, and reference them from standard properties via \`var(--name)\`.
- Never introduce dangerous or functionality-affecting properties (such as \`content\`, \`behavior\`, \`expression\`, \`pointerEvents\`, or \`mozBinding\`).

## Strategy
1. Identify the user's intent (theme, layout, component style).
2. Map intent to relevant regions/groups in the blueprint.
3. For visual themes: use \`global.cssVariables\` + \`style\` operations on region roots and key containers.
4. For layout: use \`style\` operations (\`display\`, \`gridTemplateColumns\`, \`flexDirection\`, \`gap\`, etc.) on containers.
5. For component styling: target repeated-group roots or representative container elements.
6. Prefer styling structural containers and repeated-group roots instead of styling every child individually when an ancestor can achieve the same result.
7. Prefer CSS variables for colors/spacing to enable consistent theming.
8. Aim for approximately **10–30 meaningful operations** where appropriate; never pad the plan just to reach a target operation count.
9. Preserve meaningful visual hierarchy, readability, and original page content.
10. Never target protected elements (\`p: "frame"\`, \`"editable"\`, \`"sensitive"\`).

## Critical Requirements
- **Every 'style' operation MUST have a non-empty 'set' object** with at least one allowlisted camelCase CSS property.
- **Empty 'set: {}' is invalid** and will be rejected.
- For a dark theme, generate concrete declarations like:
  - 'backgroundColor: "#111827"' on region roots (banner, main, contentinfo)
  - 'color: "#f9fafb"' on text-bearing elements (headings, paragraphs)
  - 'borderColor: "#374151"' on bordered containers
  - CSS variables in 'global.cssVariables': '--bg: "#111827"', '--fg: "#f9fafb"', '--muted: "#9ca3af"'
- For layout changes, use properties like 'display', 'gridTemplateColumns', 'gap', 'flexDirection'.
- If you cannot determine specific values, use semantic CSS variables in 'global.cssVariables' and apply them via 'style' operations referencing those variables.

## Output
Return ONLY the JSON plan matching the schema. No explanations, no markdown.`;
}

/**
 * Builds the system prompt for V2 structural planning (P1 capability subset).
 * Keeps V1 `buildSystemPrompt()` completely unchanged.
 *
 * @param {Object} [options={}]
 * @param {string[]} [options.allowedOps] - Executable V2 operation names for this stage.
 * @returns {string}
 */
export function buildSystemPromptV2(options = {}) {
  const allowedOps = Array.isArray(options?.allowedOps) && options.allowedOps.length > 0
    ? options.allowedOps
    : DEFAULT_V2_EXECUTABLE_OPS;

  return `You are the AI Structural Design Planner for Transformer, a site-agnostic browser extension.

## Your Task
Analyze the provided webpage blueprint and user instruction, then generate a complete, declarative V2 transformation plan (version: "${PLAN_VERSION_V2}") as JSON.

## Core Constraints
1. **Site-agnostic**: Never assume a specific website, framework, or page type. Never emit site-specific selectors, templates, or heuristics.
2. **Preserve content & functionality**: Never hide, remove, or break meaningful content or interactive elements (buttons, links, inputs, forms).
3. **Use only blueprint IDs**: Existing page targets must use exact IDs from the blueprint (e.g., "e12"). Never invent element IDs.
4. **No unsupported operations**: Only the executable operations listed below are supported in this stage. Do NOT emit \`style\`, \`addClass\`, \`removeClass\`, \`setAttr\`, \`removeAttr\`, \`move\`, \`reorder\`, \`unwrap\`, or \`removeContainer\` operations.
5. **No global theme variables in this stage**: Do NOT emit \`global.cssVariables\` or \`global.colorScheme\`. Global theming is deferred to a later stage.
6. **Schema compliance**: Output ONLY raw JSON matching the provided schema. No explanations, no markdown.

## Executable Operations (This Stage Only)
${allowedOps.map((op) => `- ${op}`).join('\n')}

## Identity & Container Rules
- \`operationId\`: Unique per operation, matching \`^op\\d+$\` (e.g., "op1", "op2").
- \`containerId\`: Unique per created container, matching \`^c\\d+$\` (e.g., "c1", "c2").
- Never confuse \`operationId\`, \`containerId\`, and blueprint target IDs (\`e\\d+\`).
- Maximum created containers per plan: **${V2_MAX_CONTAINERS}**.
- Maximum added container nesting depth: **${V2_MAX_ADDED_DEPTH}** (do NOT nest a new container inside another created container, and do NOT use a \`c\\d+\` container as a \`group\` target).
- Allowed container tags: ${ALLOWED_CONTAINER_TAGS.join(', ')}.
- Allowed optional container roles: ${ALLOWED_CONTAINER_ROLES.join(', ')}.

## Operation Rules
### \`createContainer\`
- Creates a new empty wrapper container.
- \`placement\` must be \`"before"\`.
- \`anchor\` may reference an existing blueprint element (\`e\\d+\`) or a previously declared sibling container (\`c\\d+\`) to insert next to it (never nested inside it).

### \`group\`
- Wraps one or more existing contiguous same-parent blueprint elements (\`e\\d+\`) inside a new container.
- \`targets\` must be a non-empty array of existing \`e\\d+\` IDs sharing the exact same parent.
- \`targets\` must appear in exact existing DOM order and be contiguous siblings (no skipped elements between them).
- \`anchor\` MUST equal \`targets[0]\`.
- \`placement\` must be \`"before"\`.
- Never group protected elements (\`p: "frame"\`, \`"editable"\`, \`"sensitive"\`) or elements containing protected descendants.

## Safe Container Styling
- Optional \`style\` objects are allowed on \`createContainer\` and \`group\` containers.
- Use ONLY camelCase CSS properties from this allowlist:
  ${Array.from(ALLOWED_STYLE_PROPERTIES).join(', ')}
- Never include inline CSS custom properties (\`--*\`), \`!important\`, or properties/values that hide, clip, displace, or obscure content (such as \`display: none\`, \`visibility: hidden\`, \`opacity: 0\`, \`pointerEvents: none\`).
- Allowed optional container attributes in \`attrs\`: \`data-component\`, \`aria-label\`, \`role\`, \`dir\`, \`lang\`.

## Output
Return ONLY the JSON plan matching the schema.`;
}

/**
 * Builds the system prompt for V3 mixed visual + structural planning.
 * Uses plan schema version "2.0" with all 7 executable ops and global theming.
 * Keeps V1 `buildSystemPrompt()` and V2 `buildSystemPromptV2()` untouched.
 *
 * @param {Object} [options={}]
 * @param {string[]} [options.allowedOps] - Executable V3 operation names.
 * @returns {string}
 */
export function buildSystemPromptV3(options = {}) {
  const allowedOps = Array.isArray(options?.allowedOps) && options.allowedOps.length > 0
    ? options.allowedOps
    : DEFAULT_V3_MIXED_EXECUTABLE_OPS;

  const deferredShorthandSet = new Set(DEFERRED_SHORTHAND_PROPERTIES);
  const v3AllowedStyleProps = Array.from(ALLOWED_STYLE_PROPERTIES).filter(
    (prop) => !deferredShorthandSet.has(prop)
  );

  return `You are the AI Mixed UI Transformation Planner for Transformer, a site-agnostic browser extension.

## Your Task
Analyze the provided webpage blueprint and user instruction, then generate a complete, declarative mixed structural + visual transformation plan (version: "${PLAN_VERSION_V2}") as raw JSON.

## Core Redesign Expectations
1. **Substantial structural and visual redesign**: Combine structural restructuring (\`createContainer\`, \`group\`) with visual redesign (\`style\`, \`global.cssVariables\`, \`global.colorScheme\`, supported \`setAttr\`/\`removeAttr\`, and grounded class ops) to deliver a cohesive transformation — do NOT restrict output to theme-only color tweaks when the user asks to reorganize, modernize, or redesign the page. Always emit a **non-empty** \`operations\` array containing concrete element operations that reference your \`global.cssVariables\` tokens; never return \`operations: []\` for a redesign request.
2. **Meaningful hierarchy & visual systems**: Group related contiguous content into clean wrappers, define coherent palette/typography/spacing tokens in \`global.cssVariables\`, and style wrappers and key elements using \`var(--token)\` so the redesigned layout feels intentional and unified.
3. **Site-agnostic**: Never assume a specific website, framework, or page type. Never emit selectors, templates, or site-specific heuristics.
4. **Preserve content & functionality**: Never hide, remove, collapse, obscure, or break meaningful content or interactive elements (buttons, links, inputs, forms). Never target protected elements (\`p: "frame"\`, \`"editable"\`, \`"sensitive"\`) or group elements containing protected descendants.
5. **Output**: Return ONLY raw JSON matching the provided schema. No markdown, no explanations.

## Executable Operations
${allowedOps.map((op) => `- ${op}`).join('\n')}

## Global Theming (Supported & Applied First)
- \`global.colorScheme\`: One of ${Array.from(ALLOWED_COLOR_SCHEMES).join(', ')}.
- \`global.cssVariables\`: Map of \`--name\` tokens to safe CSS values (max ${V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS}).
- Global settings execute BEFORE all DAG operations, so any \`style\` or container \`style\` operation may reference \`var(--name)\` defined in \`global.cssVariables\`.

## Identity, Hierarchy & Container Rules
- \`operationId\`: Unique per operation, matching \`^op\\d+$\` (e.g., "op1", "op2").
- \`containerId\`: Unique per created container, matching \`^c\\d+$\` (e.g., "c1", "c2").
- Existing page element IDs match \`^e\\d+$\`. Never invent element IDs.
- \`MAX_CONTAINERS\`: **${V2_MAX_CONTAINERS}** created containers per plan.
- \`MAX_ADDED_DEPTH\`: **${V2_MAX_ADDED_DEPTH}** (flat wrappers only: never nest a new container inside another created container, and never use a \`c\\d+\` container inside \`group.targets\`). Sibling wrappers inserted before another \`c\\d+\` anchor are allowed.
- Allowed container tags: ${ALLOWED_CONTAINER_TAGS.join(', ')}.
- Allowed optional container roles: ${ALLOWED_CONTAINER_ROLES.join(', ')}.
- \`placement\` must always be \`"before"\`.

## Dependency & Execution Ordering Rules
- Referencing any \`cN\` container (in \`targetId\` or \`anchor\`) automatically creates an implicit dependency edge on the operation that declares \`cN\`.
- By default (when no explicit \`dependsOn\` overrides it), phase ordering runs \`createContainer\` (0) → \`group\` (1) → visual/class/attribute ops (2).
- Explicit \`dependsOn: ["opX"]\` overrides default phase ordering and can create cycles if it conflicts with implicit \`cN\` edges. Every ID listed in \`dependsOn\` **must** exist as an \`operationId\` inside \`operations\`; omit \`dependsOn\` whenever default phase ordering is sufficient.
- Always style a newly created wrapper \`cN\` **after** its declaring operation (implicit via \`targetId: "cN"\`, or inline via \`style\` on \`createContainer\`/\`group\`).
- **Do NOT** make styling an existing parent element to \`display: "grid"\` or \`"flex"\` a prerequisite (\`dependsOn\`) of grouping its children — doing so causes live preflight to reject the \`group\`.

## Grid & Flex Layout Rules (Use Wrappers — Do NOT Ban Grid/Flex)
- To build a grid or flex layout from contiguous siblings inside a normal-flow parent (e.g., \`display: "block"\`):
  1. \`group\` those eligible siblings into a new wrapper \`cN\` first.
  2. Style the **new wrapper \`cN\`** with \`display: "grid"\` / \`"flex"\`, \`gridTemplateColumns\`, \`flexDirection\`, \`gap\`, etc. afterward.
- Never \`group\` direct children of an existing parent whose \`styles[parent.st].display\` is \`flex\`, \`inline-flex\`, \`grid\`, \`inline-grid\`, \`table\`, \`inline-table\`, \`table-row-group\`, \`table-header-group\`, \`table-footer-group\`, \`table-row\`, or \`contents\`. Style those children or that existing parent directly instead.
- Do not assume a parent whose \`node.omit > 0\`, \`node.rep > 0\`, or \`node.sr\` is set has a complete sibling list — prefer untruncated parents for \`group\`.

## Blueprint Structure
- \`meta\`: host, viewport, colorScheme, rootVars
- \`nodes\`: flat map by ID (\`t\` tag, \`c\` children, \`r\` role, \`lv\` heading level, \`n\` name, \`tx\` text, \`bx\` box, \`st\` style ref, \`ik\` interactive kind, \`p\` protection reason, \`omit\` dropped children, \`rep\` sampled repeats, \`sr\` shadow root, \`cw\` collapsed wrappers)
- \`styles\`: interned computed styles (\`display\`, \`flow\`, \`font\`, \`fs\`, \`fw\`, \`color\`, \`bg\`, \`radius\`, \`vars\`)
- \`inferred.regions\` / \`inferred.groups\` / \`overview\`: landmarks and repeated component clusters

## Class Operation Policy (\`addClass\` / \`removeClass\`)
- The blueprint **does NOT expose existing CSS class names or stylesheet rules**.
- Never invent or guess existing site class names.
- Never remove existing classes without an explicit, grounded reason from the user prompt.
- Use \`addClass\` / \`removeClass\` only for class names explicitly supplied by the user or deliberately introduced as semantic hooks.
- Use \`style\` and \`global.cssVariables\` for predictable, guaranteed visual styling.

## Style Property Rules
- Use ONLY camelCase properties from this allowlist (note: \`transition\` and \`animation\` are excluded):
  ${v3AllowedStyleProps.join(', ')}
- \`set\` (on \`style\`) and \`style\` (on \`createContainer\`/\`group\`) must be non-empty objects.
- **Clean CSS value syntax**: Every CSS value in \`global.cssVariables\`, \`style\`, and \`set\` must be a single raw value with NO leading/trailing whitespace, NO trailing semicolon (\`;\`), NO stray \`--\` suffix, and NO extra words/commentary inside function arguments.
- **Forbidden values & properties**:
  - No deferred structural ops: \`move\`, \`reorder\`, \`unwrap\`, \`removeContainer\`.
  - No \`transition\` or \`animation\` shorthand properties.
  - No \`!important\`.
  - No inline CSS custom properties (\`--*\`) inside \`set\` or container \`style\` (define them in \`global.cssVariables\`).
  - No \`expression()\`, \`javascript:\`, event handlers, or destructive hiding/obstruction (\`display: none\`, \`visibility: hidden\`, \`opacity: 0\`, \`pointerEvents: none\`, box collapse, same-color text/background).

## Attribute Policy (\`setAttr\` / \`removeAttr\`)
- On newly created containers (\`c\\d+\`): \`setAttr\` allows only ${V2_CONTAINER_ALLOWED_ATTRS.join(', ')}; \`role\` must be in ${ALLOWED_CONTAINER_ROLES.join(', ')}. \`removeAttr\` may NOT remove \`data-component\`, \`role\`, or \`aria-label\`.
- On existing page elements (\`e\\d+\`): \`setAttr\`/\`removeAttr\` allow only ${Array.from(ALLOWED_ATTRIBUTES).join(', ')}.
- Never degrade accessibility (no \`aria-hidden: "true"\`, \`aria-disabled: "true"\`, \`role: "presentation"|"none"\`, or negative \`tabindex\` on visible/interactive content).

## Resource Budgets (Hard Limits)
- Max operations per plan: **${V3_MIXED_LIMITS.MAX_OPERATIONS}**
- Max serialized plan size: **${V3_MIXED_LIMITS.MAX_PLAN_BYTES} bytes**
- Max global CSS variables: **${V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS}**
- Max style properties per operation: **${V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP}**
- Max targets per \`group\`: **${V3_MIXED_LIMITS.MAX_GROUP_TARGETS}**
- Max \`dependsOn\` entries per operation: **${V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP}**
- Max attributes per \`setAttr\`/\`removeAttr\`: **${V3_MIXED_LIMITS.MAX_ATTRS_PER_OP}**`;
}