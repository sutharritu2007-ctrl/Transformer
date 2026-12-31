/**
 * dom-mutation-primitives.js
 *
 * Stage P3.2 + P3.3a: Additive, standalone, property-level DOM mutation and
 * restoration primitives, strict pre-dereference journal validation, and
 * dynamic CSSOM shorthand/longhand `visualStyleBundle` journaling.
 *
 * Design guarantees:
 * - Zero dependencies on V1 `entryByElement`, `appliedCount`/`noopCount`,
 *   whole-plan engines, popup, content scripts, or Chrome APIs.
 * - Imports `ALLOWED_STYLE_PROPERTIES` from `transform-plan.js` as the single
 *   source of truth (never broadens the allowlist).
 * - Uses property-level journal entries (`visualStyleProp`, `globalVar`,
 *   `colorScheme`) and dynamic diff bundles (`visualStyleBundle`) so unrelated
 *   external inline style edits are preserved.
 * - Validates every journal entry completely BEFORE WeakRef dereferencing,
 *   connectivity checks, or DOM mutation.
 * - Uses WeakRefs for all retained DOM references (no strong Element refs,
 *   no full-subtree or full-style-attribute snapshots).
 * - Preserves permanent `uncertain: true` semantics on ambiguous or unreadable
 *   mutation outcomes; restore refuses unsafe overwrites when uncertain.
 * - Distinguishes absent attributes/properties (`existed: false, value: '', priority: ''`)
 *   from present values.
 * - Explicitly defers multi-list shorthands `transition` and `animation`.
 */

import { ALLOWED_STYLE_PROPERTIES } from './transform-plan.js';

const INSPECTOR_ID_REGEX = /^e\d+$/;
const CONTAINER_ID_REGEX = /^c\d+$/;
const CSS_VAR_NAME_REGEX = /^--[^\s:;{}]+$/;
const ALLOWED_COLOR_SCHEMES = new Set(['light', 'dark', 'light dark', 'auto']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HAS_OWN = Object.prototype.hasOwnProperty;

const KNOWN_JOURNAL_KINDS = new Set([
  'visualStyleProp',
  'visualStyleBundle',
  'visualClass',
  'visualAttr',
  'globalVar',
  'colorScheme',
]);

/**
 * Shorthand properties permitted in `ALLOWED_STYLE_PROPERTIES` and supported
 * by dynamic declaration-diff `visualStyleBundle` journaling.
 */
export const SUPPORTED_SHORTHAND_PROPERTIES = Object.freeze([
  'margin',
  'padding',
  'border',
  'borderWidth',
  'borderStyle',
  'borderColor',
  'borderTop',
  'borderRight',
  'borderBottom',
  'borderLeft',
  'borderRadius',
  'outline',
  'overflow',
  'gap',
  'flex',
  'flexFlow',
  'placeItems',
  'placeContent',
  'placeSelf',
  'gridColumn',
  'gridRow',
  'gridArea',
  'listStyle',
  'background',
  'scrollPadding',
  'scrollMargin',
]);

/**
 * Shorthand properties present in V1 `ALLOWED_STYLE_PROPERTIES` that are
 * explicitly deferred in mixed-mode shorthand journaling (multi-list sub-property
 * expansion requires browser-verified handling before activation).
 */
export const DEFERRED_SHORTHAND_PROPERTIES = Object.freeze([
  'transition',
  'animation',
]);

/**
 * Explicit narrow mapping from allowlisted CSS properties to any overlapping
 * supported shorthand(s) whose unenumerated pending-substitution `var()` value
 * can be invalidated when the property is written.
 *
 * Covers both:
 * - narrower child -> parent shorthand (e.g. `border-top` -> `border`, `border-color`/`style`/`width`)
 * - parent/sibling shorthand -> pending child shorthand (e.g. `border` -> `border-top`, `border-color` -> `border-top`, `grid-area` -> `grid-column`/`grid-row`)
 */
const OVERLAPPING_PENDING_SHORTHANDS = Object.freeze({
  'background-color': Object.freeze(['background']),
  'background-image': Object.freeze(['background']),
  'background-size': Object.freeze(['background']),
  'background-position': Object.freeze(['background']),
  'background-repeat': Object.freeze(['background']),
  'background-attachment': Object.freeze(['background']),
  'background-origin': Object.freeze(['background']),
  'background-clip': Object.freeze(['background']),
  'margin-top': Object.freeze(['margin']),
  'margin-right': Object.freeze(['margin']),
  'margin-bottom': Object.freeze(['margin']),
  'margin-left': Object.freeze(['margin']),
  'padding-top': Object.freeze(['padding']),
  'padding-right': Object.freeze(['padding']),
  'padding-bottom': Object.freeze(['padding']),
  'padding-left': Object.freeze(['padding']),
  'flex-direction': Object.freeze(['flex-flow']),
  'flex-wrap': Object.freeze(['flex-flow']),
  'row-gap': Object.freeze(['gap']),
  'column-gap': Object.freeze(['gap']),
  'flex-grow': Object.freeze(['flex']),
  'flex-shrink': Object.freeze(['flex']),
  'flex-basis': Object.freeze(['flex']),
  'grid-column': Object.freeze(['grid-area']),
  'grid-row': Object.freeze(['grid-area']),
  'grid-area': Object.freeze(['grid-column', 'grid-row']),
  'align-items': Object.freeze(['place-items']),
  'align-content': Object.freeze(['place-content']),
  'justify-content': Object.freeze(['place-content']),
  'align-self': Object.freeze(['place-self']),
  'overflow-x': Object.freeze(['overflow']),
  'overflow-y': Object.freeze(['overflow']),
  border: Object.freeze(['border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left']),
  'border-width': Object.freeze(['border', 'border-top', 'border-right', 'border-bottom', 'border-left']),
  'border-style': Object.freeze(['border', 'border-top', 'border-right', 'border-bottom', 'border-left']),
  'border-color': Object.freeze(['border', 'border-top', 'border-right', 'border-bottom', 'border-left']),
  'border-top': Object.freeze(['border', 'border-color', 'border-style', 'border-width']),
  'border-right': Object.freeze(['border', 'border-color', 'border-style', 'border-width']),
  'border-bottom': Object.freeze(['border', 'border-color', 'border-style', 'border-width']),
  'border-left': Object.freeze(['border', 'border-color', 'border-style', 'border-width']),
  'border-top-left-radius': Object.freeze(['border-radius']),
  'border-top-right-radius': Object.freeze(['border-radius']),
  'border-bottom-left-radius': Object.freeze(['border-radius']),
  'border-bottom-right-radius': Object.freeze(['border-radius']),
  'outline-width': Object.freeze(['outline']),
  'outline-style': Object.freeze(['outline']),
  'outline-color': Object.freeze(['outline']),
  'list-style-type': Object.freeze(['list-style']),
  'list-style-position': Object.freeze(['list-style']),
  'list-style-image': Object.freeze(['list-style']),
});

function appendInvalidatedOverlappingShorthands(diff, beforeOverlaps, el, readSnapshot = readStylePropertySnapshot) {
  if (!beforeOverlaps) return;
  let added = false;
  for (const [overlapName, overlapBefore] of beforeOverlaps) {
    const overlapAfter = readSnapshot(el, overlapName);
    if (
      !diff.some((d) => d.name === overlapName) &&
      !stylePropertySnapshotsEqual(overlapBefore, overlapAfter)
    ) {
      diff.push({
        name: overlapName,
        original: { existed: overlapBefore.existed, value: overlapBefore.value, priority: overlapBefore.priority },
        applied: { existed: overlapAfter.existed, value: overlapAfter.value, priority: overlapAfter.priority },
        uncertain: false,
      });
      added = true;
    }
  }
  if (added) {
    diff.sort((a, b) => compareNames(a.name, b.name));
  }
}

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

function containsImportant(rawValue) {
  return typeof rawValue === 'string' && /!\s*important\b/i.test(rawValue);
}

function containsVarCall(rawValue) {
  return typeof rawValue === 'string' && /\bvar\s*\(/i.test(rawValue);
}

function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isValidStyleElement(el) {
  return (
    typeof el === 'object' &&
    el !== null &&
    typeof el.style === 'object' &&
    el.style !== null &&
    typeof el.style.getPropertyValue === 'function' &&
    typeof el.style.getPropertyPriority === 'function' &&
    typeof el.style.setProperty === 'function' &&
    typeof el.style.removeProperty === 'function' &&
    typeof el.hasAttribute === 'function' &&
    typeof el.getAttribute === 'function' &&
    typeof el.removeAttribute === 'function'
  );
}

function isValidClassElement(el) {
  return (
    typeof el === 'object' &&
    el !== null &&
    typeof el.classList === 'object' &&
    el.classList !== null &&
    typeof el.classList.contains === 'function' &&
    typeof el.classList.add === 'function' &&
    typeof el.classList.remove === 'function'
  );
}

function isValidAttrElement(el) {
  return (
    typeof el === 'object' &&
    el !== null &&
    typeof el.hasAttribute === 'function' &&
    typeof el.getAttribute === 'function' &&
    typeof el.setAttribute === 'function' &&
    typeof el.removeAttribute === 'function'
  );
}

function checkElementConnected(el) {
  try {
    if (el.isConnected === false) {
      return { ok: false, code: 'TARGET_DISCONNECTED', message: 'Target element is disconnected from the document' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, code: 'DOM_READ_ERROR', message: `Failed to read target connectivity: ${getErrMessage(err)}` };
  }
}

function isValidWeakRef(ref) {
  return typeof ref === 'object' && ref !== null && typeof ref.deref === 'function';
}

function getOptionalCallerString(options, key) {
  if (isStrictPlainObject(options) && HAS_OWN.call(options, key) && typeof options[key] === 'string') {
    return options[key];
  }
  return undefined;
}

function getOperationId(options) {
  return getOptionalCallerString(options, 'operationId') ?? '';
}

function attachOptionalEntryId(entry, options) {
  const entryId = getOptionalCallerString(options, 'entryId');
  if (entryId !== undefined && entryId.length > 0) {
    entry.entryId = entryId;
  }
  return entry;
}

function makeWeakRef(el) {
  return new WeakRef(el);
}

/**
 * Remove an originally absent inline `style` attribute ONLY when its remaining
 * serialized text is actually empty or whitespace-only. Never wipes unparsed or
 * externally added declarations.
 */
function cleanupEmptyStyleAttrIfAdded(el, hadStyleAttr) {
  if (hadStyleAttr) return;
  try {
    const remaining = el.getAttribute('style');
    if (typeof remaining === 'string' && remaining.trim() === '') {
      el.removeAttribute('style');
    }
  } catch (_) {
    // Non-fatal: individual property restoration already succeeded.
  }
}

/**
 * Remove an originally absent `class` attribute ONLY when its remaining value
 * is empty or whitespace-only. Never removes an originally present attribute
 * or one containing externally added class tokens.
 */
function cleanupEmptyClassAttrIfAdded(el, hadClassAttr) {
  if (hadClassAttr !== false) return { ok: true, removed: false };
  if (typeof el.getAttribute !== 'function' || typeof el.removeAttribute !== 'function') {
    return {
      ok: false,
      uncertain: true,
      error: {
        code: 'CLASS_ATTR_CLEANUP_FAILED',
        message: 'Target element lacks getAttribute/removeAttribute to clean up added empty class attribute',
      },
    };
  }
  try {
    const remaining = el.getAttribute('class');
    if (typeof remaining === 'string' && remaining.trim() === '') {
      el.removeAttribute('class');
      if (typeof el.hasAttribute === 'function' && el.hasAttribute('class')) {
        return {
          ok: false,
          uncertain: true,
          error: {
            code: 'CLASS_ATTR_CLEANUP_FAILED',
            message: 'Empty class attribute remained present after removeAttribute("class")',
          },
        };
      }
      return { ok: true, removed: true };
    }
    return { ok: true, removed: false };
  } catch (err) {
    return {
      ok: false,
      uncertain: true,
      error: {
        code: 'CLASS_ATTR_CLEANUP_FAILED',
        message: `Failed to clean up added empty class attribute: ${getErrMessage(err)}`,
      },
    };
  }
}

// ============================================================================
// Pure Snapshot & Naming Helpers
// ============================================================================

/**
 * Convert camelCase CSS property name to kebab-case (preserving `--*` and
 * adding leading `-` for vendor-prefixed `webkit*`, `moz*`, and `ms*` names,
 * matching V1 `transform-engine.js`).
 * @param {string} prop
 * @returns {string}
 */
export function camelToKebab(prop) {
  if (typeof prop !== 'string') return '';
  if (prop.startsWith('--')) return prop;
  const converted = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  if (prop.startsWith('webkit') || prop.startsWith('moz') || prop.startsWith('ms')) {
    return `-${converted}`;
  }
  return converted;
}

const SUPPORTED_SHORTHAND_KEBAB_SET = new Set(SUPPORTED_SHORTHAND_PROPERTIES.map(camelToKebab));
const DEFERRED_SHORTHAND_KEBAB_SET = new Set(DEFERRED_SHORTHAND_PROPERTIES.map(camelToKebab));

/**
 * Read a complete inline style attribute snapshot from an element.
 * @param {Element} el
 * @returns {{ existed: boolean, value: string|null, cssText: string }}
 */
export function readStyleSnapshot(el) {
  const existed = Boolean(el.hasAttribute('style'));
  const value = existed ? el.getAttribute('style') : null;
  const cssText = typeof el.style?.cssText === 'string' ? el.style.cssText : '';
  return { existed, value, cssText };
}

/**
 * Compare two inline style attribute snapshots for exact equality.
 * @param {{ existed: boolean, value: string|null, cssText: string }} a
 * @param {{ existed: boolean, value: string|null, cssText: string }} b
 * @returns {boolean}
 */
export function styleSnapshotsEqual(a, b) {
  return (
    isStrictPlainObject(a) &&
    isStrictPlainObject(b) &&
    a.existed === b.existed &&
    a.value === b.value &&
    a.cssText === b.cssText
  );
}

/**
 * Read a property-level inline style snapshot (preserves value + priority).
 * @param {Element} el
 * @param {string} kebabProp
 * @returns {{ existed: boolean, value: string, priority: string }}
 */
export function readStylePropertySnapshot(el, kebabProp) {
  const value = el.style.getPropertyValue(kebabProp);
  const priority = el.style.getPropertyPriority(kebabProp);
  const existed = value !== '' || priority !== '';
  return { existed, value, priority };
}

/**
 * Compare two property-level style snapshots for exact value and priority equality.
 * @param {{ existed: boolean, value: string, priority: string }} a
 * @param {{ existed: boolean, value: string, priority: string }} b
 * @returns {boolean}
 */
export function stylePropertySnapshotsEqual(a, b) {
  return (
    isStrictPlainObject(a) &&
    isStrictPlainObject(b) &&
    a.existed === b.existed &&
    a.value === b.value &&
    a.priority === b.priority
  );
}

/**
 * Enumerate all currently set inline declarations on `el.style` as a Map.
 * Returns `null` when the style object does not support indexed iteration.
 *
 * @param {Element} el
 * @returns {Map<string, { existed: true, value: string, priority: string }>|null}
 */
export function readAllInlineStyleDeclarations(el) {
  if (!el?.style || typeof el.style.length !== 'number') {
    return null;
  }
  const hasItem = typeof el.style.item === 'function';
  const map = new Map();
  for (let i = 0; i < el.style.length; i++) {
    const name = hasItem ? el.style.item(i) : el.style[i];
    if (typeof name !== 'string' || !name) continue;
    const snap = readStylePropertySnapshot(el, name);
    if (snap.existed) {
      map.set(name, snap);
    }
  }
  return map;
}

/**
 * Read a non-style attribute snapshot, distinguishing absent vs empty string.
 * @param {Element} el
 * @param {string} attrName
 * @returns {{ existed: boolean, value: string|null }}
 */
export function readAttrSnapshot(el, attrName) {
  const existed = Boolean(el.hasAttribute(attrName));
  const value = existed ? el.getAttribute(attrName) : null;
  return { existed, value };
}

/**
 * Compare two attribute snapshots for exact presence and value equality.
 * @param {{ existed: boolean, value: string|null }} a
 * @param {{ existed: boolean, value: string|null }} b
 * @returns {boolean}
 */
export function attrSnapshotsEqual(a, b) {
  return (
    isStrictPlainObject(a) &&
    isStrictPlainObject(b) &&
    a.existed === b.existed &&
    a.value === b.value
  );
}

/**
 * Validate consistency of a property-level style snapshot.
 * Absent snapshots (`existed === false`) MUST have `value === ''` and `priority === ''`.
 */
export function isValidStylePropertySnapshot(snap) {
  if (
    !isStrictPlainObject(snap) ||
    !HAS_OWN.call(snap, 'existed') ||
    typeof snap.existed !== 'boolean' ||
    !HAS_OWN.call(snap, 'value') ||
    typeof snap.value !== 'string' ||
    !HAS_OWN.call(snap, 'priority') ||
    typeof snap.priority !== 'string'
  ) {
    return false;
  }
  if (!snap.existed) {
    return snap.value === '' && snap.priority === '';
  }
  return snap.value !== '' || snap.priority !== '';
}

export function isValidClassSnapshot(snap) {
  return (
    isStrictPlainObject(snap) &&
    HAS_OWN.call(snap, 'originalPresent') &&
    typeof snap.originalPresent === 'boolean' &&
    HAS_OWN.call(snap, 'expectedPresent') &&
    typeof snap.expectedPresent === 'boolean'
  );
}

export function isValidAttrSnapshot(snap) {
  return (
    isStrictPlainObject(snap) &&
    HAS_OWN.call(snap, 'existed') &&
    typeof snap.existed === 'boolean' &&
    HAS_OWN.call(snap, 'value') &&
    (snap.existed ? typeof snap.value === 'string' : snap.value === null)
  );
}

function isValidStylePropName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    !name.startsWith('--') &&
    !FORBIDDEN_KEYS.has(name) &&
    !/\s/.test(name)
  );
}

function isValidClassNameString(name) {
  return typeof name === 'string' && name.trim().length > 0 && !/\s/.test(name);
}

function isValidTargetIdentity(targetKind, targetId, expectedKind = null) {
  if (expectedKind === 'root') {
    return targetKind === 'root' && targetId === '__root__';
  }
  if (expectedKind === 'element') {
    if (targetKind === 'site') return typeof targetId === 'string' && INSPECTOR_ID_REGEX.test(targetId);
    if (targetKind === 'container') return typeof targetId === 'string' && CONTAINER_ID_REGEX.test(targetId);
    return false;
  }
  if (targetKind === 'root') return targetId === '__root__';
  if (targetKind === 'site') return typeof targetId === 'string' && INSPECTOR_ID_REGEX.test(targetId);
  if (targetKind === 'container') return typeof targetId === 'string' && CONTAINER_ID_REGEX.test(targetId);
  return false;
}

/**
 * Strictly validate a visual/global journal entry BEFORE WeakRef dereference,
 * connectivity checks, or any DOM mutation.
 *
 * @param {unknown} entry
 * @returns {{ valid: boolean, code?: string, message?: string }}
 */
export function validateVisualJournalEntry(entry) {
  if (!isStrictPlainObject(entry)) {
    return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Journal entry must be a plain object' };
  }
  if (!HAS_OWN.call(entry, 'kind') || typeof entry.kind !== 'string' || !KNOWN_JOURNAL_KINDS.has(entry.kind)) {
    return {
      valid: false,
      code: 'UNKNOWN_JOURNAL_KIND',
      message: `Unsupported journal entry kind "${String(entry.kind)}"`,
    };
  }
  if (!HAS_OWN.call(entry, 'ref') || !isValidWeakRef(entry.ref)) {
    return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Journal entry is missing a valid WeakRef' };
  }

  const isGlobalKind = entry.kind === 'globalVar' || entry.kind === 'colorScheme';
  if (!HAS_OWN.call(entry, 'targetKind') || !HAS_OWN.call(entry, 'targetId')) {
    return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Journal entry is missing targetKind or targetId' };
  }
  if (!isValidTargetIdentity(entry.targetKind, entry.targetId, isGlobalKind ? 'root' : 'element')) {
    return {
      valid: false,
      code: 'INVALID_JOURNAL_ENTRY',
      message: `Invalid targetKind/targetId ("${String(entry.targetKind)}" / "${String(entry.targetId)}") for "${entry.kind}"`,
    };
  }
  if (HAS_OWN.call(entry, 'uncertain') && typeof entry.uncertain !== 'boolean') {
    return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Journal entry "uncertain" must be a boolean when present' };
  }
  if (HAS_OWN.call(entry, 'outcomeUnverified') && typeof entry.outcomeUnverified !== 'boolean') {
    return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Journal entry "outcomeUnverified" must be a boolean when present' };
  }

  if (entry.kind === 'visualStyleProp') {
    if (
      !HAS_OWN.call(entry, 'property') ||
      !isValidStylePropName(entry.property) ||
      !HAS_OWN.call(entry, 'original') ||
      !isValidStylePropertySnapshot(entry.original) ||
      !HAS_OWN.call(entry, 'applied') ||
      !isValidStylePropertySnapshot(entry.applied)
    ) {
      return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed "visualStyleProp" journal entry' };
    }
    return { valid: true };
  }

  if (entry.kind === 'visualStyleBundle') {
    if (
      !HAS_OWN.call(entry, 'hadStyleAttr') ||
      typeof entry.hadStyleAttr !== 'boolean' ||
      !HAS_OWN.call(entry, 'props') ||
      !Array.isArray(entry.props) ||
      entry.props.length === 0
    ) {
      return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed "visualStyleBundle" journal entry' };
    }
    const seenProps = new Set();
    for (let i = 0; i < entry.props.length; i++) {
      if (!HAS_OWN.call(entry.props, i)) {
        return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Sparse props array in "visualStyleBundle"' };
      }
      const item = entry.props[i];
      if (
        !isStrictPlainObject(item) ||
        !HAS_OWN.call(item, 'name') ||
        !isValidStylePropName(item.name) ||
        seenProps.has(item.name) ||
        !HAS_OWN.call(item, 'original') ||
        !isValidStylePropertySnapshot(item.original) ||
        !HAS_OWN.call(item, 'applied') ||
        !isValidStylePropertySnapshot(item.applied) ||
        (HAS_OWN.call(item, 'uncertain') && typeof item.uncertain !== 'boolean')
      ) {
        return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: `Malformed prop record at index ${i} in "visualStyleBundle"` };
      }
      seenProps.add(item.name);
    }
    if (HAS_OWN.call(entry, 'pendingShorthand') && entry.pendingShorthand !== null) {
      const ps = entry.pendingShorthand;
      if (
        !isStrictPlainObject(ps) ||
        !HAS_OWN.call(ps, 'name') ||
        !isValidStylePropName(ps.name) ||
        seenProps.has(ps.name) ||
        !HAS_OWN.call(ps, 'applied') ||
        !isValidStylePropertySnapshot(ps.applied) ||
        (HAS_OWN.call(ps, 'original') && !isValidStylePropertySnapshot(ps.original))
      ) {
        return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed pendingShorthand in "visualStyleBundle"' };
      }
    }
    return { valid: true };
  }

  if (entry.kind === 'visualClass') {
    if (
      !HAS_OWN.call(entry, 'className') ||
      !isValidClassNameString(entry.className) ||
      !isValidClassSnapshot(entry) ||
      (HAS_OWN.call(entry, 'hadClassAttr') && typeof entry.hadClassAttr !== 'boolean')
    ) {
      return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed "visualClass" journal entry' };
    }
    return { valid: true };
  }

  if (entry.kind === 'visualAttr') {
    if (
      !HAS_OWN.call(entry, 'name') ||
      typeof entry.name !== 'string' ||
      entry.name.trim().length === 0 ||
      FORBIDDEN_KEYS.has(entry.name.trim()) ||
      entry.name.trim().toLowerCase() === 'style' ||
      !HAS_OWN.call(entry, 'original') ||
      !isValidAttrSnapshot(entry.original) ||
      !HAS_OWN.call(entry, 'expected') ||
      !isValidAttrSnapshot(entry.expected)
    ) {
      return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed "visualAttr" journal entry' };
    }
    return { valid: true };
  }

  if (entry.kind === 'globalVar') {
    if (
      !HAS_OWN.call(entry, 'name') ||
      typeof entry.name !== 'string' ||
      !CSS_VAR_NAME_REGEX.test(entry.name) ||
      FORBIDDEN_KEYS.has(entry.name) ||
      !HAS_OWN.call(entry, 'original') ||
      !isValidStylePropertySnapshot(entry.original) ||
      !HAS_OWN.call(entry, 'applied') ||
      !isValidStylePropertySnapshot(entry.applied)
    ) {
      return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed "globalVar" journal entry' };
    }
    return { valid: true };
  }

  if (entry.kind === 'colorScheme') {
    if (
      !HAS_OWN.call(entry, 'name') ||
      entry.name !== 'color-scheme' ||
      !HAS_OWN.call(entry, 'original') ||
      !isValidStylePropertySnapshot(entry.original) ||
      !HAS_OWN.call(entry, 'applied') ||
      !isValidStylePropertySnapshot(entry.applied)
    ) {
      return { valid: false, code: 'INVALID_JOURNAL_ENTRY', message: 'Malformed "colorScheme" journal entry' };
    }
    return { valid: true };
  }

  return { valid: false, code: 'UNKNOWN_JOURNAL_KIND', message: `Unsupported journal entry kind "${String(entry.kind)}"` };
}

// ============================================================================
// Mixed Target Resolution (`e\d+` via registry, `c\d+` via runtimeContainers)
// ============================================================================

/**
 * Resolve a V2 mixed target ID strictly from its owning store:
 * - `e\d+`: ONLY from `context.registry.resolve(id)`.
 * - `c\d+`: ONLY from `context.runtimeContainers.get(id)` (never queries registry).
 */
export function resolveMixedTarget(targetId, context) {
  if (typeof targetId !== 'string' || (!INSPECTOR_ID_REGEX.test(targetId) && !CONTAINER_ID_REGEX.test(targetId))) {
    return {
      ok: false,
      error: { code: 'INVALID_TARGET_ID', message: `Invalid target ID "${String(targetId)}"` },
    };
  }

  let registry;
  let runtimeContainers;
  try {
    if (!isStrictPlainObject(context)) {
      return {
        ok: false,
        error: { code: 'INVALID_CONTEXT', message: 'Target resolution context must be a plain object' },
      };
    }
    registry = HAS_OWN.call(context, 'registry') ? context.registry : undefined;
    runtimeContainers = HAS_OWN.call(context, 'runtimeContainers') ? context.runtimeContainers : undefined;
  } catch (err) {
    return {
      ok: false,
      error: { code: 'INVALID_CONTEXT', message: `Failed to read resolution context: ${getErrMessage(err)}` },
    };
  }

  if (CONTAINER_ID_REGEX.test(targetId)) {
    if (!(runtimeContainers instanceof Map)) {
      return {
        ok: false,
        error: {
          code: 'MISSING_CONTAINER_STORE',
          message: `A Map (runtimeContainers) is required to resolve container "${targetId}"`,
        },
      };
    }
    let el;
    try {
      el = runtimeContainers.get(targetId) ?? null;
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'CONTAINER_RESOLVE_ERROR',
          message: `Failed to resolve container "${targetId}": ${getErrMessage(err)}`,
        },
      };
    }
    if (!el || typeof el !== 'object') {
      return {
        ok: false,
        error: { code: 'TARGET_NOT_FOUND', message: `Container "${targetId}" not found in runtimeContainers` },
      };
    }
    const conn = checkElementConnected(el);
    if (!conn.ok) {
      return { ok: false, error: { code: conn.code, message: conn.message } };
    }
    return { ok: true, el, targetKind: 'container' };
  }

  let validRegistry = false;
  try {
    validRegistry =
      typeof registry === 'object' &&
      registry !== null &&
      typeof registry.resolve === 'function' &&
      Number.isInteger(registry.epoch);
  } catch (_) {
    validRegistry = false;
  }
  if (!validRegistry) {
    return {
      ok: false,
      error: { code: 'MISSING_REGISTRY', message: `A valid live registry is required to resolve "${targetId}"` },
    };
  }

  let el;
  try {
    el = registry.resolve(targetId) ?? null;
  } catch (err) {
    return {
      ok: false,
      error: { code: 'REGISTRY_RESOLVE_ERROR', message: `Failed to resolve "${targetId}": ${getErrMessage(err)}` },
    };
  }
  if (!el || typeof el !== 'object') {
    return {
      ok: false,
      error: { code: 'TARGET_NOT_FOUND', message: `Element "${targetId}" not found in registry` },
    };
  }
  const conn = checkElementConnected(el);
  if (!conn.ok) {
    return { ok: false, error: { code: conn.code, message: conn.message } };
  }
  return { ok: true, el, targetKind: 'site' };
}

// ============================================================================
// Apply Primitives (Property-Level & Dynamic Shorthand Bundle Entries)
// ============================================================================

/**
 * Compute sorted diff records between `beforeAll` and `afterAll` inline
 * declaration Maps.
 */
function computeDeclarationDiff(beforeAll, afterAll) {
  const allNames = new Set([...beforeAll.keys(), ...afterAll.keys()]);
  const sortedNames = [...allNames].sort(compareNames);
  const changed = [];
  for (const name of sortedNames) {
    const before = beforeAll.get(name) ?? { existed: false, value: '', priority: '' };
    const after = afterAll.get(name) ?? { existed: false, value: '', priority: '' };
    if (!stylePropertySnapshotsEqual(before, after)) {
      changed.push({
        name,
        original: { existed: before.existed, value: before.value, priority: before.priority },
        applied: { existed: after.existed, value: after.value, priority: after.priority },
        uncertain: false,
      });
    }
  }
  return changed;
}

/**
 * Build a permanently uncertain `visualStyleBundle` preserving captured
 * `beforeAll` declarations when a shorthand post-mutation snapshot fails.
 * Never invents a verified post-mutation `applied` state.
 */
function buildUncertainShorthandBundle({
  el,
  kebab,
  value,
  original,
  beforeAll,
  knownAfterProp,
  hadStyleAttr,
  targetKind,
  targetId,
  operationId,
  options,
}) {
  const propNames = new Set([...[...beforeAll.keys()].filter(isValidStylePropName), kebab]);
  const sortedNames = [...propNames].sort(compareNames);
  const allProps = sortedNames.map((name) => {
    const before = beforeAll.get(name) ?? (name === kebab ? original : { existed: false, value: '', priority: '' });
    const origSnap = { existed: before.existed, value: before.value, priority: before.priority };
    const appliedSnap = name === kebab && knownAfterProp ? { ...knownAfterProp } : { ...origSnap };
    return {
      name,
      original: origSnap,
      applied: appliedSnap,
      uncertain: true,
    };
  });

  const canAttachPending =
    containsVarCall(value) &&
    knownAfterProp !== null &&
    knownAfterProp.existed &&
    !stylePropertySnapshotsEqual(knownAfterProp, original) &&
    allProps.some((p) => p.name !== kebab);

  const pendingShorthand = canAttachPending
    ? {
        name: kebab,
        applied: { ...knownAfterProp },
        ...(original.existed && containsVarCall(original.value) ? { original: { ...original } } : {}),
      }
    : null;

  const props = pendingShorthand ? allProps.filter((p) => p.name !== kebab) : allProps;

  return attachOptionalEntryId({
    kind: 'visualStyleBundle',
    operationId,
    targetKind,
    targetId,
    ref: makeWeakRef(el),
    hadStyleAttr,
    pendingShorthand,
    props,
    uncertain: true,
  }, options);
}

/**
 * Apply a style property map using property-level `visualStyleProp` entries for
 * simple non-overlapping declarations, and dynamic CSSOM-diff `visualStyleBundle`
 * entries whenever a shorthand affects multiple declarations or uses
 * pending-substitution `var()`.
 *
 * Explicitly rejects deferred multi-list shorthands (`transition`, `animation`).
 */
export function applyStyleSetPrimitive(el, targetId, targetKind, styleMap, options = {}) {
  const operationId = getOperationId(options);
  if (!isValidStyleElement(el)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntries: [],
      results: [],
      error: { code: 'INVALID_ELEMENT', message: 'Target element lacks required inline style APIs' },
    };
  }
  if (!isValidTargetIdentity(targetKind, targetId, 'element')) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntries: [],
      results: [],
      error: { code: 'INVALID_TARGET_ID', message: `Invalid target identity "${String(targetKind)}" / "${String(targetId)}"` },
    };
  }
  const conn = checkElementConnected(el);
  if (!conn.ok) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntries: [],
      results: [],
      error: { code: conn.code, message: conn.message },
    };
  }
  if (!isStrictPlainObject(styleMap)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntries: [],
      results: [],
      error: { code: 'INVALID_STYLE_MAP', message: 'styleMap must be a plain object' },
    };
  }

  let entries;
  try {
    entries = Object.entries(styleMap);
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntries: [],
      results: [],
      error: { code: 'INVALID_STYLE_MAP', message: `Failed to read styleMap: ${getErrMessage(err)}` },
    };
  }
  if (entries.length === 0) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntries: [],
      results: [],
      error: { code: 'EMPTY_STYLE_MAP', message: 'styleMap must contain at least one property' },
    };
  }

  // Validate all entries before mutating any property.
  const normalized = [];
  for (const [prop, value] of entries) {
    if (FORBIDDEN_KEYS.has(prop) || prop.startsWith('--')) {
      return {
        ok: false,
        status: 'failed',
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: 'DISALLOWED_CSS_PROPERTY', message: `Disallowed inline style property "${prop}"` },
      };
    }
    if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
      return {
        ok: false,
        status: 'failed',
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: 'DISALLOWED_CSS_PROPERTY', message: `CSS property "${prop}" is not in ALLOWED_STYLE_PROPERTIES` },
      };
    }
    if (typeof value !== 'string') {
      return {
        ok: false,
        status: 'failed',
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: 'INVALID_CSS_VALUE', message: `Value for "${prop}" must be a string` },
      };
    }
    if (containsImportant(value)) {
      return {
        ok: false,
        status: 'failed',
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: 'INVALID_STYLE_PRIORITY', message: `Style property "${prop}" must not contain !important` },
      };
    }
    const kebab = camelToKebab(prop);
    if (!kebab) {
      return {
        ok: false,
        status: 'failed',
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: { code: 'INVALID_CSS_PROPERTY', message: `Invalid CSS property "${prop}"` },
      };
    }
    if (DEFERRED_SHORTHAND_KEBAB_SET.has(kebab)) {
      return {
        ok: false,
        status: 'failed',
        changed: false,
        uncertain: false,
        journalEntries: [],
        results: [],
        error: {
          code: 'DEFERRED_STYLE_SHORTHAND',
          message: `Shorthand property "${prop}" is deferred in mixed-mode journaling; use explicit longhands`,
        },
      };
    }
    normalized.push([kebab, value]);
  }

  const journalEntries = [];
  const results = [];
  let anyChanged = false;
  let anyUncertain = false;

  for (const [kebab, value] of normalized) {
    const isShorthand = SUPPORTED_SHORTHAND_KEBAB_SET.has(kebab);
    const overlappingShorthands = HAS_OWN.call(OVERLAPPING_PENDING_SHORTHANDS, kebab)
      ? OVERLAPPING_PENDING_SHORTHANDS[kebab]
      : null;
    let hadStyleAttr;
    let original;
    let beforeAll;
    let beforeOverlaps = null;
    try {
      hadStyleAttr = Boolean(el.hasAttribute('style'));
      original = readStylePropertySnapshot(el, kebab);
      beforeAll = readAllInlineStyleDeclarations(el);
      if (overlappingShorthands && beforeAll !== null) {
        for (const overlapName of overlappingShorthands) {
          if (beforeAll.has(overlapName)) continue;
          const overlapSnap = readStylePropertySnapshot(el, overlapName);
          if (overlapSnap.existed && containsVarCall(overlapSnap.value)) {
            if (!beforeOverlaps) beforeOverlaps = [];
            beforeOverlaps.push([overlapName, overlapSnap]);
          }
        }
      }
    } catch (err) {
      return {
        ok: false,
        status: 'failed',
        changed: anyChanged,
        uncertain: anyUncertain,
        journalEntries,
        results,
        error: { code: 'DOM_READ_ERROR', message: `Failed to read "${kebab}": ${getErrMessage(err)}` },
      };
    }

    if (isShorthand && beforeAll === null) {
      return {
        ok: false,
        status: 'failed',
        changed: anyChanged,
        uncertain: anyUncertain,
        journalEntries,
        results,
        error: {
          code: 'SHORTHAND_DIFF_UNAVAILABLE',
          message: `Element style does not support indexed declaration diff required for shorthand "${kebab}"`,
        },
      };
    }

    if (original.value === value && original.priority === '' && !isShorthand) {
      results.push({ property: kebab, status: 'noop', changed: false, uncertain: false });
      continue;
    }

    try {
      el.style.setProperty(kebab, value);
    } catch (err) {
      let partialChanged = false;
      let uncertain = false;
      try {
        const afterAll = readAllInlineStyleDeclarations(el);
        const actualProp = readStylePropertySnapshot(el, kebab);
        if (beforeAll !== null && afterAll !== null) {
          const diff = computeDeclarationDiff(beforeAll, afterAll);
          appendInvalidatedOverlappingShorthands(diff, beforeOverlaps, el);
          if (diff.length > 0) {
            const isPendingVar =
              isShorthand &&
              containsVarCall(value) &&
              actualProp.existed &&
              !stylePropertySnapshotsEqual(actualProp, original);
            const otherDiff = isPendingVar ? diff.filter((d) => d.name !== kebab) : diff;
            const pendingShorthand = isPendingVar && otherDiff.length > 0
              ? {
                  name: kebab,
                  applied: actualProp,
                  ...(original.existed && containsVarCall(original.value) ? { original: { ...original } } : {}),
                }
              : null;
            const bundle = attachOptionalEntryId({
              kind: 'visualStyleBundle',
              operationId,
              targetKind,
              targetId,
              ref: makeWeakRef(el),
              hadStyleAttr,
              pendingShorthand,
              props: (pendingShorthand ? otherDiff : diff).map((d) => ({ ...d, uncertain: true })),
              uncertain: true,
            }, options);
            journalEntries.push(bundle);
            partialChanged = true;
            uncertain = true;
            anyChanged = true;
            anyUncertain = true;
          }
        } else if (!stylePropertySnapshotsEqual(actualProp, original)) {
          const propEntry = attachOptionalEntryId({
            kind: 'visualStyleProp',
            operationId,
            targetKind,
            targetId,
            ref: makeWeakRef(el),
            property: kebab,
            original: { ...original, hadStyleAttr },
            applied: actualProp,
            uncertain: true,
          }, options);
          journalEntries.push(propEntry);
          partialChanged = true;
          uncertain = true;
          anyChanged = true;
          anyUncertain = true;
        }
      } catch (_) {
        const fallbackEntry = isShorthand && beforeAll !== null
          ? buildUncertainShorthandBundle({
              el,
              kebab,
              value,
              original,
              beforeAll,
              knownAfterProp: null,
              hadStyleAttr,
              targetKind,
              targetId,
              operationId,
              options,
            })
          : attachOptionalEntryId({
              kind: 'visualStyleProp',
              operationId,
              targetKind,
              targetId,
              ref: makeWeakRef(el),
              property: kebab,
              original: { ...original, hadStyleAttr },
              applied: { ...original },
              uncertain: true,
            }, options);
        journalEntries.push(fallbackEntry);
        uncertain = true;
        anyUncertain = true;
      }

      const error = {
        code: 'DOM_MUTATION_ERROR',
        message: uncertain
          ? `${getErrMessage(err)} (mutation outcome for "${kebab}" is uncertain)`
          : getErrMessage(err),
      };
      results.push({ property: kebab, status: 'failed', changed: partialChanged, uncertain, error });
      return {
        ok: false,
        status: 'failed',
        changed: anyChanged,
        uncertain: anyUncertain,
        journalEntries,
        results,
        error,
      };
    }

    // Post-mutation read & diff
    let afterProp = null;
    let afterAll;
    let afterOverlaps = null;
    try {
      afterProp = readStylePropertySnapshot(el, kebab);
      afterAll = readAllInlineStyleDeclarations(el);
      if (beforeOverlaps) {
        afterOverlaps = beforeOverlaps.map(([overlapName, overlapBefore]) => [
          overlapName,
          overlapBefore,
          readStylePropertySnapshot(el, overlapName),
        ]);
      }
    } catch (err) {
      const uncertainEntry = isShorthand && beforeAll !== null
        ? buildUncertainShorthandBundle({
            el,
            kebab,
            value,
            original,
            beforeAll,
            knownAfterProp: afterProp,
            hadStyleAttr,
            targetKind,
            targetId,
            operationId,
            options,
          })
        : attachOptionalEntryId({
            kind: 'visualStyleProp',
            operationId,
            targetKind,
            targetId,
            ref: makeWeakRef(el),
            property: kebab,
            original: { ...original, hadStyleAttr },
            applied: afterProp ? { ...afterProp } : { ...original },
            uncertain: true,
          }, options);
      journalEntries.push(uncertainEntry);
      anyUncertain = true;
      const error = {
        code: 'DOM_READ_ERROR',
        message: `Post-mutation read failed for "${kebab}": ${getErrMessage(err)}`,
      };
      results.push({ property: kebab, status: 'failed', changed: false, uncertain: true, error });
      return {
        ok: false,
        status: 'failed',
        changed: anyChanged,
        uncertain: true,
        journalEntries,
        results,
        error,
      };
    }

    // Dynamic diff path (preferred whenever indexed style declarations are available)
    if (beforeAll !== null && afterAll !== null) {
      const diff = computeDeclarationDiff(beforeAll, afterAll);
      const isPendingVar =
        isShorthand &&
        containsVarCall(value) &&
        afterProp.existed &&
        !stylePropertySnapshotsEqual(afterProp, original);

      let pendingShorthand = null;
      if (isPendingVar) {
        // Real Chromium stores pending-substitution `var()` shorthand text on the
        // shorthand property itself while leaving expanded longhands empty.
        pendingShorthand = {
          name: kebab,
          applied: afterProp,
          ...(original.existed && containsVarCall(original.value) ? { original: { ...original } } : {}),
        };
      }

      // Real Chromium may enumerate an existing pending-substitution `var()` shorthand
      // via empty longhand items without enumerating the shorthand name itself.
      // When a concrete shorthand overwrites it, preserve the prior pending shorthand
      // in `diff` (without duplicating if already present or tracked in `pendingShorthand`).
      if (
        isShorthand &&
        !pendingShorthand &&
        original.existed &&
        containsVarCall(original.value) &&
        !beforeAll.has(kebab) &&
        !diff.some((d) => d.name === kebab) &&
        !stylePropertySnapshotsEqual(original, afterProp)
      ) {
        diff.push({
          name: kebab,
          original: { existed: original.existed, value: original.value, priority: original.priority },
          applied: { existed: afterProp.existed, value: afterProp.value, priority: afterProp.priority },
          uncertain: false,
        });
        diff.sort((a, b) => compareNames(a.name, b.name));
      }

      // Preserve any unenumerated pending-substitution `var()` overlapping shorthand
      // invalidated when a narrower, broader, or sibling overlapping property is
      // written (e.g. `border` <-> `border-top` / `border-left`, `border-top` <->
      // `border-color`), so reverse undo restores it and lets strict preflight pass.
      if (afterOverlaps) {
        let addedOverlap = false;
        for (const [overlapName, overlapBefore, overlapAfter] of afterOverlaps) {
          if (
            !diff.some((d) => d.name === overlapName) &&
            !stylePropertySnapshotsEqual(overlapBefore, overlapAfter)
          ) {
            diff.push({
              name: overlapName,
              original: { existed: overlapBefore.existed, value: overlapBefore.value, priority: overlapBefore.priority },
              applied: { existed: overlapAfter.existed, value: overlapAfter.value, priority: overlapAfter.priority },
              uncertain: false,
            });
            addedOverlap = true;
          }
        }
        if (addedOverlap) {
          diff.sort((a, b) => compareNames(a.name, b.name));
        }
      }

      if (diff.length === 0 && !pendingShorthand) {
        results.push({ property: kebab, status: 'noop', changed: false, uncertain: false });
        continue;
      }

      if (diff.length === 1 && diff[0].name === kebab && !pendingShorthand) {
        const d = diff[0];
        const entry = attachOptionalEntryId({
          kind: 'visualStyleProp',
          operationId,
          targetKind,
          targetId,
          ref: makeWeakRef(el),
          property: kebab,
          original: { ...d.original, hadStyleAttr },
          applied: { ...d.applied },
          uncertain: false,
        }, options);
        journalEntries.push(entry);
        anyChanged = true;
        results.push({ property: kebab, status: 'applied', changed: true, uncertain: false });
        continue;
      }

      // Filter the pendingShorthand itself out of `props` only if it is already
      // tracked via `pendingShorthand`, ensuring deterministic no-duplication.
      const props = pendingShorthand
        ? diff.filter((d) => d.name !== pendingShorthand.name)
        : diff;

      const bundle = attachOptionalEntryId({
        kind: 'visualStyleBundle',
        operationId,
        targetKind,
        targetId,
        ref: makeWeakRef(el),
        hadStyleAttr,
        pendingShorthand,
        props: props.length > 0
          ? props
          : [{
              name: kebab,
              original: { ...original },
              applied: { ...afterProp },
              uncertain: false,
            }],
        uncertain: false,
      }, options);

      // If pendingShorthand was the only changed entry, store it cleanly as `props`
      // without duplicating `pendingShorthand`.
      if (props.length === 0) {
        bundle.pendingShorthand = null;
      }

      journalEntries.push(bundle);
      anyChanged = true;
      results.push({ property: kebab, status: 'applied', changed: true, uncertain: false });
      continue;
    }

    // Fallback for minimal non-indexed fake DOMs (non-shorthand only; shorthands rejected earlier).
    if (stylePropertySnapshotsEqual(afterProp, original)) {
      results.push({ property: kebab, status: 'noop', changed: false, uncertain: false });
      continue;
    }
    const entry = attachOptionalEntryId({
      kind: 'visualStyleProp',
      operationId,
      targetKind,
      targetId,
      ref: makeWeakRef(el),
      property: kebab,
      original: { ...original, hadStyleAttr },
      applied: afterProp,
      uncertain: false,
    }, options);
    journalEntries.push(entry);
    anyChanged = true;
    results.push({ property: kebab, status: 'applied', changed: true, uncertain: false });
  }

  return {
    ok: true,
    status: anyChanged ? 'applied' : 'noop',
    changed: anyChanged,
    uncertain: anyUncertain,
    journalEntries,
    results,
  };
}

/**
 * Add or remove a single CSS class on an element.
 */
export function applyClassPrimitive(el, targetId, targetKind, action, className, options = {}) {
  const operationId = getOperationId(options);
  if (!isValidClassElement(el)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ELEMENT', message: 'Target element lacks classList APIs' },
    };
  }
  if (!isValidTargetIdentity(targetKind, targetId, 'element')) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_TARGET_ID', message: `Invalid target identity "${String(targetKind)}" / "${String(targetId)}"` },
    };
  }
  const conn = checkElementConnected(el);
  if (!conn.ok) {
    return { ok: false, status: 'failed', changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
  }
  if (action !== 'add' && action !== 'remove') {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_CLASS_ACTION', message: `Unsupported class action "${String(action)}"` },
    };
  }
  if (!isValidClassNameString(className)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_CLASS_NAME', message: `Invalid class name "${String(className)}"` },
    };
  }

  let originalPresent;
  let hadClassAttr;
  try {
    originalPresent = Boolean(el.classList.contains(className));
    if (typeof el.hasAttribute === 'function') {
      hadClassAttr = Boolean(el.hasAttribute('class'));
    }
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'DOM_READ_ERROR', message: `Failed to read class "${className}": ${getErrMessage(err)}` },
    };
  }

  const desiredPresent = action === 'add';
  if (originalPresent === desiredPresent) {
    return { ok: true, status: 'noop', changed: false, uncertain: false, journalEntry: null };
  }

  const journalEntry = attachOptionalEntryId({
    kind: 'visualClass',
    operationId,
    targetKind,
    targetId,
    ref: makeWeakRef(el),
    className,
    originalPresent,
    expectedPresent: originalPresent,
    ...(typeof hadClassAttr === 'boolean' ? { hadClassAttr } : {}),
    uncertain: false,
  }, options);

  try {
    if (desiredPresent) el.classList.add(className);
    else el.classList.remove(className);
    const actualPresent = Boolean(el.classList.contains(className));
    if (actualPresent !== desiredPresent) {
      journalEntry.expectedPresent = actualPresent;
      journalEntry.uncertain = true;
      return {
        ok: false,
        status: 'failed',
        changed: actualPresent !== originalPresent,
        uncertain: true,
        journalEntry,
        error: {
          code: 'MUTATION_VERIFICATION_FAILED',
          message: `Class "${className}" did not reach expected state after ${action}`,
        },
      };
    }
    journalEntry.expectedPresent = actualPresent;
    return { ok: true, status: 'applied', changed: true, uncertain: false, journalEntry };
  } catch (err) {
    let partialChanged = false;
    let uncertain = false;
    let keepEntry = false;
    try {
      const actualPresent = Boolean(el.classList.contains(className));
      if (actualPresent !== originalPresent) {
        journalEntry.expectedPresent = actualPresent;
        journalEntry.uncertain = true;
        partialChanged = true;
        uncertain = true;
        keepEntry = true;
      }
    } catch (_) {
      journalEntry.uncertain = true;
      uncertain = true;
      keepEntry = true;
    }
    return {
      ok: false,
      status: 'failed',
      changed: partialChanged,
      uncertain,
      journalEntry: keepEntry ? journalEntry : null,
      error: {
        code: 'DOM_MUTATION_ERROR',
        message: uncertain
          ? `${getErrMessage(err)} (class mutation outcome could not be verified)`
          : getErrMessage(err),
      },
    };
  }
}

/**
 * Set or remove a single non-style attribute on an element.
 * Distinguishes absent (`existed: false, value: null`) from empty (`existed: true, value: ''`).
 */
export function applyAttrPrimitive(el, targetId, targetKind, action, name, value = undefined, options = {}) {
  const operationId = getOperationId(options);
  if (!isValidAttrElement(el)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ELEMENT', message: 'Target element lacks attribute APIs' },
    };
  }
  if (!isValidTargetIdentity(targetKind, targetId, 'element')) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_TARGET_ID', message: `Invalid target identity "${String(targetKind)}" / "${String(targetId)}"` },
    };
  }
  const conn = checkElementConnected(el);
  if (!conn.ok) {
    return { ok: false, status: 'failed', changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
  }
  if (action !== 'set' && action !== 'remove') {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ATTR_ACTION', message: `Unsupported attribute action "${String(action)}"` },
    };
  }
  if (typeof name !== 'string' || name.trim().length === 0 || FORBIDDEN_KEYS.has(name.trim())) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ATTR_NAME', message: `Invalid attribute name "${String(name)}"` },
    };
  }
  if (name.trim().toLowerCase() === 'style') {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'DISALLOWED_ATTR_NAME', message: 'Use applyStyleSetPrimitive() for inline style mutations' },
    };
  }
  if (action === 'set' && typeof value !== 'string') {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ATTR_VALUE', message: `Attribute value for "${name}" must be a string` },
    };
  }

  let original;
  try {
    original = readAttrSnapshot(el, name);
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'DOM_READ_ERROR', message: `Failed to read attribute "${name}": ${getErrMessage(err)}` },
    };
  }

  const desired = action === 'set' ? { existed: true, value } : { existed: false, value: null };
  if (attrSnapshotsEqual(original, desired)) {
    return { ok: true, status: 'noop', changed: false, uncertain: false, journalEntry: null };
  }

  const journalEntry = attachOptionalEntryId({
    kind: 'visualAttr',
    operationId,
    targetKind,
    targetId,
    ref: makeWeakRef(el),
    name,
    original,
    expected: { ...original },
    uncertain: false,
  }, options);

  try {
    if (action === 'set') el.setAttribute(name, value);
    else el.removeAttribute(name);
    const actual = readAttrSnapshot(el, name);
    if (!attrSnapshotsEqual(actual, desired)) {
      journalEntry.expected = actual;
      journalEntry.uncertain = true;
      return {
        ok: false,
        status: 'failed',
        changed: !attrSnapshotsEqual(actual, original),
        uncertain: true,
        journalEntry,
        error: {
          code: 'MUTATION_VERIFICATION_FAILED',
          message: `Attribute "${name}" did not reach expected state after ${action}`,
        },
      };
    }
    journalEntry.expected = actual;
    return { ok: true, status: 'applied', changed: true, uncertain: false, journalEntry };
  } catch (err) {
    let partialChanged = false;
    let uncertain = false;
    let keepEntry = false;
    try {
      const actual = readAttrSnapshot(el, name);
      if (!attrSnapshotsEqual(actual, original)) {
        journalEntry.expected = actual;
        journalEntry.uncertain = true;
        partialChanged = true;
        uncertain = true;
        keepEntry = true;
      }
    } catch (_) {
      journalEntry.uncertain = true;
      uncertain = true;
      keepEntry = true;
    }
    return {
      ok: false,
      status: 'failed',
      changed: partialChanged,
      uncertain,
      journalEntry: keepEntry ? journalEntry : null,
      error: {
        code: 'DOM_MUTATION_ERROR',
        message: uncertain
          ? `${getErrMessage(err)} (attribute mutation outcome could not be verified)`
          : getErrMessage(err),
      },
    };
  }
}

/**
 * Set a single global CSS custom property on `rootEl.style`.
 */
export function applyGlobalVarPrimitive(rootEl, name, value, options = {}) {
  const operationId = getOperationId(options);
  if (!isValidStyleElement(rootEl)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ROOT_ELEMENT', message: 'rootElement lacks required inline style APIs' },
    };
  }
  const conn = checkElementConnected(rootEl);
  if (!conn.ok) {
    return { ok: false, status: 'failed', changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
  }
  if (typeof name !== 'string' || !CSS_VAR_NAME_REGEX.test(name) || FORBIDDEN_KEYS.has(name)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_CSS_VARIABLE_NAME', message: `Invalid CSS variable name "${String(name)}"` },
    };
  }
  if (typeof value !== 'string') {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_CSS_VARIABLE_VALUE', message: `Value for "${name}" must be a string` },
    };
  }
  if (containsImportant(value)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_STYLE_PRIORITY', message: `Global CSS variable "${name}" must not contain !important` },
    };
  }

  let original;
  let hadStyleAttr;
  try {
    hadStyleAttr = Boolean(rootEl.hasAttribute('style'));
    original = readStylePropertySnapshot(rootEl, name);
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'DOM_READ_ERROR', message: `Failed to read "${name}": ${getErrMessage(err)}` },
    };
  }

  if (original.value === value && original.priority === '') {
    return { ok: true, status: 'noop', changed: false, uncertain: false, journalEntry: null };
  }

  const journalEntry = attachOptionalEntryId({
    kind: 'globalVar',
    operationId,
    targetKind: 'root',
    targetId: '__root__',
    ref: makeWeakRef(rootEl),
    name,
    original: { ...original, hadStyleAttr },
    applied: { ...original },
    uncertain: false,
  }, options);

  try {
    rootEl.style.setProperty(name, value);
    const after = readStylePropertySnapshot(rootEl, name);
    if (stylePropertySnapshotsEqual(after, original)) {
      return { ok: true, status: 'noop', changed: false, uncertain: false, journalEntry: null };
    }
    journalEntry.applied = after;
    return { ok: true, status: 'applied', changed: true, uncertain: false, journalEntry };
  } catch (err) {
    let partialChanged = false;
    let uncertain = false;
    let keepEntry = false;
    try {
      const actual = readStylePropertySnapshot(rootEl, name);
      if (!stylePropertySnapshotsEqual(actual, original)) {
        journalEntry.applied = actual;
        journalEntry.uncertain = true;
        partialChanged = true;
        uncertain = true;
        keepEntry = true;
      }
    } catch (_) {
      journalEntry.uncertain = true;
      uncertain = true;
      keepEntry = true;
    }
    return {
      ok: false,
      status: 'failed',
      changed: partialChanged,
      uncertain,
      journalEntry: keepEntry ? journalEntry : null,
      error: {
        code: 'DOM_MUTATION_ERROR',
        message: uncertain
          ? `${getErrMessage(err)} (global variable mutation outcome could not be verified)`
          : getErrMessage(err),
      },
    };
  }
}

/**
 * Apply global `color-scheme` inline style on `rootEl.style`.
 * `'auto'` removes the inline `color-scheme` property; other valid schemes set it.
 */
export function applyColorSchemePrimitive(rootEl, requested, options = {}) {
  const operationId = getOperationId(options);
  if (!isValidStyleElement(rootEl)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_ROOT_ELEMENT', message: 'rootElement lacks required inline style APIs' },
    };
  }
  const conn = checkElementConnected(rootEl);
  if (!conn.ok) {
    return { ok: false, status: 'failed', changed: false, uncertain: false, journalEntry: null, error: { code: conn.code, message: conn.message } };
  }
  if (typeof requested !== 'string' || !ALLOWED_COLOR_SCHEMES.has(requested)) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'INVALID_COLOR_SCHEME', message: `Invalid colorScheme value "${String(requested)}"` },
    };
  }

  let original;
  let hadStyleAttr;
  try {
    hadStyleAttr = Boolean(rootEl.hasAttribute('style'));
    original = readStylePropertySnapshot(rootEl, 'color-scheme');
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      changed: false,
      uncertain: false,
      journalEntry: null,
      error: { code: 'DOM_READ_ERROR', message: `Failed to read color-scheme: ${getErrMessage(err)}` },
    };
  }

  const desired = requested === 'auto'
    ? { existed: false, value: '', priority: '' }
    : { existed: true, value: requested, priority: '' };

  if (stylePropertySnapshotsEqual(original, desired)) {
    return { ok: true, status: 'noop', changed: false, uncertain: false, journalEntry: null };
  }

  const journalEntry = attachOptionalEntryId({
    kind: 'colorScheme',
    operationId,
    targetKind: 'root',
    targetId: '__root__',
    ref: makeWeakRef(rootEl),
    name: 'color-scheme',
    original: { ...original, hadStyleAttr },
    applied: { ...original },
    uncertain: false,
  }, options);

  try {
    if (requested === 'auto') rootEl.style.removeProperty('color-scheme');
    else rootEl.style.setProperty('color-scheme', requested);
    const after = readStylePropertySnapshot(rootEl, 'color-scheme');
    if (!stylePropertySnapshotsEqual(after, desired)) {
      journalEntry.applied = after;
      journalEntry.uncertain = true;
      return {
        ok: false,
        status: 'failed',
        changed: !stylePropertySnapshotsEqual(after, original),
        uncertain: true,
        journalEntry,
        error: {
          code: 'MUTATION_VERIFICATION_FAILED',
          message: `color-scheme did not reach expected state "${requested}"`,
        },
      };
    }
    journalEntry.applied = after;
    return { ok: true, status: 'applied', changed: true, uncertain: false, journalEntry };
  } catch (err) {
    let partialChanged = false;
    let uncertain = false;
    let keepEntry = false;
    try {
      const actual = readStylePropertySnapshot(rootEl, 'color-scheme');
      if (!stylePropertySnapshotsEqual(actual, original)) {
        journalEntry.applied = actual;
        journalEntry.uncertain = true;
        partialChanged = true;
        uncertain = true;
        keepEntry = true;
      }
    } catch (_) {
      journalEntry.uncertain = true;
      uncertain = true;
      keepEntry = true;
    }
    return {
      ok: false,
      status: 'failed',
      changed: partialChanged,
      uncertain,
      journalEntry: keepEntry ? journalEntry : null,
      error: {
        code: 'DOM_MUTATION_ERROR',
        message: uncertain
          ? `${getErrMessage(err)} (color-scheme mutation outcome could not be verified)`
          : getErrMessage(err),
      },
    };
  }
}

// ============================================================================
// Restore Primitive (Strict Pre-Deref Validation + Deterministic Bundle Unwind)
// ============================================================================

function restoreStyleBundle(el, entry) {
  let pendingShorthand = HAS_OWN.call(entry, 'pendingShorthand') ? (entry.pendingShorthand ?? null) : null;
  const sortedProps = [...entry.props].sort((a, b) => compareNames(a.name, b.name));

  // Preflight (ZERO DOM writes): read and validate EVERY declaration in `entry.props`
  // and `pendingShorthand` before mutating anything.
  const safeProps = [];
  const conflictProps = [];
  let hasUncertainOrUnreadable = false;
  let unreadableError = null;

  for (const item of sortedProps) {
    if (HAS_OWN.call(item, 'uncertain') && item.uncertain === true) {
      conflictProps.push(item);
      hasUncertainOrUnreadable = true;
      continue;
    }
    let current;
    try {
      current = readStylePropertySnapshot(el, item.name);
    } catch (err) {
      conflictProps.push(item);
      hasUncertainOrUnreadable = true;
      if (!unreadableError) unreadableError = err;
      continue;
    }
    if (!stylePropertySnapshotsEqual(current, item.applied)) {
      conflictProps.push(item);
    } else {
      safeProps.push(item);
    }
  }

  let pendingConflict = false;
  let pendingUnreadable = false;
  if (pendingShorthand) {
    try {
      const curPs = readStylePropertySnapshot(el, pendingShorthand.name);
      if (!stylePropertySnapshotsEqual(curPs, pendingShorthand.applied)) {
        pendingConflict = true;
      }
    } catch (err) {
      pendingUnreadable = true;
      hasUncertainOrUnreadable = true;
      if (!unreadableError) unreadableError = err;
    }
  }

  // Atomic refusal: if ANY property or pending shorthand is conflicted, unreadable,
  // or uncertain, perform ZERO DOM writes and return the unchanged valid residualEntry.
  if (conflictProps.length > 0 || pendingConflict || pendingUnreadable) {
    const code = unreadableError
      ? 'DOM_READ_ERROR'
      : hasUncertainOrUnreadable
        ? 'UNCERTAIN_OUTCOME'
        : 'UNDO_STYLE_CONFLICT';
    const message = unreadableError
      ? `Failed to read style bundle state during preflight: ${getErrMessage(unreadableError)}`
      : pendingConflict
        ? `Pending shorthand "${pendingShorthand.name}" was modified externally; skipping entire bundle restore`
        : hasUncertainOrUnreadable
          ? `Bundle contains uncertain declaration(s); skipping entire bundle restore`
          : `${conflictProps.length} declaration(s) in style bundle conflicted; skipping entire bundle restore`;

    return {
      status: 'conflict',
      mutated: false,
      uncertain: hasUncertainOrUnreadable,
      residualEntry: entry,
      resolvedProps: [],
      error: { code, message },
    };
  }

  // Commit phase: runs ONLY after the ENTIRE bundle passed preflight.
  let anyMutated = false;
  let clearedPendingPs = null;

  if (pendingShorthand) {
    const psName = pendingShorthand.name;
    const priorPs = HAS_OWN.call(pendingShorthand, 'original') ? pendingShorthand.original : null;
    try {
      if (priorPs && priorPs.existed) {
        el.style.setProperty(psName, priorPs.value, priorPs.priority);
      } else {
        el.style.removeProperty(psName);
      }
      anyMutated = true;
      const afterPs = readStylePropertySnapshot(el, psName);
      const psOk = priorPs && priorPs.existed
        ? stylePropertySnapshotsEqual(afterPs, priorPs)
        : !afterPs.existed;
      if (!psOk) {
        return {
          status: 'conflict',
          mutated: true,
          uncertain: true,
          residualEntry: { ...entry, uncertain: true },
          resolvedProps: [],
          error: {
            code: 'RESTORE_VERIFICATION_FAILED',
            message: `Pending shorthand "${psName}" did not restore cleanly`,
          },
        };
      }
      clearedPendingPs = {
        name: psName,
        hadPrior: Boolean(priorPs && priorPs.existed),
        expected: priorPs && priorPs.existed ? priorPs : { existed: false, value: '', priority: '' },
        removedApplied: pendingShorthand.applied,
      };
      pendingShorthand = null;
    } catch (err) {
      return {
        status: 'conflict',
        mutated: anyMutated,
        uncertain: true,
        residualEntry: { ...entry, uncertain: true },
        resolvedProps: [],
        error: { code: 'DOM_RESTORE_ERROR', message: getErrMessage(err) },
      };
    }
  }

  const resolvedProps = [];
  const retainedProps = [];
  const restoredForVerify = [];

  // Remove originally absent declarations FIRST in deterministic sorted order.
  for (const item of safeProps) {
    if (item.original.existed) continue;
    try {
      el.style.removeProperty(item.name);
      anyMutated = true;
      restoredForVerify.push(item);
    } catch (_) {
      retainedProps.push({ ...item, uncertain: true });
    }
  }

  // Restore originally present declarations SECOND in deterministic sorted order.
  for (const item of safeProps) {
    if (!item.original.existed) continue;
    try {
      el.style.setProperty(item.name, item.original.value, item.original.priority);
      anyMutated = true;
      restoredForVerify.push(item);
    } catch (_) {
      retainedProps.push({ ...item, uncertain: true });
    }
  }

  // Verify every restored declaration.
  for (const item of restoredForVerify) {
    try {
      const after = readStylePropertySnapshot(el, item.name);
      if (stylePropertySnapshotsEqual(after, item.original)) {
        resolvedProps.push(item.name);
      } else {
        retainedProps.push({ ...item, applied: after, uncertain: true });
      }
    } catch (_) {
      retainedProps.push({ ...item, uncertain: true });
    }
  }

  // Re-verify cleared pending shorthand was not disturbed by longhand restoration.
  // When removing a pending `var()` shorthand with no prior pending shorthand,
  // real Chromium synthesizes a concrete shorthand value (without `var()`) once
  // all original concrete longhands are restored.
  let pendingDrift = false;
  if (clearedPendingPs) {
    try {
      const psAfter = readStylePropertySnapshot(el, clearedPendingPs.name);
      if (clearedPendingPs.hadPrior) {
        if (!stylePropertySnapshotsEqual(psAfter, clearedPendingPs.expected)) {
          pendingDrift = true;
        }
      } else if (psAfter.existed) {
        const restoredConcreteLonghands =
          retainedProps.length === 0 && restoredForVerify.some((item) => item.original.existed);
        const isPendingReappeared =
          stylePropertySnapshotsEqual(psAfter, clearedPendingPs.removedApplied) ||
          containsVarCall(psAfter.value);
        if (isPendingReappeared || !restoredConcreteLonghands) {
          pendingDrift = true;
        }
      }
    } catch (_) {
      pendingDrift = true;
    }
  }

  retainedProps.sort((a, b) => compareNames(a.name, b.name));

  if (retainedProps.length === 0 && !pendingDrift) {
    cleanupEmptyStyleAttrIfAdded(el, entry.hadStyleAttr);
    return {
      status: 'restored',
      mutated: anyMutated,
      uncertain: false,
      residualEntry: null,
      resolvedProps,
    };
  }

  const residualEntry = retainedProps.length > 0
    ? {
        ...entry,
        pendingShorthand,
        props: retainedProps,
        uncertain: true,
      }
    : {
        ...entry,
        uncertain: true,
      };

  return {
    status: 'conflict',
    mutated: anyMutated,
    uncertain: true,
    residualEntry,
    resolvedProps,
    error: {
      code: 'RESTORE_VERIFICATION_FAILED',
      message: pendingDrift
        ? `Pending shorthand "${clearedPendingPs.name}" changed during bundle restoration`
        : `${retainedProps.length} declaration(s) in style bundle could not be safely verified after restore`,
    },
  };
}

/**
 * Safely restore a single visual/global journal entry using strict
 * pre-dereference validation, WeakRef lookup, uncertainty refusal, and
 * exact expected-state verification.
 */
export function restoreVisualJournalEntry(entry) {
  // Step 1: Validate ENTIRE entry BEFORE any deref(), connectivity check, or DOM mutation.
  const validation = validateVisualJournalEntry(entry);
  if (!validation.valid) {
    return {
      status: 'failed',
      mutated: false,
      uncertain: false,
      error: { code: validation.code, message: validation.message },
    };
  }

  // Step 2: Refuse unsafe restoration after uncertain outcomes.
  if (
    (HAS_OWN.call(entry, 'uncertain') && entry.uncertain === true) ||
    (HAS_OWN.call(entry, 'outcomeUnverified') && entry.outcomeUnverified === true)
  ) {
    return {
      status: 'conflict',
      mutated: false,
      uncertain: true,
      error: {
        code: 'UNCERTAIN_OUTCOME',
        message: `Skipping unsafe restore for "${entry.kind}" entry with uncertain mutation outcome`,
      },
    };
  }

  let el;
  try {
    el = entry.ref.deref() ?? null;
  } catch (err) {
    return {
      status: 'failed',
      mutated: false,
      uncertain: false,
      error: { code: 'INVALID_JOURNAL_ENTRY', message: `Failed to dereference WeakRef: ${getErrMessage(err)}` },
    };
  }

  if (!el) {
    return {
      status: 'failed',
      mutated: false,
      uncertain: false,
      error: { code: 'TARGET_GC', message: `Target "${entry.targetId}" is no longer available in memory` },
    };
  }

  const conn = checkElementConnected(el);
  if (!conn.ok) {
    return {
      status: 'failed',
      mutated: false,
      uncertain: false,
      error: { code: conn.code, message: conn.message },
    };
  }

  if (entry.kind === 'visualStyleBundle') {
    if (!isValidStyleElement(el)) {
      return {
        status: 'failed',
        mutated: false,
        uncertain: false,
        error: { code: 'INVALID_ELEMENT', message: 'Target element lacks required inline style APIs' },
      };
    }
    return restoreStyleBundle(el, entry);
  }

  if (entry.kind === 'visualStyleProp' || entry.kind === 'globalVar' || entry.kind === 'colorScheme') {
    const propName = entry.kind === 'visualStyleProp' ? entry.property : entry.name;
    if (!isValidStyleElement(el)) {
      return {
        status: 'failed',
        mutated: false,
        uncertain: false,
        error: { code: 'INVALID_ELEMENT', message: 'Target element lacks required inline style APIs' },
      };
    }

    const conflictCode = entry.kind === 'visualStyleProp'
      ? 'UNDO_STYLE_CONFLICT'
      : 'ROLLBACK_GLOBAL_VAR_CONFLICT';

    let mutationSucceeded = false;
    try {
      const current = readStylePropertySnapshot(el, propName);
      if (!stylePropertySnapshotsEqual(current, entry.applied)) {
        return {
          status: 'conflict',
          mutated: false,
          uncertain: false,
          error: {
            code: conflictCode,
            message: `Style property "${propName}" was modified externally; skipping overwrite`,
          },
        };
      }
      if (entry.original.existed) {
        el.style.setProperty(propName, entry.original.value, entry.original.priority);
      } else {
        el.style.removeProperty(propName);
        cleanupEmptyStyleAttrIfAdded(el, Boolean(entry.original.hadStyleAttr));
      }
      mutationSucceeded = true;
      const after = readStylePropertySnapshot(el, propName);
      if (!stylePropertySnapshotsEqual(after, entry.original)) {
        return {
          status: 'conflict',
          mutated: true,
          uncertain: true,
          residualEntry: { ...entry, uncertain: true },
          error: {
            code: 'RESTORE_VERIFICATION_FAILED',
            message: `Style property "${propName}" did not return to its original state`,
          },
        };
      }
      return { status: 'restored', mutated: true, uncertain: false };
    } catch (err) {
      let uncertain = mutationSucceeded;
      let mutated = mutationSucceeded;
      if (!mutationSucceeded) {
        try {
          const actual = readStylePropertySnapshot(el, propName);
          if (!stylePropertySnapshotsEqual(actual, entry.applied)) {
            mutated = true;
            uncertain = true;
          }
        } catch (_) {
          uncertain = true;
        }
      }
      return {
        status: uncertain ? 'conflict' : 'failed',
        mutated,
        uncertain,
        ...(uncertain ? { residualEntry: { ...entry, uncertain: true } } : {}),
        error: { code: 'DOM_RESTORE_ERROR', message: getErrMessage(err) },
      };
    }
  }

  if (entry.kind === 'visualClass') {
    if (!isValidClassElement(el)) {
      return {
        status: 'failed',
        mutated: false,
        uncertain: false,
        error: { code: 'INVALID_ELEMENT', message: 'Target element lacks classList APIs' },
      };
    }

    let mutationSucceeded = false;
    try {
      const currentPresent = Boolean(el.classList.contains(entry.className));
      if (currentPresent !== entry.expectedPresent) {
        return {
          status: 'conflict',
          mutated: false,
          uncertain: false,
          error: {
            code: 'UNDO_CLASS_CONFLICT',
            message: `Class "${entry.className}" was modified externally; skipping overwrite`,
          },
        };
      }
      if (entry.originalPresent) el.classList.add(entry.className);
      else el.classList.remove(entry.className);
      mutationSucceeded = true;
      const afterPresent = Boolean(el.classList.contains(entry.className));
      if (afterPresent !== entry.originalPresent) {
        return {
          status: 'conflict',
          mutated: true,
          uncertain: true,
          residualEntry: { ...entry, uncertain: true },
          error: {
            code: 'RESTORE_VERIFICATION_FAILED',
            message: `Class "${entry.className}" did not return to its original presence`,
          },
        };
      }
      if (!entry.originalPresent && entry.hadClassAttr === false) {
        const cleanup = cleanupEmptyClassAttrIfAdded(el, entry.hadClassAttr);
        if (!cleanup.ok) {
          return {
            status: 'conflict',
            mutated: true,
            uncertain: true,
            residualEntry: { ...entry, expectedPresent: afterPresent, uncertain: true },
            error: cleanup.error,
          };
        }
      }
      return { status: 'restored', mutated: true, uncertain: false };
    } catch (err) {
      let uncertain = mutationSucceeded;
      let mutated = mutationSucceeded;
      if (!mutationSucceeded) {
        try {
          if (Boolean(el.classList.contains(entry.className)) !== entry.expectedPresent) {
            mutated = true;
            uncertain = true;
          }
        } catch (_) {
          uncertain = true;
        }
      }
      return {
        status: uncertain ? 'conflict' : 'failed',
        mutated,
        uncertain,
        ...(uncertain ? { residualEntry: { ...entry, uncertain: true } } : {}),
        error: { code: 'DOM_RESTORE_ERROR', message: getErrMessage(err) },
      };
    }
  }

  // visualAttr
  if (!isValidAttrElement(el)) {
    return {
      status: 'failed',
      mutated: false,
      uncertain: false,
      error: { code: 'INVALID_ELEMENT', message: 'Target element lacks attribute APIs' },
    };
  }

  let mutationSucceeded = false;
  try {
    const current = readAttrSnapshot(el, entry.name);
    if (!attrSnapshotsEqual(current, entry.expected)) {
      return {
        status: 'conflict',
        mutated: false,
        uncertain: false,
        error: {
          code: 'UNDO_ATTR_CONFLICT',
          message: `Attribute "${entry.name}" was modified externally; skipping overwrite`,
        },
      };
    }
    if (entry.original.existed) el.setAttribute(entry.name, entry.original.value);
    else el.removeAttribute(entry.name);
    mutationSucceeded = true;
    const after = readAttrSnapshot(el, entry.name);
    if (!attrSnapshotsEqual(after, entry.original)) {
      return {
        status: 'conflict',
        mutated: true,
        uncertain: true,
        residualEntry: { ...entry, uncertain: true },
        error: {
          code: 'RESTORE_VERIFICATION_FAILED',
          message: `Attribute "${entry.name}" did not return to its original state`,
        },
      };
    }
    return { status: 'restored', mutated: true, uncertain: false };
  } catch (err) {
    let uncertain = mutationSucceeded;
    let mutated = mutationSucceeded;
    if (!mutationSucceeded) {
      try {
        if (!attrSnapshotsEqual(readAttrSnapshot(el, entry.name), entry.expected)) {
          mutated = true;
          uncertain = true;
        }
      } catch (_) {
        uncertain = true;
      }
    }
    return {
      status: uncertain ? 'conflict' : 'failed',
      mutated,
      uncertain,
      ...(uncertain ? { residualEntry: { ...entry, uncertain: true } } : {}),
      error: { code: 'DOM_RESTORE_ERROR', message: getErrMessage(err) },
    };
  }
}
