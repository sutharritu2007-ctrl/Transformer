/**
 * structural-engine.js
 *
 * Transformer V2.1.1 / V2.1.2: Pure V2 Structural Engine (`createContainer` + `group`).
 *
 * Executes validated V2.0 `createContainer` and same-parent `group` operations
 * strictly through the Page Inspector's WeakRef registry (`e\d+`) and
 * transaction-local container map (`c\d+`), using a caller-owned
 * `ownedContainers` WeakSet for provenance.
 *
 * Guarantees:
 * - Zero V1 `transform-engine.js` modifications.
 * - Zero Chrome extension API, AI provider, popup, or selector dependencies.
 * - Zero `innerHTML`, HTML strings, eval, Function, or `data-*` ownership markers.
 * - Atomic preflight: zero DOM mutations if any static or live check fails.
 * - Ownership added ONLY after confirmed live insertion.
 * - MAX_CONTAINERS = 30, MAX_ADDED_DEPTH = 1 (checked against resulting DOM).
 * - Unified chronological journal with strict reverse-order restoration.
 * - Conflict-safe, idempotent undo independent of inspection epoch (WeakRefs + WeakSet only).
 * - Residual undo records retained across conflicts for safe subsequent retries.
 * - Uncertain outcomes are retained in undoRecord and never forcibly restored.
 * - Standalone V2.1.1 `rollbackCreateContainerEntry()` semantics remain unchanged.
 */

import {
  V2_OPERATION_TYPES,
  V2_MAX_CONTAINERS,
  V2_MAX_ADDED_DEPTH,
  CONTAINER_ID_REGEX,
  INSPECTOR_ID_REGEX,
  ALLOWED_STYLE_PROPERTIES,
  ALLOWED_COLOR_SCHEMES,
  CSS_VARIABLE_NAME_REGEX,
  validateCssValue,
  decodeCssEscapes,
} from './transform-plan.js';
import {
  validateContainerTag,
  validateContainerRole,
  validateContainerInsertion,
  validateGroupContentModel,
} from './dom-content-model.js';
import {
  validateVirtualTree,
} from './structural-graph.js';
import { classifyElement } from './safety.js';
import { evaluateStyleSet } from './preservation-policy.js';
import { resolveMixedTarget } from './dom-mutation-primitives.js';

export const STRUCTURAL_UNDO_SCHEMA_VERSION = 2;
export const SUPPORTED_STRUCTURAL_OPS_V2_1_1 = Object.freeze([
  V2_OPERATION_TYPES.CREATE_CONTAINER,
]);
export const SUPPORTED_STRUCTURAL_OPS_V2_1_2 = Object.freeze([
  V2_OPERATION_TYPES.CREATE_CONTAINER,
  V2_OPERATION_TYPES.GROUP,
]);

const DISALLOWED_GROUP_PARENT_DISPLAYS = new Set([
  'flex',
  'inline-flex',
  'grid',
  'inline-grid',
  'table',
  'inline-table',
  'table-row-group',
  'table-header-group',
  'table-footer-group',
  'table-row',
  'contents',
]);

const IMPORTANT_PATTERN = /!\s*important\b/i;
const VALID_SAFETY_ACTIONS = new Set(['skip', 'keep']);
const VALID_SAFETY_PROTECTS = new Set(['frame', 'editable', 'sensitive']);
const V2_CONTAINER_ALLOWED_ATTRS = new Set([
  'data-component',
  'aria-label',
  'role',
  'dir',
  'lang',
]);
const HAS_OWN = Object.prototype.hasOwnProperty;

// Capture native DOM intrinsics once at module load so instance-level property
// shadowing or deletion cannot bypass light-DOM root verification.
const NATIVE_NODE_CTOR = typeof Node === 'function' ? Node : null;
const NATIVE_GET_ROOT_NODE =
  NATIVE_NODE_CTOR && typeof NATIVE_NODE_CTOR.prototype?.getRootNode === 'function'
    ? NATIVE_NODE_CTOR.prototype.getRootNode
    : null;
const NATIVE_OWNER_DOC_GETTER =
  NATIVE_NODE_CTOR
    ? Object.getOwnPropertyDescriptor(NATIVE_NODE_CTOR.prototype, 'ownerDocument')?.get ?? null
    : null;

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidWeakSet(value) {
  return value instanceof WeakSet;
}

function isValidRegistry(registry) {
  return (
    typeof registry === 'object' &&
    registry !== null &&
    typeof registry.resolve === 'function' &&
    Number.isInteger(registry.epoch)
  );
}

function isValidSafetyDecision(decision) {
  if (!isStrictPlainObject(decision)) return false;
  if (!HAS_OWN.call(decision, 'action') || !VALID_SAFETY_ACTIONS.has(decision.action)) return false;
  if (!HAS_OWN.call(decision, 'descend') || typeof decision.descend !== 'boolean') return false;
  if (!HAS_OWN.call(decision, 'protect')) return false;
  if (decision.protect !== null && !VALID_SAFETY_PROTECTS.has(decision.protect)) return false;
  return true;
}

function camelToKebab(prop) {
  const converted = prop.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
  if (prop.startsWith('webkit') || prop.startsWith('moz') || prop.startsWith('ms')) {
    return '-' + converted;
  }
  return converted;
}

function containsImportant(value) {
  if (typeof value !== 'string') return false;
  return IMPORTANT_PATTERN.test(decodeCssEscapes(value));
}

function getErrMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

function readStyleSnapshot(el) {
  const existed = Boolean(el.hasAttribute('style'));
  const value = existed ? el.getAttribute('style') : null;
  const cssText = typeof el.style?.cssText === 'string' ? el.style.cssText : '';
  return { existed, value, cssText };
}

function styleSnapshotsEqual(a, b) {
  return Boolean(a && b) && a.existed === b.existed && a.value === b.value && a.cssText === b.cssText;
}

function readAllNonStyleAttrs(el) {
  const attrs = new Map();
  if (el.attributes && typeof el.attributes.length === 'number') {
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (!attr || typeof attr.name !== 'string') continue;
      if (attr.name === 'style') continue;
      attrs.set(attr.name, typeof attr.value === 'string' ? attr.value : '');
    }
    return attrs;
  }
  return attrs;
}

function attrMapsEqual(a, b) {
  if (!(a instanceof Map) || !(b instanceof Map)) return false;
  if (a.size !== b.size) return false;
  for (const [k, v] of a.entries()) {
    if (!b.has(k) || b.get(k) !== v) return false;
  }
  return true;
}

/**
 * Safely check whether an element is recorded in the caller-owned WeakSet.
 * Never infers ownership from IDs or DOM attributes.
 */
export function isOwnedContainer(el, ownedContainers) {
  if (!el || typeof el !== 'object' || !isValidWeakSet(ownedContainers)) {
    return false;
  }
  return ownedContainers.has(el);
}

/**
 * Check whether any light-DOM element descendant is in `ownedContainers`.
 * Intentionally traverses ACROSS protected/opaque element boundaries while
 * testing ONLY `ownedContainers.has(node)` — never reads text, attributes,
 * styles, or values of protected content.
 */
export function hasOwnedDescendant(rootEl, ownedContainers) {
  if (!rootEl || typeof rootEl !== 'object' || !isValidWeakSet(ownedContainers)) {
    return false;
  }
  const visited = new Set([rootEl]);
  const stack = [];
  const pushChildren = (node) => {
    const children = node.children;
    if (!children || typeof children.length !== 'number') return;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child && typeof child === 'object' && !visited.has(child)) {
        visited.add(child);
        stack.push(child);
      }
    }
  };
  pushChildren(rootEl);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (ownedContainers.has(cur)) {
      return true;
    }
    pushChildren(cur);
  }
  return false;
}

/**
 * Structured variant of hasOwnedDescendant() that converts DOM traversal errors
 * into fail-closed results (never mistaking an unreadable tree for empty).
 */
function checkOwnedDescendantSafe(rootEl, ownedContainers) {
  try {
    return { ok: true, found: hasOwnedDescendant(rootEl, ownedContainers) };
  } catch (err) {
    return { ok: false, error: getErrMessage(err) };
  }
}

/**
 * Walk strictly upward from `startParent` (inclusive of insertionParent,
 * exclusive of anchor!) checking ownership invariants.
 * Returns `{ ok: true, ancestor }` or `{ ok: false, error }` on unreadable DOM.
 */
function findOwnedAncestorSafe(startParent, ownedContainers) {
  const visited = new Set();
  let cur = startParent;
  try {
    while (cur && typeof cur === 'object' && !visited.has(cur)) {
      visited.add(cur);
      if (ownedContainers.has(cur)) return { ok: true, ancestor: cur };
      cur = cur.parentNode || null;
    }
    return { ok: true, ancestor: null };
  } catch (err) {
    return { ok: false, ancestor: null, error: getErrMessage(err) };
  }
}

/**
 * Walk strictly upward from `startParent` (inclusive) checking `safety.js`
 * protection boundaries. Fails closed on malformed/throwing safety decisions.
 */
function findProtectedAncestor(startParent) {
  const visited = new Set();
  let cur = startParent;
  while (cur && typeof cur === 'object' && !visited.has(cur)) {
    visited.add(cur);
    // Stop cleanly at Document/ShadowRoot nodes (nodeType !== 1).
    if (cur.nodeType !== 1) break;
    let safety;
    try {
      safety = classifyElement(cur);
    } catch (err) {
      return {
        node: cur,
        code: 'PROTECTION_CHECK_ERROR',
        message: `safety.js classifyElement() threw on ancestor <${cur.localName || 'unknown'}>: ${getErrMessage(err)}`,
      };
    }
    if (!isValidSafetyDecision(safety)) {
      return {
        node: cur,
        code: 'PROTECTION_CHECK_ERROR',
        message: `Malformed safety decision on ancestor <${cur.localName || 'unknown'}>`,
      };
    }
    if (safety.action === 'skip' || safety.protect !== null) {
      return {
        node: cur,
        code: 'PROTECTED_PARENT',
        reason: safety.protect ?? 'skip',
        message: `Insertion parent/ancestor <${cur.localName || 'unknown'}> is protected (${safety.protect ?? 'skip'})`,
      };
    }
    cur = cur.parentNode || null;
  }
  return null;
}

function preflightFailure(code, message, details = undefined, epoch = null, diagnostics = []) {
  const error = details !== undefined ? { code, message, details } : { code, message };
  return {
    schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
    success: false,
    phase: 'preflight',
    status: 'failed',
    epoch,
    createdCount: 0,
    failedCount: 0,
    skippedCount: 0,
    createdContainerIds: [],
    results: [],
    diagnostics,
    requiresRuntimeVerification: false,
    verification: {
      status: 'skipped',
      checkedCount: 0,
      unverifiableCount: 0,
      findings: [],
      rollbacks: [],
    },
    error,
    undoRecord: null,
  };
}

function checkLightDomRoot(node, expectedDoc, label) {
  if (!node || typeof node !== 'object') {
    return { ok: false, code: 'SHADOW_ROOT_UNSUPPORTED', message: `${label} is missing or invalid` };
  }
  if (!expectedDoc) {
    return { ok: false, code: 'MISSING_DOCUMENT', message: 'Expected Document is required for light-DOM verification' };
  }
  try {
    if (NATIVE_NODE_CTOR !== null) {
      if (!(node instanceof NATIVE_NODE_CTOR)) {
        return {
          ok: false,
          code: 'SHADOW_ROOT_UNSUPPORTED',
          message: `${label} is not a real DOM Node; refusing light-DOM verification`,
        };
      }
      if (!NATIVE_GET_ROOT_NODE) {
        return {
          ok: false,
          code: 'SHADOW_ROOT_UNSUPPORTED',
          message: `Native Node.prototype.getRootNode is unavailable; failing closed for ${label}`,
        };
      }
      const ownerDoc = NATIVE_OWNER_DOC_GETTER ? NATIVE_OWNER_DOC_GETTER.call(node) : node.ownerDocument;
      if (ownerDoc !== expectedDoc) {
        return { ok: false, code: 'FOREIGN_DOCUMENT_ANCHOR', message: `${label} belongs to a foreign document` };
      }
      const root = NATIVE_GET_ROOT_NODE.call(node);
      if (root !== expectedDoc) {
        return {
          ok: false,
          code: 'SHADOW_ROOT_UNSUPPORTED',
          message: `${label} resides inside a ShadowRoot or non-document root; V2.1.1 supports light DOM only`,
        };
      }
      return { ok: true };
    }

    // Non-browser environment (e.g., Node fake-DOM tests): still fail closed when
    // getRootNode is missing, non-callable, returns a non-document root, or throws.
    if (node.ownerDocument !== expectedDoc) {
      return { ok: false, code: 'FOREIGN_DOCUMENT_ANCHOR', message: `${label} belongs to a foreign document` };
    }
    if (typeof node.getRootNode !== 'function') {
      return {
        ok: false,
        code: 'SHADOW_ROOT_UNSUPPORTED',
        message: `${label} does not expose a callable getRootNode(); failing closed`,
      };
    }
    const root = node.getRootNode();
    if (root !== expectedDoc) {
      return {
        ok: false,
        code: 'SHADOW_ROOT_UNSUPPORTED',
        message: `${label} resides inside a ShadowRoot or non-document root; V2.1.1 supports light DOM only`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      code: 'SHADOW_ROOT_UNSUPPORTED',
      message: `Failed to verify light-DOM root for ${label}: ${getErrMessage(err)}`,
    };
  }
}

function isElementNode(node) {
  return Boolean(
    node &&
    typeof node === 'object' &&
    node.nodeType === 1 &&
    typeof node.insertBefore === 'function'
  );
}

/**
 * Check `safety.js` on a target element and every element descendant.
 * Fails closed on skipped, protected, malformed, or throwing safety checks.
 */
function findProtectedDescendantLive(rootEl) {
  const visited = new Set();
  const stack = [rootEl];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
    visited.add(cur);
    if (cur.nodeType !== 1) continue;

    let safety;
    try {
      safety = classifyElement(cur);
    } catch (err) {
      return {
        node: cur,
        code: 'PROTECTION_CHECK_ERROR',
        message: `safety.js classifyElement() threw on <${cur.localName || 'unknown'}>: ${getErrMessage(err)}`,
      };
    }
    if (!isValidSafetyDecision(safety)) {
      return {
        node: cur,
        code: 'PROTECTION_CHECK_ERROR',
        message: `Malformed safety decision on <${cur.localName || 'unknown'}>`,
      };
    }
    if (safety.action === 'skip' || safety.protect !== null) {
      const isRoot = cur === rootEl;
      return {
        node: cur,
        code: isRoot ? 'PROTECTED_TARGET' : 'PROTECTED_SUBTREE_TARGET',
        reason: safety.protect ?? 'skip',
        message: isRoot
          ? `Group target <${cur.localName || 'unknown'}> is protected or skipped (${safety.protect ?? 'skip'})`
          : `Group target contains protected or skipped descendant <${cur.localName || 'unknown'}> (${safety.protect ?? 'skip'})`,
      };
    }

    let children;
    try {
      children = cur.children;
    } catch (err) {
      return {
        node: cur,
        code: 'PROTECTION_CHECK_ERROR',
        message: `Failed to inspect children of <${cur.localName || 'unknown'}>: ${getErrMessage(err)}`,
      };
    }
    if (children && typeof children.length === 'number') {
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child && typeof child === 'object' && !visited.has(child)) {
          stack.push(child);
        }
      }
    }
  }
  return null;
}

function isWhitespaceTextNode(node) {
  if (!node || node.nodeType !== 3) return false;
  const text = typeof node.nodeValue === 'string'
    ? node.nodeValue
    : (typeof node.textContent === 'string' ? node.textContent : null);
  return text !== null && /^\s*$/.test(text);
}

/**
 * Verify that `endNode` (or `null` for end-of-parent) is reachable from
 * `startNode.nextSibling` crossing zero elements, zero comments, and zero
 * non-whitespace text nodes. Never mutates or removes whitespace nodes.
 */
function hasOnlyWhitespaceBetween(startNode, endNode) {
  if (!startNode) return false;
  let cur = startNode.nextSibling || null;
  const visited = new Set();
  while (cur !== endNode) {
    if (cur === null || visited.has(cur)) return false;
    visited.add(cur);
    if (!isWhitespaceTextNode(cur)) return false;
    cur = cur.nextSibling || null;
  }
  return true;
}

/**
 * Verify that `targetEls` are direct, unique, contiguous children of `parentEl`
 * in the exact declared order, with zero intervening elements, comments
 * (nodeType === 8), or non-whitespace text nodes (nodeType === 3).
 */
function checkContiguousGroupSiblings(parentEl, targetEls) {
  if (!Array.isArray(targetEls) || targetEls.length === 0) {
    return { ok: false, code: 'INVALID_GROUP_TARGETS', message: 'Group targets must be a non-empty array' };
  }
  const targetSet = new Set();
  for (let i = 0; i < targetEls.length; i++) {
    const el = targetEls[i];
    if (targetSet.has(el)) {
      return { ok: false, code: 'DUPLICATE_GROUP_TARGET', message: 'Group targets must refer to distinct DOM elements' };
    }
    targetSet.add(el);
    if (el.parentNode !== parentEl) {
      return { ok: false, code: 'GROUP_TARGETS_PARENT_MISMATCH', message: 'All group targets must share the exact same live parentNode' };
    }
  }

  // Locate indices in parentEl.childNodes to distinguish out-of-order from non-contiguous.
  const childNodes = parentEl.childNodes;
  if (!childNodes || typeof childNodes.length !== 'number') {
    return { ok: false, code: 'GROUP_TARGETS_NOT_CONTIGUOUS', message: 'Parent childNodes is unavailable; failing closed' };
  }

  const indices = [];
  for (const el of targetEls) {
    let idx = -1;
    for (let i = 0; i < childNodes.length; i++) {
      if (childNodes[i] === el) {
        idx = i;
        break;
      }
    }
    if (idx < 0) {
      return { ok: false, code: 'GROUP_TARGETS_NOT_DIRECT_CHILDREN', message: 'Group target is not present in parent childNodes' };
    }
    indices.push(idx);
  }

  for (let i = 0; i < indices.length - 1; i++) {
    if (indices[i + 1] < indices[i]) {
      return { ok: false, code: 'GROUP_TARGETS_OUT_OF_ORDER', message: 'Group targets do not match live DOM order' };
    }
  }

  const start = indices[0];
  const end = indices[indices.length - 1];
  let expectedTargetIdx = 0;
  for (let i = start; i <= end; i++) {
    const node = childNodes[i];
    if (node === targetEls[expectedTargetIdx]) {
      expectedTargetIdx++;
      continue;
    }
    if (node && node.nodeType === 8) {
      return { ok: false, code: 'INTERVENING_COMMENT_NODE', message: 'Comment node sits between grouped targets; refusing to group' };
    }
    if (node && node.nodeType === 3) {
      const text = typeof node.nodeValue === 'string'
        ? node.nodeValue
        : (typeof node.textContent === 'string' ? node.textContent : null);
      if (text === null || !/^\s*$/.test(text)) {
        return { ok: false, code: 'INTERVENING_TEXT_NODE', message: 'Non-whitespace text node sits between grouped targets; refusing to group' };
      }
      continue;
    }
    return { ok: false, code: 'GROUP_TARGETS_NOT_CONTIGUOUS', message: 'Unexpected intervening node sits between grouped targets' };
  }

  if (expectedTargetIdx !== targetEls.length) {
    return { ok: false, code: 'GROUP_TARGETS_NOT_CONTIGUOUS', message: 'Group targets could not be matched contiguously in parent' };
  }

  return { ok: true };
}

/**
 * Verify parent computed display when a Window/getComputedStyle implementation
 * is available (always true in real browsers; optional in minimal fake DOMs).
 */
function checkParentComputedDisplay(parentEl, doc) {
  const view = doc?.defaultView ?? null;
  if (!view || typeof view.getComputedStyle !== 'function') {
    return { ok: true };
  }
  let display;
  try {
    const cs = view.getComputedStyle(parentEl);
    display = typeof cs?.display === 'string' ? cs.display.trim().toLowerCase() : '';
  } catch (err) {
    return { ok: false, code: 'PRECONDITION_CHANGED', message: `Failed to read computed display for group parent: ${getErrMessage(err)}` };
  }
  if (!display) {
    return { ok: false, code: 'PRECONDITION_CHANGED', message: 'Computed display for group parent is unavailable; failing closed' };
  }
  if (DISALLOWED_GROUP_PARENT_DISPLAYS.has(display)) {
    return {
      ok: false,
      code: 'DISALLOWED_PARENT_DISPLAY',
      message: `Cannot group direct children inside parent with computed display "${display}"`,
    };
  }
  return { ok: true };
}

function checkLiveGroupContentModel(parentEl, containerTag, containerRole, targetEls) {
  let parentTag;
  let parentRole;
  const childTags = [];
  const childRoles = [];
  try {
    parentTag = parentEl.localName;
    parentRole = typeof parentEl.getAttribute === 'function' ? parentEl.getAttribute('role') : null;
    for (const el of targetEls) {
      childTags.push(el.localName);
      childRoles.push(typeof el.getAttribute === 'function' ? el.getAttribute('role') : null);
    }
  } catch (err) {
    return { ok: false, code: 'PRECONDITION_CHANGED', message: `Failed to read live group content-model metadata: ${getErrMessage(err)}` };
  }
  const res = validateGroupContentModel({
    parentTag,
    parentRole,
    containerTag,
    containerRole,
    childTags,
    childRoles,
  });
  if (!res.valid) {
    return {
      ok: false,
      code: res.errors[0]?.code || 'INVALID_GROUP_CONTENT_MODEL',
      message: res.errors[0]?.message || 'Live group violates HTML content model',
    };
  }
  return { ok: true };
}

function safeDeref(weakRef) {
  if (weakRef === null) return { ok: true, value: null };
  if (!weakRef || typeof weakRef.deref !== 'function') {
    return { ok: false, value: undefined };
  }
  try {
    return { ok: true, value: weakRef.deref() };
  } catch (_) {
    return { ok: false, value: undefined };
  }
}

function isMoveEntryMovable(entry) {
  return (
    entry &&
    entry.uncertain !== true &&
    entry.outcomeUnverified !== true &&
    entry.containerRemoved !== true &&
    entry.lastObservation?.state !== 'unreachable_gc'
  );
}

function isEntryObservable(entry) {
  return (
    entry &&
    entry.uncertain !== true &&
    entry.outcomeUnverified !== true &&
    entry.lastObservation?.state !== 'unreachable_gc'
  );
}

function isEntryMovable(entry) {
  if (!entry) return false;
  if (entry.kind === 'move') return isMoveEntryMovable(entry);
  if (entry.kind === 'createContainer') {
    return entry.uncertain !== true && entry.outcomeUnverified !== true;
  }
  return false;
}

function validateContext(context) {
  try {
    if (!isStrictPlainObject(context)) {
      return { ok: false, code: 'INVALID_CONTEXT', message: 'Execution context must be a plain object' };
    }
    const { registry, expectedEpoch, expectedHost, rootElement, ownedContainers } = context;
    const explicitDoc = HAS_OWN.call(context, 'document') ? context.document : undefined;

    if (!isValidWeakSet(ownedContainers)) {
      return {
        ok: false,
        code: 'MISSING_OWNERSHIP_STORE',
        message: 'A valid caller-owned WeakSet (`ownedContainers`) is required',
      };
    }
    if (!isValidRegistry(registry)) {
      return {
        ok: false,
        code: 'MISSING_REGISTRY',
        message: 'A valid Inspector registry with resolve() and integer epoch is required',
      };
    }
    if (!Number.isInteger(expectedEpoch)) {
      return { ok: false, code: 'INVALID_EXPECTED_EPOCH', message: 'expectedEpoch must be an integer' };
    }
    if (registry.epoch !== expectedEpoch) {
      return {
        ok: false,
        code: 'STALE_INSPECTION',
        message: `Inspection epoch mismatch (expected ${expectedEpoch}, registry ${registry.epoch})`,
        epoch: expectedEpoch,
      };
    }
    if (expectedHost !== undefined && typeof expectedHost !== 'string') {
      return { ok: false, code: 'INVALID_EXPECTED_HOST', message: 'expectedHost must be a string when provided', epoch: expectedEpoch };
    }

    const doc = explicitDoc ?? rootElement?.ownerDocument ?? globalThis.document ?? null;
    if (!doc || typeof doc.createElement !== 'function') {
      return {
        ok: false,
        code: 'MISSING_DOCUMENT',
        message: 'A valid Document with createElement() is required',
        epoch: expectedEpoch,
      };
    }

    return {
      ok: true,
      registry,
      expectedEpoch,
      expectedHost,
      rootElement: rootElement ?? doc.documentElement ?? null,
      ownedContainers,
      doc,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_CONTEXT',
      message: `Failed to inspect execution context: ${getErrMessage(err)}`,
    };
  }
}

/**
 * Read validated global CSS variables strictly from the frozen `globalConfig`
 * snapshot returned by `validateVirtualTree()`. Fails closed on malformed input;
 * never rereads the caller's raw `plan`.
 */
function readGlobalCssVarsFromSnapshot(globalConfig) {
  if (!isStrictPlainObject(globalConfig)) {
    return { ok: false, code: 'INVALID_GLOBAL_CONFIG', message: 'Validated globalConfig snapshot must be a plain object' };
  }
  if (
    HAS_OWN.call(globalConfig, 'colorScheme') &&
    globalConfig.colorScheme !== undefined &&
    (typeof globalConfig.colorScheme !== 'string' || !ALLOWED_COLOR_SCHEMES.has(globalConfig.colorScheme))
  ) {
    return { ok: false, code: 'INVALID_GLOBAL_CONFIG', message: 'Validated globalConfig.colorScheme is invalid' };
  }
  if (!HAS_OWN.call(globalConfig, 'cssVariables') || globalConfig.cssVariables === undefined) {
    return { ok: true, vars: {} };
  }
  const vars = globalConfig.cssVariables;
  if (!isStrictPlainObject(vars)) {
    return { ok: false, code: 'INVALID_GLOBAL_CONFIG', message: 'Validated globalConfig.cssVariables must be a plain object' };
  }
  const out = {};
  for (const [k, v] of Object.entries(vars)) {
    if (!CSS_VARIABLE_NAME_REGEX.test(k) || typeof v !== 'string') {
      return {
        ok: false,
        code: 'INVALID_GLOBAL_CONFIG',
        message: `Invalid global CSS variable entry "${k}" in snapshot`,
      };
    }
    out[k] = v;
  }
  return { ok: true, vars: Object.freeze(out) };
}

/**
 * Verify a single `createContainer` journal entry and remove the container ONLY
 * when ownership, location, emptiness, tag, styles, and attributes match expected state.
 */
function rollbackCreateContainerEntry(entry, ownedContainers, mode = 'undo', removedNextMap = null) {
  const errorPrefix = mode === 'rollback' ? 'ROLLBACK' : 'UNDO';
  const containerId = typeof entry?.containerId === 'string' ? entry.containerId : '';
  const operationId = typeof entry?.operationId === 'string' ? entry.operationId : '';

  if (entry?.uncertain === true || entry?.outcomeUnverified === true) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Container "${containerId}" insertion outcome is uncertain; skipping destructive removal`,
      },
    };
  }

  let el = null;
  try {
    el = entry?.containerRef && typeof entry.containerRef.deref === 'function'
      ? entry.containerRef.deref()
      : null;
  } catch (err) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'failed',
      verified: false,
      error: { code: 'INVALID_UNDO_RECORD', message: `Failed to dereference container "${containerId}": ${getErrMessage(err)}` },
    };
  }

  if (!el) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'failed',
      verified: false,
      error: { code: 'TARGET_GC', message: `Container "${containerId}" is no longer available in memory` },
    };
  }

  if (!ownedContainers.has(el)) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: 'UNOWNED_CONTAINER',
        message: `Element for "${containerId}" is not registered in ownedContainers; refusing removal`,
      },
    };
  }

  let isConnected;
  let currentParent;
  let expectedParent;
  let childCount;
  try {
    isConnected = el.isConnected !== false;
    currentParent = el.parentNode || null;
    expectedParent = entry.expectedParentRef && typeof entry.expectedParentRef.deref === 'function'
      ? entry.expectedParentRef.deref()
      : null;
    childCount = el.childNodes && typeof el.childNodes.length === 'number' ? el.childNodes.length : -1;
  } catch (err) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Failed to inspect live state for container "${containerId}": ${getErrMessage(err)}`,
      },
    };
  }

  if (!isConnected || currentParent === null) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: 'TARGET_DISCONNECTED',
        message: `Container "${containerId}" is already disconnected or removed externally`,
      },
    };
  }

  if (!expectedParent || currentParent !== expectedParent) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Container "${containerId}" was moved to a different parent externally; leaving untouched`,
      },
    };
  }

  // Verify exact sibling position using captured expectedNextRef (detects same-parent reorder
  // and external anchor movement). Resolve past owned siblings already cleanly removed in this
  // exact reverse-order unwind without weakening external conflict detection.
  let currentNext = null;
  let expectedNext = null;
  try {
    currentNext = el.nextSibling || null;
    if (entry.expectedNextRef && typeof entry.expectedNextRef.deref === 'function') {
      expectedNext = entry.expectedNextRef.deref() ?? undefined;
      if (expectedNext === undefined) {
        return {
          operationId,
          containerId,
          kind: 'createContainer',
          status: 'conflict',
          verified: false,
          error: {
            code: `${errorPrefix}_STRUCTURE_CONFLICT`,
            message: `Original next sibling for container "${containerId}" is no longer available in memory; leaving untouched`,
          },
        };
      }
    } else if (entry.expectedNextRef !== null) {
      return {
        operationId,
        containerId,
        kind: 'createContainer',
        status: 'conflict',
        verified: false,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Missing expectedNextRef for container "${containerId}"; leaving untouched`,
        },
      };
    }

    if (removedNextMap instanceof Map) {
      const seen = new Set();
      while (expectedNext && removedNextMap.has(expectedNext) && !seen.has(expectedNext)) {
        seen.add(expectedNext);
        expectedNext = removedNextMap.get(expectedNext);
      }
    }
  } catch (err) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Failed to verify sibling position for container "${containerId}": ${getErrMessage(err)}`,
      },
    };
  }

  if (currentNext !== expectedNext) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Container "${containerId}" sibling position changed (external reorder or anchor movement); leaving untouched`,
      },
    };
  }

  if (childCount !== 0) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_CONTAINER_NOT_EMPTY`,
        message: `Container "${containerId}" contains ${childCount < 0 ? 'unknown' : childCount} unexpected child node(s); refusing removal`,
      },
    };
  }

  // Verify container tag, inline style snapshot, and exact non-style attribute set.
  try {
    if (typeof el.localName !== 'string' || el.localName.toLowerCase() !== entry.expectedTag) {
      return {
        operationId,
        containerId,
        kind: 'createContainer',
        status: 'conflict',
        verified: false,
        error: {
          code: `${errorPrefix}_CONTAINER_MODIFIED`,
          message: `Container "${containerId}" tag no longer matches expected <${entry.expectedTag}>`,
        },
      };
    }

    const currentStyle = readStyleSnapshot(el);
    if (!styleSnapshotsEqual(currentStyle, entry.expectedStyle)) {
      return {
        operationId,
        containerId,
        kind: 'createContainer',
        status: 'conflict',
        verified: false,
        error: {
          code: `${errorPrefix}_CONTAINER_MODIFIED`,
          message: `Container "${containerId}" inline style was modified externally; leaving untouched`,
        },
      };
    }

    const currentAttrs = readAllNonStyleAttrs(el);
    if (!attrMapsEqual(currentAttrs, entry.expectedAttrs)) {
      return {
        operationId,
        containerId,
        kind: 'createContainer',
        status: 'conflict',
        verified: false,
        error: {
          code: `${errorPrefix}_CONTAINER_MODIFIED`,
          message: `Container "${containerId}" attributes were modified externally; leaving untouched`,
        },
      };
    }
  } catch (err) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Failed to verify container "${containerId}" integrity: ${getErrMessage(err)}`,
      },
    };
  }

  // All conflict checks passed — remove and verify removal.
  try {
    el.remove();
  } catch (err) {
    // Re-read to determine if remove partially succeeded before throwing.
    try {
      if (el.isConnected === false && el.parentNode === null) {
        return {
          operationId,
          containerId,
          kind: 'createContainer',
          status: mode === 'rollback' ? 'rolled-back' : 'restored',
          verified: true,
          partialThrow: true,
        };
      }
    } catch (_) {
      return {
        operationId,
        containerId,
        kind: 'createContainer',
        status: 'conflict',
        verified: false,
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_STRUCTURE_CONFLICT`,
          message: `Container "${containerId}" removal threw and post-removal state could not be verified: ${getErrMessage(err)}`,
        },
      };
    }
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'failed',
      verified: false,
      error: { code: 'DOM_RESTORE_ERROR', message: getErrMessage(err) },
    };
  }

  // Post-removal verification: never claim success unless removal actually occurred.
  try {
    if (el.isConnected !== false || el.parentNode !== null) {
      return {
        operationId,
        containerId,
        kind: 'createContainer',
        status: 'failed',
        verified: false,
        error: {
          code: 'ROLLBACK_VERIFICATION_FAILED',
          message: `Container "${containerId}" remained connected after remove()`,
        },
      };
    }
  } catch (err) {
    return {
      operationId,
      containerId,
      kind: 'createContainer',
      status: 'conflict',
      verified: false,
      outcomeUnverified: true,
      error: {
        code: `${errorPrefix}_STRUCTURE_CONFLICT`,
        message: `Post-removal verification threw for "${containerId}": ${getErrMessage(err)}`,
      },
    };
  }

  return {
    operationId,
    containerId,
    kind: 'createContainer',
    status: mode === 'rollback' ? 'rolled-back' : 'restored',
    verified: true,
    _removedEl: el,
    _removedNext: currentNext,
  };
}

/**
 * Build an anchored position proof establishing whether `target` already sits
 * at its exact original position in `origParent` without mutating the DOM.
 *
 * Right neighbor (strict; never skips absent siblings):
 *   - origNextRef === null -> target.nextSibling === null
 *   - else -> exact live connected origNext in origParent === target.nextSibling
 *
 * Left neighbor (either direct match, or anchored active-container prefix match):
 *   - (a) Direct: origPrev === null -> target.previousSibling === null,
 *                 else exact live connected origPrev in origParent === target.previousSibling.
 *   - (b) Anchored active-container prefix (only when !containerRemoved && moveIndex > 0):
 *         W live, connected, owned in origParent, light-DOM valid, target.previousSibling === W,
 *         every earlier member E[0..moveIndex-1] connected with parentNode === W,
 *         E[0].originalParentRef === origParent, and W.previousSibling === E[0].originalPrevRef.
 *
 * Zero inspection of text, attributes, styles, or descendants of any site element.
 */
function checkAlreadyRestoredPosition(entry, target, W, origParent, ownedContainers, groupEntries, expectedDoc) {
  let parentConnected;
  try {
    parentConnected = origParent.isConnected !== false;
  } catch (err) {
    return { status: 'unverifiable', message: `Failed to read original parent connectivity: ${getErrMessage(err)}` };
  }
  if (!parentConnected) {
    return { status: 'unproven', reason: 'ORIGINAL_PARENT_DISCONNECTED' };
  }

  const targetRoot = checkLightDomRoot(target, expectedDoc, `Target "${entry.targetId}"`);
  const parentRoot = checkLightDomRoot(origParent, expectedDoc, `Original parent of "${entry.targetId}"`);
  if (!targetRoot.ok || !parentRoot.ok) {
    return { status: 'unverifiable', message: !targetRoot.ok ? targetRoot.message : parentRoot.message };
  }

  let curNext;
  let curPrev;
  try {
    curNext = target.nextSibling || null;
    curPrev = target.previousSibling || null;
  } catch (err) {
    return { status: 'unverifiable', message: `Failed to read live siblings of "${entry.targetId}": ${getErrMessage(err)}` };
  }

  // Exact right-neighbor proof (strict; zero absent-sibling skipping).
  if (entry.originalNextRef === null) {
    if (curNext !== null) {
      return { status: 'unproven', reason: 'RIGHT_NEIGHBOR_MISMATCH' };
    }
  } else {
    const nextDeref = safeDeref(entry.originalNextRef);
    if (!nextDeref.ok || !nextDeref.value) {
      return { status: 'unproven', reason: 'RIGHT_NEIGHBOR_UNAVAILABLE' };
    }
    const origNext = nextDeref.value;
    let nextOk = false;
    try {
      nextOk = origNext.isConnected !== false && origNext.parentNode === origParent && curNext === origNext;
    } catch (err) {
      return { status: 'unverifiable', message: `Failed to inspect original next sibling of "${entry.targetId}": ${getErrMessage(err)}` };
    }
    if (!nextOk) {
      return { status: 'unproven', reason: 'RIGHT_NEIGHBOR_MISMATCH' };
    }
  }

  // Left-neighbor proof (a): exact direct predecessor match.
  if (entry.originalPrevRef === null) {
    if (curPrev === null) {
      return { status: 'already_restored' };
    }
    return { status: 'unproven', reason: 'LEFT_NEIGHBOR_MISMATCH' };
  }

  const prevDeref = safeDeref(entry.originalPrevRef);
  if (!prevDeref.ok || !prevDeref.value) {
    return { status: 'unproven', reason: 'LEFT_NEIGHBOR_UNAVAILABLE' };
  }
  const origPrev = prevDeref.value;
  try {
    if (origPrev.isConnected !== false && origPrev.parentNode === origParent && curPrev === origPrev) {
      return { status: 'already_restored' };
    }
  } catch (err) {
    return { status: 'unverifiable', message: `Failed to inspect original previous sibling of "${entry.targetId}": ${getErrMessage(err)}` };
  }

  // Left-neighbor proof (b): anchored active-container prefix match.
  if (entry.containerRemoved === true || entry.moveIndex <= 0) {
    return { status: 'unproven', reason: 'LEFT_NEIGHBOR_MISMATCH' };
  }
  if (!W || !ownedContainers.has(W) || curPrev !== W) {
    return { status: 'unproven', reason: 'LEFT_NEIGHBOR_MISMATCH' };
  }

  let wConnected;
  let wParent;
  let wPrev;
  try {
    wConnected = W.isConnected !== false;
    wParent = W.parentNode || null;
    wPrev = W.previousSibling || null;
  } catch (err) {
    return { status: 'unverifiable', message: `Failed to inspect container "${entry.containerId}": ${getErrMessage(err)}` };
  }
  if (!wConnected || wParent !== origParent) {
    return { status: 'unproven', reason: 'CONTAINER_DISPLACED' };
  }
  const wRoot = checkLightDomRoot(W, expectedDoc, `Container "${entry.containerId}"`);
  if (!wRoot.ok) {
    return { status: 'unverifiable', message: wRoot.message };
  }

  if (!Array.isArray(groupEntries) || groupEntries.length <= entry.moveIndex) {
    return { status: 'unproven', reason: 'PREFIX_INCOMPLETE' };
  }

  // Every earlier member E[0..moveIndex-1] must exist, stay contiguous by index,
  // and remain live & connected directly inside W.
  for (let j = 0; j < entry.moveIndex; j++) {
    const prefixEntry = groupEntries[j];
    if (!prefixEntry || prefixEntry.moveIndex !== j || prefixEntry.containerId !== entry.containerId) {
      return { status: 'unproven', reason: 'PREFIX_INCOMPLETE' };
    }
    const pDeref = safeDeref(prefixEntry.targetRef);
    if (!pDeref.ok || !pDeref.value) {
      return { status: 'unproven', reason: 'PREFIX_MEMBER_MISSING' };
    }
    const pEl = pDeref.value;
    let pOk = false;
    try {
      pOk = pEl.isConnected !== false && pEl.parentNode === W;
    } catch (err) {
      return { status: 'unverifiable', message: `Failed to inspect prefix member "${prefixEntry.targetId}": ${getErrMessage(err)}` };
    }
    if (!pOk) {
      return { status: 'unproven', reason: 'PREFIX_MEMBER_MISSING' };
    }
  }

  // Verify W still occupies firstMember's exact original left boundary.
  const firstEntry = groupEntries[0];
  const firstParentDeref = safeDeref(firstEntry.originalParentRef);
  if (!firstParentDeref.ok || firstParentDeref.value !== origParent) {
    return { status: 'unproven', reason: 'FIRST_MEMBER_PARENT_MISMATCH' };
  }

  if (firstEntry.originalPrevRef === null) {
    if (wPrev !== null) {
      return { status: 'unproven', reason: 'CONTAINER_LEFT_BOUNDARY_SHIFTED' };
    }
    return { status: 'already_restored' };
  }

  const firstPrevDeref = safeDeref(firstEntry.originalPrevRef);
  if (!firstPrevDeref.ok || !firstPrevDeref.value) {
    return { status: 'unproven', reason: 'FIRST_MEMBER_PREV_UNAVAILABLE' };
  }
  const firstPrev = firstPrevDeref.value;
  let firstPrevOk = false;
  try {
    firstPrevOk = firstPrev.isConnected !== false && firstPrev.parentNode === origParent && wPrev === firstPrev;
  } catch (err) {
    return { status: 'unverifiable', message: `Failed to inspect first member predecessor: ${getErrMessage(err)}` };
  }
  if (!firstPrevOk) {
    return { status: 'unproven', reason: 'CONTAINER_LEFT_BOUNDARY_SHIFTED' };
  }

  return { status: 'already_restored' };
}

/**
 * Restore or idempotently classify a single V2.1.2 `move` journal entry.
 * Enforces:
 * - Zero mutation for `already_restored`, `detached_current`, `moved_elsewhere`, `unverifiable`.
 * - `already_restored` check runs BEFORE `containerRemoved` rejection.
 * - Mandatory Option 1: before restoring `moveIndex === 0` (A) out of W,
 *   independently verify W.previousSibling === A.originalPrev (or null).
 * - Zero inspection of target text, attributes, styles, or descendants.
 */
function rollbackMoveEntry(entry, ownedContainers, mode, ctx) {
  const { removedNextMap, groupEntries, explicitDoc } = ctx;
  const errorPrefix = mode === 'rollback' ? 'ROLLBACK' : 'UNDO';
  const operationId = typeof entry?.operationId === 'string' ? entry.operationId : '';
  const containerId = typeof entry?.containerId === 'string' ? entry.containerId : '';
  const targetId = typeof entry?.targetId === 'string' ? entry.targetId : '';
  const now = Date.now();

  const makeOutcome = (status, classification, extra = {}) => ({
    operationId,
    containerId,
    targetId,
    kind: 'move',
    status,
    classification,
    verified: status === 'restored' || status === 'rolled-back',
    mutated: extra.mutated ?? false,
    ...(extra.outcomeUnverified ? { outcomeUnverified: true } : {}),
    ...(extra.possiblyChanged ? { possiblyChanged: true } : {}),
    ...(extra.partialThrow ? { partialThrow: true } : {}),
    ...(extra.error ? { error: extra.error } : {}),
    _observedState: extra.observedState ?? classification,
    _observedCode: extra.error?.code ?? classification,
    _observedAt: now,
    _markUncertain: Boolean(extra.markUncertain),
  });

  // 1. Safety hold for prior uncertain / outcome-unverified mutations.
  if (entry?.uncertain === true || entry?.outcomeUnverified === true) {
    return makeOutcome('conflict', 'unverifiable', {
      outcomeUnverified: true,
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Move of "${targetId}" has an uncertain outcome; refusing automatic restoration`,
      },
    });
  }

  // 2. Bind local strong references for the duration of this synchronous step.
  const targetDeref = safeDeref(entry.targetRef);
  const wDeref = safeDeref(entry.containerRef);
  const parentDeref = safeDeref(entry.originalParentRef);
  const prevDeref = safeDeref(entry.originalPrevRef);

  const target = targetDeref.ok ? targetDeref.value : undefined;
  const W = wDeref.ok ? wDeref.value : undefined;
  const origParent = parentDeref.ok ? parentDeref.value : undefined;
  const origPrev = prevDeref.ok ? prevDeref.value : undefined;

  // 3. GC'd target is terminally unavailable (never recreated or skipped).
  if (target === undefined || target === null) {
    return makeOutcome('conflict', 'unreachable_gc', {
      error: {
        code: 'TARGET_GC',
        message: `Target "${targetId}" is no longer reachable in memory; cannot restore`,
      },
    });
  }

  // 4. Read live target & parent connectivity without touching target contents/descendants.
  let targetConnected;
  let targetParent;
  let expectedDoc = explicitDoc ?? null;
  try {
    targetConnected = target.isConnected !== false;
    targetParent = target.parentNode || null;
    if (!expectedDoc && origParent) {
      expectedDoc = origParent.ownerDocument ?? null;
    }
  } catch (err) {
    return makeOutcome('conflict', 'unverifiable', {
      outcomeUnverified: true,
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Failed to inspect live state for target "${targetId}": ${getErrMessage(err)}`,
      },
    });
  }

  // 5. Idempotent `already_restored` check — runs BEFORE `containerRemoved`!
  if (origParent && targetConnected && targetParent === origParent) {
    const posCheck = checkAlreadyRestoredPosition(
      entry,
      target,
      W,
      origParent,
      ownedContainers,
      groupEntries,
      expectedDoc
    );
    if (posCheck.status === 'already_restored') {
      return makeOutcome(mode === 'rollback' ? 'rolled-back' : 'restored', 'already_restored', {
        mutated: false,
      });
    }
    if (posCheck.status === 'unverifiable') {
      return makeOutcome('conflict', 'unverifiable', {
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: posCheck.message,
        },
      });
    }
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Target "${targetId}" is in original parent but original position is unproven (${posCheck.reason}); leaving untouched`,
      },
    });
  }

  // 6. Closed container lifecycle: never move targets out of removed/reattached/detached W.
  if (entry.containerRemoved === true) {
    if (!targetConnected && targetParent === W) {
      return makeOutcome('conflict', 'in_detached_container', {
        error: {
          code: 'CONTAINER_ALREADY_REMOVED',
          message: `Container "${containerId}" was already removed; refusing to pull "${targetId}" from detached container`,
        },
      });
    }
    if (!targetConnected && targetParent === null) {
      return makeOutcome('conflict', 'detached_current', {
        error: {
          code: 'TARGET_DETACHED',
          message: `Target "${targetId}" is currently detached and container "${containerId}" was already removed`,
        },
      });
    }
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: targetParent === W ? 'CONTAINER_REINSERTED_EXTERNALLY' : 'CONTAINER_ALREADY_REMOVED',
        message: targetParent === W
          ? `Container "${containerId}" was reinserted externally after removal; leaving "${targetId}" untouched`
          : `Target "${targetId}" is outside removed container "${containerId}"; leaving untouched`,
      },
    });
  }

  // 7. Active container: classify detached / in_detached_container / moved_elsewhere.
  if (!targetConnected && targetParent === null) {
    return makeOutcome('conflict', 'detached_current', {
      error: {
        code: 'TARGET_DETACHED',
        message: `Target "${targetId}" is currently detached; never recreating or reinserting`,
      },
    });
  }
  if (!targetConnected && targetParent === W) {
    return makeOutcome('conflict', 'in_detached_container', {
      error: {
        code: 'TARGET_DISCONNECTED',
        message: `Container "${containerId}" is detached while holding "${targetId}"; refusing to resurrect into live DOM`,
      },
    });
  }
  if (!W || targetParent !== W) {
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Target "${targetId}" was moved outside container "${containerId}" externally; leaving untouched`,
      },
    });
  }

  // 8. Move-out execution from live owned container `W` back into `origParent`.
  if (!ownedContainers.has(W)) {
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: 'UNOWNED_CONTAINER',
        message: `Container "${containerId}" is not registered in ownedContainers; refusing move restoration`,
      },
    });
  }
  if (!origParent) {
    return makeOutcome('conflict', 'unreachable_gc', {
      error: {
        code: 'TARGET_GC',
        message: `Original parent for "${targetId}" is no longer available in memory`,
      },
    });
  }

  let wConnected;
  let wParent;
  let wPrev;
  let wNext;
  let origParentConnected;
  try {
    wConnected = W.isConnected !== false;
    wParent = W.parentNode || null;
    wPrev = W.previousSibling || null;
    wNext = W.nextSibling || null;
    origParentConnected = origParent.isConnected !== false;
  } catch (err) {
    return makeOutcome('conflict', 'unverifiable', {
      outcomeUnverified: true,
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Failed to inspect live container/parent state for "${targetId}": ${getErrMessage(err)}`,
      },
    });
  }
  if (!wConnected || !origParentConnected || wParent !== origParent) {
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Container "${containerId}" is no longer connected inside the original parent; leaving "${targetId}" untouched`,
      },
    });
  }

  const tRoot = checkLightDomRoot(target, expectedDoc, `Target "${targetId}"`);
  const wRoot = checkLightDomRoot(W, expectedDoc, `Container "${containerId}"`);
  const pRoot = checkLightDomRoot(origParent, expectedDoc, `Original parent of "${targetId}"`);
  if (!tRoot.ok || !wRoot.ok || !pRoot.ok) {
    const bad = !tRoot.ok ? tRoot : (!wRoot.ok ? wRoot : pRoot);
    return makeOutcome('conflict', 'unverifiable', {
      outcomeUnverified: true,
      error: { code: bad.code, message: bad.message },
    });
  }

  // Mandatory Option 1: before restoring first group member (moveIndex === 0),
  // independently prove W still occupies A's exact original left boundary.
  if (entry.moveIndex === 0) {
    if (entry.originalPrevRef === null) {
      if (wPrev !== null) {
        return makeOutcome('conflict', 'moved_elsewhere', {
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Container "${containerId}" is no longer the first child where "${targetId}" originally sat`,
          },
        });
      }
    } else {
      if (origPrev === undefined || origPrev === null) {
        return makeOutcome('conflict', 'moved_elsewhere', {
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Original predecessor for first group member "${targetId}" is unavailable; refusing restoration`,
          },
        });
      }
      let firstPrevOk = false;
      try {
        firstPrevOk = origPrev.isConnected !== false && origPrev.parentNode === origParent && wPrev === origPrev;
      } catch (err) {
        return makeOutcome('conflict', 'unverifiable', {
          outcomeUnverified: true,
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Failed to verify original predecessor for "${targetId}": ${getErrMessage(err)}`,
          },
        });
      }
      if (!firstPrevOk) {
        return makeOutcome('conflict', 'moved_elsewhere', {
          error: {
            code: `${errorPrefix}_MOVE_CONFLICT`,
            message: `Container "${containerId}" no longer immediately follows "${targetId}"'s original predecessor; refusing restoration`,
          },
        });
      }
    }
  }

  // Resolve destination next sibling strictly from this entry's own originalNextRef.
  // Never substitute another group member's next sibling for a detached/missing/GC'd anchor.
  // Only `removedNextMap` (cleanly removed owned containers in this unwind) may be followed.
  const nextDeref = safeDeref(entry.originalNextRef ?? null);
  if (!nextDeref.ok || nextDeref.value === undefined) {
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Original next sibling for "${targetId}" is no longer available in memory; leaving untouched`,
      },
    });
  }
  let resolvedNext = nextDeref.value;

  if (removedNextMap instanceof Map) {
    const seenNodes = new Set();
    while (resolvedNext && removedNextMap.has(resolvedNext) && !seenNodes.has(resolvedNext)) {
      seenNodes.add(resolvedNext);
      resolvedNext = removedNextMap.get(resolvedNext);
    }
  }

  if (resolvedNext !== null) {
    let nextOk = false;
    try {
      nextOk = resolvedNext.isConnected !== false && resolvedNext.parentNode === origParent;
    } catch (err) {
      return makeOutcome('conflict', 'unverifiable', {
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Failed to verify destination sibling for "${targetId}": ${getErrMessage(err)}`,
        },
      });
    }
    if (!nextOk) {
      return makeOutcome('conflict', 'moved_elsewhere', {
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Original next sibling for "${targetId}" is no longer inside the original parent; leaving untouched`,
        },
      });
    }
  }

  // Destination adjacency proof (never hop over unknown foreign elements, comments,
  // or non-whitespace text nodes; whitespace-only formatting nodes left after W are allowed).
  let adjOk = wNext === resolvedNext || hasOnlyWhitespaceBetween(W, resolvedNext);
  if (!adjOk && origPrev !== undefined && origPrev !== null) {
    try {
      const prevInParent = origPrev.isConnected !== false && origPrev.parentNode === origParent;
      if (prevInParent) {
        adjOk = resolvedNext === null
          ? origPrev.nextSibling === null
          : resolvedNext.previousSibling === origPrev;
      }
    } catch (err) {
      return makeOutcome('conflict', 'unverifiable', {
        outcomeUnverified: true,
        error: {
          code: `${errorPrefix}_MOVE_CONFLICT`,
          message: `Failed to verify destination adjacency for "${targetId}": ${getErrMessage(err)}`,
        },
      });
    }
  }
  if (!adjOk) {
    return makeOutcome('conflict', 'moved_elsewhere', {
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Destination slot for "${targetId}" changed externally; refusing to guess an insertion position`,
      },
    });
  }

  // Execute move back into originalParent before resolvedNext.
  try {
    origParent.insertBefore(target, resolvedNext);
  } catch (err) {
    let rereadOk = false;
    let postConnected = false;
    let postParent = null;
    let postNext = null;
    try {
      postConnected = target.isConnected !== false;
      postParent = target.parentNode || null;
      postNext = target.nextSibling || null;
      rereadOk = true;
    } catch (_) {
      rereadOk = false;
    }
    if (!rereadOk) {
      return makeOutcome('conflict', 'unverifiable', {
        outcomeUnverified: true,
        possiblyChanged: true,
        markUncertain: true,
        error: {
          code: 'DOM_RESTORE_ERROR',
          message: `Restoring "${targetId}" threw and post-failure state could not be verified: ${getErrMessage(err)}`,
        },
      });
    }
    if (postConnected && postParent === origParent && postNext === resolvedNext) {
      return makeOutcome(mode === 'rollback' ? 'rolled-back' : 'restored', 'restored', {
        mutated: true,
        partialThrow: true,
      });
    }
    if (postConnected && postParent === W) {
      return makeOutcome('failed', 'in_container', {
        error: { code: 'DOM_RESTORE_ERROR', message: getErrMessage(err) },
      });
    }
    return makeOutcome('conflict', 'unverifiable', {
      outcomeUnverified: true,
      mutated: true,
      markUncertain: true,
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Restoring "${targetId}" threw and target ended in an unexpected state: ${getErrMessage(err)}`,
      },
    });
  }

  // Post-move verification.
  try {
    const postConnected = target.isConnected !== false;
    const postParent = target.parentNode || null;
    const postNext = target.nextSibling || null;
    if (!postConnected || postParent !== origParent || postNext !== resolvedNext) {
      return makeOutcome('conflict', 'unverifiable', {
        outcomeUnverified: true,
        mutated: true,
        markUncertain: true,
        error: {
          code: 'ROLLBACK_VERIFICATION_FAILED',
          message: `Target "${targetId}" did not settle at its expected original position after restoration`,
        },
      });
    }
  } catch (err) {
    return makeOutcome('conflict', 'unverifiable', {
      outcomeUnverified: true,
      possiblyChanged: true,
      markUncertain: true,
      error: {
        code: `${errorPrefix}_MOVE_CONFLICT`,
        message: `Post-restoration verification threw for "${targetId}": ${getErrMessage(err)}`,
      },
    });
  }

  return makeOutcome(mode === 'rollback' ? 'rolled-back' : 'restored', 'restored', {
    mutated: true,
  });
}

/**
 * Unwind a unified chronological journal strictly in reverse order (`length - 1` -> `0`).
 * Preserves standalone V2.1.1 `rollbackCreateContainerEntry()` semantics unchanged.
 * Returns rollback results, retained entries (chronological), resolved audit summary,
 * and retryability/movability metadata.
 */
function unwindJournalReverse(journal, ownedContainers, mode = 'rollback', explicitDoc = null) {
  const results = [];
  const retainedEntries = [];
  const newlyResolved = [];
  const removedNextMap = new Map();
  const removedContainerIds = new Set();
  const groupEntriesById = new Map();
  let restoredCount = 0;
  let alreadyRestoredCount = 0;
  let conflictCount = 0;
  let failedCount = 0;

  // Index move entries by groupId (sorted by moveIndex) for read-only prefix proof lookups.
  for (const entry of journal) {
    if (entry && entry.kind === 'move' && typeof entry.groupId === 'string') {
      if (!groupEntriesById.has(entry.groupId)) {
        groupEntriesById.set(entry.groupId, []);
      }
      groupEntriesById.get(entry.groupId).push(entry);
    }
  }
  for (const list of groupEntriesById.values()) {
    list.sort((a, b) => (a.moveIndex ?? 0) - (b.moveIndex ?? 0));
  }

  for (let i = journal.length - 1; i >= 0; i--) {
    const entry = journal[i];
    if (!entry || (entry.kind !== 'createContainer' && entry.kind !== 'move')) {
      failedCount++;
      retainedEntries.push(entry);
      results.push({
        operationId: typeof entry?.operationId === 'string' ? entry.operationId : '',
        containerId: typeof entry?.containerId === 'string' ? entry.containerId : '',
        kind: typeof entry?.kind === 'string' ? entry.kind : 'unknown',
        status: 'failed',
        verified: false,
        error: { code: 'UNSUPPORTED_JOURNAL_ENTRY', message: `Unsupported journal entry kind "${String(entry?.kind)}"` },
      });
      continue;
    }

    if (entry.kind === 'createContainer') {
      const res = rollbackCreateContainerEntry(entry, ownedContainers, mode, removedNextMap);
      const { _removedEl, _removedNext, ...publicRes } = res;
      results.push(publicRes);
      if (publicRes.status === 'rolled-back' || publicRes.status === 'restored') {
        restoredCount++;
        if (_removedEl) removedNextMap.set(_removedEl, _removedNext ?? null);
        if (entry.containerId) removedContainerIds.add(entry.containerId);
        newlyResolved.push({
          operationId: publicRes.operationId,
          containerId: publicRes.containerId,
          kind: 'createContainer',
          finalStatus: 'removed',
          mutated: true,
        });
      } else if (publicRes.status === 'conflict') {
        conflictCount++;
        retainedEntries.push({
          ...entry,
          lastObservation: {
            state: publicRes.outcomeUnverified ? 'unverifiable' : 'conflict',
            code: publicRes.error?.code ?? 'CONFLICT',
            observedAt: Date.now(),
          },
        });
      } else {
        failedCount++;
        retainedEntries.push({
          ...entry,
          lastObservation: {
            state: 'failed',
            code: publicRes.error?.code ?? 'FAILED',
            observedAt: Date.now(),
          },
        });
      }
      continue;
    }

    // V2.1.2 `move` entry restoration.
    const moveRes = rollbackMoveEntry(entry, ownedContainers, mode, {
      removedNextMap,
      groupEntries: groupEntriesById.get(entry.groupId) ?? null,
      explicitDoc,
    });
    const {
      _observedState,
      _observedCode,
      _observedAt,
      _markUncertain,
      ...publicMoveRes
    } = moveRes;
    results.push(publicMoveRes);

    if (publicMoveRes.status === 'rolled-back' || publicMoveRes.status === 'restored') {
      if (publicMoveRes.classification === 'already_restored') {
        alreadyRestoredCount++;
      } else {
        restoredCount++;
      }
      newlyResolved.push({
        operationId: publicMoveRes.operationId,
        containerId: publicMoveRes.containerId,
        targetId: publicMoveRes.targetId,
        kind: 'move',
        finalStatus: publicMoveRes.classification === 'already_restored' ? 'already_restored' : 'restored',
        mutated: Boolean(publicMoveRes.mutated),
      });
    } else {
      if (publicMoveRes.status === 'conflict') {
        conflictCount++;
      } else {
        failedCount++;
      }
      retainedEntries.push({
        ...entry,
        ...(_markUncertain ? { uncertain: true, outcomeUnverified: true } : {}),
        lastObservation: {
          state: _observedState,
          code: _observedCode,
          observedAt: _observedAt,
        },
      });
    }
  }

  // Restore chronological order on retained entries so a later retry still unwinds in reverse.
  retainedEntries.reverse();

  // Propagate closed container lifecycle to any retained move entries whose owning W was cleanly removed.
  if (removedContainerIds.size > 0) {
    for (let i = 0; i < retainedEntries.length; i++) {
      const e = retainedEntries[i];
      if (e && e.kind === 'move' && removedContainerIds.has(e.containerId)) {
        retainedEntries[i] = { ...e, containerRemoved: true };
      }
    }
  }

  const movable = retainedEntries.some(isEntryMovable);
  const retryable = movable || retainedEntries.some(isEntryObservable);

  return {
    results,
    retainedEntries,
    newlyResolved,
    restoredCount,
    alreadyRestoredCount,
    conflictCount,
    failedCount,
    movable,
    retryable,
  };
}

/**
 * Execute a single validated `createContainer` insertion (Steps A/B/C) using
 * exact V2.1.1 ownership-registration and uncertainty-accounting semantics.
 */
function executeCreateContainerStep(spec) {
  const {
    operationId,
    containerId,
    opName,
    tag,
    role,
    attrs,
    style,
    anchorEl,
    insertionParent,
    doc,
    ownedContainers,
  } = spec;

  // Step A: Create detached wrapper & apply validated role/attrs/style safely.
  let wrapper;
  let expectedStyle;
  let expectedAttrs;
  try {
    wrapper = doc.createElement(tag);
    if (role !== undefined) {
      wrapper.setAttribute('role', role);
    }
    if (attrs !== undefined) {
      for (const [attrName, attrValue] of Object.entries(attrs)) {
        wrapper.setAttribute(attrName, attrValue);
      }
    }
    if (style !== undefined) {
      for (const [prop, val] of Object.entries(style)) {
        wrapper.style.setProperty(camelToKebab(prop), val);
      }
    }
    if (wrapper.childNodes && wrapper.childNodes.length !== 0) {
      throw new Error('Newly created container is unexpectedly non-empty');
    }
    const descCheck = checkOwnedDescendantSafe(wrapper, ownedContainers);
    if (!descCheck.ok) {
      throw new Error(`Ownership descendant check failed: ${descCheck.error}`);
    }
    if (descCheck.found) {
      throw new Error('Newly created container unexpectedly contains an owned descendant');
    }
    expectedStyle = readStyleSnapshot(wrapper);
    expectedAttrs = readAllNonStyleAttrs(wrapper);
  } catch (err) {
    return {
      ok: false,
      wrapper: null,
      mutated: false,
      uncertain: false,
      journalEntry: null,
      finding: null,
      result: {
        operationId,
        containerId,
        op: opName,
        status: 'failed',
        changed: false,
        error: { code: 'CONTAINER_CREATION_ERROR', message: getErrMessage(err) },
      },
    };
  }

  // Step B: Insert using approved `before` placement ONLY.
  // Ownership is added strictly AFTER confirmed insertion.
  try {
    insertionParent.insertBefore(wrapper, anchorEl);
  } catch (err) {
    let rereadOk = false;
    let isConnected = false;
    let actualParent = null;
    let actualPrev = null;
    let actualNext = null;
    try {
      isConnected = wrapper.isConnected !== false;
      actualParent = wrapper.parentNode || null;
      actualPrev = wrapper.previousSibling || null;
      actualNext = wrapper.nextSibling || null;
      rereadOk = true;
    } catch (_) {
      rereadOk = false;
    }

    if (!rereadOk) {
      return {
        ok: false,
        wrapper,
        mutated: false,
        uncertain: true,
        journalEntry: {
          kind: 'createContainer',
          operationId,
          containerId,
          containerRef: new WeakRef(wrapper),
          expectedParentRef: new WeakRef(insertionParent),
          expectedAnchorRef: new WeakRef(anchorEl),
          expectedPrevRef: null,
          expectedNextRef: null,
          expectedTag: tag,
          expectedStyle,
          expectedAttrs,
          inserted: null,
          ownershipRegistered: false,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: 'INSERT_STATE_REREAD_FAILED',
        },
        finding: {
          operationId,
          containerId,
          severity: 'unverifiable',
          code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
          message: `insertBefore() threw for "${containerId}" and post-failure DOM state could not be reread`,
        },
        result: {
          operationId,
          containerId,
          op: opName,
          status: 'failed',
          changed: false,
          possiblyChanged: true,
          outcomeUnverified: true,
          error: { code: 'INSERT_EXECUTION_ERROR', message: getErrMessage(err) },
        },
      };
    }

    if (!isConnected && actualParent === null) {
      return {
        ok: false,
        wrapper,
        mutated: false,
        uncertain: false,
        journalEntry: null,
        finding: null,
        result: {
          operationId,
          containerId,
          op: opName,
          status: 'failed',
          changed: false,
          error: { code: 'INSERT_EXECUTION_ERROR', message: getErrMessage(err) },
        },
      };
    }

    if (isConnected && actualParent === insertionParent && actualNext === anchorEl) {
      ownedContainers.add(wrapper);
      return {
        ok: false,
        wrapper,
        mutated: true,
        uncertain: false,
        journalEntry: {
          kind: 'createContainer',
          operationId,
          containerId,
          containerRef: new WeakRef(wrapper),
          expectedParentRef: new WeakRef(insertionParent),
          expectedAnchorRef: new WeakRef(anchorEl),
          expectedPrevRef: actualPrev ? new WeakRef(actualPrev) : null,
          expectedNextRef: new WeakRef(anchorEl),
          expectedTag: tag,
          expectedStyle,
          expectedAttrs,
          inserted: true,
          partialThrow: true,
          ownershipRegistered: true,
          uncertain: false,
          outcomeUnverified: false,
        },
        finding: null,
        result: {
          operationId,
          containerId,
          op: opName,
          status: 'failed',
          changed: true,
          error: { code: 'INSERT_PARTIAL_FAILURE', message: getErrMessage(err) },
        },
      };
    }

    const actuallyMutated = isConnected || actualParent !== null;
    return {
      ok: false,
      wrapper,
      mutated: actuallyMutated,
      uncertain: true,
      journalEntry: {
        kind: 'createContainer',
        operationId,
        containerId,
        containerRef: new WeakRef(wrapper),
        expectedParentRef: new WeakRef(insertionParent),
        expectedAnchorRef: new WeakRef(anchorEl),
        expectedPrevRef: actualPrev ? new WeakRef(actualPrev) : null,
        expectedNextRef: actualNext ? new WeakRef(actualNext) : null,
        expectedTag: tag,
        expectedStyle,
        expectedAttrs,
        inserted: actuallyMutated ? true : null,
        ownershipRegistered: false,
        uncertain: true,
        outcomeUnverified: true,
        failureReason: isConnected && actualParent === insertionParent
          ? 'INSERT_UNEXPECTED_POSITION'
          : 'INSERT_UNEXPECTED_PARENT',
      },
      finding: {
        operationId,
        containerId,
        severity: 'unverifiable',
        code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
        message: isConnected && actualParent === insertionParent
          ? `insertBefore() threw for "${containerId}" and wrapper settled at an unexpected sibling position`
          : `insertBefore() threw for "${containerId}" and wrapper ended in an unexpected parent`,
      },
      result: {
        operationId,
        containerId,
        op: opName,
        status: 'failed',
        changed: actuallyMutated,
        outcomeUnverified: true,
        error: {
          code: isConnected && actualParent === insertionParent ? 'INSERT_UNEXPECTED_POSITION' : 'INSERT_UNEXPECTED_PARENT',
          message: getErrMessage(err),
        },
      },
    };
  }

  // Step C: Post-insertion live confirmation before ownership registration.
  let postConnected = false;
  let postParent = null;
  let postPrev = null;
  let postNext = null;
  try {
    postConnected = wrapper.isConnected !== false;
    postParent = wrapper.parentNode || null;
    postPrev = wrapper.previousSibling || null;
    postNext = wrapper.nextSibling || null;
  } catch (err) {
    return {
      ok: false,
      wrapper,
      mutated: false,
      uncertain: true,
      journalEntry: {
        kind: 'createContainer',
        operationId,
        containerId,
        containerRef: new WeakRef(wrapper),
        expectedParentRef: new WeakRef(insertionParent),
        expectedAnchorRef: new WeakRef(anchorEl),
        expectedPrevRef: null,
        expectedNextRef: null,
        expectedTag: tag,
        expectedStyle,
        expectedAttrs,
        inserted: null,
        ownershipRegistered: false,
        uncertain: true,
        outcomeUnverified: true,
        failureReason: 'POST_INSERT_VERIFY_FAILED',
      },
      finding: {
        operationId,
        containerId,
        severity: 'unverifiable',
        code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
        message: `Post-insertion verification threw for "${containerId}": ${getErrMessage(err)}`,
      },
      result: {
        operationId,
        containerId,
        op: opName,
        status: 'failed',
        changed: false,
        possiblyChanged: true,
        outcomeUnverified: true,
        error: { code: 'POST_INSERT_VERIFY_FAILED', message: getErrMessage(err) },
      },
    };
  }

  if (!postConnected || postParent !== insertionParent || postNext !== anchorEl) {
    const actuallyMutated = postConnected || postParent !== null;
    const reasonCode =
      postConnected && postParent === insertionParent && postNext !== anchorEl
        ? 'POST_INSERT_POSITION_MISMATCH'
        : 'POST_INSERT_PARENT_MISMATCH';
    return {
      ok: false,
      wrapper,
      mutated: actuallyMutated,
      uncertain: true,
      journalEntry: {
        kind: 'createContainer',
        operationId,
        containerId,
        containerRef: new WeakRef(wrapper),
        expectedParentRef: new WeakRef(insertionParent),
        expectedAnchorRef: new WeakRef(anchorEl),
        expectedPrevRef: postPrev ? new WeakRef(postPrev) : null,
        expectedNextRef: postNext ? new WeakRef(postNext) : null,
        expectedTag: tag,
        expectedStyle,
        expectedAttrs,
        inserted: actuallyMutated ? true : null,
        ownershipRegistered: false,
        uncertain: true,
        outcomeUnverified: true,
        failureReason: reasonCode,
      },
      finding: {
        operationId,
        containerId,
        severity: 'unverifiable',
        code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
        message:
          reasonCode === 'POST_INSERT_POSITION_MISMATCH'
            ? `Container "${containerId}" was not positioned immediately before anchor after insertBefore()`
            : `Container "${containerId}" was not found inside expected parent immediately after insertBefore()`,
      },
      result: {
        operationId,
        containerId,
        op: opName,
        status: 'failed',
        changed: actuallyMutated,
        outcomeUnverified: true,
        error: {
          code: reasonCode,
          message:
            reasonCode === 'POST_INSERT_POSITION_MISMATCH'
              ? `Container "${containerId}" settled at an unexpected sibling position`
              : `Container "${containerId}" did not settle in expected parent`,
        },
      },
    };
  }

  ownedContainers.add(wrapper);
  return {
    ok: true,
    wrapper,
    mutated: true,
    uncertain: false,
    journalEntry: {
      kind: 'createContainer',
      operationId,
      containerId,
      containerRef: new WeakRef(wrapper),
      expectedParentRef: new WeakRef(insertionParent),
      expectedAnchorRef: new WeakRef(anchorEl),
      expectedPrevRef: postPrev ? new WeakRef(postPrev) : null,
      expectedNextRef: postNext ? new WeakRef(postNext) : null,
      expectedTag: tag,
      expectedStyle,
      expectedAttrs,
      inserted: true,
      ownershipRegistered: true,
      uncertain: false,
      outcomeUnverified: false,
    },
    finding: null,
    result: {
      operationId,
      containerId,
      op: opName,
      status: 'applied',
      changed: true,
    },
  };
}

/**
 * Execute a single validated `group` child move into an owned wrapper `W`
 * (pre-move live revalidation, `appendChild`, Step B/C uncertainty handling,
 * journal entry construction, and post-move verification).
 *
 * Module-private: invoked by `applyStructuralPlan()` and exposed for the
 * mixed-plan coordinator solely through `STRUCTURAL_TRANSACTION_ADAPTER`.
 */
function executeMoveStep(spec) {
  const {
    operationId,
    groupOperationId,
    groupOpName,
    containerId,
    targetId,
    moveIndex,
    targetEl,
    wrapper,
    insertionParent,
    origPrev,
    origNext,
    originalNextEntryId,
    tag,
    role,
    doc,
    ownedContainers,
    groupMovedHere,
    createMutated,
  } = spec;

  // Revalidate immediately before each individual move.
  let movePreOk = false;
  let movePreCode = 'PRECONDITION_CHANGED';
  let movePreMsg = `Live preconditions changed before moving "${targetId}" into "${containerId}"`;
  let prevChildCount = 0;

  try {
    const okBasic = Boolean(
      targetEl.isConnected !== false &&
      targetEl.parentNode === insertionParent &&
      wrapper.isConnected !== false &&
      wrapper.parentNode === insertionParent &&
      insertionParent.isConnected !== false &&
      ownedContainers.has(wrapper) &&
      hasOnlyWhitespaceBetween(wrapper, targetEl)
    );
    if (okBasic) {
      prevChildCount = wrapper.childNodes && typeof wrapper.childNodes.length === 'number'
        ? wrapper.childNodes.length
        : -1;
      movePreOk = prevChildCount >= 0;
    }
  } catch (err) {
    movePreOk = false;
    movePreMsg = `Failed to inspect live state before moving "${targetId}": ${getErrMessage(err)}`;
  }

  if (movePreOk) {
    const tRoot = checkLightDomRoot(targetEl, doc, `Group target "${targetId}"`);
    const wRoot = checkLightDomRoot(wrapper, doc, `Container "${containerId}"`);
    const pRoot = checkLightDomRoot(insertionParent, doc, `Group parent of "${targetId}"`);
    if (!tRoot.ok || !wRoot.ok || !pRoot.ok) {
      const bad = !tRoot.ok ? tRoot : (!wRoot.ok ? wRoot : pRoot);
      movePreOk = false;
      movePreCode = bad.code;
      movePreMsg = bad.message;
    }
  }
  if (movePreOk) {
    const ownedAnc = findOwnedAncestorSafe(insertionParent, ownedContainers);
    if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
      movePreOk = false;
      movePreCode = !ownedAnc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED';
      movePreMsg = !ownedAnc.ok ? ownedAnc.error : `Group parent became owned before moving "${targetId}"`;
    }
  }
  if (movePreOk) {
    const protAnc = findProtectedAncestor(insertionParent);
    if (protAnc !== null) {
      movePreOk = false;
      movePreCode = protAnc.code;
      movePreMsg = protAnc.message;
    }
  }
  if (movePreOk) {
    const tProt = findProtectedDescendantLive(targetEl);
    if (tProt !== null) {
      movePreOk = false;
      movePreCode = tProt.code;
      movePreMsg = tProt.message;
    }
  }
  if (movePreOk) {
    const tOwnedDesc = checkOwnedDescendantSafe(targetEl, ownedContainers);
    if (!tOwnedDesc.ok || tOwnedDesc.found) {
      movePreOk = false;
      movePreCode = !tOwnedDesc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED';
      movePreMsg = !tOwnedDesc.ok ? tOwnedDesc.error : `Group target "${targetId}" gained an owned descendant`;
    }
  }
  if (movePreOk) {
    const disp = checkParentComputedDisplay(insertionParent, doc);
    if (!disp.ok) {
      movePreOk = false;
      movePreCode = disp.code;
      movePreMsg = disp.message;
    }
  }
  if (movePreOk) {
    const cm = checkLiveGroupContentModel(insertionParent, tag, role, [targetEl]);
    if (!cm.ok) {
      movePreOk = false;
      movePreCode = cm.code;
      movePreMsg = cm.message;
    }
  }

  if (!movePreOk) {
    return {
      ok: false,
      mutated: false,
      uncertain: false,
      journalEntry: null,
      finding: null,
      failureResult: {
        operationId: groupOperationId,
        containerId,
        targetId,
        op: groupOpName,
        status: 'failed',
        changed: groupMovedHere > 0 || createMutated,
        movedCount: groupMovedHere,
        error: { code: movePreCode, message: movePreMsg },
      },
    };
  }

  // Execute appendChild into W with Step B/C uncertainty handling.
  const baseMoveEntry = {
    kind: 'move',
    operationId,
    groupId: groupOperationId,
    containerId,
    targetId,
    moveIndex,
    targetRef: new WeakRef(targetEl),
    containerRef: new WeakRef(wrapper),
    originalParentRef: new WeakRef(insertionParent),
    originalPrevRef: origPrev ? new WeakRef(origPrev) : null,
    originalNextRef: origNext ? new WeakRef(origNext) : null,
    originalNextEntryId,
    containerRemoved: false,
    uncertain: false,
    outcomeUnverified: false,
    lastObservation: null,
  };

  try {
    wrapper.appendChild(targetEl);
  } catch (err) {
    let rereadOk = false;
    let actualConnected = false;
    let actualParent = null;
    let actualNext = null;
    let actualWrapperNext = null;
    let actualLen = -1;
    try {
      actualConnected = targetEl.isConnected !== false;
      actualParent = targetEl.parentNode || null;
      actualNext = targetEl.nextSibling || null;
      actualWrapperNext = wrapper.nextSibling || null;
      actualLen = wrapper.childNodes && typeof wrapper.childNodes.length === 'number'
        ? wrapper.childNodes.length
        : -1;
      rereadOk = true;
    } catch (_) {
      rereadOk = false;
    }

    if (!rereadOk) {
      return {
        ok: false,
        mutated: false,
        uncertain: true,
        journalEntry: {
          ...baseMoveEntry,
          uncertain: true,
          outcomeUnverified: true,
          failureReason: 'MOVE_STATE_REREAD_FAILED',
        },
        finding: {
          operationId,
          containerId,
          severity: 'unverifiable',
          code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
          message: `appendChild() threw for "${targetId}" and post-failure DOM state could not be reread`,
        },
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: 'failed',
          changed: groupMovedHere > 0 || createMutated,
          possiblyChanged: true,
          outcomeUnverified: true,
          movedCount: groupMovedHere,
          error: { code: 'MOVE_EXECUTION_ERROR', message: getErrMessage(err) },
        },
      };
    }

    if (actualConnected && actualParent === insertionParent && hasOnlyWhitespaceBetween(wrapper, targetEl)) {
      // Confirmed no live mutation occurred for this move.
      return {
        ok: false,
        mutated: false,
        uncertain: false,
        journalEntry: null,
        finding: null,
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: 'failed',
          changed: groupMovedHere > 0 || createMutated,
          movedCount: groupMovedHere,
          error: { code: 'MOVE_EXECUTION_ERROR', message: getErrMessage(err) },
        },
      };
    }

    if (
      actualConnected &&
      actualParent === wrapper &&
      actualNext === null &&
      actualLen === prevChildCount + 1
    ) {
      // Partial throw succeeded at exact expected end of W — journal it so reverse rollback restores it.
      return {
        ok: false,
        mutated: true,
        uncertain: false,
        journalEntry: {
          ...baseMoveEntry,
          partialThrow: true,
          uncertain: false,
          outcomeUnverified: false,
        },
        finding: null,
        failureResult: {
          operationId: groupOperationId,
          containerId,
          targetId,
          op: groupOpName,
          status: 'failed',
          changed: true,
          movedCount: groupMovedHere,
          error: { code: 'MOVE_PARTIAL_FAILURE', message: getErrMessage(err) },
        },
      };
    }

    const actuallyMutated = actualConnected || actualParent !== null;
    return {
      ok: false,
      mutated: actuallyMutated,
      uncertain: true,
      journalEntry: {
        ...baseMoveEntry,
        uncertain: true,
        outcomeUnverified: true,
        failureReason: 'MOVE_UNEXPECTED_STATE',
      },
      finding: {
        operationId,
        containerId,
        severity: 'unverifiable',
        code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
        message: `appendChild() threw for "${targetId}" and target ended in an unexpected state`,
      },
      failureResult: {
        operationId: groupOperationId,
        containerId,
        targetId,
        op: groupOpName,
        status: 'failed',
        changed: actuallyMutated || groupMovedHere > 0 || createMutated,
        outcomeUnverified: true,
        movedCount: groupMovedHere,
        error: { code: 'MOVE_UNEXPECTED_STATE', message: getErrMessage(err) },
      },
    };
  }

  // Step C: Post-move live verification.
  let postConnected = false;
  let postParent = null;
  let postNext = null;
  let postLen = -1;
  try {
    postConnected = targetEl.isConnected !== false;
    postParent = targetEl.parentNode || null;
    postNext = targetEl.nextSibling || null;
    postLen = wrapper.childNodes && typeof wrapper.childNodes.length === 'number'
      ? wrapper.childNodes.length
      : -1;
  } catch (err) {
    return {
      ok: false,
      mutated: false,
      uncertain: true,
      journalEntry: {
        ...baseMoveEntry,
        uncertain: true,
        outcomeUnverified: true,
        failureReason: 'POST_MOVE_VERIFY_FAILED',
      },
      finding: {
        operationId,
        containerId,
        severity: 'unverifiable',
        code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
        message: `Post-move verification threw for "${targetId}": ${getErrMessage(err)}`,
      },
      failureResult: {
        operationId: groupOperationId,
        containerId,
        targetId,
        op: groupOpName,
        status: 'failed',
        changed: groupMovedHere > 0 || createMutated,
        possiblyChanged: true,
        outcomeUnverified: true,
        movedCount: groupMovedHere,
        error: { code: 'POST_MOVE_VERIFY_FAILED', message: getErrMessage(err) },
      },
    };
  }

  if (!postConnected || postParent !== wrapper || postNext !== null || postLen !== prevChildCount + 1) {
    const reasonCode =
      postConnected && postParent === wrapper
        ? 'POST_MOVE_POSITION_MISMATCH'
        : 'POST_MOVE_PARENT_MISMATCH';
    return {
      ok: false,
      mutated: true,
      uncertain: true,
      journalEntry: {
        ...baseMoveEntry,
        uncertain: true,
        outcomeUnverified: true,
        failureReason: reasonCode,
      },
      finding: {
        operationId,
        containerId,
        severity: 'unverifiable',
        code: 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED',
        message: `Target "${targetId}" did not settle at the expected end of container "${containerId}"`,
      },
      failureResult: {
        operationId: groupOperationId,
        containerId,
        targetId,
        op: groupOpName,
        status: 'failed',
        changed: true,
        outcomeUnverified: true,
        movedCount: groupMovedHere,
        error: { code: reasonCode, message: `Target "${targetId}" settled unexpectedly after appendChild()` },
      },
    };
  }

  return {
    ok: true,
    mutated: true,
    uncertain: false,
    journalEntry: baseMoveEntry,
    finding: null,
    failureResult: null,
  };
}

/**
 * Frozen reusable adapter allowing the mixed-plan transaction coordinator
 * (Stage P3.3c) to share exact V2.1.2 structural validation, target resolution,
 * container creation, move execution, and rollback logic without duplication.
 *
 * Target resolution delegates strictly to `resolveMixedTarget()`:
 * - `e\d+` exclusively via `registry.resolve(id)`.
 * - `c\d+` exclusively via `runtimeContainers.get(id)`.
 * - Zero selector fallback.
 */
export const STRUCTURAL_TRANSACTION_ADAPTER = Object.freeze({
  validateContext,
  resolveTarget(targetId, context) {
    return resolveMixedTarget(targetId, context);
  },
  checkLightDomRoot,
  isElementNode,
  findOwnedAncestorSafe,
  findProtectedAncestor,
  findProtectedDescendantLive,
  checkOwnedDescendantSafe,
  checkContiguousGroupSiblings,
  checkParentComputedDisplay,
  checkLiveGroupContentModel,
  readGlobalCssVarsFromSnapshot,
  executeCreateContainerStep,
  executeMoveStep,
  rollbackCreateContainerEntry,
  rollbackMoveEntry,
  unwindJournalReverse,
  isEntryMovable,
  isEntryObservable,
});

/**
 * Execute a V2.1.1 / V2.1.2 structural plan (`createContainer` and same-parent `group`).
 *
 * Consumes `validateVirtualTree()` (which internally invokes `buildStructuralGraph()`
 * and `validateAndSnapshotPlanV2()` once, returning immutable snapshot operations).
 *
 * @param {Object} plan - V2.0 transformation plan (`createContainer` / `group`).
 * @param {Object} blueprint - Inspector v0.1 blueprint.
 * @param {Object} context
 * @param {Object} context.registry - Active epoch-bound Inspector registry.
 * @param {number} context.expectedEpoch - Monotonic epoch guard.
 * @param {string} [context.expectedHost] - Optional hostname guard.
 * @param {Element} [context.rootElement] - Optional document root element.
 * @param {Document} [context.document] - Optional explicit Document.
 * @param {WeakSet<Element>} context.ownedContainers - Caller-owned persistent WeakSet.
 * @returns {Object} StructuralExecutionReport
 */
export function applyStructuralPlan(plan, blueprint, context) {
  // --- 1. Validate caller context & ownership store -----------------------
  const ctx = validateContext(context);
  if (!ctx.ok) {
    return preflightFailure(ctx.code, ctx.message, undefined, ctx.epoch ?? null);
  }
  const { registry, expectedEpoch, expectedHost, ownedContainers, doc } = ctx;

  // --- 2. Mandatory blueprint epoch/host identity validation ----------------
  let bpEpoch;
  let bpHost;
  try {
    bpEpoch = blueprint?.meta?.epoch;
    bpHost = blueprint?.meta?.host;
  } catch (err) {
    return preflightFailure('INVALID_BLUEPRINT', `Failed to read blueprint metadata: ${getErrMessage(err)}`, undefined, expectedEpoch);
  }
  if (!Number.isInteger(bpEpoch)) {
    return preflightFailure(
      'MISSING_BLUEPRINT_EPOCH',
      'blueprint.meta.epoch must be an integer matching expectedEpoch',
      { expectedEpoch, blueprintEpoch: bpEpoch ?? null },
      expectedEpoch
    );
  }
  if (bpEpoch !== expectedEpoch) {
    return preflightFailure(
      'STALE_INSPECTION',
      `Blueprint epoch mismatch (expected ${expectedEpoch}, blueprint ${bpEpoch})`,
      { expectedEpoch, blueprintEpoch: bpEpoch },
      expectedEpoch
    );
  }
  if (expectedHost !== undefined) {
    if (typeof bpHost !== 'string' || bpHost.length === 0 || bpHost !== expectedHost) {
      return preflightFailure(
        'HOST_MISMATCH',
        `Hostname mismatch (expected "${expectedHost}", blueprint "${String(bpHost ?? '')}")`,
        { expectedHost, blueprintHost: bpHost ?? null },
        expectedEpoch
      );
    }
  }

  // --- 3. Run V2.0 schema + DAG + virtual-tree validation (single snapshot) -
  const vt = validateVirtualTree(plan, blueprint);
  const diagnostics = [
    ...vt.errors.map((e) => ({ ...e, level: 'error' })),
    ...vt.warnings.map((w) => ({ ...w, level: 'warning' })),
  ];
  if (!vt.valid) {
    return preflightFailure(
      'STRUCTURAL_VALIDATION_FAILED',
      `Structural validation failed with ${vt.errors.length} error(s)`,
      { errorCodes: vt.errors.map((e) => e.code) },
      expectedEpoch,
      diagnostics
    );
  }

  const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
  let containerOpCount = 0;
  for (const op of orderedOps) {
    if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
      containerOpCount++;
    }
  }
  if (containerOpCount > V2_MAX_CONTAINERS) {
    return preflightFailure(
      'MAX_CONTAINERS_EXCEEDED',
      `Container-creating operation count (${containerOpCount}) exceeds MAX_CONTAINERS (${V2_MAX_CONTAINERS})`,
      undefined,
      expectedEpoch,
      diagnostics
    );
  }

  // --- 4. V2.1.2 scope gate + static style/attr/tag preservation preflight -
  const globalCheck = readGlobalCssVarsFromSnapshot(vt.globalConfig);
  if (!globalCheck.ok) {
    return preflightFailure(
      globalCheck.code,
      globalCheck.message,
      undefined,
      expectedEpoch,
      diagnostics
    );
  }
  const globalCssVars = globalCheck.vars;
  const declaredContainerOps = new Map(); // containerId -> op

  for (const op of orderedOps) {
    if (
      op.op !== V2_OPERATION_TYPES.CREATE_CONTAINER &&
      op.op !== V2_OPERATION_TYPES.GROUP
    ) {
      return preflightFailure(
        'UNSUPPORTED_STRUCTURAL_OPERATION',
        `Operation "${op.operationId}" uses "${op.op}", which is not supported in V2.1.2 (createContainer and group only)`,
        { operationId: op.operationId, op: op.op },
        expectedEpoch,
        diagnostics
      );
    }

    if (op.placement !== 'before') {
      return preflightFailure(
        'UNSUPPORTED_PLACEMENT',
        `Operation "${op.operationId}" uses unsupported placement "${String(op.placement)}" (only "before" is allowed)`,
        { operationId: op.operationId, placement: op.placement },
        expectedEpoch,
        diagnostics
      );
    }

    const tagCheck = validateContainerTag(op.tag);
    if (!tagCheck.valid) {
      return preflightFailure('DISALLOWED_CONTAINER_TAG', tagCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
    }

    if (op.role !== undefined) {
      const roleCheck = validateContainerRole(op.role);
      if (!roleCheck.valid) {
        return preflightFailure('DISALLOWED_CONTAINER_ROLE', roleCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
      }
    }

    if (op.attrs !== undefined) {
      for (const [k, v] of Object.entries(op.attrs)) {
        if (!V2_CONTAINER_ALLOWED_ATTRS.has(k) || typeof v !== 'string') {
          return preflightFailure(
            'DISALLOWED_CONTAINER_ATTR',
            `Container attribute "${k}" is not allowed or has a non-string value`,
            { operationId: op.operationId, attribute: k },
            expectedEpoch,
            diagnostics
          );
        }
        if (k === 'role') {
          const roleCheck = validateContainerRole(v);
          if (!roleCheck.valid) {
            return preflightFailure('DISALLOWED_CONTAINER_ROLE', roleCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
          }
          if (op.role !== undefined && op.role !== v) {
            return preflightFailure(
              'CONFLICTING_CONTAINER_ROLE',
              `Conflicting role declarations between role ("${op.role}") and attrs.role ("${v}")`,
              { operationId: op.operationId },
              expectedEpoch,
              diagnostics
            );
          }
        }
      }
    }

    if (op.style !== undefined) {
      for (const [prop, value] of Object.entries(op.style)) {
        if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
          return preflightFailure(
            'DISALLOWED_CSS_PROPERTY',
            `Disallowed CSS property "${prop}" on container "${op.containerId}"`,
            { operationId: op.operationId, property: prop },
            expectedEpoch,
            diagnostics
          );
        }
        const cssCheck = validateCssValue(prop, value);
        if (!cssCheck.valid) {
          return preflightFailure(
            'INVALID_CSS_VALUE',
            `Invalid CSS value for "${prop}": ${cssCheck.warning}`,
            { operationId: op.operationId, property: prop },
            expectedEpoch,
            diagnostics
          );
        }
        if (containsImportant(value)) {
          return preflightFailure(
            'IMPORTANT_NOT_ALLOWED',
            `!important is not allowed on container "${op.containerId}" property "${prop}"`,
            { operationId: op.operationId, property: prop },
            expectedEpoch,
            diagnostics
          );
        }
      }
      const policy = evaluateStyleSet(op.style, {
        targetTier: 'structural-container',
        cssVariables: globalCssVars,
      });
      if (!policy.allowed) {
        return preflightFailure(
          'PRESERVATION_POLICY_VIOLATION',
          `Preservation policy rejected style on container "${op.containerId}"`,
          {
            operationId: op.operationId,
            violations: policy.violations.map((v) => ({ code: v.code, message: v.message })),
          },
          expectedEpoch,
          [
            ...diagnostics,
            ...policy.violations.map((v) => ({
              level: 'error',
              code: v.code,
              message: v.message,
              operationId: op.operationId,
              containerId: op.containerId,
            })),
          ]
        );
      }
      for (const w of policy.warnings) {
        diagnostics.push({
          level: 'warning',
          code: w.code,
          message: w.message,
          operationId: op.operationId,
          containerId: op.containerId,
        });
      }
    }

    declaredContainerOps.set(op.containerId, op);
  }

  // --- 5. Live DOM preflight (ZERO mutations) ------------------------------
  // Resolve every e\d+ anchor up front and verify live document, connectivity,
  // safety, ownedContainers depth (insertionParent ancestors, NOT anchor itself),
  // and live HTML content model.
  const preResolvedSiteAnchors = new Map(); // containerId -> { anchorEl, insertionParent }
  const preResolvedGroups = new Map(); // operationId -> { targetEls, insertionParent, anchorEl, lowered }
  for (const op of orderedOps) {
    if (op.op === V2_OPERATION_TYPES.GROUP) {
      const lowered = vt.loweredGroups instanceof Map ? vt.loweredGroups.get(op.operationId) : null;
      if (
        !Array.isArray(lowered) ||
        lowered.length < 2 ||
        lowered[0]?.type !== V2_OPERATION_TYPES.CREATE_CONTAINER
      ) {
        return preflightFailure(
          'INVALID_LOWERED_GROUP',
          `Group operation "${op.operationId}" is missing valid lowered instructions`,
          { operationId: op.operationId },
          expectedEpoch,
          diagnostics
        );
      }

      const targetEls = [];
      const seenTargetEls = new Set();
      for (let i = 0; i < op.targets.length; i++) {
        const tid = op.targets[i];
        if (!INSPECTOR_ID_REGEX.test(tid)) {
          return preflightFailure(
            CONTAINER_ID_REGEX.test(tid) ? 'NESTED_GROUPING_NOT_ALLOWED' : 'INVALID_GROUP_TARGET',
            `Group target "${tid}" must match /^e\\d+$/`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }

        let targetEl = null;
        try {
          targetEl = registry.resolve(tid);
        } catch (err) {
          return preflightFailure(
            'REGISTRY_RESOLVE_ERROR',
            `Failed to resolve group target "${tid}": ${getErrMessage(err)}`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }
        if (!targetEl) {
          return preflightFailure(
            'TARGET_NOT_FOUND',
            `Group target "${tid}" could not be resolved from registry`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }
        if (seenTargetEls.has(targetEl)) {
          return preflightFailure(
            'DUPLICATE_GROUP_TARGET',
            `Group target "${tid}" resolves to the same DOM element as another target`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }
        seenTargetEls.add(targetEl);

        if (targetEl.isConnected === false) {
          return preflightFailure(
            'TARGET_DISCONNECTED',
            `Group target "${tid}" is disconnected from the document`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }

        const targetRootCheck = checkLightDomRoot(targetEl, doc, `Group target "${tid}"`);
        if (!targetRootCheck.ok) {
          return preflightFailure(
            targetRootCheck.code,
            targetRootCheck.message,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }

        if (ownedContainers.has(targetEl)) {
          return preflightFailure(
            'NESTED_GROUPING_NOT_ALLOWED',
            `Group target "${tid}" is an existing owned container; refusing nested grouping`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }

        const targetProt = findProtectedDescendantLive(targetEl);
        if (targetProt !== null) {
          return preflightFailure(
            targetProt.code,
            targetProt.message,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }

        const targetOwnedDesc = checkOwnedDescendantSafe(targetEl, ownedContainers);
        if (!targetOwnedDesc.ok) {
          return preflightFailure(
            'OWNERSHIP_CHECK_ERROR',
            `Failed to inspect owned descendants for "${tid}": ${targetOwnedDesc.error}`,
            { operationId: op.operationId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }
        if (targetOwnedDesc.found) {
          return preflightFailure(
            'MAX_ADDED_DEPTH_EXCEEDED',
            `Group target "${tid}" contains an existing owned container (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
            { operationId: op.operationId, containerId: op.containerId, targetId: tid },
            expectedEpoch,
            diagnostics
          );
        }

        targetEls.push(targetEl);
      }

      const insertionParent = targetEls[0].parentNode || null;
      if (!isElementNode(insertionParent) || insertionParent.isConnected === false) {
        return preflightFailure(
          'INVALID_INSERTION_PARENT',
          `Group target "${op.targets[0]}" does not have a connected Element parentNode`,
          { operationId: op.operationId, targetId: op.targets[0] },
          expectedEpoch,
          diagnostics
        );
      }

      const parentRootCheck = checkLightDomRoot(insertionParent, doc, `Group parent of "${op.targets[0]}"`);
      if (!parentRootCheck.ok) {
        return preflightFailure(
          parentRootCheck.code,
          parentRootCheck.message,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }

      const ownedAncestorCheck = findOwnedAncestorSafe(insertionParent, ownedContainers);
      if (!ownedAncestorCheck.ok) {
        return preflightFailure(
          'OWNERSHIP_CHECK_ERROR',
          `Failed to inspect owned ancestors for group "${op.containerId}": ${ownedAncestorCheck.error}`,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }
      if (ownedAncestorCheck.ancestor !== null) {
        return preflightFailure(
          'MAX_ADDED_DEPTH_EXCEEDED',
          `Cannot group elements inside an existing owned container (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }

      const protectedAncestor = findProtectedAncestor(insertionParent);
      if (protectedAncestor !== null) {
        return preflightFailure(
          protectedAncestor.code,
          protectedAncestor.message,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }

      let contigCheck;
      try {
        contigCheck = checkContiguousGroupSiblings(insertionParent, targetEls);
      } catch (err) {
        return preflightFailure(
          'PRECONDITION_CHANGED',
          `Failed to inspect sibling contiguity for group "${op.containerId}": ${getErrMessage(err)}`,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }
      if (!contigCheck.ok) {
        return preflightFailure(
          contigCheck.code,
          contigCheck.message,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }

      const displayCheck = checkParentComputedDisplay(insertionParent, doc);
      if (!displayCheck.ok) {
        return preflightFailure(
          displayCheck.code,
          displayCheck.message,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }

      const liveGroupCm = checkLiveGroupContentModel(insertionParent, op.tag, op.role, targetEls);
      if (!liveGroupCm.ok) {
        return preflightFailure(
          liveGroupCm.code,
          liveGroupCm.message,
          { operationId: op.operationId, containerId: op.containerId },
          expectedEpoch,
          diagnostics
        );
      }

      preResolvedGroups.set(op.operationId, {
        targetEls,
        insertionParent,
        anchorEl: targetEls[0],
        lowered,
      });
      continue;
    }

    if (CONTAINER_ID_REGEX.test(op.anchor)) {
      if (!declaredContainerOps.has(op.anchor)) {
        return preflightFailure(
          'CONTAINER_NOT_DECLARED',
          `Anchor container "${op.anchor}" was not declared in this plan`,
          { operationId: op.operationId, anchor: op.anchor },
          expectedEpoch,
          diagnostics
        );
      }
      continue;
    }

    if (!INSPECTOR_ID_REGEX.test(op.anchor)) {
      return preflightFailure(
        'INVALID_ANCHOR',
        `Anchor "${op.anchor}" is not a valid target ID`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    let anchorEl = null;
    try {
      anchorEl = registry.resolve(op.anchor);
    } catch (err) {
      return preflightFailure(
        'REGISTRY_RESOLVE_ERROR',
        `Failed to resolve anchor "${op.anchor}": ${getErrMessage(err)}`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    if (!anchorEl) {
      return preflightFailure(
        'TARGET_NOT_FOUND',
        `Anchor element "${op.anchor}" could not be resolved from registry`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    if (anchorEl.isConnected === false) {
      return preflightFailure(
        'TARGET_DISCONNECTED',
        `Anchor "${op.anchor}" is disconnected from the document`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    const anchorRootCheck = checkLightDomRoot(anchorEl, doc, `Anchor "${op.anchor}"`);
    if (!anchorRootCheck.ok) {
      return preflightFailure(
        anchorRootCheck.code,
        anchorRootCheck.message,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    // Check safety.js on anchor itself (do not anchor before skipped/protected element).
    let anchorSafety;
    try {
      anchorSafety = classifyElement(anchorEl);
    } catch (err) {
      return preflightFailure(
        'PROTECTION_CHECK_ERROR',
        `safety.js classifyElement() threw on anchor "${op.anchor}": ${getErrMessage(err)}`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }
    if (!isValidSafetyDecision(anchorSafety)) {
      return preflightFailure(
        'PROTECTION_CHECK_ERROR',
        `Malformed safety decision on anchor "${op.anchor}"`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }
    if (anchorSafety.action === 'skip' || anchorSafety.protect !== null) {
      return preflightFailure(
        'PROTECTED_TARGET',
        `Anchor "${op.anchor}" is protected or skipped (${anchorSafety.protect ?? 'skip'})`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    const insertionParent = anchorEl.parentNode || null;
    if (!isElementNode(insertionParent) || insertionParent.isConnected === false) {
      return preflightFailure(
        'INVALID_INSERTION_PARENT',
        `Anchor "${op.anchor}" does not have a connected Element parentNode`,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    const parentRootCheck = checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
    if (!parentRootCheck.ok) {
      return preflightFailure(
        parentRootCheck.code,
        parentRootCheck.message,
        { operationId: op.operationId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    // MAX_ADDED_DEPTH = 1: check insertionParent and ALL ancestors above it (NOT anchor itself!).
    const ownedAncestorCheck = findOwnedAncestorSafe(insertionParent, ownedContainers);
    if (!ownedAncestorCheck.ok) {
      return preflightFailure(
        'OWNERSHIP_CHECK_ERROR',
        `Failed to inspect owned ancestors for "${op.anchor}": ${ownedAncestorCheck.error}`,
        { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }
    if (ownedAncestorCheck.ancestor !== null) {
      return preflightFailure(
        'MAX_ADDED_DEPTH_EXCEEDED',
        `Cannot insert container "${op.containerId}" inside an existing owned container (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
        { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    const protectedAncestor = findProtectedAncestor(insertionParent);
    if (protectedAncestor !== null) {
      return preflightFailure(
        protectedAncestor.code,
        protectedAncestor.message,
        { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    const parentRole = typeof insertionParent.getAttribute === 'function'
      ? insertionParent.getAttribute('role')
      : null;
    const liveCm = validateContainerInsertion({
      parentTag: insertionParent.localName,
      parentRole,
      containerTag: op.tag,
      containerRole: op.role,
    });
    if (!liveCm.valid) {
      return preflightFailure(
        liveCm.errors[0]?.code || 'INVALID_PARENT_CONTENT_MODEL',
        liveCm.errors[0]?.message || 'Live parent violates HTML content model',
        { operationId: op.operationId, containerId: op.containerId, anchor: op.anchor },
        expectedEpoch,
        diagnostics
      );
    }

    preResolvedSiteAnchors.set(op.containerId, { anchorEl, insertionParent });
  }

  // --- 6. Transactional execution with journal & immediate reverse rollback -
  const createdContainers = new Map(); // transaction-local c\d+ -> Element
  const succeededOpIds = new Set();
  const journal = [];
  const results = [];
  const createdContainerIds = [];
  const verificationFindings = [];
  let createdCount = 0;
  let movedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let anyMutated = false;
  let hasUncertain = false;
  let aborted = false;

  for (const op of orderedOps) {
    const graphNode = vt.graphNodes && HAS_OWN.call(vt.graphNodes, op.operationId)
      ? vt.graphNodes[op.operationId]
      : null;
    const deps = graphNode?.dependencies ?? [];
    if (aborted || deps.some((d) => !succeededOpIds.has(d))) {
      skippedCount++;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'skipped',
        changed: false,
        error: {
          code: aborted ? 'TRANSACTION_ABORTED' : 'DEPENDENCY_FAILED',
          message: aborted
            ? `Operation "${op.operationId}" skipped because an earlier structural operation failed`
            : `Operation "${op.operationId}" skipped because a prerequisite failed`,
        },
      });
      continue;
    }

    // --- V2.1.2 `group` execution (lowered createContainer + sequential moves) ---
    if (op.op === V2_OPERATION_TYPES.GROUP) {
      const pre = preResolvedGroups.get(op.operationId);
      const { targetEls, insertionParent, anchorEl, lowered } = pre;
      const createOp = lowered[0];

      // Pre-group live revalidation immediately before capturing pre-group snapshots
      // and inserting W.
      let groupPreOk = false;
      let groupPreCode = 'PRECONDITION_CHANGED';
      let groupPreMsg = `Live preconditions changed before executing group "${op.containerId}"`;
      let origPrevEls = [];
      let origNextEls = [];

      try {
        let allConnected = insertionParent.isConnected !== false;
        for (const tEl of targetEls) {
          if (!tEl || tEl.isConnected === false || tEl.parentNode !== insertionParent) {
            allConnected = false;
            break;
          }
        }
        if (allConnected) {
          groupPreOk = true;
        }
      } catch (err) {
        groupPreOk = false;
        groupPreMsg = `Failed to inspect live group targets before "${op.containerId}": ${getErrMessage(err)}`;
      }

      if (groupPreOk) {
        const pRoot = checkLightDomRoot(insertionParent, doc, `Group parent of "${op.targets[0]}"`);
        if (!pRoot.ok) {
          groupPreOk = false;
          groupPreCode = pRoot.code;
          groupPreMsg = pRoot.message;
        }
      }
      if (groupPreOk) {
        for (let i = 0; i < targetEls.length; i++) {
          const tEl = targetEls[i];
          const tRoot = checkLightDomRoot(tEl, doc, `Group target "${op.targets[i]}"`);
          if (!tRoot.ok) {
            groupPreOk = false;
            groupPreCode = tRoot.code;
            groupPreMsg = tRoot.message;
            break;
          }
          if (ownedContainers.has(tEl)) {
            groupPreOk = false;
            groupPreCode = 'NESTED_GROUPING_NOT_ALLOWED';
            groupPreMsg = `Group target "${op.targets[i]}" became an owned container before grouping`;
            break;
          }
          const tProt = findProtectedDescendantLive(tEl);
          if (tProt !== null) {
            groupPreOk = false;
            groupPreCode = tProt.code;
            groupPreMsg = tProt.message;
            break;
          }
          const tOwnedDesc = checkOwnedDescendantSafe(tEl, ownedContainers);
          if (!tOwnedDesc.ok || tOwnedDesc.found) {
            groupPreOk = false;
            groupPreCode = !tOwnedDesc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED';
            groupPreMsg = !tOwnedDesc.ok
              ? tOwnedDesc.error
              : `Group target "${op.targets[i]}" contains an owned container`;
            break;
          }
        }
      }
      if (groupPreOk) {
        const ownedAnc = findOwnedAncestorSafe(insertionParent, ownedContainers);
        if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
          groupPreOk = false;
          groupPreCode = !ownedAnc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED';
          groupPreMsg = !ownedAnc.ok ? ownedAnc.error : `Group parent became owned before "${op.containerId}"`;
        }
      }
      if (groupPreOk) {
        const protAnc = findProtectedAncestor(insertionParent);
        if (protAnc !== null) {
          groupPreOk = false;
          groupPreCode = protAnc.code;
          groupPreMsg = protAnc.message;
        }
      }
      if (groupPreOk) {
        let contig;
        try {
          contig = checkContiguousGroupSiblings(insertionParent, targetEls);
        } catch (err) {
          contig = { ok: false, code: 'PRECONDITION_CHANGED', message: getErrMessage(err) };
        }
        if (!contig.ok) {
          groupPreOk = false;
          groupPreCode = contig.code;
          groupPreMsg = contig.message;
        }
      }
      if (groupPreOk) {
        const disp = checkParentComputedDisplay(insertionParent, doc);
        if (!disp.ok) {
          groupPreOk = false;
          groupPreCode = disp.code;
          groupPreMsg = disp.message;
        }
      }
      if (groupPreOk) {
        const cm = checkLiveGroupContentModel(insertionParent, op.tag, op.role, targetEls);
        if (!cm.ok) {
          groupPreOk = false;
          groupPreCode = cm.code;
          groupPreMsg = cm.message;
        }
      }
      if (groupPreOk) {
        // Capture pre-group original previous/next siblings BEFORE inserting W.
        try {
          origPrevEls = targetEls.map((el) => el.previousSibling || null);
          origNextEls = targetEls.map((el) => el.nextSibling || null);
        } catch (err) {
          groupPreOk = false;
          groupPreCode = 'PRECONDITION_CHANGED';
          groupPreMsg = `Failed to snapshot original sibling links for "${op.containerId}": ${getErrMessage(err)}`;
        }
      }

      if (!groupPreOk) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: 'failed',
          changed: false,
          error: { code: groupPreCode, message: groupPreMsg },
        });
        continue;
      }

      // Step 1: Insert W immediately before targets[0] using shared V2.1.1 code path.
      const createRes = executeCreateContainerStep({
        operationId: createOp.id,
        containerId: op.containerId,
        opName: V2_OPERATION_TYPES.CREATE_CONTAINER,
        tag: op.tag,
        role: op.role,
        attrs: op.attrs,
        style: op.style,
        anchorEl,
        insertionParent,
        doc,
        ownedContainers,
      });
      if (createRes.mutated) anyMutated = true;
      if (createRes.uncertain) hasUncertain = true;
      if (createRes.journalEntry) journal.push(createRes.journalEntry);
      if (createRes.finding) verificationFindings.push(createRes.finding);

      if (!createRes.ok) {
        failedCount++;
        aborted = true;
        results.push({
          ...createRes.result,
          operationId: op.operationId,
          op: op.op,
        });
        continue;
      }

      const wrapper = createRes.wrapper;
      createdContainers.set(op.containerId, wrapper);
      createdContainerIds.push(op.containerId);
      createdCount++;

      // Step 2: Sequentially move targets[0..k-1] into W, appending to the same chronological journal.
      let groupMoveFailed = false;
      let groupMovedHere = 0;
      let groupFailureResult = null;
      for (let i = 0; i < targetEls.length; i++) {
        const moveOp = lowered[i + 1];
        const moveRes = executeMoveStep({
          operationId: moveOp.id,
          groupOperationId: op.operationId,
          groupOpName: op.op,
          containerId: op.containerId,
          targetId: moveOp.targetId,
          moveIndex: i,
          targetEl: targetEls[i],
          wrapper,
          insertionParent,
          origPrev: origPrevEls[i],
          origNext: origNextEls[i],
          originalNextEntryId: i < targetEls.length - 1 ? lowered[i + 2].id : null,
          tag: op.tag,
          role: op.role,
          doc,
          ownedContainers,
          groupMovedHere,
          createMutated: createRes.mutated,
        });
        if (moveRes.mutated) anyMutated = true;
        if (moveRes.uncertain) hasUncertain = true;
        if (moveRes.journalEntry) journal.push(moveRes.journalEntry);
        if (moveRes.finding) verificationFindings.push(moveRes.finding);

        if (!moveRes.ok) {
          groupMoveFailed = true;
          groupFailureResult = moveRes.failureResult;
          break;
        }

        groupMovedHere++;
        movedCount++;
      }

      if (groupMoveFailed) {
        failedCount++;
        aborted = true;
        results.push(groupFailureResult);
      } else {
        succeededOpIds.add(op.operationId);
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: 'applied',
          changed: true,
          movedCount: groupMovedHere,
        });
      }
      continue;
    }

    // Resolve live anchor (site e\d+ or transaction-local c\d+).
    let anchorEl = null;
    let insertionParent = null;
    if (CONTAINER_ID_REGEX.test(op.anchor)) {
      anchorEl = createdContainers.get(op.anchor) || null;
      if (!anchorEl) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: 'failed',
          changed: false,
          error: { code: 'CONTAINER_NOT_FOUND', message: `Transaction-local container "${op.anchor}" is unavailable` },
        });
        continue;
      }
      try {
        insertionParent = anchorEl.parentNode || null;
      } catch (err) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: op.operationId,
          containerId: op.containerId,
          op: op.op,
          status: 'failed',
          changed: false,
          error: { code: 'PRECONDITION_CHANGED', message: `Failed to inspect parent of "${op.anchor}": ${getErrMessage(err)}` },
        });
        continue;
      }
    } else {
      const pre = preResolvedSiteAnchors.get(op.containerId);
      anchorEl = pre?.anchorEl || null;
      insertionParent = pre?.insertionParent || null;
    }

    // Re-verify live preconditions immediately before container creation & mutation.
    let anchorOk = false;
    try {
      anchorOk = Boolean(
        anchorEl &&
        anchorEl.isConnected !== false &&
        isElementNode(insertionParent) &&
        insertionParent.isConnected !== false &&
        anchorEl.parentNode === insertionParent
      );
    } catch (_) {
      anchorOk = false;
    }
    if (!anchorOk) {
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: { code: 'PRECONDITION_CHANGED', message: `Live anchor "${op.anchor}" or insertion parent shifted before insertion` },
      });
      continue;
    }

    const preAnchorRoot = checkLightDomRoot(anchorEl, doc, `Anchor "${op.anchor}"`);
    const preParentRoot = checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
    if (!preAnchorRoot.ok || !preParentRoot.ok) {
      const bad = !preAnchorRoot.ok ? preAnchorRoot : preParentRoot;
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: { code: bad.code, message: bad.message },
      });
      continue;
    }

    const preOwnedAncestor = findOwnedAncestorSafe(insertionParent, ownedContainers);
    if (!preOwnedAncestor.ok) {
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: { code: 'OWNERSHIP_CHECK_ERROR', message: preOwnedAncestor.error },
      });
      continue;
    }
    if (preOwnedAncestor.ancestor !== null) {
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: {
          code: 'MAX_ADDED_DEPTH_EXCEEDED',
          message: `Insertion parent became owned before "${op.containerId}" insertion`,
        },
      });
      continue;
    }

    const protCheck = findProtectedAncestor(insertionParent);
    if (protCheck !== null) {
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: { code: protCheck.code, message: protCheck.message },
      });
      continue;
    }

    let liveParentTag;
    let liveParentRole;
    try {
      liveParentTag = insertionParent.localName;
      liveParentRole = typeof insertionParent.getAttribute === 'function'
        ? insertionParent.getAttribute('role')
        : null;
    } catch (err) {
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: { code: 'PRECONDITION_CHANGED', message: `Failed to read live insertion parent metadata: ${getErrMessage(err)}` },
      });
      continue;
    }
    const liveCmNow = validateContainerInsertion({
      parentTag: liveParentTag,
      parentRole: liveParentRole,
      containerTag: op.tag,
      containerRole: op.role,
    });
    if (!liveCmNow.valid) {
      failedCount++;
      aborted = true;
      results.push({
        operationId: op.operationId,
        containerId: op.containerId,
        op: op.op,
        status: 'failed',
        changed: false,
        error: {
          code: liveCmNow.errors[0]?.code || 'INVALID_PARENT_CONTENT_MODEL',
          message: liveCmNow.errors[0]?.message || 'Live insertion parent no longer satisfies HTML content model',
        },
      });
      continue;
    }

    // Execute standalone `createContainer` via shared V2.1.1 helper.
    const createRes = executeCreateContainerStep({
      operationId: op.operationId,
      containerId: op.containerId,
      opName: op.op,
      tag: op.tag,
      role: op.role,
      attrs: op.attrs,
      style: op.style,
      anchorEl,
      insertionParent,
      doc,
      ownedContainers,
    });
    if (createRes.mutated) anyMutated = true;
    if (createRes.uncertain) hasUncertain = true;
    if (createRes.journalEntry) journal.push(createRes.journalEntry);
    if (createRes.finding) verificationFindings.push(createRes.finding);
    results.push(createRes.result);

    if (!createRes.ok) {
      failedCount++;
      aborted = true;
      continue;
    }

    createdContainers.set(op.containerId, createRes.wrapper);
    succeededOpIds.add(op.operationId);
    createdContainerIds.push(op.containerId);
    createdCount++;
  }

  // --- 7. Automatic reverse-order rollback on failure ----------------------
  let rollbacks = [];
  let remainingJournal = journal;
  let resolvedSummary = [];
  let rollbackStatus = 'skipped';
  let residualMovable = journal.some(isEntryMovable);
  let residualRetryable = residualMovable || journal.some(isEntryObservable);
  const nowTs = Date.now();
  if (failedCount > 0 && journal.length > 0) {
    const rb = unwindJournalReverse(journal, ownedContainers, 'rollback', doc);
    rollbacks = rb.results;
    remainingJournal = rb.retainedEntries;
    resolvedSummary = rb.newlyResolved;
    residualMovable = rb.movable;
    residualRetryable = rb.retryable;
    if (rb.conflictCount === 0 && rb.failedCount === 0 && (rb.restoredCount > 0 || rb.alreadyRestoredCount > 0)) {
      rollbackStatus = 'rolled-back';
    } else if (rb.restoredCount > 0 || rb.alreadyRestoredCount > 0) {
      rollbackStatus = 'rollback-partial';
    } else if (rb.conflictCount > 0) {
      rollbackStatus = 'rollback-conflict';
    } else {
      rollbackStatus = 'failed';
    }
  }

  // Retain undoRecord whenever ANY journal entry remains — including uncertain entries
  // even when changed === false / anyMutated === false.
  const undoRecord = remainingJournal.length > 0
    ? {
        schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
        epoch: expectedEpoch,
        createdAt: nowTs,
        lastAttemptAt: nowTs,
        attemptCount: failedCount > 0 ? 1 : 0,
        movable: residualMovable,
        retryable: residualRetryable,
        journal: remainingJournal,
        resolvedSummary,
      }
    : null;

  let verificationStatus;
  if (hasUncertain) {
    verificationStatus = 'unverifiable';
  } else if (failedCount > 0) {
    verificationStatus = rollbackStatus;
  } else if (anyMutated) {
    verificationStatus = 'passed';
  } else {
    verificationStatus = 'skipped';
  }

  let status;
  if (failedCount === 0) {
    status = anyMutated ? 'applied' : 'noop';
  } else if (rollbackStatus === 'rolled-back' && remainingJournal.length === 0) {
    status = 'rolled-back';
  } else if (remainingJournal.length > 0 && anyMutated) {
    status = 'partial';
  } else {
    status = 'failed';
  }

  return {
    schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
    success: failedCount === 0,
    phase: 'execution',
    status,
    epoch: expectedEpoch,
    createdCount,
    movedCount,
    failedCount,
    skippedCount,
    createdContainerIds: failedCount === 0 ? createdContainerIds : [],
    results,
    diagnostics,
    requiresRuntimeVerification: hasUncertain || vt.requiresLivePreflight,
    verification: {
      status: verificationStatus,
      checkedCount: createdCount + movedCount,
      unverifiableCount: verificationFindings.filter((f) => f.severity === 'unverifiable').length,
      findings: verificationFindings,
      rollbacks,
    },
    undoRecord,
  };
}

/**
 * Undo a V2 structural undoRecord in strict reverse journal order.
 * Completely independent of the active inspection registry or epoch — requires
 * only the caller's persistent `ownedContainers` WeakSet.
 * Returns a residual `undoRecord` whenever any entry remains unresolved.
 *
 * @param {Object} undoRecord
 * @param {Object} context
 * @param {WeakSet<Element>} context.ownedContainers
 * @param {Document} [context.document] - Optional explicit Document for light-DOM verification.
 * @returns {Object} StructuralUndoReport
 */
export function undoStructuralTransformation(undoRecord, context) {
  let ownedContainers;
  let explicitDoc = null;
  try {
    if (!isStrictPlainObject(context) || !isValidWeakSet(context.ownedContainers)) {
      return {
        schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
        success: false,
        status: 'failed',
        epoch: Number.isInteger(undoRecord?.epoch) ? undoRecord.epoch : null,
        restoredCount: 0,
        alreadyRestoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        movable: false,
        retryable: false,
        results: [
          {
            operationId: '',
            containerId: '',
            kind: 'record',
            status: 'failed',
            verified: false,
            error: {
              code: 'MISSING_OWNERSHIP_STORE',
              message: 'A valid caller-owned WeakSet (`ownedContainers`) is required for structural undo',
            },
          },
        ],
        resolvedSummary: [],
        undoRecord: null,
      };
    }
    ownedContainers = context.ownedContainers;
    explicitDoc = HAS_OWN.call(context, 'document') ? (context.document ?? null) : null;
  } catch (err) {
    return {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      success: false,
      status: 'failed',
      epoch: null,
      restoredCount: 0,
      alreadyRestoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      movable: false,
      retryable: false,
      results: [
        {
          operationId: '',
          containerId: '',
          kind: 'record',
          status: 'failed',
          verified: false,
          error: { code: 'INVALID_CONTEXT', message: getErrMessage(err) },
        },
      ],
      resolvedSummary: [],
      undoRecord: null,
    };
  }

  if (
    !isStrictPlainObject(undoRecord) ||
    undoRecord.schemaVersion !== STRUCTURAL_UNDO_SCHEMA_VERSION ||
    !Number.isInteger(undoRecord.epoch) ||
    !Array.isArray(undoRecord.journal)
  ) {
    return {
      schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
      success: false,
      status: 'failed',
      epoch: null,
      restoredCount: 0,
      alreadyRestoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      movable: false,
      retryable: false,
      results: [
        {
          operationId: '',
          containerId: '',
          kind: 'record',
          status: 'failed',
          verified: false,
          error: { code: 'INVALID_UNDO_RECORD', message: 'Structural UndoRecord is invalid or has unsupported schemaVersion' },
        },
      ],
      resolvedSummary: [],
      undoRecord: null,
    };
  }

  const {
    results,
    retainedEntries,
    newlyResolved,
    restoredCount,
    alreadyRestoredCount,
    conflictCount,
    failedCount,
    movable,
    retryable,
  } = unwindJournalReverse(undoRecord.journal, ownedContainers, 'undo', explicitDoc);

  const priorSummary = Array.isArray(undoRecord.resolvedSummary) ? undoRecord.resolvedSummary : [];
  const resolvedSummary = [...priorSummary, ...newlyResolved];
  const totalResolved = restoredCount + alreadyRestoredCount;

  let status;
  if (failedCount === 0 && conflictCount === 0) {
    status = totalResolved > 0 ? 'restored' : 'noop';
  } else if (totalResolved > 0) {
    status = 'partial';
  } else if (conflictCount > 0 && failedCount === 0) {
    status = 'conflict';
  } else {
    status = 'failed';
  }

  const residualRecord = retainedEntries.length > 0
    ? {
        schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
        epoch: undoRecord.epoch,
        createdAt: Number.isFinite(undoRecord.createdAt) ? undoRecord.createdAt : Date.now(),
        lastAttemptAt: Date.now(),
        attemptCount: (Number.isInteger(undoRecord.attemptCount) ? undoRecord.attemptCount : 0) + 1,
        movable,
        retryable,
        journal: retainedEntries,
        resolvedSummary,
      }
    : null;

  return {
    schemaVersion: STRUCTURAL_UNDO_SCHEMA_VERSION,
    success: failedCount === 0 && conflictCount === 0,
    status,
    epoch: undoRecord.epoch,
    restoredCount,
    alreadyRestoredCount,
    conflictCount,
    failedCount,
    movable,
    retryable,
    results,
    resolvedSummary,
    undoRecord: residualRecord,
  };
}
