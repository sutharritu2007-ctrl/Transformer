/**
 * transform-compiler.js
 *
 * Phase 1: Transformation Compiler Core
 *
 * Pure deterministic JavaScript module that runs in the background service worker.
 * Takes a validated transformation plan and blueprint as input, produces serializable
 * compiled instructions as output. No DOM access, no AI-provider dependency.
 *
 * Responsibilities:
 * - Validate plan using existing validatePlan()
 * - Verify every target ID exists in blueprint
 * - Validate operation payloads against allowlists
 * - Normalize CSS property names and values safely
 * - Reject malformed/unsupported operations
 * - Preserve deterministic operation ordering
 * - Detect conflicting operations
 * - Return structured diagnostics for rejected operations/warnings
 * - Produce serializable instructions with original blueprint target IDs
 * - Preserve blueprint inspection metadata for stale-inspection checks
 *
 * Does NOT:
 * - Resolve IDs to selectors/DOM
 * - Add fingerprints/selectors
 * - Invent new operation types
 *
 * Custom CSS Properties (--*) in operation.set:
 *   Inline custom properties are DEFERRED to V2.
 *   validatePlan() rejects them because they are not in ALLOWED_STYLE_PROPERTIES.
 *   V1 supports:
 *     - global.cssVariables in the plan for defining custom properties
 *     - Standard CSS properties referencing variables via var(--name)
 */

import {
  validatePlan,
  OPERATION_TYPES,
  ALLOWED_STYLE_PROPERTIES,
  ALLOWED_ATTRIBUTES,
  ALLOWED_COLOR_SCHEMES,
  CSS_VARIABLE_NAME_REGEX,
  isPlainObject,
  validateCssValue,
  PLAN_VERSION
} from './transform-plan.js';
import {
  evaluateStyleSet,
  evaluateMergedTargetStyles,
  evaluateMergedTargetAttributes,
  evaluateGlobalCssVariables,
} from './preservation-policy.js';
import {
  classifyBlueprintNode,
  validateTargetMeta,
  isValidProtectValue,
} from './target-tier.js';

/**
 * Maximum number of operations allowed in a single plan.
 * Prevents DoS via excessively large plans.
 */
export const MAX_OPERATIONS = 100;

/**
 * Check whether an object has an own property (avoids prototype pollution/lookups).
 * @param {Object} obj
 * @param {string} key
 * @returns {boolean}
 */
function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Compilation result containing compiled instructions, global transformations, and diagnostics
 * @typedef {Object} CompileResult
 * @property {boolean} success - Whether compilation succeeded with no error diagnostics
 * @property {CompiledInstruction[]} instructions - Valid compiled instructions
 * @property {CompiledGlobal} global - Validated global transformations (colorScheme, cssVariables)
 * @property {Diagnostic[]} diagnostics - Diagnostics for rejected operations and warnings
 * @property {BlueprintMetadata} blueprintMetadata - Inspection metadata for stale checks
 */

/**
 * Validated global transformations preserved from plan.global
 * @typedef {Object} CompiledGlobal
 * @property {'light'|'dark'|'light dark'|'auto'} [colorScheme] - Optional color scheme override
 * @property {Object<string, string>} [cssVariables] - Validated CSS custom properties (--name -> value)
 */

/**
 * Compiled instruction ready for the Transformation Engine
 * @typedef {Object} CompiledInstruction
 * @property {string} id - Unique identifier (operationIndex + sub-index for expanded ops)
 * @property {string} type - Operation type (style, addClass, removeClass, setAttr, removeAttr)
 * @property {string} targetId - Original blueprint target ID
 * @property {Object} payload - Normalized, validated payload
 * @property {number} order - Deterministic execution order (0-based)
 * @property {number} sourceIndex - Original plan operation index
 */

/**
 * Diagnostic entry for rejected operations or warnings
 * @typedef {Object} Diagnostic
 * @property {'error'|'warning'} level - Severity level
 * @property {string} code - Machine-readable error code
 * @property {string} message - Human-readable message
 * @property {string} [targetId] - Target ID if applicable
 * @property {number} [operationIndex] - Index of operation in plan
 * @property {Object} [details] - Additional context
 */

/**
 * Blueprint inspection metadata preserved for stale-inspection checks
 * Derived from Page Inspector blueprint v0.1 (serialize.js / inspect.js).
 * @typedef {Object} BlueprintMetadata
 * @property {string|null} version - Blueprint schema version (e.g., "0.1")
 * @property {number|null} epoch - Inspection epoch from blueprint.meta.epoch
 * @property {string} host - Page hostname from blueprint.meta.host
 * @property {string} title - Page title from blueprint.meta.title
 * @property {number[]|null} viewport - Viewport [width, height] from blueprint.meta.viewport
 * @property {string|null} colorScheme - Detected color scheme from blueprint.meta.colorScheme
 * @property {string|null} root - Root node ID from blueprint.root
 * @property {number} elementCount - Total nodes in blueprint.nodes
 */

/**
 * Validate and normalize class name
 * @param {string} className - Class name
 * @returns {{valid: boolean, normalized: string, warning?: string}} Validation result
 */
function validateClassName(className) {
  if (typeof className !== 'string') {
    return { valid: false, normalized: '', warning: 'Class name must be a string' };
  }

  const trimmed = className.trim();
  if (trimmed.length === 0) {
    return { valid: false, normalized: '', warning: 'Class name cannot be empty' };
  }

  // CSS identifiers: must start with letter, then letter/digit/hyphen/underscore
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(trimmed)) {
    return { valid: false, normalized: '', warning: 'Invalid CSS class name format' };
  }

  return { valid: true, normalized: trimmed };
}

/**
 * Validate and normalize attribute name
 * @param {string} attrName - Attribute name
 * @returns {{valid: boolean, normalized: string, warning?: string}} Validation result
 */
function validateAttributeName(attrName) {
  if (typeof attrName !== 'string') {
    return { valid: false, normalized: '', warning: 'Attribute name must be a string' };
  }

  const trimmed = attrName.trim().toLowerCase();
  if (trimmed.length === 0) {
    return { valid: false, normalized: '', warning: 'Attribute name cannot be empty' };
  }

  // HTML attribute names: no spaces, no special chars except hyphen, underscore, colon
  if (!/^[a-z][-_:.a-z0-9]*$/i.test(trimmed)) {
    return { valid: false, normalized: '', warning: 'Invalid attribute name format' };
  }

  // Enforce the single authoritative attribute allowlist from transform-plan.js.
  if (!ALLOWED_ATTRIBUTES.has(trimmed)) {
    return { valid: false, normalized: '', warning: `Attribute "${trimmed}" not in allowlist` };
  }

  return { valid: true, normalized: trimmed };
}

/**
 * Validate and normalize attribute value
 * @param {string} value - Attribute value
 * @returns {{valid: boolean, normalized: string, warning?: string}} Validation result
 */
function validateAttributeValue(value) {
  if (typeof value !== 'string') {
    return { valid: false, normalized: '', warning: 'Attribute value must be a string' };
  }

  const trimmed = value.trim();
  if (trimmed.length > 2000) {
    return { valid: false, normalized: '', warning: 'Attribute value exceeds maximum length (2000 chars)' };
  }

  return { valid: true, normalized: trimmed };
}

/**
 * Look up a node record in the Inspector blueprint's `nodes` map.
 * Uses own-property lookup so prototype keys never resolve.
 * @param {string} targetId - Target element ID (e.g. "e12")
 * @param {Object} blueprint - Inspector blueprint object
 * @returns {Object|null} Node record or null if absent
 */
function getBlueprintNode(targetId, blueprint) {
  if (!isPlainObject(blueprint) || !isPlainObject(blueprint.nodes)) {
    return null;
  }
  if (!hasOwn(blueprint.nodes, targetId)) {
    return null;
  }
  const node = blueprint.nodes[targetId];
  return isPlainObject(node) ? node : null;
}

/**
 * Validate Inspector blueprint structure (`v`, `meta`, `root`, `nodes`).
 * @param {Object} blueprint - Inspector blueprint object
 * @returns {Diagnostic[]} Validation diagnostics
 */
function validateBlueprintIntegrity(blueprint) {
  const diagnostics = [];

  if (!isPlainObject(blueprint)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_BLUEPRINT',
      message: 'Blueprint must be a non-null object',
      details: { receivedType: blueprint === null ? 'null' : Array.isArray(blueprint) ? 'array' : typeof blueprint }
    });
    return diagnostics;
  }

  if (!isPlainObject(blueprint.nodes)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_BLUEPRINT',
      message: 'Blueprint is missing or has invalid structure (expected "nodes" object map)',
      details: { blueprintKeys: Object.keys(blueprint) }
    });
    return diagnostics;
  }

  if (blueprint.v !== undefined && (typeof blueprint.v !== 'string' || blueprint.v.trim().length === 0)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_BLUEPRINT',
      message: 'Blueprint "v" field must be a non-empty string when provided',
      details: { version: blueprint.v }
    });
  }

  if (blueprint.meta !== undefined && !isPlainObject(blueprint.meta)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_BLUEPRINT',
      message: 'Blueprint "meta" field must be an object when provided',
      details: { receivedType: blueprint.meta === null ? 'null' : Array.isArray(blueprint.meta) ? 'array' : typeof blueprint.meta }
    });
  }

  const nodeIds = Object.keys(blueprint.nodes);
  if (nodeIds.length === 0) {
    diagnostics.push({
      level: 'error',
      code: 'EMPTY_BLUEPRINT',
      message: 'Blueprint contains no nodes',
      details: { elementCount: 0 }
    });
    return diagnostics;
  }

  let malformedNodeCount = 0;
  let invalidIdCount = 0;
  for (const id of nodeIds) {
    if (typeof id !== 'string' || id.trim().length === 0) {
      invalidIdCount++;
    }
    if (!isPlainObject(blueprint.nodes[id])) {
      malformedNodeCount++;
    }
  }

  if (invalidIdCount > 0) {
    diagnostics.push({
      level: 'error',
      code: 'MISSING_ELEMENT_IDS',
      message: `${invalidIdCount} node(s) have empty or invalid ID key`,
      details: { invalidCount: invalidIdCount }
    });
  }

  if (malformedNodeCount > 0) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_BLUEPRINT',
      message: `${malformedNodeCount} node entry(ies) in blueprint.nodes are malformed (expected objects)`,
      details: { malformedCount: malformedNodeCount }
    });
  }

  if (blueprint.root !== undefined && blueprint.root !== null) {
    if (typeof blueprint.root !== 'string' || !hasOwn(blueprint.nodes, blueprint.root)) {
      diagnostics.push({
        level: 'error',
        code: 'INVALID_BLUEPRINT',
        message: `Blueprint "root" reference "${String(blueprint.root)}" does not exist in blueprint.nodes`,
        details: { root: blueprint.root }
      });
    }
  }

  return diagnostics;
}

/**
 * Validate and compile `plan.global` (`colorScheme`, `cssVariables`).
 * Preserves V1 `global.cssVariables` definitions while enforcing CSS security checks.
 * Inline custom properties (`--*`) in `operation.set` remain deferred to V2.
 * @param {Object|undefined} globalPlan - Raw plan.global object
 * @returns {{ global: CompiledGlobal, diagnostics: Diagnostic[] }}
 */
function compileGlobal(globalPlan) {
  const global = {};
  const diagnostics = [];

  if (globalPlan === undefined) {
    return { global, diagnostics };
  }

  if (!isPlainObject(globalPlan)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_GLOBAL_CONFIG',
      message: '"global" must be a non-null object'
    });
    return { global, diagnostics };
  }

  if (globalPlan.colorScheme !== undefined) {
    if (typeof globalPlan.colorScheme !== 'string' || !ALLOWED_COLOR_SCHEMES.has(globalPlan.colorScheme)) {
      diagnostics.push({
        level: 'error',
        code: 'INVALID_COLOR_SCHEME',
        message: `Invalid global.colorScheme value: "${String(globalPlan.colorScheme)}"`,
        details: { value: globalPlan.colorScheme, allowed: [...ALLOWED_COLOR_SCHEMES] }
      });
    } else {
      global.colorScheme = globalPlan.colorScheme;
    }
  }

  if (globalPlan.cssVariables !== undefined) {
    if (!isPlainObject(globalPlan.cssVariables)) {
      diagnostics.push({
        level: 'error',
        code: 'INVALID_CSS_VARIABLES',
        message: '"global.cssVariables" must be a non-null object'
      });
    } else {
      const normalizedVars = {};
      for (const [name, value] of Object.entries(globalPlan.cssVariables)) {
        if (!CSS_VARIABLE_NAME_REGEX.test(name)) {
          diagnostics.push({
            level: 'error',
            code: 'INVALID_CSS_VARIABLE_NAME',
            message: `Invalid CSS custom property name "${name}" (must start with "--" and contain only letters, digits, "_", or "-")`,
            details: { property: name }
          });
          continue;
        }

        const valueResult = validateCssValue(name, value);
        if (!valueResult.valid) {
          diagnostics.push({
            level: 'error',
            code: 'INVALID_CSS_VARIABLE_VALUE',
            message: `Invalid value for global CSS variable "${name}": ${valueResult.warning}`,
            details: { property: name, value }
          });
          continue;
        }

        normalizedVars[name] = valueResult.normalized;
      }

      if (Object.keys(normalizedVars).length > 0) {
        global.cssVariables = normalizedVars;
      }
    }
  }

  return { global, diagnostics };
}

/**
 * Detect conflicting operations on the same target.
 * Reports at most one conflict per unique conflict instance.
 * Uses the original plan operationIndex (sourceIndex) for diagnostics.
 * @param {CompiledInstruction[]} instructions - Compiled instructions
 * @returns {Diagnostic[]} Conflict diagnostics
 */
function detectConflicts(instructions) {
  const conflicts = [];
  const targetOps = new Map();

  // Group operations by target
  for (const instr of instructions) {
    const key = instr.targetId;
    if (!targetOps.has(key)) {
      targetOps.set(key, []);
    }
    targetOps.get(key).push(instr);
  }

  // Check for conflicts within each target
  for (const [targetId, ops] of targetOps) {
    if (ops.length <= 1) continue;

    // 1. Multiple style operations on same target - mergeable but warn
    const styleOps = ops.filter(o => o.type === 'style');
    if (styleOps.length > 1) {
      // Report once using the last operation's sourceIndex
      const lastStyle = styleOps[styleOps.length - 1];
      conflicts.push({
        level: 'warning',
        code: 'CONFLICT_MULTIPLE_STYLE',
        message: `Multiple style operations on target "${targetId}" - later operations may override earlier ones`,
        targetId,
        operationIndex: lastStyle.sourceIndex,
        details: { count: styleOps.length }
      });
    }

    // 2. addClass and removeClass for same class - potentially conflicting
    const classOps = ops.filter(o => o.type === 'addClass' || o.type === 'removeClass');
    const seenClassConflicts = new Set();
    for (const op of classOps) {
      const className = op.payload.className;
      const oppositeType = op.type === 'addClass' ? 'removeClass' : 'addClass';
      if (ops.some(o => o.type === oppositeType && o.payload.className === className)) {
        // Key by class name within this target so one logical toggle conflict emits once.
        const conflictKey = className;
        if (!seenClassConflicts.has(conflictKey)) {
          seenClassConflicts.add(conflictKey);
          conflicts.push({
            level: 'warning',
            code: 'CONFLICT_CLASS_TOGGLE',
            message: `Target "${targetId}" has both addClass and removeClass for "${className}" - final state depends on order`,
            targetId,
            operationIndex: op.sourceIndex,
            details: { className }
          });
        }
      }
    }

    // 3. Multiple setAttr on same attribute - later wins
    const attrOps = ops.filter(o => o.type === 'setAttr');
    const attrNames = new Map();
    for (const op of attrOps) {
      const attrName = op.payload.name;
      if (attrNames.has(attrName)) {
        const firstOp = attrNames.get(attrName);
        conflicts.push({
          level: 'warning',
          code: 'CONFLICT_DUPLICATE_ATTR',
          message: `Multiple setAttr for "${attrName}" on target "${targetId}" - last operation wins`,
          targetId,
          operationIndex: op.sourceIndex,
          details: { attribute: attrName, firstOperationIndex: firstOp }
        });
      } else {
        attrNames.set(attrName, op.sourceIndex);
      }
    }

    // 4. setAttr and removeAttr on same attribute (once per attribute per target)
    const removeAttrOps = ops.filter(o => o.type === 'removeAttr');
    const seenAttrSetRemove = new Set();
    for (const setOp of attrOps) {
      const attrName = setOp.payload.name;
      if (seenAttrSetRemove.has(attrName)) continue;
      const matchingRemove = removeAttrOps.find(o => o.payload.name === attrName);
      if (matchingRemove) {
        seenAttrSetRemove.add(attrName);
        conflicts.push({
          level: 'warning',
          code: 'CONFLICT_ATTR_SET_REMOVE',
          message: `Target "${targetId}" has both setAttr and removeAttr for "${attrName}" - final state depends on order`,
          targetId,
          operationIndex: setOp.sourceIndex,
          details: { attribute: attrName }
        });
      }
    }
  }

  return conflicts;
}

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Build own-property policy metadata options for a target ID.
 *
 * Trust boundary:
 * - Never reads `blueprint.targetMeta` or any planner/plan fields.
 * - Accepts only ordinary plain objects (`Object.prototype`) or null-prototype
 *   objects for `compilerOptions`, and checks own properties exclusively.
 * - In production `background.js`, `options` is omitted so metadata comes
 *   strictly from conservative `classifyBlueprintNode()` (never decorative,
 *   never treats `hasOwnText: false` as verified absence of accessible text).
 * - An optional internal seam (`options.getTargetMeta` or
 *   `options.targetMetaById`) exists for isolated unit tests and validated
 *   callers; candidate records are strictly checked via `validateTargetMeta()`.
 *   Note: shape validation alone does not authenticate caller provenance.
 */
function resolveTargetPolicyMetadata(targetId, blueprint, compilerOptions) {
  const validOptions = isStrictPlainObject(compilerOptions);
  const hasOwnGetTargetMeta =
    validOptions &&
    hasOwn(compilerOptions, 'getTargetMeta') &&
    typeof compilerOptions.getTargetMeta === 'function';
  const hasOwnTargetMetaById =
    validOptions &&
    hasOwn(compilerOptions, 'targetMetaById') &&
    isStrictPlainObject(compilerOptions.targetMetaById);
  const hasInternalSeam = hasOwnGetTargetMeta || hasOwnTargetMetaById;

  if (hasInternalSeam) {
    let candidate = null;
    if (hasOwnGetTargetMeta) {
      try {
        candidate = compilerOptions.getTargetMeta(targetId);
      } catch (_) {
        candidate = null;
      }
    } else if (hasOwn(compilerOptions.targetMetaById, targetId)) {
      candidate = compilerOptions.targetMetaById[targetId];
    }

    if (candidate && validateTargetMeta(candidate).valid) {
      const knownComplete = candidate.complete === true && candidate.protect === null;
      const metaOpts = {
        targetTier: candidate.tier,
        protect: candidate.protect,
        complete: candidate.complete,
      };
      if (knownComplete) {
        metaOpts.hasOwnText = candidate.hasOwnText;
      }
      return {
        metaOpts,
        effectiveTier: knownComplete || candidate.tier !== 'decorative' ? candidate.tier : null,
        evidenceStatus: knownComplete ? 'known-complete' : 'incomplete',
      };
    }

    return {
      metaOpts: {},
      effectiveTier: null,
      evidenceStatus: 'unknown',
    };
  }

  // Default conservative blueprint fallback (ignores any spoofed blueprint.targetMeta).
  const fallback = classifyBlueprintNode(targetId, blueprint);
  if (!fallback) {
    return {
      metaOpts: {},
      effectiveTier: null,
      evidenceStatus: 'unknown',
    };
  }

  // Serialized blueprints cannot prove absence of text (e.g. <label>, title,
  // descendants, aria-labelledby). Pass hasOwnText ONLY when verified true.
  const metaOpts = {
    targetTier: fallback.tier,
    protect: fallback.protect,
    complete: fallback.complete,
  };
  if (fallback.complete === true && fallback.protect === null && fallback.hasOwnText === true) {
    metaOpts.hasOwnText = true;
  }

  return {
    metaOpts,
    effectiveTier: fallback.tier,
    evidenceStatus: 'blueprint-fallback',
  };
}

function resolveExistingAttrsForTest(targetId, compilerOptions) {
  if (
    isStrictPlainObject(compilerOptions) &&
    hasOwn(compilerOptions, 'existingAttrsById') &&
    isStrictPlainObject(compilerOptions.existingAttrsById) &&
    hasOwn(compilerOptions.existingAttrsById, targetId) &&
    isStrictPlainObject(compilerOptions.existingAttrsById[targetId])
  ) {
    return compilerOptions.existingAttrsById[targetId];
  }
  return null;
}

function sortUniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const v of values) {
    if (typeof v === 'string' && v.length > 0 && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return out;
}

function mapPolicyFinding(finding, context = {}) {
  const diag = {
    level: finding.severity === 'error' ? 'error' : 'warning',
    code: finding.code,
    message: finding.message,
  };

  if (context.targetId !== undefined) diag.targetId = context.targetId;
  if (context.scope !== undefined) diag.scope = context.scope;
  if (context.operationIndex !== undefined) diag.operationIndex = context.operationIndex;

  const opIds = [];
  if (Array.isArray(finding.operationIds)) opIds.push(...finding.operationIds);
  if (typeof finding.operationId === 'string') opIds.push(finding.operationId);
  if (Array.isArray(context.operationIds)) opIds.push(...context.operationIds);
  const uniqueOpIds = sortUniqueStrings(opIds);
  if (uniqueOpIds.length > 0) diag.operationIds = uniqueOpIds;

  if (typeof finding.property === 'string') diag.property = finding.property;
  if (typeof finding.attribute === 'string') diag.attribute = finding.attribute;
  if (typeof finding.variable === 'string') diag.variable = finding.variable;
  if (typeof finding.referencedVariable === 'string') diag.referencedVariable = finding.referencedVariable;
  if (typeof finding.cycleKind === 'string') diag.cycleKind = finding.cycleKind;
  if (typeof context.evidenceStatus === 'string') diag.evidenceStatus = context.evidenceStatus;
  if (hasOwn(finding, 'targetTier') && finding.targetTier !== undefined) {
    diag.targetTier = finding.targetTier;
  }
  if (finding.requiresRuntimeVerification === true || context.requiresRuntimeVerification === true) {
    diag.requiresRuntimeVerification = true;
  }

  const details = {};
  if (typeof finding.category === 'string') details.category = finding.category;
  if (Array.isArray(finding.properties)) details.properties = [...finding.properties];
  if (Array.isArray(finding.existingStateAttrs)) details.existingStateAttrs = [...finding.existingStateAttrs];
  if (typeof finding.previouslyNamed === 'boolean') details.previouslyNamed = finding.previouslyNamed;
  if (typeof finding.metadataStatus === 'string') details.metadataStatus = finding.metadataStatus;
  if (Object.keys(details).length > 0) diag.details = details;

  return diag;
}

/**
 * Evaluate valid compiled instructions and global CSS variables against
 * preservation-policy.js without mutating instructions or blueprint.
 *
 * - Style ops are evaluated both individually and per-target merged (so later
 *   safe overrides never erase earlier destructive violations, and split
 *   multi-op attacks are caught).
 * - Attribute ops are evaluated via evaluateMergedTargetAttributes() (preserves
 *   both individual per-op findings and final-state combined findings).
 * - Class ops (`addClass` / `removeClass`) cannot be evaluated statically
 *   because arbitrary site stylesheet effects require runtime verification.
 */
function evaluatePreservationPolicies(instructions, compiledGlobal, blueprint, compilerOptions) {
  const diagnostics = [];
  const cssVariables = isPlainObject(compiledGlobal?.cssVariables)
    ? compiledGlobal.cssVariables
    : {};

  // 1. Global CSS variable declaration graph.
  if (Object.keys(cssVariables).length > 0) {
    const globalEval = evaluateGlobalCssVariables(cssVariables);
    for (const f of globalEval.violations) {
      diagnostics.push(
        mapPolicyFinding(f, {
          scope: 'global',
          requiresRuntimeVerification: globalEval.requiresRuntimeVerification,
        })
      );
    }
    for (const f of globalEval.warnings) {
      diagnostics.push(
        mapPolicyFinding(f, {
          scope: 'global',
          requiresRuntimeVerification: true,
        })
      );
    }
    if (
      globalEval.requiresRuntimeVerification === true &&
      globalEval.violations.length === 0 &&
      globalEval.warnings.length === 0
    ) {
      diagnostics.push({
        level: 'warning',
        code: 'GLOBAL_CSS_VARS_REQUIRE_RUNTIME_VERIFICATION',
        message: globalEval.runtimeVerificationNote,
        scope: 'global',
        requiresRuntimeVerification: true,
        details: {
          category: 'runtime-verification',
          variables: sortUniqueStrings(Object.keys(cssVariables)),
        },
      });
    }
  }

  // 2. Group valid instructions by targetId in deterministic execution order.
  const ordered = [...instructions].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    if (a.sourceIndex !== b.sourceIndex) return a.sourceIndex - b.sourceIndex;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const byTarget = new Map();
  for (const instr of ordered) {
    let list = byTarget.get(instr.targetId);
    if (!list) {
      list = [];
      byTarget.set(instr.targetId, list);
    }
    list.push(instr);
  }

  const targetIds = [...byTarget.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const targetId of targetIds) {
    const targetInstrs = byTarget.get(targetId);
    const { metaOpts, effectiveTier, evidenceStatus } = resolveTargetPolicyMetadata(
      targetId,
      blueprint,
      compilerOptions
    );
    const styleInstrs = targetInstrs.filter((i) => i.type === OPERATION_TYPES.STYLE);
    const attrInstrs = targetInstrs.filter(
      (i) => i.type === OPERATION_TYPES.SET_ATTR || i.type === OPERATION_TYPES.REMOVE_ATTR
    );

    // Individual style instruction evaluation.
    for (const instr of styleInstrs) {
      const evalRes = evaluateStyleSet(instr.payload, {
        targetTier: effectiveTier,
        cssVariables,
      });
      for (const f of evalRes.violations) {
        diagnostics.push(
          mapPolicyFinding(f, {
            targetId,
            scope: 'target',
            operationIndex: instr.sourceIndex,
            operationIds: [instr.id],
            evidenceStatus,
          })
        );
      }
      for (const f of evalRes.warnings) {
        diagnostics.push(
          mapPolicyFinding(f, {
            targetId,
            scope: 'target',
            operationIndex: instr.sourceIndex,
            operationIds: [instr.id],
            evidenceStatus,
          })
        );
      }
    }

    // Merged per-target style evaluation (catches split multi-op combinations).
    if (styleInstrs.length > 1) {
      const mergedRes = evaluateMergedTargetStyles(
        styleInstrs.map((i) => ({ set: i.payload })),
        { targetTier: effectiveTier, cssVariables }
      );
      const sourceIndexByOpId = new Map();
      for (const instr of styleInstrs) {
        if (!sourceIndexByOpId.has(instr.id)) {
          sourceIndexByOpId.set(instr.id, instr.sourceIndex);
        }
      }
      const resolveStyleIndex = (opIds) => {
        const indices = opIds
          .map((id) => sourceIndexByOpId.get(id))
          .filter((idx) => typeof idx === 'number');
        if (indices.length > 0) return Math.min(...indices);
        return Math.min(...styleInstrs.map((i) => i.sourceIndex));
      };
      const attrOpsForFinding = (f) => {
        if (typeof f.property === 'string') {
          const matching = styleInstrs
            .filter((i) => hasOwn(i.payload, f.property))
            .map((i) => i.id);
          if (matching.length > 0) return matching;
        }
        if (Array.isArray(f.properties) && f.properties.length > 0) {
          const propSet = new Set(f.properties);
          const matching = styleInstrs
            .filter((i) => Object.keys(i.payload).some((p) => propSet.has(p)))
            .map((i) => i.id);
          if (matching.length > 0) return matching;
        }
        return styleInstrs.map((i) => i.id);
      };

      for (const f of mergedRes.violations) {
        const opIds = attrOpsForFinding(f);
        diagnostics.push(
          mapPolicyFinding(f, {
            targetId,
            scope: 'target',
            operationIndex: resolveStyleIndex(opIds),
            operationIds: opIds,
            evidenceStatus,
          })
        );
      }
      for (const f of mergedRes.warnings) {
        const opIds = attrOpsForFinding(f);
        diagnostics.push(
          mapPolicyFinding(f, {
            targetId,
            scope: 'target',
            operationIndex: resolveStyleIndex(opIds),
            operationIds: opIds,
            evidenceStatus,
          })
        );
      }
    }

    // Attribute evaluation (both individual per-op and final-state combined).
    if (attrInstrs.length > 0) {
      const existingAttrs = resolveExistingAttrsForTest(targetId, compilerOptions);
      const attrPolicyOpts = { ...metaOpts };
      if (existingAttrs) {
        attrPolicyOpts.existingAttrs = existingAttrs;
      }

      const sourceIndexByOpId = new Map();
      for (const instr of attrInstrs) {
        if (!sourceIndexByOpId.has(instr.id)) {
          sourceIndexByOpId.set(instr.id, instr.sourceIndex);
        }
      }
      const resolveIndex = (f) => {
        if (typeof f.operationId === 'string' && sourceIndexByOpId.has(f.operationId)) {
          return sourceIndexByOpId.get(f.operationId);
        }
        if (Array.isArray(f.operationIds)) {
          const indices = f.operationIds
            .map((id) => sourceIndexByOpId.get(id))
            .filter((idx) => typeof idx === 'number');
          if (indices.length > 0) return Math.min(...indices);
        }
        return Math.min(...attrInstrs.map((i) => i.sourceIndex));
      };

      const attrEval = evaluateMergedTargetAttributes(attrInstrs, attrPolicyOpts);
      for (const f of attrEval.violations) {
        diagnostics.push(
          mapPolicyFinding(f, {
            targetId,
            scope: 'target',
            operationIndex: resolveIndex(f),
            evidenceStatus,
          })
        );
      }
      for (const f of attrEval.warnings) {
        diagnostics.push(
          mapPolicyFinding(f, {
            targetId,
            scope: 'target',
            operationIndex: resolveIndex(f),
            evidenceStatus,
          })
        );
      }
    }
  }

  return diagnostics;
}

const METADATA_STATUS_RANK = new Map([
  ['known-complete', 0],
  ['incomplete', 1],
  ['unknown', 2],
]);

function cloneDiagnosticDetails(details) {
  if (!isPlainObject(details)) return undefined;
  const copy = { ...details };
  for (const key of ['properties', 'existingStateAttrs', 'variables']) {
    if (Array.isArray(details[key])) {
      copy[key] = sortUniqueStrings(details[key]);
    }
  }
  return copy;
}

function mergeDiagnosticDetails(existing, incoming) {
  if (!isPlainObject(incoming)) return existing;
  if (!isPlainObject(existing)) return cloneDiagnosticDetails(incoming);

  const merged = { ...existing };
  for (const key of ['properties', 'existingStateAttrs', 'variables']) {
    if (Array.isArray(existing[key]) || Array.isArray(incoming[key])) {
      merged[key] = sortUniqueStrings([
        ...(Array.isArray(existing[key]) ? existing[key] : []),
        ...(Array.isArray(incoming[key]) ? incoming[key] : []),
      ]);
    }
  }

  if (typeof incoming.firstOperationIndex === 'number') {
    if (
      typeof merged.firstOperationIndex !== 'number' ||
      incoming.firstOperationIndex < merged.firstOperationIndex
    ) {
      merged.firstOperationIndex = incoming.firstOperationIndex;
    }
  }

  if (typeof incoming.metadataStatus === 'string') {
    if (typeof merged.metadataStatus !== 'string') {
      merged.metadataStatus = incoming.metadataStatus;
    } else {
      const existingRank = METADATA_STATUS_RANK.get(merged.metadataStatus) ?? 2;
      const incomingRank = METADATA_STATUS_RANK.get(incoming.metadataStatus) ?? 2;
      if (incomingRank > existingRank) {
        merged.metadataStatus = incoming.metadataStatus;
      }
    }
  }

  for (const [key, val] of Object.entries(incoming)) {
    if (merged[key] === undefined && val !== undefined) {
      merged[key] = Array.isArray(val) ? [...val] : val;
    }
  }

  return merged;
}

/**
 * Deterministically deduplicate diagnostics without discarding operation
 * attribution (`operationIds` are merged via sorted unique union, and the
 * earliest `operationIndex` is preserved). Compatible `details` fields such as
 * `properties`, `existingStateAttrs`, `variables`, `firstOperationIndex`, and
 * `metadataStatus` are merged deterministically.
 */
function deduplicateDiagnostics(diagnostics) {
  const byKey = new Map();
  const out = [];

  for (const diag of diagnostics) {
    const scope = diag.scope ?? (diag.targetId ? 'target' : '');
    const prop = diag.property ?? diag.details?.property ?? '';
    const attr = diag.attribute ?? diag.details?.attribute ?? '';
    const variable = diag.variable ?? diag.details?.variable ?? '';
    const key = [
      diag.level,
      diag.code,
      scope,
      diag.targetId ?? '',
      prop,
      attr,
      variable,
    ].join('|');

    const existing = byKey.get(key);
    if (!existing) {
      const copy = { ...diag };
      if (Array.isArray(diag.operationIds)) {
        copy.operationIds = sortUniqueStrings(diag.operationIds);
      }
      if (isPlainObject(diag.details)) {
        copy.details = cloneDiagnosticDetails(diag.details);
      }
      byKey.set(key, copy);
      out.push(copy);
      continue;
    }

    if (
      typeof diag.operationIndex === 'number' &&
      (typeof existing.operationIndex !== 'number' || diag.operationIndex < existing.operationIndex)
    ) {
      existing.operationIndex = diag.operationIndex;
    }

    if (Array.isArray(diag.operationIds) || Array.isArray(existing.operationIds)) {
      existing.operationIds = sortUniqueStrings([
        ...(Array.isArray(existing.operationIds) ? existing.operationIds : []),
        ...(Array.isArray(diag.operationIds) ? diag.operationIds : []),
      ]);
    }

    if (existing.requiresRuntimeVerification !== true && diag.requiresRuntimeVerification === true) {
      existing.requiresRuntimeVerification = true;
    }
    if (!existing.referencedVariable && diag.referencedVariable) {
      existing.referencedVariable = diag.referencedVariable;
    }
    if (!existing.cycleKind && diag.cycleKind) {
      existing.cycleKind = diag.cycleKind;
    }
    if (!existing.evidenceStatus && diag.evidenceStatus) {
      existing.evidenceStatus = diag.evidenceStatus;
    }
    if (!hasOwn(existing, 'targetTier') && hasOwn(diag, 'targetTier') && diag.targetTier !== undefined) {
      existing.targetTier = diag.targetTier;
    }
    if (isPlainObject(diag.details)) {
      existing.details = mergeDiagnosticDetails(existing.details, diag.details);
    }
  }

  return out;
}

/**
 * Compile a validated transformation plan into executable instructions
 *
 * @param {Object} plan - Validated transformation plan (from AI planner)
 * @param {Object} blueprint - Page blueprint from inspection
 * @param {Object} [options={}] - Optional internal test seam (never read from plan/blueprint)
 * @returns {CompileResult} Compilation result with instructions and diagnostics
 */
export function compilePlan(plan, blueprint, options = {}) {
  const diagnostics = [];
  const instructions = [];
  let operationOrder = 0;

  // 1. Validate plan structure using existing validator
  const { valid: planValid, errors: planErrors } = validatePlan(plan);
  if (!planValid) {
    for (const error of planErrors) {
      diagnostics.push({
        level: 'error',
        code: 'PLAN_VALIDATION_FAILED',
        message: error,
        details: { validationErrors: planErrors }
      });
    }
    return {
      success: false,
      instructions: [],
      global: {},
      diagnostics,
      blueprintMetadata: extractBlueprintMetadata(blueprint)
    };
  }

  // 2. Enforce operation count limit
  const operations = plan.operations || [];
  if (operations.length > MAX_OPERATIONS) {
    diagnostics.push({
      level: 'error',
      code: 'OPERATION_LIMIT_EXCEEDED',
      message: `Plan exceeds maximum of ${MAX_OPERATIONS} operations (got ${operations.length})`,
      details: { maxOperations: MAX_OPERATIONS, actualCount: operations.length }
    });
    return {
      success: false,
      instructions: [],
      global: {},
      diagnostics,
      blueprintMetadata: extractBlueprintMetadata(blueprint)
    };
  }

  // 3. Validate Inspector blueprint structure (`nodes` map, `v`, `meta`, `root`)
  const blueprintDiagnostics = validateBlueprintIntegrity(blueprint);
  diagnostics.push(...blueprintDiagnostics);
  if (blueprintDiagnostics.some(d => d.level === 'error')) {
    return {
      success: false,
      instructions: [],
      global: {},
      diagnostics,
      blueprintMetadata: extractBlueprintMetadata(blueprint)
    };
  }

  // 4. Validate and preserve global transformations (colorScheme, cssVariables)
  const { global: compiledGlobal, diagnostics: globalDiagnostics } = compileGlobal(plan.global);
  diagnostics.push(...globalDiagnostics);

  // 5. Process each operation in order (deterministic)
  for (let i = 0; i < operations.length; i++) {
    const op = operations[i];
    const opDiagnostics = [];
    let compiled = null;

    // Verify target exists in blueprint.nodes and is not protected
    if (!op.target || typeof op.target !== 'string') {
      opDiagnostics.push({
        level: 'error',
        code: 'MISSING_TARGET',
        message: `Operation ${i} missing target ID`,
        operationIndex: i
      });
    } else {
      const targetNode = getBlueprintNode(op.target, blueprint);
      if (!targetNode) {
        opDiagnostics.push({
          level: 'error',
          code: 'TARGET_NOT_FOUND',
          message: `Target element "${op.target}" not found in blueprint`,
          targetId: op.target,
          operationIndex: i,
          details: { availableCount: Object.keys(blueprint.nodes).length }
        });
      } else if (hasOwn(targetNode, 'p') && targetNode.p !== null) {
        const isKnownReason = typeof targetNode.p === 'string' && isValidProtectValue(targetNode.p);
        opDiagnostics.push({
          level: 'error',
          code: isKnownReason ? 'PROTECTED_TARGET' : 'INVALID_TARGET_PROTECTION',
          message: isKnownReason
            ? `Target element "${op.target}" is protected (${targetNode.p}) and cannot be modified`
            : `Target element "${op.target}" has malformed protection metadata (${String(targetNode.p)}) and cannot be modified`,
          targetId: op.target,
          operationIndex: i,
          details: { protectionReason: targetNode.p }
        });
      }
    }

    // Validate operation type (op field from plan)
    const opType = op.op;
    const validOpTypes = Object.values(OPERATION_TYPES);
    if (!opType || !validOpTypes.includes(opType)) {
      opDiagnostics.push({
        level: 'error',
        code: 'INVALID_OPERATION_TYPE',
        message: `Operation ${i} has invalid type: "${opType}". Allowed: ${validOpTypes.join(', ')}`,
        targetId: op.target,
        operationIndex: i
      });
    }

    // If target/type validation failed, skip payload validation
    if (opDiagnostics.some(d => d.level === 'error')) {
      diagnostics.push(...opDiagnostics);
      continue;
    }

    // Validate and normalize payload based on operation type
    try {
      switch (opType) {
        case OPERATION_TYPES.STYLE: {
          const stylePayload = op.set || {};
          if (typeof stylePayload !== 'object' || stylePayload === null || Array.isArray(stylePayload)) {
            opDiagnostics.push({
              level: 'error',
              code: 'INVALID_STYLE_PAYLOAD',
              message: 'Style "set" must be a non-null object',
              targetId: op.target,
              operationIndex: i
            });
            break;
          }

          const styleEntries = Object.entries(stylePayload);
          if (styleEntries.length === 0) {
            opDiagnostics.push({
              level: 'error',
              code: 'EMPTY_STYLE_SET',
              message: 'Style operation must have at least one CSS property',
              targetId: op.target,
              operationIndex: i
            });
            break;
          }

          const normalizedStyles = {};
          let hasValidProperty = false;

          for (const [prop, value] of styleEntries) {
            // Validate CSS value (includes escape decoding for dangerous patterns)
            // Note: Inline custom properties (--) in operation.set are deferred to V2.
            // V1 supports global.cssVariables in the plan for defining variables,
            // and standard CSS properties can reference them via var(--name).
            // validatePlan() rejects --* properties in operation.set at the plan level.
            const valueResult = validateCssValue(prop, value);
            if (!valueResult.valid) {
              opDiagnostics.push({
                level: 'error',
                code: 'INVALID_CSS_VALUE',
                message: `Invalid value for "${prop}": ${valueResult.warning}`,
                targetId: op.target,
                operationIndex: i,
                details: { property: prop, value }
              });
              continue;
            }

            // Store with original camelCase property name (engine will use camelCase)
            normalizedStyles[prop] = valueResult.normalized;
            hasValidProperty = true;
          }

          if (!hasValidProperty) {
            opDiagnostics.push({
              level: 'error',
              code: 'NO_VALID_STYLE_PROPERTIES',
              message: 'No valid CSS properties after validation',
              targetId: op.target,
              operationIndex: i
            });
            break;
          }

          compiled = {
            id: `style-${i}`,
            type: 'style',
            targetId: op.target,
            payload: normalizedStyles,
            order: operationOrder++,
            sourceIndex: i
          };
          break;
        }

        case OPERATION_TYPES.ADD_CLASS:
        case OPERATION_TYPES.REMOVE_CLASS: {
          const className = op.class;
          const classResult = validateClassName(className);
          if (!classResult.valid) {
            opDiagnostics.push({
              level: 'error',
              code: 'INVALID_CLASS_NAME',
              message: classResult.warning,
              targetId: op.target,
              operationIndex: i,
              details: { className }
            });
            break;
          }

          compiled = {
            id: `${opType === OPERATION_TYPES.ADD_CLASS ? 'addClass' : 'removeClass'}-${i}`,
            type: opType === OPERATION_TYPES.ADD_CLASS ? 'addClass' : 'removeClass',
            targetId: op.target,
            payload: { className: classResult.normalized },
            order: operationOrder++,
            sourceIndex: i
          };
          break;
        }

        case OPERATION_TYPES.SET_ATTR: {
          const attrsPayload = op.attrs || {};
          if (typeof attrsPayload !== 'object' || attrsPayload === null || Array.isArray(attrsPayload)) {
            opDiagnostics.push({
              level: 'error',
              code: 'INVALID_ATTRS_PAYLOAD',
              message: 'setAttr "attrs" must be a non-null object',
              targetId: op.target,
              operationIndex: i
            });
            break;
          }

          const attrEntries = Object.entries(attrsPayload);
          if (attrEntries.length === 0) {
            opDiagnostics.push({
              level: 'error',
              code: 'EMPTY_ATTRS_SET',
              message: 'setAttr operation must have at least one attribute',
              targetId: op.target,
              operationIndex: i
            });
            break;
          }

          // setAttr in plan can set multiple attrs, compiler produces one instruction per attr
          let hasValidAttr = false;
          let subIndex = 0;
          for (const [name, value] of attrEntries) {
            const nameResult = validateAttributeName(name);
            if (!nameResult.valid) {
              opDiagnostics.push({
                level: 'error',
                code: 'INVALID_ATTRIBUTE_NAME',
                message: nameResult.warning,
                targetId: op.target,
                operationIndex: i,
                details: { name }
              });
              continue;
            }

            const valueResult = validateAttributeValue(value);
            if (!valueResult.valid) {
              opDiagnostics.push({
                level: 'error',
                code: 'INVALID_ATTRIBUTE_VALUE',
                message: valueResult.warning,
                targetId: op.target,
                operationIndex: i,
                details: { name: nameResult.normalized, value }
              });
              continue;
            }

            hasValidAttr = true;
            instructions.push({
              id: `setAttr-${i}-${subIndex}`,
              type: 'setAttr',
              targetId: op.target,
              payload: { name: nameResult.normalized, value: valueResult.normalized },
              order: operationOrder++,
              sourceIndex: i
            });
            subIndex++;
          }

          if (!hasValidAttr) {
            // All attrs were invalid - errors already added
            break;
          }
          // Skip the normal add since we already added individual instructions
          continue;
        }

        case OPERATION_TYPES.REMOVE_ATTR: {
          const attrsArray = op.attrs || [];
          if (!Array.isArray(attrsArray) || attrsArray.length === 0) {
            opDiagnostics.push({
              level: 'error',
              code: 'INVALID_ATTRS_PAYLOAD',
              message: 'removeAttr "attrs" must be a non-empty array',
              targetId: op.target,
              operationIndex: i
            });
            break;
          }

          let hasValidAttr = false;
          let subIndex = 0;
          for (const name of attrsArray) {
            const nameResult = validateAttributeName(name);
            if (!nameResult.valid) {
              opDiagnostics.push({
                level: 'error',
                code: 'INVALID_ATTRIBUTE_NAME',
                message: nameResult.warning,
                targetId: op.target,
                operationIndex: i,
                details: { name }
              });
              continue;
            }

            hasValidAttr = true;
            instructions.push({
              id: `removeAttr-${i}-${subIndex}`,
              type: 'removeAttr',
              targetId: op.target,
              payload: { name: nameResult.normalized },
              order: operationOrder++,
              sourceIndex: i
            });
            subIndex++;
          }

          if (!hasValidAttr) {
            break;
          }
          continue;
        }

        default:
          opDiagnostics.push({
            level: 'error',
            code: 'UNSUPPORTED_OPERATION_TYPE',
            message: `Operation type "${opType}" not supported by compiler`,
            targetId: op.target,
            operationIndex: i
          });
      }
    } catch (e) {
      opDiagnostics.push({
        level: 'error',
        code: 'PAYLOAD_VALIDATION_ERROR',
        message: `Payload validation failed: ${e instanceof Error ? e.message : 'Unknown error'}`,
        targetId: op.target,
        operationIndex: i
      });
    }

    // Add operation diagnostics
    diagnostics.push(...opDiagnostics);

    // Add compiled instruction if valid (for style, addClass, removeClass)
    if (compiled) {
      instructions.push(compiled);
    }
  }

  // 6. Preservation policy evaluation (individual, per-target merged, and global variables)
  const policyDiagnostics = evaluatePreservationPolicies(
    instructions,
    compiledGlobal,
    blueprint,
    options
  );
  diagnostics.push(...policyDiagnostics);

  // 7. Detect conflicts among valid instructions
  const conflictDiagnostics = detectConflicts(instructions);
  diagnostics.push(...conflictDiagnostics);

  // 8. Deduplicate diagnostics deterministically without losing operation attribution
  const finalDiagnostics = deduplicateDiagnostics(diagnostics);

  // 9. Determine overall success
  const errorCount = finalDiagnostics.filter(d => d.level === 'error').length;
  const hasGlobalChanges = Boolean(compiledGlobal.colorScheme) ||
    Boolean(compiledGlobal.cssVariables && Object.keys(compiledGlobal.cssVariables).length > 0);
  const success = (instructions.length > 0 || hasGlobalChanges) && errorCount === 0;

  return {
    success,
    instructions,
    global: compiledGlobal,
    diagnostics: finalDiagnostics,
    blueprintMetadata: extractBlueprintMetadata(blueprint)
  };
}

/**
 * Extract blueprint metadata from an Inspector v0.1 blueprint for stale-inspection checks.
 * @param {Object} blueprint - Page blueprint produced by inspect()
 * @returns {BlueprintMetadata} Inspection metadata
 */
function extractBlueprintMetadata(blueprint) {
  const meta = isPlainObject(blueprint?.meta) ? blueprint.meta : null;
  const nodeCount = isPlainObject(blueprint?.nodes) ? Object.keys(blueprint.nodes).length : 0;
  const viewport = Array.isArray(meta?.viewport) &&
    meta.viewport.length === 2 &&
    meta.viewport.every(n => typeof n === 'number' && Number.isFinite(n))
    ? [meta.viewport[0], meta.viewport[1]]
    : null;

  return {
    version: typeof blueprint?.v === 'string' ? blueprint.v : null,
    epoch: typeof meta?.epoch === 'number' && Number.isFinite(meta.epoch) ? meta.epoch : null,
    host: typeof meta?.host === 'string' ? meta.host : '',
    title: typeof meta?.title === 'string' ? meta.title : '',
    viewport,
    colorScheme: typeof meta?.colorScheme === 'string' ? meta.colorScheme : null,
    root: typeof blueprint?.root === 'string' ? blueprint.root : null,
    elementCount: nodeCount
  };
}

/**
 * Serialize compile result for storage/transmission
 * @param {CompileResult} result - Compilation result
 * @returns {string} JSON string
 */
export function serializeCompileResult(result) {
  return JSON.stringify(result, null, 2);
}

/**
 * Validate deserialized compile result structure.
 * @param {Object} obj - Parsed JSON object
 * @returns {{valid: boolean, errors: string[]}} Validation result
 */
export function validateCompileResultStructure(obj) {
  const errors = [];

  if (!obj || typeof obj !== 'object') {
    return { valid: false, errors: ['Deserialized result must be an object'] };
  }

  if (typeof obj.success !== 'boolean') {
    errors.push('Missing or invalid "success" field (must be boolean)');
  }

  const validOpTypes = new Set(Object.values(OPERATION_TYPES));

  if (!Array.isArray(obj.instructions)) {
    errors.push('Missing or invalid "instructions" field (must be array)');
  } else {
    for (let i = 0; i < obj.instructions.length; i++) {
      const instr = obj.instructions[i];
      if (!isPlainObject(instr)) {
        errors.push(`instructions[${i}]: must be an object`);
        continue;
      }
      if (typeof instr.id !== 'string' || instr.id.trim().length === 0) {
        errors.push(`instructions[${i}].id: must be non-empty string`);
      }
      if (typeof instr.type !== 'string' || !validOpTypes.has(instr.type)) {
        errors.push(`instructions[${i}].type: unsupported operation type "${String(instr.type)}"`);
      }
      if (typeof instr.targetId !== 'string' || !/^e\d+$/.test(instr.targetId)) {
        errors.push(`instructions[${i}].targetId: must be a blueprint ID (e.g., "e12")`);
      }
      if (typeof instr.order !== 'number' || !Number.isInteger(instr.order) || instr.order < 0) {
        errors.push(`instructions[${i}].order: must be a non-negative integer`);
      }
      if (typeof instr.sourceIndex !== 'number' || !Number.isInteger(instr.sourceIndex) || instr.sourceIndex < 0) {
        errors.push(`instructions[${i}].sourceIndex: must be a non-negative integer`);
      }

      if (!isPlainObject(instr.payload)) {
        errors.push(`instructions[${i}].payload: must be object`);
        continue;
      }

      switch (instr.type) {
        case OPERATION_TYPES.STYLE: {
          const entries = Object.entries(instr.payload);
          if (entries.length === 0) {
            errors.push(`instructions[${i}].payload: style payload must contain at least one property`);
          }
          for (const [prop, value] of entries) {
            if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
              errors.push(`instructions[${i}].payload.${prop}: disallowed CSS property`);
              continue;
            }
            const valueResult = validateCssValue(prop, value);
            if (!valueResult.valid) {
              errors.push(`instructions[${i}].payload.${prop}: ${valueResult.warning}`);
            }
          }
          break;
        }

        case OPERATION_TYPES.ADD_CLASS:
        case OPERATION_TYPES.REMOVE_CLASS: {
          const classResult = validateClassName(instr.payload.className);
          if (!classResult.valid) {
            errors.push(`instructions[${i}].payload.className: ${classResult.warning}`);
          }
          break;
        }

        case OPERATION_TYPES.SET_ATTR: {
          const nameResult = validateAttributeName(instr.payload.name);
          if (!nameResult.valid) {
            errors.push(`instructions[${i}].payload.name: ${nameResult.warning}`);
          }
          const valueResult = validateAttributeValue(instr.payload.value);
          if (!valueResult.valid) {
            errors.push(`instructions[${i}].payload.value: ${valueResult.warning}`);
          }
          break;
        }

        case OPERATION_TYPES.REMOVE_ATTR: {
          const nameResult = validateAttributeName(instr.payload.name);
          if (!nameResult.valid) {
            errors.push(`instructions[${i}].payload.name: ${nameResult.warning}`);
          }
          break;
        }
      }
    }
  }

  if (!isPlainObject(obj.global)) {
    errors.push('Missing or invalid "global" field (must be object)');
  } else {
    if (obj.global.colorScheme !== undefined &&
        (typeof obj.global.colorScheme !== 'string' || !ALLOWED_COLOR_SCHEMES.has(obj.global.colorScheme))) {
      errors.push('global.colorScheme: invalid value');
    }
    if (obj.global.cssVariables !== undefined) {
      if (!isPlainObject(obj.global.cssVariables)) {
        errors.push('global.cssVariables: must be object');
      } else {
        for (const [key, value] of Object.entries(obj.global.cssVariables)) {
          if (!CSS_VARIABLE_NAME_REGEX.test(key)) {
            errors.push(`global.cssVariables.${key}: invalid custom property name`);
            continue;
          }
          const valueResult = validateCssValue(key, value);
          if (!valueResult.valid) {
            errors.push(`global.cssVariables.${key}: ${valueResult.warning}`);
          }
        }
      }
    }
  }

  if (!Array.isArray(obj.diagnostics)) {
    errors.push('Missing or invalid "diagnostics" field (must be array)');
  } else {
    for (let i = 0; i < obj.diagnostics.length; i++) {
      const diag = obj.diagnostics[i];
      if (!diag || typeof diag !== 'object') {
        errors.push(`diagnostics[${i}]: must be an object`);
        continue;
      }
      if (diag.level !== 'error' && diag.level !== 'warning') {
        errors.push(`diagnostics[${i}].level: must be "error" or "warning"`);
      }
      if (typeof diag.code !== 'string') errors.push(`diagnostics[${i}].code: must be string`);
      if (typeof diag.message !== 'string') errors.push(`diagnostics[${i}].message: must be string`);
    }
  }

  if (!isPlainObject(obj.blueprintMetadata)) {
    errors.push('Missing or invalid "blueprintMetadata" field (must be object)');
  } else {
    const meta = obj.blueprintMetadata;
    if (meta.version !== null && typeof meta.version !== 'string') {
      errors.push('blueprintMetadata.version: must be string or null');
    }
    if (meta.epoch !== null && (typeof meta.epoch !== 'number' || !Number.isFinite(meta.epoch))) {
      errors.push('blueprintMetadata.epoch: must be finite number or null');
    }
    if (typeof meta.host !== 'string') errors.push('blueprintMetadata.host: must be string');
    if (typeof meta.title !== 'string') errors.push('blueprintMetadata.title: must be string');
    if (meta.viewport !== null &&
        (!Array.isArray(meta.viewport) || meta.viewport.length !== 2 || !meta.viewport.every(n => typeof n === 'number' && Number.isFinite(n)))) {
      errors.push('blueprintMetadata.viewport: must be [number, number] or null');
    }
    if (meta.colorScheme !== null && typeof meta.colorScheme !== 'string') {
      errors.push('blueprintMetadata.colorScheme: must be string or null');
    }
    if (meta.root !== null && typeof meta.root !== 'string') {
      errors.push('blueprintMetadata.root: must be string or null');
    }
    if (typeof meta.elementCount !== 'number' || !Number.isFinite(meta.elementCount)) {
      errors.push('blueprintMetadata.elementCount: must be finite number');
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Deserialize compile result with validation.
 * @param {string} json - JSON string
 * @returns {CompileResult} Compilation result
 * @throws {Error} If JSON is invalid or structure doesn't match CompileResult
 */
export function deserializeCompileResult(json) {
  if (typeof json !== 'string') {
    throw new Error('deserializeCompileResult: input must be a string');
  }

  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    throw new Error(`deserializeCompileResult: invalid JSON - ${e instanceof Error ? e.message : 'Unknown error'}`);
  }

  const { valid, errors } = validateCompileResultStructure(parsed);
  if (!valid) {
    throw new Error(`deserializeCompileResult: invalid compile result structure - ${errors.join('; ')}`);
  }

  return parsed;
}