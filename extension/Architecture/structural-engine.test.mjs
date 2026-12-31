import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as StructuralEngine from './structural-engine.js';
import {
  applyStructuralPlan,
  undoStructuralTransformation,
  isOwnedContainer,
  hasOwnedDescendant,
  STRUCTURAL_UNDO_SCHEMA_VERSION,
  SUPPORTED_STRUCTURAL_OPS_V2_1_2,
  STRUCTURAL_TRANSACTION_ADAPTER,
} from './structural-engine.js';

/** Minimal fake DOM sufficient for deterministic unit tests (real DOM tested in Chromium spec). */
function createFakeDom() {
  const doc = {
    createElement(tag) {
      return makeElement(tag.toLowerCase(), doc);
    },
    documentElement: null,
  };
  const html = makeElement('html', doc);
  const body = makeElement('body', doc);
  const main = makeElement('main', doc);
  const a = makeElement('article', doc);
  const b = makeElement('article', doc);
  doc.documentElement = html;
  html.appendChild(body);
  body.appendChild(main);
  main.appendChild(a);
  main.appendChild(b);
  html.isConnected = true;
  syncConnected(html, true);
  return { doc, html, body, main, a, b };
}

function syncConnected(node, connected) {
  node.isConnected = connected;
  for (const c of node.childNodes) {
    syncConnected(c, connected);
  }
}

function makeElement(localName, ownerDocument) {
  const attrs = new Map();
  const styles = new Map();
  const styleObj = {
    setProperty(k, v) {
      styles.set(k, String(v));
      if (styles.size > 0) {
        const text = [...styles.entries()].map(([pk, pv]) => `${pk}: ${pv};`).join(' ');
        attrs.set('style', text);
      }
    },
    getPropertyValue(k) {
      return styles.get(k) ?? '';
    },
    removeProperty(k) {
      styles.delete(k);
      if (styles.size === 0) attrs.delete('style');
      else attrs.set('style', [...styles.entries()].map(([pk, pv]) => `${pk}: ${pv};`).join(' '));
    },
    get cssText() {
      return [...styles.entries()].map(([pk, pv]) => `${pk}: ${pv};`).join(' ');
    },
  };

  const el = {
    nodeType: 1,
    localName,
    ownerDocument,
    parentNode: null,
    childNodes: [],
    isConnected: false,
    isContentEditable: false,
    type: '',
    style: styleObj,
    get children() {
      return el.childNodes.filter((c) => c.nodeType === 1);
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
    hasAttribute(name) {
      return attrs.has(name);
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    setAttribute(name, val) {
      const s = String(val);
      attrs.set(name, s);
      if (name === 'style') {
        styles.clear();
        for (const part of s.split(';')) {
          const colon = part.indexOf(':');
          if (colon > 0) styles.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
        }
      }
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
      if (refNode === null) return el.appendChild(newNode);
      const idx = el.childNodes.indexOf(refNode);
      if (idx < 0) throw new Error('Reference node is not a child');
      el.childNodes.splice(idx, 0, newNode);
      newNode.parentNode = el;
      syncConnected(newNode, el.isConnected);
      return newNode;
    },
    removeChild(child) {
      const idx = el.childNodes.indexOf(child);
      if (idx < 0) throw new Error('Child not found');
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

function makeRegistry(epoch, map) {
  return {
    epoch,
    resolve(id) {
      return map[id] ?? null;
    },
  };
}

function makeBlueprint(epoch = 1, host = 'example.com', overrides = {}) {
  return {
    v: '0.1',
    meta: { host, title: 'Test', epoch, viewport: [1200, 900], colorScheme: 'light' },
    root: 'e1',
    nodes: {
      e1: { t: 'body', c: ['e2'] },
      e2: { t: 'main', r: 'main', c: ['e3', 'e4'] },
      e3: { t: 'article' },
      e4: { t: 'article' },
    },
    styles: {},
    inferred: { regions: [], groups: [] },
    ...overrides,
  };
}

describe('structural-engine.js (V2.1.1 createContainer)', () => {
  it('creates container before anchor with validated tag/role/style/attrs, no data-* ownership marker, and clean undo', () => {
    const dom = createFakeDom();
    const ownedContainers = new WeakSet();
    const registry = makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b });
    const bp = makeBlueprint(1);

    const plan = {
      version: '2.0',
      intent: 'Create styled wrapper before e3',
      operations: [
        {
          operationId: 'op1',
          op: 'createContainer',
          containerId: 'c1',
          tag: 'section',
          role: 'region',
          anchor: 'e3',
          placement: 'before',
          style: { display: 'grid', gap: '16px', padding: '12px' },
          attrs: { 'aria-label': 'Featured', 'data-component': 'tx-grid' },
        },
      ],
    };

    const report = applyStructuralPlan(plan, bp, {
      registry,
      expectedEpoch: 1,
      expectedHost: 'example.com',
      rootElement: dom.html,
      document: dom.doc,
      ownedContainers,
    });

    assert.equal(report.success, true, JSON.stringify(report));
    assert.equal(report.status, 'applied');
    assert.equal(report.createdCount, 1);
    assert.deepEqual(report.createdContainerIds, ['c1']);
    assert.equal(report.verification.status, 'passed');
    assert.equal(report.undoRecord.schemaVersion, STRUCTURAL_UNDO_SCHEMA_VERSION);

    const created = dom.main.children[0];
    assert.equal(created.localName, 'section');
    assert.equal(created.getAttribute('role'), 'region');
    assert.equal(created.getAttribute('aria-label'), 'Featured');
    assert.equal(created.getAttribute('data-component'), 'tx-grid');
    assert.equal(created.getAttribute('data-transformer-id'), null);
    assert.equal(created.style.getPropertyValue('display'), 'grid');
    assert.equal(dom.main.children[1], dom.a);
    assert.equal(isOwnedContainer(created, ownedContainers), true);

    // Undo works independently of registry/epoch (even after reinspection).
    const undo = undoStructuralTransformation(report.undoRecord, { ownedContainers });
    assert.equal(undo.success, true);
    assert.equal(undo.status, 'restored');
    assert.equal(undo.restoredCount, 1);
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);
  });

  it('supports multiple sibling owned containers (anchor: c1) without nesting', () => {
    const dom = createFakeDom();
    const ownedContainers = new WeakSet();
    const registry = makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b });
    const bp = makeBlueprint(1);

    const plan = {
      version: '2.0',
      intent: 'Two sibling containers',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'createContainer', containerId: 'c2', tag: 'div', anchor: 'c1', placement: 'before' },
      ],
    };

    const report = applyStructuralPlan(plan, bp, {
      registry, expectedEpoch: 1, rootElement: dom.html, document: dom.doc, ownedContainers,
    });
    assert.equal(report.success, true, JSON.stringify(report));
    assert.equal(dom.main.children.length, 4);
    const [c2, c1, e3, e4] = dom.main.children;
    assert.equal(isOwnedContainer(c2, ownedContainers), true);
    assert.equal(isOwnedContainer(c1, ownedContainers), true);
    assert.equal(e3, dom.a);
    assert.equal(e4, dom.b);

    const undo = undoStructuralTransformation(report.undoRecord, { ownedContainers });
    assert.equal(undo.success, true);
    assert.equal(undo.restoredCount, 2);
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);
  });

  it('rejects invalid ownership store, missing/disconnected/foreign targets, protected/owned parents, unsupported ops, and container limit with zero mutation', () => {
    const dom = createFakeDom();
    const foreignDoc = createFakeDom().doc;
    const ownedContainers = new WeakSet();
    const bp = makeBlueprint(1);
    const makeOp = (anchor = 'e3', extra = {}) => ({
      version: '2.0',
      intent: 'Preflight reject test',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor, placement: 'before', ...extra }],
    });

    // Missing/invalid ownership store
    const noOwner = applyStructuralPlan(makeOp(), bp, {
      registry: makeRegistry(1, { e2: dom.main, e3: dom.a }), expectedEpoch: 1, document: dom.doc, ownedContainers: new Set(),
    });
    assert.equal(noOwner.error.code, 'MISSING_OWNERSHIP_STORE');

    // Missing registry target
    const missing = applyStructuralPlan(makeOp(), bp, {
      registry: makeRegistry(1, { e2: dom.main }), expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(missing.error.code, 'TARGET_NOT_FOUND');

    // Disconnected anchor
    const detached = makeElement('article', dom.doc);
    const disc = applyStructuralPlan(makeOp(), bp, {
      registry: makeRegistry(1, { e2: dom.main, e3: detached }), expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(disc.error.code, 'TARGET_DISCONNECTED');

    // Foreign-document anchor
    const foreign = makeElement('article', foreignDoc);
    const foreignParent = makeElement('main', foreignDoc);
    foreignParent.appendChild(foreign);
    foreignParent.isConnected = true;
    foreign.isConnected = true;
    const forRes = applyStructuralPlan(makeOp(), bp, {
      registry: makeRegistry(1, { e2: foreignParent, e3: foreign }), expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(forRes.error.code, 'FOREIGN_DOCUMENT_ANCHOR');

    // Protected insertion parent (editable)
    const editDom = createFakeDom();
    editDom.main.isContentEditable = true;
    const protRes = applyStructuralPlan(makeOp(), bp, {
      registry: makeRegistry(1, { e2: editDom.main, e3: editDom.a }), expectedEpoch: 1, document: editDom.doc, ownedContainers,
    });
    assert.equal(protRes.error.code, 'PROTECTED_PARENT');

    // Owned insertion parent violates MAX_ADDED_DEPTH = 1
    const ownedParentDom = createFakeDom();
    const ownedParentStore = new WeakSet([ownedParentDom.main]);
    const depthRes = applyStructuralPlan(makeOp(), bp, {
      registry: makeRegistry(1, { e2: ownedParentDom.main, e3: ownedParentDom.a }), expectedEpoch: 1, document: ownedParentDom.doc, ownedContainers: ownedParentStore,
    });
    assert.equal(depthRes.error.code, 'MAX_ADDED_DEPTH_EXCEEDED');

    // Unsupported op in V2.1.2 (style op still deferred out of structural engine)
    const stylePlan = {
      version: '2.0',
      intent: 'Style op not executed by V2.1.2 structural engine',
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: 'red' } }],
    };
    const styleRes = applyStructuralPlan(stylePlan, bp, {
      registry: makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b }), expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(styleRes.error.code, 'UNSUPPORTED_STRUCTURAL_OPERATION');

    // Disallowed CSS preservation violation on container (display: none)
    const hiddenRes = applyStructuralPlan(makeOp('e3', { style: { display: 'none' } }), bp, {
      registry: makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b }), expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(hiddenRes.error.code, 'PRESERVATION_POLICY_VIOLATION');

    // Confirm zero DOM mutation across all failed preflights.
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);
  });

  it('hasOwnedDescendant traverses across protected/opaque boundaries without reading protected attrs/text', () => {
    const dom = createFakeDom();
    const owned = new WeakSet();
    const iframe = makeElement('iframe', dom.doc);
    const hiddenOwned = makeElement('div', dom.doc);
    Object.defineProperty(iframe, 'textContent', { get() { throw new Error('must not read protected text'); } });
    Object.defineProperty(iframe, 'getAttribute', { value() { throw new Error('must not read protected attr'); } });
    iframe.appendChild(hiddenOwned);
    dom.main.appendChild(iframe);
    owned.add(hiddenOwned);

    assert.equal(hasOwnedDescendant(dom.main, owned), true);
  });

  it('handles insertBefore throw before mutation, partial mutation throw, and unreadable state', () => {
    const bp = makeBlueprint(1);
    const makePlan = () => ({
      version: '2.0',
      intent: 'Insert failure modes',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    });

    // Case 1: throws before mutation -> zero ownership, null undoRecord
    const d1 = createFakeDom();
    const o1 = new WeakSet();
    d1.main.insertBefore = () => { throw new Error('pre-mutation throw'); };
    const r1 = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: d1.body, e2: d1.main, e3: d1.a, e4: d1.b }), expectedEpoch: 1, document: d1.doc, ownedContainers: o1,
    });
    assert.equal(r1.success, false);
    assert.equal(r1.status, 'failed');
    assert.equal(r1.results[0].changed, false);
    assert.equal(r1.results[0].possiblyChanged, undefined);
    assert.equal(r1.undoRecord, null);
    assert.deepEqual(d1.main.children, [d1.a, d1.b]);

    // Case 2: mutates then throws -> reread confirms insertion, registers ownership, rolls back cleanly
    const d2 = createFakeDom();
    const o2 = new WeakSet();
    const origInsert2 = d2.main.insertBefore.bind(d2.main);
    let insertedRef = null;
    d2.main.insertBefore = (node, ref) => {
      insertedRef = node;
      origInsert2(node, ref);
      throw new Error('post-mutation throw');
    };
    const r2 = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: d2.body, e2: d2.main, e3: d2.a, e4: d2.b }), expectedEpoch: 1, document: d2.doc, ownedContainers: o2,
    });
    assert.equal(r2.success, false);
    assert.equal(r2.status, 'rolled-back');
    assert.equal(r2.verification.status, 'rolled-back');
    assert.equal(r2.undoRecord, null);
    assert.equal(isOwnedContainer(insertedRef, o2), true);
    assert.deepEqual(d2.main.children, [d2.a, d2.b]);

    // Case 3: mutates then throws AND reread throws -> retains uncertain undoRecord, never forcibly removes, unverifiable
    const d3 = createFakeDom();
    const o3 = new WeakSet();
    const origInsert3 = d3.main.insertBefore.bind(d3.main);
    let unreadableNode = null;
    d3.main.insertBefore = (node, ref) => {
      unreadableNode = node;
      origInsert3(node, ref);
      Object.defineProperty(node, 'parentNode', { get() { throw new Error('parentNode unreadable'); } });
      throw new Error('throw with unreadable state');
    };
    const r3 = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: d3.body, e2: d3.main, e3: d3.a, e4: d3.b }), expectedEpoch: 1, document: d3.doc, ownedContainers: o3,
    });
    assert.equal(r3.success, false);
    assert.equal(r3.verification.status, 'unverifiable');
    assert.equal(r3.requiresRuntimeVerification, true);
    assert.equal(r3.results[0].changed, false);
    assert.equal(r3.results[0].possiblyChanged, true);
    assert.equal(r3.results[0].outcomeUnverified, true);
    assert.ok(r3.undoRecord);
    assert.equal(r3.undoRecord.journal.length, 1);
    assert.equal(r3.undoRecord.journal[0].uncertain, true);
    assert.equal(isOwnedContainer(unreadableNode, o3), false);
    // Node remains untouched because outcome could not be verified.
    assert.equal(d3.main.children.length, 3);

    // Attempting undo on uncertain entry reports conflict and never forces removal.
    const u3 = undoStructuralTransformation(r3.undoRecord, { ownedContainers: o3 });
    assert.equal(u3.success, false);
    assert.equal(u3.status, 'conflict');
    assert.equal(d3.main.children.length, 3);
  });

  it('reports conflicts on external move, external attr/style edit, unexpected children, and missing ownership store during undo', () => {
    const bp = makeBlueprint(1);
    const makePlan = () => ({
      version: '2.0',
      intent: 'Undo conflicts',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before', style: { padding: '8px' } }],
    });

    // External move
    const dMove = createFakeDom();
    const oMove = new WeakSet();
    const rMove = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: dMove.body, e2: dMove.main, e3: dMove.a, e4: dMove.b }), expectedEpoch: 1, document: dMove.doc, ownedContainers: oMove,
    });
    const movedEl = dMove.main.children[0];
    dMove.body.appendChild(movedEl);
    const uMove = undoStructuralTransformation(rMove.undoRecord, { ownedContainers: oMove });
    assert.equal(uMove.status, 'conflict');
    assert.equal(uMove.results[0].error.code, 'UNDO_STRUCTURE_CONFLICT');
    assert.equal(movedEl.parentNode, dMove.body);

    // External style/attr modification
    const dMod = createFakeDom();
    const oMod = new WeakSet();
    const rMod = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: dMod.body, e2: dMod.main, e3: dMod.a, e4: dMod.b }), expectedEpoch: 1, document: dMod.doc, ownedContainers: oMod,
    });
    const modEl = dMod.main.children[0];
    modEl.setAttribute('data-site-added', '1');
    const uMod = undoStructuralTransformation(rMod.undoRecord, { ownedContainers: oMod });
    assert.equal(uMod.status, 'conflict');
    assert.equal(uMod.results[0].error.code, 'UNDO_CONTAINER_MODIFIED');
    assert.equal(modEl.parentNode, dMod.main);

    // Unexpected site-created child inside container
    const dChild = createFakeDom();
    const oChild = new WeakSet();
    const rChild = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: dChild.body, e2: dChild.main, e3: dChild.a, e4: dChild.b }), expectedEpoch: 1, document: dChild.doc, ownedContainers: oChild,
    });
    const childContainer = dChild.main.children[0];
    const siteChild = makeElement('span', dChild.doc);
    childContainer.appendChild(siteChild);
    const uChild = undoStructuralTransformation(rChild.undoRecord, { ownedContainers: oChild });
    assert.equal(uChild.status, 'conflict');
    assert.equal(uChild.results[0].error.code, 'UNDO_CONTAINER_NOT_EMPTY');
    assert.equal(siteChild.parentNode, childContainer);

    // Wrong/missing ownership store refuses removal
    const uNoStore = undoStructuralTransformation(rChild.undoRecord, {});
    assert.equal(uNoStore.success, false);
    assert.equal(uNoStore.results[0].error.code, 'MISSING_OWNERSHIP_STORE');
    const uWrongStore = undoStructuralTransformation(rChild.undoRecord, { ownedContainers: new WeakSet() });
    assert.equal(uWrongStore.status, 'conflict');
    assert.equal(uWrongStore.results[0].error.code, 'UNOWNED_CONTAINER');
  });

  it('V2.1.1b: enforces mandatory epoch/host metadata, frozen globalConfig snapshot, and frozen graphNodes metadata', () => {
    const dom = createFakeDom();
    const ownedContainers = new WeakSet();
    const registry = makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b });
    const plan = {
      version: '2.0',
      intent: 'Epoch and host checks',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    };

    // Missing meta.epoch
    const noEpoch = applyStructuralPlan(plan, makeBlueprint(1, 'example.com', { meta: { host: 'example.com' } }), {
      registry, expectedEpoch: 1, expectedHost: 'example.com', document: dom.doc, ownedContainers,
    });
    assert.equal(noEpoch.error.code, 'MISSING_BLUEPRINT_EPOCH');

    // String epoch
    const strEpoch = applyStructuralPlan(plan, makeBlueprint(1, 'example.com', { meta: { epoch: '1', host: 'example.com' } }), {
      registry, expectedEpoch: 1, expectedHost: 'example.com', document: dom.doc, ownedContainers,
    });
    assert.equal(strEpoch.error.code, 'MISSING_BLUEPRINT_EPOCH');

    // Mismatched epoch
    const staleEpoch = applyStructuralPlan(plan, makeBlueprint(2, 'example.com'), {
      registry, expectedEpoch: 1, expectedHost: 'example.com', document: dom.doc, ownedContainers,
    });
    assert.equal(staleEpoch.error.code, 'STALE_INSPECTION');

    // Missing / non-string / mismatched host
    for (const badHost of [undefined, 123, '', 'other.example']) {
      const res = applyStructuralPlan(plan, makeBlueprint(1, 'example.com', { meta: { epoch: 1, host: badHost } }), {
        registry, expectedEpoch: 1, expectedHost: 'example.com', document: dom.doc, ownedContainers,
      });
      assert.equal(res.error.code, 'HOST_MISMATCH', `Expected HOST_MISMATCH for host=${String(badHost)}`);
    }

    // Stateful plan.global getter rejected cleanly without invocation
    let globalReads = 0;
    const statefulGlobalPlan = {
      version: '2.0',
      intent: 'Stateful global',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before', style: { backgroundColor: 'var(--bg)' } }],
    };
    Object.defineProperty(statefulGlobalPlan, 'global', {
      enumerable: true,
      get() {
        globalReads++;
        return { cssVariables: { '--bg': globalReads === 1 ? '#111827' : 'none' } };
      },
    });
    const sgRes = applyStructuralPlan(statefulGlobalPlan, makeBlueprint(1), {
      registry, expectedEpoch: 1, expectedHost: 'example.com', document: dom.doc, ownedContainers,
    });
    assert.equal(sgRes.success, false);
    assert.equal(globalReads, 0);
    assert.equal(sgRes.diagnostics.some((d) => d.code === 'ACCESSOR_PROPERTY_NOT_ALLOWED'), true);

    // Valid global.cssVariables flows through frozen snapshot into preservation policy.
    const badVarPlan = {
      version: '2.0',
      intent: 'Global var resolving to display: none on container',
      global: { cssVariables: { '--d': 'none' } },
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before', style: { display: 'var(--d)' } }],
    };
    const badVarRes = applyStructuralPlan(badVarPlan, makeBlueprint(1), {
      registry, expectedEpoch: 1, expectedHost: 'example.com', document: dom.doc, ownedContainers,
    });
    assert.equal(badVarRes.error.code, 'PRESERVATION_POLICY_VIOLATION');
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);
  });

  it('V2.1.1b: enforces MAX_CONTAINERS (30 accepted, 31 rejected) in engine', () => {
    const dom = createFakeDom();
    const ownedContainers = new WeakSet();
    const registry = makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b });
    const bp = makeBlueprint(1);
    const makeOps = (count) => Array.from({ length: count }, (_, i) => ({
      operationId: `op${i + 1}`,
      op: 'createContainer',
      containerId: `c${i + 1}`,
      tag: 'div',
      anchor: 'e3',
      placement: 'before',
    }));

    const ok30 = applyStructuralPlan({ version: '2.0', intent: '30 containers', operations: makeOps(30) }, bp, {
      registry, expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(ok30.success, true);
    assert.equal(ok30.createdCount, 30);
    assert.equal(dom.main.children.length, 32);
    const undo30 = undoStructuralTransformation(ok30.undoRecord, { ownedContainers });
    assert.equal(undo30.success, true);
    assert.equal(undo30.restoredCount, 30);
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);

    const bad31 = applyStructuralPlan({ version: '2.0', intent: '31 containers', operations: makeOps(31) }, bp, {
      registry, expectedEpoch: 1, document: dom.doc, ownedContainers,
    });
    assert.equal(bad31.success, false);
    assert.equal(bad31.diagnostics.some((d) => d.code === 'MAX_CONTAINERS_EXCEEDED'), true);
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);
  });

  it('V2.1.1b: rolls back multiple operations in strict reverse order and supports partial undo', () => {
    const dom = createFakeDom();
    const ownedContainers = new WeakSet();
    const registry = makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b });
    const bp = makeBlueprint(1);

    // Multi-op auto-rollback in reverse order (op1 succeeds, op2 succeeds, op3 fails pre-mutation)
    const origInsert = dom.main.insertBefore.bind(dom.main);
    let insertCalls = 0;
    dom.main.insertBefore = (node, ref) => {
      insertCalls++;
      if (insertCalls === 3) throw new Error('third insert failed');
      return origInsert(node, ref);
    };
    const rAuto = applyStructuralPlan({
      version: '2.0',
      intent: 'Three ops with third failing',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'createContainer', containerId: 'c2', tag: 'div', anchor: 'c1', placement: 'before' },
        { operationId: 'op3', op: 'createContainer', containerId: 'c3', tag: 'div', anchor: 'c2', placement: 'before' },
      ],
    }, bp, { registry, expectedEpoch: 1, document: dom.doc, ownedContainers });
    dom.main.insertBefore = origInsert;

    assert.equal(rAuto.success, false);
    assert.equal(rAuto.status, 'rolled-back');
    assert.equal(rAuto.verification.status, 'rolled-back');
    assert.deepEqual(rAuto.verification.rollbacks.map((r) => r.containerId), ['c2', 'c1']);
    assert.equal(rAuto.undoRecord, null);
    assert.deepEqual(dom.main.children, [dom.a, dom.b]);

    // Partial undo: c1 and c2 created ([c2, c1, e3, e4]); site adds child to c2 -> undo restores c1 while leaving c2 untouched!
    const rOk = applyStructuralPlan({
      version: '2.0',
      intent: 'Two adjacent siblings',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'createContainer', containerId: 'c2', tag: 'div', anchor: 'c1', placement: 'before' },
      ],
    }, bp, { registry, expectedEpoch: 1, document: dom.doc, ownedContainers });
    assert.equal(rOk.success, true);
    const [c2El, c1El] = dom.main.children;
    const siteNode = makeElement('span', dom.doc);
    c2El.appendChild(siteNode);
    const uPartial = undoStructuralTransformation(rOk.undoRecord, { ownedContainers });
    assert.equal(uPartial.success, false);
    assert.equal(uPartial.status, 'partial');
    assert.equal(uPartial.restoredCount, 1);
    assert.equal(uPartial.conflictCount, 1);
    assert.deepEqual(dom.main.children, [c2El, dom.a, dom.b]);
    assert.equal(siteNode.parentNode, c2El);
  });

  it('V2.1.1b: detects same-parent sibling reorder, external anchor move, POST_INSERT_PARENT_MISMATCH changed:true, and hostile traversal getters', () => {
    const bp = makeBlueprint(1);

    // 1. Same-parent external sibling reorder conflict
    const d1 = createFakeDom();
    const o1 = new WeakSet();
    const r1 = applyStructuralPlan({
      version: '2.0',
      intent: 'Reorder conflict',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    }, bp, { registry: makeRegistry(1, { e1: d1.body, e2: d1.main, e3: d1.a, e4: d1.b }), expectedEpoch: 1, document: d1.doc, ownedContainers: o1 });
    const c1El = d1.main.children[0];
    d1.main.appendChild(c1El); // Moved to end INSIDE the same parent [a, b, c1]
    const u1 = undoStructuralTransformation(r1.undoRecord, { ownedContainers: o1 });
    assert.equal(u1.status, 'conflict');
    assert.equal(u1.results[0].error.code, 'UNDO_STRUCTURE_CONFLICT');
    assert.deepEqual(d1.main.children, [d1.a, d1.b, c1El]);

    // 2. External movement of anchor leaves wrapper untouched
    const d2 = createFakeDom();
    const o2 = new WeakSet();
    const r2 = applyStructuralPlan({
      version: '2.0',
      intent: 'Anchor moved',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    }, bp, { registry: makeRegistry(1, { e1: d2.body, e2: d2.main, e3: d2.a, e4: d2.b }), expectedEpoch: 1, document: d2.doc, ownedContainers: o2 });
    const c2El = d2.main.children[0];
    d2.body.appendChild(d2.a);
    const u2 = undoStructuralTransformation(r2.undoRecord, { ownedContainers: o2 });
    assert.equal(u2.status, 'conflict');
    assert.equal(u2.results[0].error.code, 'UNDO_STRUCTURE_CONFLICT');
    assert.equal(c2El.parentNode, d2.main);

    // 3. POST_INSERT_PARENT_MISMATCH reports changed: true when wrapper ended in an unexpected parent
    const d3 = createFakeDom();
    const o3 = new WeakSet();
    d3.main.insertBefore = (node) => { d3.body.appendChild(node); };
    const r3 = applyStructuralPlan({
      version: '2.0',
      intent: 'Post insert parent mismatch',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    }, bp, { registry: makeRegistry(1, { e1: d3.body, e2: d3.main, e3: d3.a, e4: d3.b }), expectedEpoch: 1, document: d3.doc, ownedContainers: o3 });
    assert.equal(r3.success, false);
    assert.equal(r3.results[0].error.code, 'POST_INSERT_PARENT_MISMATCH');
    assert.equal(r3.results[0].changed, true);
    assert.equal(r3.verification.status, 'unverifiable');
    assert.ok(r3.undoRecord);

    // 4. Hostile parentNode getter inside findOwnedAncestorSafe returns structured failure
    const d4 = createFakeDom();
    const o4 = new WeakSet();
    Object.defineProperty(d4.main, 'parentNode', { configurable: true, get() { throw new Error('parentNode boom'); } });
    const r4 = applyStructuralPlan({
      version: '2.0',
      intent: 'Hostile parentNode',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    }, bp, { registry: makeRegistry(1, { e1: d4.body, e2: d4.main, e3: d4.a, e4: d4.b }), expectedEpoch: 1, document: d4.doc, ownedContainers: o4 });
    assert.equal(r4.success, false);
    assert.ok(r4.error.code === 'OWNERSHIP_CHECK_ERROR' || r4.error.code === 'SHADOW_ROOT_UNSUPPORTED');
  });

  it('V2.1.1b: reports POST_INSERT_POSITION_MISMATCH with changed:true, outcomeUnverified:true, retained undoRecord, and no removal', () => {
    const dom = createFakeDom();
    const ownedContainers = new WeakSet();
    const bp = makeBlueprint(1);
    let insertedWrapper = null;
    dom.main.insertBefore = (node) => {
      insertedWrapper = node;
      dom.main.appendChild(node);
    };

    const res = applyStructuralPlan({
      version: '2.0',
      intent: 'Position mismatch after normal insertBefore return',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    }, bp, {
      registry: makeRegistry(1, { e1: dom.body, e2: dom.main, e3: dom.a, e4: dom.b }),
      expectedEpoch: 1,
      document: dom.doc,
      ownedContainers,
    });

    assert.equal(res.success, false);
    assert.equal(res.status, 'partial');
    assert.equal(res.results[0].error.code, 'POST_INSERT_POSITION_MISMATCH');
    assert.equal(res.results[0].changed, true);
    assert.equal(res.results[0].outcomeUnverified, true);
    assert.equal(res.verification.status, 'unverifiable');
    assert.equal(res.requiresRuntimeVerification, true);
    assert.ok(res.undoRecord);
    assert.equal(res.undoRecord.journal[0].uncertain, true);
    assert.equal(isOwnedContainer(insertedWrapper, ownedContainers), false);
    assert.deepEqual(dom.main.children, [dom.a, dom.b, insertedWrapper]);

    const undoRes = undoStructuralTransformation(res.undoRecord, { ownedContainers });
    assert.equal(undoRes.status, 'conflict');
    assert.deepEqual(dom.main.children, [dom.a, dom.b, insertedWrapper]);
  });

  it('V2.1.1c: sets possiblyChanged:true on POST_INSERT_VERIFY_FAILED and fails closed when getRootNode is missing, non-callable, or throws', () => {
    const bp = makeBlueprint(1);
    const makePlan = () => ({
      version: '2.0',
      intent: 'V2.1.1c safety checks',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
    });

    // POST_INSERT_VERIFY_FAILED sets changed:false, possiblyChanged:true, outcomeUnverified:true
    const d1 = createFakeDom();
    const o1 = new WeakSet();
    const origInsert = d1.main.insertBefore.bind(d1.main);
    let verifyFailNode = null;
    d1.main.insertBefore = (node, ref) => {
      verifyFailNode = node;
      origInsert(node, ref);
      Object.defineProperty(node, 'parentNode', { configurable: true, get() { throw new Error('verify boom'); } });
    };
    const r1 = applyStructuralPlan(makePlan(), bp, {
      registry: makeRegistry(1, { e1: d1.body, e2: d1.main, e3: d1.a, e4: d1.b }),
      expectedEpoch: 1,
      document: d1.doc,
      ownedContainers: o1,
    });
    assert.equal(r1.success, false);
    assert.equal(r1.results[0].error.code, 'POST_INSERT_VERIFY_FAILED');
    assert.equal(r1.results[0].changed, false);
    assert.equal(r1.results[0].possiblyChanged, true);
    assert.equal(r1.results[0].outcomeUnverified, true);
    assert.equal(r1.verification.status, 'unverifiable');
    assert.ok(r1.undoRecord);
    assert.equal(r1.undoRecord.journal[0].uncertain, true);
    assert.equal(isOwnedContainer(verifyFailNode, o1), false);

    // Missing / non-callable / throwing getRootNode must fail closed with SHADOW_ROOT_UNSUPPORTED
    for (const variant of ['missing', 'non-function', 'throwing']) {
      const d = createFakeDom();
      const o = new WeakSet();
      if (variant === 'missing') delete d.a.getRootNode;
      if (variant === 'non-function') d.a.getRootNode = null;
      if (variant === 'throwing') d.a.getRootNode = () => { throw new Error('root boom'); };
      const res = applyStructuralPlan(makePlan(), bp, {
        registry: makeRegistry(1, { e1: d.body, e2: d.main, e3: d.a, e4: d.b }),
        expectedEpoch: 1,
        document: d.doc,
        ownedContainers: o,
      });
      assert.equal(res.success, false, `Expected ${variant} getRootNode to fail closed`);
      assert.equal(res.error.code, 'SHADOW_ROOT_UNSUPPORTED');
      assert.deepEqual(d.main.children, [d.a, d.b]);
    }
  });
});

function createGroupDom(withPredecessor = true) {
  const doc = {
    createElement(tag) {
      return makeElement(tag.toLowerCase(), doc);
    },
    createTextNode(text) {
      const n = {
        nodeType: 3,
        nodeValue: text,
        textContent: text,
        childNodes: [],
        parentNode: null,
        ownerDocument: doc,
        isConnected: false,
        get previousSibling() {
          if (!n.parentNode) return null;
          const idx = n.parentNode.childNodes.indexOf(n);
          return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
        },
        get nextSibling() {
          if (!n.parentNode) return null;
          const idx = n.parentNode.childNodes.indexOf(n);
          return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
        },
      };
      return n;
    },
    createComment(text) {
      const n = {
        nodeType: 8,
        nodeValue: text,
        childNodes: [],
        parentNode: null,
        ownerDocument: doc,
        isConnected: false,
        get previousSibling() {
          if (!n.parentNode) return null;
          const idx = n.parentNode.childNodes.indexOf(n);
          return idx > 0 ? n.parentNode.childNodes[idx - 1] : null;
        },
        get nextSibling() {
          if (!n.parentNode) return null;
          const idx = n.parentNode.childNodes.indexOf(n);
          return idx >= 0 && idx < n.parentNode.childNodes.length - 1 ? n.parentNode.childNodes[idx + 1] : null;
        },
      };
      return n;
    },
    documentElement: null,
  };
  const html = makeElement('html', doc);
  const body = makeElement('body', doc);
  const main = makeElement('main', doc);
  const p = makeElement('p', doc);
  const a = makeElement('article', doc);
  const b = makeElement('article', doc);
  const c = makeElement('article', doc);
  const d = makeElement('article', doc);
  doc.documentElement = html;
  html.appendChild(body);
  body.appendChild(main);
  if (withPredecessor) main.appendChild(p);
  main.appendChild(a);
  main.appendChild(b);
  main.appendChild(c);
  main.appendChild(d);
  syncConnected(html, true);
  return { doc, html, body, main, p, a, b, c, d };
}

function makeGroupBlueprint(withPredecessor = true, epoch = 1) {
  const children = withPredecessor ? ['e10', 'e3', 'e4', 'e5', 'e6'] : ['e3', 'e4', 'e5', 'e6'];
  const nodes = {
    e1: { t: 'body', c: ['e2'] },
    e2: { t: 'main', r: 'main', c: children },
    ...(withPredecessor ? { e10: { t: 'p' } } : {}),
    e3: { t: 'article' },
    e4: { t: 'article' },
    e5: { t: 'article' },
    e6: { t: 'article' },
  };
  return makeBlueprint(epoch, 'example.com', { nodes });
}

function makeGroupRegistry(dom, withPredecessor = true, epoch = 1) {
  return makeRegistry(epoch, {
    e1: dom.body,
    e2: dom.main,
    ...(withPredecessor ? { e10: dom.p } : {}),
    e3: dom.a,
    e4: dom.b,
    e5: dom.c,
    e6: dom.d,
  });
}

function makeGroupPlan(targets = ['e3', 'e4', 'e5'], extra = {}) {
  return {
    version: '2.0',
    intent: 'Group contiguous articles',
    operations: [
      {
        operationId: 'op1',
        op: 'group',
        containerId: 'c1',
        tag: 'section',
        role: 'region',
        targets,
        anchor: targets[0],
        placement: 'before',
        ...extra,
      },
    ],
  };
}

describe('structural-engine.js (V2.1.2 group execution & unified restoration)', () => {
  it('executes group with unified chronological journal, exact order, WeakRefs, string originalNextEntryId, and clean reverse undo', () => {
    assert.deepEqual(SUPPORTED_STRUCTURAL_OPS_V2_1_2, ['createContainer', 'group']);
    const dom = createGroupDom(true);
    const owned = new WeakSet();
    const res = applyStructuralPlan(
      makeGroupPlan(['e3', 'e4', 'e5'], { style: { padding: '8px' }, attrs: { 'aria-label': 'Group' } }),
      makeGroupBlueprint(true),
      { registry: makeGroupRegistry(dom, true), expectedEpoch: 1, expectedHost: 'example.com', rootElement: dom.html, document: dom.doc, ownedContainers: owned }
    );

    assert.equal(res.success, true, JSON.stringify(res));
    assert.equal(res.status, 'applied');
    assert.equal(res.createdCount, 1);
    assert.equal(res.movedCount, 3);
    assert.deepEqual(res.createdContainerIds, ['c1']);

    const w = dom.main.children[1];
    assert.equal(w.localName, 'section');
    assert.equal(w.getAttribute('role'), 'region');
    assert.equal(isOwnedContainer(w, owned), true);
    assert.deepEqual(dom.main.children, [dom.p, w, dom.d]);
    assert.deepEqual(w.children, [dom.a, dom.b, dom.c]);

    // Verify unified chronological journal shape.
    const j = res.undoRecord.journal;
    assert.equal(j.length, 4);
    assert.deepEqual(j.map((e) => e.kind), ['createContainer', 'move', 'move', 'move']);
    assert.equal(j[1].moveIndex, 0);
    assert.equal(j[1].originalPrevRef.deref(), dom.p);
    assert.equal(j[1].originalNextRef.deref(), dom.b);
    assert.equal(j[1].originalNextEntryId, j[2].operationId);
    assert.equal(j[2].originalNextEntryId, j[3].operationId);
    assert.equal(j[3].originalNextRef.deref(), dom.d);
    assert.equal(j[3].originalNextEntryId, null);
    assert.ok(j[1].targetRef instanceof WeakRef);
    assert.ok(j[1].containerRef instanceof WeakRef);
    assert.ok(j[1].originalParentRef instanceof WeakRef);
    assert.equal(typeof j[1].originalNextEntryId, 'string');

    // Clean undo restores exact original DOM regardless of inspection epoch.
    const undo = undoStructuralTransformation(res.undoRecord, { ownedContainers: owned });
    assert.equal(undo.success, true);
    assert.equal(undo.status, 'restored');
    assert.equal(undo.restoredCount, 4);
    assert.equal(undo.alreadyRestoredCount, 0);
    assert.equal(undo.undoRecord, null);
    assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.c, dom.d]);
    assert.equal(w.isConnected, false);
  });

  it('rejects intervening comments, non-whitespace text, disallowed computed display, duplicates, protected/owned descendants, and owned targets in preflight', () => {
    // Comment node between targets
    const d1 = createGroupDom(true);
    d1.main.insertBefore(d1.doc.createComment('intervening'), d1.b);
    const r1 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d1), expectedEpoch: 1, document: d1.doc, ownedContainers: new WeakSet(),
    });
    assert.equal(r1.success, false);
    assert.equal(r1.error.code, 'INTERVENING_COMMENT_NODE');
    assert.deepEqual(d1.main.children, [d1.p, d1.a, d1.b, d1.c, d1.d]);

    // Non-whitespace text node between targets
    const d2 = createGroupDom(true);
    d2.main.insertBefore(d2.doc.createTextNode('hello'), d2.c);
    const r2 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d2), expectedEpoch: 1, document: d2.doc, ownedContainers: new WeakSet(),
    });
    assert.equal(r2.success, false);
    assert.equal(r2.error.code, 'INTERVENING_TEXT_NODE');

    // Whitespace-only text node is permitted
    const d2b = createGroupDom(true);
    const ws = d2b.doc.createTextNode('  \n\t ');
    ws.isConnected = true;
    d2b.main.insertBefore(ws, d2b.b);
    const r2b = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d2b), expectedEpoch: 1, document: d2b.doc, ownedContainers: new WeakSet(),
    });
    assert.equal(r2b.success, true);

    // Disallowed computed display (flex / grid)
    const d3 = createGroupDom(true);
    d3.doc.defaultView = { getComputedStyle: () => ({ display: 'flex' }) };
    const r3 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d3), expectedEpoch: 1, document: d3.doc, ownedContainers: new WeakSet(),
    });
    assert.equal(r3.success, false);
    assert.equal(r3.error.code, 'DISALLOWED_PARENT_DISPLAY');

    // Protected descendant inside a target
    const d4 = createGroupDom(true);
    const iframe = makeElement('iframe', d4.doc);
    d4.b.appendChild(iframe);
    const r4 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d4), expectedEpoch: 1, document: d4.doc, ownedContainers: new WeakSet(),
    });
    assert.equal(r4.success, false);
    assert.equal(r4.error.code, 'PROTECTED_SUBTREE_TARGET');

    // Owned container as direct target
    const d5 = createGroupDom(true);
    const o5 = new WeakSet([d5.b]);
    const r5 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d5), expectedEpoch: 1, document: d5.doc, ownedContainers: o5,
    });
    assert.equal(r5.success, false);
    assert.equal(r5.error.code, 'NESTED_GROUPING_NOT_ALLOWED');

    // Owned container as descendant of target (MAX_ADDED_DEPTH = 1)
    const d6 = createGroupDom(true);
    const nestedOwned = makeElement('div', d6.doc);
    d6.b.appendChild(nestedOwned);
    const o6 = new WeakSet([nestedOwned]);
    const r6 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d6), expectedEpoch: 1, document: d6.doc, ownedContainers: o6,
    });
    assert.equal(r6.success, false);
    assert.equal(r6.error.code, 'MAX_ADDED_DEPTH_EXCEEDED');

    // Duplicate live target identity
    const d7 = createGroupDom(true);
    const dupReg = makeRegistry(1, { e1: d7.body, e2: d7.main, e10: d7.p, e3: d7.a, e4: d7.a, e5: d7.c, e6: d7.d });
    const r7 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: dupReg, expectedEpoch: 1, document: d7.doc, ownedContainers: new WeakSet(),
    });
    assert.equal(r7.success, false);
    assert.equal(r7.error.code, 'DUPLICATE_GROUP_TARGET');
  });

  it('recognizes B as already_restored idempotently when [P, W(A, C), B, D] and removes W cleanly', () => {
    const dom = createGroupDom(true);
    const owned = new WeakSet();
    const res = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(dom), expectedEpoch: 1, document: dom.doc, ownedContainers: owned,
    });
    const w = dom.main.children[1];

    // Website independently moves B directly between W and D: [P, W(A, C), B, D].
    dom.main.insertBefore(dom.b, dom.d);
    assert.deepEqual(dom.main.children, [dom.p, w, dom.b, dom.d]);
    assert.deepEqual(w.children, [dom.a, dom.c]);

    // Track that B is NOT moved during undo.
    let movedB = false;
    const origInsertBefore = dom.main.insertBefore.bind(dom.main);
    dom.main.insertBefore = (node, ref) => {
      if (node === dom.b) movedB = true;
      return origInsertBefore(node, ref);
    };

    const undo = undoStructuralTransformation(res.undoRecord, { ownedContainers: owned });
    assert.equal(undo.success, true);
    assert.equal(undo.status, 'restored');
    assert.equal(undo.alreadyRestoredCount, 1);
    assert.equal(movedB, false);
    assert.equal(undo.undoRecord, null);
    assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.c, dom.d]);

    const bOutcome = undo.results.find((r) => r.targetId === 'e4');
    assert.equal(bOutcome.classification, 'already_restored');
    assert.equal(bOutcome.mutated, false);
  });

  it('explicit regressions: rejects false already_restored & enforces Option 1 on [P, Z, W(A), B, C, D], [P, D, W(A), B, C], [Z, W(A), B, C, D], and [P, W(B), C, D]', () => {
    // Regression 1: [P, Z, W(A), B, C, D]
    const d1 = createGroupDom(true);
    const o1 = new WeakSet();
    const r1 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d1), expectedEpoch: 1, document: d1.doc, ownedContainers: o1,
    });
    const w1 = d1.main.children[1];
    const z1 = makeElement('div', d1.doc);
    d1.main.insertBefore(d1.b, d1.d);
    d1.main.insertBefore(z1, w1); // [P, Z, W(A, C), B, D]
    const u1 = undoStructuralTransformation(r1.undoRecord, { ownedContainers: o1 });
    assert.equal(u1.success, false);
    assert.equal(u1.status, 'partial');
    assert.equal(u1.alreadyRestoredCount, 0);
    assert.equal(u1.results.find((r) => r.targetId === 'e4').classification, 'moved_elsewhere');
    assert.equal(u1.results.find((r) => r.targetId === 'e3').classification, 'moved_elsewhere');
    assert.deepEqual(w1.children, [d1.a]);
    assert.deepEqual(d1.main.children, [d1.p, z1, w1, d1.b, d1.c, d1.d]);
    assert.ok(u1.undoRecord);

    // Regression 2: [P, D, W(A), B, C] (entire block relocated after D)
    const d2 = createGroupDom(true);
    const o2 = new WeakSet();
    const r2 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d2), expectedEpoch: 1, document: d2.doc, ownedContainers: o2,
    });
    const w2 = d2.main.children[1];
    d2.main.appendChild(w2);
    d2.main.appendChild(d2.b);
    d2.main.appendChild(d2.c); // [P, D, W(A), B, C]
    const u2 = undoStructuralTransformation(r2.undoRecord, { ownedContainers: o2 });
    assert.equal(u2.success, false);
    assert.equal(u2.alreadyRestoredCount, 0);
    assert.equal(u2.results.find((r) => r.targetId === 'e4').classification, 'moved_elsewhere');
    assert.equal(u2.results.find((r) => r.targetId === 'e3').classification, 'moved_elsewhere');
    assert.deepEqual(w2.children, [d2.a]);
    assert.deepEqual(d2.main.children, [d2.p, d2.d, w2, d2.b, d2.c]);

    // Regression 3: [Z, W(A), B, C, D] when A originally had no predecessor (originalPrevRef === null)
    const d3 = createGroupDom(false);
    const o3 = new WeakSet();
    const r3 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(false), {
      registry: makeGroupRegistry(d3, false), expectedEpoch: 1, document: d3.doc, ownedContainers: o3,
    });
    const w3 = d3.main.children[0];
    const z3 = makeElement('div', d3.doc);
    d3.main.insertBefore(d3.b, d3.d);
    d3.main.insertBefore(z3, w3); // [Z, W(A, C), B, D]
    const u3 = undoStructuralTransformation(r3.undoRecord, { ownedContainers: o3 });
    assert.equal(u3.success, false);
    assert.equal(u3.alreadyRestoredCount, 0);
    assert.equal(u3.results.find((r) => r.targetId === 'e4').classification, 'moved_elsewhere');
    assert.equal(u3.results.find((r) => r.targetId === 'e3').classification, 'moved_elsewhere');
    assert.deepEqual(w3.children, [d3.a]);
    assert.deepEqual(d3.main.children, [z3, w3, d3.b, d3.c, d3.d]);

    // Regression 4: [P, W(B), C, D] when A is no longer inside W (prefix proof fails)
    const d4 = createGroupDom(true);
    const o4 = new WeakSet();
    const r4 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d4), expectedEpoch: 1, document: d4.doc, ownedContainers: o4,
    });
    const w4 = d4.main.children[1];
    d4.a.remove();
    d4.main.insertBefore(d4.c, d4.d); // [P, W(B), C, D], A detached
    const u4 = undoStructuralTransformation(r4.undoRecord, { ownedContainers: o4 });
    assert.equal(u4.success, false);
    assert.equal(u4.alreadyRestoredCount, 0);
    assert.equal(u4.results.find((r) => r.targetId === 'e5').classification, 'moved_elsewhere');
    assert.equal(u4.results.find((r) => r.targetId === 'e4').classification, 'restored');
    assert.equal(u4.results.find((r) => r.targetId === 'e3').classification, 'detached_current');
    assert.deepEqual(w4.children, []);
    assert.deepEqual(d4.main.children, [d4.p, w4, d4.b, d4.c, d4.d]);
  });

  it('retains B/A/W conservatively when C is detached or GC\'d (no sibling substitution) and enforces containerRemoved semantics across all 5 site follow-ups', () => {
    // 1. Detached C with active W: never substitute D for C; B, A, W stay retained until C returns to W.
    const d0 = createGroupDom(true);
    const o0 = new WeakSet();
    const r0 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d0), expectedEpoch: 1, document: d0.doc, ownedContainers: o0,
    });
    const w0 = d0.main.children[1];
    d0.c.remove();
    const u0a = undoStructuralTransformation(r0.undoRecord, { ownedContainers: o0 });
    assert.equal(u0a.success, false);
    assert.equal(u0a.status, 'conflict');
    assert.equal(u0a.results.find((r) => r.targetId === 'e5').classification, 'detached_current');
    assert.equal(u0a.results.find((r) => r.targetId === 'e4').classification, 'moved_elsewhere');
    assert.equal(u0a.results.find((r) => r.targetId === 'e3').classification, 'moved_elsewhere');
    assert.deepEqual(w0.children, [d0.a, d0.b]);
    assert.deepEqual(d0.main.children, [d0.p, w0, d0.d]);
    assert.equal(u0a.movable, true);
    assert.equal(u0a.retryable, true);
    assert.equal(u0a.undoRecord.journal.length, 4);

    // Reinsert C into W -> retry restores exact original DOM cleanly.
    w0.appendChild(d0.c);
    const u0b = undoStructuralTransformation(u0a.undoRecord, { ownedContainers: o0 });
    assert.equal(u0b.success, true);
    assert.equal(u0b.status, 'restored');
    assert.equal(u0b.undoRecord, null);
    assert.deepEqual(d0.main.children, [d0.p, d0.a, d0.b, d0.c, d0.d]);
    assert.equal(w0.isConnected, false);

    // 2. Closed-container (`containerRemoved: true`) defense-in-depth across all 5 site follow-ups
    const setupClosedContainerRecord = () => {
      const dom = createGroupDom(true);
      const owned = new WeakSet();
      const res = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
        registry: makeGroupRegistry(dom), expectedEpoch: 1, document: dom.doc, ownedContainers: owned,
      });
      const w = dom.main.children[1];
      // Simulate closed-container state where A, B were previously restored and W removed while C stayed detached.
      dom.c.remove();
      dom.main.insertBefore(dom.b, dom.d);
      dom.main.insertBefore(dom.a, dom.b);
      w.remove();
      assert.deepEqual(dom.main.children, [dom.p, dom.a, dom.b, dom.d]);
      const moveC = { ...res.undoRecord.journal[3], containerRemoved: true };
      const residual = {
        ...res.undoRecord,
        movable: false,
        retryable: true,
        journal: [moveC],
      };
      return { dom, owned, w, residual };
    };

    // 2.1 Site reinserts C directly into original position -> retired as already_restored
    const s1 = setupClosedContainerRecord();
    s1.dom.main.insertBefore(s1.dom.c, s1.dom.d);
    const u1b = undoStructuralTransformation(s1.residual, { ownedContainers: s1.owned });
    assert.equal(u1b.success, true);
    assert.equal(u1b.status, 'restored');
    assert.equal(u1b.alreadyRestoredCount, 1);
    assert.equal(u1b.undoRecord, null);
    assert.deepEqual(s1.dom.main.children, [s1.dom.p, s1.dom.a, s1.dom.b, s1.dom.c, s1.dom.d]);

    // 2.2 Site inserts C into wrong slot in Parent -> untouched conflict
    const s2 = setupClosedContainerRecord();
    s2.dom.main.appendChild(s2.dom.c);
    const u2b = undoStructuralTransformation(s2.residual, { ownedContainers: s2.owned });
    assert.equal(u2b.success, false);
    assert.equal(u2b.results[0].classification, 'moved_elsewhere');
    assert.deepEqual(s2.dom.main.children, [s2.dom.p, s2.dom.a, s2.dom.b, s2.dom.d, s2.dom.c]);

    // 2.3 Site inserts C into another parent -> never steals
    const s3 = setupClosedContainerRecord();
    s3.dom.body.appendChild(s3.dom.c);
    const u3b = undoStructuralTransformation(s3.residual, { ownedContainers: s3.owned });
    assert.equal(u3b.success, false);
    assert.equal(u3b.results[0].classification, 'moved_elsewhere');
    assert.equal(s3.dom.c.parentNode, s3.dom.body);

    // 2.4 Site appends C to detached W -> never resurrects
    const s4 = setupClosedContainerRecord();
    s4.w.appendChild(s4.dom.c);
    const u4b = undoStructuralTransformation(s4.residual, { ownedContainers: s4.owned });
    assert.equal(u4b.success, false);
    assert.equal(u4b.results[0].classification, 'in_detached_container');
    assert.equal(s4.dom.c.parentNode, s4.w);
    assert.equal(s4.dom.c.isConnected, false);

    // 2.5 Site reinserts W(C) into Parent -> never moves C out or removes W
    const s5 = setupClosedContainerRecord();
    s5.w.appendChild(s5.dom.c);
    s5.dom.main.insertBefore(s5.w, s5.dom.d);
    const u5b = undoStructuralTransformation(s5.residual, { ownedContainers: s5.owned });
    assert.equal(u5b.success, false);
    assert.equal(u5b.results[0].classification, 'moved_elsewhere');
    assert.equal(u5b.results[0].error.code, 'CONTAINER_REINSERTED_EXTERNALLY');
    assert.equal(s5.dom.c.parentNode, s5.w);
    assert.equal(s5.w.parentNode, s5.dom.main);

    // 3. GC'd WeakRef for C never substitutes D for C; B, A, W remain conservatively retained.
    const gcDom = createGroupDom(true);
    const gcOwned = new WeakSet();
    const gcRes = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(gcDom), expectedEpoch: 1, document: gcDom.doc, ownedContainers: gcOwned,
    });
    const gcW = gcDom.main.children[1];
    gcDom.c.remove();
    // Simulate GC clearing WeakRef on move(C).targetRef & move(B).originalNextRef.
    gcRes.undoRecord.journal[3].targetRef = { deref: () => undefined };
    gcRes.undoRecord.journal[2].originalNextRef = { deref: () => undefined };
    const gcUndo = undoStructuralTransformation(gcRes.undoRecord, { ownedContainers: gcOwned });
    assert.equal(gcUndo.success, false);
    assert.equal(gcUndo.status, 'conflict');
    assert.equal(gcUndo.results.find((r) => r.targetId === 'e5').classification, 'unreachable_gc');
    assert.equal(gcUndo.results.find((r) => r.targetId === 'e4').classification, 'moved_elsewhere');
    assert.equal(gcUndo.results.find((r) => r.targetId === 'e3').classification, 'moved_elsewhere');
    assert.deepEqual(gcW.children, [gcDom.a, gcDom.b]);
    assert.deepEqual(gcDom.main.children, [gcDom.p, gcW, gcDom.d]);
    assert.ok(gcUndo.undoRecord);
    assert.equal(gcUndo.undoRecord.journal.length, 4);
  });

  it('whitespace regression: [A, ws1, B, ws2, C, D] with B detached never misplaces A after ws1 and restores exact DOM on retry', () => {
    const dom = createGroupDom(false);
    const ws1 = dom.doc.createTextNode('\n  ');
    const ws2 = dom.doc.createTextNode('\n  ');
    dom.main.insertBefore(ws1, dom.b);
    dom.main.insertBefore(ws2, dom.c);
    ws1.isConnected = true;
    ws2.isConnected = true;
    assert.deepEqual(dom.main.childNodes, [dom.a, ws1, dom.b, ws2, dom.c, dom.d]);

    const owned = new WeakSet();
    const res = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(false), {
      registry: makeGroupRegistry(dom, false), expectedEpoch: 1, document: dom.doc, ownedContainers: owned,
    });
    assert.equal(res.success, true);
    const w = dom.main.children[0];
    assert.deepEqual(w.children, [dom.a, dom.b, dom.c]);
    assert.deepEqual(dom.main.childNodes, [w, ws1, ws2, dom.d]);

    // Detach B externally.
    dom.b.remove();
    assert.deepEqual(w.children, [dom.a, dom.c]);

    // Attempt undo:
    // - C's origNext is D (live) -> restores before D.
    // - B is detached -> retained as detached_current.
    // - A's own origNext is ws1 (live, NOT skipped!) -> restores strictly BEFORE ws1 (never after ws1!).
    // - W is now empty, unmodified, and sits immediately before A -> removed cleanly; move(B) marked containerRemoved.
    const u1 = undoStructuralTransformation(res.undoRecord, { ownedContainers: owned });
    assert.equal(u1.success, false);
    assert.equal(u1.status, 'partial');
    assert.equal(u1.results.find((r) => r.targetId === 'e5').classification, 'restored');
    assert.equal(u1.results.find((r) => r.targetId === 'e4').classification, 'detached_current');
    assert.equal(u1.results.find((r) => r.targetId === 'e3').classification, 'restored');
    assert.deepEqual(dom.main.childNodes, [dom.a, ws1, ws2, dom.c, dom.d]);
    assert.equal(dom.main.childNodes[1], ws1);
    assert.equal(dom.main.childNodes[2], ws2);
    assert.equal(w.isConnected, false);
    assert.ok(u1.undoRecord);
    assert.equal(u1.undoRecord.journal.length, 1);
    assert.equal(u1.undoRecord.journal[0].targetId, 'e4');
    assert.equal(u1.undoRecord.journal[0].containerRemoved, true);
    assert.equal(u1.movable, false);
    assert.equal(u1.retryable, true);

    // Reinsert B into its exact original slot between ws1 and ws2 -> retry retires B as already_restored.
    dom.main.insertBefore(dom.b, ws2);
    const u2 = undoStructuralTransformation(u1.undoRecord, { ownedContainers: owned });
    assert.equal(u2.success, true);
    assert.equal(u2.status, 'restored');
    assert.equal(u2.alreadyRestoredCount, 1);
    assert.equal(u2.undoRecord, null);
    assert.deepEqual(dom.main.childNodes, [dom.a, ws1, dom.b, ws2, dom.c, dom.d]);
    assert.equal(dom.main.childNodes[1], ws1);
    assert.equal(dom.main.childNodes[3], ws2);
    assert.equal(w.isConnected, false);
    // Ensure A and C were not re-moved on retry.
    assert.equal(u2.results.some((r) => r.targetId === 'e3'), false);
    assert.equal(u2.results.some((r) => r.targetId === 'e5'), false);

    // Also verify no-whitespace [A, B, C, D] with B detached retains A and W (since A's origNext IS B).
    const d2 = createGroupDom(false);
    const o2 = new WeakSet();
    const r2 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(false), {
      registry: makeGroupRegistry(d2, false), expectedEpoch: 1, document: d2.doc, ownedContainers: o2,
    });
    const w2 = d2.main.children[0];
    d2.b.remove();
    const u2a = undoStructuralTransformation(r2.undoRecord, { ownedContainers: o2 });
    assert.equal(u2a.success, false);
    assert.equal(u2a.status, 'partial');
    assert.equal(u2a.results.find((r) => r.targetId === 'e5').classification, 'restored');
    assert.equal(u2a.results.find((r) => r.targetId === 'e4').classification, 'detached_current');
    assert.equal(u2a.results.find((r) => r.targetId === 'e3').classification, 'moved_elsewhere');
    assert.deepEqual(w2.children, [d2.a]);
    assert.deepEqual(d2.main.childNodes, [w2, d2.c, d2.d]);
    assert.equal(w2.isConnected, true);
    w2.appendChild(d2.b);
    const u2b = undoStructuralTransformation(u2a.undoRecord, { ownedContainers: o2 });
    assert.equal(u2b.success, true);
    assert.equal(u2b.undoRecord, null);
    assert.deepEqual(d2.main.childNodes, [d2.a, d2.b, d2.c, d2.d]);
    assert.equal(w2.isConnected, false);
  });

  it('preserves detached-then-reinserted C and displaced-then-returned D across retries, internal edits inside A, and site child X inside W', () => {
    // Displaced D + temporarily detached C -> both return -> retry completes cleanly with zero duplicates
    const d1 = createGroupDom(true);
    const o1 = new WeakSet();
    const r1 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d1), expectedEpoch: 1, document: d1.doc, ownedContainers: o1,
    });
    const w1 = d1.main.children[1];
    d1.c.remove();
    d1.body.appendChild(d1.d);
    const e1 = makeElement('footer', d1.doc);
    d1.main.appendChild(e1);
    const u1a = undoStructuralTransformation(r1.undoRecord, { ownedContainers: o1 });
    assert.equal(u1a.success, false);
    assert.equal(u1a.movable, true);
    assert.equal(u1a.undoRecord.journal.length, 4);
    assert.equal(u1a.undoRecord.journal[3].lastObservation.state, 'detached_current');

    // Site reinserts C into W and restores D immediately after W
    w1.appendChild(d1.c);
    d1.main.insertBefore(d1.d, e1);
    const u1b = undoStructuralTransformation(u1a.undoRecord, { ownedContainers: o1 });
    assert.equal(u1b.success, true);
    assert.equal(u1b.status, 'restored');
    assert.equal(u1b.undoRecord, null);
    assert.deepEqual(d1.main.children, [d1.p, d1.a, d1.b, d1.c, d1.d, e1]);

    // Internal edits inside A preserved without reading A's text/attrs
    const d2 = createGroupDom(true);
    const o2 = new WeakSet();
    const r2 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d2), expectedEpoch: 1, document: d2.doc, ownedContainers: o2,
    });
    const innerSpan = makeElement('span', d2.doc);
    d2.a.appendChild(innerSpan);
    d2.a.setAttribute('data-site-edited', 'yes');
    Object.defineProperty(d2.a, 'textContent', { get() { throw new Error('must not inspect target textContent'); } });
    const u2 = undoStructuralTransformation(r2.undoRecord, { ownedContainers: o2 });
    assert.equal(u2.success, true);
    assert.equal(d2.a.getAttribute('data-site-edited'), 'yes');
    assert.equal(d2.a.children[0], innerSpan);
    assert.deepEqual(d2.main.children, [d2.p, d2.a, d2.b, d2.c, d2.d]);

    // Website inserts X into W -> A, B, C restore, W retained with X, retry removes W after X removed
    const d3 = createGroupDom(true);
    const o3 = new WeakSet();
    const r3 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d3), expectedEpoch: 1, document: d3.doc, ownedContainers: o3,
    });
    const w3 = d3.main.children[1];
    const x3 = makeElement('span', d3.doc);
    w3.insertBefore(x3, d3.b); // W(A, X, B, C)
    const u3a = undoStructuralTransformation(r3.undoRecord, { ownedContainers: o3 });
    assert.equal(u3a.success, false);
    assert.equal(u3a.status, 'partial');
    assert.equal(u3a.restoredCount, 3);
    assert.equal(u3a.conflictCount, 1);
    assert.equal(u3a.movable, true);
    assert.equal(u3a.undoRecord.journal.length, 1);
    assert.equal(u3a.undoRecord.journal[0].kind, 'createContainer');
    assert.deepEqual(u3a.resolvedSummary.map((s) => s.targetId), ['e5', 'e4', 'e3']);
    assert.deepEqual(w3.children, [x3]);
    assert.deepEqual(d3.main.children, [d3.p, w3, d3.a, d3.b, d3.c, d3.d]);

    x3.remove();
    const u3b = undoStructuralTransformation(u3a.undoRecord, { ownedContainers: o3 });
    assert.equal(u3b.success, true);
    assert.equal(u3b.status, 'restored');
    assert.equal(u3b.restoredCount, 1); // only W executed (no duplicate restoration of A, B, C)
    assert.equal(u3b.undoRecord, null);
    assert.deepEqual(d3.main.children, [d3.p, d3.a, d3.b, d3.c, d3.d]);
  });

  it('handles partial/uncertain move throws and enforces ownership/MAX_ADDED_DEPTH across multiple transactions', () => {
    // Partial appendChild throw rolls back move + W cleanly
    const d1 = createGroupDom(true);
    const o1 = new WeakSet();
    let thrown = false;
    const patchWrapper = (origCreate) => (tag) => {
      const el = origCreate(tag);
      const origAppend = el.appendChild.bind(el);
      el.appendChild = (child) => {
        if (!thrown && child === d1.b) {
          thrown = true;
          origAppend(child);
          throw new Error('partial move boom');
        }
        return origAppend(child);
      };
      return el;
    };
    const origCreate1 = d1.doc.createElement.bind(d1.doc);
    d1.doc.createElement = patchWrapper(origCreate1);
    const r1 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d1), expectedEpoch: 1, document: d1.doc, ownedContainers: o1,
    });
    assert.equal(r1.success, false);
    assert.equal(r1.status, 'rolled-back');
    assert.equal(r1.results[0].error.code, 'MOVE_PARTIAL_FAILURE');
    assert.equal(r1.undoRecord, null);
    assert.deepEqual(d1.main.children, [d1.p, d1.a, d1.b, d1.c, d1.d]);

    // Unreadable appendChild throw retains uncertain move entry & refuses removal
    const d2 = createGroupDom(true);
    const o2 = new WeakSet();
    let uncEl = null;
    const origCreate2 = d2.doc.createElement.bind(d2.doc);
    d2.doc.createElement = (tag) => {
      const el = origCreate2(tag);
      const origAppend = el.appendChild.bind(el);
      el.appendChild = (child) => {
        if (child === d2.b) {
          uncEl = child;
          origAppend(child);
          Object.defineProperty(child, 'parentNode', { configurable: true, get() { throw new Error('unreadable'); } });
          throw new Error('uncertain move boom');
        }
        return origAppend(child);
      };
      return el;
    };
    const r2 = applyStructuralPlan(makeGroupPlan(), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d2), expectedEpoch: 1, document: d2.doc, ownedContainers: o2,
    });
    assert.equal(r2.success, false);
    assert.equal(r2.verification.status, 'unverifiable');
    assert.ok(r2.undoRecord);
    assert.equal(r2.undoRecord.journal.some((e) => e.kind === 'move' && e.uncertain === true), true);
    assert.ok(uncEl);
    const u2 = undoStructuralTransformation(r2.undoRecord, { ownedContainers: o2 });
    assert.equal(u2.success, false);
    assert.equal(u2.undoRecord.journal.some((e) => e.kind === 'move' && e.targetId === 'e4' && e.uncertain === true), true);
    assert.equal(u2.results.find((r) => r.targetId === 'e4').classification, 'unverifiable');
    assert.equal(u2.results.find((r) => r.targetId === 'e4').outcomeUnverified, true);

    // Multi-transaction MAX_ADDED_DEPTH = 1: second group inside first group's owned container is rejected
    const d3 = createGroupDom(true);
    const o3 = new WeakSet();
    const r3a = applyStructuralPlan(makeGroupPlan(['e3', 'e4']), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d3), expectedEpoch: 1, document: d3.doc, ownedContainers: o3,
    });
    assert.equal(r3a.success, true);
    const w3a = d3.main.children[1];
    const bp2 = makeGroupBlueprint(true, 2);
    bp2.nodes.e20 = { t: 'section', c: ['e3', 'e4'] };
    bp2.nodes.e2.c = ['e10', 'e20', 'e5', 'e6'];
    const reg2 = makeRegistry(2, { e1: d3.body, e2: d3.main, e10: d3.p, e20: w3a, e3: d3.a, e4: d3.b, e5: d3.c, e6: d3.d });
    const r3b = applyStructuralPlan(makeGroupPlan(['e3', 'e4']), bp2, {
      registry: reg2, expectedEpoch: 2, document: d3.doc, ownedContainers: o3,
    });
    assert.equal(r3b.success, false);
    assert.equal(r3b.error.code, 'MAX_ADDED_DEPTH_EXCEEDED');
  });
});

describe('structural-engine.js (P3.3b adapter & extracted executeMoveStep)', () => {
  it('keeps executeMoveStep module-private at top level and exposes frozen STRUCTURAL_TRANSACTION_ADAPTER', () => {
    assert.equal('executeMoveStep' in StructuralEngine, false);
    assert.equal('executeCreateContainerStep' in StructuralEngine, false);
    assert.equal('rollbackCreateContainerEntry' in StructuralEngine, false);
    assert.equal('rollbackMoveEntry' in StructuralEngine, false);
    assert.equal('unwindJournalReverse' in StructuralEngine, false);
    assert.equal(Object.isFrozen(STRUCTURAL_TRANSACTION_ADAPTER), true);
    assert.equal(typeof STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget, 'function');
    assert.equal(typeof STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep, 'function');
    assert.equal(typeof STRUCTURAL_TRANSACTION_ADAPTER.executeMoveStep, 'function');
    assert.equal(typeof STRUCTURAL_TRANSACTION_ADAPTER.unwindJournalReverse, 'function');
  });

  it('resolveTarget routes e targets solely to registry and c targets solely to runtimeContainers', () => {
    const d = createGroupDom(true);
    const w = d.doc.createElement('section');
    d.main.appendChild(w);
    syncConnected(d.html, true);

    let registryCalls = 0;
    const registry = {
      epoch: 1,
      resolve(id) {
        registryCalls++;
        if (id === 'e3') return d.a;
        return null;
      },
    };
    const runtimeContainers = new Map([['c1', w]]);

    const cRes = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget('c1', { registry, runtimeContainers });
    assert.equal(cRes.ok, true);
    assert.equal(cRes.targetKind, 'container');
    assert.equal(cRes.el, w);
    assert.equal(registryCalls, 0, 'c target must never query registry');

    const eRes = STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget('e3', { registry, runtimeContainers });
    assert.equal(eRes.ok, true);
    assert.equal(eRes.targetKind, 'site');
    assert.equal(eRes.el, d.a);
    assert.equal(registryCalls, 1);

    assert.equal(STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget('e99', { registry, runtimeContainers }).error.code, 'TARGET_NOT_FOUND');
    assert.equal(STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget('c99', { registry, runtimeContainers }).error.code, 'TARGET_NOT_FOUND');
    assert.equal(STRUCTURAL_TRANSACTION_ADAPTER.resolveTarget('.article', { registry, runtimeContainers }).error.code, 'INVALID_TARGET_ID');
  });

  it('executeMoveStep rejects precondition failure with zero DOM mutation and handles partial/uncertain/post-verify failures', () => {
    // 1. Precondition failure (unowned wrapper) -> zero appendChild calls
    const d1 = createGroupDom(true);
    const o1 = new WeakSet();
    const w1 = d1.doc.createElement('section');
    d1.main.insertBefore(w1, d1.a);
    syncConnected(d1.html, true);
    let appends1 = 0;
    const origAppend1 = w1.appendChild.bind(w1);
    w1.appendChild = (ch) => { appends1++; return origAppend1(ch); };

    const preFail = STRUCTURAL_TRANSACTION_ADAPTER.executeMoveStep({
      operationId: 'm1',
      groupOperationId: 'g1',
      groupOpName: 'group',
      containerId: 'c1',
      targetId: 'e3',
      moveIndex: 0,
      targetEl: d1.a,
      wrapper: w1,
      insertionParent: d1.main,
      origPrev: d1.p,
      origNext: d1.b,
      originalNextEntryId: null,
      tag: 'section',
      role: undefined,
      doc: d1.doc,
      ownedContainers: o1,
      groupMovedHere: 0,
      createMutated: true,
    });
    assert.equal(preFail.ok, false);
    assert.equal(preFail.mutated, false);
    assert.equal(preFail.uncertain, false);
    assert.equal(preFail.journalEntry, null);
    assert.equal(preFail.failureResult.error.code, 'PRECONDITION_CHANGED');
    assert.equal(appends1, 0);

    // 2. Post-move verification mismatch -> mutated:true, uncertain:true, journal + finding retained
    const d2 = createGroupDom(true);
    const o2 = new WeakSet();
    const createRes2 = STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep({
      operationId: 'c1-create',
      containerId: 'c1',
      opName: 'createContainer',
      tag: 'section',
      role: undefined,
      attrs: undefined,
      style: undefined,
      anchorEl: d2.a,
      insertionParent: d2.main,
      doc: d2.doc,
      ownedContainers: o2,
    });
    assert.equal(createRes2.ok, true);
    const w2 = createRes2.wrapper;
    const origAppend2 = w2.appendChild.bind(w2);
    w2.appendChild = (ch) => {
      origAppend2(ch);
      // Inject foreign sibling after moved target so postNext !== null
      origAppend2(d2.doc.createElement('span'));
    };
    const mismatch = STRUCTURAL_TRANSACTION_ADAPTER.executeMoveStep({
      operationId: 'm2',
      groupOperationId: 'g2',
      groupOpName: 'group',
      containerId: 'c1',
      targetId: 'e3',
      moveIndex: 0,
      targetEl: d2.a,
      wrapper: w2,
      insertionParent: d2.main,
      origPrev: d2.p,
      origNext: d2.b,
      originalNextEntryId: null,
      tag: 'section',
      role: undefined,
      doc: d2.doc,
      ownedContainers: o2,
      groupMovedHere: 0,
      createMutated: true,
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.mutated, true);
    assert.equal(mismatch.uncertain, true);
    assert.equal(mismatch.journalEntry.uncertain, true);
    assert.equal(mismatch.journalEntry.failureReason, 'POST_MOVE_POSITION_MISMATCH');
    assert.equal(mismatch.finding.code, 'RUNTIME_STRUCTURE_OUTCOME_UNVERIFIED');
    assert.equal(mismatch.failureResult.error.code, 'POST_MOVE_POSITION_MISMATCH');

    // 3. Successful createContainer + move through adapter unwinds cleanly via unwindJournalReverse
    const d3 = createGroupDom(true);
    const o3 = new WeakSet();
    const origPrev3 = d3.a.previousSibling;
    const origNext3 = d3.a.nextSibling;
    const cr3 = STRUCTURAL_TRANSACTION_ADAPTER.executeCreateContainerStep({
      operationId: 'c1-create',
      containerId: 'c1',
      opName: 'createContainer',
      tag: 'section',
      role: 'region',
      attrs: { 'aria-label': 'Group' },
      style: undefined,
      anchorEl: d3.a,
      insertionParent: d3.main,
      doc: d3.doc,
      ownedContainers: o3,
    });
    assert.equal(cr3.ok, true);
    const mv3 = STRUCTURAL_TRANSACTION_ADAPTER.executeMoveStep({
      operationId: 'm3',
      groupOperationId: 'g3',
      groupOpName: 'group',
      containerId: 'c1',
      targetId: 'e3',
      moveIndex: 0,
      targetEl: d3.a,
      wrapper: cr3.wrapper,
      insertionParent: d3.main,
      origPrev: origPrev3,
      origNext: origNext3,
      originalNextEntryId: null,
      tag: 'section',
      role: 'region',
      doc: d3.doc,
      ownedContainers: o3,
      groupMovedHere: 0,
      createMutated: true,
    });
    assert.equal(mv3.ok, true);
    assert.equal(mv3.mutated, true);
    assert.equal(mv3.uncertain, false);
    assert.equal(d3.a.parentNode, cr3.wrapper);

    const uw3 = STRUCTURAL_TRANSACTION_ADAPTER.unwindJournalReverse(
      [cr3.journalEntry, mv3.journalEntry],
      o3,
      'undo',
      d3.doc
    );
    assert.equal(uw3.restoredCount, 2);
    assert.equal(uw3.conflictCount, 0);
    assert.equal(uw3.failedCount, 0);
    assert.equal(uw3.retainedEntries.length, 0);
    assert.deepEqual(d3.main.children, [d3.p, d3.a, d3.b, d3.c, d3.d]);
  });

  it('applyStructuralPlan routes group moves through executeMoveStep and retains residual undo on mid-group foreign insertion', () => {
    const d = createGroupDom(true);
    const o = new WeakSet();
    const origCreate = d.doc.createElement.bind(d.doc);
    let bMoved = false;
    let foreign = null;
    d.doc.createElement = (tag) => {
      const el = origCreate(tag);
      const origAppend = el.appendChild.bind(el);
      el.appendChild = (ch) => {
        const out = origAppend(ch);
        if (ch === d.a && !bMoved) {
          bMoved = true;
          // Insert a foreign sibling before b so move(b)'s pre-move contiguity check fails
          foreign = d.doc.createElement('span');
          d.main.insertBefore(foreign, d.b);
        }
        return out;
      };
      return el;
    };
    const res = applyStructuralPlan(makeGroupPlan(['e3', 'e4']), makeGroupBlueprint(true), {
      registry: makeGroupRegistry(d),
      expectedEpoch: 1,
      document: d.doc,
      ownedContainers: o,
    });
    assert.equal(res.success, false);
    assert.equal(res.results[0].error.code, 'PRECONDITION_CHANGED');
    assert.equal(res.results[0].targetId, 'e4');
    assert.equal(d.b.parentNode, d.main);
    assert.ok(res.undoRecord, 'intervening foreign span forces conservative residual undo');
    assert.equal(res.undoRecord.journal.some((e) => e.kind === 'move' && e.targetId === 'e3'), true);

    // Once the foreign span is removed, retry restores a and removes W cleanly
    foreign.remove();
    const retry = undoStructuralTransformation(res.undoRecord, { ownedContainers: o, document: d.doc });
    assert.equal(retry.success, true);
    assert.equal(retry.undoRecord, null);
    assert.deepEqual(d.main.children, [d.p, d.a, d.b, d.c, d.d]);
  });
});
