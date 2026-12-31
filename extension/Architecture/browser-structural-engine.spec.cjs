const { test, expect } = require('playwright/test');
const path = require('node:path');
const esbuild = require('esbuild');

// Bundle directly in memory so content/*.bundle.js on disk are NEVER modified in V2.1.1.
let inMemoryBundles = null;
function getInMemoryBundles() {
  if (!inMemoryBundles) {
    const inspectorBuild = esbuild.buildSync({
      entryPoints: [path.resolve(__dirname, 'inspect.js')],
      bundle: true,
      format: 'iife',
      globalName: 'TransformerInspector',
      target: 'chrome120',
      write: false,
    });
    const structuralBuild = esbuild.buildSync({
      entryPoints: [path.resolve(__dirname, 'structural-engine.js')],
      bundle: true,
      format: 'iife',
      globalName: 'TransformerStructuralEngine',
      target: 'chrome120',
      write: false,
    });
    inMemoryBundles = {
      inspectorCode: inspectorBuild.outputFiles[0].text,
      structuralCode: structuralBuild.outputFiles[0].text,
    };
  }
  return inMemoryBundles;
}

const TEST_URL = 'https://structural-engine-test.example/';

async function setupPage(page, bodyHtml) {
  await page.route(TEST_URL, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body>${bodyHtml}</body></html>`,
    });
  });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto(TEST_URL);
  const { inspectorCode, structuralCode } = getInMemoryBundles();
  await page.addScriptTag({ content: inspectorCode });
  await page.addScriptTag({ content: structuralCode });
}

test('real Chromium: createContainer inserts before anchor, registers ownership, supports sibling container, and undoes after reinspection', async ({ page }) => {
  await setupPage(
    page,
    `
      <main id="main">
        <article id="a1">First</article>
        <article id="a2">Second</article>
      </main>
    `
  );

  const result = await page.evaluate(() => {
    const ownedContainers = new WeakSet();
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const findId = (tag, pred = () => true) => {
      for (const [id, n] of Object.entries(blueprint.nodes)) {
        if (n.t === tag && pred(n, id)) return id;
      }
      return null;
    };
    const a1Id = findId('article', (n) => n.tx === 'First');
    const main = document.getElementById('main');

    const plan = {
      version: '2.0',
      intent: 'Create two sibling containers before a1',
      operations: [
        {
          operationId: 'op1',
          op: 'createContainer',
          containerId: 'c1',
          tag: 'section',
          role: 'region',
          anchor: a1Id,
          placement: 'before',
          style: { display: 'grid', gap: '16px', padding: '12px' },
          attrs: { 'aria-label': 'Highlights', 'data-component': 'tx-highlights' },
        },
        {
          operationId: 'op2',
          op: 'createContainer',
          containerId: 'c2',
          tag: 'div',
          anchor: 'c1',
          placement: 'before',
        },
      ],
    };

    const report = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry,
      expectedEpoch: 1,
      expectedHost: location.hostname,
      rootElement: document.documentElement,
      document,
      ownedContainers,
    });

    const kids = Array.from(main.children);
    const c2El = kids[0];
    const c1El = kids[1];
    const afterCreate = {
      success: report.success,
      status: report.status,
      createdCount: report.createdCount,
      childTags: kids.map((el) => el.localName),
      childIds: kids.map((el) => el.id || null),
      c1Role: c1El.getAttribute('role'),
      c1Label: c1El.getAttribute('aria-label'),
      c1Display: getComputedStyle(c1El).display,
      c1Gap: getComputedStyle(c1El).gap,
      c1Owned: globalThis.TransformerStructuralEngine.isOwnedContainer(c1El, ownedContainers),
      c2Owned: globalThis.TransformerStructuralEngine.isOwnedContainer(c2El, ownedContainers),
      noDataMarker: !c1El.hasAttribute('data-transformer-id'),
    };

    // Simulate reinspection advancing epoch to 2 (creating a brand-new registry).
    const reinspect = globalThis.TransformerInspector.inspect({ epoch: 2 });
    const undo = globalThis.TransformerStructuralEngine.undoStructuralTransformation(report.undoRecord, {
      ownedContainers,
    });

    return {
      afterCreate,
      reinspectEpoch: reinspect.registry.epoch,
      undoSuccess: undo.success,
      undoStatus: undo.status,
      undoRestored: undo.restoredCount,
      finalChildIds: Array.from(main.children).map((el) => el.id),
    };
  });

  expect(result.afterCreate).toEqual({
    success: true,
    status: 'applied',
    createdCount: 2,
    childTags: ['div', 'section', 'article', 'article'],
    childIds: [null, null, 'a1', 'a2'],
    c1Role: 'region',
    c1Label: 'Highlights',
    c1Display: 'grid',
    c1Gap: '16px',
    c1Owned: true,
    c2Owned: true,
    noDataMarker: true,
  });
  expect(result.reinspectEpoch).toBe(2);
  expect(result.undoSuccess).toBe(true);
  expect(result.undoStatus).toBe('restored');
  expect(result.undoRestored).toBe(2);
  expect(result.finalChildIds).toEqual(['a1', 'a2']);
});

test('real Chromium: partial insertBefore throw rolls back cleanly, unreadable state retains uncertain entry, and external site edits conflict safely', async ({ page }) => {
  await setupPage(
    page,
    `<main id="main"><p id="p1">Body</p></main><div id="other"></div>`
  );

  const outcome = await page.evaluate(() => {
    const ownedContainers = new WeakSet();
    const main = document.getElementById('main');
    const other = document.getElementById('other');
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const p1Id = Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].t === 'p');
    const plan = {
      version: '2.0',
      intent: 'Test partial throw and external conflict',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: p1Id, placement: 'before' }],
    };

    // 1. Mutate then throw -> reread confirms insertion -> rolls back cleanly
    const origInsert = main.insertBefore.bind(main);
    let partialEl = null;
    main.insertBefore = (node, ref) => {
      partialEl = node;
      origInsert(node, ref);
      throw new Error('post-insert boom');
    };
    const partialRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, document, ownedContainers,
    });
    main.insertBefore = origInsert;

    // 2. Mutate then throw with unreadable parentNode -> uncertain retained, not removed
    let uncertainEl = null;
    main.insertBefore = (node, ref) => {
      uncertainEl = node;
      origInsert(node, ref);
      Object.defineProperty(node, 'parentNode', { configurable: true, get() { throw new Error('unreadable'); } });
      throw new Error('boom unreadable');
    };
    const uncRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, document, ownedContainers,
    });
    main.insertBefore = origInsert;
    // Restore descriptor so test can inspect main cleanly afterward.
    delete uncertainEl.parentNode;
    uncertainEl.remove();

    // 3. Site-created child inside container blocks undo
    const okRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, document, ownedContainers,
    });
    const created = main.children[0];
    const siteChild = document.createElement('span');
    siteChild.textContent = 'site node';
    created.appendChild(siteChild);
    const childConflict = globalThis.TransformerStructuralEngine.undoStructuralTransformation(okRes.undoRecord, { ownedContainers });
    siteChild.remove();

    // 4. External move to #other blocks undo without relocating
    other.appendChild(created);
    const moveConflict = globalThis.TransformerStructuralEngine.undoStructuralTransformation(okRes.undoRecord, { ownedContainers });

    return {
      partialStatus: partialRes.status,
      partialUndoRecord: partialRes.undoRecord,
      partialOwned: globalThis.TransformerStructuralEngine.isOwnedContainer(partialEl, ownedContainers),
      partialConnected: partialEl.isConnected,
      uncVerification: uncRes.verification.status,
      uncHasUndoRecord: Boolean(uncRes.undoRecord),
      uncOwned: globalThis.TransformerStructuralEngine.isOwnedContainer(uncertainEl, ownedContainers),
      childConflictCode: childConflict.results[0].error.code,
      moveConflictCode: moveConflict.results[0].error.code,
      movedStillInOther: created.parentNode === other,
    };
  });

  expect(outcome).toEqual({
    partialStatus: 'rolled-back',
    partialUndoRecord: null,
    partialOwned: true,
    partialConnected: false,
    uncVerification: 'unverifiable',
    uncHasUndoRecord: true,
    uncOwned: false,
    childConflictCode: 'UNDO_CONTAINER_NOT_EMPTY',
    moveConflictCode: 'UNDO_STRUCTURE_CONFLICT',
    movedStillInOther: true,
  });
});

test('real Chromium: foreign-document anchor and protected parent rejected with zero DOM mutation', async ({ page }) => {
  await setupPage(
    page,
    `<div id="editable" contenteditable="true"><p id="p1">Editable</p></div><main id="safe"><p id="p2">Safe</p></main>`
  );

  const outcome = await page.evaluate(() => {
    const ownedContainers = new WeakSet();
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const p2Id = Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].t === 'p');
    const innerEditable = document.getElementById('p1');

    // Simulate a live registry pointing p2Id inside a contenteditable parent (#editable)
    // to prove engine live preflight rejects protected ancestors independently of blueprint.
    const protRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(
      {
        version: '2.0',
        intent: 'Inside contenteditable',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: p2Id, placement: 'before' }],
      },
      blueprint,
      {
        registry: { epoch: 1, resolve: (id) => (id === p2Id ? innerEditable : registry.resolve(id)) },
        expectedEpoch: 1,
        document,
        ownedContainers,
      }
    );

    const otherDoc = document.implementation.createHTMLDocument('foreign');
    const foreignParent = otherDoc.createElement('main');
    const foreignAnchor = otherDoc.createElement('p');
    foreignParent.appendChild(foreignAnchor);
    otherDoc.body.appendChild(foreignParent);
    const foreignRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(
      {
        version: '2.0',
        intent: 'Foreign doc',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: p2Id, placement: 'before' }],
      },
      blueprint,
      {
        registry: { epoch: 1, resolve: () => foreignAnchor },
        expectedEpoch: 1,
        document,
        ownedContainers,
      }
    );

    return {
      protCode: protRes.error.code,
      foreignCode: foreignRes.error.code,
      editableChildCount: document.getElementById('editable').children.length,
      safeChildCount: document.getElementById('safe').children.length,
    };
  });

  expect(outcome.protCode === 'PROTECTED_TARGET' || outcome.protCode === 'PROTECTED_PARENT').toBe(true);
  expect(outcome.foreignCode).toBe('FOREIGN_DOCUMENT_ANCHOR');
  expect(outcome.editableChildCount).toBe(1);
  expect(outcome.safeChildCount).toBe(1);
});

test('real Chromium: ShadowRoot anchor is rejected with SHADOW_ROOT_UNSUPPORTED and zero DOM mutation', async ({ page }) => {
  await setupPage(page, `<div id="host"></div><main id="safe"><p id="p1">Light</p></main>`);

  const outcome = await page.evaluate(() => {
    const ownedContainers = new WeakSet();
    const host = document.getElementById('host');
    const sr = host.attachShadow({ mode: 'open' });
    const innerParent = document.createElement('div');
    const innerAnchor = document.createElement('p');
    innerAnchor.textContent = 'Shadow child';
    innerParent.appendChild(innerAnchor);
    sr.appendChild(innerParent);

    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const p1Id = Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].t === 'p' && blueprint.nodes[id].tx === 'Light');

    const res = globalThis.TransformerStructuralEngine.applyStructuralPlan(
      {
        version: '2.0',
        intent: 'Attempt ShadowRoot insertion',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: p1Id, placement: 'before' }],
      },
      blueprint,
      {
        registry: { epoch: 1, resolve: (id) => (id === p1Id ? innerAnchor : registry.resolve(id)) },
        expectedEpoch: 1,
        expectedHost: location.hostname,
        document,
        ownedContainers,
      }
    );

    return {
      success: res.success,
      code: res.error?.code,
      shadowChildCount: innerParent.children.length,
      lightChildCount: document.getElementById('safe').children.length,
    };
  });

  expect(outcome).toEqual({
    success: false,
    code: 'SHADOW_ROOT_UNSUPPORTED',
    shadowChildCount: 1,
    lightChildCount: 1,
  });
});

test('real Chromium: same-parent sibling reorder conflicts on undo and PROTECTED_PARENT rejects protected parent specifically', async ({ page }) => {
  await setupPage(page, `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`);

  const outcome = await page.evaluate(() => {
    const ownedContainers = new WeakSet();
    const main = document.getElementById('main');
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const a1Id = Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].tx === 'One');
    const plan = {
      version: '2.0',
      intent: 'Create before a1',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: a1Id, placement: 'before' }],
    };

    const ok = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers,
    });
    const created = main.children[0];
    // Move created to end inside the SAME parent [a1, a2, created].
    main.appendChild(created);
    const reorderConflict = globalThis.TransformerStructuralEngine.undoStructuralTransformation(ok.undoRecord, { ownedContainers });

    // Specifically verify PROTECTED_PARENT (anchor itself stays non-editable while parent becomes contenteditable).
    const mockParent = document.createElement('div');
    mockParent.setAttribute('contenteditable', 'true');
    const mockAnchor = document.createElement('p');
    Object.defineProperty(mockAnchor, 'isContentEditable', { get: () => false });
    mockParent.appendChild(mockAnchor);
    document.body.appendChild(mockParent);

    const protParentRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry: { epoch: 1, resolve: (id) => (id === a1Id ? mockAnchor : registry.resolve(id)) },
      expectedEpoch: 1,
      expectedHost: location.hostname,
      document,
      ownedContainers,
    });

    return {
      reorderStatus: reorderConflict.status,
      reorderCode: reorderConflict.results[0].error?.code,
      lastChildIsCreated: main.children[main.children.length - 1] === created,
      protParentCode: protParentRes.error?.code,
      mockParentChildren: mockParent.children.length,
    };
  });

  expect(outcome).toEqual({
    reorderStatus: 'conflict',
    reorderCode: 'UNDO_STRUCTURE_CONFLICT',
    lastChildIsCreated: true,
    protParentCode: 'PROTECTED_PARENT',
    mockParentChildren: 1,
  });
});

test('real Chromium: shadowed instance getRootNode cannot bypass native Node.prototype.getRootNode check', async ({ page }) => {
  await setupPage(page, `<div id="host"></div><main id="safe"><p id="p1">Light</p></main>`);

  const outcome = await page.evaluate(() => {
    const ownedContainers = new WeakSet();
    const host = document.getElementById('host');
    const sr = host.attachShadow({ mode: 'open' });
    const innerParent = document.createElement('div');
    const innerAnchor = document.createElement('p');
    innerParent.appendChild(innerAnchor);
    sr.appendChild(innerParent);

    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const p1Id = Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].t === 'p' && blueprint.nodes[id].tx === 'Light');
    const plan = {
      version: '2.0',
      intent: 'Attempt shadowed getRootNode bypass',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: p1Id, placement: 'before' }],
    };

    // Shadow instance getRootNode with null, non-function, and a function spoofing `document`.
    const results = [];
    for (const shadowVal of [null, 'not-a-fn', () => document]) {
      Object.defineProperty(innerAnchor, 'getRootNode', { configurable: true, writable: true, value: shadowVal });
      const res = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
        registry: { epoch: 1, resolve: (id) => (id === p1Id ? innerAnchor : registry.resolve(id)) },
        expectedEpoch: 1,
        expectedHost: location.hostname,
        document,
        ownedContainers,
      });
      results.push({ success: res.success, code: res.error?.code });
    }

    return {
      results,
      shadowChildCount: innerParent.children.length,
      lightChildCount: document.getElementById('safe').children.length,
    };
  });

  expect(outcome).toEqual({
    results: [
      { success: false, code: 'SHADOW_ROOT_UNSUPPORTED' },
      { success: false, code: 'SHADOW_ROOT_UNSUPPORTED' },
      { success: false, code: 'SHADOW_ROOT_UNSUPPORTED' },
    ],
    shadowChildCount: 1,
    lightChildCount: 1,
  });
});

test('real Chromium: V2.1.2 group executes cleanly, enforces computed display & intervening comment/text checks, preserves edits, and undoes after reinspection', async ({ page }) => {
  await setupPage(
    page,
    `
      <main id="main">
        <p id="p0">Lead</p>
        <article id="a1">Alpha</article>
        <article id="a2">Beta</article>
        <article id="a3">Gamma</article>
        <article id="a4">Delta</article>
      </main>
    `
  );

  const outcome = await page.evaluate(() => {
    const owned = new WeakSet();
    const main = document.getElementById('main');
    const a1 = document.getElementById('a1');
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const idOf = (txt) => Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].tx === txt);
    const plan = {
      version: '2.0',
      intent: 'Group Alpha..Gamma',
      operations: [{
        operationId: 'op1',
        op: 'group',
        containerId: 'c1',
        tag: 'section',
        role: 'region',
        targets: [idOf('Alpha'), idOf('Beta'), idOf('Gamma')],
        anchor: idOf('Alpha'),
        placement: 'before',
        style: { padding: '8px' },
      }],
    };

    // 1. Disallowed computed display (flex) rejects with zero DOM mutation
    main.style.display = 'flex';
    const flexRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: owned,
    });
    main.style.display = 'block';

    // 2. Intervening real Comment node rejects
    const comment = document.createComment('divider');
    main.insertBefore(comment, document.getElementById('a2'));
    const commentRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: owned,
    });
    comment.remove();

    // 3. Intervening non-whitespace Text node rejects
    const textNode = document.createTextNode('sep');
    main.insertBefore(textNode, document.getElementById('a3'));
    const textRes = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: owned,
    });
    textNode.remove();

    // 4. Valid group execution + internal site edit + reinspection + clean undo
    const ok = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: owned,
    });
    const w = main.children[1];
    a1.textContent = 'Alpha (edited by site)';
    a1.setAttribute('data-live', '1');
    const reinspect = globalThis.TransformerInspector.inspect({ epoch: 2 });
    const undo = globalThis.TransformerStructuralEngine.undoStructuralTransformation(ok.undoRecord, { ownedContainers: owned });

    return {
      flexCode: flexRes.error?.code,
      commentCode: commentRes.error?.code,
      textCode: textRes.error?.code,
      applySuccess: ok.success,
      movedCount: ok.movedCount,
      journalKinds: ok.undoRecord.journal.map((e) => e.kind),
      wOwned: globalThis.TransformerStructuralEngine.isOwnedContainer(w, owned),
      noDataMarker: !w.hasAttribute('data-transformer-id'),
      reinspectEpoch: reinspect.registry.epoch,
      undoSuccess: undo.success,
      undoRecordNull: undo.undoRecord === null,
      finalIds: Array.from(main.children).map((el) => el.id),
      a1Text: a1.textContent,
      a1Attr: a1.getAttribute('data-live'),
    };
  });

  expect(outcome).toEqual({
    flexCode: 'DISALLOWED_PARENT_DISPLAY',
    commentCode: 'INTERVENING_COMMENT_NODE',
    textCode: 'INTERVENING_TEXT_NODE',
    applySuccess: true,
    movedCount: 3,
    journalKinds: ['createContainer', 'move', 'move', 'move'],
    wOwned: true,
    noDataMarker: true,
    reinspectEpoch: 2,
    undoSuccess: true,
    undoRecordNull: true,
    finalIds: ['p0', 'a1', 'a2', 'a3', 'a4'],
    a1Text: 'Alpha (edited by site)',
    a1Attr: '1',
  });
});

test('real Chromium: V2.1.2 Option 1 blocks [P, Z, W(A), B, C, D], retains W with site child X until removed, and retries detached C as already_restored', async ({ page }) => {
  await setupPage(
    page,
    `<main id="main"><p id="p0">Lead</p><article id="a1">Alpha</article><article id="a2">Beta</article><article id="a3">Gamma</article><article id="a4">Delta</article></main>`
  );

  const outcome = await page.evaluate(() => {
    const main = document.getElementById('main');
    const a1 = document.getElementById('a1');
    const a2 = document.getElementById('a2');
    const a3 = document.getElementById('a3');
    const a4 = document.getElementById('a4');
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const idOf = (txt) => Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].tx === txt);
    const makePlan = () => ({
      version: '2.0',
      intent: 'Group Alpha..Gamma',
      operations: [{
        operationId: 'op1',
        op: 'group',
        containerId: 'c1',
        tag: 'div',
        targets: [idOf('Alpha'), idOf('Beta'), idOf('Gamma')],
        anchor: idOf('Alpha'),
        placement: 'before',
      }],
    });

    // 1. [P, Z, W(A), B, C, D] regression
    const o1 = new WeakSet();
    const r1 = globalThis.TransformerStructuralEngine.applyStructuralPlan(makePlan(), blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: o1,
    });
    const w1 = main.children[1];
    const z = document.createElement('div');
    z.id = 'z';
    main.insertBefore(a2, a4);
    main.insertBefore(z, w1);
    const u1 = globalThis.TransformerStructuralEngine.undoStructuralTransformation(r1.undoRecord, { ownedContainers: o1 });
    const reg1Result = {
      success: u1.success,
      alreadyRestoredCount: u1.alreadyRestoredCount,
      wStillHoldsA1: w1.children.length === 1 && w1.children[0].id === 'a1',
      bClass: u1.results.find((r) => r.targetId === idOf('Beta')).classification,
      aClass: u1.results.find((r) => r.targetId === idOf('Alpha')).classification,
    };
    // Restore exact original DOM before sub-test 2 (keep a1, a2, a3, a4 intact).
    z.remove();
    main.insertBefore(a1, a2);
    w1.remove();

    // 2. Site child X inside W retains W; retry removes W after X removed
    const o2 = new WeakSet();
    const r2 = globalThis.TransformerStructuralEngine.applyStructuralPlan(makePlan(), blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: o2,
    });
    const w2 = main.children[1];
    const x = document.createElement('span');
    x.id = 'site-x';
    w2.insertBefore(x, a2);
    const u2a = globalThis.TransformerStructuralEngine.undoStructuralTransformation(r2.undoRecord, { ownedContainers: o2 });
    const xRetained = w2.children.length === 1 && w2.children[0] === x;
    x.remove();
    const u2b = globalThis.TransformerStructuralEngine.undoStructuralTransformation(u2a.undoRecord, { ownedContainers: o2 });

    // 3. Detached C -> conservatively retain B, A, W (no sibling substitution) -> C returns to W -> retry restores all
    const o3 = new WeakSet();
    const r3 = globalThis.TransformerStructuralEngine.applyStructuralPlan(makePlan(), blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: o3,
    });
    const w3 = main.children[1];
    a3.remove();
    const u3a = globalThis.TransformerStructuralEngine.undoStructuralTransformation(r3.undoRecord, { ownedContainers: o3 });
    const w3RetainedWithAB = w3.isConnected && w3.children.length === 2;
    w3.appendChild(a3);
    const u3b = globalThis.TransformerStructuralEngine.undoStructuralTransformation(u3a.undoRecord, { ownedContainers: o3 });

    return {
      reg1Result,
      r2Success: r2.success,
      u2aStatus: u2a.status,
      xRetained,
      u2bSuccess: u2b.success,
      u2bNullRecord: u2b.undoRecord === null,
      u3aStatus: u3a.status,
      u3aMovable: u3a.movable,
      w3RetainedWithAB,
      u3bSuccess: u3b.success,
      u3bNullRecord: u3b.undoRecord === null,
      finalIds: Array.from(main.children).map((el) => el.id),
    };
  });

  expect(outcome).toEqual({
    reg1Result: {
      success: false,
      alreadyRestoredCount: 0,
      wStillHoldsA1: true,
      bClass: 'moved_elsewhere',
      aClass: 'moved_elsewhere',
    },
    r2Success: true,
    u2aStatus: 'partial',
    xRetained: true,
    u2bSuccess: true,
    u2bNullRecord: true,
    u3aStatus: 'conflict',
    u3aMovable: true,
    w3RetainedWithAB: true,
    u3bSuccess: true,
    u3bNullRecord: true,
    finalIds: ['p0', 'a1', 'a2', 'a3', 'a4'],
  });
});

test('real Chromium: whitespace regression [A, ws1, B, ws2, C, D] with B detached preserves exact whitespace nodes across partial undo and retry', async ({ page }) => {
  await setupPage(
    page,
    `<main id="main"><article id="a1">A</article>\n  <article id="a2">B</article>\n  <article id="a3">C</article><article id="a4">D</article></main>`
  );

  const outcome = await page.evaluate(() => {
    const owned = new WeakSet();
    const main = document.getElementById('main');
    const a1 = document.getElementById('a1');
    const a2 = document.getElementById('a2');
    const a3 = document.getElementById('a3');
    const a4 = document.getElementById('a4');
    const ws1 = main.childNodes[1];
    const ws2 = main.childNodes[3];
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const idOf = (txt) => Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].tx === txt);
    const plan = {
      version: '2.0',
      intent: 'Group A..C with whitespace nodes',
      operations: [{
        operationId: 'op1',
        op: 'group',
        containerId: 'c1',
        tag: 'div',
        targets: [idOf('A'), idOf('B'), idOf('C')],
        anchor: idOf('A'),
        placement: 'before',
      }],
    };

    const res = globalThis.TransformerStructuralEngine.applyStructuralPlan(plan, blueprint, {
      registry, expectedEpoch: 1, expectedHost: location.hostname, document, ownedContainers: owned,
    });
    const w = main.children[0];
    a2.remove();
    const u1 = globalThis.TransformerStructuralEngine.undoStructuralTransformation(res.undoRecord, { ownedContainers: owned });
    // A's own origNext is ws1 (live), C's is a4 (live) -> A restores strictly BEFORE ws1, C before a4, W removed cleanly,
    // B stays retained with containerRemoved: true.
    const midOrderOk =
      main.childNodes.length === 5 &&
      main.childNodes[0] === a1 &&
      main.childNodes[1] === ws1 &&
      main.childNodes[2] === ws2 &&
      main.childNodes[3] === a3 &&
      main.childNodes[4] === a4 &&
      !w.isConnected &&
      u1.undoRecord.journal.length === 1 &&
      u1.undoRecord.journal[0].containerRemoved === true;

    // Reinsert B into its exact original slot between ws1 and ws2 -> retry retires B as already_restored.
    main.insertBefore(a2, ws2);
    const u2 = globalThis.TransformerStructuralEngine.undoStructuralTransformation(u1.undoRecord, { ownedContainers: owned });
    const finalOrderOk =
      main.childNodes.length === 6 &&
      main.childNodes[0] === a1 &&
      main.childNodes[1] === ws1 &&
      main.childNodes[2] === a2 &&
      main.childNodes[3] === ws2 &&
      main.childNodes[4] === a3 &&
      main.childNodes[5] === a4 &&
      !w.isConnected;

    return {
      applyOk: res.success,
      u1Status: u1.status,
      midOrderOk,
      u2Success: u2.success,
      u2AlreadyRestored: u2.alreadyRestoredCount,
      u2NullRecord: u2.undoRecord === null,
      cNotRepeated: !u2.results.some((r) => r.targetId === idOf('C')),
      aNotRepeated: !u2.results.some((r) => r.targetId === idOf('A')),
      finalOrderOk,
    };
  });

  expect(outcome).toEqual({
    applyOk: true,
    u1Status: 'partial',
    midOrderOk: true,
    u2Success: true,
    u2AlreadyRestored: 1,
    u2NullRecord: true,
    cNotRepeated: true,
    aNotRepeated: true,
    finalOrderOk: true,
  });
});
