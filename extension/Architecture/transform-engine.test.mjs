/**
 * transform-engine.test.mjs
 *
 * Stage 3B unit tests for the Pure Transformation Engine (transform-engine.js).
 * Uses faithful lightweight DOM stubs (including synchronized style attribute,
 * cssText, priorities, and margin shorthand expansion) plus real createRegistry()
 * and compilePlan() / serializeCompileResult() / deserializeCompileResult().
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createRegistry } from './registry.js';
import { serialize, toPlannerView } from './serialize.js';
import { PLAN_VERSION } from './transform-plan.js';
import {
  compilePlan,
  serializeCompileResult,
  deserializeCompileResult,
} from './transform-compiler.js';
import { applyTransformation, undoTransformation } from './transform-engine.js';


const SHORTHAND_LONGS = {
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  padding: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
};

function createFakeStyle(ownerEl) {
  const map = new Map(); // prop -> { value, priority }

  function parseCssText(text) {
    map.clear();
    if (!text || typeof text !== 'string') return;
    for (const part of text.split(';')) {
      const idx = part.indexOf(':');
      if (idx === -1) continue;
      const prop = part.slice(0, idx).trim();
      let rawVal = part.slice(idx + 1).trim();
      if (!prop || !rawVal) continue;
      let priority = '';
      if (/!\s*important\s*$/i.test(rawVal)) {
        priority = 'important';
        rawVal = rawVal.replace(/!\s*important\s*$/i, '').trim();
      }
      map.set(prop, { value: rawVal, priority });
    }
  }

  function formatCssText() {
    const parts = [];
    for (const [prop, { value, priority }] of map.entries()) {
      parts.push(priority ? `${prop}: ${value} !${priority};` : `${prop}: ${value};`);
    }
    return parts.join(' ');
  }

  function syncAttr() {
    const text = formatCssText();
    if (text) {
      ownerEl._attrs.set('style', text);
    } else {
      ownerEl._attrs.delete('style');
    }
  }

  const styleObj = {
    get cssText() {
      return formatCssText();
    },
    set cssText(text) {
      parseCssText(text);
      syncAttr();
    },
    _syncFromAttr(attrValue) {
      parseCssText(attrValue);
    },
    _clear() {
      map.clear();
    },
    getPropertyValue(prop) {
      return map.get(prop)?.value ?? '';
    },
    getPropertyPriority(prop) {
      return map.get(prop)?.priority ?? '';
    },
    setProperty(prop, value, priority = '') {
      const strVal = String(value).trim();
      // Mirror real browser behavior: reject inline `!important` in value string
      if (/!\s*important\b/i.test(strVal)) {
        return;
      }
      if (strVal === '') {
        styleObj.removeProperty(prop);
        return;
      }
      const normPriority = priority === 'important' ? 'important' : '';
      if (SHORTHAND_LONGS[prop]) {
        // Real browser shorthand overwrites underlying longhands
        for (const longProp of SHORTHAND_LONGS[prop]) {
          map.delete(longProp);
        }
      }
      map.set(prop, { value: strVal, priority: normPriority });
      syncAttr();
    },
    removeProperty(prop) {
      const prev = map.get(prop)?.value ?? '';
      map.delete(prop);
      if (SHORTHAND_LONGS[prop]) {
        for (const longProp of SHORTHAND_LONGS[prop]) {
          map.delete(longProp);
        }
      }
      syncAttr();
      return prev;
    },
  };

  return styleObj;
}

function createFakeElement(tag, { attrs = {}, classes = [], isContentEditable = false, type = '', isConnected = true } = {}) {
  const _attrs = new Map();
  const _classes = new Set(classes);

  const el = {
    localName: tag.toLowerCase(),
    tagName: tag.toUpperCase(),
    type,
    isContentEditable,
    isConnected,
    _attrs,
    classList: {
      contains: (cls) => _classes.has(cls),
      add: (...list) => { for (const c of list) _classes.add(c); },
      remove: (...list) => { for (const c of list) _classes.delete(c); },
      toArray: () => [..._classes],
    },
    hasAttribute: (name) => _attrs.has(name),
    getAttribute: (name) => (_attrs.has(name) ? _attrs.get(name) : null),
    setAttribute(name, value) {
      const str = String(value);
      _attrs.set(name, str);
      if (name === 'style') {
        el.style._syncFromAttr(str);
      }
    },
    removeAttribute(name) {
      _attrs.delete(name);
      if (name === 'style') {
        el.style._clear();
      }
    },
  };

  el.style = createFakeStyle(el);

  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

function createFixture({ epoch = 3, host = 'engine.example.test' } = {}) {
  const rootEl = createFakeElement('html', { attrs: { style: '--existing: #333;' } });
  const bodyEl = createFakeElement('body');
  const buttonEl = createFakeElement('button', {
    classes: ['old-btn'],
    attrs: { 'aria-hidden': 'true', 'data-testid': 'cta', style: 'color: blue !important;' },
  });
  const boxEl = createFakeElement('div', {
    attrs: { style: 'margin-top: 8px; padding: 4px;' },
  });
  const iframeEl = createFakeElement('iframe');
  const passwordEl = createFakeElement('input', { type: 'password' });

  const registry = createRegistry(epoch);
  registry.assign(bodyEl);     // e1
  registry.assign(buttonEl);   // e2
  registry.assign(boxEl);      // e3
  registry.assign(iframeEl);   // e4
  registry.assign(passwordEl); // e5

  const rawBp = serialize({
    records: [
      { id: 'e1', tag: 'body', children: ['e2', 'e3', 'e4', 'e5'], bx: [0, 0, 1200, 900], vis: 'visible', collapsed: false, drop: false },
      { id: 'e2', tag: 'button', role: 'button', ik: 'button', n: 'Go', children: [], bx: [10, 10, 100, 40], vis: 'visible', collapsed: false, drop: false },
      { id: 'e3', tag: 'div', children: [], bx: [10, 60, 200, 100], vis: 'visible', collapsed: false, drop: false },
      { id: 'e4', tag: 'iframe', protect: 'frame', children: [], bx: [10, 200, 400, 200], vis: 'visible', collapsed: false, drop: false },
      { id: 'e5', tag: 'input', ik: 'password', protect: 'sensitive', children: [], bx: [10, 420, 200, 40], vis: 'visible', collapsed: false, drop: false },
    ],
    stats: { visited: 5, kept: 5, elementsInRoot: 5 },
    warnings: [],
    styles: { table: {}, size: 0 },
    timers: { measure: 0, style: 0, semantics: 0 },
    config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
    meta: { host, title: 'Fixture', dir: 'ltr', viewport: [1200, 900], scroll: [0, 0], docSize: [1200, 900], epoch, colorScheme: 'light' },
    inferred: { regions: [], groups: [] },
  });

  const blueprint = toPlannerView(rawBp);
  return { rootEl, bodyEl, buttonEl, boxEl, iframeEl, passwordEl, registry, blueprint, epoch, host };
}

function compileFixturePlan(blueprint, operations, global = {}) {
  const plan = {
    version: PLAN_VERSION,
    intent: 'Engine test plan',
    global,
    operations,
  };
  return compilePlan(plan, blueprint);
}

// Tests

describe('transform-engine.js', () => {
  describe('Preflight validation (zero mutations)', () => {
    it('rejects null, array, non-successful, and error-diagnostic CompileResults', () => {
      const f = createFixture();
      const ctx = { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl };

      const badNull = applyTransformation(null, ctx);
      assert.equal(badNull.success, false);
      assert.equal(badNull.phase, 'preflight');
      assert.equal(badNull.undoRecord, null);
      assert.equal(badNull.error.code, 'INVALID_COMPILE_RESULT');

      const badArray = applyTransformation([], ctx);
      assert.equal(badArray.success, false);
      assert.equal(badArray.phase, 'preflight');

      const failedCompile = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e999', set: { color: 'red' } },
      ]);
      const badSuccess = applyTransformation(failedCompile, ctx);
      assert.equal(badSuccess.success, false);
      assert.equal(badSuccess.phase, 'preflight');
      assert.equal(badSuccess.error.code, 'COMPILATION_NOT_SUCCESSFUL');
      assert.equal(badSuccess.undoRecord, null);

      const tamperedWithError = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red' } },
      ]);
      tamperedWithError.diagnostics.push({ level: 'error', code: 'FAKE', message: 'boom' });
      const badDiag = applyTransformation(tamperedWithError, ctx);
      assert.equal(badDiag.success, false);
      assert.equal(badDiag.phase, 'preflight');
      assert.equal(badDiag.error.code, 'COMPILE_ERRORS_PRESENT');
      assert.equal(f.bodyEl.hasAttribute('style'), false);
    });

    it('rejects stale epochs, host mismatch, missing registry, and missing rootElement for globals', () => {
      const f = createFixture({ epoch: 3, host: 'engine.example.test' });
      const compiled = compileFixturePlan(
        f.blueprint,
        [{ op: 'style', target: 'e1', set: { color: 'red' } }],
        { colorScheme: 'dark', cssVariables: { '--bg': '#111' } }
      );

      const noReg = applyTransformation(compiled, { expectedEpoch: 3, rootElement: f.rootEl });
      assert.equal(noReg.error.code, 'MISSING_REGISTRY');

      const staleExpected = applyTransformation(compiled, { registry: f.registry, expectedEpoch: 4, rootElement: f.rootEl });
      assert.equal(staleExpected.error.code, 'STALE_INSPECTION');

      const staleRegistry = createRegistry(99);
      const staleRegRes = applyTransformation(compiled, { registry: staleRegistry, expectedEpoch: 3, rootElement: f.rootEl });
      assert.equal(staleRegRes.error.code, 'STALE_INSPECTION');

      const badHost = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: 3,
        expectedHost: 'other.example.test',
        rootElement: f.rootEl,
      });
      assert.equal(badHost.error.code, 'HOST_MISMATCH');

      const noRoot = applyTransformation(compiled, { registry: f.registry, expectedEpoch: 3, expectedHost: f.host });
      assert.equal(noRoot.error.code, 'INVALID_ROOT_ELEMENT');

      // Zero DOM mutations across every preflight rejection
      assert.equal(f.bodyEl.hasAttribute('style'), false);
      assert.equal(f.rootEl.getAttribute('style'), '--existing: #333;');
    });

    it('rejects tampered/malformed CompileResults before mutating anything', () => {
      const f = createFixture();
      const base = JSON.parse(serializeCompileResult(compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red' } },
      ])));
      const ctx = { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl };

      const badCss = structuredClone(base);
      badCss.instructions[0].payload = { color: 'expression(alert(1))' };
      assert.equal(applyTransformation(badCss, ctx).error.code, 'INVALID_COMPILE_RESULT');

      const inlineCustomProp = structuredClone(base);
      inlineCustomProp.instructions[0].payload = { '--v2-only': '#fff' };
      assert.equal(applyTransformation(inlineCustomProp, ctx).error.code, 'INVALID_COMPILE_RESULT');

      const badOp = structuredClone(base);
      badOp.instructions[0].type = 'execJs';
      assert.equal(applyTransformation(badOp, ctx).error.code, 'INVALID_COMPILE_RESULT');

      const roundTrippedValid = deserializeCompileResult(JSON.stringify(base));
      const ok = applyTransformation(roundTrippedValid, ctx);
      assert.equal(ok.success, true);
      assert.equal(f.bodyEl.style.getPropertyValue('color'), 'red');
    });
  });

  describe('Target resolution, protection, and partial failures', () => {
    it('fails independently for missing, GCd/null, disconnected, and runtime-protected targets while applying valid ops', () => {
      const f = createFixture();
      // Compile against a blueprint that claims e2..e6 exist, then simulate runtime changes
      const bp = structuredClone(f.blueprint);
      bp.nodes.e6 = { t: 'div' };
      bp.nodes.e7 = { t: 'div' };
      bp.nodes.e8 = { t: 'input', ik: 'text' }; // mutated to password at runtime
      bp.nodes.e9 = { t: 'div' };               // mutated to contenteditable at runtime
      delete bp.nodes.e4.p;                     // simulate stale/bypassed protection check on iframe

      const compiled = compileFixturePlan(bp, [
        { op: 'style', target: 'e6', set: { color: 'red' } },         // unknown in registry
        { op: 'style', target: 'e7', set: { color: 'red' } },         // disconnected
        { op: 'style', target: 'e4', set: { color: 'red' } },         // iframe (safety.js)
        { op: 'style', target: 'e8', set: { color: 'red' } },         // password (safety.js)
        { op: 'style', target: 'e9', set: { color: 'red' } },         // contenteditable (safety.js)
        { op: 'addClass', target: 'e1', class: 'applied-ok' },        // succeeds!
      ]);
      assert.equal(compiled.success, true);

      const disconnectedEl = createFakeElement('div', { isConnected: false });
      const runtimePassword = createFakeElement('input', { type: 'password' });
      const runtimeEditable = createFakeElement('div', { isContentEditable: true });

      const customRegistry = {
        epoch: f.epoch,
        resolve(id) {
          if (id === 'e1') return f.bodyEl;
          if (id === 'e4') return f.iframeEl;
          if (id === 'e6') return null; // simulates GC'd WeakRef or missing entry
          if (id === 'e7') return disconnectedEl;
          if (id === 'e8') return runtimePassword;
          if (id === 'e9') return runtimeEditable;
          return null;
        },
      };

      const report = applyTransformation(compiled, {
        registry: customRegistry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, false);
      assert.equal(report.phase, 'execution');
      assert.equal(report.status, 'partial');
      assert.equal(report.appliedCount, 1);
      assert.equal(report.failedCount, 5);
      assert.equal(report.results[0].error.code, 'TARGET_NOT_FOUND');
      assert.equal(report.results[1].error.code, 'TARGET_DISCONNECTED');
      assert.equal(report.results[2].error.code, 'PROTECTED_TARGET');
      assert.equal(report.results[3].error.code, 'PROTECTED_TARGET');
      assert.equal(report.results[4].error.code, 'PROTECTED_TARGET');
      assert.equal(report.results[5].status, 'applied');
      assert.equal(f.bodyEl.classList.contains('applied-ok'), true);
      assert.ok(report.undoRecord);
    });
  });

  describe('All five V1 operations, !important rejection, and no-op detection', () => {
    it('executes style, addClass, removeClass, setAttr, removeAttr deterministically', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { backgroundColor: '#111827', webkitFontSmoothing: 'antialiased' } },
        { op: 'addClass', target: 'e2', class: 'active-btn' },
        { op: 'removeClass', target: 'e2', class: 'old-btn' },
        { op: 'setAttr', target: 'e2', attrs: { 'aria-label': 'Go now' } },
        { op: 'removeAttr', target: 'e2', attrs: ['aria-hidden'] },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, true);
      assert.equal(report.status, 'applied');
      assert.equal(report.appliedCount, 5);
      assert.equal(report.noopCount, 0);
      assert.equal(report.failedCount, 0);
      assert.equal(f.bodyEl.style.getPropertyValue('background-color'), '#111827');
      assert.equal(f.bodyEl.style.getPropertyValue('-webkit-font-smoothing'), 'antialiased');
      assert.equal(f.buttonEl.classList.contains('active-btn'), true);
      assert.equal(f.buttonEl.classList.contains('old-btn'), false);
      assert.equal(f.buttonEl.getAttribute('aria-label'), 'Go now');
      assert.equal(f.buttonEl.hasAttribute('aria-hidden'), false);
    });

    it('rejects style values containing !important with INVALID_STYLE_PRIORITY (atomically per instruction)', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red', backgroundColor: '#000 !important' } },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, false);
      assert.equal(report.status, 'failed');
      assert.equal(report.results[0].error.code, 'INVALID_STYLE_PRIORITY');
      assert.equal(f.bodyEl.hasAttribute('style'), false, 'instruction should fail atomically without applying sibling prop');
      assert.equal(report.undoRecord, null);
    });

    it('detects no-ops when requested state already matches DOM', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'addClass', target: 'e2', class: 'old-btn' },
        { op: 'removeClass', target: 'e2', class: 'missing-btn' },
        { op: 'setAttr', target: 'e2', attrs: { 'data-testid': 'cta' } },
        { op: 'removeAttr', target: 'e2', attrs: ['title'] },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, true);
      assert.equal(report.status, 'noop');
      assert.equal(report.appliedCount, 0);
      assert.equal(report.noopCount, 4);
      assert.equal(report.undoRecord, null);
    });
  });

  describe('Global transformations', () => {
    it('applies global cssVariables and colorScheme without overwriting unrelated vars and handles auto removal', () => {
      const f = createFixture();
      const darkCompiled = compileFixturePlan(
        f.blueprint,
        [],
        { colorScheme: 'dark', cssVariables: { '--bg': '#0f172a', '--fg': '#f8fafc' } }
      );

      const darkReport = applyTransformation(darkCompiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(darkReport.success, true);
      assert.equal(darkReport.appliedCount, 3);
      assert.equal(f.rootEl.style.getPropertyValue('--existing'), '#333');
      assert.equal(f.rootEl.style.getPropertyValue('--bg'), '#0f172a');
      assert.equal(f.rootEl.style.getPropertyValue('--fg'), '#f8fafc');
      assert.equal(f.rootEl.style.getPropertyValue('color-scheme'), 'dark');

      // Now apply colorScheme: 'auto' — removes inline color-scheme declaration
      const autoCompiled = compileFixturePlan(f.blueprint, [], { colorScheme: 'auto' });
      const autoReport = applyTransformation(autoCompiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(autoReport.success, true);
      assert.equal(autoReport.globalResults[0].status, 'applied');
      assert.equal(f.rootEl.style.getPropertyValue('color-scheme'), '');

      // Undo 'auto' restores 'dark'
      const undoAuto = undoTransformation(autoReport.undoRecord);
      assert.equal(undoAuto.success, true);
      assert.equal(f.rootEl.style.getPropertyValue('color-scheme'), 'dark');

      // Undo 'dark' restores original '--existing: #333;' and removes added vars/color-scheme
      const undoDark = undoTransformation(darkReport.undoRecord);
      assert.equal(undoDark.success, true);
      assert.equal(f.rootEl.getAttribute('style'), '--existing: #333;');
    });
  });

  describe('Undo snapshots, shorthand restoration, conflict detection, and LIFO', () => {
    it('restores exact pre-apply shorthand/longhand styles, priorities, and originally absent style attributes', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(
        f.blueprint,
        [
          { op: 'style', target: 'e1', set: { backgroundColor: '#000' } }, // originally absent style attr
          { op: 'style', target: 'e2', set: { color: 'green' } },          // originally color: blue !important;
          { op: 'style', target: 'e3', set: { margin: '20px' } },          // overrides margin-top: 8px;
        ]
      );

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(report.success, true);
      assert.equal(f.boxEl.style.getPropertyValue('margin-top'), '');
      assert.equal(f.boxEl.style.getPropertyValue('margin'), '20px');

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, true);
      assert.equal(undoReport.status, 'restored');
      assert.equal(f.bodyEl.hasAttribute('style'), false);
      assert.equal(f.buttonEl.style.getPropertyValue('color'), 'blue');
      assert.equal(f.buttonEl.style.getPropertyPriority('color'), 'important');
      assert.equal(f.boxEl.style.getPropertyValue('margin-top'), '8px');
      assert.equal(f.boxEl.style.getPropertyValue('padding'), '4px');
    });

    it('detects external inline-style modification and reports UNDO_STYLE_CONFLICT without overwriting', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red' } },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(report.success, true);

      // External script modifies style before undo
      f.bodyEl.style.setProperty('color', 'purple');

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, false);
      assert.equal(undoReport.status, 'conflict');
      assert.equal(undoReport.conflictCount, 1);
      assert.equal(undoReport.results[0].error.code, 'UNDO_STYLE_CONFLICT');
      assert.equal(f.bodyEl.style.getPropertyValue('color'), 'purple', 'must not overwrite external edit');
    });

    it('preserves first-touch snapshots across repeated ops on the same style, class, and attribute', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e2', set: { color: 'red' } },
        { op: 'style', target: 'e2', set: { color: 'yellow' } },
        { op: 'addClass', target: 'e2', class: 'temp' },
        { op: 'removeClass', target: 'e2', class: 'temp' },
        { op: 'setAttr', target: 'e2', attrs: { 'aria-label': 'First' } },
        { op: 'setAttr', target: 'e2', attrs: { 'aria-label': 'Second' } },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(report.success, true);

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, true);
      assert.equal(f.buttonEl.style.getPropertyValue('color'), 'blue');
      assert.equal(f.buttonEl.style.getPropertyPriority('color'), 'important');
      assert.equal(f.buttonEl.classList.contains('temp'), false);
      assert.equal(f.buttonEl.hasAttribute('aria-label'), false);
    });

    it('supports multi-batch LIFO undo independently of current inspection registry', () => {
      const f = createFixture({ epoch: 1 });
      const planA = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red' } },
        { op: 'addClass', target: 'e2', class: 'step-a' },
      ]);
      const planB = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'green' } },
        { op: 'addClass', target: 'e2', class: 'step-b' },
      ]);

      const reportA = applyTransformation(planA, { registry: f.registry, expectedEpoch: 1, expectedHost: f.host, rootElement: f.rootEl });
      const reportB = applyTransformation(planB, { registry: f.registry, expectedEpoch: 1, expectedHost: f.host, rootElement: f.rootEl });
      assert.equal(reportA.success, true);
      assert.equal(reportB.success, true);
      assert.equal(f.bodyEl.style.getPropertyValue('color'), 'green');

      // Undo B first -> back to A
      const undoB = undoTransformation(reportB.undoRecord);
      assert.equal(undoB.success, true);
      assert.equal(f.bodyEl.style.getPropertyValue('color'), 'red');
      assert.equal(f.buttonEl.classList.contains('step-a'), true);
      assert.equal(f.buttonEl.classList.contains('step-b'), false);

      // Undo A next -> back to original
      const undoA = undoTransformation(reportA.undoRecord);
      assert.equal(undoA.success, true);
      assert.equal(f.bodyEl.hasAttribute('style'), false);
      assert.equal(f.buttonEl.classList.contains('step-a'), false);
    });

    it('reports invalid undo records and disconnected elements safely during undo', () => {
      const badUndo = undoTransformation(null);
      assert.equal(badUndo.success, false);
      assert.equal(badUndo.results[0].error.code, 'INVALID_UNDO_RECORD');

      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'addClass', target: 'e2', class: 'ephemeral' },
      ]);
      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      f.buttonEl.isConnected = false;

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, false);
      assert.equal(undoReport.results[0].error.code, 'TARGET_DISCONNECTED');
    });
  });

  describe('Reliability regressions (Stage 3B.1)', () => {
    it('keeps partial style mutations undoable when a later setProperty() throws (absent original style attr)', () => {
      const f = createFixture();
      const origSetProperty = f.bodyEl.style.setProperty.bind(f.bodyEl.style);
      let calls = 0;
      f.bodyEl.style.setProperty = (prop, value, priority) => {
        calls++;
        if (calls === 2) {
          throw new Error('Simulated CSS write failure on second property');
        }
        return origSetProperty(prop, value, priority);
      };

      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red', backgroundColor: '#111827' } },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, false);
      assert.equal(report.status, 'partial');
      assert.equal(report.failedCount, 1);
      assert.equal(report.appliedCount, 0);
      assert.equal(report.results[0].status, 'failed');
      assert.equal(report.results[0].changed, true, 'must reflect that the first property mutated the DOM');
      assert.equal(report.results[0].error.code, 'DOM_MUTATION_ERROR');
      assert.equal(f.bodyEl.style.getPropertyValue('color'), 'red');
      assert.ok(report.undoRecord, 'must retain undoRecord for partial style mutation');

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, true);
      assert.equal(undoReport.status, 'restored');
      assert.equal(f.bodyEl.hasAttribute('style'), false, 'must restore originally absent style attribute');
    });

    it('keeps partial style mutations undoable with original priority and lets subsequent ops continue', () => {
      const f = createFixture();
      const origSetProperty = f.buttonEl.style.setProperty.bind(f.buttonEl.style);
      let calls = 0;
      f.buttonEl.style.setProperty = (prop, value, priority) => {
        calls++;
        if (calls === 2) {
          throw new Error('Second property failed');
        }
        return origSetProperty(prop, value, priority);
      };

      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e2', set: { color: 'green', backgroundColor: '#000' } },
        { op: 'addClass', target: 'e1', class: 'kept-after-partial' },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, false);
      assert.equal(report.status, 'partial');
      assert.equal(report.appliedCount, 1);
      assert.equal(report.failedCount, 1);
      assert.equal(report.results[0].changed, true);
      assert.equal(report.results[0].error.code, 'DOM_MUTATION_ERROR');
      assert.equal(report.results[1].status, 'applied');
      assert.equal(f.buttonEl.style.getPropertyValue('color'), 'green');
      assert.equal(f.bodyEl.classList.contains('kept-after-partial'), true);
      assert.ok(report.undoRecord);

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, true);
      assert.equal(f.buttonEl.style.getPropertyValue('color'), 'blue');
      assert.equal(f.buttonEl.style.getPropertyPriority('color'), 'important');
      assert.equal(f.bodyEl.classList.contains('kept-after-partial'), false);
    });

    it('reports changed: false and leaves no dangling style snapshot when first setProperty() throws', () => {
      const f = createFixture();
      f.bodyEl.style.setProperty = () => {
        throw new Error('Immediate failure on first property');
      };

      // Case A: single failing instruction -> no undoRecord
      const soloCompiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red', backgroundColor: '#000' } },
      ]);
      const soloReport = applyTransformation(soloCompiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(soloReport.success, false);
      assert.equal(soloReport.status, 'failed');
      assert.equal(soloReport.results[0].changed, false);
      assert.equal(soloReport.results[0].error.code, 'DOM_MUTATION_ERROR');
      assert.equal(soloReport.undoRecord, null);
      assert.equal(f.bodyEl.hasAttribute('style'), false);

      // Case B: same element also gets a class added -> undo must restore class cleanly without style conflict/error
      const mixedCompiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red' } },
        { op: 'addClass', target: 'e1', class: 'class-only' },
      ]);
      const mixedReport = applyTransformation(mixedCompiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(mixedReport.status, 'partial');
      assert.equal(mixedReport.results[0].changed, false);
      assert.equal(mixedReport.results[1].status, 'applied');
      const undoMixed = undoTransformation(mixedReport.undoRecord);
      assert.equal(undoMixed.success, true);
      assert.equal(undoMixed.status, 'restored');
      assert.equal(f.bodyEl.classList.contains('class-only'), false);
      assert.equal(f.bodyEl.hasAttribute('style'), false);
    });

    it('preserves first-touch original snapshot when a later style op on the same element partially mutates and throws', () => {
      const f = createFixture();
      const origSetProperty = f.buttonEl.style.setProperty.bind(f.buttonEl.style);
      let calls = 0;
      f.buttonEl.style.setProperty = (prop, value, priority) => {
        calls++;
        // Call 1 (op 0): color = red (succeeds)
        // Call 2 (op 1): fontSize = 20px (succeeds)
        // Call 3 (op 1): backgroundColor = black (throws)
        if (calls === 3) {
          throw new Error('Third setProperty failed');
        }
        return origSetProperty(prop, value, priority);
      };

      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e2', set: { color: 'red' } },
        { op: 'style', target: 'e2', set: { fontSize: '20px', backgroundColor: '#000' } },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.status, 'partial');
      assert.equal(report.appliedCount, 1);
      assert.equal(report.failedCount, 1);
      assert.equal(report.results[0].status, 'applied');
      assert.equal(report.results[1].status, 'failed');
      assert.equal(report.results[1].changed, true);
      assert.equal(f.buttonEl.style.getPropertyValue('font-size'), '20px');

      const undoReport = undoTransformation(report.undoRecord);
      assert.equal(undoReport.success, true);
      assert.equal(f.buttonEl.style.getPropertyValue('color'), 'blue');
      assert.equal(f.buttonEl.style.getPropertyPriority('color'), 'important');
      assert.equal(f.buttonEl.style.getPropertyValue('font-size'), '');
    });

    it('catches throwing registry.resolve(), throwing isConnected, and throwing classifyElement() without bypassing protection', () => {
      const f = createFixture();
      const bp = structuredClone(f.blueprint);
      bp.nodes.e6 = { t: 'div' };
      bp.nodes.e7 = { t: 'div' };
      bp.nodes.e8 = { t: 'div' };

      const compiled = compileFixturePlan(bp, [
        { op: 'style', target: 'e6', set: { color: 'red' } },   // resolve() throws
        { op: 'style', target: 'e7', set: { color: 'red' } },   // isConnected getter throws
        { op: 'style', target: 'e8', set: { color: 'red' } },   // classifyElement() throws
        { op: 'addClass', target: 'e1', class: 'still-works' }, // valid subsequent op
      ]);
      assert.equal(compiled.success, true);

      const brokenConnectedEl = createFakeElement('div');
      Object.defineProperty(brokenConnectedEl, 'isConnected', {
        get() {
          throw new Error('isConnected getter exploded');
        },
      });

      // Trigger a throw inside safety.js classifyElement() when reading getAttribute('autocomplete')
      const brokenSafetyEl = createFakeElement('input', { type: 'text' });
      brokenSafetyEl.getAttribute = () => {
        throw new Error('getAttribute exploded in classifyElement');
      };

      const throwingRegistry = {
        epoch: f.epoch,
        resolve(id) {
          if (id === 'e6') throw new Error('WeakRef deref threw');
          if (id === 'e7') return brokenConnectedEl;
          if (id === 'e8') return brokenSafetyEl;
          if (id === 'e1') return f.bodyEl;
          return null;
        },
      };

      const report = applyTransformation(compiled, {
        registry: throwingRegistry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, false);
      assert.equal(report.phase, 'execution');
      assert.equal(report.status, 'partial');
      assert.equal(report.appliedCount, 1);
      assert.equal(report.failedCount, 3);
      assert.equal(report.results[0].error.code, 'TARGET_RESOLUTION_ERROR');
      assert.equal(report.results[0].changed, false);
      assert.equal(report.results[1].error.code, 'TARGET_RESOLUTION_ERROR');
      assert.equal(report.results[1].changed, false);
      assert.equal(report.results[2].error.code, 'PROTECTION_CHECK_ERROR');
      assert.equal(report.results[2].changed, false);
      assert.equal(brokenSafetyEl.hasAttribute('style'), false, 'must never mutate when protection check throws');
      assert.equal(report.results[3].status, 'applied');
      assert.equal(f.bodyEl.classList.contains('still-works'), true);
    });
  });

  describe('Status semantics & classifyElement() return contract (Stage 3B.2)', () => {
    it('reports overall status "failed" (not "partial") when a failing operation performs no mutation', () => {
      const f = createFixture();
      const compiled = compileFixturePlan(f.blueprint, [
        { op: 'style', target: 'e1', set: { color: 'red' } },
      ]);

      const emptyRegistry = { epoch: f.epoch, resolve: () => null };
      const report = applyTransformation(compiled, {
        registry: emptyRegistry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });

      assert.equal(report.success, false);
      assert.equal(report.status, 'failed');
      assert.equal(report.appliedCount, 0);
      assert.equal(report.failedCount, 1);
      assert.equal(report.results[0].changed, false);
      assert.equal(report.results[0].error.code, 'TARGET_NOT_FOUND');
      assert.equal(report.undoRecord, null);
    });

    it('strictly validates classifyElement() return contract and fails closed on malformed values', async () => {
      const virtualSafetyUrl = 'transformer-test-safety:stub';
      const safetyHook = registerHooks({
        resolve(specifier, context, nextResolve) {
          if (
            specifier === './safety.js' &&
            context.parentURL?.includes('transform-engine.js?safety-contract-test=1')
          ) {
            return { url: virtualSafetyUrl, shortCircuit: true };
          }
          return nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
          if (url === virtualSafetyUrl) {
            return {
              format: 'module',
              shortCircuit: true,
              source: 'export function classifyElement(el) { return globalThis.__testClassifyElement(el); }',
            };
          }
          return nextLoad(url, context);
        },
      });

      try {
        const { applyTransformation: applyWithStubSafety } = await import('./transform-engine.js?safety-contract-test=1');

        const cases = [
          {
            name: 'valid unprotected decision ({ action: keep, descend: true, protect: null })',
            decision: () => ({ action: 'keep', descend: true, protect: null }),
            expectedStatus: 'applied',
            expectedCode: null,
            mutated: true,
          },
          {
            name: 'skipped decision without protect ({ action: skip, descend: false, protect: null })',
            decision: () => ({ action: 'skip', descend: false, protect: null }),
            expectedStatus: 'failed',
            expectedCode: 'SKIPPED_TARGET',
            mutated: false,
          },
          {
            name: 'skipped decision with protect ({ action: skip, descend: false, protect: frame })',
            decision: () => ({ action: 'skip', descend: false, protect: 'frame' }),
            expectedStatus: 'failed',
            expectedCode: 'SKIPPED_TARGET',
            mutated: false,
          },
          {
            name: 'valid protected decision ({ action: keep, descend: false, protect: sensitive })',
            decision: () => ({ action: 'keep', descend: false, protect: 'sensitive' }),
            expectedStatus: 'failed',
            expectedCode: 'PROTECTED_TARGET',
            mutated: false,
          },
          {
            name: 'empty object {}',
            decision: () => ({}),
            expectedStatus: 'failed',
            expectedCode: 'PROTECTION_CHECK_ERROR',
            mutated: false,
          },
          {
            name: 'primitive string',
            decision: () => 'safe',
            expectedStatus: 'failed',
            expectedCode: 'PROTECTION_CHECK_ERROR',
            mutated: false,
          },
          {
            name: 'primitive boolean true',
            decision: () => true,
            expectedStatus: 'failed',
            expectedCode: 'PROTECTION_CHECK_ERROR',
            mutated: false,
          },
          {
            name: 'null',
            decision: () => null,
            expectedStatus: 'failed',
            expectedCode: 'PROTECTION_CHECK_ERROR',
            mutated: false,
          },
          {
            name: 'unexpected protect value',
            decision: () => ({ action: 'keep', descend: true, protect: 'unknown' }),
            expectedStatus: 'failed',
            expectedCode: 'PROTECTION_CHECK_ERROR',
            mutated: false,
          },
          {
            name: 'throwing classifyElement()',
            decision: () => { throw new Error('Safety check exploded'); },
            expectedStatus: 'failed',
            expectedCode: 'PROTECTION_CHECK_ERROR',
            mutated: false,
          },
        ];

        for (const tc of cases) {
          const f = createFixture();
          const compiled = compileFixturePlan(f.blueprint, [
            { op: 'style', target: 'e1', set: { color: 'red' } },
          ]);

          globalThis.__testClassifyElement = tc.decision;
          const report = applyWithStubSafety(compiled, {
            registry: f.registry,
            expectedEpoch: f.epoch,
            expectedHost: f.host,
            rootElement: f.rootEl,
          });

          assert.equal(report.results[0].status, tc.expectedStatus, tc.name);
          assert.equal(report.results[0].changed, tc.mutated, tc.name);
          assert.equal(f.bodyEl.hasAttribute('style'), tc.mutated, tc.name);
          if (tc.expectedCode) {
            assert.equal(report.results[0].error.code, tc.expectedCode, tc.name);
            assert.equal(report.success, false, tc.name);
            assert.equal(report.status, 'failed', tc.name);
          } else {
            assert.equal(report.success, true, tc.name);
            assert.equal(report.status, 'applied', tc.name);
          }
        }

        // Subsequent valid instruction executes after malformed protection-check failure
        const f = createFixture();
        const compiled = compileFixturePlan(f.blueprint, [
          { op: 'style', target: 'e1', set: { color: 'red' } },
          { op: 'addClass', target: 'e2', class: 'after-malformed-safety' },
        ]);
        globalThis.__testClassifyElement = (el) => {
          if (el === f.bodyEl) return {};
          return { action: 'keep', descend: true, protect: null };
        };

        const report = applyWithStubSafety(compiled, {
          registry: f.registry,
          expectedEpoch: f.epoch,
          expectedHost: f.host,
          rootElement: f.rootEl,
        });

        assert.equal(report.success, false);
        assert.equal(report.status, 'partial');
        assert.equal(report.appliedCount, 1);
        assert.equal(report.failedCount, 1);
        assert.equal(report.results[0].error.code, 'PROTECTION_CHECK_ERROR');
        assert.equal(report.results[0].changed, false);
        assert.equal(f.bodyEl.hasAttribute('style'), false);
        assert.equal(report.results[1].status, 'applied');
        assert.equal(f.buttonEl.classList.contains('after-malformed-safety'), true);

        // Skipped target followed by valid target -> SKIPPED_TARGET, second executes, overall partial
        const fSkip = createFixture();
        const compiledSkip = compileFixturePlan(fSkip.blueprint, [
          { op: 'style', target: 'e1', set: { color: 'red' } },
          { op: 'addClass', target: 'e2', class: 'after-skipped-target' },
        ]);
        globalThis.__testClassifyElement = (el) => {
          if (el === fSkip.bodyEl) return { action: 'skip', descend: false, protect: null };
          return { action: 'keep', descend: true, protect: null };
        };

        const skipReport = applyWithStubSafety(compiledSkip, {
          registry: fSkip.registry,
          expectedEpoch: fSkip.epoch,
          expectedHost: fSkip.host,
          rootElement: fSkip.rootEl,
        });

        assert.equal(skipReport.success, false);
        assert.equal(skipReport.status, 'partial');
        assert.equal(skipReport.appliedCount, 1);
        assert.equal(skipReport.failedCount, 1);
        assert.equal(skipReport.results[0].status, 'failed');
        assert.equal(skipReport.results[0].changed, false);
        assert.equal(skipReport.results[0].error.code, 'SKIPPED_TARGET');
        assert.equal(fSkip.bodyEl.hasAttribute('style'), false, 'skipped target must not be mutated');
        assert.equal(skipReport.results[1].status, 'applied');
        assert.equal(skipReport.results[1].changed, true);
        assert.equal(fSkip.buttonEl.classList.contains('after-skipped-target'), true);
      } finally {
        delete globalThis.__testClassifyElement;
        safetyHook.deregister();
      }
    });
  });
});
