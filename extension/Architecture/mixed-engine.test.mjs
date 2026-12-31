import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIXED_UNDO_SCHEMA_VERSION,
  SUPPORTED_MIXED_OPS_V3,
  applyMixedPlan,
  undoMixedTransformation,
  undoSharedTopRecord,
} from './mixed-engine.js';
import { applyStructuralPlan, undoStructuralTransformation } from './structural-engine.js';
import { V3_MIXED_LIMITS } from './v3-mixed-limits.js';

const SIDES = ['top', 'right', 'bottom', 'left'];

function expandFakeShorthand(name, value, priority) {
  const v = String(value).trim();
  if (name === 'margin' || name === 'padding') {
    return {
      clear: [name],
      set: SIDES.map((s) => [`${name}-${s}`, v, priority]),
    };
  }
  if (name === 'border') {
    const [w = 'medium', st = 'none', c = 'currentcolor'] = v.split(/\s+/);
    const set = [];
    for (const s of SIDES) {
      set.push([`border-${s}-width`, w, priority]);
      set.push([`border-${s}-style`, st, priority]);
      set.push([`border-${s}-color`, c, priority]);
    }
    return { clear: [name], set };
  }
  return null;
}

function createFakeDom({ withComputedStyle = true } = {}) {
  const doc = {
    createElement(tag) {
      return makeElement(tag.toLowerCase(), doc);
    },
    documentElement: null,
    defaultView: null,
  };
  const view = {
    innerWidth: 1200,
    innerHeight: 800,
    getComputedStyle(el) {
      if (el.__computedStyle) return el.__computedStyle;
      const disp = el.style.getPropertyValue('display') || 'block';
      const vis = el.style.getPropertyValue('visibility') || 'visible';
      const op = el.style.getPropertyValue('opacity') || '1';
      const col = el.style.getPropertyValue('color') || 'rgb(17, 17, 17)';
      const bg = el.style.getPropertyValue('background-color') || 'rgba(0, 0, 0, 0)';
      const pos = el.style.getPropertyValue('position') || 'static';
      const zi = el.style.getPropertyValue('z-index') || 'auto';
      return {
        display: disp,
        visibility: vis,
        opacity: op,
        color: col,
        backgroundColor: bg,
        position: pos,
        zIndex: zi,
        getPropertyValue(k) {
          const map = {
            display: disp,
            visibility: vis,
            opacity: op,
            color: col,
            'background-color': bg,
            position: pos,
            'z-index': zi,
          };
          return map[k] ?? '';
        },
      };
    },
  };
  if (withComputedStyle) doc.defaultView = view;

  const html = makeElement('html', doc);
  const body = makeElement('body', doc);
  const main = makeElement('main', doc);
  const p = makeElement('p', doc);
  const a = makeElement('article', doc);
  const b = makeElement('article', doc);
  const c = makeElement('article', doc);
  const d = makeElement('p', doc);
  doc.documentElement = html;
  html.appendChild(body);
  body.appendChild(main);
  main.appendChild(p);
  main.appendChild(a);
  main.appendChild(b);
  main.appendChild(c);
  main.appendChild(d);
  syncConnected(html, true);
  return { doc, view, html, body, main, p, a, b, c, d };
}

function syncConnected(node, connected) {
  node.isConnected = connected;
  for (const ch of node.childNodes) {
    syncConnected(ch, connected);
  }
}

function makeElement(localName, ownerDocument) {
  const attrs = new Map();
  const styles = new Map(); // kebab -> { value, priority }
  const classes = new Set();

  const syncStyleAttr = () => {
    if (styles.size === 0) {
      attrs.delete('style');
      return;
    }
    const css = [...styles.entries()]
      .map(([k, { value, priority }]) => `${k}: ${value}${priority ? ` !${priority}` : ''}`)
      .join('; ');
    attrs.set('style', css);
  };

  const styleBase = {
    get length() {
      return styles.size;
    },
    item(i) {
      return [...styles.keys()][i] ?? '';
    },
    get cssText() {
      return attrs.get('style') || '';
    },
    getPropertyValue(name) {
      if (el.__onGetPropertyValue) return el.__onGetPropertyValue(name, styles.has(name) ? styles.get(name).value : '');
      return styles.has(name) ? styles.get(name).value : '';
    },
    getPropertyPriority(name) {
      return styles.has(name) ? styles.get(name).priority : '';
    },
    setProperty(name, value, priority = '') {
      const mutate = () => {
        const pri = String(priority || '');
        if (value === '') {
          styles.delete(name);
        } else {
          const exp = expandFakeShorthand(name, value, pri);
          if (exp) {
            for (const k of exp.clear) styles.delete(k);
            for (const [k, v, p] of exp.set) styles.set(k, { value: String(v), priority: String(p || '') });
          } else {
            styles.set(name, { value: String(value), priority: pri });
          }
        }
        syncStyleAttr();
      };
      if (el.__onSetProperty) el.__onSetProperty(name, value, priority, mutate);
      else mutate();
    },
    removeProperty(name) {
      const mutate = () => {
        styles.delete(name);
        syncStyleAttr();
      };
      if (el.__onRemoveProperty) el.__onRemoveProperty(name, mutate);
      else mutate();
    },
  };

  const styleProxy = new Proxy(styleBase, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        return [...styles.keys()][Number(prop)];
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const el = {
    nodeType: 1,
    localName,
    tagName: localName.toUpperCase(),
    ownerDocument,
    parentNode: null,
    childNodes: [],
    isConnected: false,
    isContentEditable: false,
    type: '',
    style: styleProxy,
    classList: {
      contains(name) {
        return classes.has(name);
      },
      add(name) {
        classes.add(name);
      },
      remove(name) {
        classes.delete(name);
      },
    },
    get children() {
      return el.childNodes.filter((ch) => ch.nodeType === 1);
    },
    get attributes() {
      return [...attrs.entries()].map(([name, value]) => ({ name, value }));
    },
    get previousSibling() {
      if (!el.parentNode) return null;
      const idx = el.parentNode.childNodes.indexOf(el);
      return idx > 0 ? el.parentNode.childNodes[idx - 1] : null;
    },
    get nextSibling() {
      if (!el.parentNode) return null;
      const idx = el.parentNode.childNodes.indexOf(el);
      return idx >= 0 && idx < el.parentNode.childNodes.length - 1 ? el.parentNode.childNodes[idx + 1] : null;
    },
    getRootNode() {
      let cur = el;
      while (cur.parentNode) cur = cur.parentNode;
      return cur.isConnected ? cur.ownerDocument : cur;
    },
    getBoundingClientRect() {
      if (el.__rect) return el.__rect;
      return { left: 10, top: 10, right: 210, bottom: 90, width: 200, height: 80 };
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    setAttribute(name, val) {
      const mutate = () => {
        const s = String(val);
        attrs.set(name, s);
        if (name === 'style') {
          styles.clear();
          for (const part of s.split(';')) {
            const colon = part.indexOf(':');
            if (colon > 0) styles.set(part.slice(0, colon).trim(), { value: part.slice(colon + 1).trim(), priority: '' });
          }
        }
      };
      if (el.__onSetAttribute) el.__onSetAttribute(name, val, mutate);
      else mutate();
    },
    removeAttribute(name) {
      attrs.delete(name);
      if (name === 'style') styles.clear();
    },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      el.childNodes.push(child);
      child.parentNode = el;
      syncConnected(child, el.isConnected);
      return child;
    },
    insertBefore(newNode, refNode) {
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      if (refNode === null || refNode === undefined) {
        el.childNodes.push(newNode);
      } else {
        const idx = el.childNodes.indexOf(refNode);
        if (idx === -1) throw new Error('Reference node not found');
        el.childNodes.splice(idx, 0, newNode);
      }
      newNode.parentNode = el;
      syncConnected(newNode, el.isConnected);
      return newNode;
    },
    removeChild(child) {
      const idx = el.childNodes.indexOf(child);
      if (idx === -1) throw new Error('Child not found');
      el.childNodes.splice(idx, 1);
      child.parentNode = null;
      syncConnected(child, false);
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
  };
  return el;
}

function makeBlueprint(epoch = 1, host = 'example.com') {
  return {
    v: '0.1',
    meta: { epoch, host },
    nodes: {
      e1: { t: 'body', p: null, c: ['e2'] },
      e2: { t: 'main', p: null, c: ['e10', 'e3', 'e4', 'e5', 'e6'] },
      e10: { t: 'p', p: null, c: [] },
      e3: { t: 'article', p: null, c: [] },
      e4: { t: 'article', p: null, c: [] },
      e5: { t: 'article', p: null, c: [] },
      e6: { t: 'p', p: null, c: [] },
    },
  };
}

function makeRegistry(dom, epoch = 1, metaById = null) {
  const map = new Map([
    ['e1', dom.body],
    ['e2', dom.main],
    ['e10', dom.p],
    ['e3', dom.a],
    ['e4', dom.b],
    ['e5', dom.c],
    ['e6', dom.d],
  ]);
  return {
    epoch,
    resolve(id) {
      return map.get(id) ?? null;
    },
    getMeta(id) {
      if (metaById && Object.prototype.hasOwnProperty.call(metaById, id)) {
        return metaById[id];
      }
      return { tier: 'content', protect: null, complete: true, hasOwnText: true };
    },
  };
}

function assertNoStrongDomRefs(obj, seen = new Set()) {
  if (obj === null || typeof obj !== 'object') return;
  if (seen.has(obj)) return;
  seen.add(obj);
  assert.equal(obj.nodeType, undefined, 'resolvedSummary/JSON audit must never contain DOM nodes');
  if (Array.isArray(obj)) {
    for (const item of obj) assertNoStrongDomRefs(item, seen);
    return;
  }
  for (const val of Object.values(obj)) {
    assertNoStrongDomRefs(val, seen);
  }
}

describe('mixed-engine.js (Stage P3.3c mixed transaction coordinator)', () => {
  it('executes visual operation BEFORE group when DAG depends on visual op, and unwinds in strict reverse order', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();
    const events = [];

    dom.a.__onSetProperty = (n, v, _p, mutate) => { events.push(`style-a:${n}=${v}`); mutate(); };
    const origCreate = dom.doc.createElement.bind(dom.doc);
    dom.doc.createElement = (tag) => {
      const el = origCreate(tag);
      const origAppend = el.appendChild.bind(el);
      el.appendChild = (ch) => {
        if (ch === dom.a || ch === dom.b) events.push(`move:${ch === dom.a ? 'a' : 'b'}`);
        return origAppend(ch);
      };
      return el;
    };

    const plan = {
      version: '2.0',
      intent: 'Style article before grouping',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#112233' } },
        {
          operationId: 'op2',
          op: 'group',
          containerId: 'c1',
          tag: 'section',
          role: 'region',
          attrs: { 'aria-label': 'Articles' },
          targets: ['e3', 'e4'],
          anchor: 'e3',
          placement: 'before',
          dependsOn: ['op1'],
        },
      ],
    };

    const res = applyMixedPlan(plan, makeBlueprint(1), {
      registry: makeRegistry(dom, 1),
      expectedEpoch: 1,
      expectedHost: 'example.com',
      document: dom.doc,
      rootElement: dom.html,
      ownedContainers: owned,
    });

    assert.equal(res.success, true);
    assert.equal(res.schemaVersion, MIXED_UNDO_SCHEMA_VERSION);
    assert.equal(res.status, 'applied');
    assert.deepEqual(res.executedOperationIds, ['op1', 'op2']);
    assert.deepEqual(events, ['style-a:color=#112233', 'move:a', 'move:b']);
    assert.equal(dom.a.style.getPropertyValue('color'), '#112233');
    assert.equal(dom.a.parentNode, dom.main.children[1]);
    assert.ok(res.undoRecord);
    assert.equal(res.undoRecord.schemaVersion, 3);
    assert.deepEqual(res.undoRecord.journal.map((e) => e.kind), [
      'visualStyleProp',
      'createContainer',
      'move',
      'move',
    ]);
    assert.deepEqual(res.undoRecord.journal.map((e) => e.seq), [1, 2, 3, 4]);
    assert.deepEqual(res.undoRecord.journal.map((e) => e.entryId), ['mxe-1', 'mxe-2', 'mxe-3', 'mxe-4']);

    const undo = undoMixedTransformation(res.undoRecord, { ownedContainers: owned, document: dom.doc });
    assert.equal(undo.success, true);
    assert.equal(undo.status, 'restored');
    assert.equal(undo.undoRecord, null);
    assert.deepEqual(undo.results.map((r) => r.seq), [4, 3, 2, 1]);
    assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.c, dom.d]);
    assert.equal(dom.a.style.getPropertyValue('color'), '');
    assertNoStrongDomRefs(undo.resolvedSummary);
  });

  it('executes group BEFORE visual/class/attr ops and styles a newly created container cleanly', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();

    const plan = {
      version: '2.0',
      intent: 'Group then style container and child',
      operations: [
        {
          operationId: 'op1',
          op: 'group',
          containerId: 'c1',
          tag: 'section',
          role: 'region',
          attrs: { 'aria-label': 'Card Group' },
          targets: ['e3', 'e4'],
          anchor: 'e3',
          placement: 'before',
        },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '16px', backgroundColor: '#fafafa' } },
        { operationId: 'op3', op: 'addClass', targetId: 'c1', class: 'tx-card' },
        { operationId: 'op4', op: 'setAttr', targetId: 'c1', attrs: { 'data-component': 'card-grid' } },
        { operationId: 'op5', op: 'style', targetId: 'e3', set: { color: '#222' }, dependsOn: ['op1'] },
      ],
    };

    const res = applyMixedPlan(plan, makeBlueprint(1), {
      registry: makeRegistry(dom, 1),
      expectedEpoch: 1,
      document: dom.doc,
      rootElement: dom.html,
      ownedContainers: owned,
    });

    assert.equal(res.success, true);
    assert.equal(res.createdCount, 1);
    assert.equal(res.movedCount, 2);
    assert.equal(res.visualCount, 4);
    const wrapper = dom.main.children[1];
    assert.equal(wrapper.style.getPropertyValue('padding-top'), '16px');
    assert.equal(wrapper.style.getPropertyValue('background-color'), '#fafafa');
    assert.equal(wrapper.classList.contains('tx-card'), true);
    assert.equal(wrapper.getAttribute('data-component'), 'card-grid');
    assert.equal(dom.a.style.getPropertyValue('color'), '#222');

    // Reverse undo restores child style, container attr/class/style, then moves & removes W cleanly!
    const undo = undoMixedTransformation(res.undoRecord, { ownedContainers: owned, document: dom.doc });
    assert.equal(undo.success, true);
    assert.equal(undo.undoRecord, null);
    assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.c, dom.d]);
    assert.equal(dom.a.style.getPropertyValue('color'), '');
    assert.equal(wrapper.isConnected, false);
  });

  it('applies global colorScheme and cssVariables without inventing operationId and rolls them back last', () => {
    const dom = createFakeDom();
    dom.html.style.setProperty('--tx-fg', '#111111');
    dom.html.style.setProperty('color-scheme', 'light');
    const owned = new WeakSet();

    const plan = {
      version: '2.0',
      intent: 'Global theme + createContainer + style',
      global: {
        colorScheme: 'dark',
        cssVariables: { '--tx-fg': '#eeeeee', '--tx-bg': '#101820' },
      },
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'section', anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'e3', set: { color: 'var(--tx-fg)', backgroundColor: 'var(--tx-bg)' } },
      ],
    };

    const res = applyMixedPlan(plan, makeBlueprint(1), {
      registry: makeRegistry(dom, 1),
      expectedEpoch: 1,
      document: dom.doc,
      rootElement: dom.html,
      ownedContainers: owned,
    });

    assert.equal(res.success, true);
    assert.equal(res.globalCount, 3);
    assert.equal(dom.html.style.getPropertyValue('color-scheme'), 'dark');
    assert.equal(dom.html.style.getPropertyValue('--tx-fg'), '#eeeeee');
    assert.equal(dom.html.style.getPropertyValue('--tx-bg'), '#101820');

    // Global entries carry empty operationId (no invented ID) and sit before DAG entries
    const globals = res.undoRecord.journal.slice(0, 3);
    assert.deepEqual(globals.map((e) => e.kind), ['colorScheme', 'globalVar', 'globalVar']);
    assert.equal(globals.every((e) => e.operationId === ''), true);

    const undo = undoMixedTransformation(res.undoRecord, { ownedContainers: owned, document: dom.doc });
    assert.equal(undo.success, true);
    assert.equal(undo.undoRecord, null);
    assert.equal(dom.html.style.getPropertyValue('color-scheme'), 'light');
    assert.equal(dom.html.style.getPropertyValue('--tx-fg'), '#111111');
    assert.equal(dom.html.style.getPropertyValue('--tx-bg'), '');
    assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.c, dom.d]);
  });

  it('rolls back automatically on mid-transaction failure and on confirmed live preservation regression', () => {
    // 1. Mid-transaction DOM throw rolls back earlier createContainer + style
    const dom1 = createFakeDom();
    const owned1 = new WeakSet();
    dom1.b.__onSetProperty = () => { throw new Error('mid-tx boom'); };

    const plan1 = {
      version: '2.0',
      intent: 'Mid failure',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'section', anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'e3', set: { color: '#333' } },
        { operationId: 'op3', op: 'style', targetId: 'e4', set: { color: '#444' }, dependsOn: ['op2'] },
      ],
    };

    const r1 = applyMixedPlan(plan1, makeBlueprint(1), {
      registry: makeRegistry(dom1, 1),
      expectedEpoch: 1,
      document: dom1.doc,
      rootElement: dom1.html,
      ownedContainers: owned1,
    });
    assert.equal(r1.success, false);
    assert.equal(r1.status, 'rolled-back');
    assert.equal(r1.undoRecord, null);
    assert.equal(dom1.a.style.getPropertyValue('color'), '');
    assert.deepEqual(dom1.main.children, [dom1.p, dom1.a, dom1.b, dom1.c, dom1.d]);

    // 2. New container hidden via computed style triggers live container verification rollback
    const dom2 = createFakeDom();
    const owned2 = new WeakSet();
    const origCreate2 = dom2.doc.createElement.bind(dom2.doc);
    dom2.doc.createElement = (tag) => {
      const el = origCreate2(tag);
      if (tag === 'section') {
        el.__computedStyle = {
          display: 'none', visibility: 'visible', opacity: '1',
          color: 'rgb(0, 0, 0)', backgroundColor: 'rgba(0, 0, 0, 0)', position: 'static', zIndex: 'auto',
          getPropertyValue: (k) => (k === 'display' ? 'none' : ''),
        };
      }
      return el;
    };

    const plan2 = {
      version: '2.0',
      intent: 'Hidden new container',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'section', anchor: 'e3', placement: 'before' },
      ],
    };
    const r2 = applyMixedPlan(plan2, makeBlueprint(1), {
      registry: makeRegistry(dom2, 1),
      expectedEpoch: 1,
      document: dom2.doc,
      rootElement: dom2.html,
      ownedContainers: owned2,
    });
    assert.equal(r2.success, false);
    assert.equal(r2.error.code, 'RUNTIME_PRESERVATION_VIOLATION');
    assert.equal(r2.status, 'rolled-back');
    assert.equal(r2.verification.findings.some((f) => f.code === 'RUNTIME_CONTAINER_HIDDEN' && f.targetId === 'c1'), true);
    assert.deepEqual(dom2.main.children, [dom2.p, dom2.a, dom2.b, dom2.c, dom2.d]);
  });

  it('preserves external style/class/attr edits and shorthand bundle atomicity, then completes on residual retry', () => {
    const dom = createFakeDom();
    dom.a.style.setProperty('border-top-color', 'blue');
    const owned = new WeakSet();

    const plan = {
      version: '2.0',
      intent: 'Bundle + class + attr',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'e3', set: { border: '1px solid red' } },
        { operationId: 'op2', op: 'addClass', targetId: 'e3', class: 'accent' },
        { operationId: 'op3', op: 'setAttr', targetId: 'e3', attrs: { 'data-testid': 'hero-card' } },
      ],
    };

    const res = applyMixedPlan(plan, makeBlueprint(1), {
      registry: makeRegistry(dom, 1),
      expectedEpoch: 1,
      document: dom.doc,
      rootElement: dom.html,
      ownedContainers: owned,
    });
    assert.equal(res.success, true);

    // External edits on one longhand, plus unrelated property, plus class
    dom.a.style.setProperty('border-right-color', 'yellow');
    dom.a.style.setProperty('letter-spacing', '1px');
    dom.a.classList.remove('accent');

    const u1 = undoMixedTransformation(res.undoRecord, { ownedContainers: owned, document: dom.doc });
    assert.equal(u1.success, false);
    assert.equal(u1.status, 'partial');
    assert.ok(u1.undoRecord);
    assert.equal(u1.restoredCount, 1); // data-testid restored
    assert.equal(u1.conflictCount, 2); // accent class + border bundle conflicted atomically
    assert.equal(dom.a.hasAttribute('data-testid'), false);
    assert.equal(dom.a.style.getPropertyValue('border-right-color'), 'yellow');
    assert.equal(dom.a.style.getPropertyValue('border-left-width'), '1px', 'atomic bundle must not partially unwind');
    assert.equal(dom.a.style.getPropertyValue('letter-spacing'), '1px');
    assertNoStrongDomRefs(u1.resolvedSummary);

    // Revert external edits and retry residual record -> finishes cleanly
    dom.a.style.setProperty('border-right-color', 'red');
    dom.a.classList.add('accent');
    const u2 = undoMixedTransformation(u1.undoRecord, { ownedContainers: owned, document: dom.doc });
    assert.equal(u2.success, true);
    assert.equal(u2.undoRecord, null);
    assert.equal(dom.a.style.getPropertyValue('border-top-color'), 'blue');
    assert.equal(dom.a.style.getPropertyValue('border-left-width'), '');
    assert.equal(dom.a.style.getPropertyValue('letter-spacing'), '1px');
    assert.equal(dom.a.classList.contains('accent'), false);
  });

  it('retains uncertain entries permanently and enforces strict LIFO across V1/V2/V3 records', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();
    let mutated = false;
    let restoreWrites = 0;
    dom.a.__onSetProperty = (_n, _v, _p, mutate) => {
      if (mutated) restoreWrites++;
      mutate();
      mutated = true;
    };
    dom.a.__onGetPropertyValue = (_n, val) => {
      if (mutated) throw new Error('unreadable after apply');
      return val;
    };

    const plan = {
      version: '2.0',
      intent: 'Uncertain style',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#999' } },
      ],
    };
    const v3Res = applyMixedPlan(plan, makeBlueprint(1), {
      registry: makeRegistry(dom, 1),
      expectedEpoch: 1,
      document: dom.doc,
      rootElement: dom.html,
      ownedContainers: owned,
    });
    assert.equal(v3Res.success, false);
    assert.equal(v3Res.verification.status, 'unverifiable');
    assert.ok(v3Res.undoRecord);
    assert.equal(v3Res.undoRecord.movable, false);
    assert.equal(v3Res.undoRecord.retryable, false);
    assert.equal(v3Res.undoRecord.journal[0].uncertain, true);
    assert.equal(v3Res.undoRecord.journal[0].outcomeUnverified, true);

    // Build shared stack: [V1, V2, V3(uncertain)]
    let v1UndoCalls = 0;
    let v2UndoCalls = 0;
    const v1Rec = { schemaVersion: 1, id: 'v1' };
    const v2Dom = createFakeDom();
    const v2Res = applyStructuralPlan(
      { version: '2.0', intent: 'V2 only', operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'section', anchor: 'e3', placement: 'before' }] },
      makeBlueprint(1),
      { registry: makeRegistry(v2Dom, 1), expectedEpoch: 1, document: v2Dom.doc, ownedContainers: owned }
    );
    assert.equal(v2Res.success, true);

    const stack = [v1Rec, v2Res.undoRecord, v3Res.undoRecord];
    const popAttempt = undoSharedTopRecord(stack, {
      ownedContainers: owned,
      document: dom.doc,
      undoV2: (rec) => { v2UndoCalls++; return undoStructuralTransformation(rec, { ownedContainers: owned, document: v2Dom.doc }); },
      undoV1: () => { v1UndoCalls++; return { success: true }; },
    });
    assert.equal(popAttempt.success, false);
    assert.equal(popAttempt.remainingDepth, 3, 'unresolved top V3 record must NEVER be popped');
    assert.equal(v2UndoCalls, 0, 'older V2 record must never be undone beneath unresolved V3');
    assert.equal(v1UndoCalls, 0, 'older V1 record must never be undone beneath unresolved V3');
    assert.equal(restoreWrites, 0);

    // Verify clean V3 -> V2 -> V1 LIFO pop order when top records resolve cleanly
    const cleanDom = createFakeDom();
    const cleanV3 = applyMixedPlan(
      { version: '2.0', intent: 'Clean V3', operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#555' } }] },
      makeBlueprint(1),
      { registry: makeRegistry(cleanDom, 1), expectedEpoch: 1, document: cleanDom.doc, rootElement: cleanDom.html, ownedContainers: owned }
    );
    const cleanStack = [v1Rec, v2Res.undoRecord, cleanV3.undoRecord];
    assert.equal(undoSharedTopRecord(cleanStack, { ownedContainers: owned, document: cleanDom.doc, undoV2: (r) => undoStructuralTransformation(r, { ownedContainers: owned, document: v2Dom.doc }), undoV1: () => ({ success: true }) }).remainingDepth, 2);
    assert.equal(undoSharedTopRecord(cleanStack, { ownedContainers: owned, document: cleanDom.doc, undoV2: (r) => undoStructuralTransformation(r, { ownedContainers: owned, document: v2Dom.doc }), undoV1: () => ({ success: true }) }).remainingDepth, 1);
    assert.equal(undoSharedTopRecord(cleanStack, { ownedContainers: owned, document: cleanDom.doc, undoV2: (r) => undoStructuralTransformation(r, { ownedContainers: owned, document: v2Dom.doc }), undoV1: () => ({ success: true }) }).remainingDepth, 0);
  });

  it('enforces c-target attribute allowlist, forbids style attr, and rejects deferred shorthands before mutation', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();

    // Disallowed attr on c1 (data-testid is e-only)
    const badAttr = applyMixedPlan(
      {
        version: '2.0',
        intent: 'Bad container attr',
        operations: [
          { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'section', anchor: 'e3', placement: 'before' },
          { operationId: 'op2', op: 'setAttr', targetId: 'c1', attrs: { 'data-testid': 'nope' } },
        ],
      },
      makeBlueprint(1),
      { registry: makeRegistry(dom, 1), expectedEpoch: 1, document: dom.doc, rootElement: dom.html, ownedContainers: owned }
    );
    assert.equal(badAttr.success, false);
    assert.equal(badAttr.phase, 'preflight');
    assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.c, dom.d]);

    // Deferred shorthand `transition` rejected before mutation
    const badShorthand = applyMixedPlan(
      {
        version: '2.0',
        intent: 'Deferred shorthand',
        operations: [
          { operationId: 'op1', op: 'style', targetId: 'e3', set: { transition: 'all 0.2s' } },
        ],
      },
      makeBlueprint(1),
      { registry: makeRegistry(dom, 1), expectedEpoch: 1, document: dom.doc, rootElement: dom.html, ownedContainers: owned }
    );
    assert.equal(badShorthand.success, false);
    assert.equal(badShorthand.phase, 'preflight');
    assert.equal(badShorthand.error.code, 'DEFERRED_STYLE_SHORTHAND');

    // Supported ops list matches approved V3 set
    assert.deepEqual([...SUPPORTED_MIXED_OPS_V3], [
      'createContainer', 'group', 'style', 'addClass', 'removeClass', 'setAttr', 'removeAttr',
    ]);
  });

  it('reports unverifiable targets explicitly when computed style is unavailable without silently skipping them', () => {
    const dom = createFakeDom({ withComputedStyle: false });
    const owned = new WeakSet();
    const res = applyMixedPlan(
      {
        version: '2.0',
        intent: 'No computed style',
        operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#444' } }],
      },
      makeBlueprint(1),
      { registry: makeRegistry(dom, 1), expectedEpoch: 1, document: dom.doc, rootElement: dom.html, ownedContainers: owned }
    );
    assert.equal(res.success, true);
    assert.equal(res.verification.status, 'unverifiable');
    assert.equal(res.verification.unverifiableCount, 1);
    assert.equal(res.verification.findings[0].code, 'RUNTIME_COMPUTED_STYLE_UNAVAILABLE');
    assert.equal(res.requiresRuntimeVerification, true);
  });

  it('marks GC\'d visual journal entries non-movable and non-retryable while retaining them in residual undoRecord', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();
    const apply = applyMixedPlan(
      {
        version: '2.0',
        intent: 'Style then simulate WeakRef GC',
        operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#445566' } }],
      },
      makeBlueprint(1),
      { registry: makeRegistry(dom, 1), expectedEpoch: 1, document: dom.doc, rootElement: dom.html, ownedContainers: owned }
    );
    assert.equal(apply.success, true);

    const gcRecord = {
      ...apply.undoRecord,
      journal: apply.undoRecord.journal.map((e) => ({
        ...e,
        ref: { deref() { return undefined; } },
      })),
    };

    const undo = undoMixedTransformation(gcRecord, { ownedContainers: owned, document: dom.doc });
    assert.equal(undo.success, false);
    assert.equal(undo.results[0].error.code, 'TARGET_GC');
    assert.equal(undo.movable, false);
    assert.equal(undo.retryable, false);
    assert.ok(undo.undoRecord);
    assert.equal(undo.undoRecord.movable, false);
    assert.equal(undo.undoRecord.retryable, false);
    assert.equal(undo.undoRecord.journal.length, 1);
    assert.equal(undo.undoRecord.journal[0].lastObservation.state, 'unreachable_gc');
    assert.equal(undo.undoRecord.journal[0].lastObservation.code, 'TARGET_GC');
  });

  it('emits RUNTIME_RECT_UNAVAILABLE and unverifiable status when before or after bounding rect is missing', () => {
    // 1. Missing before rect
    const dom1 = createFakeDom();
    const owned1 = new WeakSet();
    let calls1 = 0;
    dom1.a.getBoundingClientRect = () => {
      calls1++;
      if (calls1 === 1) return null;
      return { left: 10, top: 10, right: 210, bottom: 90, width: 200, height: 80 };
    };
    const r1 = applyMixedPlan(
      {
        version: '2.0',
        intent: 'Missing before rect',
        operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#222' } }],
      },
      makeBlueprint(1),
      { registry: makeRegistry(dom1, 1), expectedEpoch: 1, document: dom1.doc, rootElement: dom1.html, ownedContainers: owned1 }
    );
    assert.equal(r1.success, true);
    assert.equal(r1.verification.status, 'unverifiable');
    assert.equal(r1.verification.unverifiableCount, 1);
    assert.equal(r1.requiresRuntimeVerification, true);
    assert.deepEqual(
      r1.verification.findings.find((f) => f.code === 'RUNTIME_RECT_UNAVAILABLE'),
      {
        targetId: 'e3',
        scope: 'target',
        severity: 'unverifiable',
        code: 'RUNTIME_RECT_UNAVAILABLE',
        message: 'Bounding rectangle was unavailable for target "e3"; geometry regression checks could not run',
        before: { hasRect: false },
        after: { hasRect: true },
      }
    );

    // 2. Missing after rect
    const dom2 = createFakeDom();
    const owned2 = new WeakSet();
    let calls2 = 0;
    dom2.a.getBoundingClientRect = () => {
      calls2++;
      if (calls2 === 1) return { left: 10, top: 10, right: 210, bottom: 90, width: 200, height: 80 };
      throw new Error('rect read boom');
    };
    const r2 = applyMixedPlan(
      {
        version: '2.0',
        intent: 'Missing after rect',
        operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#333' } }],
      },
      makeBlueprint(1),
      { registry: makeRegistry(dom2, 1), expectedEpoch: 1, document: dom2.doc, rootElement: dom2.html, ownedContainers: owned2 }
    );
    assert.equal(r2.success, true);
    assert.equal(r2.verification.status, 'unverifiable');
    assert.equal(r2.verification.unverifiableCount, 1);
    assert.equal(r2.requiresRuntimeVerification, true);
    assert.deepEqual(r2.verification.findings[0].before, { hasRect: true });
    assert.deepEqual(r2.verification.findings[0].after, { hasRect: false });
    assert.equal(r2.verification.findings[0].code, 'RUNTIME_RECT_UNAVAILABLE');
  });

  it('rejects oversized V3 plans before any DOM mutation using shared V3_MIXED_LIMITS', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();
    const run = (plan) => applyMixedPlan(plan, makeBlueprint(1), {
      registry: makeRegistry(dom, 1),
      expectedEpoch: 1,
      document: dom.doc,
      rootElement: dom.html,
      ownedContainers: owned,
    });

    const tooManyOps = run({
      version: '2.0',
      intent: 'Too many ops',
      operations: Array.from({ length: V3_MIXED_LIMITS.MAX_OPERATIONS + 1 }, (_, i) => ({
        operationId: `op${i + 1}`,
        op: 'style',
        targetId: 'e3',
        set: { color: '#111' },
      })),
    });
    assert.equal(tooManyOps.success, false);
    assert.equal(tooManyOps.phase, 'preflight');
    assert.equal(tooManyOps.error.code, 'MAX_OPERATIONS_EXCEEDED');
    assert.equal(dom.a.style.getPropertyValue('color'), '');

    const tooManyBytes = run({
      version: '2.0',
      intent: 'z'.repeat(V3_MIXED_LIMITS.MAX_PLAN_BYTES + 64),
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#222' } }],
    });
    assert.equal(tooManyBytes.success, false);
    assert.equal(tooManyBytes.phase, 'preflight');
    assert.equal(tooManyBytes.error.code, 'MAX_PLAN_BYTES_EXCEEDED');
    assert.equal(dom.a.style.getPropertyValue('color'), '');

    const tooManyVars = run({
      version: '2.0',
      intent: 'Too many vars',
      global: {
        cssVariables: Object.fromEntries(
          Array.from({ length: V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS + 1 }, (_, i) => [`--t${i}`, '#111'])
        ),
      },
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#333' } }],
    });
    assert.equal(tooManyVars.success, false);
    assert.equal(tooManyVars.phase, 'preflight');
    assert.equal(tooManyVars.error.code, 'MAX_GLOBAL_CSS_VARS_EXCEEDED');
    assert.equal(dom.html.style.getPropertyValue('--t0'), '');
    assert.equal(dom.a.style.getPropertyValue('color'), '');
  });
});
