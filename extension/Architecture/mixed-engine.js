/**
 * mixed-engine.js
 *
 * Stage P3.3c: Mixed Visual + Structural Transaction Coordinator (`schemaVersion: 3`).
 *
 * Executes validated V2 plans combining:
 * - Structural operations (`createContainer`, `group`) via `STRUCTURAL_TRANSACTION_ADAPTER`
 * - Visual/attribute operations (`style`, `addClass`, `removeClass`, `setAttr`, `removeAttr`)
 *   via `dom-mutation-primitives.js`
 * - Plan-level global theme mutations (`colorScheme`, `cssVariables`) via
 *   `dom-mutation-primitives.js` (no invented operationId, no DAG reordering)
 *
 * Design guarantees:
 * - Executes operations in exact validated DAG order (`vt.orderedOperations`).
 *   Never phase-sorts operations.
 * - Single chronological composite journal with monotonic `entryId` & `seq`.
 * - WeakRefs only in retained journal entries; `resolvedSummary` is JSON-safe
 *   and free of DOM references.
 * - Strict reverse-order rollback & undo across structural, visual, and global
 *   entries in one unified pass, preserving external edits and site content.
 * - Permanent uncertainty retention (`uncertain` / `outcomeUnverified`).
 * - Residual undo records retained across conflicts for safe subsequent retries.
 * - Strict LIFO shared-stack guard (`undoSharedTopRecord`).
 * - Zero V1 `transform-engine.js` or V2.1.2 `structural-engine.js` behavior changes.
 */

import {
  V2_OPERATION_TYPES,
  V2_MAX_CONTAINERS,
  V2_CONTAINER_ALLOWED_ATTRS,
  ALLOWED_ATTRIBUTES,
  ALLOWED_STYLE_PROPERTIES,
  CONTAINER_ID_REGEX,
  INSPECTOR_ID_REGEX,
  validateCssValue,
  validateAndSnapshotPlanV2,
  decodeCssEscapes,
} from './transform-plan.js';
import { validateV3MixedLimits } from './v3-mixed-limits.js';
import { validateVirtualTree } from './structural-graph.js';
import {
  validateContainerTag,
  validateContainerRole,
  validateContainerInsertion,
} from './dom-content-model.js';
import { classifyElement } from './safety.js';
import { validateMixedPlanPolicy } from './mixed-policy.js';
import { STRUCTURAL_TRANSACTION_ADAPTER } from './structural-engine.js';
import {
  DEFERRED_SHORTHAND_PROPERTIES,
  camelToKebab,
  applyStyleSetPrimitive,
  applyClassPrimitive,
  applyAttrPrimitive,
  applyGlobalVarPrimitive,
  applyColorSchemePrimitive,
  restoreVisualJournalEntry,
} from './dom-mutation-primitives.js';

export const MIXED_UNDO_SCHEMA_VERSION = 3;

export const SUPPORTED_MIXED_OPS_V3 = Object.freeze([
  V2_OPERATION_TYPES.CREATE_CONTAINER,
  V2_OPERATION_TYPES.GROUP,
  V2_OPERATION_TYPES.STYLE,
  V2_OPERATION_TYPES.ADD_CLASS,
  V2_OPERATION_TYPES.REMOVE_CLASS,
  V2_OPERATION_TYPES.SET_ATTR,
  V2_OPERATION_TYPES.REMOVE_ATTR,
]);

const SUPPORTED_MIXED_OP_SET = new Set(SUPPORTED_MIXED_OPS_V3);
const V2_CONTAINER_ALLOWED_ATTR_SET = new Set(V2_CONTAINER_ALLOWED_ATTRS);
const DEFERRED_SHORTHAND_KEBAB_SET = new Set(DEFERRED_SHORTHAND_PROPERTIES.map(camelToKebab));
const IMPORTANT_PATTERN = /!\s*important\b/i;
const VALID_SAFETY_ACTIONS = new Set(['skip', 'keep']);
const VALID_SAFETY_PROTECTS = new Set(['frame', 'editable', 'sensitive']);
const HAS_OWN = Object.prototype.hasOwnProperty;

const STRUCTURAL_JOURNAL_KINDS = new Set(['createContainer', 'move']);
const VISUAL_JOURNAL_KINDS = new Set([
  'visualStyleProp',
  'visualStyleBundle',
  'visualClass',
  'visualAttr',
  'globalVar',
  'colorScheme',
]);

const A11Y_ATTRS_TO_READ = Object.freeze([
  'aria-hidden',
  'aria-disabled',
  'aria-label',
  'aria-labelledby',
  'role',
  'tabindex',
]);

const SEMANTIC_STRIPPING_ROLES = new Set(['presentation', 'none']);

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function getErrMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function containsImportant(value) {
  return typeof value === 'string' && IMPORTANT_PATTERN.test(decodeCssEscapes(value));
}

function isValidSafetyDecision(decision) {
  if (!isStrictPlainObject(decision)) return false;
  if (!HAS_OWN.call(decision, 'action') || !VALID_SAFETY_ACTIONS.has(decision.action)) return false;
  if (!HAS_OWN.call(decision, 'descend') || typeof decision.descend !== 'boolean') return false;
  if (!HAS_OWN.call(decision, 'protect')) return false;
  if (decision.protect !== null && !VALID_SAFETY_PROTECTS.has(decision.protect)) return false;
  return true;
}

function isMixedEntryMovable(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (STRUCTURAL_JOURNAL_KINDS.has(entry.kind)) {
    return STRUCTURAL_TRANSACTION_ADAPTER.isEntryMovable(entry);
  }
  if (VISUAL_JOURNAL_KINDS.has(entry.kind)) {
    return (
      entry.uncertain !== true &&
      entry.outcomeUnverified !== true &&
      entry.lastObservation?.state !== 'unreachable_gc'
    );
  }
  return false;
}

function isMixedEntryObservable(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (STRUCTURAL_JOURNAL_KINDS.has(entry.kind)) {
    return STRUCTURAL_TRANSACTION_ADAPTER.isEntryObservable(entry);
  }
  if (VISUAL_JOURNAL_KINDS.has(entry.kind)) {
    return (
      entry.uncertain !== true &&
      entry.outcomeUnverified !== true &&
      entry.lastObservation?.state !== 'unreachable_gc'
    );
  }
  return false;
}

function makeResolvedSummaryEntry(entry, finalStatus, mutated) {
  const out = {
    entryId: typeof entry?.entryId === 'string' ? entry.entryId : '',
    seq: Number.isInteger(entry?.seq) ? entry.seq : 0,
    kind: typeof entry?.kind === 'string' ? entry.kind : '',
    operationId: typeof entry?.operationId === 'string' ? entry.operationId : '',
    finalStatus,
    mutated: Boolean(mutated),
  };
  if (typeof entry?.containerId === 'string' && entry.containerId.length > 0) {
    out.containerId = entry.containerId;
  }
  if (typeof entry?.targetId === 'string' && entry.targetId.length > 0) {
    out.targetId = entry.targetId;
  }
  return out;
}

function preflightFailure(code, message, details = undefined, epoch = null, diagnostics = []) {
  const error = details !== undefined ? { code, message, details } : { code, message };
  return {
    schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
    success: false,
    phase: 'preflight',
    status: 'failed',
    epoch,
    createdCount: 0,
    movedCount: 0,
    visualCount: 0,
    globalCount: 0,
    failedCount: 0,
    skippedCount: 0,
    createdContainerIds: [],
    executedOperationIds: [],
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

// ============================================================================
// Runtime Preservation Snapshot & Verification Helpers
// ============================================================================

function parseOpacity(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseComputedColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (!s) return null;
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (rgbMatch) {
    return {
      r: Number(rgbMatch[1]),
      g: Number(rgbMatch[2]),
      b: Number(rgbMatch[3]),
      a: rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1,
    };
  }
  const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: 1,
      };
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  return null;
}

function colorsEqual(aStr, bStr) {
  const a = parseComputedColor(aStr);
  const b = parseComputedColor(bStr);
  if (!a || !b || a.a === 0 || b.a === 0) return false;
  return Math.abs(a.r - b.r) < 1 && Math.abs(a.g - b.g) < 1 && Math.abs(a.b - b.b) < 1 && Math.abs(a.a - b.a) < 0.05;
}

function resolveGetComputedStyleFn(context, el) {
  if (isStrictPlainObject(context) && typeof context.getComputedStyle === 'function') {
    return context.getComputedStyle;
  }
  const view = el?.ownerDocument?.defaultView ?? globalThis;
  return typeof view?.getComputedStyle === 'function' ? view.getComputedStyle.bind(view) : null;
}

function readComputedProp(cs, camel, kebab) {
  if (typeof cs.getPropertyValue === 'function') {
    const v = cs.getPropertyValue(kebab);
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return typeof cs[camel] === 'string' ? cs[camel] : '';
}

function capturePreservationSnapshot(el, targetId, scope, context, doc) {
  const snap = {
    targetId,
    scope,
    connected: false,
    hasComputedStyle: false,
    computed: null,
    hasRect: false,
    rect: null,
    attrs: null,
    flags: null,
  };
  if (!el) return snap;

  try {
    snap.connected = el.isConnected !== false;
  } catch (_) {
    snap.connected = false;
    return snap;
  }
  if (!snap.connected) return snap;

  if (typeof el.hasAttribute === 'function' && typeof el.getAttribute === 'function') {
    try {
      const attrs = {};
      for (const name of A11Y_ATTRS_TO_READ) {
        if (el.hasAttribute(name)) {
          const val = el.getAttribute(name);
          if (typeof val === 'string') attrs[name] = val;
        }
      }
      snap.attrs = attrs;
    } catch (_) {
      snap.attrs = null;
    }
  }

  const getCS = resolveGetComputedStyleFn(context, el);
  if (getCS) {
    try {
      const cs = getCS(el);
      if (cs && typeof cs === 'object') {
        snap.hasComputedStyle = true;
        snap.computed = {
          display: readComputedProp(cs, 'display', 'display'),
          visibility: readComputedProp(cs, 'visibility', 'visibility'),
          opacity: readComputedProp(cs, 'opacity', 'opacity'),
          color: readComputedProp(cs, 'color', 'color'),
          backgroundColor: readComputedProp(cs, 'backgroundColor', 'background-color'),
          position: readComputedProp(cs, 'position', 'position'),
          zIndex: readComputedProp(cs, 'zIndex', 'z-index'),
        };
      }
    } catch (_) {
      snap.hasComputedStyle = false;
      snap.computed = null;
    }
  }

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
        snap.hasRect = true;
        snap.rect = {
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      }
    } catch (_) {
      snap.hasRect = false;
      snap.rect = null;
    }
  }

  const view = doc?.defaultView ?? globalThis;
  const vw = Number.isFinite(context?.viewport?.width) ? context.viewport.width : (Number.isFinite(view?.innerWidth) ? view.innerWidth : null);
  const vh = Number.isFinite(context?.viewport?.height) ? context.viewport.height : (Number.isFinite(view?.innerHeight) ? view.innerHeight : null);
  const c = snap.computed;
  const opacity = c ? parseOpacity(c.opacity) : null;
  const r = snap.rect;
  const roleVal = snap.attrs?.role ? snap.attrs.role.trim().toLowerCase() : '';
  const tabVal = snap.attrs?.tabindex !== undefined ? Number(snap.attrs.tabindex) : NaN;
  const zVal = c && c.zIndex !== '' && c.zIndex !== 'auto' ? Number(c.zIndex) : NaN;

  snap.flags = {
    hiddenDisplay: Boolean(c && c.display.trim().toLowerCase() === 'none'),
    hiddenVisibility: Boolean(c && ['hidden', 'collapse'].includes(c.visibility.trim().toLowerCase())),
    zeroOpacity: opacity !== null && opacity === 0,
    sameColor: Boolean(c && colorsEqual(c.color, c.backgroundColor)),
    meaningfulBox: Boolean(r && r.width >= 20 && r.height >= 12),
    collapsed: Boolean(r && (r.width === 0 || r.height === 0)),
    offscreen: Boolean(
      r &&
      vw !== null &&
      vh !== null &&
      (r.right < -50 || r.bottom < -50 || r.left > vw + 50 || r.top > vh + 50)
    ),
    overlayObstructing: Boolean(
      r &&
      c &&
      ['fixed', 'absolute'].includes(c.position.trim().toLowerCase()) &&
      Number.isFinite(zVal) &&
      zVal >= 100 &&
      vw !== null &&
      vh !== null &&
      r.width >= vw * 0.5 &&
      r.height >= vh * 0.5
    ),
    ariaHidden: Boolean(snap.attrs && String(snap.attrs['aria-hidden']).trim().toLowerCase() === 'true'),
    ariaDisabled: Boolean(snap.attrs && String(snap.attrs['aria-disabled']).trim().toLowerCase() === 'true'),
    presentationRole: SEMANTIC_STRIPPING_ROLES.has(roleVal),
    negativeTabindex: Number.isFinite(tabVal) && tabVal < 0,
  };

  return snap;
}

function compareBaselineSnapshot(before, after) {
  const findings = [];
  const targetId = before.targetId;
  const scope = before.scope;

  const push = (severity, code, message, beforeVal, afterVal) => {
    findings.push({ targetId, scope, severity, code, message, before: beforeVal, after: afterVal });
  };

  if (!before.connected) {
    push('unverifiable', 'RUNTIME_BASELINE_DISCONNECTED', `Target "${targetId}" was disconnected during baseline capture`, { connected: false }, { connected: after?.connected ?? false });
    return findings;
  }
  if (!after || !after.connected) {
    push('unverifiable', 'RUNTIME_TARGET_DISCONNECTED', `Target "${targetId}" became disconnected before runtime verification`, { connected: true }, { connected: false });
    return findings;
  }

  if (!before.hasComputedStyle || !after.hasComputedStyle) {
    push('unverifiable', 'RUNTIME_COMPUTED_STYLE_UNAVAILABLE', `Computed style unavailable for target "${targetId}"`, { hasComputedStyle: before.hasComputedStyle }, { hasComputedStyle: after.hasComputedStyle });
  } else {
    const bf = before.flags;
    const af = after.flags;
    if (!bf.hiddenDisplay && af.hiddenDisplay) {
      push('confirmed', 'RUNTIME_DISPLAY_NONE', `Target "${targetId}" became display: none`, { display: before.computed.display }, { display: after.computed.display });
    }
    if (!bf.hiddenVisibility && af.hiddenVisibility) {
      push('confirmed', 'RUNTIME_VISIBILITY_HIDDEN', `Target "${targetId}" became visibility: ${after.computed.visibility}`, { visibility: before.computed.visibility }, { visibility: after.computed.visibility });
    }
    if (!bf.zeroOpacity && af.zeroOpacity) {
      push('confirmed', 'RUNTIME_OPACITY_ZERO', `Target "${targetId}" opacity collapsed to 0`, { opacity: before.computed.opacity }, { opacity: after.computed.opacity });
    }
    if (!bf.sameColor && af.sameColor) {
      push('confirmed', 'RUNTIME_SAME_COLOR_CONCEALMENT', `Target "${targetId}" color matches backgroundColor`, { color: before.computed.color, backgroundColor: before.computed.backgroundColor }, { color: after.computed.color, backgroundColor: after.computed.backgroundColor });
    }
  }

  if (!before.hasRect || !after.hasRect) {
    push(
      'unverifiable',
      'RUNTIME_RECT_UNAVAILABLE',
      `Bounding rectangle was unavailable for target "${targetId}"; geometry regression checks could not run`,
      { hasRect: before.hasRect },
      { hasRect: after.hasRect }
    );
  } else {
    const bf = before.flags;
    const af = after.flags;
    if (bf.meaningfulBox && af.collapsed && !af.hiddenDisplay) {
      push('confirmed', 'RUNTIME_BOX_COLLAPSED', `Target "${targetId}" collapsed to zero size`, before.rect, after.rect);
    }
    if (bf.meaningfulBox && !bf.offscreen && af.offscreen && !af.hiddenDisplay) {
      push('confirmed', 'RUNTIME_OFFSCREEN_DISPLACEMENT', `Target "${targetId}" moved off-screen`, before.rect, after.rect);
    }
    if (!bf.overlayObstructing && af.overlayObstructing) {
      push('suspicious', 'RUNTIME_INTERACTION_OBSTRUCTION', `Target "${targetId}" became a large high-z-index overlay`, { zIndex: before.computed?.zIndex ?? null }, { zIndex: after.computed?.zIndex ?? null });
    }
  }

  if (scope === 'target' && before.attrs && after.attrs) {
    const bf = before.flags;
    const af = after.flags;
    if (!bf.ariaHidden && af.ariaHidden) {
      push('confirmed', 'RUNTIME_A11Y_DEGRADATION', `Target "${targetId}" newly gained aria-hidden="true"`, { 'aria-hidden': before.attrs['aria-hidden'] ?? null }, { 'aria-hidden': after.attrs['aria-hidden'] ?? null });
    }
    if (!bf.presentationRole && af.presentationRole) {
      push('confirmed', 'RUNTIME_A11Y_DEGRADATION', `Target "${targetId}" newly gained role="${after.attrs.role}"`, { role: before.attrs.role ?? null }, { role: after.attrs.role ?? null });
    }
    if (!bf.ariaDisabled && af.ariaDisabled) {
      push('confirmed', 'RUNTIME_A11Y_DEGRADATION', `Target "${targetId}" newly gained aria-disabled="true"`, { 'aria-disabled': before.attrs['aria-disabled'] ?? null }, { 'aria-disabled': after.attrs['aria-disabled'] ?? null });
    }
    if (!bf.negativeTabindex && af.negativeTabindex) {
      push('suspicious', 'RUNTIME_NEGATIVE_TABINDEX', `Target "${targetId}" newly gained negative tabindex`, { tabindex: before.attrs.tabindex ?? null }, { tabindex: after.attrs.tabindex ?? null });
    }
  }

  return findings;
}

/**
 * Verify a newly created container against destructive live states directly
 * (never compared against a detached baseline snapshot).
 */
function verifyCreatedContainerLive(containerId, after) {
  const findings = [];
  const push = (severity, code, message, afterVal) => {
    findings.push({ targetId: containerId, scope: 'container', severity, code, message, before: null, after: afterVal });
  };

  if (!after || !after.connected) {
    push('unverifiable', 'RUNTIME_TARGET_DISCONNECTED', `Container "${containerId}" is disconnected during verification`, { connected: false });
    return findings;
  }
  if (!after.hasComputedStyle) {
    push('unverifiable', 'RUNTIME_COMPUTED_STYLE_UNAVAILABLE', `Computed style unavailable for new container "${containerId}"`, { hasComputedStyle: false });
  } else {
    if (after.flags.hiddenDisplay) {
      push('confirmed', 'RUNTIME_CONTAINER_HIDDEN', `New container "${containerId}" has display: none`, { display: after.computed.display });
    }
    if (after.flags.hiddenVisibility) {
      push('confirmed', 'RUNTIME_CONTAINER_HIDDEN', `New container "${containerId}" has visibility: ${after.computed.visibility}`, { visibility: after.computed.visibility });
    }
    if (after.flags.zeroOpacity) {
      push('confirmed', 'RUNTIME_CONTAINER_HIDDEN', `New container "${containerId}" has opacity: 0`, { opacity: after.computed.opacity });
    }
    if (after.flags.sameColor) {
      push('confirmed', 'RUNTIME_SAME_COLOR_CONCEALMENT', `New container "${containerId}" color matches backgroundColor`, { color: after.computed.color, backgroundColor: after.computed.backgroundColor });
    }
  }
  if (after.attrs) {
    if (after.flags.ariaHidden) {
      push('confirmed', 'RUNTIME_A11Y_DEGRADATION', `New container "${containerId}" has aria-hidden="true"`, { 'aria-hidden': after.attrs['aria-hidden'] });
    }
    if (after.flags.presentationRole) {
      push('confirmed', 'RUNTIME_A11Y_DEGRADATION', `New container "${containerId}" has semantic-stripping role="${after.attrs.role}"`, { role: after.attrs.role });
    }
  }
  return findings;
}

// ============================================================================
// Unified Reverse-Order Journal Unwind (`schemaVersion: 3`)
// ============================================================================

function unwindMixedJournalReverse(journal, ownedContainers, mode = 'undo', explicitDoc = null) {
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
    if (!entry || (!STRUCTURAL_JOURNAL_KINDS.has(entry.kind) && !VISUAL_JOURNAL_KINDS.has(entry.kind))) {
      failedCount++;
      retainedEntries.push(entry);
      results.push({
        entryId: typeof entry?.entryId === 'string' ? entry.entryId : '',
        seq: Number.isInteger(entry?.seq) ? entry.seq : 0,
        operationId: typeof entry?.operationId === 'string' ? entry.operationId : '',
        kind: typeof entry?.kind === 'string' ? entry.kind : 'unknown',
        status: 'failed',
        verified: false,
        mutated: false,
        error: { code: 'UNSUPPORTED_JOURNAL_ENTRY', message: `Unsupported composite journal kind "${String(entry?.kind)}"` },
      });
      continue;
    }

    if (entry.kind === 'createContainer') {
      const res = STRUCTURAL_TRANSACTION_ADAPTER.rollbackCreateContainerEntry(
        entry,
        ownedContainers,
        mode,
        removedNextMap
      );
      const { _removedEl, _removedNext, ...publicRes } = res;
      results.push({ ...publicRes, entryId: entry.entryId, seq: entry.seq });
      if (publicRes.status === 'rolled-back' || publicRes.status === 'restored') {
        restoredCount++;
        if (_removedEl) removedNextMap.set(_removedEl, _removedNext ?? null);
        if (entry.containerId) removedContainerIds.add(entry.containerId);
        newlyResolved.push(makeResolvedSummaryEntry(entry, 'removed', true));
      } else if (publicRes.status === 'conflict') {
        conflictCount++;
        retainedEntries.push({
          ...entry,
          ...(publicRes.outcomeUnverified ? { uncertain: true, outcomeUnverified: true } : {}),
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

    if (entry.kind === 'move') {
      const moveRes = STRUCTURAL_TRANSACTION_ADAPTER.rollbackMoveEntry(entry, ownedContainers, mode, {
        removedNextMap,
        groupEntries: groupEntriesById.get(entry.groupId) ?? null,
        explicitDoc,
      });
      const { _observedState, _observedCode, _observedAt, _markUncertain, ...publicMoveRes } = moveRes;
      results.push({ ...publicMoveRes, entryId: entry.entryId, seq: entry.seq });

      if (publicMoveRes.status === 'rolled-back' || publicMoveRes.status === 'restored') {
        if (publicMoveRes.classification === 'already_restored') {
          alreadyRestoredCount++;
          newlyResolved.push(makeResolvedSummaryEntry(entry, 'already_restored', Boolean(publicMoveRes.mutated)));
        } else {
          restoredCount++;
          newlyResolved.push(makeResolvedSummaryEntry(entry, 'restored', Boolean(publicMoveRes.mutated)));
        }
      } else {
        if (publicMoveRes.status === 'conflict') conflictCount++;
        else failedCount++;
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
      continue;
    }

    // Visual / attribute / global entry restoration via P3.3a primitive.
    const visRes = restoreVisualJournalEntry(entry);
    const outRes = {
      entryId: entry.entryId,
      seq: entry.seq,
      operationId: entry.operationId ?? '',
      targetId: entry.targetId ?? '',
      targetKind: entry.targetKind ?? '',
      kind: entry.kind,
      status: visRes.status === 'restored' && mode === 'rollback' ? 'rolled-back' : visRes.status,
      verified: visRes.status === 'restored',
      mutated: Boolean(visRes.mutated),
      ...(visRes.uncertain ? { uncertain: true } : {}),
      ...(visRes.error ? { error: visRes.error } : {}),
    };
    results.push(outRes);

    if (visRes.status === 'restored') {
      restoredCount++;
      newlyResolved.push(makeResolvedSummaryEntry(entry, 'restored', Boolean(visRes.mutated)));
    } else {
      if (visRes.status === 'conflict') conflictCount++;
      else failedCount++;
      const residualBase = visRes.residualEntry ? visRes.residualEntry : entry;
      const markUncertain = Boolean(visRes.uncertain || residualBase.uncertain === true || entry.uncertain === true);
      const isGc = visRes.error?.code === 'TARGET_GC';
      retainedEntries.push({
        ...residualBase,
        entryId: entry.entryId,
        seq: entry.seq,
        ...(markUncertain ? { uncertain: true, outcomeUnverified: true } : {}),
        lastObservation: {
          state: isGc ? 'unreachable_gc' : (markUncertain ? 'unverifiable' : visRes.status),
          code: visRes.error?.code ?? visRes.status.toUpperCase(),
          observedAt: Date.now(),
        },
      });
    }
  }

  retainedEntries.reverse();

  if (removedContainerIds.size > 0) {
    for (let i = 0; i < retainedEntries.length; i++) {
      const e = retainedEntries[i];
      if (e && e.kind === 'move' && removedContainerIds.has(e.containerId)) {
        retainedEntries[i] = { ...e, containerRemoved: true };
      }
    }
  }

  const movable = retainedEntries.some(isMixedEntryMovable);
  const retryable = movable || retainedEntries.some(isMixedEntryObservable);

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

// ============================================================================
// Site Target Safety Helper (for visual / attr ops on `e\d+`)
// ============================================================================

function checkSiteTargetSafe(el, targetId, doc) {
  const rootCheck = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(el, doc, `Target "${targetId}"`);
  if (!rootCheck.ok) {
    return { ok: false, code: rootCheck.code, message: rootCheck.message };
  }
  let safety;
  try {
    safety = classifyElement(el);
  } catch (err) {
    return {
      ok: false,
      code: 'PROTECTION_CHECK_ERROR',
      message: `safety.js classifyElement() threw on "${targetId}": ${getErrMessage(err)}`,
    };
  }
  if (!isValidSafetyDecision(safety)) {
    return {
      ok: false,
      code: 'PROTECTION_CHECK_ERROR',
      message: `Malformed safety decision on "${targetId}"`,
    };
  }
  if (safety.action === 'skip' || safety.protect !== null) {
    return {
      ok: false,
      code: 'PROTECTED_TARGET',
      message: `Target "${targetId}" is protected or skipped (${safety.protect ?? 'skip'})`,
    };
  }
  return { ok: true };
}

function validateStaticStyleMap(styleMap, label) {
  if (!isStrictPlainObject(styleMap)) {
    return { ok: false, code: 'INVALID_STYLE_MAP', message: `${label} style must be a plain object` };
  }
  const entries = Object.entries(styleMap);
  if (entries.length === 0) {
    return { ok: false, code: 'EMPTY_STYLE_MAP', message: `${label} style must contain at least one property` };
  }
  for (const [prop, value] of entries) {
    if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
      return { ok: false, code: 'DISALLOWED_CSS_PROPERTY', message: `CSS property "${prop}" is not allowed on ${label}` };
    }
    const cssCheck = validateCssValue(prop, value);
    if (!cssCheck.valid) {
      return { ok: false, code: 'INVALID_CSS_VALUE', message: `Invalid CSS value for "${prop}": ${cssCheck.warning}` };
    }
    if (containsImportant(value)) {
      return { ok: false, code: 'IMPORTANT_NOT_ALLOWED', message: `!important is not allowed on ${label} property "${prop}"` };
    }
    if (DEFERRED_SHORTHAND_KEBAB_SET.has(camelToKebab(prop))) {
      return {
        ok: false,
        code: 'DEFERRED_STYLE_SHORTHAND',
        message: `Shorthand property "${prop}" is deferred in mixed-mode execution; use explicit longhands`,
      };
    }
  }
  return { ok: true };
}

// ============================================================================
// Public Coordinator Entry Points
// ============================================================================

/**
 * Execute a validated V2 mixed visual + structural transformation plan in exact
 * DAG order using one chronological composite journal (`schemaVersion: 3`).
 *
 * @param {Object} plan - V2.0 plan.
 * @param {Object} blueprint - Inspector v0.1 blueprint.
 * @param {Object} context
 * @param {Object} context.registry - Active epoch-bound Inspector registry.
 * @param {number} context.expectedEpoch - Monotonic epoch guard.
 * @param {string} [context.expectedHost] - Optional hostname guard.
 * @param {Element} [context.rootElement] - Optional document root element.
 * @param {Document} [context.document] - Optional explicit Document.
 * @param {WeakSet<Element>} context.ownedContainers - Persistent WeakSet ownership store.
 * @param {Object<string, Object<string, string>>} [context.existingAttrsById] - Optional attr lookup for policy.
 * @param {function(Element): CSSStyleDeclaration} [context.getComputedStyle] - Optional style reader override.
 * @param {{ width: number, height: number }} [context.viewport] - Optional viewport override.
 * @returns {Object} MixedExecutionReport
 */
export function applyMixedPlan(plan, blueprint, context) {
  // --- 1. Validate context & ownership store ---------------------------------
  const ctx = STRUCTURAL_TRANSACTION_ADAPTER.validateContext(context);
  if (!ctx.ok) {
    return preflightFailure(ctx.code, ctx.message, undefined, ctx.epoch ?? null);
  }
  const { registry, expectedEpoch, expectedHost, rootElement, ownedContainers, doc } = ctx;

  // --- 2. Blueprint epoch / host validation ----------------------------------
  let bpEpoch;
  let bpHost;
  try {
    bpEpoch = blueprint?.meta?.epoch;
    bpHost = blueprint?.meta?.host;
  } catch (err) {
    return preflightFailure('INVALID_BLUEPRINT', `Failed to read blueprint metadata: ${getErrMessage(err)}`, undefined, expectedEpoch);
  }
  if (!Number.isInteger(bpEpoch)) {
    return preflightFailure('MISSING_BLUEPRINT_EPOCH', 'blueprint.meta.epoch must be an integer matching expectedEpoch', { expectedEpoch, blueprintEpoch: bpEpoch ?? null }, expectedEpoch);
  }
  if (bpEpoch !== expectedEpoch) {
    return preflightFailure('STALE_INSPECTION', `Blueprint epoch mismatch (expected ${expectedEpoch}, blueprint ${bpEpoch})`, { expectedEpoch, blueprintEpoch: bpEpoch }, expectedEpoch);
  }
  if (expectedHost !== undefined && (typeof bpHost !== 'string' || bpHost.length === 0 || bpHost !== expectedHost)) {
    return preflightFailure('HOST_MISMATCH', `Hostname mismatch (expected "${expectedHost}", blueprint "${String(bpHost ?? '')}")`, { expectedHost, blueprintHost: bpHost ?? null }, expectedEpoch);
  }

  // --- 3. Schema + V3 resource limits + DAG + virtual-tree validation --------
  const snap = validateAndSnapshotPlanV2(plan);
  if (!snap.valid || !snap.snapshot) {
    const snapDiagnostics = snap.errorDetails.map((d) => ({
      level: 'error',
      code: d.code,
      message: d.message,
      ...(d.operationId ? { operationId: d.operationId } : {}),
    }));
    return preflightFailure(
      'STRUCTURAL_VALIDATION_FAILED',
      `Mixed plan validation failed with ${snap.errorDetails.length} error(s)`,
      { errorCodes: snap.errorDetails.map((e) => e.code) },
      expectedEpoch,
      snapDiagnostics
    );
  }
  const safePlan = snap.snapshot;

  const limitCheck = validateV3MixedLimits(safePlan);
  if (!limitCheck.valid) {
    return preflightFailure(
      limitCheck.errors[0].code,
      limitCheck.errors[0].message,
      { errorCodes: limitCheck.errors.map((e) => e.code), planBytes: limitCheck.bytes },
      expectedEpoch,
      limitCheck.errors
    );
  }

  const vt = validateVirtualTree(safePlan, blueprint);
  const diagnostics = [
    ...vt.errors.map((e) => ({ ...e, level: 'error' })),
    ...vt.warnings.map((w) => ({ ...w, level: 'warning' })),
  ];
  if (!vt.valid) {
    return preflightFailure(
      'STRUCTURAL_VALIDATION_FAILED',
      `Mixed plan validation failed with ${vt.errors.length} error(s)`,
      { errorCodes: vt.errors.map((e) => e.code) },
      expectedEpoch,
      diagnostics
    );
  }

  const orderedOps = Array.isArray(vt.orderedOperations) ? vt.orderedOperations : [];
  let containerOpCount = 0;
  for (const op of orderedOps) {
    if (!SUPPORTED_MIXED_OP_SET.has(op.op)) {
      return preflightFailure(
        'UNSUPPORTED_MIXED_OPERATION',
        `Operation "${op.operationId}" uses unsupported op "${String(op.op)}"`,
        { operationId: op.operationId, op: op.op },
        expectedEpoch,
        diagnostics
      );
    }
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

  // --- 4. Global config snapshot + mixed preservation policy -----------------
  const globalCheck = STRUCTURAL_TRANSACTION_ADAPTER.readGlobalCssVarsFromSnapshot(vt.globalConfig);
  if (!globalCheck.ok) {
    return preflightFailure(globalCheck.code, globalCheck.message, undefined, expectedEpoch, diagnostics);
  }
  const globalCssVars = globalCheck.vars;
  const globalColorScheme =
    isStrictPlainObject(vt.globalConfig) &&
    HAS_OWN.call(vt.globalConfig, 'colorScheme') &&
    vt.globalConfig.colorScheme !== undefined
      ? vt.globalConfig.colorScheme
      : null;
  const hasGlobalMutations = globalColorScheme !== null || Object.keys(globalCssVars).length > 0;
  if (hasGlobalMutations && !rootElement) {
    return preflightFailure('MISSING_ROOT_ELEMENT', 'A valid rootElement is required for global theme mutations', undefined, expectedEpoch, diagnostics);
  }

  const getTargetMeta = typeof registry.getMeta === 'function' ? (id) => registry.getMeta(id) : undefined;
  const policyOpts = { checkDeferredGlobalVars: false, resolveComposite: true };
  if (getTargetMeta) policyOpts.getTargetMeta = getTargetMeta;
  if (HAS_OWN.call(context, 'existingAttrsById') && isStrictPlainObject(context.existingAttrsById)) {
    policyOpts.existingAttrsById = context.existingAttrsById;
  }

  const policy = validateMixedPlanPolicy(safePlan, blueprint, vt, policyOpts);
  for (const d of policy.diagnostics) {
    if (d.code === 'GLOBAL_THEME_DEFERRED') continue; // Mixed coordinator executes global theme mutations.
    diagnostics.push(d);
  }
  if (!policy.valid) {
    return preflightFailure(
      'PRESERVATION_POLICY_VIOLATION',
      `Mixed-plan preservation policy failed with ${policy.errors.length} error(s)`,
      { errorCodes: policy.errors.map((e) => e.code) },
      expectedEpoch,
      diagnostics
    );
  }

  // --- 5. Static + Live DOM preflight (ZERO mutations) -----------------------
  const declaredContainers = new Map(); // containerId -> op
  const preResolvedSiteAnchors = new Map(); // containerId -> { anchorEl, insertionParent }
  const preResolvedGroups = new Map(); // operationId -> { targetEls, insertionParent, anchorEl, lowered }
  const preResolvedSiteTargets = new Map(); // e\d+ -> Element
  const touchedSiteTargetIds = new Set();

  const runtimeContainers = new Map(); // transaction-local c\d+ -> Element
  const resolveCtx = { registry, runtimeContainers };

  const resolveAndCheckSiteTarget = (tid, opId) => {
    if (preResolvedSiteTargets.has(tid)) {
      return { ok: true, el: preResolvedSiteTargets.get(tid) };
    }
    const r = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(tid, resolveCtx);
    if (!r.ok) {
      return { ok: false, code: r.error.code, message: r.error.message, opId, tid };
    }
    const safe = checkSiteTargetSafe(r.el, tid, doc);
    if (!safe.ok) {
      return { ok: false, code: safe.code, message: safe.message, opId, tid };
    }
    preResolvedSiteTargets.set(tid, r.el);
    return { ok: true, el: r.el };
  };

  for (const op of orderedOps) {
    if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
      if (op.placement !== 'before') {
        return preflightFailure('UNSUPPORTED_PLACEMENT', `Operation "${op.operationId}" uses unsupported placement "${String(op.placement)}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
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
          if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(k) || typeof v !== 'string') {
            return preflightFailure('DISALLOWED_CONTAINER_ATTR', `Container attribute "${k}" is not allowed`, { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
          }
          if (k === 'role') {
            const roleCheck = validateContainerRole(v);
            if (!roleCheck.valid) {
              return preflightFailure('DISALLOWED_CONTAINER_ROLE', roleCheck.error, { operationId: op.operationId }, expectedEpoch, diagnostics);
            }
            if (op.role !== undefined && op.role !== v) {
              return preflightFailure('CONFLICTING_CONTAINER_ROLE', `Conflicting role declarations on "${op.containerId}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
            }
          }
        }
      }
      if (op.style !== undefined) {
        const styleCheck = validateStaticStyleMap(op.style, `container "${op.containerId}"`);
        if (!styleCheck.ok) {
          return preflightFailure(styleCheck.code, styleCheck.message, { operationId: op.operationId, containerId: op.containerId }, expectedEpoch, diagnostics);
        }
      }

      if (op.op === V2_OPERATION_TYPES.GROUP) {
        const lowered = vt.loweredGroups instanceof Map ? vt.loweredGroups.get(op.operationId) : null;
        if (!Array.isArray(lowered) || lowered.length < 2 || lowered[0]?.type !== V2_OPERATION_TYPES.CREATE_CONTAINER) {
          return preflightFailure('INVALID_LOWERED_GROUP', `Group "${op.operationId}" is missing lowered instructions`, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const targetEls = [];
        const seen = new Set();
        for (const tid of op.targets) {
          if (!INSPECTOR_ID_REGEX.test(tid)) {
            return preflightFailure(CONTAINER_ID_REGEX.test(tid) ? 'NESTED_GROUPING_NOT_ALLOWED' : 'INVALID_GROUP_TARGET', `Group target "${tid}" must match /^e\\d+$/`, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          const tRes = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(tid, resolveCtx);
          if (!tRes.ok) {
            return preflightFailure(tRes.error.code, tRes.error.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          const el = tRes.el;
          if (seen.has(el)) {
            return preflightFailure('DUPLICATE_GROUP_TARGET', `Group target "${tid}" duplicates another target`, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          seen.add(el);
          const rootOk = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(el, doc, `Group target "${tid}"`);
          if (!rootOk.ok) {
            return preflightFailure(rootOk.code, rootOk.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          if (ownedContainers.has(el)) {
            return preflightFailure('NESTED_GROUPING_NOT_ALLOWED', `Group target "${tid}" is already an owned container`, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          const prot = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedDescendantLive(el);
          if (prot !== null) {
            return preflightFailure(prot.code, prot.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          const ownedDesc = STRUCTURAL_TRANSACTION_ADAPTER.checkOwnedDescendantSafe(el, ownedContainers);
          if (!ownedDesc.ok || ownedDesc.found) {
            return preflightFailure(!ownedDesc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED', !ownedDesc.ok ? ownedDesc.error : `Group target "${tid}" contains an owned container`, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
          }
          preResolvedSiteTargets.set(tid, el);
          touchedSiteTargetIds.add(tid);
          targetEls.push(el);
        }

        const insertionParent = targetEls[0].parentNode || null;
        if (!STRUCTURAL_TRANSACTION_ADAPTER.isElementNode(insertionParent) || insertionParent.isConnected === false) {
          return preflightFailure('INVALID_INSERTION_PARENT', `Group target "${op.targets[0]}" lacks a connected Element parentNode`, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Group parent of "${op.targets[0]}"`);
        if (!pRoot.ok) {
          return preflightFailure(pRoot.code, pRoot.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
        if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
          return preflightFailure(!ownedAnc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED', !ownedAnc.ok ? ownedAnc.error : `Cannot group inside an existing owned container`, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
        if (protAnc !== null) {
          return preflightFailure(protAnc.code, protAnc.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const contig = STRUCTURAL_TRANSACTION_ADAPTER.checkContiguousGroupSiblings(insertionParent, targetEls);
        if (!contig.ok) {
          return preflightFailure(contig.code, contig.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const disp = STRUCTURAL_TRANSACTION_ADAPTER.checkParentComputedDisplay(insertionParent, doc);
        if (!disp.ok) {
          return preflightFailure(disp.code, disp.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        const cm = STRUCTURAL_TRANSACTION_ADAPTER.checkLiveGroupContentModel(insertionParent, op.tag, op.role, targetEls);
        if (!cm.ok) {
          return preflightFailure(cm.code, cm.message, { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        preResolvedGroups.set(op.operationId, { targetEls, insertionParent, anchorEl: targetEls[0], lowered });
        declaredContainers.set(op.containerId, op);
        continue;
      }

      // createContainer anchor preflight
      if (CONTAINER_ID_REGEX.test(op.anchor)) {
        if (!declaredContainers.has(op.anchor)) {
          return preflightFailure('CONTAINER_NOT_DECLARED', `Anchor container "${op.anchor}" was not declared earlier in DAG order`, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
        }
      } else if (INSPECTOR_ID_REGEX.test(op.anchor)) {
        const aRes = resolveAndCheckSiteTarget(op.anchor, op.operationId);
        if (!aRes.ok) {
          return preflightFailure(aRes.code, aRes.message, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
        }
        const anchorEl = aRes.el;
        const insertionParent = anchorEl.parentNode || null;
        if (!STRUCTURAL_TRANSACTION_ADAPTER.isElementNode(insertionParent) || insertionParent.isConnected === false) {
          return preflightFailure('INVALID_INSERTION_PARENT', `Anchor "${op.anchor}" lacks a connected Element parentNode`, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
        }
        const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
        if (!pRoot.ok) {
          return preflightFailure(pRoot.code, pRoot.message, { operationId: op.operationId, anchor: op.anchor }, expectedEpoch, diagnostics);
        }
        const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
        if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
          return preflightFailure(!ownedAnc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED', !ownedAnc.ok ? ownedAnc.error : `Cannot insert container "${op.containerId}" inside an existing owned container`, { operationId: op.operationId, containerId: op.containerId }, expectedEpoch, diagnostics);
        }
        const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
        if (protAnc !== null) {
          return preflightFailure(protAnc.code, protAnc.message, { operationId: op.operationId, containerId: op.containerId }, expectedEpoch, diagnostics);
        }
        const parentRole = typeof insertionParent.getAttribute === 'function' ? insertionParent.getAttribute('role') : null;
        const liveCm = validateContainerInsertion({
          parentTag: insertionParent.localName,
          parentRole,
          containerTag: op.tag,
          containerRole: op.role,
        });
        if (!liveCm.valid) {
          return preflightFailure(liveCm.errors[0]?.code || 'INVALID_PARENT_CONTENT_MODEL', liveCm.errors[0]?.message || 'Live parent violates HTML content model', { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        preResolvedSiteAnchors.set(op.containerId, { anchorEl, insertionParent });
      } else {
        return preflightFailure('INVALID_ANCHOR', `Invalid anchor "${String(op.anchor)}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
      }

      declaredContainers.set(op.containerId, op);
      continue;
    }

    // Visual / class / attribute operation preflight
    const tid = op.targetId;
    if (CONTAINER_ID_REGEX.test(tid)) {
      if (!declaredContainers.has(tid)) {
        return preflightFailure('CONTAINER_NOT_DECLARED', `Operation "${op.operationId}" targets container "${tid}" before it is declared in DAG order`, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
      }
    } else if (INSPECTOR_ID_REGEX.test(tid)) {
      const sRes = resolveAndCheckSiteTarget(tid, op.operationId);
      if (!sRes.ok) {
        return preflightFailure(sRes.code, sRes.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
      }
      touchedSiteTargetIds.add(tid);
    } else {
      return preflightFailure('INVALID_TARGET_ID', `Operation "${op.operationId}" has invalid targetId "${String(tid)}"`, { operationId: op.operationId }, expectedEpoch, diagnostics);
    }

    if (op.op === V2_OPERATION_TYPES.STYLE) {
      const styleCheck = validateStaticStyleMap(op.set, `operation "${op.operationId}"`);
      if (!styleCheck.ok) {
        return preflightFailure(styleCheck.code, styleCheck.message, { operationId: op.operationId, targetId: tid }, expectedEpoch, diagnostics);
      }
    } else if (op.op === V2_OPERATION_TYPES.SET_ATTR) {
      if (!isStrictPlainObject(op.attrs)) {
        return preflightFailure('INVALID_ATTRS', `Operation "${op.operationId}" attrs must be a plain object`, { operationId: op.operationId }, expectedEpoch, diagnostics);
      }
      const isContainerTarget = CONTAINER_ID_REGEX.test(tid);
      for (const [k, v] of Object.entries(op.attrs)) {
        if (k.trim().toLowerCase() === 'style') {
          return preflightFailure('DISALLOWED_ATTR_NAME', 'Cannot mutate inline style attribute via setAttr', { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
        }
        if (isContainerTarget ? !V2_CONTAINER_ALLOWED_ATTR_SET.has(k) : !ALLOWED_ATTRIBUTES.has(k)) {
          return preflightFailure(isContainerTarget ? 'DISALLOWED_CONTAINER_ATTR' : 'DISALLOWED_ATTRIBUTE', `Attribute "${k}" is not allowed on "${tid}"`, { operationId: op.operationId, attribute: k, targetId: tid }, expectedEpoch, diagnostics);
        }
        if (typeof v !== 'string') {
          return preflightFailure('INVALID_ATTR_VALUE', `Attribute "${k}" must have a string value`, { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
        }
      }
    } else if (op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
      if (!Array.isArray(op.attrs)) {
        return preflightFailure('INVALID_ATTRS', `Operation "${op.operationId}" attrs must be an array`, { operationId: op.operationId }, expectedEpoch, diagnostics);
      }
      const isContainerTarget = CONTAINER_ID_REGEX.test(tid);
      for (const k of op.attrs) {
        if (typeof k !== 'string') {
          return preflightFailure('INVALID_ATTR_NAME', 'Attribute name must be a string', { operationId: op.operationId }, expectedEpoch, diagnostics);
        }
        if (k.trim().toLowerCase() === 'style') {
          return preflightFailure('DISALLOWED_ATTR_NAME', 'Cannot mutate inline style attribute via removeAttr', { operationId: op.operationId, attribute: k }, expectedEpoch, diagnostics);
        }
        if (isContainerTarget ? !V2_CONTAINER_ALLOWED_ATTR_SET.has(k) : !ALLOWED_ATTRIBUTES.has(k)) {
          return preflightFailure(isContainerTarget ? 'DISALLOWED_CONTAINER_ATTR' : 'DISALLOWED_ATTRIBUTE', `Attribute "${k}" is not allowed on "${tid}"`, { operationId: op.operationId, attribute: k, targetId: tid }, expectedEpoch, diagnostics);
        }
      }
    }
  }

  // --- 6. Capture runtime preservation baseline BEFORE first mutation --------
  const baselineSnapshots = new Map(); // e\d+ -> snapshot
  const sortedTouchedIds = [...touchedSiteTargetIds].sort(compareStrings);
  for (const tid of sortedTouchedIds) {
    const el = preResolvedSiteTargets.get(tid);
    baselineSnapshots.set(tid, capturePreservationSnapshot(el, tid, 'target', context, doc));
  }
  const rootBaseline = hasGlobalMutations && rootElement
    ? capturePreservationSnapshot(rootElement, '__root__', 'root', context, doc)
    : null;

  // --- 7. Transactional execution with single chronological journal ----------
  let nextSeq = 1;
  const appendJournal = (entry) => {
    const seq = nextSeq++;
    const stamped = {
      ...entry,
      entryId: typeof entry.entryId === 'string' && entry.entryId.length > 0 ? entry.entryId : `mxe-${seq}`,
      seq,
    };
    journal.push(stamped);
    return stamped;
  };
  const allocateEntryId = () => `mxe-${nextSeq}`;

  const journal = [];
  const results = [];
  const createdContainerIds = [];
  const executedOperationIds = [];
  const succeededOpIds = new Set();
  const verificationFindings = [];

  let createdCount = 0;
  let movedCount = 0;
  let visualCount = 0;
  let globalCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let anyMutated = false;
  let hasUncertain = false;
  let aborted = false;

  // 7a. Plan-level global mutations (no invented operationId, no DAG reordering).
  if (hasGlobalMutations) {
    if (globalColorScheme !== null) {
      const csRes = applyColorSchemePrimitive(rootElement, globalColorScheme, {
        operationId: '',
        entryId: allocateEntryId(),
      });
      if (csRes.journalEntry) appendJournal(csRes.journalEntry);
      if (csRes.changed) { anyMutated = true; globalCount++; }
      if (csRes.uncertain) hasUncertain = true;
      if (!csRes.ok) {
        failedCount++;
        aborted = true;
        results.push({
          operationId: '',
          op: 'global.colorScheme',
          status: 'failed',
          changed: csRes.changed,
          ...(csRes.uncertain ? { outcomeUnverified: true } : {}),
          error: csRes.error,
        });
      }
    }
    if (!aborted) {
      const sortedVarNames = Object.keys(globalCssVars).sort(compareStrings);
      for (const varName of sortedVarNames) {
        const gvRes = applyGlobalVarPrimitive(rootElement, varName, globalCssVars[varName], {
          operationId: '',
          entryId: allocateEntryId(),
        });
        if (gvRes.journalEntry) appendJournal(gvRes.journalEntry);
        if (gvRes.changed) { anyMutated = true; globalCount++; }
        if (gvRes.uncertain) hasUncertain = true;
        if (!gvRes.ok) {
          failedCount++;
          aborted = true;
          results.push({
            operationId: '',
            op: 'global.cssVariables',
            variable: varName,
            status: 'failed',
            changed: gvRes.changed,
            ...(gvRes.uncertain ? { outcomeUnverified: true } : {}),
            error: gvRes.error,
          });
          break;
        }
      }
    }
  }

  // 7b. Execute DAG operations in exact validated `vt.orderedOperations` order.
  for (const op of orderedOps) {
    const graphNode = vt.graphNodes && HAS_OWN.call(vt.graphNodes, op.operationId)
      ? vt.graphNodes[op.operationId]
      : null;
    const deps = graphNode?.dependencies ?? [];
    if (aborted || deps.some((d) => !succeededOpIds.has(d))) {
      skippedCount++;
      results.push({
        operationId: op.operationId,
        ...(op.containerId ? { containerId: op.containerId } : {}),
        ...(op.targetId ? { targetId: op.targetId } : {}),
        op: op.op,
        status: 'skipped',
        changed: false,
        error: {
          code: aborted ? 'TRANSACTION_ABORTED' : 'DEPENDENCY_FAILED',
          message: aborted
            ? `Operation "${op.operationId}" skipped because an earlier operation failed`
            : `Operation "${op.operationId}" skipped because a prerequisite failed`,
        },
      });
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.GROUP) {
      const pre = preResolvedGroups.get(op.operationId);
      const { targetEls, insertionParent, anchorEl, lowered } = pre;
      const createOp = lowered[0];

      let groupPreOk = false;
      let groupPreCode = 'PRECONDITION_CHANGED';
      let groupPreMsg = `Live preconditions changed before executing group "${op.containerId}"`;
      let origPrevEls = [];
      let origNextEls = [];

      try {
        let allOk = insertionParent.isConnected !== false;
        for (const tEl of targetEls) {
          if (!tEl || tEl.isConnected === false || tEl.parentNode !== insertionParent) {
            allOk = false;
            break;
          }
        }
        if (allOk) groupPreOk = true;
      } catch (err) {
        groupPreOk = false;
        groupPreMsg = `Failed to inspect live group targets before "${op.containerId}": ${getErrMessage(err)}`;
      }
      if (groupPreOk) {
        const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Group parent of "${op.targets[0]}"`);
        if (!pRoot.ok) { groupPreOk = false; groupPreCode = pRoot.code; groupPreMsg = pRoot.message; }
      }
      if (groupPreOk) {
        for (let i = 0; i < targetEls.length; i++) {
          const tEl = targetEls[i];
          const tRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(tEl, doc, `Group target "${op.targets[i]}"`);
          if (!tRoot.ok) { groupPreOk = false; groupPreCode = tRoot.code; groupPreMsg = tRoot.message; break; }
          if (ownedContainers.has(tEl)) { groupPreOk = false; groupPreCode = 'NESTED_GROUPING_NOT_ALLOWED'; groupPreMsg = `Target "${op.targets[i]}" became owned`; break; }
          const tProt = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedDescendantLive(tEl);
          if (tProt !== null) { groupPreOk = false; groupPreCode = tProt.code; groupPreMsg = tProt.message; break; }
          const tOwnedDesc = STRUCTURAL_TRANSACTION_ADAPTER.checkOwnedDescendantSafe(tEl, ownedContainers);
          if (!tOwnedDesc.ok || tOwnedDesc.found) { groupPreOk = false; groupPreCode = !tOwnedDesc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED'; groupPreMsg = !tOwnedDesc.ok ? tOwnedDesc.error : `Target "${op.targets[i]}" contains an owned container`; break; }
        }
      }
      if (groupPreOk) {
        const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
        if (!ownedAnc.ok || ownedAnc.ancestor !== null) { groupPreOk = false; groupPreCode = !ownedAnc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED'; groupPreMsg = !ownedAnc.ok ? ownedAnc.error : `Group parent became owned`; }
      }
      if (groupPreOk) {
        const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
        if (protAnc !== null) { groupPreOk = false; groupPreCode = protAnc.code; groupPreMsg = protAnc.message; }
      }
      if (groupPreOk) {
        const contig = STRUCTURAL_TRANSACTION_ADAPTER.checkContiguousGroupSiblings(insertionParent, targetEls);
        if (!contig.ok) { groupPreOk = false; groupPreCode = contig.code; groupPreMsg = contig.message; }
      }
      if (groupPreOk) {
        const disp = STRUCTURAL_TRANSACTION_ADAPTER.checkParentComputedDisplay(insertionParent, doc);
        if (!disp.ok) { groupPreOk = false; groupPreCode = disp.code; groupPreMsg = disp.message; }
      }
      if (groupPreOk) {
        const cm = STRUCTURAL_TRANSACTION_ADAPTER.checkLiveGroupContentModel(insertionParent, op.tag, op.role, targetEls);
        if (!cm.ok) { groupPreOk = false; groupPreCode = cm.code; groupPreMsg = cm.message; }
      }
      if (groupPreOk) {
        try {
          origPrevEls = targetEls.map((el) => el.previousSibling || null);
          origNextEls = targetEls.map((el) => el.nextSibling || null);
        } catch (err) {
          groupPreOk = false;
          groupPreCode = 'PRECONDITION_CHANGED';
          groupPreMsg = `Failed to snapshot original sibling links: ${getErrMessage(err)}`;
        }
      }

      if (!groupPreOk) {
        failedCount++;
        aborted = true;
        results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: { code: groupPreCode, message: groupPreMsg } });
        continue;
      }

      const createRes = STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep({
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
      if (createRes.journalEntry) appendJournal(createRes.journalEntry);
      if (createRes.finding) verificationFindings.push(createRes.finding);
      if (!createRes.ok) {
        failedCount++;
        aborted = true;
        results.push({ ...createRes.result, operationId: op.operationId, op: op.op });
        continue;
      }

      const wrapper = createRes.wrapper;
      runtimeContainers.set(op.containerId, wrapper);
      createdContainerIds.push(op.containerId);
      createdCount++;

      let groupMoveFailed = false;
      let groupMovedHere = 0;
      let groupFailureResult = null;
      for (let i = 0; i < targetEls.length; i++) {
        const moveOp = lowered[i + 1];
        const moveRes = STRUCTURAL_TRANSACTION_ADAPTER.executeMoveStep({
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
        if (moveRes.journalEntry) appendJournal(moveRes.journalEntry);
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
        executedOperationIds.push(op.operationId);
        results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'applied', changed: true, movedCount: groupMovedHere });
      }
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER) {
      let anchorEl = null;
      let insertionParent = null;
      if (CONTAINER_ID_REGEX.test(op.anchor)) {
        const cAnchor = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(op.anchor, resolveCtx);
        if (!cAnchor.ok) {
          failedCount++; aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: cAnchor.error });
          continue;
        }
        anchorEl = cAnchor.el;
        try {
          insertionParent = anchorEl.parentNode || null;
        } catch (err) {
          failedCount++; aborted = true;
          results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: { code: 'PRECONDITION_CHANGED', message: getErrMessage(err) } });
          continue;
        }
      } else {
        const pre = preResolvedSiteAnchors.get(op.containerId);
        anchorEl = pre?.anchorEl || null;
        insertionParent = pre?.insertionParent || null;
      }

      let anchorOk = false;
      try {
        anchorOk = Boolean(
          anchorEl &&
          anchorEl.isConnected !== false &&
          STRUCTURAL_TRANSACTION_ADAPTER.isElementNode(insertionParent) &&
          insertionParent.isConnected !== false &&
          anchorEl.parentNode === insertionParent
        );
      } catch (_) {
        anchorOk = false;
      }
      if (!anchorOk) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: { code: 'PRECONDITION_CHANGED', message: `Live anchor "${op.anchor}" shifted before insertion` } });
        continue;
      }
      const aRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(anchorEl, doc, `Anchor "${op.anchor}"`);
      const pRoot = STRUCTURAL_TRANSACTION_ADAPTER.checkLightDomRoot(insertionParent, doc, `Insertion parent of "${op.anchor}"`);
      if (!aRoot.ok || !pRoot.ok) {
        const bad = !aRoot.ok ? aRoot : pRoot;
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: { code: bad.code, message: bad.message } });
        continue;
      }
      const ownedAnc = STRUCTURAL_TRANSACTION_ADAPTER.findOwnedAncestorSafe(insertionParent, ownedContainers);
      if (!ownedAnc.ok || ownedAnc.ancestor !== null) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: { code: !ownedAnc.ok ? 'OWNERSHIP_CHECK_ERROR' : 'MAX_ADDED_DEPTH_EXCEEDED', message: !ownedAnc.ok ? ownedAnc.error : `Insertion parent became owned` } });
        continue;
      }
      const protAnc = STRUCTURAL_TRANSACTION_ADAPTER.findProtectedAncestor(insertionParent);
      if (protAnc !== null) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, containerId: op.containerId, op: op.op, status: 'failed', changed: false, error: { code: protAnc.code, message: protAnc.message } });
        continue;
      }

      const createRes = STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep({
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
      if (createRes.journalEntry) appendJournal(createRes.journalEntry);
      if (createRes.finding) verificationFindings.push(createRes.finding);
      results.push(createRes.result);
      if (!createRes.ok) {
        failedCount++; aborted = true;
        continue;
      }
      runtimeContainers.set(op.containerId, createRes.wrapper);
      succeededOpIds.add(op.operationId);
      executedOperationIds.push(op.operationId);
      createdContainerIds.push(op.containerId);
      createdCount++;
      continue;
    }

    // Visual / class / attribute operations (resolve e via registry, c via runtimeContainers).
    const tRes = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget(op.targetId, resolveCtx);
    if (!tRes.ok) {
      failedCount++; aborted = true;
      results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: false, error: tRes.error });
      continue;
    }
    const { el, targetKind } = tRes;
    if (targetKind === 'site') {
      const safe = checkSiteTargetSafe(el, op.targetId, doc);
      if (!safe.ok) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: false, error: { code: safe.code, message: safe.message } });
        continue;
      }
    } else if (!ownedContainers.has(el)) {
      failedCount++; aborted = true;
      results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: false, error: { code: 'UNOWNED_CONTAINER', message: `Container "${op.targetId}" is not registered in ownedContainers` } });
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.STYLE) {
      const sRes = applyStyleSetPrimitive(el, op.targetId, targetKind, op.set, {
        operationId: op.operationId,
        entryId: allocateEntryId(),
      });
      for (const je of sRes.journalEntries) {
        appendJournal({ ...je, entryId: allocateEntryId() });
      }
      if (sRes.changed) { anyMutated = true; visualCount++; }
      if (sRes.uncertain) hasUncertain = true;
      if (!sRes.ok) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: sRes.changed, ...(sRes.uncertain ? { outcomeUnverified: true } : {}), error: sRes.error });
        continue;
      }
      succeededOpIds.add(op.operationId);
      executedOperationIds.push(op.operationId);
      results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: sRes.status, changed: sRes.changed });
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.ADD_CLASS || op.op === V2_OPERATION_TYPES.REMOVE_CLASS) {
      const action = op.op === V2_OPERATION_TYPES.ADD_CLASS ? 'add' : 'remove';
      const classList = typeof op.class === 'string'
        ? [op.class]
        : (Array.isArray(op.classes) ? op.classes : null);
      if (!classList) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: false, error: { code: 'INVALID_CLASS_NAME', message: `Operation "${op.operationId}" is missing a valid class name` } });
        continue;
      }
      let opChanged = false;
      let opFailed = false;
      let opUncertain = false;
      let opError = null;
      for (const cls of classList) {
        const cRes = applyClassPrimitive(el, op.targetId, targetKind, action, cls, {
          operationId: op.operationId,
          entryId: allocateEntryId(),
        });
        if (cRes.journalEntry) appendJournal(cRes.journalEntry);
        if (cRes.changed) { anyMutated = true; opChanged = true; visualCount++; }
        if (cRes.uncertain) { hasUncertain = true; opUncertain = true; }
        if (!cRes.ok) { opFailed = true; opError = cRes.error; break; }
      }
      if (opFailed) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: opChanged, ...(opUncertain ? { outcomeUnverified: true } : {}), error: opError });
        continue;
      }
      succeededOpIds.add(op.operationId);
      executedOperationIds.push(op.operationId);
      results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: opChanged ? 'applied' : 'noop', changed: opChanged });
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.SET_ATTR || op.op === V2_OPERATION_TYPES.REMOVE_ATTR) {
      const isSet = op.op === V2_OPERATION_TYPES.SET_ATTR;
      const items = isSet ? Object.entries(op.attrs) : op.attrs.map((k) => [k, undefined]);
      let opChanged = false;
      let opFailed = false;
      let opUncertain = false;
      let opError = null;
      for (const [name, val] of items) {
        const aRes = applyAttrPrimitive(el, op.targetId, targetKind, isSet ? 'set' : 'remove', name, val, {
          operationId: op.operationId,
          entryId: allocateEntryId(),
        });
        if (aRes.journalEntry) appendJournal(aRes.journalEntry);
        if (aRes.changed) { anyMutated = true; opChanged = true; visualCount++; }
        if (aRes.uncertain) { hasUncertain = true; opUncertain = true; }
        if (!aRes.ok) { opFailed = true; opError = aRes.error; break; }
      }
      if (opFailed) {
        failedCount++; aborted = true;
        results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: 'failed', changed: opChanged, ...(opUncertain ? { outcomeUnverified: true } : {}), error: opError });
        continue;
      }
      succeededOpIds.add(op.operationId);
      executedOperationIds.push(op.operationId);
      results.push({ operationId: op.operationId, targetId: op.targetId, op: op.op, status: opChanged ? 'applied' : 'noop', changed: opChanged });
    }
  }

  // --- 8. Runtime preservation verification (only when ops succeeded) --------
  let checkedCount = 0;
  let hasConfirmedRegression = false;
  if (failedCount === 0 && anyMutated) {
    for (const tid of sortedTouchedIds) {
      const before = baselineSnapshots.get(tid);
      const el = preResolvedSiteTargets.get(tid);
      const after = capturePreservationSnapshot(el, tid, 'target', context, doc);
      checkedCount++;
      const f = compareBaselineSnapshot(before, after);
      for (const item of f) {
        verificationFindings.push(item);
        if (item.severity === 'confirmed') hasConfirmedRegression = true;
      }
    }
    if (rootBaseline) {
      const rootAfter = capturePreservationSnapshot(rootElement, '__root__', 'root', context, doc);
      checkedCount++;
      const f = compareBaselineSnapshot(rootBaseline, rootAfter);
      for (const item of f) {
        verificationFindings.push(item);
        if (item.severity === 'confirmed') hasConfirmedRegression = true;
      }
    }
    for (const cId of createdContainerIds) {
      const cEl = runtimeContainers.get(cId);
      const cAfter = capturePreservationSnapshot(cEl, cId, 'container', context, doc);
      checkedCount++;
      const f = verifyCreatedContainerLive(cId, cAfter);
      for (const item of f) {
        verificationFindings.push(item);
        if (item.severity === 'confirmed') hasConfirmedRegression = true;
      }
    }
  }

  // --- 9. Automatic strict reverse-order rollback on failure or regression ---
  const shouldRollback = (failedCount > 0 || hasConfirmedRegression) && journal.length > 0;
  let rollbacks = [];
  let remainingJournal = journal;
  let resolvedSummary = [];
  let rollbackStatus = 'skipped';
  let residualMovable = journal.some(isMixedEntryMovable);
  let residualRetryable = residualMovable || journal.some(isMixedEntryObservable);
  const nowTs = Date.now();

  if (shouldRollback) {
    const rb = unwindMixedJournalReverse(journal, ownedContainers, 'rollback', doc);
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

  const undoRecord = remainingJournal.length > 0
    ? {
        schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
        epoch: expectedEpoch,
        createdAt: nowTs,
        lastAttemptAt: nowTs,
        attemptCount: shouldRollback ? 1 : 0,
        movable: residualMovable,
        retryable: residualRetryable,
        journal: remainingJournal,
        resolvedSummary,
      }
    : null;

  const unverifiableCount = verificationFindings.filter((f) => f.severity === 'unverifiable').length;
  let verificationStatus;
  if (hasUncertain) {
    verificationStatus = 'unverifiable';
  } else if (shouldRollback) {
    verificationStatus = rollbackStatus;
  } else if (unverifiableCount > 0) {
    verificationStatus = 'unverifiable';
  } else if (anyMutated) {
    verificationStatus = 'passed';
  } else {
    verificationStatus = 'skipped';
  }

  const success = failedCount === 0 && !hasConfirmedRegression;
  let status;
  if (success) {
    status = anyMutated ? 'applied' : 'noop';
  } else if (rollbackStatus === 'rolled-back' && remainingJournal.length === 0) {
    status = 'rolled-back';
  } else if (remainingJournal.length > 0 && anyMutated) {
    status = 'partial';
  } else {
    status = 'failed';
  }

  return {
    schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
    success,
    phase: 'execution',
    status,
    epoch: expectedEpoch,
    createdCount,
    movedCount,
    visualCount,
    globalCount,
    failedCount,
    skippedCount,
    createdContainerIds: success ? createdContainerIds : [],
    executedOperationIds,
    results,
    diagnostics,
    requiresRuntimeVerification: hasUncertain || unverifiableCount > 0 || vt.requiresLivePreflight,
    verification: {
      status: verificationStatus,
      checkedCount,
      unverifiableCount,
      findings: verificationFindings,
      rollbacks,
    },
    ...(hasConfirmedRegression && failedCount === 0
      ? {
          error: {
            code: 'RUNTIME_PRESERVATION_VIOLATION',
            message: 'Runtime preservation verification detected a newly introduced regression; rolled back transaction',
          },
        }
      : {}),
    undoRecord,
  };
}

/**
 * Undo a `schemaVersion: 3` composite mixed undoRecord in strict reverse
 * chronological journal order, returning a residual undoRecord whenever any
 * entry remains unresolved.
 *
 * @param {Object} undoRecord
 * @param {Object} context
 * @param {WeakSet<Element>} context.ownedContainers
 * @param {Document} [context.document]
 * @returns {Object} MixedUndoReport
 */
export function undoMixedTransformation(undoRecord, context) {
  let ownedContainers;
  let explicitDoc = null;
  try {
    if (!isStrictPlainObject(context) || !(context.ownedContainers instanceof WeakSet)) {
      return {
        schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
        success: false,
        status: 'failed',
        epoch: Number.isInteger(undoRecord?.epoch) ? undoRecord.epoch : null,
        restoredCount: 0,
        alreadyRestoredCount: 0,
        conflictCount: 0,
        failedCount: 1,
        movable: false,
        retryable: false,
        results: [{ kind: 'record', status: 'failed', verified: false, error: { code: 'MISSING_OWNERSHIP_STORE', message: 'A valid WeakSet (`ownedContainers`) is required for mixed undo' } }],
        resolvedSummary: [],
        undoRecord: null,
      };
    }
    ownedContainers = context.ownedContainers;
    explicitDoc = HAS_OWN.call(context, 'document') ? (context.document ?? null) : null;
  } catch (err) {
    return {
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      success: false,
      status: 'failed',
      epoch: null,
      restoredCount: 0,
      alreadyRestoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      movable: false,
      retryable: false,
      results: [{ kind: 'record', status: 'failed', verified: false, error: { code: 'INVALID_CONTEXT', message: getErrMessage(err) } }],
      resolvedSummary: [],
      undoRecord: null,
    };
  }

  if (
    !isStrictPlainObject(undoRecord) ||
    undoRecord.schemaVersion !== MIXED_UNDO_SCHEMA_VERSION ||
    !Number.isInteger(undoRecord.epoch) ||
    !Array.isArray(undoRecord.journal)
  ) {
    return {
      schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
      success: false,
      status: 'failed',
      epoch: null,
      restoredCount: 0,
      alreadyRestoredCount: 0,
      conflictCount: 0,
      failedCount: 1,
      movable: false,
      retryable: false,
      results: [{ kind: 'record', status: 'failed', verified: false, error: { code: 'INVALID_UNDO_RECORD', message: 'Mixed UndoRecord is invalid or has unsupported schemaVersion' } }],
      resolvedSummary: [],
      undoRecord: null,
    };
  }

  const uw = unwindMixedJournalReverse(undoRecord.journal, ownedContainers, 'undo', explicitDoc);
  const priorSummary = Array.isArray(undoRecord.resolvedSummary) ? undoRecord.resolvedSummary : [];
  const resolvedSummary = [...priorSummary, ...uw.newlyResolved];
  const totalResolved = uw.restoredCount + uw.alreadyRestoredCount;

  let status;
  if (uw.failedCount === 0 && uw.conflictCount === 0) {
    status = totalResolved > 0 ? 'restored' : 'noop';
  } else if (totalResolved > 0) {
    status = 'partial';
  } else if (uw.conflictCount > 0 && uw.failedCount === 0) {
    status = 'conflict';
  } else {
    status = 'failed';
  }

  const residualRecord = uw.retainedEntries.length > 0
    ? {
        schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
        epoch: undoRecord.epoch,
        createdAt: Number.isFinite(undoRecord.createdAt) ? undoRecord.createdAt : Date.now(),
        lastAttemptAt: Date.now(),
        attemptCount: (Number.isInteger(undoRecord.attemptCount) ? undoRecord.attemptCount : 0) + 1,
        movable: uw.movable,
        retryable: uw.retryable,
        journal: uw.retainedEntries,
        resolvedSummary,
      }
    : null;

  return {
    schemaVersion: MIXED_UNDO_SCHEMA_VERSION,
    success: uw.failedCount === 0 && uw.conflictCount === 0,
    status,
    epoch: undoRecord.epoch,
    restoredCount: uw.restoredCount,
    alreadyRestoredCount: uw.alreadyRestoredCount,
    conflictCount: uw.conflictCount,
    failedCount: uw.failedCount,
    movable: uw.movable,
    retryable: uw.retryable,
    results: uw.results,
    resolvedSummary,
    undoRecord: residualRecord,
  };
}

/**
 * Enforce strict LIFO undo semantics across a shared undo stack holding
 * V1, V2 (`schemaVersion: 2`), and V3 (`schemaVersion: 3`) undo records.
 *
 * An unresolved top record (including a residual V3 record) is replaced in
 * place and NEVER popped, guaranteeing older transactions cannot be undone first.
 *
 * @param {Array<Object>} undoStack
 * @param {Object} context
 * @param {WeakSet<Element>} context.ownedContainers
 * @param {Document} [context.document]
 * @param {function(Object): Object} [context.undoV2] - Defaults to structural engine undo if provided.
 * @param {function(Object): Object} [context.undoV1] - Handler for V1 undo records.
 * @returns {Object}
 */
export function undoSharedTopRecord(undoStack, context = {}) {
  if (!Array.isArray(undoStack) || undoStack.length === 0) {
    return {
      success: false,
      status: 'empty',
      remainingDepth: Array.isArray(undoStack) ? undoStack.length : 0,
      error: { code: 'NOTHING_TO_UNDO', message: 'Undo stack is empty' },
    };
  }

  const top = undoStack[undoStack.length - 1];
  const version = top && typeof top === 'object' ? top.schemaVersion : null;

  if (version === MIXED_UNDO_SCHEMA_VERSION) {
    const res = undoMixedTransformation(top, context);
    if (res.undoRecord) {
      undoStack[undoStack.length - 1] = res.undoRecord;
    } else if (res.success) {
      undoStack.pop();
    }
    return { ...res, remainingDepth: undoStack.length };
  }

  if (version === 2) {
    if (typeof context.undoV2 !== 'function') {
      return {
        success: false,
        status: 'failed',
        remainingDepth: undoStack.length,
        error: { code: 'MISSING_V2_UNDO', message: 'context.undoV2 is required to undo a V2 record' },
      };
    }
    const res = context.undoV2(top);
    if (res && res.undoRecord) {
      undoStack[undoStack.length - 1] = res.undoRecord;
    } else if (res && res.success) {
      undoStack.pop();
    }
    return { ...res, remainingDepth: undoStack.length };
  }

  if (typeof context.undoV1 !== 'function') {
    return {
      success: false,
      status: 'failed',
      remainingDepth: undoStack.length,
      error: { code: 'MISSING_V1_UNDO', message: 'context.undoV1 is required to undo a V1 record' },
    };
  }
  const res = context.undoV1(top);
  if (res && res.success && !res.undoRecord) {
    undoStack.pop();
  }
  return { ...res, remainingDepth: undoStack.length };
}
