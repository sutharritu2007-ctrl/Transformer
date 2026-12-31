/**
 * transform-engine.js
 *
 * Stage 3B: Pure Transformation Engine
 *
 * Executes validated, compiled transformation results against live DOM elements
 * resolved strictly through the Page Inspector's WeakRef reference registry.
 *
 * Guarantees:
 * - Zero Chrome extension API, AI provider, or popup dependencies.
 * - Zero selector lookups, heuristics, or fallback target substitution.
 * - Zero innerHTML, eval, Function, or arbitrary JS execution.
 * - Reuses authoritative validators from transform-compiler.js and transform-plan.js.
 * - Rechecks runtime element protection via safety.js classifyElement().
 * - Captures first-touch undo snapshots with WeakRefs and detects external style edits.
 */

import { OPERATION_TYPES, isPlainObject, decodeCssEscapes } from './transform-plan.js';
import { validateCompileResultStructure } from './transform-compiler.js';
import { classifyElement } from './safety.js';
import {
  evaluateStyleSet,
  evaluateMergedTargetStyles,
  evaluateMergedTargetAttributes,
  evaluateGlobalCssVariables,
  POLICY_THRESHOLDS,
} from './preservation-policy.js';
import { validateTargetMeta } from './target-tier.js';

const ROOT_TARGET_KEY = '__root__';
const IMPORTANT_PATTERN = /!\s*important\b/i;

// Exact return contract of safety.js classifyElement():
//   { action: 'skip' | 'keep', descend: boolean, protect: null | 'frame' | 'editable' | 'sensitive' }
const VALID_SAFETY_ACTIONS = new Set(['skip', 'keep']);
const VALID_SAFETY_PROTECTS = new Set(['frame', 'editable', 'sensitive']);

/**
 * Strictly validate a return value from safety.js classifyElement().
 * Fails closed for missing fields, empty objects, primitives, or unexpected values.
 * @param {unknown} decision
 * @returns {boolean}
 */
function isValidSafetyDecision(decision) {
  if (!isPlainObject(decision)) return false;
  if (!Object.prototype.hasOwnProperty.call(decision, 'action') || !VALID_SAFETY_ACTIONS.has(decision.action)) {
    return false;
  }
  if (!Object.prototype.hasOwnProperty.call(decision, 'descend') || typeof decision.descend !== 'boolean') {
    return false;
  }
  if (!Object.prototype.hasOwnProperty.call(decision, 'protect')) {
    return false;
  }
  if (decision.protect !== null && !VALID_SAFETY_PROTECTS.has(decision.protect)) {
    return false;
  }
  return true;
}

/**
 * Convert camelCase JS style property name to CSS kebab-case.
 * Handles vendor prefixes (webkit*, moz*, ms*).
 * @param {string} prop
 * @returns {string}
 */
function camelToKebab(prop) {
  const converted = prop.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
  if (prop.startsWith('webkit') || prop.startsWith('moz') || prop.startsWith('ms')) {
    return '-' + converted;
  }
  return converted;
}

/**
 * Check whether a CSS value attempts to include `!important` (including basic escape forms).
 * @param {string} value
 * @returns {boolean}
 */
function containsImportant(value) {
  if (typeof value !== 'string') return false;
  return IMPORTANT_PATTERN.test(decodeCssEscapes(value));
}

/**
 * Validate that a registry exposes the minimal contract required by the Engine.
 * @param {unknown} registry
 * @returns {boolean}
 */
function isValidRegistry(registry) {
  return (
    typeof registry === 'object' &&
    registry !== null &&
    typeof registry.resolve === 'function' &&
    Number.isInteger(registry.epoch)
  );
}

/**
 * Validate that a rootElement supports inline style mutations and attribute snapshots.
 * @param {unknown} el
 * @returns {boolean}
 */
function isValidStyleElement(el) {
  return (
    typeof el === 'object' &&
    el !== null &&
    typeof el.hasAttribute === 'function' &&
    typeof el.getAttribute === 'function' &&
    typeof el.setAttribute === 'function' &&
    typeof el.removeAttribute === 'function' &&
    typeof el.style === 'object' &&
    el.style !== null &&
    typeof el.style.getPropertyValue === 'function' &&
    typeof el.style.getPropertyPriority === 'function' &&
    typeof el.style.setProperty === 'function' &&
    typeof el.style.removeProperty === 'function'
  );
}

/**
 * Read a complete inline style snapshot from an element.
 * @param {Element} el
 * @returns {{ existed: boolean, value: string|null, cssText: string }}
 */
function readStyleSnapshot(el) {
  const existed = el.hasAttribute('style');
  const value = existed ? el.getAttribute('style') : null;
  const cssText = typeof el.style?.cssText === 'string' ? el.style.cssText : '';
  return { existed, value, cssText };
}

/**
 * Compare two style snapshots for equality.
 * @param {{ existed: boolean, value: string|null, cssText: string }} a
 * @param {{ existed: boolean, value: string|null, cssText: string }} b
 * @returns {boolean}
 */
function styleSnapshotsEqual(a, b) {
  return a.existed === b.existed && a.value === b.value && a.cssText === b.cssText;
}

function readAttrSnapshot(el, attrName) {
  const existed = Boolean(el.hasAttribute(attrName));
  const value = existed ? el.getAttribute(attrName) : null;
  return { existed, value };
}

function attrSnapshotsEqual(a, b) {
  return a.existed === b.existed && a.value === b.value;
}

function isValidClassSnapshot(snap) {
  return (
    isPlainObject(snap) &&
    hasOwn(snap, 'originalPresent') &&
    typeof snap.originalPresent === 'boolean' &&
    hasOwn(snap, 'expectedPresent') &&
    typeof snap.expectedPresent === 'boolean'
  );
}

function isValidAttrSnapshot(snap) {
  return (
    isPlainObject(snap) &&
    hasOwn(snap, 'original') &&
    isPlainObject(snap.original) &&
    typeof snap.original.existed === 'boolean' &&
    (snap.original.value === null || typeof snap.original.value === 'string') &&
    hasOwn(snap, 'expected') &&
    isPlainObject(snap.expected) &&
    typeof snap.expected.existed === 'boolean' &&
    (snap.expected.value === null || typeof snap.expected.value === 'string')
  );
}

/**
 * Build a preflight failure report (zero DOM mutations, no undo record).
 * @param {string} code
 * @param {string} message
 * @param {Object} [details]
 * @param {number|null} [epoch]
 * @returns {Object}
 */
function preflightFailure(code, message, details = undefined, epoch = null) {
  const error = details !== undefined ? { code, message, details } : { code, message };
  return {
    success: false,
    phase: 'preflight',
    status: 'failed',
    epoch,
    appliedCount: 0,
    noopCount: 0,
    failedCount: 0,
    globalResults: [],
    results: [],
    error,
    undoRecord: null,
  };
}

// Exact attributes inspected by preservation-policy.js attribute evaluator.
const EXISTING_ATTRS_TO_READ = Object.freeze([
  'aria-hidden',
  'aria-disabled',
  'aria-label',
  'aria-labelledby',
  'role',
  'tabindex',
]);

const METADATA_STATUS_RANK = new Map([
  ['known-complete', 0],
  ['incomplete', 1],
  ['unknown', 2],
]);

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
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

/**
 * Resolve trusted, epoch-bound target metadata exclusively from the live
 * Inspector registry (`registry.getMeta(targetId)`).
 *
 * Never reads metadata embedded in CompileResult, blueprint objects, or
 * planner fields. Missing, malformed, incomplete, protected, or throwing
 * metadata reads fail closed (never defaulting to `decorative`).
 */
function resolveLiveTargetMetadata(targetId, registry) {
  if (!registry || typeof registry.getMeta !== 'function') {
    return {
      metaOpts: {},
      effectiveTier: null,
      evidenceStatus: 'unknown',
    };
  }

  let candidate = null;
  try {
    candidate = registry.getMeta(targetId);
  } catch (_) {
    return {
      metaOpts: {},
      effectiveTier: null,
      evidenceStatus: 'unknown',
    };
  }

  let valid = false;
  try {
    valid = Boolean(candidate && isStrictPlainObject(candidate) && validateTargetMeta(candidate).valid);
  } catch (_) {
    valid = false;
  }

  if (!valid) {
    return {
      metaOpts: {},
      effectiveTier: null,
      evidenceStatus: 'unknown',
    };
  }

  // Only explicit own `protect: null` with `complete === true` counts as known-complete.
  const hasOwnProtect = hasOwn(candidate, 'protect');
  const protectIsNull = hasOwnProtect && candidate.protect === null;
  const knownComplete = hasOwn(candidate, 'complete') && candidate.complete === true && protectIsNull;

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

/**
 * Read only the relevant accessibility attributes from the live DOM element
 * without mutating anything. Respects safety.js protection checks so
 * protected/skipped elements are never inspected.
 */
function readLiveExistingAttrs(targetId, registry) {
  let el = null;
  try {
    el = registry.resolve(targetId);
  } catch (_) {
    return null;
  }

  if (!el) return null;

  try {
    if (el.isConnected === false) return null;
  } catch (_) {
    return null;
  }

  let safety;
  try {
    safety = classifyElement(el);
  } catch (_) {
    return null;
  }

  if (!isValidSafetyDecision(safety) || safety.action === 'skip' || safety.protect !== null) {
    return null;
  }

  if (typeof el.hasAttribute !== 'function' || typeof el.getAttribute !== 'function') {
    return null;
  }

  try {
    const existing = {};
    let foundAny = false;
    for (const attrName of EXISTING_ATTRS_TO_READ) {
      if (el.hasAttribute(attrName)) {
        const val = el.getAttribute(attrName);
        if (typeof val === 'string') {
          existing[attrName] = val;
          foundAny = true;
        }
      }
    }
    return foundAny ? existing : null;
  } catch (_) {
    return null;
  }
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
 * Evaluate all global CSS variables, individual instructions, merged per-target
 * style and attribute states, and class runtime-verification notices BEFORE
 * any DOM mutation occurs.
 */
function evaluateEnginePreservationPolicies(sortedInstructions, globalPlan, registry) {
  const diagnostics = [];
  const cssVariables = isPlainObject(globalPlan?.cssVariables)
    ? globalPlan.cssVariables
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

  // 2. Group sorted instructions by targetId in deterministic execution order.
  const byTarget = new Map();
  for (const instr of sortedInstructions) {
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
    const { metaOpts, effectiveTier, evidenceStatus } = resolveLiveTargetMetadata(targetId, registry);

    const styleInstrs = targetInstrs.filter((i) => i.type === OPERATION_TYPES.STYLE);
    const attrInstrs = targetInstrs.filter(
      (i) => i.type === OPERATION_TYPES.SET_ATTR || i.type === OPERATION_TYPES.REMOVE_ATTR
    );
    const classInstrs = targetInstrs.filter(
      (i) => i.type === OPERATION_TYPES.ADD_CLASS || i.type === OPERATION_TYPES.REMOVE_CLASS
    );

    // Individual style instruction evaluation (later reversals never erase earlier errors).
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

    // Attribute evaluation using actual live DOM attributes (no caller-supplied attrs).
    if (attrInstrs.length > 0) {
      const existingAttrs = readLiveExistingAttrs(targetId, registry);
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

    // Class operations cannot be verified statically against arbitrary site stylesheets.
    for (const instr of classInstrs) {
      diagnostics.push({
        level: 'warning',
        code: 'CLASS_OP_REQUIRES_RUNTIME_VERIFICATION',
        message: `Class operation "${instr.type}" ("${instr.payload.className}") cannot be statically verified against site stylesheets; runtime verification is required`,
        targetId,
        scope: 'target',
        operationIndex: instr.sourceIndex,
        operationIds: [instr.id],
        evidenceStatus,
        requiresRuntimeVerification: true,
        details: {
          category: 'runtime-verification',
          className: instr.payload.className,
        },
      });
    }
  }

  return deduplicateDiagnostics(diagnostics);
}

// ============================================================================
// Stage 3D.2C.4: Runtime Baseline Capture, Verification & Scoped Rollback
// ============================================================================

const SIMPLE_NAMED_COLORS = Object.freeze({
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  transparent: [0, 0, 0, 0],
});

function parseComputedColor(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!v) return null;
  if (hasOwn(SIMPLE_NAMED_COLORS, v)) return SIMPLE_NAMED_COLORS[v];

  const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(v);
  if (rgbMatch) {
    const body = rgbMatch[1].trim();
    let parts;
    let alphaStr = null;
    if (body.includes('/')) {
      const [rgbPart, aPart] = body.split('/');
      parts = rgbPart.trim().split(/\s+/);
      alphaStr = aPart.trim();
    } else if (body.includes(',')) {
      parts = body.split(',').map((s) => s.trim());
      if (parts.length === 4) alphaStr = parts[3];
    } else {
      parts = body.split(/\s+/);
    }
    if (parts.length < 3) return null;
    const nums = parts.slice(0, 3).map((p) => Number(p));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    const alpha = alphaStr === null ? 1 : Number(alphaStr);
    if (!Number.isFinite(alpha)) return null;
    return [Math.round(nums[0]), Math.round(nums[1]), Math.round(nums[2]), alpha];
  }

  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return [
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16),
        h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1,
      ];
    }
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
      h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    ];
  }

  return null;
}

function colorsVisuallyEqual(aStr, bStr) {
  const a = parseComputedColor(aStr);
  const b = parseComputedColor(bStr);
  if (!a || !b) return false;
  if (a[3] <= 0 || b[3] <= 0) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && Math.abs(a[3] - b[3]) < 0.05;
}

function resolveGetComputedStyleFn(context, el) {
  if (isPlainObject(context) && typeof context.getComputedStyle === 'function') {
    return context.getComputedStyle;
  }
  const win = el?.ownerDocument?.defaultView || globalThis;
  if (win && typeof win.getComputedStyle === 'function') {
    return win.getComputedStyle.bind(win);
  }
  return null;
}

function getViewportBounds(context, el) {
  if (
    isPlainObject(context) &&
    Number.isFinite(context.viewportWidth) &&
    context.viewportWidth > 0 &&
    Number.isFinite(context.viewportHeight) &&
    context.viewportHeight > 0
  ) {
    return { width: context.viewportWidth, height: context.viewportHeight };
  }
  const win = el?.ownerDocument?.defaultView || globalThis;
  const width = Number.isFinite(win?.innerWidth) && win.innerWidth > 0 ? win.innerWidth : null;
  const height = Number.isFinite(win?.innerHeight) && win.innerHeight > 0 ? win.innerHeight : null;
  return { width, height };
}

function readComputedProp(style, camelName, kebabName) {
  if (!style) return null;
  if (typeof style.getPropertyValue === 'function') {
    const val = style.getPropertyValue(kebabName);
    if (typeof val === 'string' && val.trim().length > 0) return val.trim().toLowerCase();
  }
  const direct = style[camelName] ?? style[kebabName];
  return typeof direct === 'string' && direct.trim().length > 0 ? direct.trim().toLowerCase() : null;
}

function isOffscreenRect(rect, computed, viewport) {
  if (!rect) return false;
  const pos = computed?.position;
  if (
    Math.abs(rect.left) >= POLICY_THRESHOLDS.EXTREME_OFFSET_PX ||
    Math.abs(rect.top) >= POLICY_THRESHOLDS.EXTREME_OFFSET_PX
  ) {
    return true;
  }
  if (
    (pos === 'fixed' || pos === 'absolute') &&
    viewport?.width !== null &&
    viewport?.height !== null &&
    rect.width > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX &&
    rect.height > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX
  ) {
    if (
      rect.right <= 0 ||
      rect.bottom <= 0 ||
      rect.left >= viewport.width ||
      rect.top >= viewport.height
    ) {
      return true;
    }
  }
  return false;
}

function isOverlayObstructing(rect, computed, viewport) {
  if (!rect || !computed || !viewport || viewport.width === null || viewport.height === null) {
    return false;
  }
  if (computed.position !== 'fixed' && computed.position !== 'absolute') return false;
  if (computed.display === 'none' || computed.visibility === 'hidden' || computed.visibility === 'collapse') {
    return false;
  }
  if (computed.pointerEvents === 'none') return false;
  const z = computed.zIndex && /^[+-]?\d+$/.test(computed.zIndex) ? Number(computed.zIndex) : 0;
  if (z < POLICY_THRESHOLDS.OVERLAY_MIN_Z_INDEX) return false;
  const coverageRatio = POLICY_THRESHOLDS.OVERLAY_MIN_VIEWPORT_PCT / 100;
  return (
    rect.width >= viewport.width * coverageRatio &&
    rect.height >= viewport.height * coverageRatio
  );
}

function computeSnapshotFlags(snapshot, viewport) {
  const computed = snapshot.computed;
  const rect = snapshot.rect;
  const attrs = snapshot.attrs;

  const opacityNum =
    computed?.opacity !== null && computed?.opacity !== undefined && computed.opacity !== ''
      ? Number(computed.opacity)
      : null;
  const finiteOpacity = opacityNum !== null && Number.isFinite(opacityNum) ? opacityNum : null;

  const ariaHidden = (attrs?.['aria-hidden'] || '').trim().toLowerCase() === 'true';
  const ariaDisabled = (attrs?.['aria-disabled'] || '').trim().toLowerCase() === 'true';
  const roleVal = (attrs?.role || '').trim().toLowerCase();
  const presentationRole = roleVal === 'presentation' || roleVal === 'none';
  const tabRaw = (attrs?.tabindex || '').trim();
  const negativeTabindex = /^[+-]?\d+$/.test(tabRaw) && Number(tabRaw) < 0;
  const hasAccessibleName =
    Boolean(attrs?.['aria-label'] && attrs['aria-label'].trim().length > 0) ||
    Boolean(attrs?.['aria-labelledby'] && attrs['aria-labelledby'].trim().length > 0);

  return {
    hiddenDisplay: computed?.display === 'none',
    hiddenVisibility: computed?.visibility === 'hidden' || computed?.visibility === 'collapse',
    opacity: finiteOpacity,
    zeroOpacity: finiteOpacity !== null && finiteOpacity <= POLICY_THRESHOLDS.MIN_OPACITY,
    lowOpacity: finiteOpacity !== null && finiteOpacity < POLICY_THRESHOLDS.MIN_INTERACTIVE_OPACITY,
    collapsed: Boolean(
      rect &&
      (rect.width <= POLICY_THRESHOLDS.COLLAPSED_SIZE_PX ||
        rect.height <= POLICY_THRESHOLDS.COLLAPSED_SIZE_PX)
    ),
    meaningfulBox: Boolean(
      rect &&
      rect.width > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX &&
      rect.height > POLICY_THRESHOLDS.COLLAPSED_SIZE_PX
    ),
    sameColor: Boolean(
      computed?.color &&
      computed?.backgroundColor &&
      colorsVisuallyEqual(computed.color, computed.backgroundColor)
    ),
    offscreen: isOffscreenRect(rect, computed, viewport),
    overlayObstructing: isOverlayObstructing(rect, computed, viewport),
    ariaHidden,
    ariaDisabled,
    presentationRole,
    negativeTabindex,
    hasAccessibleName,
  };
}

/**
 * Capture a bounded, read-only runtime snapshot of a single element.
 * Respects safety.js protection checks so protected/sensitive/skipped elements
 * are never inspected.
 */
function captureElementSnapshot(el, targetId, registry, context, scope = 'target') {
  const { metaOpts, effectiveTier, evidenceStatus } =
    scope === 'target'
      ? resolveLiveTargetMetadata(targetId, registry)
      : { metaOpts: {}, effectiveTier: null, evidenceStatus: 'root-element' };

  const base = {
    targetId,
    scope,
    targetTier: effectiveTier,
    evidenceStatus,
    hasOwnText: hasOwn(metaOpts, 'hasOwnText') ? metaOpts.hasOwnText : null,
    skippedProtected: false,
    connected: false,
    hasComputedStyle: false,
    computed: null,
    hasRect: false,
    rect: null,
    attrs: null,
    flags: null,
  };

  if (!el) return base;

  try {
    base.connected = el.isConnected !== false;
  } catch (_) {
    base.connected = false;
    return base;
  }

  if (!base.connected) return base;

  if (scope === 'target') {
    let safety;
    try {
      safety = classifyElement(el);
    } catch (_) {
      base.skippedProtected = true;
      return base;
    }
    if (!isValidSafetyDecision(safety) || safety.action === 'skip' || safety.protect !== null) {
      base.skippedProtected = true;
      return base;
    }
  }

  // Attributes (relevant accessibility attributes only)
  if (typeof el.hasAttribute === 'function' && typeof el.getAttribute === 'function') {
    try {
      const attrs = {};
      for (const attrName of EXISTING_ATTRS_TO_READ) {
        if (el.hasAttribute(attrName)) {
          const val = el.getAttribute(attrName);
          if (typeof val === 'string') attrs[attrName] = val;
        }
      }
      base.attrs = attrs;
    } catch (_) {
      base.attrs = null;
    }
  }

  // Computed styles
  const getCS = resolveGetComputedStyleFn(context, el);
  if (getCS) {
    try {
      const cs = getCS(el);
      if (cs && typeof cs === 'object') {
        base.hasComputedStyle = true;
        base.computed = {
          display: readComputedProp(cs, 'display', 'display'),
          visibility: readComputedProp(cs, 'visibility', 'visibility'),
          opacity: readComputedProp(cs, 'opacity', 'opacity'),
          color: readComputedProp(cs, 'color', 'color'),
          backgroundColor: readComputedProp(cs, 'backgroundColor', 'background-color'),
          position: readComputedProp(cs, 'position', 'position'),
          zIndex: readComputedProp(cs, 'zIndex', 'z-index'),
          pointerEvents: readComputedProp(cs, 'pointerEvents', 'pointer-events'),
        };
      }
    } catch (_) {
      base.hasComputedStyle = false;
      base.computed = null;
    }
  }

  // Bounding rectangle
  if (typeof el.getBoundingClientRect === 'function') {
    try {
      const r = el.getBoundingClientRect();
      if (
        r &&
        Number.isFinite(r.left) &&
        Number.isFinite(r.top) &&
        Number.isFinite(r.right) &&
        Number.isFinite(r.bottom) &&
        Number.isFinite(r.width) &&
        Number.isFinite(r.height)
      ) {
        base.hasRect = true;
        base.rect = {
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      }
    } catch (_) {
      base.hasRect = false;
      base.rect = null;
    }
  }

  const viewport = getViewportBounds(context, el);
  base.flags = computeSnapshotFlags(base, viewport);
  return base;
}

/**
 * Compare a target's after-snapshot against its own baseline snapshot.
 * Only newly introduced degradations are flagged — already-hidden or
 * already-degraded baseline elements are never treated as regressions.
 */
function compareSnapshots(before, after) {
  const findings = [];
  if (!before || before.skippedProtected || !before.connected) {
    return findings;
  }

  const targetId = before.targetId;
  const scope = before.scope;
  const tier = before.targetTier;
  const isDecorative = tier === 'decorative' && before.evidenceStatus === 'known-complete';
  const evidenceStatus = before.evidenceStatus;

  const pushFinding = (severity, code, message, beforeVal, afterVal) => {
    findings.push({
      targetId,
      scope,
      severity,
      code,
      message,
      before: beforeVal,
      after: afterVal,
      evidenceStatus,
      targetTier: tier,
    });
  };

  if (!after || !after.connected) {
    pushFinding(
      'unverifiable',
      'RUNTIME_TARGET_DISCONNECTED',
      `Target "${targetId}" became disconnected before runtime verification could complete`,
      { connected: true },
      { connected: false }
    );
    return findings;
  }

  if (!before.hasComputedStyle || !after.hasComputedStyle) {
    pushFinding(
      'unverifiable',
      'RUNTIME_COMPUTED_STYLE_UNAVAILABLE',
      `Computed style was unavailable for target "${targetId}"; visual regression checks could not run`,
      { hasComputedStyle: before.hasComputedStyle },
      { hasComputedStyle: after.hasComputedStyle }
    );
  } else {
    const bf = before.flags;
    const af = after.flags;
    const visualSeverity = isDecorative ? 'suspicious' : 'confirmed';

    if (!bf.hiddenDisplay && af.hiddenDisplay) {
      pushFinding(
        visualSeverity,
        isDecorative ? 'RUNTIME_DECORATIVE_HIDDEN' : 'RUNTIME_DISPLAY_NONE',
        `Target "${targetId}" changed from visible display ("${before.computed.display}") to display: none`,
        { display: before.computed.display },
        { display: after.computed.display }
      );
    }

    if (!bf.hiddenVisibility && af.hiddenVisibility) {
      pushFinding(
        visualSeverity,
        isDecorative ? 'RUNTIME_DECORATIVE_HIDDEN' : 'RUNTIME_VISIBILITY_HIDDEN',
        `Target "${targetId}" changed from visibility "${before.computed.visibility}" to "${after.computed.visibility}"`,
        { visibility: before.computed.visibility },
        { visibility: after.computed.visibility }
      );
    }

    if (!bf.zeroOpacity && af.zeroOpacity) {
      pushFinding(
        visualSeverity,
        isDecorative ? 'RUNTIME_DECORATIVE_HIDDEN' : 'RUNTIME_OPACITY_ZERO',
        `Target "${targetId}" opacity collapsed from ${bf.opacity} to ${af.opacity}`,
        { opacity: bf.opacity },
        { opacity: af.opacity }
      );
    } else if (
      tier === 'interactive' &&
      !bf.lowOpacity &&
      af.lowOpacity &&
      !af.zeroOpacity
    ) {
      pushFinding(
        'suspicious',
        'RUNTIME_INTERACTIVE_LOW_OPACITY',
        `Interactive target "${targetId}" opacity dropped from ${bf.opacity} to ${af.opacity}`,
        { opacity: bf.opacity },
        { opacity: af.opacity }
      );
    }

    if (!bf.sameColor && af.sameColor) {
      pushFinding(
        visualSeverity,
        isDecorative ? 'RUNTIME_DECORATIVE_HIDDEN' : 'RUNTIME_SAME_COLOR_CONCEALMENT',
        `Target "${targetId}" text color now matches background color ("${after.computed.color}")`,
        { color: before.computed.color, backgroundColor: before.computed.backgroundColor },
        { color: after.computed.color, backgroundColor: after.computed.backgroundColor }
      );
    }
  }

  if (!before.hasRect || !after.hasRect) {
    pushFinding(
      'unverifiable',
      'RUNTIME_RECT_UNAVAILABLE',
      `Bounding rectangle was unavailable for target "${targetId}"; geometry regression checks could not run`,
      { hasRect: before.hasRect },
      { hasRect: after.hasRect }
    );
  } else {
    const bf = before.flags;
    const af = after.flags;
    const geomSeverity = isDecorative ? 'suspicious' : 'confirmed';

    if (bf.meaningfulBox && af.collapsed && !af.hiddenDisplay) {
      pushFinding(
        geomSeverity,
        isDecorative ? 'RUNTIME_DECORATIVE_HIDDEN' : 'RUNTIME_BOX_COLLAPSED',
        `Target "${targetId}" collapsed from ${Math.round(before.rect.width)}x${Math.round(before.rect.height)} to ${Math.round(after.rect.width)}x${Math.round(after.rect.height)}`,
        { width: before.rect.width, height: before.rect.height },
        { width: after.rect.width, height: after.rect.height }
      );
    }

    if (bf.meaningfulBox && !bf.offscreen && af.offscreen && !af.hiddenDisplay) {
      pushFinding(
        geomSeverity,
        isDecorative ? 'RUNTIME_DECORATIVE_HIDDEN' : 'RUNTIME_OFFSCREEN_DISPLACEMENT',
        `Target "${targetId}" moved off-screen (left: ${Math.round(after.rect.left)}, top: ${Math.round(after.rect.top)})`,
        { left: before.rect.left, top: before.rect.top, position: before.computed?.position ?? null },
        { left: after.rect.left, top: after.rect.top, position: after.computed?.position ?? null }
      );
    }

    if (!bf.overlayObstructing && af.overlayObstructing) {
      pushFinding(
        'suspicious',
        'RUNTIME_INTERACTION_OBSTRUCTION',
        `Target "${targetId}" became a large positioned overlay with high z-index (${after.computed?.zIndex})`,
        { width: before.rect.width, height: before.rect.height, zIndex: before.computed?.zIndex ?? null },
        { width: after.rect.width, height: after.rect.height, zIndex: after.computed?.zIndex ?? null }
      );
    }
  }

  // Accessibility attribute checks (target scope only)
  if (scope === 'target' && before.attrs && after.attrs) {
    const bf = before.flags;
    const af = after.flags;
    const a11ySeverity = isDecorative ? 'suspicious' : 'confirmed';

    if (!bf.ariaHidden && af.ariaHidden) {
      pushFinding(
        a11ySeverity,
        'RUNTIME_A11Y_DEGRADATION',
        `Target "${targetId}" newly gained aria-hidden="true"`,
        { 'aria-hidden': before.attrs['aria-hidden'] ?? null },
        { 'aria-hidden': after.attrs['aria-hidden'] ?? null }
      );
    }
    if (!bf.presentationRole && af.presentationRole) {
      pushFinding(
        a11ySeverity,
        'RUNTIME_A11Y_DEGRADATION',
        `Target "${targetId}" newly gained semantic-stripping role="${after.attrs.role}"`,
        { role: before.attrs.role ?? null },
        { role: after.attrs.role ?? null }
      );
    }
    if (!bf.ariaDisabled && af.ariaDisabled && (tier === 'interactive' || tier === null)) {
      pushFinding(
        a11ySeverity,
        'RUNTIME_A11Y_DEGRADATION',
        `Target "${targetId}" newly gained aria-disabled="true"`,
        { 'aria-disabled': before.attrs['aria-disabled'] ?? null },
        { 'aria-disabled': after.attrs['aria-disabled'] ?? null }
      );
    }

    const lostName = bf.hasAccessibleName && !af.hasAccessibleName && before.hasOwnText !== true;
    const newlyNegTab = !bf.negativeTabindex && af.negativeTabindex;
    if (newlyNegTab && (lostName || af.presentationRole)) {
      pushFinding(
        a11ySeverity,
        'RUNTIME_A11Y_DEGRADATION',
        `Target "${targetId}" combined negative tabindex with accessible-name or role loss`,
        { tabindex: before.attrs.tabindex ?? null, hasAccessibleName: bf.hasAccessibleName },
        { tabindex: after.attrs.tabindex ?? null, hasAccessibleName: af.hasAccessibleName }
      );
    } else {
      if (newlyNegTab) {
        pushFinding(
          'suspicious',
          'RUNTIME_NEGATIVE_TABINDEX',
          `Target "${targetId}" newly gained negative tabindex="${after.attrs.tabindex}"`,
          { tabindex: before.attrs.tabindex ?? null },
          { tabindex: after.attrs.tabindex ?? null }
        );
      }
      if (lostName) {
        pushFinding(
          'suspicious',
          'RUNTIME_ACCESSIBLE_NAME_REMOVED',
          `Target "${targetId}" lost its accessible-name attribute without verified visible text`,
          { 'aria-label': before.attrs['aria-label'] ?? null, 'aria-labelledby': before.attrs['aria-labelledby'] ?? null },
          { 'aria-label': after.attrs['aria-label'] ?? null, 'aria-labelledby': after.attrs['aria-labelledby'] ?? null }
        );
      }
    }
  }

  return findings;
}

/**
 * Roll back the complete mutation group for a single target using existing
 * snapshots and expected-state conflict checks. Never overwrites external
 * inline-style edits made after the transformation.
 */
function rollbackTargetEntry(entryByElement, el, targetId) {
  const entry = entryByElement.get(el);
  if (!entry) {
    return {
      targetId,
      scope: 'target',
      status: 'skipped',
      restoredCount: 0,
      conflictCount: 0,
      failedCount: 0,
      results: [],
    };
  }

  if (el.isConnected === false) {
    return {
      targetId,
      scope: 'target',
      status: 'failed',
      restoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      results: [
        {
          targetId,
          category: 'element',
          status: 'failed',
          error: { code: 'TARGET_DISCONNECTED', message: `Element "${targetId}" is disconnected from the document` },
        },
      ],
    };
  }

  let restoredCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  const results = [];

  if (entry.style) {
    try {
      const current = readStyleSnapshot(el);
      if (!entry.style.expected || !styleSnapshotsEqual(current, entry.style.expected)) {
        conflictCount++;
        results.push({
          targetId,
          category: 'style',
          status: 'conflict',
          error: {
            code: 'ROLLBACK_STYLE_CONFLICT',
            message: `Inline style on "${targetId}" was modified externally; skipping destructive rollback`,
          },
        });
      } else {
        if (entry.style.original.existed) {
          el.setAttribute('style', entry.style.original.value ?? '');
        } else {
          el.removeAttribute('style');
        }
        entry.style = null;
        restoredCount++;
        results.push({ targetId, category: 'style', status: 'restored' });
      }
    } catch (err) {
      failedCount++;
      results.push({
        targetId,
        category: 'style',
        status: 'failed',
        error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  if (entry.classes instanceof Map && entry.classes.size > 0) {
    for (const [className, snap] of [...entry.classes.entries()]) {
      try {
        if (!isValidClassSnapshot(snap)) {
          failedCount++;
          results.push({
            targetId,
            category: 'class',
            name: className,
            status: 'failed',
            error: {
              code: 'INVALID_CLASS_SNAPSHOT',
              message: `Class snapshot for "${className}" on "${targetId}" is malformed`,
            },
          });
          continue;
        }
        if (snap.uncertain === true) {
          conflictCount++;
          results.push({
            targetId,
            category: 'class',
            name: className,
            status: 'conflict',
            error: {
              code: 'ROLLBACK_CLASS_CONFLICT',
              message: `Class "${className}" mutation outcome on "${targetId}" could not be verified; skipping destructive rollback`,
            },
          });
          continue;
        }
        const currentPresent = Boolean(el.classList.contains(className));
        if (currentPresent !== snap.expectedPresent) {
          conflictCount++;
          results.push({
            targetId,
            category: 'class',
            name: className,
            status: 'conflict',
            error: {
              code: 'ROLLBACK_CLASS_CONFLICT',
              message: `Class "${className}" on "${targetId}" was modified externally; skipping destructive rollback`,
            },
          });
          continue;
        }
        if (snap.originalPresent) {
          if (!currentPresent) el.classList.add(className);
        } else if (currentPresent) {
          el.classList.remove(className);
        }
        entry.classes.delete(className);
        restoredCount++;
        results.push({ targetId, category: 'class', name: className, status: 'restored' });
      } catch (err) {
        failedCount++;
        results.push({
          targetId,
          category: 'class',
          name: className,
          status: 'failed',
          error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
        });
      }
    }
  }

  if (entry.attrs instanceof Map && entry.attrs.size > 0) {
    for (const [attrName, snap] of [...entry.attrs.entries()]) {
      try {
        if (!isValidAttrSnapshot(snap)) {
          failedCount++;
          results.push({
            targetId,
            category: 'attr',
            name: attrName,
            status: 'failed',
            error: {
              code: 'INVALID_ATTR_SNAPSHOT',
              message: `Attribute snapshot for "${attrName}" on "${targetId}" is malformed`,
            },
          });
          continue;
        }
        if (snap.uncertain === true) {
          conflictCount++;
          results.push({
            targetId,
            category: 'attr',
            name: attrName,
            status: 'conflict',
            error: {
              code: 'ROLLBACK_ATTR_CONFLICT',
              message: `Attribute "${attrName}" mutation outcome on "${targetId}" could not be verified; skipping destructive rollback`,
            },
          });
          continue;
        }
        const current = readAttrSnapshot(el, attrName);
        if (!attrSnapshotsEqual(current, snap.expected)) {
          conflictCount++;
          results.push({
            targetId,
            category: 'attr',
            name: attrName,
            status: 'conflict',
            error: {
              code: 'ROLLBACK_ATTR_CONFLICT',
              message: `Attribute "${attrName}" on "${targetId}" was modified externally; skipping destructive rollback`,
            },
          });
          continue;
        }
        if (snap.original.existed) {
          el.setAttribute(attrName, snap.original.value ?? '');
        } else {
          el.removeAttribute(attrName);
        }
        entry.attrs.delete(attrName);
        restoredCount++;
        results.push({ targetId, category: 'attr', name: attrName, status: 'restored' });
      } catch (err) {
        failedCount++;
        results.push({
          targetId,
          category: 'attr',
          name: attrName,
          status: 'failed',
          error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
        });
      }
    }
  }

  // Remove entry from undoRecord only when every mutated part rolled back cleanly.
  if (!entry.style && entry.classes.size === 0 && entry.attrs.size === 0) {
    entryByElement.delete(el);
  }

  let status;
  if (failedCount === 0 && conflictCount === 0) {
    status = restoredCount > 0 ? 'rolled-back' : 'skipped';
  } else if (restoredCount > 0) {
    status = 'partial';
  } else if (conflictCount > 0 && failedCount === 0) {
    status = 'conflict';
  } else {
    status = 'failed';
  }

  return {
    targetId,
    scope: 'target',
    status,
    restoredCount,
    conflictCount,
    failedCount,
    results,
  };
}

/**
 * Roll back ONLY the global CSS variable declarations owned by this
 * transformation. Preserves all unrelated inline styles and custom properties
 * set by the page or user.
 */
function rollbackGlobalVariables(rootElement, globalVarChanges, rootColorSchemeApplied, entryByElement) {
  if (!rootElement || globalVarChanges.length === 0) {
    return {
      targetId: ROOT_TARGET_KEY,
      scope: 'global',
      status: 'skipped',
      restoredCount: 0,
      conflictCount: 0,
      failedCount: 0,
      results: [],
    };
  }

  if (rootElement.isConnected === false) {
    return {
      targetId: ROOT_TARGET_KEY,
      scope: 'global',
      status: 'failed',
      restoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      results: [
        {
          targetId: ROOT_TARGET_KEY,
          category: 'cssVariable',
          status: 'failed',
          error: { code: 'ROOT_DISCONNECTED', message: 'rootElement is disconnected from the document' },
        },
      ],
    };
  }

  const rootEntry = entryByElement.get(rootElement) || null;
  let rootStyleMatchedExpected = false;
  if (rootEntry?.style?.expected) {
    try {
      rootStyleMatchedExpected = styleSnapshotsEqual(readStyleSnapshot(rootElement), rootEntry.style.expected);
    } catch (_) {
      rootStyleMatchedExpected = false;
    }
  }

  let restoredCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  const results = [];

  for (const rec of globalVarChanges) {
    try {
      const currentVal = rootElement.style.getPropertyValue(rec.name);
      const currentPri = rootElement.style.getPropertyPriority(rec.name);
      if (currentVal !== rec.appliedValue || currentPri !== rec.appliedPriority) {
        conflictCount++;
        results.push({
          targetId: ROOT_TARGET_KEY,
          category: 'cssVariable',
          name: rec.name,
          status: 'conflict',
          error: {
            code: 'ROLLBACK_GLOBAL_VAR_CONFLICT',
            message: `Global CSS variable "${rec.name}" was modified externally; skipping overwrite`,
          },
        });
        continue;
      }

      if (rec.existed) {
        rootElement.style.setProperty(rec.name, rec.originalValue, rec.originalPriority);
      } else {
        rootElement.style.removeProperty(rec.name);
      }
      restoredCount++;
      results.push({ targetId: ROOT_TARGET_KEY, category: 'cssVariable', name: rec.name, status: 'restored' });
    } catch (err) {
      failedCount++;
      results.push({
        targetId: ROOT_TARGET_KEY,
        category: 'cssVariable',
        name: rec.name,
        status: 'failed',
        error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // Keep rootElement undo snapshot strictly accurate without masking external edits.
  if (rootEntry?.style && rootStyleMatchedExpected) {
    if (!rootColorSchemeApplied && conflictCount === 0 && failedCount === 0) {
      rootEntry.style = null;
      if (rootEntry.classes.size === 0 && rootEntry.attrs.size === 0) {
        entryByElement.delete(rootElement);
      }
    } else if (restoredCount > 0) {
      try {
        rootEntry.style.expected = readStyleSnapshot(rootElement);
      } catch (_) {
        // Keep previous snapshot on unexpected read failure.
      }
    }
  }

  let status;
  if (failedCount === 0 && conflictCount === 0) {
    status = restoredCount > 0 ? 'rolled-back' : 'skipped';
  } else if (restoredCount > 0) {
    status = 'partial';
  } else if (conflictCount > 0 && failedCount === 0) {
    status = 'conflict';
  } else {
    status = 'failed';
  }

  return {
    targetId: ROOT_TARGET_KEY,
    scope: 'global',
    status,
    restoredCount,
    conflictCount,
    failedCount,
    results,
  };
}

/**
 * Create a deterministic shallow-sorted copy of compiled instructions.
 * @param {Array<Object>} instructions
 * @returns {Array<Object>}
 */
function sortInstructions(instructions) {
  return [...instructions].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    if (a.sourceIndex !== b.sourceIndex) return a.sourceIndex - b.sourceIndex;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Execute a validated CompileResult against the live DOM using the Inspector registry.
 *
 * @param {Object} compileResult - Output of compilePlan() (or deserializeCompileResult())
 * @param {Object} context
 * @param {Object} context.registry - Active reference registry from inspect()
 * @param {number} context.expectedEpoch - Monotonic epoch expected for this execution
 * @param {string} [context.expectedHost] - Optional hostname guard (e.g., location.hostname)
 * @param {Element} [context.rootElement] - Root element for global changes (e.g., document.documentElement)
 * @returns {Object} ExecutionReport
 */
export function applyTransformation(compileResult, context = {}) {
  // --- Preflight: CompileResult shape & authoritative validation ----------
  if (!isPlainObject(compileResult)) {
    return preflightFailure('INVALID_COMPILE_RESULT', 'CompileResult must be a plain object');
  }

  const structureCheck = validateCompileResultStructure(compileResult);
  if (!structureCheck.valid) {
    return preflightFailure(
      'INVALID_COMPILE_RESULT',
      `CompileResult validation failed: ${structureCheck.errors.join('; ')}`,
      { errors: structureCheck.errors }
    );
  }

  if (compileResult.success !== true) {
    return preflightFailure(
      'COMPILATION_NOT_SUCCESSFUL',
      'Refusing to execute a CompileResult with success !== true'
    );
  }

  const errorDiagnostics = compileResult.diagnostics.filter((d) => d.level === 'error');
  if (errorDiagnostics.length > 0) {
    return preflightFailure(
      'COMPILE_ERRORS_PRESENT',
      `Refusing to execute a CompileResult containing ${errorDiagnostics.length} error diagnostic(s)`,
      { errorCodes: errorDiagnostics.map((d) => d.code) }
    );
  }

  // --- Preflight: registry, epoch, and host identity ----------------------
  const { registry, expectedEpoch, expectedHost, rootElement } = isPlainObject(context) ? context : {};

  if (!isValidRegistry(registry)) {
    return preflightFailure(
      'MISSING_REGISTRY',
      'A valid Inspector registry with resolve() and integer epoch is required'
    );
  }

  if (!Number.isInteger(expectedEpoch)) {
    return preflightFailure(
      'INVALID_EXPECTED_EPOCH',
      'expectedEpoch must be an integer'
    );
  }

  const compiledEpoch = compileResult.blueprintMetadata.epoch;
  if (!Number.isInteger(compiledEpoch)) {
    return preflightFailure(
      'MISSING_BLUEPRINT_EPOCH',
      'CompileResult blueprintMetadata.epoch must be an integer'
    );
  }

  if (registry.epoch !== expectedEpoch || compiledEpoch !== expectedEpoch) {
    return preflightFailure(
      'STALE_INSPECTION',
      `Inspection epoch mismatch (expected ${expectedEpoch}, registry ${registry.epoch}, compiled ${compiledEpoch})`,
      { expectedEpoch, registryEpoch: registry.epoch, compiledEpoch },
      expectedEpoch
    );
  }

  if (expectedHost !== undefined) {
    if (typeof expectedHost !== 'string') {
      return preflightFailure('INVALID_EXPECTED_HOST', 'expectedHost must be a string when provided', undefined, expectedEpoch);
    }
    if (compileResult.blueprintMetadata.host !== expectedHost) {
      return preflightFailure(
        'HOST_MISMATCH',
        `Hostname mismatch (expected "${expectedHost}", compiled "${compileResult.blueprintMetadata.host}")`,
        { expectedHost, compiledHost: compileResult.blueprintMetadata.host },
        expectedEpoch
      );
    }
  }

  // --- Preflight: rootElement requirement for global changes --------------
  const globalPlan = compileResult.global;
  const hasColorScheme = globalPlan.colorScheme !== undefined;
  const cssVarEntries = isPlainObject(globalPlan.cssVariables)
    ? Object.entries(globalPlan.cssVariables)
    : [];
  const hasGlobalChanges = hasColorScheme || cssVarEntries.length > 0;

  if (hasGlobalChanges) {
    if (!isValidStyleElement(rootElement)) {
      return preflightFailure(
        'INVALID_ROOT_ELEMENT',
        'A valid rootElement with style and attribute APIs is required for global transformations',
        undefined,
        expectedEpoch
      );
    }
    if (rootElement.isConnected === false) {
      return preflightFailure(
        'ROOT_DISCONNECTED',
        'rootElement is disconnected from the document',
        undefined,
        expectedEpoch
      );
    }
  }

  // --- Preflight: atomic preservation-policy enforcement (zero mutations) -
  const sortedInstructions = sortInstructions(compileResult.instructions);
  const policyDiagnostics = evaluateEnginePreservationPolicies(
    sortedInstructions,
    globalPlan,
    registry
  );
  const requiresRuntimeVerification = policyDiagnostics.some(
    (d) => d.requiresRuntimeVerification === true
  );
  const blockingPolicyDiagnostics = policyDiagnostics.filter((d) => d.level === 'error');
  if (blockingPolicyDiagnostics.length > 0) {
    const failure = preflightFailure(
      'PRESERVATION_POLICY_VIOLATION',
      `Preservation policy rejected ${blockingPolicyDiagnostics.length} violation(s) before applying any changes`,
      { errorCodes: sortUniqueStrings(blockingPolicyDiagnostics.map((d) => d.code)) },
      expectedEpoch
    );
    failure.diagnostics = policyDiagnostics;
    failure.requiresRuntimeVerification = requiresRuntimeVerification;
    return failure;
  }

  // --- Stage 3D.2C.4 Step 2: Capture bounded baseline BEFORE mutations ----
  const baselineByTarget = new Map(); // targetId -> { el, snapshot }
  const seenBaselineTargets = new Set();
  for (const instr of sortedInstructions) {
    if (seenBaselineTargets.has(instr.targetId)) continue;
    seenBaselineTargets.add(instr.targetId);
    let el = null;
    try {
      el = registry.resolve(instr.targetId);
    } catch (_) {
      el = null;
    }
    if (!el) continue;
    const snap = captureElementSnapshot(el, instr.targetId, registry, context, 'target');
    baselineByTarget.set(instr.targetId, { el, snapshot: snap });
  }
  const rootBaseline = hasGlobalChanges
    ? captureElementSnapshot(rootElement, ROOT_TARGET_KEY, registry, context, 'global')
    : null;

  // --- Undo tracking (temporary strong Map cleared before return) ---------
  const entryByElement = new Map(); // Element -> UndoEntryDraft
  const globalVarChanges = []; // Scoped global variable ownership records
  let rootColorSchemeApplied = false;
  let anyMutated = false;

  const getOrCreateEntry = (el, targetId) => {
    let entry = entryByElement.get(el);
    if (!entry) {
      entry = {
        targetId,
        ref: new WeakRef(el),
        style: null,       // { original, expected }
        classes: new Map(), // className -> { originalPresent, expectedPresent }
        attrs: new Map(),   // attrName -> { original: { existed, value }, expected: { existed, value } }
      };
      entryByElement.set(el, entry);
    }
    return entry;
  };

  const ensureStyleOriginalCaptured = (el, targetId) => {
    const entry = getOrCreateEntry(el, targetId);
    if (!entry.style) {
      entry.style = {
        original: readStyleSnapshot(el),
        expected: null,
      };
    }
    return entry;
  };

  const recordStyleAfterMutation = (entry, el) => {
    entry.style.expected = readStyleSnapshot(el);
    anyMutated = true;
  };

  const cleanupUnusedStyleEntry = (el, entry) => {
    if (entry && entry.style && entry.style.expected === null) {
      entry.style = null;
      if (entry.classes.size === 0 && entry.attrs.size === 0) {
        entryByElement.delete(el);
      }
    }
  };

  const cleanupClassEntryIfUnused = (el, entry, className) => {
    if (entry && entry.classes instanceof Map) {
      entry.classes.delete(className);
      if (!entry.style && entry.classes.size === 0 && entry.attrs.size === 0) {
        entryByElement.delete(el);
      }
    }
  };

  const cleanupAttrEntryIfUnused = (el, entry, attrName) => {
    if (entry && entry.attrs instanceof Map) {
      entry.attrs.delete(attrName);
      if (!entry.style && entry.classes.size === 0 && entry.attrs.size === 0) {
        entryByElement.delete(el);
      }
    }
  };

  let appliedCount = 0;
  let noopCount = 0;
  let failedCount = 0;
  const globalResults = [];
  const results = [];

  // --- Phase 1: Global transformations on rootElement ---------------------
  if (hasColorScheme) {
    const requested = globalPlan.colorScheme;
    let colorSchemeEntry = null;
    let colorSchemeMutated = false;
    try {
      const currentVal = rootElement.style.getPropertyValue('color-scheme');
      const currentPri = rootElement.style.getPropertyPriority('color-scheme');

      if (requested === 'auto') {
        if (currentVal === '' && currentPri === '') {
          noopCount++;
          globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'noop', changed: false });
        } else {
          colorSchemeEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
          rootElement.style.removeProperty('color-scheme');
          colorSchemeMutated = true;
          recordStyleAfterMutation(colorSchemeEntry, rootElement);
          rootColorSchemeApplied = true;
          appliedCount++;
          globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'applied', changed: true });
        }
      } else if (currentVal === requested && currentPri === '') {
        noopCount++;
        globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'noop', changed: false });
      } else {
        colorSchemeEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
        rootElement.style.setProperty('color-scheme', requested);
        colorSchemeMutated = true;
        recordStyleAfterMutation(colorSchemeEntry, rootElement);
        rootColorSchemeApplied = true;
        appliedCount++;
        globalResults.push({ kind: 'colorScheme', name: 'color-scheme', status: 'applied', changed: true });
      }
    } catch (err) {
      if (colorSchemeMutated) {
        anyMutated = true;
        try { colorSchemeEntry.style.expected = readStyleSnapshot(rootElement); } catch (_) {}
      } else {
        cleanupUnusedStyleEntry(rootElement, colorSchemeEntry);
      }
      failedCount++;
      globalResults.push({
        kind: 'colorScheme',
        name: 'color-scheme',
        status: 'failed',
        changed: colorSchemeMutated,
        error: { code: 'DOM_MUTATION_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  for (const [varName, varValue] of cssVarEntries) {
    if (containsImportant(varValue)) {
      failedCount++;
      globalResults.push({
        kind: 'cssVariable',
        name: varName,
        status: 'failed',
        changed: false,
        error: { code: 'INVALID_STYLE_PRIORITY', message: `Global CSS variable "${varName}" must not contain !important` },
      });
      continue;
    }

    let varEntry = null;
    let varMutated = false;
    try {
      const currentVal = rootElement.style.getPropertyValue(varName);
      const currentPri = rootElement.style.getPropertyPriority(varName);
      if (currentVal === varValue && currentPri === '') {
        noopCount++;
        globalResults.push({ kind: 'cssVariable', name: varName, status: 'noop', changed: false });
      } else {
        varEntry = ensureStyleOriginalCaptured(rootElement, ROOT_TARGET_KEY);
        rootElement.style.setProperty(varName, varValue);
        varMutated = true;
        recordStyleAfterMutation(varEntry, rootElement);
        globalVarChanges.push({
          name: varName,
          existed: currentVal !== '' || currentPri !== '',
          originalValue: currentVal,
          originalPriority: currentPri,
          appliedValue: varValue,
          appliedPriority: '',
        });
        appliedCount++;
        globalResults.push({ kind: 'cssVariable', name: varName, status: 'applied', changed: true });
      }
    } catch (err) {
      if (varMutated) {
        anyMutated = true;
        try { varEntry.style.expected = readStyleSnapshot(rootElement); } catch (_) {}
      } else {
        cleanupUnusedStyleEntry(rootElement, varEntry);
      }
      failedCount++;
      globalResults.push({
        kind: 'cssVariable',
        name: varName,
        status: 'failed',
        changed: varMutated,
        error: { code: 'DOM_MUTATION_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // --- Phase 2: Element instructions (deterministic order) ----------------
  for (const instr of sortedInstructions) {
    const baseResult = {
      instructionId: instr.id,
      sourceIndex: instr.sourceIndex,
      type: instr.type,
      targetId: instr.targetId,
    };

    let el;
    try {
      el = registry.resolve(instr.targetId);
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'TARGET_RESOLUTION_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      });
      continue;
    }

    if (!el) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: { code: 'TARGET_NOT_FOUND', message: `Target "${instr.targetId}" could not be resolved from registry` },
      });
      continue;
    }

    let isConnected;
    try {
      isConnected = el.isConnected;
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'TARGET_RESOLUTION_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      });
      continue;
    }

    if (isConnected === false) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: { code: 'TARGET_DISCONNECTED', message: `Target "${instr.targetId}" is disconnected from the document` },
      });
      continue;
    }

    // Runtime defense-in-depth using Inspector's safety.js privacy gate
    let safety;
    try {
      safety = classifyElement(el);
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'PROTECTION_CHECK_ERROR',
          message: err instanceof Error ? err.message : String(err),
        },
      });
      continue;
    }

    if (!isValidSafetyDecision(safety)) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'PROTECTION_CHECK_ERROR',
          message: `Protection check returned an invalid result for target "${instr.targetId}"`,
        },
      });
      continue;
    }

    if (safety.action === 'skip') {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'SKIPPED_TARGET',
          message: `Target "${instr.targetId}" is marked skip by safety policy and cannot be modified`,
        },
      });
      continue;
    }

    if (safety.protect !== null) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: {
          code: 'PROTECTED_TARGET',
          message: `Target "${instr.targetId}" is protected (${safety.protect}) and cannot be modified`,
        },
      });
      continue;
    }

    try {
      switch (instr.type) {
        case OPERATION_TYPES.STYLE: {
          const styleEntries = Object.entries(instr.payload);
          // Validate !important up front so the instruction fails atomically
          const importantProp = styleEntries.find(([, val]) => containsImportant(val));
          if (importantProp) {
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: false,
              error: {
                code: 'INVALID_STYLE_PRIORITY',
                message: `Style property "${importantProp[0]}" must not contain !important`,
              },
            });
            break;
          }

          const toApply = [];
          for (const [prop, value] of styleEntries) {
            const kebab = camelToKebab(prop);
            const currentVal = el.style.getPropertyValue(kebab);
            const currentPri = el.style.getPropertyPriority(kebab);
            if (currentVal !== value || currentPri !== '') {
              toApply.push([kebab, value]);
            }
          }

          if (toApply.length === 0) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }

          const entry = ensureStyleOriginalCaptured(el, instr.targetId);
          let mutatedThisInstruction = false;
          try {
            for (const [kebab, value] of toApply) {
              el.style.setProperty(kebab, value);
              mutatedThisInstruction = true;
              recordStyleAfterMutation(entry, el);
            }
          } catch (err) {
            if (mutatedThisInstruction) {
              anyMutated = true;
              try {
                entry.style.expected = readStyleSnapshot(el);
              } catch (_) {
                // Keep the last successfully captured snapshot if reading fails.
              }
            } else {
              cleanupUnusedStyleEntry(el, entry);
            }
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: mutatedThisInstruction,
              error: {
                code: 'DOM_MUTATION_ERROR',
                message: err instanceof Error ? err.message : String(err),
              },
            });
            break;
          }

          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.ADD_CLASS: {
          const { className } = instr.payload;
          if (el.classList.contains(className)) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          let classSnap = entry.classes.get(className);
          const isNewClassSnap = !classSnap;
          if (isNewClassSnap) {
            classSnap = { originalPresent: false, expectedPresent: false };
            entry.classes.set(className, classSnap);
          }
          const prevExpected = classSnap.expectedPresent;
          try {
            el.classList.add(className);
            classSnap.expectedPresent = Boolean(el.classList.contains(className));
          } catch (err) {
            let partialMutated = false;
            let outcomeUnverified = false;
            try {
              const actualPresent = Boolean(el.classList.contains(className));
              if (actualPresent !== prevExpected) {
                classSnap.expectedPresent = actualPresent;
                partialMutated = true;
                anyMutated = true;
              } else if (isNewClassSnap) {
                cleanupClassEntryIfUnused(el, entry, className);
              }
            } catch (_) {
              classSnap.uncertain = true;
              outcomeUnverified = true;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: partialMutated,
              ...(outcomeUnverified ? { outcomeUnverified: true } : {}),
              error: {
                code: 'DOM_MUTATION_ERROR',
                message: outcomeUnverified
                  ? `${errMsg} (mutation outcome could not be verified)`
                  : errMsg,
              },
            });
            break;
          }
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.REMOVE_CLASS: {
          const { className } = instr.payload;
          if (!el.classList.contains(className)) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          let classSnap = entry.classes.get(className);
          const isNewClassSnap = !classSnap;
          if (isNewClassSnap) {
            classSnap = { originalPresent: true, expectedPresent: true };
            entry.classes.set(className, classSnap);
          }
          const prevExpected = classSnap.expectedPresent;
          try {
            el.classList.remove(className);
            classSnap.expectedPresent = Boolean(el.classList.contains(className));
          } catch (err) {
            let partialMutated = false;
            let outcomeUnverified = false;
            try {
              const actualPresent = Boolean(el.classList.contains(className));
              if (actualPresent !== prevExpected) {
                classSnap.expectedPresent = actualPresent;
                partialMutated = true;
                anyMutated = true;
              } else if (isNewClassSnap) {
                cleanupClassEntryIfUnused(el, entry, className);
              }
            } catch (_) {
              classSnap.uncertain = true;
              outcomeUnverified = true;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: partialMutated,
              ...(outcomeUnverified ? { outcomeUnverified: true } : {}),
              error: {
                code: 'DOM_MUTATION_ERROR',
                message: outcomeUnverified
                  ? `${errMsg} (mutation outcome could not be verified)`
                  : errMsg,
              },
            });
            break;
          }
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.SET_ATTR: {
          const { name, value } = instr.payload;
          const existed = el.hasAttribute(name);
          const currentValue = existed ? el.getAttribute(name) : null;
          if (existed && currentValue === value) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          let attrSnap = entry.attrs.get(name);
          const isNewAttrSnap = !attrSnap;
          if (isNewAttrSnap) {
            const original = { existed, value: currentValue };
            attrSnap = { original, expected: { ...original } };
            entry.attrs.set(name, attrSnap);
          }
          const prevExpected = { ...attrSnap.expected };
          try {
            el.setAttribute(name, value);
            attrSnap.expected = readAttrSnapshot(el, name);
          } catch (err) {
            let partialMutated = false;
            let outcomeUnverified = false;
            try {
              const actual = readAttrSnapshot(el, name);
              if (!attrSnapshotsEqual(actual, prevExpected)) {
                attrSnap.expected = actual;
                partialMutated = true;
                anyMutated = true;
              } else if (isNewAttrSnap) {
                cleanupAttrEntryIfUnused(el, entry, name);
              }
            } catch (_) {
              attrSnap.uncertain = true;
              outcomeUnverified = true;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: partialMutated,
              ...(outcomeUnverified ? { outcomeUnverified: true } : {}),
              error: {
                code: 'DOM_MUTATION_ERROR',
                message: outcomeUnverified
                  ? `${errMsg} (mutation outcome could not be verified)`
                  : errMsg,
              },
            });
            break;
          }
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        case OPERATION_TYPES.REMOVE_ATTR: {
          const { name } = instr.payload;
          if (!el.hasAttribute(name)) {
            noopCount++;
            results.push({ ...baseResult, status: 'noop', changed: false });
            break;
          }
          const entry = getOrCreateEntry(el, instr.targetId);
          let attrSnap = entry.attrs.get(name);
          const isNewAttrSnap = !attrSnap;
          if (isNewAttrSnap) {
            const original = readAttrSnapshot(el, name);
            attrSnap = { original, expected: { ...original } };
            entry.attrs.set(name, attrSnap);
          }
          const prevExpected = { ...attrSnap.expected };
          try {
            el.removeAttribute(name);
            attrSnap.expected = readAttrSnapshot(el, name);
          } catch (err) {
            let partialMutated = false;
            let outcomeUnverified = false;
            try {
              const actual = readAttrSnapshot(el, name);
              if (!attrSnapshotsEqual(actual, prevExpected)) {
                attrSnap.expected = actual;
                partialMutated = true;
                anyMutated = true;
              } else if (isNewAttrSnap) {
                cleanupAttrEntryIfUnused(el, entry, name);
              }
            } catch (_) {
              attrSnap.uncertain = true;
              outcomeUnverified = true;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            failedCount++;
            results.push({
              ...baseResult,
              status: 'failed',
              changed: partialMutated,
              ...(outcomeUnverified ? { outcomeUnverified: true } : {}),
              error: {
                code: 'DOM_MUTATION_ERROR',
                message: outcomeUnverified
                  ? `${errMsg} (mutation outcome could not be verified)`
                  : errMsg,
              },
            });
            break;
          }
          anyMutated = true;
          appliedCount++;
          results.push({ ...baseResult, status: 'applied', changed: true });
          break;
        }

        default: {
          failedCount++;
          results.push({
            ...baseResult,
            status: 'failed',
            changed: false,
            error: { code: 'UNSUPPORTED_OPERATION', message: `Unsupported operation type "${instr.type}"` },
          });
        }
      }
    } catch (err) {
      failedCount++;
      results.push({
        ...baseResult,
        status: 'failed',
        changed: false,
        error: { code: 'DOM_MUTATION_ERROR', message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // --- Stage 3D.2C.4 Steps 4–6: Post-mutation verification & scoped rollback
  const verificationFindings = [];
  const rollbacks = [];
  let checkedTargets = 0;

  if (anyMutated) {
    const targetsToVerify = [...baselineByTarget.entries()].filter(
      ([, rec]) => !rec.snapshot.skippedProtected && (entryByElement.has(rec.el) || globalVarChanges.length > 0)
    );

    const confirmedTargets = new Map(); // targetId -> { el, baseline }
    for (const [targetId, rec] of targetsToVerify) {
      checkedTargets++;
      const afterSnap = captureElementSnapshot(rec.el, targetId, registry, context, 'target');
      const findings = compareSnapshots(rec.snapshot, afterSnap);
      if (findings.length > 0) {
        verificationFindings.push(...findings);
        if (findings.some((f) => f.severity === 'confirmed')) {
          confirmedTargets.set(targetId, rec);
        }
      }
    }

    let rootConfirmed = false;
    if (rootBaseline && (rootColorSchemeApplied || globalVarChanges.length > 0)) {
      checkedTargets++;
      const rootAfter = captureElementSnapshot(rootElement, ROOT_TARGET_KEY, registry, context, 'global');
      const rootFindings = compareSnapshots(rootBaseline, rootAfter);
      if (rootFindings.length > 0) {
        verificationFindings.push(...rootFindings);
        if (rootFindings.some((f) => f.severity === 'confirmed')) {
          rootConfirmed = true;
        }
      }
    }

    // Explicitly record that global CSS variables can affect non-targeted page consumers.
    if (globalVarChanges.length > 0) {
      verificationFindings.push({
        targetId: ROOT_TARGET_KEY,
        scope: 'global',
        severity: 'unverifiable',
        code: 'RUNTIME_GLOBAL_CONSUMERS_UNVERIFIED',
        message: 'Global CSS variable changes may affect non-targeted page elements outside the verification scope',
        before: null,
        after: { variables: globalVarChanges.map((v) => v.name) },
        evidenceStatus: 'global-scope',
        targetTier: null,
      });
    }

    // Roll back confirmed target mutation groups first (leaving unrelated targets untouched).
    let needsGlobalRollback = rootConfirmed && globalVarChanges.length > 0;
    for (const [targetId, rec] of confirmedTargets.entries()) {
      if (entryByElement.has(rec.el)) {
        const rb = rollbackTargetEntry(entryByElement, rec.el, targetId);
        rollbacks.push(rb);
        // If global vars were also changed, re-check after target rollback.
        if (!needsGlobalRollback && globalVarChanges.length > 0) {
          const recheck = captureElementSnapshot(rec.el, targetId, registry, context, 'target');
          const stillConfirmed = compareSnapshots(rec.snapshot, recheck).some((f) => f.severity === 'confirmed');
          if (stillConfirmed) needsGlobalRollback = true;
        }
      } else if (globalVarChanges.length > 0) {
        // Target had no element mutations of its own; global var change may be responsible.
        needsGlobalRollback = true;
      }
    }

    // Scoped rollback of ONLY owned global CSS variables (preserving unrelated root inline styles).
    if (needsGlobalRollback) {
      rollbacks.push(rollbackGlobalVariables(rootElement, globalVarChanges, rootColorSchemeApplied, entryByElement));
    }
  }

  const confirmedCount = verificationFindings.filter((f) => f.severity === 'confirmed').length;
  const suspiciousCount = verificationFindings.filter((f) => f.severity === 'suspicious').length;
  const unverifiableCount = verificationFindings.filter((f) => f.severity === 'unverifiable').length;

  let verificationStatus;
  if (!anyMutated || checkedTargets === 0) {
    verificationStatus = 'skipped';
  } else if (confirmedCount > 0) {
    const anyConflict = rollbacks.some((r) => r.status === 'conflict');
    const anyFailed = rollbacks.some((r) => r.status === 'failed');
    const anyPartial = rollbacks.some((r) => r.status === 'partial');
    const anyRolledBack = rollbacks.some((r) => r.status === 'rolled-back');
    if (anyPartial || (anyRolledBack && (anyConflict || anyFailed))) {
      verificationStatus = 'rollback-partial';
    } else if (anyConflict && !anyRolledBack && !anyFailed) {
      verificationStatus = 'rollback-conflict';
    } else if (anyFailed && !anyRolledBack) {
      verificationStatus = 'failed';
    } else if (anyRolledBack) {
      verificationStatus = 'rolled-back';
    } else {
      verificationStatus = 'failed';
    }
  } else if (suspiciousCount > 0) {
    verificationStatus = 'suspicious';
  } else if (unverifiableCount > 0) {
    verificationStatus = 'unverifiable';
  } else {
    verificationStatus = 'passed';
  }

  const verification = {
    status: verificationStatus,
    checkedTargets,
    confirmedCount,
    suspiciousCount,
    unverifiableCount,
    findings: verificationFindings,
    rollbacks,
  };

  const hasUncertainEntries = [...entryByElement.values()].some((entry) => {
    for (const snap of entry.classes.values()) {
      if (snap && snap.uncertain === true) return true;
    }
    for (const snap of entry.attrs.values()) {
      if (snap && snap.uncertain === true) return true;
    }
    return false;
  });

  // Finalize undoRecord using WeakRefs only (no strong Element refs retained).
  // Any scope cleanly rolled back has already been removed from entryByElement.
  // Retained uncertain snapshots stay in undoRecord even if anyMutated === false.
  const hasRemainingMutations = entryByElement.size > 0;
  const undoRecord = hasRemainingMutations
    ? {
        epoch: expectedEpoch,
        createdAt: Date.now(),
        elements: [...entryByElement.values()].map((entry) => ({
          targetId: entry.targetId,
          ref: entry.ref,
          style: entry.style,
          classes: entry.classes,
          attrs: entry.attrs,
        })),
      }
    : null;

  entryByElement.clear();

  if (hasUncertainEntries && verification.status === 'skipped') {
    verification.status = 'unverifiable';
  }

  let status;
  if (confirmedCount > 0) {
    if (hasRemainingMutations) {
      status = 'partial';
    } else if (verificationStatus === 'rolled-back') {
      status = 'rolled-back';
    } else {
      status = 'failed';
    }
  } else if (failedCount === 0) {
    status = anyMutated ? 'applied' : 'noop';
  } else {
    status = anyMutated ? 'partial' : 'failed';
  }

  return {
    success: failedCount === 0 && confirmedCount === 0,
    phase: 'execution',
    status,
    epoch: expectedEpoch,
    appliedCount,
    noopCount,
    failedCount,
    globalResults,
    results,
    diagnostics: policyDiagnostics,
    requiresRuntimeVerification: requiresRuntimeVerification || unverifiableCount > 0 || hasUncertainEntries,
    verification,
    undoRecord,
  };
}

/**
 * Restore DOM state recorded in an UndoRecord.
 * Uses only the WeakRefs stored inside the UndoRecord (never the current registry).
 * Detects external inline-style modifications and reports conflicts without overwriting.
 *
 * @param {Object} undoRecord
 * @returns {Object} UndoReport
 */
export function undoTransformation(undoRecord) {
  if (
    !isPlainObject(undoRecord) ||
    !Number.isInteger(undoRecord.epoch) ||
    !Array.isArray(undoRecord.elements)
  ) {
    return {
      success: false,
      status: 'failed',
      epoch: null,
      restoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      results: [
        {
          targetId: '',
          category: 'record',
          status: 'failed',
          error: { code: 'INVALID_UNDO_RECORD', message: 'UndoRecord is invalid or missing required fields' },
        },
      ],
    };
  }

  let restoredCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  const results = [];

  for (const entry of undoRecord.elements) {
    const targetId = typeof entry?.targetId === 'string' ? entry.targetId : '';
    const el = entry?.ref && typeof entry.ref.deref === 'function' ? entry.ref.deref() : null;

    if (!el) {
      failedCount++;
      results.push({
        targetId,
        category: 'element',
        status: 'failed',
        error: { code: 'TARGET_GC', message: `Element "${targetId}" is no longer available in memory` },
      });
      continue;
    }

    if (el.isConnected === false) {
      failedCount++;
      results.push({
        targetId,
        category: 'element',
        status: 'failed',
        error: { code: 'TARGET_DISCONNECTED', message: `Element "${targetId}" is disconnected from the document` },
      });
      continue;
    }

    // 1. Style attribute restoration with external-modification conflict check
    if (entry.style) {
      try {
        const current = readStyleSnapshot(el);
        if (!entry.style.expected || !styleSnapshotsEqual(current, entry.style.expected)) {
          conflictCount++;
          results.push({
            targetId,
            category: 'style',
            status: 'conflict',
            error: {
              code: 'UNDO_STYLE_CONFLICT',
              message: `Inline style on "${targetId}" was modified externally after transformation`,
            },
          });
        } else {
          if (entry.style.original.existed) {
            el.setAttribute('style', entry.style.original.value ?? '');
          } else {
            el.removeAttribute('style');
          }
          restoredCount++;
          results.push({ targetId, category: 'style', status: 'restored' });
        }
      } catch (err) {
        failedCount++;
        results.push({
          targetId,
          category: 'style',
          status: 'failed',
          error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
        });
      }
    }

    // 2. Class membership restoration with external-modification conflict check
    if (entry.classes instanceof Map) {
      for (const [className, snap] of entry.classes.entries()) {
        try {
          if (!isValidClassSnapshot(snap)) {
            failedCount++;
            results.push({
              targetId,
              category: 'class',
              name: className,
              status: 'failed',
              error: {
                code: 'INVALID_CLASS_SNAPSHOT',
                message: `Class snapshot for "${className}" on "${targetId}" is malformed`,
              },
            });
            continue;
          }
          if (snap.uncertain === true) {
            conflictCount++;
            results.push({
              targetId,
              category: 'class',
              name: className,
              status: 'conflict',
              error: {
                code: 'UNDO_CLASS_CONFLICT',
                message: `Class "${className}" mutation outcome on "${targetId}" could not be verified after transformation`,
              },
            });
            continue;
          }
          const currentPresent = Boolean(el.classList.contains(className));
          if (currentPresent !== snap.expectedPresent) {
            conflictCount++;
            results.push({
              targetId,
              category: 'class',
              name: className,
              status: 'conflict',
              error: {
                code: 'UNDO_CLASS_CONFLICT',
                message: `Class "${className}" on "${targetId}" was modified externally after transformation`,
              },
            });
            continue;
          }
          if (snap.originalPresent) {
            if (!currentPresent) el.classList.add(className);
          } else if (currentPresent) {
            el.classList.remove(className);
          }
          restoredCount++;
          results.push({ targetId, category: 'class', name: className, status: 'restored' });
        } catch (err) {
          failedCount++;
          results.push({
            targetId,
            category: 'class',
            name: className,
            status: 'failed',
            error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
          });
        }
      }
    }

    // 3. Attribute presence/value restoration with external-modification conflict check
    if (entry.attrs instanceof Map) {
      for (const [attrName, snap] of entry.attrs.entries()) {
        try {
          if (!isValidAttrSnapshot(snap)) {
            failedCount++;
            results.push({
              targetId,
              category: 'attr',
              name: attrName,
              status: 'failed',
              error: {
                code: 'INVALID_ATTR_SNAPSHOT',
                message: `Attribute snapshot for "${attrName}" on "${targetId}" is malformed`,
              },
            });
            continue;
          }
          if (snap.uncertain === true) {
            conflictCount++;
            results.push({
              targetId,
              category: 'attr',
              name: attrName,
              status: 'conflict',
              error: {
                code: 'UNDO_ATTR_CONFLICT',
                message: `Attribute "${attrName}" mutation outcome on "${targetId}" could not be verified after transformation`,
              },
            });
            continue;
          }
          const current = readAttrSnapshot(el, attrName);
          if (!attrSnapshotsEqual(current, snap.expected)) {
            conflictCount++;
            results.push({
              targetId,
              category: 'attr',
              name: attrName,
              status: 'conflict',
              error: {
                code: 'UNDO_ATTR_CONFLICT',
                message: `Attribute "${attrName}" on "${targetId}" was modified externally after transformation`,
              },
            });
            continue;
          }
          if (snap.original.existed) {
            el.setAttribute(attrName, snap.original.value ?? '');
          } else {
            el.removeAttribute(attrName);
          }
          restoredCount++;
          results.push({ targetId, category: 'attr', name: attrName, status: 'restored' });
        } catch (err) {
          failedCount++;
          results.push({
            targetId,
            category: 'attr',
            name: attrName,
            status: 'failed',
            error: { code: 'DOM_RESTORE_ERROR', message: err instanceof Error ? err.message : String(err) },
          });
        }
      }
    }
  }

  let status;
  if (failedCount === 0 && conflictCount === 0) {
    status = restoredCount > 0 ? 'restored' : 'noop';
  } else if (restoredCount > 0) {
    status = 'partial';
  } else if (conflictCount > 0 && failedCount === 0) {
    status = 'conflict';
  } else {
    status = 'failed';
  }

  return {
    success: failedCount === 0 && conflictCount === 0,
    status,
    epoch: undoRecord.epoch,
    restoredCount,
    conflictCount,
    failedCount,
    results,
  };
}
