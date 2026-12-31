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

  describe('Preservation-policy preflight enforcement (Stage 3D.2C.3)', () => {
    function makeMeta(overrides = {}) {
      return {
        tier: 'interactive',
        hasOwnText: false,
        hasInteractiveDescendant: false,
        hasContentDescendant: false,
        isAccessibilityHidden: false,
        isExplicitlyDecorative: false,
        protect: null,
        complete: true,
        ...overrides,
      };
    }

    function makeCraftedCompileResult(f, instructions, global = {}) {
      return {
        success: true,
        instructions: instructions.map((instr, idx) => ({
          order: idx,
          sourceIndex: idx,
          ...instr,
        })),
        global,
        diagnostics: [],
        blueprintMetadata: {
          version: '0.1',
          epoch: f.epoch,
          host: f.host,
          title: 'Crafted',
          viewport: [1200, 900],
          colorScheme: 'light',
          root: 'e1',
          elementCount: 5,
        },
      };
    }

    it('uses live registry getMeta() for interactive/content-bearing targets and allows genuine decorative only', () => {
      const f = createFixture();
      // e2 = interactive button, e3 = content-bearing text, e6 = verified decorative div
      const decoEl = createFakeElement('div');
      const e6 = f.registry.assign(decoEl);
      f.registry.setMeta('e2', makeMeta({ tier: 'interactive', hasOwnText: true }));
      f.registry.setMeta('e3', makeMeta({ tier: 'content-bearing', hasOwnText: true }));
      f.registry.setMeta(e6, makeMeta({ tier: 'decorative', isExplicitlyDecorative: true }));

      // Interactive low opacity rejected atomically before any mutation
      const dimBtn = makeCraftedCompileResult(f, [
        { id: 'style-0', type: 'style', targetId: 'e3', payload: { color: 'green' } },
        { id: 'style-1', type: 'style', targetId: 'e2', payload: { opacity: '0.2' } },
      ]);
      const dimReport = applyTransformation(dimBtn, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(dimReport.success, false);
      assert.equal(dimReport.phase, 'preflight');
      assert.equal(dimReport.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.equal(dimReport.undoRecord, null);
      assert.equal(f.boxEl.style.getPropertyValue('color'), '', 'sibling safe op must not run on preflight rejection');
      const opErr = dimReport.diagnostics.find((d) => d.code === 'INTERACTIVE_LOW_OPACITY');
      assert.ok(opErr);
      assert.equal(opErr.targetTier, 'interactive');
      assert.equal(opErr.evidenceStatus, 'known-complete');
      assert.deepEqual(opErr.operationIds, ['style-1']);

      // Content-bearing tiny fontSize rejected
      const tinyText = makeCraftedCompileResult(f, [
        { id: 'style-0', type: 'style', targetId: 'e3', payload: { fontSize: '4px' } },
      ]);
      const tinyReport = applyTransformation(tinyText, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(tinyReport.success, false);
      assert.equal(tinyReport.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.ok(tinyReport.diagnostics.some((d) => d.code === 'TEXT_TOO_SMALL' && d.targetTier === 'content-bearing'));

      // Genuine verified decorative element in registry permits display: none as warning-only
      const decoHide = makeCraftedCompileResult(f, [
        { id: 'style-0', type: 'style', targetId: e6, payload: { display: 'none' } },
      ]);
      const decoReport = applyTransformation(decoHide, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(decoReport.success, true);
      assert.equal(decoReport.status, 'applied');
      assert.equal(decoEl.style.getPropertyValue('display'), 'none');
      assert.ok(decoReport.diagnostics.some((d) => d.code === 'DESTRUCTIVE_DISPLAY_NONE' && d.level === 'warning' && d.targetTier === 'decorative'));
    });

    it('never trusts decorative metadata embedded in CompileResult or blueprint fields', () => {
      const f = createFixture();
      // Registry has NO metadata for e3 (and no decorative status).
      const crafted = makeCraftedCompileResult(f, [
        { id: 'style-0', type: 'style', targetId: 'e3', payload: { display: 'none' } },
      ]);
      crafted.targetMeta = {
        e3: makeMeta({ tier: 'decorative', isExplicitlyDecorative: true }),
      };
      crafted.blueprintMetadata.targetMeta = {
        e3: makeMeta({ tier: 'decorative', isExplicitlyDecorative: true }),
      };

      const report = applyTransformation(crafted, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(report.success, false);
      assert.equal(report.phase, 'preflight');
      assert.equal(report.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.equal(report.undoRecord, null);
      assert.equal(f.boxEl.style.getPropertyValue('display'), '');
      const err = report.diagnostics.find((d) => d.code === 'DESTRUCTIVE_DISPLAY_NONE');
      assert.ok(err);
      assert.equal(err.level, 'error');
      assert.equal(err.evidenceStatus, 'unknown');
    });

    it('fails closed on missing, incomplete, protected, malformed, and throwing registry.getMeta()', () => {
      const cases = [
        { name: 'missing getMeta', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id) }), expectedStatus: 'unknown' },
        { name: 'returns null', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id), getMeta: () => null }), expectedStatus: 'unknown' },
        { name: 'returns malformed', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id), getMeta: () => ({ tier: 'decorative', complete: false, protect: null }) }), expectedStatus: 'unknown' },
        { name: 'throws', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id), getMeta: () => { throw new Error('meta boom'); } }), expectedStatus: 'unknown' },
        { name: 'incomplete meta', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id), getMeta: () => makeMeta({ tier: null, complete: false }) }), expectedStatus: 'incomplete' },
        { name: 'protected meta', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id), getMeta: () => makeMeta({ tier: 'interactive', protect: 'sensitive', complete: true }) }), expectedStatus: 'incomplete' },
        { name: 'missing protect key', reg: (f) => ({ epoch: f.epoch, resolve: (id) => f.registry.resolve(id), getMeta: () => { const m = makeMeta({ tier: 'decorative', isExplicitlyDecorative: true }); delete m.protect; return m; } }), expectedStatus: 'unknown' },
      ];

      for (const tc of cases) {
        const f = createFixture();
        const crafted = makeCraftedCompileResult(f, [
          { id: 'style-0', type: 'style', targetId: 'e3', payload: { display: 'none' } },
        ]);
        const report = applyTransformation(crafted, {
          registry: tc.reg(f),
          expectedEpoch: f.epoch,
          expectedHost: f.host,
          rootElement: f.rootEl,
        });
        assert.equal(report.success, false, tc.name);
        assert.equal(report.error.code, 'PRESERVATION_POLICY_VIOLATION', tc.name);
        assert.equal(report.undoRecord, null, tc.name);
        assert.equal(f.boxEl.style.getPropertyValue('display'), '', tc.name);
        const err = report.diagnostics.find((d) => d.code === 'DESTRUCTIVE_DISPLAY_NONE');
        assert.ok(err, tc.name);
        assert.equal(err.evidenceStatus, tc.expectedStatus, tc.name);
      }
    });

    it('rejects single-op and multi-op combined style violations and preserves earlier errors on reversal', () => {
      const f = createFixture();
      // Single-op combined box collapse + same-color concealment
      const single = makeCraftedCompileResult(f, [
        {
          id: 'style-0',
          type: 'style',
          targetId: 'e3',
          payload: { width: '0px', overflow: 'hidden', color: '#222222', backgroundColor: '#222222' },
        },
      ]);
      const singleReport = applyTransformation(single, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(singleReport.success, false);
      assert.equal(singleReport.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.ok(singleReport.diagnostics.some((d) => d.code === 'COMBINED_BOX_COLLAPSE'));
      assert.ok(singleReport.diagnostics.some((d) => d.code === 'COMBINED_SAME_COLOR_CONCEALMENT'));
      assert.equal(f.boxEl.style.getPropertyValue('width'), '');

      // Multi-op split box collapse with unrelated padding op (must exclude style-2)
      const split = makeCraftedCompileResult(f, [
        { id: 'style-0', type: 'style', targetId: 'e3', payload: { width: '0px' } },
        { id: 'style-1', type: 'style', targetId: 'e3', payload: { overflow: 'hidden' } },
        { id: 'style-2', type: 'style', targetId: 'e3', payload: { padding: '12px' } },
      ]);
      const splitReport = applyTransformation(split, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(splitReport.success, false);
      const boxErr = splitReport.diagnostics.find((d) => d.code === 'COMBINED_BOX_COLLAPSE');
      assert.ok(boxErr);
      assert.equal(boxErr.operationIndex, 0);
      assert.deepEqual(boxErr.operationIds, ['style-0', 'style-1']);
      assert.deepEqual(boxErr.details.properties, ['overflow', 'width']);
      assert.equal(f.boxEl.style.getPropertyValue('padding'), '4px', 'must not mutate padding on rejection');

      // Reversal does NOT erase earlier destructive display: none
      const reversed = makeCraftedCompileResult(f, [
        { id: 'style-0', type: 'style', targetId: 'e3', payload: { display: 'none' } },
        { id: 'style-1', type: 'style', targetId: 'e3', payload: { display: 'flex' } },
      ]);
      const revReport = applyTransformation(reversed, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(revReport.success, false);
      assert.equal(revReport.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.ok(revReport.diagnostics.some((d) => d.code === 'DESTRUCTIVE_DISPLAY_NONE' && d.operationIds[0] === 'style-0'));
      assert.equal(f.boxEl.style.getPropertyValue('display'), '');
    });

    it('evaluates combined attribute accessibility degradations using live DOM attributes (ignoring caller extras)', () => {
      const f = createFixture();
      f.registry.setMeta('e2', makeMeta({ tier: 'interactive', hasOwnText: false }));

      // e2 already has live DOM aria-hidden="true" from createFixture().
      // Combining tabindex="-1" must trigger COMBINED_A11Y_HIDDEN_DEGRADATION using live DOM state.
      const comboWithLive = makeCraftedCompileResult(f, [
        { id: 'setAttr-0-0', type: 'setAttr', targetId: 'e2', payload: { name: 'tabindex', value: '-1' } },
      ]);
      comboWithLive.existingAttrs = { e2: {} }; // spoofed caller field must be ignored
      const liveReport = applyTransformation(comboWithLive, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(liveReport.success, false);
      assert.equal(liveReport.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.equal(liveReport.undoRecord, null);
      assert.equal(f.buttonEl.hasAttribute('tabindex'), false);
      const comboErr = liveReport.diagnostics.find((d) => d.code === 'COMBINED_A11Y_HIDDEN_DEGRADATION');
      assert.ok(comboErr);
      assert.deepEqual(comboErr.details.existingStateAttrs, ['aria-hidden']);
      assert.deepEqual(comboErr.operationIds, ['setAttr-0-0']);

      // Reversing aria-hidden still blocks per-op DESTRUCTIVE_ARIA_HIDDEN
      const f2 = createFixture();
      f2.registry.setMeta('e2', makeMeta({ tier: 'interactive', hasOwnText: false }));
      const revAttr = makeCraftedCompileResult(f2, [
        { id: 'setAttr-0-0', type: 'setAttr', targetId: 'e2', payload: { name: 'aria-hidden', value: 'true' } },
        { id: 'setAttr-1-0', type: 'setAttr', targetId: 'e2', payload: { name: 'aria-hidden', value: 'false' } },
      ]);
      const revAttrReport = applyTransformation(revAttr, {
        registry: f2.registry,
        expectedEpoch: f2.epoch,
        expectedHost: f2.host,
        rootElement: f2.rootEl,
      });
      assert.equal(revAttrReport.success, false);
      assert.ok(revAttrReport.diagnostics.some((d) => d.code === 'DESTRUCTIVE_ARIA_HIDDEN'));
      assert.equal(f2.buttonEl.getAttribute('aria-hidden'), 'true');

      // Does not inspect attributes on protected elements
      let protectedAttrRead = false;
      const origGetAttr = f2.passwordEl.getAttribute.bind(f2.passwordEl);
      f2.passwordEl.getAttribute = (name) => {
        protectedAttrRead = true;
        return origGetAttr(name);
      };
      const onProtected = makeCraftedCompileResult(f2, [
        { id: 'setAttr-0-0', type: 'setAttr', targetId: 'e5', payload: { name: 'data-testid', value: 'x' } },
      ]);
      const protReport = applyTransformation(onProtected, {
        registry: f2.registry,
        expectedEpoch: f2.epoch,
        expectedHost: f2.host,
        rootElement: f2.rootEl,
      });
      assert.equal(protReport.success, false);
      assert.equal(protectedAttrRead, false, 'must not read live attributes from protected elements');
    });

    it('rejects global CSS variable cycles/malformed atomically and allows raw tokens + warning-only runtime verification', () => {
      const f = createFixture();
      const badGlobal = makeCraftedCompileResult(
        f,
        [{ id: 'style-0', type: 'style', targetId: 'e1', payload: { color: 'green' } }],
        {
          colorScheme: 'dark',
          cssVariables: {
            '--a': 'var(--b)',
            '--b': 'var(--a)',
            '--bad': 'var(--x, )',
          },
        }
      );
      const badReport = applyTransformation(badGlobal, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(badReport.success, false);
      assert.equal(badReport.phase, 'preflight');
      assert.equal(badReport.error.code, 'PRESERVATION_POLICY_VIOLATION');
      assert.equal(badReport.undoRecord, null);
      assert.ok(badReport.diagnostics.some((d) => d.code === 'GLOBAL_CSS_VAR_CYCLE' && d.scope === 'global'));
      assert.ok(badReport.diagnostics.some((d) => d.code === 'GLOBAL_CSS_VAR_MALFORMED' && d.scope === 'global'));
      // Zero mutations across BOTH global rootElement and element instructions
      assert.equal(f.rootEl.getAttribute('style'), '--existing: #333;');
      assert.equal(f.bodyEl.hasAttribute('style'), false);

      // Raw tokens (none, transparent, 0, 0px) + class op succeed with explicit runtime-verification flags
      const warnOnly = makeCraftedCompileResult(
        f,
        [{ id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'themed' } }],
        {
          cssVariables: {
            '--border': 'none',
            '--bg': 'transparent',
            '--gap': '0',
            '--pad': '0px',
          },
        }
      );
      const warnReport = applyTransformation(warnOnly, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
      });
      assert.equal(warnReport.success, true);
      assert.equal(warnReport.status, 'applied');
      assert.equal(warnReport.requiresRuntimeVerification, true);
      assert.ok(warnReport.diagnostics.some((d) => d.code === 'GLOBAL_CSS_VARS_REQUIRE_RUNTIME_VERIFICATION' && d.scope === 'global' && d.requiresRuntimeVerification === true));
      assert.ok(warnReport.diagnostics.some((d) => d.code === 'CLASS_OP_REQUIRES_RUNTIME_VERIFICATION' && d.targetId === 'e3' && d.requiresRuntimeVerification === true));
      assert.equal(f.boxEl.classList.contains('themed'), true);
      assert.ok(warnReport.undoRecord);
    });
  });

  describe('Runtime verification and scoped rollback (Stage 3D.2C.4)', () => {
    function makeMeta(overrides = {}) {
      return {
        tier: 'content-bearing',
        hasOwnText: true,
        hasInteractiveDescendant: false,
        hasContentDescendant: false,
        isAccessibilityHidden: false,
        isExplicitlyDecorative: false,
        protect: null,
        complete: true,
        ...overrides,
      };
    }

    function makeCompiled(f, instructions, global = {}) {
      return {
        success: true,
        instructions: instructions.map((instr, idx) => ({ order: idx, sourceIndex: idx, ...instr })),
        global,
        diagnostics: [],
        blueprintMetadata: {
          version: '0.1',
          epoch: f.epoch,
          host: f.host,
          title: 'Verify',
          viewport: [1200, 900],
          colorScheme: 'light',
          root: 'e1',
          elementCount: 5,
        },
      };
    }

    function attachRect(el, rectFn) {
      el.getBoundingClientRect = rectFn;
    }

    function makeComputedFn(mapFn) {
      return (el) => {
        const props = mapFn(el);
        return {
          getPropertyValue: (name) => props[name] ?? '',
        };
      };
    }

    it('detects class-induced display:none, rolls back only the regressed target, and keeps unrelated mutation undoable', () => {
      const f = createFixture();
      f.registry.setMeta('e2', makeMeta({ tier: 'interactive' }));
      f.registry.setMeta('e3', makeMeta({ tier: 'content-bearing' }));
      attachRect(f.buttonEl, () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }));
      attachRect(f.boxEl, () => (
        f.boxEl.classList.contains('hide-via-css')
          ? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
          : { left: 10, top: 60, right: 210, bottom: 160, width: 200, height: 100 }
      ));

      const getComputedStyle = makeComputedFn((el) => {
        if (el === f.boxEl && el.classList.contains('hide-via-css')) {
          return { display: 'none', visibility: 'visible', opacity: '1', color: 'rgb(0, 0, 0)', 'background-color': 'rgb(255, 255, 255)', position: 'static', 'z-index': 'auto', 'pointer-events': 'auto' };
        }
        return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(0, 0, 0)', 'background-color': 'rgb(255, 255, 255)', position: 'static', 'z-index': 'auto', 'pointer-events': 'auto' };
      });

      const compiled = makeCompiled(f, [
        { id: 'addClass-0', type: 'addClass', targetId: 'e2', payload: { className: 'safe-btn' } },
        { id: 'addClass-1', type: 'addClass', targetId: 'e3', payload: { className: 'hide-via-css' } },
      ]);

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
        getComputedStyle,
        viewportWidth: 1200,
        viewportHeight: 900,
      });

      assert.equal(report.success, false, 'verification failure must never report clean success');
      assert.equal(report.status, 'partial');
      assert.equal(report.verification.status, 'rolled-back');
      assert.ok(report.verification.findings.some((x) => x.targetId === 'e3' && x.severity === 'confirmed' && x.code === 'RUNTIME_DISPLAY_NONE'));
      assert.equal(report.verification.rollbacks.length, 1);
      assert.equal(report.verification.rollbacks[0].targetId, 'e3');
      assert.equal(report.verification.rollbacks[0].status, 'rolled-back');
      // e3 rolled back, e2 preserved
      assert.equal(f.boxEl.classList.contains('hide-via-css'), false);
      assert.equal(f.buttonEl.classList.contains('safe-btn'), true);
      assert.ok(report.undoRecord);
      assert.equal(report.undoRecord.elements.length, 1);
      assert.equal(report.undoRecord.elements[0].targetId, 'e2');

      const undo = undoTransformation(report.undoRecord);
      assert.equal(undo.success, true);
      assert.equal(f.buttonEl.classList.contains('safe-btn'), false);
    });

    it('detects visibility, opacity, collapsed dimensions, same-color, and offscreen regressions and ignores already-hidden baselines', () => {
      const f = createFixture();
      const alreadyHidden = createFakeElement('div');
      const e6 = f.registry.assign(alreadyHidden);
      f.registry.setMeta('e3', makeMeta());
      f.registry.setMeta(e6, makeMeta());

      attachRect(alreadyHidden, () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }));
      attachRect(f.boxEl, () => {
        if (f.boxEl.classList.contains('collapse')) return { left: 10, top: 60, right: 10, bottom: 60, width: 0, height: 0 };
        if (f.boxEl.classList.contains('offscreen')) return { left: -3000, top: 60, right: -2800, bottom: 160, width: 200, height: 100 };
        return { left: 10, top: 60, right: 210, bottom: 160, width: 200, height: 100 };
      });

      const getComputedStyle = makeComputedFn((el) => {
        if (el === alreadyHidden) {
          return { display: 'none', visibility: 'hidden', opacity: '0', color: 'rgb(0,0,0)', 'background-color': 'rgb(0,0,0)', position: 'static', 'z-index': 'auto' };
        }
        if (el.classList.contains('hide-vis')) {
          return { display: 'block', visibility: 'hidden', opacity: '1', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
        }
        if (el.classList.contains('hide-op')) {
          return { display: 'block', visibility: 'visible', opacity: '0', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
        }
        if (el.classList.contains('same-col')) {
          return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(17, 17, 17)', 'background-color': 'rgb(17, 17, 17)', position: 'static', 'z-index': 'auto' };
        }
        return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: el.classList.contains('offscreen') ? 'fixed' : 'static', 'z-index': 'auto' };
      });

      // Already-hidden target must NOT trigger a regression
      const okHidden = applyTransformation(
        makeCompiled(f, [{ id: 'addClass-0', type: 'addClass', targetId: e6, payload: { className: 'noop-hidden' } }]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(okHidden.success, true);
      assert.equal(okHidden.verification.status, 'passed');
      assert.equal(okHidden.verification.confirmedCount, 0);

      for (const [cls, expectedCode] of [
        ['hide-vis', 'RUNTIME_VISIBILITY_HIDDEN'],
        ['hide-op', 'RUNTIME_OPACITY_ZERO'],
        ['collapse', 'RUNTIME_BOX_COLLAPSED'],
        ['same-col', 'RUNTIME_SAME_COLOR_CONCEALMENT'],
        ['offscreen', 'RUNTIME_OFFSCREEN_DISPLACEMENT'],
      ]) {
        const r = applyTransformation(
          makeCompiled(f, [{ id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: cls } }]),
          { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle, viewportWidth: 1200, viewportHeight: 900 }
        );
        assert.equal(r.success, false, cls);
        assert.equal(r.status, 'rolled-back', cls);
        assert.equal(r.undoRecord, null, cls);
        assert.equal(f.boxEl.classList.contains(cls), false, cls);
        assert.ok(r.verification.findings.some((x) => x.code === expectedCode && x.severity === 'confirmed'), cls);
      }
    });

    it('detects global CSS variable regression, rolls back ONLY owned vars, and preserves unrelated root inline edits', () => {
      const f = createFixture();
      f.registry.setMeta('e3', makeMeta());
      attachRect(f.boxEl, () => ({ left: 10, top: 60, right: 210, bottom: 160, width: 200, height: 100 }));
      attachRect(f.rootEl, () => ({ left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900 }));

      // Simulate site CSS consuming --brand to match fg color AND an unrelated external root var added mid-apply
      const origSetProperty = f.rootEl.style.setProperty.bind(f.rootEl.style);
      f.rootEl.style.setProperty = (prop, value, priority) => {
        origSetProperty(prop, value, priority);
        if (prop === '--brand') {
          origSetProperty('--user-custom', 'pink');
        }
      };

      const getComputedStyle = makeComputedFn((el) => {
        if (el === f.boxEl && f.rootEl.style.getPropertyValue('--brand') === '#111111') {
          return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(17, 17, 17)', 'background-color': 'rgb(17, 17, 17)', position: 'static', 'z-index': 'auto' };
        }
        return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(17, 17, 17)', 'background-color': 'rgb(255, 255, 255)', position: 'static', 'z-index': 'auto' };
      });

      const compiled = makeCompiled(
        f,
        [{ id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'themed' } }],
        { cssVariables: { '--brand': '#111111' } }
      );

      const report = applyTransformation(compiled, {
        registry: f.registry,
        expectedEpoch: f.epoch,
        expectedHost: f.host,
        rootElement: f.rootEl,
        getComputedStyle,
        viewportWidth: 1200,
        viewportHeight: 900,
      });

      assert.equal(report.success, false);
      assert.equal(report.verification.status, 'rolled-back');
      // Only --brand rolled back; --existing and externally added --user-custom preserved!
      assert.equal(f.rootEl.style.getPropertyValue('--brand'), '');
      assert.equal(f.rootEl.style.getPropertyValue('--existing'), '#333');
      assert.equal(f.rootEl.style.getPropertyValue('--user-custom'), 'pink');
      assert.ok(report.verification.rollbacks.some((r) => r.scope === 'global' && r.status === 'rolled-back'));
      assert.ok(report.verification.findings.some((x) => x.code === 'RUNTIME_GLOBAL_CONSUMERS_UNVERIFIED' && x.severity === 'unverifiable'));
    });

    it('reports rollback-conflict without overwriting an external style edit on a regressed target', () => {
      const f = createFixture();
      f.registry.setMeta('e3', makeMeta());
      attachRect(f.boxEl, () => ({ left: 10, top: 60, right: 210, bottom: 160, width: 200, height: 100 }));

      // Simulate an external script mutating inline style AFTER our style write finished
      // (during the post-mutation verification read, right before rollback).
      let extDone = false;
      const getComputedStyle = makeComputedFn((el) => {
        if (el === f.boxEl && el.style.getPropertyValue('color') === 'red') {
          if (!extDone) {
            extDone = true;
            f.boxEl.style.setProperty('font-weight', 'bold');
          }
          return { display: 'block', visibility: 'hidden', opacity: '1', color: 'rgb(255,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
        }
        return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
      });

      const report = applyTransformation(
        makeCompiled(f, [{ id: 'style-0', type: 'style', targetId: 'e3', payload: { color: 'red' } }]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle, viewportWidth: 1200, viewportHeight: 900 }
      );

      assert.equal(report.success, false);
      assert.equal(report.verification.status, 'rollback-conflict');
      assert.equal(f.boxEl.style.getPropertyValue('font-weight'), 'bold', 'must not overwrite external edit');
      assert.equal(report.verification.rollbacks[0].results[0].error.code, 'ROLLBACK_STYLE_CONFLICT');
    });

    it('reports suspicious for interactive low-opacity / decorative hiding and unverifiable when observation APIs are absent', () => {
      const f = createFixture();
      const decoEl = createFakeElement('div');
      const e6 = f.registry.assign(decoEl);
      f.registry.setMeta('e2', makeMeta({ tier: 'interactive' }));
      f.registry.setMeta(e6, makeMeta({ tier: 'decorative', hasOwnText: false, isExplicitlyDecorative: true }));
      attachRect(f.buttonEl, () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }));
      attachRect(decoEl, () => ({ left: 10, top: 200, right: 50, bottom: 240, width: 40, height: 40 }));

      const getComputedStyle = makeComputedFn((el) => {
        if (el === f.buttonEl && el.classList.contains('dim-it')) {
          return { display: 'block', visibility: 'visible', opacity: '0.3', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
        }
        if (el === decoEl && el.classList.contains('hide-deco')) {
          return { display: 'none', visibility: 'visible', opacity: '1', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
        }
        return { display: 'block', visibility: 'visible', opacity: '1', color: 'rgb(0,0,0)', 'background-color': 'rgb(255,255,255)', position: 'static', 'z-index': 'auto' };
      });

      const dimRep = applyTransformation(
        makeCompiled(f, [{ id: 'addClass-0', type: 'addClass', targetId: 'e2', payload: { className: 'dim-it' } }]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(dimRep.success, true);
      assert.equal(dimRep.verification.status, 'suspicious');
      assert.ok(dimRep.verification.findings.some((x) => x.code === 'RUNTIME_INTERACTIVE_LOW_OPACITY' && x.severity === 'suspicious'));
      assert.equal(f.buttonEl.classList.contains('dim-it'), true);

      const decoRep = applyTransformation(
        makeCompiled(f, [{ id: 'addClass-0', type: 'addClass', targetId: e6, payload: { className: 'hide-deco' } }]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(decoRep.success, true);
      assert.equal(decoRep.verification.status, 'suspicious');
      assert.ok(decoRep.verification.findings.some((x) => x.code === 'RUNTIME_DECORATIVE_HIDDEN' && x.severity === 'suspicious'));

      // Without getComputedStyle/getBoundingClientRect, status must be 'unverifiable', never 'passed'
      const plain = applyTransformation(
        makeCompiled(f, [{ id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'plain' } }]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl }
      );
      assert.equal(plain.verification.status, 'unverifiable');
      assert.ok(plain.verification.unverifiableCount >= 1);
    });
  });

  describe('Conflict-safe class and attribute rollback (Stage 3D.2C.4.1)', () => {
    function makeMeta(overrides = {}) {
      return {
        tier: 'content-bearing',
        hasOwnText: true,
        hasInteractiveDescendant: false,
        hasContentDescendant: false,
        isAccessibilityHidden: false,
        isExplicitlyDecorative: false,
        protect: null,
        complete: true,
        ...overrides,
      };
    }

    function makeCompiled(f, instructions) {
      return {
        success: true,
        instructions: instructions.map((instr, idx) => ({ order: idx, sourceIndex: idx, ...instr })),
        global: {},
        diagnostics: [],
        blueprintMetadata: {
          version: '0.1',
          epoch: f.epoch,
          host: f.host,
          title: 'ConflictSafe',
          viewport: [1200, 900],
          colorScheme: 'light',
          root: 'e1',
          elementCount: 5,
        },
      };
    }

    function setupVerifiableBox(f, opts = {}) {
      f.registry.setMeta('e3', makeMeta(opts.meta));
      f.boxEl.getBoundingClientRect = () => ({ left: 10, top: 60, right: 210, bottom: 160, width: 200, height: 100 });
      let verifyTriggered = false;
      return (el) => {
        const isAfter = el === f.boxEl && opts.isAfter && opts.isAfter(el);
        if (isAfter && !verifyTriggered && opts.onVerify) {
          verifyTriggered = true;
          opts.onVerify(el);
        }
        const hidden = Boolean(isAfter && opts.hideAfter !== false);
        return {
          getPropertyValue: (name) => ({
            display: hidden ? 'none' : 'block',
            visibility: 'visible',
            opacity: '1',
            color: 'rgb(0,0,0)',
            'background-color': 'rgb(255,255,255)',
            position: 'static',
            'z-index': 'auto',
          }[name] ?? ''),
        };
      };
    }

    it('handles normal addClass and removeClass rollback cleanly', () => {
      const f = createFixture();
      f.boxEl.classList.add('keep-orig');
      const getComputedStyle = setupVerifiableBox(f, {
        isAfter: (el) => el.classList.contains('hide-add'),
      });
      const r = applyTransformation(
        makeCompiled(f, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'hide-add' } },
          { id: 'removeClass-1', type: 'removeClass', targetId: 'e3', payload: { className: 'keep-orig' } },
        ]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(r.success, false);
      assert.equal(r.status, 'rolled-back');
      assert.equal(r.verification.status, 'rolled-back');
      assert.equal(f.boxEl.classList.contains('hide-add'), false);
      assert.equal(f.boxEl.classList.contains('keep-orig'), true);
      assert.equal(r.undoRecord, null);
    });

    it('detects external class edits on rollback and preserves non-conflicting class restoration', () => {
      // External removal after addClass + non-conflicting class still restored
      const f1 = createFixture();
      const cs1 = setupVerifiableBox(f1, {
        isAfter: (el) => el.classList.contains('other-hide'),
        onVerify: (el) => { el.classList.remove('added-a'); },
      });
      const r1 = applyTransformation(
        makeCompiled(f1, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'added-a' } },
          { id: 'addClass-1', type: 'addClass', targetId: 'e3', payload: { className: 'other-hide' } },
        ]),
        { registry: f1.registry, expectedEpoch: f1.epoch, expectedHost: f1.host, rootElement: f1.rootEl, getComputedStyle: cs1, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(r1.success, false);
      assert.equal(r1.status, 'partial');
      assert.equal(r1.verification.status, 'rollback-partial');
      const rb1 = r1.verification.rollbacks[0];
      assert.equal(rb1.status, 'partial');
      assert.ok(rb1.results.some((x) => x.name === 'added-a' && x.status === 'conflict' && x.error.code === 'ROLLBACK_CLASS_CONFLICT'));
      assert.ok(rb1.results.some((x) => x.name === 'other-hide' && x.status === 'restored'));
      assert.equal(f1.boxEl.classList.contains('other-hide'), false);
      assert.equal(f1.boxEl.classList.contains('added-a'), false);
      assert.ok(r1.undoRecord);
      assert.equal(r1.undoRecord.elements[0].classes.has('added-a'), true);
      assert.equal(r1.undoRecord.elements[0].classes.has('other-hide'), false);

      // External re-addition after removeClass
      const f2 = createFixture();
      f2.boxEl.classList.add('orig-cls');
      const cs2 = setupVerifiableBox(f2, {
        isAfter: (el) => el.classList.contains('trigger-hide'),
        onVerify: (el) => { el.classList.add('orig-cls'); },
      });
      const r2 = applyTransformation(
        makeCompiled(f2, [
          { id: 'removeClass-0', type: 'removeClass', targetId: 'e3', payload: { className: 'orig-cls' } },
          { id: 'addClass-1', type: 'addClass', targetId: 'e3', payload: { className: 'trigger-hide' } },
        ]),
        { registry: f2.registry, expectedEpoch: f2.epoch, expectedHost: f2.host, rootElement: f2.rootEl, getComputedStyle: cs2, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(r2.verification.status, 'rollback-partial');
      assert.equal(f2.boxEl.classList.contains('orig-cls'), true, 'must not remove externally re-added class');
      assert.equal(f2.boxEl.classList.contains('trigger-hide'), false);
      assert.ok(r2.verification.rollbacks[0].results.some((x) => x.name === 'orig-cls' && x.error.code === 'ROLLBACK_CLASS_CONFLICT'));

      // Repeated add -> remove preserves originalPresent=false, updates expectedPresent=false; external add conflicts
      const f3 = createFixture();
      const cs3 = setupVerifiableBox(f3, {
        isAfter: (el) => el.classList.contains('hide-me'),
        onVerify: (el) => { el.classList.add('toggle'); },
      });
      const r3 = applyTransformation(
        makeCompiled(f3, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'toggle' } },
          { id: 'removeClass-1', type: 'removeClass', targetId: 'e3', payload: { className: 'toggle' } },
          { id: 'addClass-2', type: 'addClass', targetId: 'e3', payload: { className: 'hide-me' } },
        ]),
        { registry: f3.registry, expectedEpoch: f3.epoch, expectedHost: f3.host, rootElement: f3.rootEl, getComputedStyle: cs3, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(f3.boxEl.classList.contains('toggle'), true, 'external add after toggle must not be removed');
      assert.equal(f3.boxEl.classList.contains('hide-me'), false);
      const toggleSnap = r3.undoRecord.elements[0].classes.get('toggle');
      assert.deepEqual(toggleSnap, { originalPresent: false, expectedPresent: false });
    });

    it('handles normal setAttr/removeAttr rollback and detects external attribute edits independently', () => {
      // Normal setAttr + removeAttr rollback (triggered by class-induced display:none after preflight passes)
      const f1 = createFixture();
      f1.boxEl.setAttribute('aria-label', 'Initial');
      const cs1 = setupVerifiableBox(f1, {
        isAfter: (el) => el.classList.contains('hide-trigger'),
      });
      const r1 = applyTransformation(
        makeCompiled(f1, [
          { id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'ours' } },
          { id: 'removeAttr-1', type: 'removeAttr', targetId: 'e3', payload: { name: 'aria-label' } },
          { id: 'addClass-2', type: 'addClass', targetId: 'e3', payload: { className: 'hide-trigger' } },
        ]),
        { registry: f1.registry, expectedEpoch: f1.epoch, expectedHost: f1.host, rootElement: f1.rootEl, getComputedStyle: cs1, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(r1.success, false);
      assert.equal(r1.status, 'rolled-back');
      assert.equal(f1.boxEl.hasAttribute('data-testid'), false);
      assert.equal(f1.boxEl.getAttribute('aria-label'), 'Initial');
      assert.equal(f1.boxEl.classList.contains('hide-trigger'), false);
      assert.equal(r1.undoRecord, null);

      // External value change after setAttr + external re-addition after removeAttr (while third attr restores)
      const f2 = createFixture();
      f2.boxEl.setAttribute('title', 'Old title');
      const cs2 = setupVerifiableBox(f2, {
        isAfter: (el) => el.classList.contains('hide-trigger'),
        onVerify: (el) => {
          el.setAttribute('data-testid', 'external-edit');
          el.setAttribute('title', 'External title');
        },
      });
      const r2 = applyTransformation(
        makeCompiled(f2, [
          { id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'ours' } },
          { id: 'removeAttr-1', type: 'removeAttr', targetId: 'e3', payload: { name: 'title' } },
          { id: 'setAttr-2', type: 'setAttr', targetId: 'e3', payload: { name: 'data-cy', value: 'clean' } },
          { id: 'addClass-3', type: 'addClass', targetId: 'e3', payload: { className: 'hide-trigger' } },
        ]),
        { registry: f2.registry, expectedEpoch: f2.epoch, expectedHost: f2.host, rootElement: f2.rootEl, getComputedStyle: cs2, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(r2.success, false);
      assert.equal(r2.status, 'partial');
      assert.equal(r2.verification.status, 'rollback-partial');
      const rb2 = r2.verification.rollbacks[0];
      assert.ok(rb2.results.some((x) => x.name === 'data-testid' && x.error.code === 'ROLLBACK_ATTR_CONFLICT'));
      assert.ok(rb2.results.some((x) => x.name === 'title' && x.error.code === 'ROLLBACK_ATTR_CONFLICT'));
      assert.ok(rb2.results.some((x) => x.name === 'data-cy' && x.status === 'restored'));
      assert.equal(f2.boxEl.getAttribute('data-testid'), 'external-edit');
      assert.equal(f2.boxEl.getAttribute('title'), 'External title');
      assert.equal(f2.boxEl.hasAttribute('data-cy'), false);
      assert.equal(f2.boxEl.classList.contains('hide-trigger'), false);
      assert.equal(r2.undoRecord.elements[0].attrs.has('data-testid'), true);
      assert.equal(r2.undoRecord.elements[0].attrs.has('title'), true);
      assert.equal(r2.undoRecord.elements[0].attrs.has('data-cy'), false);

      // Repeated setAttr -> setAttr preserves original and updates expected
      const f3 = createFixture();
      f3.boxEl.setAttribute('data-testid', 'orig');
      const cs3 = setupVerifiableBox(f3, {
        isAfter: (el) => el.classList.contains('hide-trigger'),
        onVerify: (el) => { el.removeAttribute('data-testid'); },
      });
      const r3 = applyTransformation(
        makeCompiled(f3, [
          { id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'step-1' } },
          { id: 'setAttr-1', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'step-2' } },
          { id: 'addClass-2', type: 'addClass', targetId: 'e3', payload: { className: 'hide-trigger' } },
        ]),
        { registry: f3.registry, expectedEpoch: f3.epoch, expectedHost: f3.host, rootElement: f3.rootEl, getComputedStyle: cs3, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(f3.boxEl.hasAttribute('data-testid'), false, 'external removal must not be overwritten');
      assert.equal(f3.boxEl.classList.contains('hide-trigger'), false);
      assert.deepEqual(r3.undoRecord.elements[0].attrs.get('data-testid'), {
        original: { existed: true, value: 'orig' },
        expected: { existed: true, value: 'step-2' },
      });
    });

    it('reports accurate partial status across mixed style/class/attr rollback and conflict-safe undoTransformation()', () => {
      const f = createFixture();
      const cs = setupVerifiableBox(f, {
        isAfter: (el) => el.classList.contains('hide-it'),
        onVerify: (el) => {
          el.style.setProperty('font-weight', 'bold'); // style conflict
          el.classList.remove('touched-cls');           // class conflict
        },
      });
      const r = applyTransformation(
        makeCompiled(f, [
          { id: 'style-0', type: 'style', targetId: 'e3', payload: { color: 'red' } },
          { id: 'addClass-1', type: 'addClass', targetId: 'e3', payload: { className: 'touched-cls' } },
          { id: 'addClass-2', type: 'addClass', targetId: 'e3', payload: { className: 'hide-it' } },
          { id: 'setAttr-3', type: 'setAttr', targetId: 'e3', payload: { name: 'data-cy', value: 'val' } },
        ]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl, getComputedStyle: cs, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(r.success, false);
      assert.equal(r.status, 'partial');
      assert.equal(r.verification.status, 'rollback-partial');
      const rb = r.verification.rollbacks[0];
      assert.equal(rb.status, 'partial');
      assert.equal(rb.conflictCount, 2);
      assert.equal(rb.restoredCount, 2);
      assert.equal(f.boxEl.classList.contains('hide-it'), false);
      assert.equal(f.boxEl.hasAttribute('data-cy'), false);
      assert.equal(f.boxEl.style.getPropertyValue('font-weight'), 'bold');
      assert.equal(f.boxEl.classList.contains('touched-cls'), false);
      assert.ok(r.undoRecord);
      assert.ok(r.undoRecord.elements[0].style);
      assert.equal(r.undoRecord.elements[0].classes.has('touched-cls'), true);
      assert.equal(r.undoRecord.elements[0].attrs.size, 0);

      // Direct undoTransformation() conflict detection for class, attr, and malformed legacy snapshots
      const fUndo = createFixture();
      const applied = applyTransformation(
        makeCompiled(fUndo, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'u-cls' } },
          { id: 'setAttr-1', type: 'setAttr', targetId: 'e3', payload: { name: 'data-cy', value: 'u-val' } },
          { id: 'addClass-2', type: 'addClass', targetId: 'e3', payload: { className: 'u-clean' } },
        ]),
        { registry: fUndo.registry, expectedEpoch: fUndo.epoch, expectedHost: fUndo.host, rootElement: fUndo.rootEl }
      );
      fUndo.boxEl.classList.remove('u-cls');
      fUndo.boxEl.setAttribute('data-cy', 'external');
      const undoRes = undoTransformation(applied.undoRecord);
      assert.equal(undoRes.success, false);
      assert.equal(undoRes.status, 'partial');
      assert.equal(undoRes.conflictCount, 2);
      assert.equal(undoRes.restoredCount, 1);
      assert.ok(undoRes.results.some((x) => x.name === 'u-cls' && x.error.code === 'UNDO_CLASS_CONFLICT'));
      assert.ok(undoRes.results.some((x) => x.name === 'data-cy' && x.error.code === 'UNDO_ATTR_CONFLICT'));
      assert.equal(fUndo.boxEl.getAttribute('data-cy'), 'external');
      assert.equal(fUndo.boxEl.classList.contains('u-clean'), false);

      // Legacy boolean/unwrapped snapshot format fails explicitly (never silently overwrites)
      const legacyUndo = undoTransformation({
        epoch: 1,
        elements: [{
          targetId: 'e3',
          ref: new WeakRef(fUndo.boxEl),
          style: null,
          classes: new Map([['legacy-cls', false]]),
          attrs: new Map([['data-cy', { existed: false, value: null }]]),
        }],
      });
      assert.equal(legacyUndo.success, false);
      assert.equal(legacyUndo.failedCount, 2);
      assert.ok(legacyUndo.results.some((x) => x.error.code === 'INVALID_CLASS_SNAPSHOT'));
      assert.ok(legacyUndo.results.some((x) => x.error.code === 'INVALID_ATTR_SNAPSHOT'));
    });
  });

  describe('Partial class/attribute mutation recovery (Stage 3D.2C.4.2)', () => {
    function makeMeta(overrides = {}) {
      return {
        tier: 'content-bearing',
        hasOwnText: true,
        hasInteractiveDescendant: false,
        hasContentDescendant: false,
        isAccessibilityHidden: false,
        isExplicitlyDecorative: false,
        protect: null,
        complete: true,
        ...overrides,
      };
    }

    function makeCompiled(f, instructions) {
      return {
        success: true,
        instructions: instructions.map((instr, idx) => ({ order: idx, sourceIndex: idx, ...instr })),
        global: {},
        diagnostics: [],
        blueprintMetadata: {
          version: '0.1',
          epoch: f.epoch,
          host: f.host,
          title: 'PartialRecovery',
          viewport: [1200, 900],
          colorScheme: 'light',
          root: 'e1',
          elementCount: 5,
        },
      };
    }

    function setupVerifiableBox(f, opts = {}) {
      f.registry.setMeta('e3', makeMeta());
      f.boxEl.getBoundingClientRect = () => ({ left: 10, top: 60, right: 210, bottom: 160, width: 200, height: 100 });
      return (el) => {
        const hidden = Boolean(el === f.boxEl && opts.hideWhen && opts.hideWhen(el));
        return {
          getPropertyValue: (name) => ({
            display: hidden ? 'none' : 'block',
            visibility: 'visible',
            opacity: '1',
            color: 'rgb(0,0,0)',
            'background-color': 'rgb(255,255,255)',
            position: 'static',
            'z-index': 'auto',
          }[name] ?? ''),
        };
      };
    }

    it('recovers first-touch partial mutations for all four class/attr ops when DOM changes then throws', () => {
      // 1. ADD_CLASS
      const fAdd = createFixture();
      const origAdd = fAdd.boxEl.classList.add.bind(fAdd.boxEl.classList);
      fAdd.boxEl.classList.add = (...list) => { origAdd(...list); throw new Error('add threw after mutating'); };
      const rAdd = applyTransformation(
        makeCompiled(fAdd, [{ id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'p-add' } }]),
        { registry: fAdd.registry, expectedEpoch: fAdd.epoch, expectedHost: fAdd.host, rootElement: fAdd.rootEl }
      );
      assert.equal(rAdd.success, false);
      assert.equal(rAdd.status, 'partial');
      assert.equal(rAdd.appliedCount, 0);
      assert.equal(rAdd.failedCount, 1);
      assert.equal(rAdd.results[0].changed, true);
      assert.equal(rAdd.results[0].error.code, 'DOM_MUTATION_ERROR');
      assert.deepEqual(rAdd.undoRecord.elements[0].classes.get('p-add'), { originalPresent: false, expectedPresent: true });
      fAdd.boxEl.classList.add = origAdd;
      assert.equal(undoTransformation(rAdd.undoRecord).success, true);
      assert.equal(fAdd.boxEl.classList.contains('p-add'), false);

      // 2. REMOVE_CLASS
      const fRem = createFixture();
      fRem.boxEl.classList.add('p-rem');
      const origRem = fRem.boxEl.classList.remove.bind(fRem.boxEl.classList);
      fRem.boxEl.classList.remove = (...list) => { origRem(...list); throw new Error('remove threw after mutating'); };
      const rRem = applyTransformation(
        makeCompiled(fRem, [{ id: 'removeClass-0', type: 'removeClass', targetId: 'e3', payload: { className: 'p-rem' } }]),
        { registry: fRem.registry, expectedEpoch: fRem.epoch, expectedHost: fRem.host, rootElement: fRem.rootEl }
      );
      assert.equal(rRem.success, false);
      assert.equal(rRem.status, 'partial');
      assert.equal(rRem.appliedCount, 0);
      assert.equal(rRem.failedCount, 1);
      assert.equal(rRem.results[0].changed, true);
      assert.deepEqual(rRem.undoRecord.elements[0].classes.get('p-rem'), { originalPresent: true, expectedPresent: false });
      fRem.boxEl.classList.remove = origRem;
      assert.equal(undoTransformation(rRem.undoRecord).success, true);
      assert.equal(fRem.boxEl.classList.contains('p-rem'), true);

      // 3. SET_ATTR
      const fSet = createFixture();
      fSet.boxEl.setAttribute('data-testid', 'orig');
      const origSet = fSet.boxEl.setAttribute.bind(fSet.boxEl);
      fSet.boxEl.setAttribute = (k, v) => { origSet(k, v); throw new Error('setAttribute threw after mutating'); };
      const rSet = applyTransformation(
        makeCompiled(fSet, [{ id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'new' } }]),
        { registry: fSet.registry, expectedEpoch: fSet.epoch, expectedHost: fSet.host, rootElement: fSet.rootEl }
      );
      assert.equal(rSet.success, false);
      assert.equal(rSet.status, 'partial');
      assert.equal(rSet.appliedCount, 0);
      assert.equal(rSet.failedCount, 1);
      assert.equal(rSet.results[0].changed, true);
      assert.deepEqual(rSet.undoRecord.elements[0].attrs.get('data-testid'), {
        original: { existed: true, value: 'orig' },
        expected: { existed: true, value: 'new' },
      });
      fSet.boxEl.setAttribute = origSet;
      assert.equal(undoTransformation(rSet.undoRecord).success, true);
      assert.equal(fSet.boxEl.getAttribute('data-testid'), 'orig');

      // 4. REMOVE_ATTR
      const fRm = createFixture();
      fRm.boxEl.setAttribute('title', 'keep-me');
      const origRm = fRm.boxEl.removeAttribute.bind(fRm.boxEl);
      fRm.boxEl.removeAttribute = (k) => { origRm(k); throw new Error('removeAttribute threw after mutating'); };
      const rRm = applyTransformation(
        makeCompiled(fRm, [{ id: 'removeAttr-0', type: 'removeAttr', targetId: 'e3', payload: { name: 'title' } }]),
        { registry: fRm.registry, expectedEpoch: fRm.epoch, expectedHost: fRm.host, rootElement: fRm.rootEl }
      );
      assert.equal(rRm.success, false);
      assert.equal(rRm.status, 'partial');
      assert.equal(rRm.appliedCount, 0);
      assert.equal(rRm.failedCount, 1);
      assert.equal(rRm.results[0].changed, true);
      assert.deepEqual(rRm.undoRecord.elements[0].attrs.get('title'), {
        original: { existed: true, value: 'keep-me' },
        expected: { existed: false, value: null },
      });
      fRm.boxEl.removeAttribute = origRm;
      assert.equal(undoTransformation(rRm.undoRecord).success, true);
      assert.equal(fRm.boxEl.getAttribute('title'), 'keep-me');
    });

    it('updates expected state on repeated partial mutations, triggers clean rollback, and respects external edits', () => {
      // Repeated class add -> remove (throws after removing) -> verified rollback restores cleanly
      const fCls = createFixture();
      const origRem = fCls.boxEl.classList.remove.bind(fCls.boxEl.classList);
      fCls.boxEl.classList.remove = (...list) => {
        origRem(...list);
        if (list.includes('rep-cls')) throw new Error('remove threw');
      };
      const csCls = setupVerifiableBox(fCls, { hideWhen: (el) => el.classList.contains('hide-trigger') });
      const rCls = applyTransformation(
        makeCompiled(fCls, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'rep-cls' } },
          { id: 'removeClass-1', type: 'removeClass', targetId: 'e3', payload: { className: 'rep-cls' } },
          { id: 'addClass-2', type: 'addClass', targetId: 'e3', payload: { className: 'hide-trigger' } },
        ]),
        { registry: fCls.registry, expectedEpoch: fCls.epoch, expectedHost: fCls.host, rootElement: fCls.rootEl, getComputedStyle: csCls, viewportWidth: 1200, viewportHeight: 900 }
      );
      assert.equal(rCls.appliedCount, 2);
      assert.equal(rCls.failedCount, 1);
      assert.equal(rCls.results[1].changed, true);
      assert.equal(rCls.verification.status, 'rolled-back');
      assert.equal(fCls.boxEl.classList.contains('rep-cls'), false);
      assert.equal(fCls.boxEl.classList.contains('hide-trigger'), false);
      assert.equal(rCls.undoRecord, null);

      // Repeated setAttr -> setAttr (throws after changing to 'v2') -> external edit to 'ext' causes conflict
      const fAttr = createFixture();
      fAttr.boxEl.setAttribute('data-testid', 'orig');
      const origSet = fAttr.boxEl.setAttribute.bind(fAttr.boxEl);
      let count = 0;
      fAttr.boxEl.setAttribute = (k, v) => {
        count++;
        origSet(k, v);
        if (count === 2) throw new Error('second setAttribute threw');
      };
      const rAttr = applyTransformation(
        makeCompiled(fAttr, [
          { id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'v1' } },
          { id: 'setAttr-1', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'v2' } },
        ]),
        { registry: fAttr.registry, expectedEpoch: fAttr.epoch, expectedHost: fAttr.host, rootElement: fAttr.rootEl }
      );
      assert.equal(rAttr.appliedCount, 1);
      assert.equal(rAttr.failedCount, 1);
      assert.equal(rAttr.results[1].changed, true);
      assert.deepEqual(rAttr.undoRecord.elements[0].attrs.get('data-testid'), {
        original: { existed: true, value: 'orig' },
        expected: { existed: true, value: 'v2' },
      });
      // External modification after partial mutation must conflict rather than overwrite
      origSet('data-testid', 'external');
      const undoConflict = undoTransformation(rAttr.undoRecord);
      assert.equal(undoConflict.success, false);
      assert.equal(undoConflict.status, 'conflict');
      assert.equal(undoConflict.results[0].error.code, 'UNDO_ATTR_CONFLICT');
      assert.equal(fAttr.boxEl.getAttribute('data-testid'), 'external');
    });

    it('cleans up newly created snapshots when mutation throws without changing DOM', () => {
      const f = createFixture();
      f.boxEl.classList.add = () => { throw new Error('clean fail add'); };
      f.boxEl.setAttribute = () => { throw new Error('clean fail set'); };
      const r = applyTransformation(
        makeCompiled(f, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'no-op-fail' } },
          { id: 'setAttr-1', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'nope' } },
        ]),
        { registry: f.registry, expectedEpoch: f.epoch, expectedHost: f.host, rootElement: f.rootEl }
      );
      assert.equal(r.success, false);
      assert.equal(r.status, 'failed');
      assert.equal(r.appliedCount, 0);
      assert.equal(r.failedCount, 2);
      assert.equal(r.results[0].changed, false);
      assert.equal(r.results[1].changed, false);
      assert.equal(r.undoRecord, null);
    });

    it('preserves snapshot conservatively and refuses blind overwrite when re-reading DOM state throws', () => {
      // Class re-read throws (only after add mutates)
      const fCls = createFixture();
      const origContains = fCls.boxEl.classList.contains.bind(fCls.boxEl.classList);
      let afterAdd = false;
      fCls.boxEl.classList.contains = (c) => {
        if (afterAdd && c === 'uncertain-cls') throw new Error('contains exploded in catch');
        return origContains(c);
      };
      const origAdd = fCls.boxEl.classList.add.bind(fCls.boxEl.classList);
      fCls.boxEl.classList.add = (...list) => {
        origAdd(...list);
        afterAdd = true;
        throw new Error('add exploded');
      };
      const rCls = applyTransformation(
        makeCompiled(fCls, [{ id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'uncertain-cls' } }]),
        { registry: fCls.registry, expectedEpoch: fCls.epoch, expectedHost: fCls.host, rootElement: fCls.rootEl }
      );
      assert.equal(rCls.success, false);
      assert.equal(rCls.appliedCount, 0);
      assert.equal(rCls.failedCount, 1);
      assert.equal(rCls.results[0].outcomeUnverified, true);
      assert.match(rCls.results[0].error.message, /could not be verified/i);
      assert.ok(rCls.undoRecord);
      assert.equal(rCls.undoRecord.elements[0].classes.get('uncertain-cls').uncertain, true);
      // Restore contains so undo runs and confirms conflict instead of overwriting
      fCls.boxEl.classList.contains = origContains;
      const undoCls = undoTransformation(rCls.undoRecord);
      assert.equal(undoCls.success, false);
      assert.equal(undoCls.status, 'conflict');
      assert.equal(undoCls.results[0].error.code, 'UNDO_CLASS_CONFLICT');
      assert.equal(fCls.boxEl.classList.contains('uncertain-cls'), true, 'must not blindly overwrite uncertain state');

      // Attr re-read throws (only after setAttribute mutates)
      const fAttr = createFixture();
      const origHasAttr = fAttr.boxEl.hasAttribute.bind(fAttr.boxEl);
      let afterSetAttr = false;
      fAttr.boxEl.hasAttribute = (k) => {
        if (afterSetAttr && k === 'data-testid') throw new Error('hasAttribute exploded in catch');
        return origHasAttr(k);
      };
      const origSetAttr = fAttr.boxEl.setAttribute.bind(fAttr.boxEl);
      fAttr.boxEl.setAttribute = (k, v) => {
        origSetAttr(k, v);
        afterSetAttr = true;
        throw new Error('setAttribute exploded');
      };
      const rAttr = applyTransformation(
        makeCompiled(fAttr, [{ id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'u' } }]),
        { registry: fAttr.registry, expectedEpoch: fAttr.epoch, expectedHost: fAttr.host, rootElement: fAttr.rootEl }
      );
      assert.equal(rAttr.success, false);
      assert.equal(rAttr.appliedCount, 0);
      assert.equal(rAttr.failedCount, 1);
      assert.equal(rAttr.results[0].outcomeUnverified, true);
      assert.match(rAttr.results[0].error.message, /could not be verified/i);
      assert.ok(rAttr.undoRecord);
      assert.equal(rAttr.undoRecord.elements[0].attrs.get('data-testid').uncertain, true);
      fAttr.boxEl.hasAttribute = origHasAttr;
      const undoAttr = undoTransformation(rAttr.undoRecord);
      assert.equal(undoAttr.success, false);
      assert.equal(undoAttr.status, 'conflict');
      assert.equal(undoAttr.results[0].error.code, 'UNDO_ATTR_CONFLICT');
      assert.equal(fAttr.boxEl.getAttribute('data-testid'), 'u', 'must not blindly overwrite uncertain state');
    });

    it('preserves uncertainty and original first-touch state across subsequent success, no-op, throw, and solo failure (Stage 3D.2C.4.3)', () => {
      // 1. Uncertain class snapshot followed by no-op + successful mutation -> uncertain MUST remain true
      const fCls = createFixture();
      const origContains = fCls.boxEl.classList.contains.bind(fCls.boxEl.classList);
      const origAdd = fCls.boxEl.classList.add.bind(fCls.boxEl.classList);
      let failAddOnce = true;
      let throwContainsOnce = false;
      fCls.boxEl.classList.contains = (c) => {
        if (throwContainsOnce && c === 'u-cls') {
          throwContainsOnce = false;
          throw new Error('contains failed in catch');
        }
        return origContains(c);
      };
      fCls.boxEl.classList.add = (...list) => {
        origAdd(...list);
        if (failAddOnce && list.includes('u-cls')) {
          failAddOnce = false;
          throwContainsOnce = true;
          throw new Error('first add threw');
        }
      };

      const rCls = applyTransformation(
        makeCompiled(fCls, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'u-cls' } },
          { id: 'addClass-1', type: 'addClass', targetId: 'e3', payload: { className: 'u-cls' } }, // no-op
          { id: 'removeClass-2', type: 'removeClass', targetId: 'e3', payload: { className: 'u-cls' } }, // succeeds
        ]),
        { registry: fCls.registry, expectedEpoch: fCls.epoch, expectedHost: fCls.host, rootElement: fCls.rootEl }
      );
      const clsSnap = rCls.undoRecord.elements[0].classes.get('u-cls');
      assert.equal(clsSnap.originalPresent, false);
      assert.equal(clsSnap.uncertain, true);
      assert.equal(rCls.requiresRuntimeVerification, true);
      assert.equal(undoTransformation(rCls.undoRecord).status, 'conflict');

      // 2. Uncertain attr snapshot followed by successful attr mutation -> uncertain MUST remain true
      const fAttr = createFixture();
      fAttr.boxEl.setAttribute('data-testid', 'orig');
      const origHasAttr = fAttr.boxEl.hasAttribute.bind(fAttr.boxEl);
      const origSetAttr = fAttr.boxEl.setAttribute.bind(fAttr.boxEl);
      let failSetOnce = true;
      let throwHasOnce = false;
      fAttr.boxEl.hasAttribute = (k) => {
        if (throwHasOnce && k === 'data-testid') {
          throwHasOnce = false;
          throw new Error('hasAttribute failed in catch');
        }
        return origHasAttr(k);
      };
      fAttr.boxEl.setAttribute = (k, v) => {
        origSetAttr(k, v);
        if (failSetOnce && k === 'data-testid') {
          failSetOnce = false;
          throwHasOnce = true;
          throw new Error('first setAttribute threw');
        }
      };

      const rAttr = applyTransformation(
        makeCompiled(fAttr, [
          { id: 'setAttr-0', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'v1' } },
          { id: 'setAttr-1', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'v1' } }, // no-op
          { id: 'setAttr-2', type: 'setAttr', targetId: 'e3', payload: { name: 'data-testid', value: 'v2' } }, // succeeds
        ]),
        { registry: fAttr.registry, expectedEpoch: fAttr.epoch, expectedHost: fAttr.host, rootElement: fAttr.rootEl }
      );
      const attrSnap = rAttr.undoRecord.elements[0].attrs.get('data-testid');
      assert.deepEqual(attrSnap.original, { existed: true, value: 'orig' });
      assert.equal(attrSnap.uncertain, true);
      assert.equal(undoTransformation(rAttr.undoRecord).status, 'conflict');
      assert.equal(fAttr.boxEl.getAttribute('data-testid'), 'v2');

      // 3. Uncertain snapshot followed by another throwing mutation whose re-read differs -> MUST stay uncertain
      const fThrow2 = createFixture();
      const origC2 = fThrow2.boxEl.classList.contains.bind(fThrow2.boxEl.classList);
      const origA2 = fThrow2.boxEl.classList.add.bind(fThrow2.boxEl.classList);
      const origR2 = fThrow2.boxEl.classList.remove.bind(fThrow2.boxEl.classList);
      let throwC2 = false;
      fThrow2.boxEl.classList.contains = (c) => {
        if (throwC2 && c === 't-cls') {
          throwC2 = false;
          throw new Error('contains failed');
        }
        return origC2(c);
      };
      fThrow2.boxEl.classList.add = (...list) => {
        origA2(...list);
        throwC2 = true;
        throw new Error('add threw');
      };
      fThrow2.boxEl.classList.remove = (...list) => {
        origR2(...list);
        throw new Error('remove threw after changing DOM');
      };

      const rThrow2 = applyTransformation(
        makeCompiled(fThrow2, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 't-cls' } },
          { id: 'removeClass-1', type: 'removeClass', targetId: 'e3', payload: { className: 't-cls' } },
        ]),
        { registry: fThrow2.registry, expectedEpoch: fThrow2.epoch, expectedHost: fThrow2.host, rootElement: fThrow2.rootEl }
      );
      const t2Snap = rThrow2.undoRecord.elements[0].classes.get('t-cls');
      assert.equal(t2Snap.originalPresent, false);
      assert.equal(t2Snap.uncertain, true);

      // 4. Solo uncertain snapshot (no other operation mutated) is still returned in undoRecord
      const fSolo = createFixture();
      const origCSolo = fSolo.boxEl.classList.contains.bind(fSolo.boxEl.classList);
      let throwSolo = false;
      fSolo.boxEl.classList.contains = (c) => {
        if (throwSolo && c === 'solo-u') throw new Error('contains down');
        return origCSolo(c);
      };
      const origASolo = fSolo.boxEl.classList.add.bind(fSolo.boxEl.classList);
      fSolo.boxEl.classList.add = (...list) => {
        origASolo(...list);
        throwSolo = true;
        throw new Error('add down');
      };

      const rSolo = applyTransformation(
        makeCompiled(fSolo, [
          { id: 'addClass-0', type: 'addClass', targetId: 'e3', payload: { className: 'solo-u' } },
        ]),
        { registry: fSolo.registry, expectedEpoch: fSolo.epoch, expectedHost: fSolo.host, rootElement: fSolo.rootEl }
      );
      assert.equal(rSolo.success, false);
      assert.equal(rSolo.status, 'failed');
      assert.equal(rSolo.appliedCount, 0);
      assert.equal(rSolo.failedCount, 1);
      assert.equal(rSolo.results[0].changed, false);
      assert.equal(rSolo.results[0].outcomeUnverified, true);
      assert.equal(rSolo.requiresRuntimeVerification, true);
      assert.equal(rSolo.verification.status, 'unverifiable');
      assert.ok(rSolo.undoRecord);
      assert.equal(rSolo.undoRecord.elements[0].classes.get('solo-u').uncertain, true);
      fSolo.boxEl.classList.contains = origCSolo;
      const undoSolo = undoTransformation(rSolo.undoRecord);
      assert.equal(undoSolo.status, 'conflict');
      assert.equal(undoSolo.results[0].error.code, 'UNDO_CLASS_CONFLICT');
    });
  });
});
