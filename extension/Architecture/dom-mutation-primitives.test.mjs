import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_STYLE_PROPERTIES,
} from './transform-plan.js';
import {
  SUPPORTED_SHORTHAND_PROPERTIES,
  DEFERRED_SHORTHAND_PROPERTIES,
  camelToKebab,
  readStyleSnapshot,
  styleSnapshotsEqual,
  readStylePropertySnapshot,
  stylePropertySnapshotsEqual,
  readAllInlineStyleDeclarations,
  readAttrSnapshot,
  attrSnapshotsEqual,
  isValidStylePropertySnapshot,
  validateVisualJournalEntry,
  resolveMixedTarget,
  applyStyleSetPrimitive,
  applyClassPrimitive,
  applyAttrPrimitive,
  applyGlobalVarPrimitive,
  applyColorSchemePrimitive,
  restoreVisualJournalEntry,
} from './dom-mutation-primitives.js';

const SIDES = ['top', 'right', 'bottom', 'left'];

/**
 * Expand a small subset of shorthands to mimic CSSOM longhand expansion for
 * Chromium-independent unit testing. Real Chromium CSSOM normalization
 * (e.g. `border-image-*`, `background-position-x/y`, `border-radius`,
 * native pending-substitution `var()`) is explicitly deferred to P3.3d.
 */
function expandFakeShorthand(name, value, priority) {
  const v = String(value).trim();
  const isVar = /\bvar\s*\(/i.test(v);

  if (name === 'margin' || name === 'padding') {
    const longhands = SIDES.map((s) => `${name}-${s}`);
    if (isVar) {
      return { clear: longhands, set: [[name, v, priority]] };
    }
    const parts = v.split(/\s+/);
    const [t, r, b, l] =
      parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]]
        : parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]]
          : parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]]
            : [parts[0], parts[1], parts[2], parts[3]];
    return {
      clear: [name],
      set: [
        [`${name}-top`, t, priority],
        [`${name}-right`, r, priority],
        [`${name}-bottom`, b, priority],
        [`${name}-left`, l, priority],
      ],
    };
  }

  if (name === 'border') {
    const longhands = [];
    for (const s of SIDES) {
      longhands.push(`border-${s}-width`, `border-${s}-style`, `border-${s}-color`);
    }
    if (isVar) {
      return { clear: longhands, set: [[name, v, priority]] };
    }
    const parts = v.split(/\s+/);
    const [w = 'medium', st = 'none', c = 'currentcolor'] = parts;
    const set = [];
    for (const s of SIDES) {
      set.push([`border-${s}-width`, w, priority]);
      set.push([`border-${s}-style`, st, priority]);
      set.push([`border-${s}-color`, c, priority]);
    }
    return { clear: [name], set };
  }

  if (name === 'border-color') {
    const longhands = SIDES.map((s) => `border-${s}-color`);
    if (isVar) {
      return { clear: longhands, set: [[name, v, priority]] };
    }
    return {
      clear: [name],
      set: longhands.map((lh) => [lh, v, priority]),
    };
  }

  if (name === 'background') {
    const longhands = ['background-color', 'background-image', 'background-repeat', 'background-size'];
    if (isVar) {
      return { clear: longhands, set: [[name, v, priority]] };
    }
    return {
      clear: [name],
      set: [
        ['background-color', v, priority],
        ['background-image', 'none', priority],
        ['background-repeat', 'repeat', priority],
        ['background-size', 'auto', priority],
      ],
    };
  }

  return null;
}

function createFakeElement(
  tag = 'div',
  {
    connected = true,
    initialStyles = {},
    initialClasses = [],
    initialAttrs = {},
    indexedStyle = true,
    expandShorthands = true,
  } = {}
) {
  const styleMap = new Map(); // kebab -> { value, priority }
  for (const [k, v] of Object.entries(initialStyles)) {
    if (typeof v === 'string') styleMap.set(k, { value: v, priority: '' });
    else styleMap.set(k, { value: v.value, priority: v.priority || '' });
  }
  const classSet = new Set(initialClasses);
  const attrMap = new Map(Object.entries(initialAttrs));
  let hasEmptyStyleAttr = Object.prototype.hasOwnProperty.call(initialAttrs, 'style') && initialAttrs.style === '';
  let rawCustomStyleAttr = null; // lets tests inject invalid/non-empty raw style text

  const syncStyleAttr = () => {
    if (rawCustomStyleAttr !== null) {
      attrMap.set('style', rawCustomStyleAttr);
      return;
    }
    if (styleMap.size === 0) {
      if (hasEmptyStyleAttr) attrMap.set('style', '');
      else attrMap.delete('style');
      return;
    }
    hasEmptyStyleAttr = false;
    const css = [...styleMap.entries()]
      .map(([k, { value, priority }]) => `${k}: ${value}${priority ? ` !${priority}` : ''}`)
      .join('; ');
    attrMap.set('style', css);
  };
  if (styleMap.size > 0 && !Object.prototype.hasOwnProperty.call(initialAttrs, 'style')) {
    syncStyleAttr();
  } else if (styleMap.size > 0) {
    syncStyleAttr();
  }

  const applyRawSet = (name, value, priority = '') => {
    const pri = String(priority || '');
    if (value === '') {
      styleMap.delete(name);
    } else if (expandShorthands) {
      const exp = expandFakeShorthand(name, value, pri);
      if (exp) {
        for (const k of exp.clear) styleMap.delete(k);
        for (const [k, v, p] of exp.set) styleMap.set(k, { value: String(v), priority: String(p || '') });
      } else {
        styleMap.set(name, { value: String(value), priority: pri });
      }
    } else {
      styleMap.set(name, { value: String(value), priority: pri });
    }
    rawCustomStyleAttr = null;
    syncStyleAttr();
  };

  const applyRawRemove = (name) => {
    styleMap.delete(name);
    if (expandShorthands && (name === 'margin' || name === 'padding')) {
      for (const s of SIDES) styleMap.delete(`${name}-${s}`);
    }
    if (expandShorthands && name === 'border') {
      for (const s of SIDES) {
        styleMap.delete(`border-${s}-width`);
        styleMap.delete(`border-${s}-style`);
        styleMap.delete(`border-${s}-color`);
      }
    }
    if (expandShorthands && name === 'background') {
      styleMap.delete('background-color');
      styleMap.delete('background-image');
      styleMap.delete('background-repeat');
      styleMap.delete('background-size');
    }
    if (rawCustomStyleAttr === null) {
      hasEmptyStyleAttr = styleMap.size === 0;
    }
    syncStyleAttr();
  };

  const styleObj = {
    get cssText() {
      return attrMap.get('style') || '';
    },
    getPropertyValue(name) {
      if (el.__onGetPropertyValue) return el.__onGetPropertyValue(name, styleMap.has(name) ? styleMap.get(name).value : '');
      return styleMap.has(name) ? styleMap.get(name).value : '';
    },
    getPropertyPriority(name) {
      if (el.__onGetPropertyPriority) return el.__onGetPropertyPriority(name, styleMap.has(name) ? styleMap.get(name).priority : '');
      return styleMap.has(name) ? styleMap.get(name).priority : '';
    },
    setProperty(name, value, priority = '') {
      const mutate = () => applyRawSet(name, value, priority);
      if (el.__onSetProperty) el.__onSetProperty(name, value, priority, mutate, styleMap);
      else mutate();
    },
    removeProperty(name) {
      const mutate = () => applyRawRemove(name);
      if (el.__onRemoveProperty) el.__onRemoveProperty(name, mutate, styleMap);
      else mutate();
    },
  };

  if (indexedStyle) {
    Object.defineProperty(styleObj, 'length', {
      enumerable: true,
      get() {
        return styleMap.size;
      },
    });
    styleObj.item = (index) => {
      const keys = [...styleMap.keys()];
      return keys[index] ?? '';
    };
  }

  const styleProxy = indexedStyle
    ? new Proxy(styleObj, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            const keys = [...styleMap.keys()];
            return keys[Number(prop)];
          }
          return Reflect.get(target, prop, receiver);
        },
      })
    : styleObj;

  const el = {
    tagName: tag.toUpperCase(),
    isConnected: connected,
    style: styleProxy,
    __setRawStyleAttr(rawText) {
      rawCustomStyleAttr = rawText;
      attrMap.set('style', rawText);
    },
    __directStyleMap: styleMap,
    classList: {
      contains(name) {
        if (el.__onContainsClass) return el.__onContainsClass(name, classSet.has(name));
        return classSet.has(name);
      },
      add(name) {
        if (el.__onAddClass) el.__onAddClass(name, () => classSet.add(name));
        else classSet.add(name);
      },
      remove(name) {
        if (el.__onRemoveClass) el.__onRemoveClass(name, () => classSet.delete(name));
        else classSet.delete(name);
      },
    },
    hasAttribute(name) {
      return attrMap.has(name);
    },
    getAttribute(name) {
      return attrMap.has(name) ? attrMap.get(name) : null;
    },
    setAttribute(name, value) {
      const mutate = () => {
        if (name === 'style') {
          rawCustomStyleAttr = String(value);
          hasEmptyStyleAttr = String(value) === '';
        }
        attrMap.set(name, String(value));
      };
      if (el.__onSetAttribute) el.__onSetAttribute(name, value, mutate);
      else mutate();
    },
    removeAttribute(name) {
      const mutate = () => {
        if (name === 'style') {
          styleMap.clear();
          hasEmptyStyleAttr = false;
          rawCustomStyleAttr = null;
        }
        attrMap.delete(name);
      };
      if (el.__onRemoveAttribute) el.__onRemoveAttribute(name, mutate);
      else mutate();
    },
  };
  return el;
}

describe('dom-mutation-primitives.js (Stage P3.2 baseline)', () => {
  it('resolves e targets exclusively via registry and c targets exclusively via runtimeContainers', () => {
    const siteEl = createFakeElement('article');
    const containerEl = createFakeElement('section');
    const disconnectedEl = createFakeElement('div', { connected: false });

    let registryQueries = 0;
    const registry = {
      epoch: 4,
      resolve(id) {
        registryQueries++;
        if (id === 'e1') return siteEl;
        if (id === 'e2') return disconnectedEl;
        if (id === 'e9') throw new Error('registry boom');
        return null;
      },
    };
    const runtimeContainers = new Map([
      ['c1', containerEl],
      ['c2', disconnectedEl],
    ]);

    const cRes = resolveMixedTarget('c1', { registry, runtimeContainers });
    assert.equal(cRes.ok, true);
    assert.equal(cRes.targetKind, 'container');
    assert.equal(cRes.el, containerEl);
    assert.equal(registryQueries, 0, 'c target must never query registry');

    const eRes = resolveMixedTarget('e1', { registry, runtimeContainers });
    assert.equal(eRes.ok, true);
    assert.equal(eRes.targetKind, 'site');
    assert.equal(eRes.el, siteEl);
    assert.equal(registryQueries, 1);

    assert.equal(resolveMixedTarget('e2', { registry, runtimeContainers }).error.code, 'TARGET_DISCONNECTED');
    assert.equal(resolveMixedTarget('c2', { registry, runtimeContainers }).error.code, 'TARGET_DISCONNECTED');
    assert.equal(resolveMixedTarget('e9', { registry, runtimeContainers }).error.code, 'REGISTRY_RESOLVE_ERROR');
    assert.equal(resolveMixedTarget('e3', { registry, runtimeContainers }).error.code, 'TARGET_NOT_FOUND');
    assert.equal(resolveMixedTarget('c3', { registry, runtimeContainers }).error.code, 'TARGET_NOT_FOUND');
    assert.equal(resolveMixedTarget('x1', { registry, runtimeContainers }).error.code, 'INVALID_TARGET_ID');
    assert.equal(resolveMixedTarget('c1', { registry }).error.code, 'MISSING_CONTAINER_STORE');
    assert.equal(resolveMixedTarget('e1', { runtimeContainers }).error.code, 'MISSING_REGISTRY');
    assert.equal(resolveMixedTarget('e1', Object.defineProperty({}, 'registry', { enumerable: true, get() { throw new Error('getter boom'); } })).error.code, 'INVALID_CONTEXT');
  });

  it('supports property-level style round-trips, preserves unrelated external edits, and unwinds chained writes', () => {
    const el = createFakeElement('div');
    assert.equal(camelToKebab('backgroundColor'), 'background-color');
    assert.equal(camelToKebab('color'), 'color');
    assert.equal(camelToKebab('--tx-bg'), '--tx-bg');
    assert.equal(camelToKebab('webkitFontSmoothing'), '-webkit-font-smoothing');
    assert.equal(camelToKebab('mozOsxFontSmoothing'), '-moz-osx-font-smoothing');
    assert.equal(camelToKebab('msOverflowStyle'), '-ms-overflow-style');
    assert.equal(camelToKebab('-webkit-font-smoothing'), '-webkit-font-smoothing');

    // Regression: vendor-prefixed style applies and restores using `-webkit-font-smoothing`
    const vendorEl = createFakeElement('body');
    const vr = applyStyleSetPrimitive(vendorEl, 'e1', 'site', { webkitFontSmoothing: 'antialiased' }, { operationId: 'op-vendor' });
    assert.equal(vr.ok, true);
    assert.equal(vr.status, 'applied');
    assert.equal(vendorEl.style.getPropertyValue('-webkit-font-smoothing'), 'antialiased');
    assert.equal(vendorEl.style.getPropertyValue('webkit-font-smoothing'), '');
    assert.equal(vr.journalEntries[0].property, '-webkit-font-smoothing');
    const vRestore = restoreVisualJournalEntry(vr.journalEntries[0]);
    assert.equal(vRestore.status, 'restored');
    assert.equal(vendorEl.style.getPropertyValue('-webkit-font-smoothing'), '');

    const r1 = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'red', backgroundColor: '#111' }, { operationId: 'op1' });
    assert.equal(r1.ok, true);
    assert.equal(r1.status, 'applied');
    assert.equal(r1.journalEntries.length, 2);
    assert.equal(r1.journalEntries[0].kind, 'visualStyleProp');
    assert.equal(el.style.getPropertyValue('color'), 'red');
    assert.equal(el.style.getPropertyValue('background-color'), '#111');

    // Second write to `color` (chained original -> red -> green)
    const r2 = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'green' }, { operationId: 'op2' });
    assert.equal(r2.ok, true);
    assert.equal(r2.journalEntries.length, 1);
    assert.equal(el.style.getPropertyValue('color'), 'green');

    // No-op write produces no journal entry
    const noop = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'green' }, { operationId: 'op3' });
    assert.equal(noop.ok, true);
    assert.equal(noop.status, 'noop');
    assert.equal(noop.journalEntries.length, 0);

    // Unrelated external website style change MUST survive reverse restoration!
    el.style.setProperty('margin-top', '24px');

    const res2 = restoreVisualJournalEntry(r2.journalEntries[0]);
    assert.equal(res2.status, 'restored');
    assert.equal(el.style.getPropertyValue('color'), 'red');
    assert.equal(el.style.getPropertyValue('margin-top'), '24px');

    const res1Color = restoreVisualJournalEntry(r1.journalEntries[0]);
    const res1Bg = restoreVisualJournalEntry(r1.journalEntries[1]);
    assert.equal(res1Color.status, 'restored');
    assert.equal(res1Bg.status, 'restored');
    assert.equal(el.style.getPropertyValue('color'), '');
    assert.equal(el.style.getPropertyValue('background-color'), '');
    assert.equal(el.style.getPropertyValue('margin-top'), '24px', 'unrelated external style change must remain intact');

    // Clean style attribute removal when original element had no style attr and no external edits
    const cleanEl = createFakeElement('p');
    assert.equal(cleanEl.hasAttribute('style'), false);
    const cleanApply = applyStyleSetPrimitive(cleanEl, 'e2', 'site', { padding: '4px' });
    assert.equal(cleanApply.journalEntries[0].kind, 'visualStyleBundle');
    assert.equal(cleanEl.hasAttribute('style'), true);
    assert.equal(restoreVisualJournalEntry(cleanApply.journalEntries[0]).status, 'restored');
    assert.equal(cleanEl.hasAttribute('style'), false);

    // External edit on same property triggers conflict without overwriting
    const conflictEl = createFakeElement('div');
    const cApply = applyStyleSetPrimitive(conflictEl, 'e3', 'site', { color: 'purple' });
    conflictEl.style.setProperty('color', 'gold');
    const cRestore = restoreVisualJournalEntry(cApply.journalEntries[0]);
    assert.equal(cRestore.status, 'conflict');
    assert.equal(cRestore.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(conflictEl.style.getPropertyValue('color'), 'gold');

    // Pure snapshot helpers check
    assert.equal(styleSnapshotsEqual(readStyleSnapshot(conflictEl), readStyleSnapshot(conflictEl)), true);
    assert.equal(stylePropertySnapshotsEqual(readStylePropertySnapshot(conflictEl, 'color'), { existed: true, value: 'gold', priority: '' }), true);
  });

  it('handles class and attribute round-trips, absent vs empty string, and chained reverse unwind', () => {
    const el = createFakeElement('section', { initialClasses: ['base'], initialAttrs: { 'data-empty': '' } });

    assert.equal(applyClassPrimitive(el, 'e1', 'site', 'add', 'base').status, 'noop');
    const addC = applyClassPrimitive(el, 'e1', 'site', 'add', 'active');
    assert.equal(addC.status, 'applied');
    assert.equal(el.classList.contains('active'), true);
    const remC = applyClassPrimitive(el, 'e1', 'site', 'remove', 'active');
    assert.equal(remC.status, 'applied');
    assert.equal(el.classList.contains('active'), false);
    assert.equal(restoreVisualJournalEntry(remC.journalEntry).status, 'restored');
    assert.equal(el.classList.contains('active'), true);
    assert.equal(restoreVisualJournalEntry(addC.journalEntry).status, 'restored');
    assert.equal(el.classList.contains('active'), false);

    assert.deepEqual(readAttrSnapshot(el, 'data-missing'), { existed: false, value: null });
    assert.deepEqual(readAttrSnapshot(el, 'data-empty'), { existed: true, value: '' });
    assert.equal(attrSnapshotsEqual(readAttrSnapshot(el, 'data-missing'), readAttrSnapshot(el, 'data-empty')), false);

    const a1 = applyAttrPrimitive(el, 'e1', 'site', 'set', 'data-empty', 'v1');
    const a2 = applyAttrPrimitive(el, 'e1', 'site', 'remove', 'data-empty');
    assert.equal(el.hasAttribute('data-empty'), false);
    assert.equal(restoreVisualJournalEntry(a2.journalEntry).status, 'restored');
    assert.equal(el.getAttribute('data-empty'), 'v1');
    assert.equal(restoreVisualJournalEntry(a1.journalEntry).status, 'restored');
    assert.equal(el.hasAttribute('data-empty'), true);
    assert.equal(el.getAttribute('data-empty'), '');

    const missingApply = applyAttrPrimitive(el, 'e1', 'site', 'set', 'aria-label', 'Hero');
    assert.equal(restoreVisualJournalEntry(missingApply.journalEntry).status, 'restored');
    assert.equal(el.hasAttribute('aria-label'), false);
  });

  it('handles mutation-then-throw, unreadable post-mutation state, and refuses unsafe restore when uncertain', () => {
    const el = createFakeElement('div');
    el.__onSetProperty = (_name, _value, _pri, mutate) => {
      mutate();
      throw new Error('post-set boom');
    };
    const styleThrow = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'cyan' });
    assert.equal(styleThrow.ok, false);
    assert.equal(styleThrow.changed, true);
    assert.equal(styleThrow.uncertain, true);
    assert.equal(styleThrow.journalEntries.length, 1);
    assert.equal(styleThrow.journalEntries[0].uncertain, true);
    assert.equal(el.style.getPropertyValue('color'), 'cyan');
    const refused = restoreVisualJournalEntry(styleThrow.journalEntries[0]);
    assert.equal(refused.status, 'conflict');
    assert.equal(refused.error.code, 'UNCERTAIN_OUTCOME');
    assert.equal(el.style.getPropertyValue('color'), 'cyan');

    const el2 = createFakeElement('div');
    let throwOnRead = false;
    el2.__onAddClass = (_name, mutate) => {
      mutate();
      throwOnRead = true;
      throw new Error('add boom');
    };
    el2.__onContainsClass = (_name, val) => {
      if (throwOnRead) throw new Error('read boom');
      return val;
    };
    const clsThrow = applyClassPrimitive(el2, 'e2', 'site', 'add', 'x');
    assert.equal(clsThrow.ok, false);
    assert.equal(clsThrow.uncertain, true);
    assert.equal(clsThrow.journalEntry.uncertain, true);
    assert.equal(restoreVisualJournalEntry(clsThrow.journalEntry).error.code, 'UNCERTAIN_OUTCOME');
  });

  it('handles global CSS variables with priority conflict checks and colorScheme auto removal', () => {
    const root = createFakeElement('html', {
      initialStyles: {
        '--bg': { value: '#ffffff', priority: 'important' },
        'color-scheme': { value: 'light', priority: 'important' },
      },
    });

    assert.equal(applyGlobalVarPrimitive(root, '--bad', 'red !important').error.code, 'INVALID_STYLE_PRIORITY');

    const g1 = applyGlobalVarPrimitive(root, '--bg', '#0f172a');
    assert.equal(g1.status, 'applied');
    assert.equal(root.style.getPropertyValue('--bg'), '#0f172a');
    assert.equal(root.style.getPropertyPriority('--bg'), '');
    assert.equal(restoreVisualJournalEntry(g1.journalEntry).status, 'restored');
    assert.equal(root.style.getPropertyValue('--bg'), '#ffffff');
    assert.equal(root.style.getPropertyPriority('--bg'), 'important');

    const g2 = applyGlobalVarPrimitive(root, '--accent', '#7c3aed');
    root.style.setProperty('--accent', '#7c3aed', 'important');
    const g2Restore = restoreVisualJournalEntry(g2.journalEntry);
    assert.equal(g2Restore.status, 'conflict');
    assert.equal(g2Restore.error.code, 'ROLLBACK_GLOBAL_VAR_CONFLICT');
    assert.equal(root.style.getPropertyPriority('--accent'), 'important');

    const csAuto = applyColorSchemePrimitive(root, 'auto');
    assert.equal(csAuto.status, 'applied');
    assert.equal(root.style.getPropertyValue('color-scheme'), '');
    assert.equal(restoreVisualJournalEntry(csAuto.journalEntry).status, 'restored');
    assert.equal(root.style.getPropertyValue('color-scheme'), 'light');
    assert.equal(root.style.getPropertyPriority('color-scheme'), 'important');

    assert.equal(applyColorSchemePrimitive(root, 'neon').error.code, 'INVALID_COLOR_SCHEME');
  });

  it('handles WeakRef GC, disconnected targets, and malformed journal entries safely', () => {
    const el = createFakeElement('div');
    const apply = applyClassPrimitive(el, 'e1', 'site', 'add', 'demo');

    const gcEntry = { ...apply.journalEntry, ref: { deref() { return undefined; } } };
    const gcRes = restoreVisualJournalEntry(gcEntry);
    assert.equal(gcRes.status, 'failed');
    assert.equal(gcRes.error.code, 'TARGET_GC');

    el.isConnected = false;
    const discRes = restoreVisualJournalEntry(apply.journalEntry);
    assert.equal(discRes.status, 'failed');
    assert.equal(discRes.error.code, 'TARGET_DISCONNECTED');

    el.isConnected = true;
    assert.equal(restoreVisualJournalEntry(null).error.code, 'INVALID_JOURNAL_ENTRY');
    assert.equal(restoreVisualJournalEntry({ kind: 'unknown', ref: new WeakRef(el) }).error.code, 'UNKNOWN_JOURNAL_KIND');
    assert.equal(restoreVisualJournalEntry({ kind: 'visualAttr', name: 'x', ref: new WeakRef(el) }).error.code, 'INVALID_JOURNAL_ENTRY');
  });
});

describe('dom-mutation-primitives.js (Stage P3.3a hardening & visualStyleBundle)', () => {
  it('aligns shorthand constants with ALLOWED_STYLE_PROPERTIES and defers transition/animation', () => {
    for (const s of SUPPORTED_SHORTHAND_PROPERTIES) {
      assert.equal(ALLOWED_STYLE_PROPERTIES.has(s), true, `supported shorthand "${s}" must be allowlisted`);
    }
    assert.deepEqual([...DEFERRED_SHORTHAND_PROPERTIES], ['transition', 'animation']);
    for (const d of DEFERRED_SHORTHAND_PROPERTIES) {
      assert.equal(ALLOWED_STYLE_PROPERTIES.has(d), true);
    }

    const el = createFakeElement('div');
    for (const prop of ['transition', 'animation']) {
      const res = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'red', [prop]: 'all 1s' });
      assert.equal(res.ok, false);
      assert.equal(res.changed, false);
      assert.equal(res.error.code, 'DEFERRED_STYLE_SHORTHAND');
      assert.equal(el.style.getPropertyValue('color'), '', 'validation must reject before mutating earlier props');
    }

    // Non-allowlisted property rejected
    const bad = applyStyleSetPrimitive(el, 'e1', 'site', { content: '"hi"' });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'DISALLOWED_CSS_PROPERTY');
  });

  it('rejects shorthands on non-indexed style objects with SHORTHAND_DIFF_UNAVAILABLE', () => {
    const el = createFakeElement('div', { indexedStyle: false });
    assert.equal(readAllInlineStyleDeclarations(el), null);

    const res = applyStyleSetPrimitive(el, 'e1', 'site', { border: '1px solid red' });
    assert.equal(res.ok, false);
    assert.equal(res.changed, false);
    assert.equal(res.error.code, 'SHORTHAND_DIFF_UNAVAILABLE');
    assert.equal(el.hasAttribute('style'), false);

    // Simple non-shorthand property still works on non-indexed fake DOMs
    const simple = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'teal' });
    assert.equal(simple.ok, true);
    assert.equal(simple.journalEntries[0].kind, 'visualStyleProp');
  });

  it('restores border-top-color: blue after border: 1px solid red and removes all other border longhands', () => {
    const el = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const apply = applyStyleSetPrimitive(el, 'e1', 'site', { border: '1px solid red' }, { entryId: 'j-border' });
    assert.equal(apply.ok, true);
    assert.equal(apply.journalEntries.length, 1);
    const bundle = apply.journalEntries[0];
    assert.equal(bundle.kind, 'visualStyleBundle');
    assert.equal(bundle.entryId, 'j-border');
    assert.equal(bundle.hadStyleAttr, true);
    assert.equal(bundle.pendingShorthand, null);
    assert.equal(bundle.props.length, 12);

    // Deterministic sorted order
    const names = bundle.props.map((p) => p.name);
    assert.deepEqual(names, [...names].sort());

    assert.equal(el.style.getPropertyValue('border-top-color'), 'red');
    assert.equal(el.style.getPropertyValue('border-right-width'), '1px');

    const restore = restoreVisualJournalEntry(bundle);
    assert.equal(restore.status, 'restored');
    assert.equal(restore.residualEntry, null);
    assert.equal(restore.resolvedProps.length, 12);
    assert.equal(el.style.getPropertyValue('border-top-color'), 'blue');
    assert.equal(el.style.getPropertyValue('border-top-width'), '');
    assert.equal(el.style.getPropertyValue('border-right-color'), '');
    assert.equal(el.style.getPropertyValue('border-bottom-style'), '');
    assert.equal(el.style.getPropertyValue('border-left-width'), '');
  });

  it('restores margin-top: 20px after margin: 0 while preserving unrelated external color: green', () => {
    const el = createFakeElement('section', { initialStyles: { 'margin-top': '20px' } });
    const apply = applyStyleSetPrimitive(el, 'c1', 'container', { margin: '0' });
    assert.equal(apply.ok, true);
    const bundle = apply.journalEntries[0];
    assert.equal(bundle.kind, 'visualStyleBundle');
    assert.equal(bundle.targetKind, 'container');
    assert.equal(bundle.targetId, 'c1');

    // Unrelated external website declaration
    el.style.setProperty('color', 'green');

    const restore = restoreVisualJournalEntry(bundle);
    assert.equal(restore.status, 'restored');
    assert.equal(el.style.getPropertyValue('margin-top'), '20px');
    assert.equal(el.style.getPropertyValue('margin-right'), '');
    assert.equal(el.style.getPropertyValue('margin-bottom'), '');
    assert.equal(el.style.getPropertyValue('margin-left'), '');
    assert.equal(el.style.getPropertyValue('color'), 'green');
  });

  it('atomically refuses bundle restore when one affected longhand is externally modified (zero writes)', () => {
    const el = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const apply = applyStyleSetPrimitive(el, 'e1', 'site', { border: '1px solid red' });
    const bundle = apply.journalEntries[0];

    // External edit on a single longhand
    el.style.setProperty('border-right-color', 'yellow');

    let writeCalls = 0;
    el.__onSetProperty = (_n, _v, _p, mutate) => { writeCalls++; mutate(); };
    el.__onRemoveProperty = (_n, mutate) => { writeCalls++; mutate(); };

    const restore = restoreVisualJournalEntry(bundle);
    assert.equal(restore.status, 'conflict');
    assert.equal(restore.mutated, false);
    assert.equal(restore.uncertain, false);
    assert.equal(restore.error.code, 'UNDO_STYLE_CONFLICT');
    assert.deepEqual(restore.resolvedProps, []);
    assert.equal(restore.residualEntry, bundle);
    assert.equal(writeCalls, 0, 'must perform zero DOM writes on conflict');

    // Exact DOM state untouched
    assert.equal(el.style.getPropertyValue('border-top-color'), 'red');
    assert.equal(el.style.getPropertyValue('border-left-width'), '1px');
    assert.equal(el.style.getPropertyValue('border-right-color'), 'yellow');

    // Retry when external edit reverts to applied value restores ENTIRE bundle cleanly
    el.__onSetProperty = null;
    el.__onRemoveProperty = null;
    el.style.setProperty('border-right-color', 'red');
    const retry = restoreVisualJournalEntry(restore.residualEntry);
    assert.equal(retry.status, 'restored');
    assert.equal(retry.mutated, true);
    assert.equal(retry.residualEntry, null);
    assert.equal(retry.resolvedProps.length, 12);
    assert.equal(el.style.getPropertyValue('border-top-color'), 'blue');
    assert.equal(el.style.getPropertyValue('border-right-color'), '');
    assert.equal(el.style.getPropertyValue('border-left-width'), '');
  });

  it('unwinds overlapping shorthand/longhand sequences cleanly in strict reverse order', () => {
    const sequences = [
      { initial: {}, first: { padding: '12px' }, second: { paddingTop: '24px' }, checkMid: ['padding-top', '12px'], checkEnd: ['padding-top', ''] },
      { initial: { 'margin-top': '10px' }, first: { marginTop: '18px' }, second: { margin: '4px' }, checkMid: ['margin-top', '18px'], checkEnd: ['margin-top', '10px'] },
      { initial: { 'border-top-color': 'navy' }, first: { border: '2px dashed black' }, second: { borderColor: 'orange' }, checkMid: ['border-top-color', 'black'], checkEnd: ['border-top-color', 'navy'] },
      { initial: { 'background-color': '#eee' }, first: { background: '#222' }, second: { backgroundColor: '#444' }, checkMid: ['background-color', '#222'], checkEnd: ['background-color', '#eee'] },
    ];

    for (const seq of sequences) {
      const el = createFakeElement('div', { initialStyles: seq.initial });
      const r1 = applyStyleSetPrimitive(el, 'e1', 'site', seq.first);
      const r2 = applyStyleSetPrimitive(el, 'e1', 'site', seq.second);
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);

      for (const entry of [...r2.journalEntries].reverse()) {
        assert.equal(restoreVisualJournalEntry(entry).status, 'restored');
      }
      assert.equal(el.style.getPropertyValue(seq.checkMid[0]), seq.checkMid[1]);

      for (const entry of [...r1.journalEntries].reverse()) {
        assert.equal(restoreVisualJournalEntry(entry).status, 'restored');
      }
      assert.equal(el.style.getPropertyValue(seq.checkEnd[0]), seq.checkEnd[1]);
    }
  });

  it('restores original !important priorities accurately and rejects !important in input values', () => {
    const el = createFakeElement('div', {
      initialStyles: {
        'margin-top': { value: '15px', priority: 'important' },
        color: { value: 'crimson', priority: 'important' },
      },
    });

    assert.equal(applyStyleSetPrimitive(el, 'e1', 'site', { color: 'blue !important' }).error.code, 'INVALID_STYLE_PRIORITY');
    assert.equal(applyStyleSetPrimitive(el, 'e1', 'site', { margin: '0 !important' }).error.code, 'INVALID_STYLE_PRIORITY');

    const r = applyStyleSetPrimitive(el, 'e1', 'site', { margin: '0', color: 'black' });
    assert.equal(r.ok, true);
    assert.equal(el.style.getPropertyValue('margin-top'), '0');
    assert.equal(el.style.getPropertyPriority('margin-top'), '');
    assert.equal(el.style.getPropertyPriority('color'), '');

    for (const entry of [...r.journalEntries].reverse()) {
      assert.equal(restoreVisualJournalEntry(entry).status, 'restored');
    }
    assert.equal(el.style.getPropertyValue('margin-top'), '15px');
    assert.equal(el.style.getPropertyPriority('margin-top'), 'important');
    assert.equal(el.style.getPropertyValue('color'), 'crimson');
    assert.equal(el.style.getPropertyPriority('color'), 'important');
  });

  it('preserves present-but-empty style attr, external props, and unparsed non-empty style text', () => {
    // 1. Present-but-empty style attribute stays present after restore
    const emptyAttrEl = createFakeElement('div', { initialAttrs: { style: '' } });
    assert.equal(emptyAttrEl.hasAttribute('style'), true);
    const e1 = applyStyleSetPrimitive(emptyAttrEl, 'e1', 'site', { padding: '8px' });
    assert.equal(e1.journalEntries[0].hadStyleAttr, true);
    assert.equal(restoreVisualJournalEntry(e1.journalEntries[0]).status, 'restored');
    assert.equal(emptyAttrEl.hasAttribute('style'), true);

    // 2. Absent style attribute with non-empty invalid raw text left behind MUST NOT be wiped
    const rawEl = createFakeElement('div');
    const e2 = applyStyleSetPrimitive(rawEl, 'e2', 'site', { color: 'red' });
    assert.equal(e2.journalEntries[0].original.hadStyleAttr, false);
    rawEl.__setRawStyleAttr('not-valid-css: ;;');
    // Simulate property removal leaving raw unparsed text while property snapshot matches original
    rawEl.__directStyleMap.set('color', { value: 'red', priority: '' });
    assert.equal(restoreVisualJournalEntry(e2.journalEntries[0]).status, 'restored');
    assert.equal(rawEl.hasAttribute('style'), true);
    assert.equal(rawEl.getAttribute('style'), 'not-valid-css: ;;');

    // 3. Absent style attribute with external declaration added after shorthand mutation stays intact
    const extEl = createFakeElement('div');
    const e3 = applyStyleSetPrimitive(extEl, 'e3', 'site', { margin: '10px' });
    extEl.style.setProperty('opacity', '0.5');
    assert.equal(restoreVisualJournalEntry(e3.journalEntries[0]).status, 'restored');
    assert.equal(extEl.hasAttribute('style'), true);
    assert.equal(extEl.style.getPropertyValue('opacity'), '0.5');
    assert.equal(extEl.style.getPropertyValue('margin-top'), '');
  });

  it('handles pending-substitution var() shorthands (removal, conflict, prior pending var, standalone)', () => {
    // 1. Longhand wiped by pending-substitution var() shorthand -> shorthand removed BEFORE restoring longhand
    const el = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const ops = [];
    el.__onRemoveProperty = (name, mutate) => { ops.push(`remove:${name}`); mutate(); };
    el.__onSetProperty = (name, value, _pri, mutate) => { ops.push(`set:${name}=${value}`); mutate(); };

    const apply = applyStyleSetPrimitive(el, 'e1', 'site', { border: 'var(--tx-border)' });
    assert.equal(apply.ok, true);
    const bundle = apply.journalEntries[0];
    assert.equal(bundle.kind, 'visualStyleBundle');
    assert.deepEqual(bundle.pendingShorthand, {
      name: 'border',
      applied: { existed: true, value: 'var(--tx-border)', priority: '' },
    });
    assert.equal(bundle.props.length, 1);
    assert.equal(bundle.props[0].name, 'border-top-color');

    ops.length = 0;
    const restore = restoreVisualJournalEntry(bundle);
    assert.equal(restore.status, 'restored');
    assert.deepEqual(ops, ['remove:border', 'set:border-top-color=blue']);
    assert.equal(el.style.getPropertyValue('border'), '');
    assert.equal(el.style.getPropertyValue('border-top-color'), 'blue');

    // 2. External edit on pendingShorthand conflicts WHOLE bundle without touching vanished longhand
    const elConflict = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const cApply = applyStyleSetPrimitive(elConflict, 'e2', 'site', { border: 'var(--tx-border)' });
    elConflict.style.setProperty('border', 'var(--site-border)');
    const cRestore = restoreVisualJournalEntry(cApply.journalEntries[0]);
    assert.equal(cRestore.status, 'conflict');
    assert.equal(cRestore.mutated, false);
    assert.equal(cRestore.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(elConflict.style.getPropertyValue('border'), 'var(--site-border)');
    assert.equal(elConflict.style.getPropertyValue('border-top-color'), '');

    // 3. Prior pending var() shorthand + longhand overwritten by another pending var() shorthand
    const elPrior = createFakeElement('div', {
      initialStyles: { border: 'var(--orig-border)', 'border-top-color': 'navy' },
    });
    const pApply = applyStyleSetPrimitive(elPrior, 'e3', 'site', { border: 'var(--new-border)' });
    assert.equal(pApply.ok, true);
    const pBundle = pApply.journalEntries[0];
    assert.deepEqual(pBundle.pendingShorthand.original, {
      existed: true,
      value: 'var(--orig-border)',
      priority: '',
    });
    const pRestore = restoreVisualJournalEntry(pBundle);
    assert.equal(pRestore.status, 'restored');
    assert.equal(elPrior.style.getPropertyValue('border'), 'var(--orig-border)');
    assert.equal(elPrior.style.getPropertyValue('border-top-color'), 'navy');

    // 4. Standalone pending var() shorthand with no prior longhands stores cleanly in props
    const elSolo = createFakeElement('div');
    const sApply = applyStyleSetPrimitive(elSolo, 'e4', 'site', { margin: 'var(--gap)' });
    assert.equal(sApply.ok, true);
    const sBundle = sApply.journalEntries[0];
    assert.equal(sBundle.kind, 'visualStyleBundle');
    assert.equal(sBundle.pendingShorthand, null);
    assert.equal(sBundle.props.length, 1);
    assert.equal(sBundle.props[0].name, 'margin');
    assert.equal(restoreVisualJournalEntry(sBundle).status, 'restored');
    assert.equal(elSolo.hasAttribute('style'), false);
  });

  it('handles Chromium-like synthesized concrete shorthand after removing pending var() and unenumerated prior pending var()', () => {
    // Bug 1 model: concrete margin: 10px -> margin: var(--m3) -> undo restores 4 longhands
    // and CSSOM synthesizes getPropertyValue('margin') === '10px'.
    const el1 = createFakeElement('div', {
      initialStyles: { 'margin-top': '10px', 'margin-right': '10px', 'margin-bottom': '10px', 'margin-left': '10px' },
    });
    const origGet1 = el1.__onGetPropertyValue;
    el1.__onGetPropertyValue = (name, val) => {
      if (name === 'margin' && !val) {
        const vals = SIDES.map((s) => el1.__directStyleMap.get(`margin-${s}`)?.value || '');
        if (vals.every((v) => v && v === vals[0])) return vals[0];
      }
      return origGet1 ? origGet1(name, val) : val;
    };
    const r1 = applyStyleSetPrimitive(el1, 'e1', 'site', { margin: 'var(--m3)' });
    assert.equal(r1.ok, true);
    const b1 = r1.journalEntries[0];
    assert.ok(b1.pendingShorthand);
    const u1 = restoreVisualJournalEntry(b1);
    assert.equal(u1.status, 'restored');
    assert.equal(u1.uncertain, false);
    assert.equal(u1.residualEntry, null);
    for (const s of SIDES) {
      assert.equal(el1.style.getPropertyValue(`margin-${s}`), '10px');
    }

    // Bug 2 model: margin: var(--m4) is NOT enumerated by style.item(i), only readable via
    // getPropertyValue('margin'). Overwriting with concrete margin: 12px must still journal
    // margin: var(--m4) -> '12px' so two undos return cleanly to absent style attr.
    const el2 = createFakeElement('div');
    let hiddenPendingMargin = '';
    const origItem2 = el2.style.item;
    el2.style.item = (idx) => {
      const k = origItem2(idx);
      return k;
    };
    el2.__onSetProperty = (name, value, _pri, mutate) => {
      if (name === 'margin' && /\bvar\s*\(/i.test(value)) {
        hiddenPendingMargin = value;
        for (const s of SIDES) el2.__directStyleMap.delete(`margin-${s}`);
        el2.__setRawStyleAttr(`margin: ${value};`);
        return;
      }
      if (name === 'margin') {
        hiddenPendingMargin = '';
      }
      mutate();
    };
    el2.__onRemoveProperty = (name, mutate) => {
      if (name === 'margin') {
        hiddenPendingMargin = '';
        for (const s of SIDES) el2.__directStyleMap.delete(`margin-${s}`);
        el2.removeAttribute('style');
        return;
      }
      mutate();
    };
    el2.__onGetPropertyValue = (name, val) => {
      if (name === 'margin') {
        if (hiddenPendingMargin) return hiddenPendingMargin;
        const vals = SIDES.map((s) => el2.__directStyleMap.get(`margin-${s}`)?.value || '');
        if (vals.every((v) => v && v === vals[0])) return vals[0];
      }
      return val;
    };

    const a2 = applyStyleSetPrimitive(el2, 'e2', 'site', { margin: 'var(--m4)' });
    assert.equal(a2.ok, true);
    const b2 = applyStyleSetPrimitive(el2, 'e2', 'site', { margin: '12px' });
    assert.equal(b2.ok, true);
    const b2Entry = b2.journalEntries[0];
    assert.equal(b2Entry.kind, 'visualStyleBundle');
    const marginRec = b2Entry.props.find((p) => p.name === 'margin');
    assert.ok(marginRec, 'prior unenumerated pending var() shorthand must be recorded');
    assert.deepEqual(marginRec.original, { existed: true, value: 'var(--m4)', priority: '' });
    assert.deepEqual(marginRec.applied, { existed: true, value: '12px', priority: '' });
    assert.equal(b2Entry.props.filter((p) => p.name === 'margin').length, 1);

    const u2b = restoreVisualJournalEntry(b2Entry);
    assert.equal(u2b.status, 'restored');
    assert.equal(el2.style.getPropertyValue('margin'), 'var(--m4)');
    for (const s of SIDES) {
      assert.equal(el2.style.getPropertyValue(`margin-${s}`), '');
    }
    const u2a = restoreVisualJournalEntry(a2.journalEntries[0]);
    assert.equal(u2a.status, 'restored');
    assert.equal(el2.hasAttribute('style'), false);
  });

  it('journals invalidated unenumerated pending-var() parent shorthand on child borderTop/borderLeft overwrites (same-op, cross-op, conflicts, non-overlapping)', () => {
    function createChromiumPendingBorderEl() {
      const el = createFakeElement('div');
      let pendingBorder = '';
      let pendingSideName = '';
      let pendingSideVal = '';
      const syncAttr = () => {
        const parts = [];
        if (pendingBorder) parts.push(`border: ${pendingBorder}`);
        if (pendingSideName && pendingSideVal) parts.push(`${pendingSideName}: ${pendingSideVal}`);
        if (parts.length > 0) el.__setRawStyleAttr(`${parts.join('; ')};`);
        else el.removeAttribute('style');
      };
      el.__onSetProperty = (name, value, _pri, mutate) => {
        if (name === 'border' && /\bvar\s*\(/i.test(value)) {
          pendingBorder = value;
          pendingSideName = '';
          pendingSideVal = '';
          syncAttr();
          return;
        }
        if ((name === 'border-top' || name === 'border-left') && /\bvar\s*\(/i.test(value)) {
          pendingSideName = name;
          pendingSideVal = value;
          syncAttr();
          return;
        }
        mutate();
      };
      el.__onRemoveProperty = (name, mutate) => {
        if (name === 'border') {
          pendingBorder = '';
          syncAttr();
          return;
        }
        if (name === pendingSideName) {
          pendingSideName = '';
          pendingSideVal = '';
          syncAttr();
          return;
        }
        mutate();
      };
      el.__onGetPropertyValue = (name, val) => {
        if (name === 'border') {
          // Matches Chromium CSSOM: once any side differs, `border` serializes as ''.
          return pendingSideName ? '' : pendingBorder;
        }
        if (name === pendingSideName) return pendingSideVal;
        return val;
      };
      el.__setExternalBorder = (v) => { pendingBorder = v; pendingSideName = ''; pendingSideVal = ''; syncAttr(); };
      el.__setExternalSide = (name, v) => { pendingSideName = name; pendingSideVal = v; syncAttr(); };
      return el;
    }

    // 1. Same-op: border var() + borderTop var()
    const el1 = createChromiumPendingBorderEl();
    const r1 = applyStyleSetPrimitive(el1, 'e1', 'site', {
      border: '1px solid var(--border-subtle)',
      borderTop: '3px solid var(--border-strong)',
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.journalEntries.length, 2);
    const e1Border = r1.journalEntries[0];
    const e1Top = r1.journalEntries[1];
    assert.equal(e1Top.kind, 'visualStyleBundle');
    assert.deepEqual(e1Top.pendingShorthand, {
      name: 'border-top',
      applied: { existed: true, value: '3px solid var(--border-strong)', priority: '' },
    });
    assert.deepEqual(e1Top.props, [
      {
        name: 'border',
        original: { existed: true, value: '1px solid var(--border-subtle)', priority: '' },
        applied: { existed: false, value: '', priority: '' },
        uncertain: false,
      },
    ]);
    assert.equal(restoreVisualJournalEntry(e1Top).status, 'restored');
    assert.equal(el1.style.getPropertyValue('border'), '1px solid var(--border-subtle)');
    assert.equal(restoreVisualJournalEntry(e1Border).status, 'restored');
    assert.equal(el1.hasAttribute('style'), false);

    // 2. Cross-op: border var() then borderLeft var()
    const el2 = createChromiumPendingBorderEl();
    const r2a = applyStyleSetPrimitive(el2, 'e2', 'site', { border: '1px solid var(--border-subtle)' });
    const r2b = applyStyleSetPrimitive(el2, 'e2', 'site', { borderLeft: '3px solid var(--ink-accent)' });
    assert.equal(r2a.ok, true);
    assert.equal(r2b.ok, true);
    assert.deepEqual(r2b.journalEntries[0].pendingShorthand, {
      name: 'border-left',
      applied: { existed: true, value: '3px solid var(--ink-accent)', priority: '' },
    });
    assert.deepEqual(r2b.journalEntries[0].props[0], {
      name: 'border',
      original: { existed: true, value: '1px solid var(--border-subtle)', priority: '' },
      applied: { existed: false, value: '', priority: '' },
      uncertain: false,
    });
    assert.equal(restoreVisualJournalEntry(r2b.journalEntries[0]).status, 'restored');
    assert.equal(restoreVisualJournalEntry(r2a.journalEntries[0]).status, 'restored');
    assert.equal(el2.hasAttribute('style'), false);

    // 3. External conflict on parent shorthand (`border`) refuses restore atomically
    const el3 = createChromiumPendingBorderEl();
    const r3 = applyStyleSetPrimitive(el3, 'e3', 'site', {
      border: '1px solid var(--border-subtle)',
      borderTop: '3px solid var(--border-strong)',
    });
    el3.__setExternalBorder('2px dashed var(--site-border)');
    const c3 = restoreVisualJournalEntry(r3.journalEntries[1]);
    assert.equal(c3.status, 'conflict');
    assert.equal(c3.mutated, false);
    assert.equal(c3.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(el3.style.getPropertyValue('border'), '2px dashed var(--site-border)');

    // 4. External conflict on child declaration (`border-left`) refuses restore atomically
    const el4 = createChromiumPendingBorderEl();
    const r4 = applyStyleSetPrimitive(el4, 'e4', 'site', {
      border: '1px solid var(--border-subtle)',
      borderLeft: '3px solid var(--ink-accent)',
    });
    el4.__setExternalSide('border-left', '5px solid var(--site-left)');
    const c4 = restoreVisualJournalEntry(r4.journalEntries[1]);
    assert.equal(c4.status, 'conflict');
    assert.equal(c4.mutated, false);
    assert.equal(c4.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(el4.style.getPropertyValue('border-left'), '5px solid var(--site-left)');

    // 5. Non-overlapping shorthand (`margin: var(--m)` followed by `color: red`) is unaffected
    const el5 = createFakeElement('div');
    const r5 = applyStyleSetPrimitive(el5, 'e5', 'site', {
      margin: 'var(--m)',
      color: 'red',
    });
    assert.equal(r5.ok, true);
    assert.equal(r5.journalEntries.length, 2);
    assert.equal(r5.journalEntries[1].kind, 'visualStyleProp');
    assert.equal(r5.journalEntries[1].property, 'color');
    assert.equal(restoreVisualJournalEntry(r5.journalEntries[1]).status, 'restored');
    assert.equal(restoreVisualJournalEntry(r5.journalEntries[0]).status, 'restored');
    assert.equal(el5.hasAttribute('style'), false);
  });

  it('hardens multi-parent invalidation, symmetric reverse/sibling overwrites, and throwing-setProperty uncertainty', () => {
    // Helper modeling Chromium unenumerated pending-var() declarations for border family.
    function createChromiumBorderFamilyEl() {
      const el = createFakeElement('div');
      const pending = new Map(); // shorthand name -> var() value
      const syncAttr = () => {
        if (pending.size === 0) {
          el.removeAttribute('style');
        } else {
          el.__setRawStyleAttr([...pending.entries()].map(([k, v]) => `${k}: ${v}`).join('; ') + ';');
        }
      };
      const overlaps = {
        border: ['border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left'],
        'border-width': ['border', 'border-top', 'border-right', 'border-bottom', 'border-left'],
        'border-style': ['border', 'border-top', 'border-right', 'border-bottom', 'border-left'],
        'border-color': ['border', 'border-top', 'border-right', 'border-bottom', 'border-left'],
        'border-top': ['border', 'border-width', 'border-style', 'border-color'],
      };
      el.__onSetProperty = (name, value, _pri, mutate) => {
        if (overlaps[name]) {
          for (const o of overlaps[name]) pending.delete(o);
        }
        if (/\bvar\s*\(/i.test(value)) {
          pending.set(name, value);
          if (name === 'border') {
            for (const key of [...el.__directStyleMap.keys()]) {
              if (key.startsWith('border-')) el.__directStyleMap.delete(key);
            }
          }
          syncAttr();
          return;
        }
        mutate();
      };
      el.__onRemoveProperty = (name, mutate) => {
        if (pending.has(name)) {
          pending.delete(name);
          syncAttr();
          return;
        }
        mutate();
      };
      el.__onGetPropertyValue = (name, val) => {
        if (pending.has(name)) return pending.get(name);
        return val;
      };
      el.__pendingMap = pending;
      el.__syncAttr = syncAttr;
      return el;
    }

    // 1. Multiple parent shorthands invalidated simultaneously by border-top
    const el1 = createChromiumBorderFamilyEl();
    const m1 = applyStyleSetPrimitive(el1, 'e1', 'site', { borderWidth: 'var(--bw)' });
    const m2 = applyStyleSetPrimitive(el1, 'e1', 'site', { borderStyle: 'var(--bs)' });
    const m3 = applyStyleSetPrimitive(el1, 'e1', 'site', { borderColor: 'var(--bc)' });
    const m4 = applyStyleSetPrimitive(el1, 'e1', 'site', { borderTop: '3px solid var(--bt)' });
    assert.equal(m4.ok, true);
    assert.deepEqual(m4.journalEntries[0].pendingShorthand, {
      name: 'border-top',
      applied: { existed: true, value: '3px solid var(--bt)', priority: '' },
    });
    assert.deepEqual(m4.journalEntries[0].props, [
      { name: 'border-color', original: { existed: true, value: 'var(--bc)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
      { name: 'border-style', original: { existed: true, value: 'var(--bs)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
      { name: 'border-width', original: { existed: true, value: 'var(--bw)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
    ]);
    assert.equal(restoreVisualJournalEntry(m4.journalEntries[0]).status, 'restored');
    assert.equal(restoreVisualJournalEntry(m3.journalEntries[0]).status, 'restored');
    assert.equal(restoreVisualJournalEntry(m2.journalEntries[0]).status, 'restored');
    assert.equal(restoreVisualJournalEntry(m1.journalEntries[0]).status, 'restored');
    assert.equal(el1.hasAttribute('style'), false);

    // 2. Reverse direction: pending border-top -> pending border -> reverse undo
    const el2 = createChromiumBorderFamilyEl();
    const r2a = applyStyleSetPrimitive(el2, 'e2', 'site', { borderTop: '3px solid var(--bt)' });
    const r2b = applyStyleSetPrimitive(el2, 'e2', 'site', { border: '1px solid var(--b)' });
    assert.deepEqual(r2b.journalEntries[0].pendingShorthand, {
      name: 'border',
      applied: { existed: true, value: '1px solid var(--b)', priority: '' },
    });
    assert.deepEqual(r2b.journalEntries[0].props, [
      { name: 'border-top', original: { existed: true, value: '3px solid var(--bt)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
    ]);
    assert.equal(restoreVisualJournalEntry(r2b.journalEntries[0]).status, 'restored');
    assert.equal(el2.style.getPropertyValue('border-top'), '3px solid var(--bt)');
    assert.equal(restoreVisualJournalEntry(r2a.journalEntries[0]).status, 'restored');
    assert.equal(el2.hasAttribute('style'), false);

    // 3. External conflict on parent `border` and invalidated child `border-top`
    const el3 = createChromiumBorderFamilyEl();
    const r3a = applyStyleSetPrimitive(el3, 'e3', 'site', { borderTop: '3px solid var(--bt)' });
    const r3b = applyStyleSetPrimitive(el3, 'e3', 'site', { border: '1px solid var(--b)' });
    el3.__pendingMap.set('border', '2px dotted var(--site)');
    el3.__syncAttr();
    const c3p = restoreVisualJournalEntry(r3b.journalEntries[0]);
    assert.equal(c3p.status, 'conflict');
    assert.equal(c3p.mutated, false);
    assert.equal(c3p.error.code, 'UNDO_STYLE_CONFLICT');
    // Reset parent, now conflict the invalidated child slot.
    el3.__pendingMap.set('border', '1px solid var(--b)');
    el3.__pendingMap.set('border-top', '4px solid var(--site-top)');
    el3.__syncAttr();
    const c3c = restoreVisualJournalEntry(r3b.journalEntries[0]);
    assert.equal(c3c.status, 'conflict');
    assert.equal(c3c.mutated, false);
    assert.equal(c3c.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(r3a.ok, true);

    // 4. Fault-injected throwing setProperty() that invalidates unenumerated pending `border`
    const el4 = createChromiumBorderFamilyEl();
    const r4a = applyStyleSetPrimitive(el4, 'e4', 'site', { border: '1px solid var(--border-subtle)' });
    assert.equal(r4a.ok, true);
    const origSet = el4.__onSetProperty;
    el4.__onSetProperty = (name, value, pri, mutate) => {
      if (name === 'border-top') {
        el4.__pendingMap.delete('border');
        el4.__syncAttr();
        throw new Error('Injected partial failure after invalidating border');
      }
      origSet(name, value, pri, mutate);
    };
    const r4b = applyStyleSetPrimitive(el4, 'e4', 'site', { borderTop: '3px solid var(--border-strong)' });
    assert.equal(r4b.ok, false);
    assert.equal(r4b.status, 'failed');
    assert.equal(r4b.uncertain, true);
    assert.equal(r4b.journalEntries.length, 1);
    assert.equal(r4b.journalEntries[0].uncertain, true);
    assert.equal(r4b.journalEntries[0].props[0].name, 'border');
    assert.equal(r4b.journalEntries[0].props[0].uncertain, true);
    const r4u = restoreVisualJournalEntry(r4b.journalEntries[0]);
    assert.equal(r4u.status, 'conflict');
    assert.equal(r4u.mutated, false);
    assert.equal(r4u.error.code, 'UNCERTAIN_OUTCOME');
  });

  it('atomically refuses border, margin, background, pending shorthand, unreadable, and uncertain bundles with zero writes', () => {
    const countWrites = (el) => {
      const counts = { set: 0, remove: 0 };
      el.__onSetProperty = (_n, _v, _p, mutate) => { counts.set++; mutate(); };
      el.__onRemoveProperty = (_n, mutate) => { counts.remove++; mutate(); };
      return counts;
    };

    // 1. border bundle with externally changed border-top-color
    const bEl = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const bBundle = applyStyleSetPrimitive(bEl, 'e1', 'site', { border: '1px solid red' }).journalEntries[0];
    bEl.style.setProperty('border-top-color', 'orange');
    const bWrites = countWrites(bEl);
    const bRes = restoreVisualJournalEntry(bBundle);
    assert.equal(bRes.status, 'conflict');
    assert.equal(bRes.mutated, false);
    assert.equal(bRes.uncertain, false);
    assert.equal(bRes.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(bRes.residualEntry, bBundle);
    assert.deepEqual(bWrites, { set: 0, remove: 0 });
    assert.equal(bEl.style.getPropertyValue('border-top-color'), 'orange');
    assert.equal(bEl.style.getPropertyValue('border-bottom-width'), '1px');

    // 2. margin bundle with externally changed margin-top
    const mEl = createFakeElement('div', { initialStyles: { 'margin-top': '20px' } });
    const mBundle = applyStyleSetPrimitive(mEl, 'e1', 'site', { margin: '0' }).journalEntries[0];
    mEl.style.setProperty('margin-top', '12px');
    const mWrites = countWrites(mEl);
    const mRes = restoreVisualJournalEntry(mBundle);
    assert.equal(mRes.status, 'conflict');
    assert.equal(mRes.mutated, false);
    assert.equal(mRes.residualEntry, mBundle);
    assert.deepEqual(mWrites, { set: 0, remove: 0 });
    assert.equal(mEl.style.getPropertyValue('margin-top'), '12px');
    assert.equal(mEl.style.getPropertyValue('margin-right'), '0');

    // 3. background bundle with externally changed background-color
    const bgEl = createFakeElement('div', { initialStyles: { 'background-color': '#eee' } });
    const bgBundle = applyStyleSetPrimitive(bgEl, 'e1', 'site', { background: '#222' }).journalEntries[0];
    bgEl.style.setProperty('background-color', 'green');
    const bgWrites = countWrites(bgEl);
    const bgRes = restoreVisualJournalEntry(bgBundle);
    assert.equal(bgRes.status, 'conflict');
    assert.equal(bgRes.mutated, false);
    assert.equal(bgRes.residualEntry, bgBundle);
    assert.deepEqual(bgWrites, { set: 0, remove: 0 });
    assert.equal(bgEl.style.getPropertyValue('background-color'), 'green');
    assert.equal(bgEl.style.getPropertyValue('background-image'), 'none');

    // 4. pending shorthand plus conflicting external longhand: zero writes, pending shorthand untouched
    const pEl = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const pBundle = applyStyleSetPrimitive(pEl, 'e1', 'site', { border: 'var(--tx-border)' }).journalEntries[0];
    assert.ok(pBundle.pendingShorthand);
    pEl.style.setProperty('border-top-color', 'yellow');
    const pWrites = countWrites(pEl);
    const pRes = restoreVisualJournalEntry(pBundle);
    assert.equal(pRes.status, 'conflict');
    assert.equal(pRes.mutated, false);
    assert.equal(pRes.uncertain, false);
    assert.equal(pRes.error.code, 'UNDO_STYLE_CONFLICT');
    assert.equal(pRes.residualEntry, pBundle);
    assert.deepEqual(pWrites, { set: 0, remove: 0 });
    assert.equal(pEl.style.getPropertyValue('border'), 'var(--tx-border)');
    assert.equal(pEl.style.getPropertyValue('border-top-color'), 'yellow');

    // 5. unreadable property during preflight: zero writes to every other property
    const uEl = createFakeElement('div', { initialStyles: { 'margin-top': '10px' } });
    const uBundle = applyStyleSetPrimitive(uEl, 'e1', 'site', { margin: '4px' }).journalEntries[0];
    uEl.__onGetPropertyValue = (name, val) => {
      if (name === 'margin-right') throw new Error('unreadable prop');
      return val;
    };
    const uWrites = countWrites(uEl);
    const uRes = restoreVisualJournalEntry(uBundle);
    assert.equal(uRes.status, 'conflict');
    assert.equal(uRes.mutated, false);
    assert.equal(uRes.uncertain, true);
    assert.equal(uRes.error.code, 'DOM_READ_ERROR');
    assert.equal(uRes.residualEntry, uBundle);
    assert.deepEqual(uWrites, { set: 0, remove: 0 });
    assert.equal(uEl.style.getPropertyValue('margin-top'), '4px');
    assert.equal(uEl.style.getPropertyValue('margin-left'), '4px');

    // 6. uncertain property inside an otherwise safe bundle: zero writes
    const upEl = createFakeElement('div', { initialStyles: { 'margin-top': '10px' } });
    const origBundle = applyStyleSetPrimitive(upEl, 'e1', 'site', { margin: '4px' }).journalEntries[0];
    const mixedUncertainBundle = {
      ...origBundle,
      uncertain: false,
      props: origBundle.props.map((p) => (p.name === 'margin-bottom' ? { ...p, uncertain: true } : p)),
    };
    const upWrites = countWrites(upEl);
    const upRes = restoreVisualJournalEntry(mixedUncertainBundle);
    assert.equal(upRes.status, 'conflict');
    assert.equal(upRes.mutated, false);
    assert.equal(upRes.uncertain, true);
    assert.equal(upRes.error.code, 'UNCERTAIN_OUTCOME');
    assert.equal(upRes.residualEntry, mixedUncertainBundle);
    assert.deepEqual(upWrites, { set: 0, remove: 0 });
    assert.equal(upEl.style.getPropertyValue('margin-top'), '4px');
  });

  it('catches commit-phase verification drift/side effects during bundle restore and returns permanently uncertain residual', () => {
    const el = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    const bundle = applyStyleSetPrimitive(el, 'e1', 'site', { border: '1px solid red' }).journalEntries[0];

    // Preflight passes cleanly, but restoring border-top-color produces an unexpected value
    el.__onSetProperty = (name, _value, _pri, mutate, styleMap) => {
      mutate();
      if (name === 'border-top-color') {
        styleMap.set('border-top-color', { value: 'magenta', priority: '' });
      }
    };

    const restore = restoreVisualJournalEntry(bundle);
    assert.equal(restore.status, 'conflict');
    assert.equal(restore.mutated, true);
    assert.equal(restore.uncertain, true);
    assert.equal(restore.error.code, 'RESTORE_VERIFICATION_FAILED');
    assert.equal(validateVisualJournalEntry(restore.residualEntry).valid, true);
    assert.equal(restore.residualEntry.uncertain, true);
    assert.equal(restore.residualEntry.props.some((p) => p.name === 'border-top-color' && p.uncertain === true), true);

    // Subsequent restore refuses to overwrite uncertain residual bundle (zero writes)
    let retryWrites = 0;
    el.__onSetProperty = (_n, _v, _p, mutate) => { retryWrites++; mutate(); };
    el.__onRemoveProperty = (_n, mutate) => { retryWrites++; mutate(); };
    const retry = restoreVisualJournalEntry(restore.residualEntry);
    assert.equal(retry.error.code, 'UNCERTAIN_OUTCOME');
    assert.equal(retry.mutated, false);
    assert.equal(retryWrites, 0);
  });

  it('returns uncertain residualEntry with accurate mutated:true when non-bundle restore mutation succeeds but verification read throws', () => {
    const scenarios = [
      {
        label: 'visualStyleProp',
        setup() {
          const el = createFakeElement('div', { initialStyles: { color: 'navy' } });
          const entry = applyStyleSetPrimitive(el, 'e1', 'site', { color: 'red' }).journalEntries[0];
          let mutated = false;
          let writes = 0;
          el.__onSetProperty = (_n, _v, _p, mutate) => { writes++; mutate(); mutated = true; };
          el.__onRemoveProperty = (_n, mutate) => { writes++; mutate(); mutated = true; };
          el.__onGetPropertyValue = (_n, val) => {
            if (mutated) throw new Error('verify boom');
            return val;
          };
          return { entry, getWrites: () => writes };
        },
      },
      {
        label: 'globalVar',
        setup() {
          const el = createFakeElement('html', { initialStyles: { '--bg': '#fff' } });
          const entry = applyGlobalVarPrimitive(el, '--bg', '#000').journalEntry;
          let mutated = false;
          let writes = 0;
          el.__onSetProperty = (_n, _v, _p, mutate) => { writes++; mutate(); mutated = true; };
          el.__onRemoveProperty = (_n, mutate) => { writes++; mutate(); mutated = true; };
          el.__onGetPropertyValue = (_n, val) => {
            if (mutated) throw new Error('verify boom');
            return val;
          };
          return { entry, getWrites: () => writes };
        },
      },
      {
        label: 'colorScheme',
        setup() {
          const el = createFakeElement('html', { initialStyles: { 'color-scheme': 'light' } });
          const entry = applyColorSchemePrimitive(el, 'dark').journalEntry;
          let mutated = false;
          let writes = 0;
          el.__onSetProperty = (_n, _v, _p, mutate) => { writes++; mutate(); mutated = true; };
          el.__onRemoveProperty = (_n, mutate) => { writes++; mutate(); mutated = true; };
          el.__onGetPropertyValue = (_n, val) => {
            if (mutated) throw new Error('verify boom');
            return val;
          };
          return { entry, getWrites: () => writes };
        },
      },
      {
        label: 'visualClass',
        setup() {
          const el = createFakeElement('div');
          const entry = applyClassPrimitive(el, 'e1', 'site', 'add', 'on').journalEntry;
          let mutated = false;
          let writes = 0;
          el.__onAddClass = (_n, mutate) => { writes++; mutate(); mutated = true; };
          el.__onRemoveClass = (_n, mutate) => { writes++; mutate(); mutated = true; };
          el.__onContainsClass = (_n, val) => {
            if (mutated) throw new Error('verify boom');
            return val;
          };
          return { entry, getWrites: () => writes };
        },
      },
      {
        label: 'visualAttr',
        setup() {
          const el = createFakeElement('div', { initialAttrs: { 'data-x': 'orig' } });
          const entry = applyAttrPrimitive(el, 'e1', 'site', 'set', 'data-x', 'next').journalEntry;
          let mutated = false;
          let writes = 0;
          const origGetAttr = el.getAttribute;
          el.__onSetAttribute = (_n, _v, mutate) => { writes++; mutate(); mutated = true; };
          el.__onRemoveAttribute = (_n, mutate) => { writes++; mutate(); mutated = true; };
          el.getAttribute = (name) => {
            if (mutated) throw new Error('verify boom');
            return origGetAttr.call(el, name);
          };
          return { entry, getWrites: () => writes };
        },
      },
    ];

    for (const s of scenarios) {
      const { entry, getWrites } = s.setup();
      const res = restoreVisualJournalEntry(entry);
      assert.equal(res.status, 'conflict', s.label);
      assert.equal(res.mutated, true, `${s.label} must report mutated:true when write call returned`);
      assert.equal(res.uncertain, true, s.label);
      assert.ok(res.residualEntry, `${s.label} must return residualEntry`);
      assert.equal(res.residualEntry.uncertain, true, s.label);
      assert.equal(validateVisualJournalEntry(res.residualEntry).valid, true, s.label);

      const writesBeforeRetry = getWrites();
      const retry = restoreVisualJournalEntry(res.residualEntry);
      assert.equal(retry.error.code, 'UNCERTAIN_OUTCOME', s.label);
      assert.equal(retry.mutated, false, s.label);
      assert.equal(getWrites(), writesBeforeRetry, `${s.label} retry must perform zero writes`);
    }
  });

  it('preserves beforeAll in uncertain visualStyleBundle when shorthand mutation/post-read fails', () => {
    // 1. Shorthand setProperty mutates DOM then throws (diff succeeds)
    const el = createFakeElement('div', { initialStyles: { 'margin-top': '10px' } });
    el.__onSetProperty = (_name, _value, _pri, mutate) => {
      mutate();
      throw new Error('shorthand boom');
    };
    const res = applyStyleSetPrimitive(el, 'e1', 'site', { margin: '0' });
    assert.equal(res.ok, false);
    assert.equal(res.changed, true);
    assert.equal(res.uncertain, true);
    assert.equal(res.journalEntries.length, 1);
    assert.equal(res.journalEntries[0].kind, 'visualStyleBundle');
    assert.equal(res.journalEntries[0].uncertain, true);
    assert.equal(res.journalEntries[0].props.every((p) => p.uncertain === true), true);
    assert.equal(validateVisualJournalEntry(res.journalEntries[0]).valid, true);
    assert.equal(restoreVisualJournalEntry(res.journalEntries[0]).error.code, 'UNCERTAIN_OUTCOME');

    // 2. Shorthand setProperty succeeds, post-mutation readStylePropertySnapshot throws -> keeps beforeAll in bundle
    const el2 = createFakeElement('div', { initialStyles: { 'border-top-color': 'blue' } });
    let mutated2 = false;
    el2.__onSetProperty = (_name, _value, _pri, mutate) => { mutate(); mutated2 = true; };
    el2.__onGetPropertyValue = (_name, val) => {
      if (mutated2) throw new Error('post-read boom');
      return val;
    };
    const readFail = applyStyleSetPrimitive(el2, 'e2', 'site', { border: '1px solid red' });
    assert.equal(readFail.ok, false);
    assert.equal(readFail.uncertain, true);
    assert.equal(readFail.error.code, 'DOM_READ_ERROR');
    assert.equal(readFail.journalEntries.length, 1);
    const rfBundle = readFail.journalEntries[0];
    assert.equal(rfBundle.kind, 'visualStyleBundle');
    assert.equal(rfBundle.hadStyleAttr, true);
    assert.equal(rfBundle.pendingShorthand, null);
    assert.equal(rfBundle.uncertain, true);
    assert.deepEqual(
      rfBundle.props.find((p) => p.name === 'border-top-color').original,
      { existed: true, value: 'blue', priority: '' }
    );
    assert.equal(validateVisualJournalEntry(rfBundle).valid, true);
    assert.equal(restoreVisualJournalEntry(rfBundle).error.code, 'UNCERTAIN_OUTCOME');

    // 3. Pending var() shorthand: setProperty succeeds, afterProp read succeeds, readAllInlineStyleDeclarations throws
    const el3 = createFakeElement('div', { initialStyles: { 'border-top-color': 'navy' } });
    let mutated3 = false;
    const origItem = el3.style.item;
    el3.__onSetProperty = (_name, _value, _pri, mutate) => { mutate(); mutated3 = true; };
    el3.style.item = (idx) => {
      if (mutated3) throw new Error('enum boom');
      return origItem(idx);
    };
    const pvFail = applyStyleSetPrimitive(el3, 'e3', 'site', { border: 'var(--tx-b)' });
    assert.equal(pvFail.ok, false);
    assert.equal(pvFail.uncertain, true);
    const pvBundle = pvFail.journalEntries[0];
    assert.equal(pvBundle.kind, 'visualStyleBundle');
    assert.equal(pvBundle.uncertain, true);
    assert.deepEqual(pvBundle.pendingShorthand, {
      name: 'border',
      applied: { existed: true, value: 'var(--tx-b)', priority: '' },
    });
    assert.deepEqual(
      pvBundle.props.find((p) => p.name === 'border-top-color').original,
      { existed: true, value: 'navy', priority: '' }
    );
    assert.equal(validateVisualJournalEntry(pvBundle).valid, true);

    // 4. Shorthand setProperty throws AND post-read throws -> still preserves beforeAll in uncertain bundle
    const el4 = createFakeElement('div', { initialStyles: { 'margin-top': '14px' } });
    let threw4 = false;
    el4.__onSetProperty = (_name, _value, _pri, mutate) => { mutate(); threw4 = true; throw new Error('set boom'); };
    el4.__onGetPropertyValue = (_name, val) => {
      if (threw4) throw new Error('inner read boom');
      return val;
    };
    const bothFail = applyStyleSetPrimitive(el4, 'e4', 'site', { margin: 'var(--g)' });
    assert.equal(bothFail.ok, false);
    assert.equal(bothFail.uncertain, true);
    const bfBundle = bothFail.journalEntries[0];
    assert.equal(bfBundle.kind, 'visualStyleBundle');
    assert.equal(bfBundle.pendingShorthand, null);
    assert.equal(bfBundle.uncertain, true);
    assert.deepEqual(
      bfBundle.props.find((p) => p.name === 'margin-top').original,
      { existed: true, value: '14px', priority: '' }
    );
    assert.equal(validateVisualJournalEntry(bfBundle).valid, true);
  });

  it('excludes pre-existing inline custom properties from buildUncertainShorthandBundle so the bundle validates and refuses restore', () => {
    const el = createFakeElement('div', {
      initialStyles: {
        '--card-bg': '#fff',
        'border-top-color': 'blue',
      },
    });
    let mutated = false;
    let restoreWrites = 0;
    el.__onSetProperty = (_n, _v, _p, mutate) => {
      if (mutated) restoreWrites++;
      mutate();
      mutated = true;
    };
    el.__onRemoveProperty = (_n, mutate) => {
      if (mutated) restoreWrites++;
      mutate();
    };
    el.__onGetPropertyValue = (_n, val) => {
      if (mutated) throw new Error('post-read boom');
      return val;
    };

    const res = applyStyleSetPrimitive(el, 'e1', 'site', { border: '1px solid red' });
    assert.equal(res.ok, false);
    assert.equal(res.uncertain, true);
    assert.equal(res.error.code, 'DOM_READ_ERROR');
    assert.equal(res.journalEntries.length, 1);

    const bundle = res.journalEntries[0];
    assert.equal(bundle.kind, 'visualStyleBundle');
    assert.equal(bundle.uncertain, true);
    assert.equal(bundle.hadStyleAttr, true);
    assert.equal(validateVisualJournalEntry(bundle).valid, true);
    assert.equal(bundle.props.some((p) => p.name.startsWith('--')), false);
    assert.deepEqual(
      bundle.props.find((p) => p.name === 'border-top-color').original,
      { existed: true, value: 'blue', priority: '' }
    );
    assert.equal(bundle.props.some((p) => p.name === 'border'), true);

    const restore = restoreVisualJournalEntry(bundle);
    assert.equal(restore.status, 'conflict');
    assert.equal(restore.error.code, 'UNCERTAIN_OUTCOME');
    assert.equal(restore.mutated, false);
    assert.equal(restoreWrites, 0);
  });

  it('validates every journal kind strictly BEFORE calling WeakRef.deref()', () => {
    const el = createFakeElement('div');
    const makeSpyRef = () => {
      let calls = 0;
      return {
        ref: {
          deref() {
            calls++;
            return el;
          },
        },
        get calls() {
          return calls;
        },
      };
    };

    const absent = { existed: false, value: '', priority: '' };
    const present = { existed: true, value: 'red', priority: '' };

    const invalidCases = [
      // Unknown kind
      { kind: 'mystery', targetKind: 'site', targetId: 'e1' },
      // targetKind/targetId mismatches
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'c1', property: 'color', original: absent, applied: present },
      { kind: 'visualStyleProp', targetKind: 'container', targetId: 'e1', property: 'color', original: absent, applied: present },
      { kind: 'visualStyleProp', targetKind: 'root', targetId: '__root__', property: 'color', original: absent, applied: present },
      { kind: 'globalVar', targetKind: 'site', targetId: 'e1', name: '--x', original: absent, applied: present },
      { kind: 'colorScheme', targetKind: 'container', targetId: 'c1', name: 'color-scheme', original: absent, applied: present },
      // Snapshot consistency
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: 'color', original: { existed: false, value: 'red', priority: '' }, applied: present },
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: 'color', original: { existed: false, value: '', priority: 'important' }, applied: present },
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: 'color', original: { existed: true, value: '', priority: '' }, applied: present },
      // Custom property rejected in visualStyleProp and visualStyleBundle
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: '--evil', original: absent, applied: present },
      { kind: 'visualStyleBundle', targetKind: 'site', targetId: 'e1', hadStyleAttr: false, props: [{ name: '--evil', original: absent, applied: present }] },
      // Sparse, empty, duplicate props & duplicate pendingShorthand in visualStyleBundle
      { kind: 'visualStyleBundle', targetKind: 'site', targetId: 'e1', hadStyleAttr: false, props: [] },
      { kind: 'visualStyleBundle', targetKind: 'site', targetId: 'e1', hadStyleAttr: false, props: [/* sparse */ , { name: 'color', original: absent, applied: present }] },
      {
        kind: 'visualStyleBundle',
        targetKind: 'site',
        targetId: 'e1',
        hadStyleAttr: false,
        props: [
          { name: 'color', original: absent, applied: present },
          { name: 'color', original: absent, applied: present },
        ],
      },
      {
        kind: 'visualStyleBundle',
        targetKind: 'site',
        targetId: 'e1',
        hadStyleAttr: false,
        pendingShorthand: { name: 'border', applied: present },
        props: [{ name: 'border', original: absent, applied: present }],
      },
      {
        kind: 'visualStyleBundle',
        targetKind: 'site',
        targetId: 'e1',
        hadStyleAttr: false,
        pendingShorthand: { name: 'border', applied: present, original: { existed: false, value: 'bad', priority: '' } },
        props: [{ name: 'border-top-color', original: absent, applied: present }],
      },
      // visualClass malformed
      { kind: 'visualClass', targetKind: 'site', targetId: 'e1', className: 'bad class', originalPresent: false, expectedPresent: true },
      // visualAttr forbids `style` and invalid snapshots
      { kind: 'visualAttr', targetKind: 'site', targetId: 'e1', name: 'style', original: { existed: false, value: null }, expected: { existed: true, value: 'color:red' } },
      { kind: 'visualAttr', targetKind: 'site', targetId: 'e1', name: 'aria-label', original: { existed: false, value: '' }, expected: { existed: true, value: 'ok' } },
      // globalVar invalid name
      { kind: 'globalVar', targetKind: 'root', targetId: '__root__', name: 'color', original: absent, applied: present },
      { kind: 'globalVar', targetKind: 'root', targetId: '__root__', name: '--bad name', original: absent, applied: present },
      // colorScheme wrong property name
      { kind: 'colorScheme', targetKind: 'root', targetId: '__root__', name: 'background', original: absent, applied: present },
      // Strict uncertainty schema & pendingShorthand: undefined
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: 'color', original: absent, applied: present, uncertain: 'true' },
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: 'color', original: absent, applied: present, uncertain: 1 },
      { kind: 'visualStyleProp', targetKind: 'site', targetId: 'e1', property: 'color', original: absent, applied: present, outcomeUnverified: 'yes' },
      { kind: 'visualStyleBundle', targetKind: 'site', targetId: 'e1', hadStyleAttr: false, props: [{ name: 'color', original: absent, applied: present, uncertain: 'true' }] },
      { kind: 'visualStyleBundle', targetKind: 'site', targetId: 'e1', hadStyleAttr: false, pendingShorthand: undefined, props: [{ name: 'color', original: absent, applied: present }] },
      { kind: 'visualStyleBundle', targetKind: 'site', targetId: 'e1', hadStyleAttr: false, pendingShorthand: { name: 'border', applied: present, original: undefined }, props: [{ name: 'border-top-color', original: absent, applied: present }] },
    ];

    for (const bad of invalidCases) {
      const spy = makeSpyRef();
      const entry = { ...bad, ref: spy.ref };
      assert.equal(validateVisualJournalEntry(entry).valid, false);
      const res = restoreVisualJournalEntry(entry);
      assert.equal(res.status, 'failed');
      assert.equal(res.mutated, false);
      assert.equal(spy.calls, 0, `deref() must NEVER be called for invalid entry: ${JSON.stringify(bad)}`);
    }

    // Inherited pendingShorthand / uncertain are ignored rather than trusted
    const proto = { pendingShorthand: { name: 'border', applied: present }, uncertain: true };
    const cleanEl = createFakeElement('div', { initialStyles: { color: 'red' } });
    const forged = Object.assign(Object.create(proto), {
      kind: 'visualStyleProp',
      targetKind: 'site',
      targetId: 'e1',
      ref: new WeakRef(cleanEl),
      property: 'color',
      original: absent,
      applied: present,
    });
    assert.equal(restoreVisualJournalEntry(forged).status, 'failed'); // non-plain prototype rejected by isStrictPlainObject

    // Direct isValidStylePropertySnapshot checks
    assert.equal(isValidStylePropertySnapshot({ existed: false, value: '', priority: '' }), true);
    assert.equal(isValidStylePropertySnapshot({ existed: true, value: '', priority: 'important' }), true);
    assert.equal(isValidStylePropertySnapshot({ existed: false, value: 'x', priority: '' }), false);
    assert.equal(isValidStylePropertySnapshot({ existed: true, value: '', priority: '' }), false);
  });

  it('omits entryId when caller does not provide one and preserves it when provided', () => {
    const el = createFakeElement('div');
    const withoutId = applyClassPrimitive(el, 'e1', 'site', 'add', 'a');
    assert.equal(Object.prototype.hasOwnProperty.call(withoutId.journalEntry, 'entryId'), false);

    const withId = applyAttrPrimitive(el, 'e1', 'site', 'set', 'data-x', '1', { entryId: 'entry-42' });
    assert.equal(withId.journalEntry.entryId, 'entry-42');

    // Invalid targetKind/targetId rejected up front before mutation
    const badTarget = applyStyleSetPrimitive(el, 'c1', 'site', { color: 'red' });
    assert.equal(badTarget.ok, false);
    assert.equal(badTarget.error.code, 'INVALID_TARGET_ID');
    assert.equal(el.style.getPropertyValue('color'), '');
  });
});

describe('P4.1 visualClass empty class-attribute cleanup', () => {
  function createClassAttrElement(initialClassAttr = null) {
    const attrMap = new Map();
    const classSet = new Set();
    if (initialClassAttr !== null) {
      attrMap.set('class', initialClassAttr);
      for (const tok of initialClassAttr.trim().split(/\s+/).filter(Boolean)) {
        classSet.add(tok);
      }
    }
    const syncClassAttr = () => {
      // Mirrors Chromium/DOM Standard: classList.add/remove leaves class="" when empty.
      attrMap.set('class', [...classSet].join(' '));
    };
    const el = {
      tagName: 'SECTION',
      isConnected: true,
      classList: {
        contains: (name) => classSet.has(name),
        add: (name) => { classSet.add(name); syncClassAttr(); },
        remove: (name) => { classSet.delete(name); syncClassAttr(); },
      },
      hasAttribute: (name) => attrMap.has(name),
      getAttribute: (name) => (attrMap.has(name) ? attrMap.get(name) : null),
      setAttribute: (name, value) => { attrMap.set(name, String(value)); },
      removeAttribute: (name) => {
        if (el.__onRemoveAttribute) el.__onRemoveAttribute(name, () => attrMap.delete(name));
        else attrMap.delete(name);
      },
    };
    return el;
  }

  it('removes empty class attribute after undo when originally absent', () => {
    const el = createClassAttrElement(null);
    assert.equal(el.hasAttribute('class'), false);

    const add = applyClassPrimitive(el, 'c1', 'container', 'add', 'tx-shell');
    assert.equal(add.ok, true);
    assert.equal(add.journalEntry.hadClassAttr, false);
    assert.equal(el.getAttribute('class'), 'tx-shell');

    const undo = restoreVisualJournalEntry(add.journalEntry);
    assert.equal(undo.status, 'restored');
    assert.equal(undo.mutated, true);
    assert.equal(undo.uncertain, false);
    assert.equal(el.hasAttribute('class'), false);
    assert.equal(el.getAttribute('class'), null);
  });

  it('preserves originally empty class="" attribute on undo', () => {
    const el = createClassAttrElement('');
    assert.equal(el.hasAttribute('class'), true);

    const add = applyClassPrimitive(el, 'e1', 'site', 'add', 'tx-card');
    assert.equal(add.ok, true);
    assert.equal(add.journalEntry.hadClassAttr, true);

    const undo = restoreVisualJournalEntry(add.journalEntry);
    assert.equal(undo.status, 'restored');
    assert.equal(el.hasAttribute('class'), true);
    assert.equal(el.getAttribute('class'), '');
  });

  it('preserves originally populated class attribute on undo', () => {
    const el = createClassAttrElement('existing');
    const add = applyClassPrimitive(el, 'e1', 'site', 'add', 'tx-added');
    assert.equal(add.ok, true);
    assert.equal(add.journalEntry.hadClassAttr, true);

    const undo = restoreVisualJournalEntry(add.journalEntry);
    assert.equal(undo.status, 'restored');
    assert.equal(el.hasAttribute('class'), true);
    assert.equal(el.getAttribute('class'), 'existing');
  });

  it('removes class attribute only after both sequential addClass ops unwind in reverse order', () => {
    const el = createClassAttrElement(null);
    const op1 = applyClassPrimitive(el, 'c1', 'container', 'add', 'first');
    const op2 = applyClassPrimitive(el, 'c1', 'container', 'add', 'second');
    assert.equal(op1.journalEntry.hadClassAttr, false);
    assert.equal(op2.journalEntry.hadClassAttr, true);

    const u2 = restoreVisualJournalEntry(op2.journalEntry);
    assert.equal(u2.status, 'restored');
    assert.equal(el.hasAttribute('class'), true);
    assert.equal(el.getAttribute('class'), 'first');

    const u1 = restoreVisualJournalEntry(op1.journalEntry);
    assert.equal(u1.status, 'restored');
    assert.equal(el.hasAttribute('class'), false);
  });

  it('preserves an externally added class token instead of removing class attribute', () => {
    const el = createClassAttrElement(null);
    const add = applyClassPrimitive(el, 'c1', 'container', 'add', 'tx-shell');
    el.classList.add('site-external');

    const undo = restoreVisualJournalEntry(add.journalEntry);
    assert.equal(undo.status, 'restored');
    assert.equal(el.hasAttribute('class'), true);
    assert.equal(el.getAttribute('class'), 'site-external');
  });

  it('rejects malformed non-boolean hadClassAttr while keeping omitted hadClassAttr valid', () => {
    const el = createClassAttrElement('a');
    const base = {
      kind: 'visualClass',
      targetKind: 'site',
      targetId: 'e1',
      ref: new WeakRef(el),
      className: 'tx-x',
      originalPresent: false,
      expectedPresent: true,
    };
    assert.equal(validateVisualJournalEntry(base).valid, true);
    assert.equal(validateVisualJournalEntry({ ...base, hadClassAttr: true }).valid, true);
    assert.equal(validateVisualJournalEntry({ ...base, hadClassAttr: false }).valid, true);

    for (const badVal of [null, undefined, 'false', 0, 1, {}]) {
      const check = validateVisualJournalEntry({ ...base, hadClassAttr: badVal });
      assert.equal(check.valid, false, `expected hadClassAttr=${String(badVal)} to be rejected`);
      assert.equal(check.code, 'INVALID_JOURNAL_ENTRY');
    }
  });

  it('reports conflict and retains uncertain residualEntry when empty class cleanup fails', () => {
    // 1. removeAttribute throws
    const el1 = createClassAttrElement(null);
    const add1 = applyClassPrimitive(el1, 'c1', 'container', 'add', 'tx-shell');
    el1.__onRemoveAttribute = () => { throw new Error('removeAttribute denied'); };
    const u1 = restoreVisualJournalEntry(add1.journalEntry);
    assert.equal(u1.status, 'conflict');
    assert.equal(u1.mutated, true);
    assert.equal(u1.uncertain, true);
    assert.equal(u1.error.code, 'CLASS_ATTR_CLEANUP_FAILED');
    assert.ok(u1.residualEntry);
    assert.equal(u1.residualEntry.uncertain, true);
    assert.equal(u1.residualEntry.hadClassAttr, false);
    assert.equal(u1.residualEntry.expectedPresent, false);
    assert.equal(validateVisualJournalEntry(u1.residualEntry).valid, true);

    // 2. removeAttribute silently fails to remove empty class attribute
    const el2 = createClassAttrElement(null);
    const add2 = applyClassPrimitive(el2, 'c1', 'container', 'add', 'tx-shell');
    el2.__onRemoveAttribute = () => { /* no-op */ };
    const u2 = restoreVisualJournalEntry(add2.journalEntry);
    assert.equal(u2.status, 'conflict');
    assert.equal(u2.mutated, true);
    assert.equal(u2.uncertain, true);
    assert.equal(u2.error.code, 'CLASS_ATTR_CLEANUP_FAILED');
    assert.ok(u2.residualEntry);
    assert.equal(el2.hasAttribute('class'), true);
  });
});
