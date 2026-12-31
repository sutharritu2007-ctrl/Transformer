const { test, expect } = require('playwright/test');
const path = require('node:path');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const structuralBundlePath = path.resolve(__dirname, '../content/structural-engine.bundle.js');
const mixedBundlePath = path.resolve(__dirname, '../content/mixed-engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');
const TEST_URL = 'https://hostile-dom-preservation.example/';

async function setupRuntimePage(page, bodyHtml, styleCss = '') {
  await page.route(TEST_URL, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>${styleCss}</style></head><body>${bodyHtml}</body></html>`,
    });
  });

  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto(TEST_URL);

  await page.addScriptTag({
    content: `
      (() => {
        const listeners = [];
        window.__testListeners = listeners;
        window.chrome = {
          runtime: {
            onMessage: {
              addListener(fn) { listeners.push(fn); },
              removeListener(fn) {
                const idx = listeners.indexOf(fn);
                if (idx >= 0) listeners.splice(idx, 1);
              },
            },
          },
        };
        window.__sendContentMessage = (message) => {
          return new Promise((resolve, reject) => {
            let responded = false;
            const sendResponse = (resp) => {
              if (responded) return;
              responded = true;
              try {
                // Enforce strict JSON-serializability matching Chrome extension messaging.
                resolve(JSON.parse(JSON.stringify(resp)));
              } catch (err) {
                reject(err);
              }
            };
            for (const listener of listeners) {
              listener(message, { id: 'test-popup' }, sendResponse);
            }
          });
        };
      })();
    `,
  });

  // Load all 5 scripts in exact manifest.json / CONTENT_SCRIPT_FILES order.
  await page.addScriptTag({ path: inspectorBundlePath });
  await page.addScriptTag({ path: engineBundlePath });
  await page.addScriptTag({ path: structuralBundlePath });
  await page.addScriptTag({ path: mixedBundlePath });
  await page.addScriptTag({ path: contentScriptPath });
}

function findIdByText(blueprint, text) {
  return Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].tx === text);
}

function collectForbiddenKeys(value, forbidden = new Set(['undoRecord', 'journal', 'ownedContainers', 'runtimeContainers'])) {
  const found = [];
  const seen = new Set();
  const walk = (node, p) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${p}[${i}]`));
      return;
    }
    for (const key of Object.keys(node)) {
      const nextPath = p ? `${p}.${key}` : key;
      if (forbidden.has(key)) found.push(nextPath);
      walk(node[key], nextPath);
    }
  };
  walk(value, '');
  return found;
}

function countResidualEntries(applyResults, resolvedSummary) {
  return applyResults.length - resolvedSummary.length;
}

async function inspectAndApply(page, plan) {
  const inspectRes = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(inspectRes.success).toBe(true);
  const applyRes = await page.evaluate(
    ({ plan: p, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: { expectedEpoch: epoch, expectedHost: host, plan: p },
    }),
    { plan, epoch: inspectRes.data.meta.epoch, host: inspectRes.data.meta.host }
  );
  expect(collectForbiddenKeys(applyRes)).toEqual([]);
  return { inspectRes, applyRes };
}

test('H1: rerender replacement leaves cloned node untouched while restoring sibling and global state', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="card1" class="card">Card One</article><article id="card2" class="card">Card Two</article></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(ins.success).toBe(true);
  const card1Id = findIdByText(ins.data, 'Card One');
  const card2Id = findIdByText(ins.data, 'Card Two');

  const applyRes = await page.evaluate(
    ({ card1Id, card2Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H1 group cards and decorate card1',
          global: { cssVariables: { '--tx-h1': 'rgb(10, 20, 30)' } },
          operations: [
            { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [card1Id, card2Id], anchor: card1Id, placement: 'before' },
            { operationId: 'op2', op: 'style', targetId: card1Id, set: { color: 'rgb(180, 0, 0)' } },
            { operationId: 'op3', op: 'addClass', targetId: card1Id, class: 'tx-hl' },
            { operationId: 'op4', op: 'setAttr', targetId: card1Id, attrs: { 'data-component': 'featured' } },
          ],
        },
      },
    }),
    { card1Id, card2Id, epoch: ins.data.meta.epoch, host: ins.data.meta.host }
  );

  expect(applyRes.success).toBe(true);
  expect(applyRes.undoDepth).toBe(1);
  expect(collectForbiddenKeys(applyRes)).toEqual([]);

  // Hostile mutation: simulate SPA rerender replacing card1 inside wrapper with a fresh clone sharing id="card1".
  await page.evaluate(() => {
    const origCard1 = document.getElementById('card1');
    const origCard2 = document.getElementById('card2');
    const wrapper = document.getElementById('main').children[0];
    const clone = document.createElement('article');
    clone.id = 'card1';
    clone.className = 'card rerendered';
    clone.setAttribute('data-rerender', 'v2');
    clone.textContent = 'Card One Rerendered';
    origCard1.replaceWith(clone);
    window.__origCard1 = origCard1;
    window.__origCard2 = origCard2;
    window.__wrapper = wrapper;
    window.__clone = clone;
  });

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(false);
  expect(undoRes.status).toBe('partial');
  expect(undoRes.undoDepth).toBe(1);
  expect(undoRes.topUndoVersion).toBe(3);
  expect(undoRes.topUndoRetryable).toBe(true);
  expect(undoRes.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(undoRes)).toEqual([]);

  const results = undoRes.report.results;
  const byKindAndOp = (kind, opId) => results.find((r) => r.kind === kind && r.operationId === opId);

  expect(byKindAndOp('visualAttr', 'op4')).toMatchObject({ status: 'failed', mutated: false, error: { code: 'TARGET_DISCONNECTED' } });
  expect(byKindAndOp('visualClass', 'op3')).toMatchObject({ status: 'failed', mutated: false, error: { code: 'TARGET_DISCONNECTED' } });
  expect(byKindAndOp('visualStyleProp', 'op2')).toMatchObject({ status: 'failed', mutated: false, error: { code: 'TARGET_DISCONNECTED' } });
  expect(results.find((r) => r.kind === 'move' && r.targetId === card2Id)).toMatchObject({
    status: 'restored',
    classification: 'restored',
  });
  expect(results.find((r) => r.kind === 'move' && r.targetId === card1Id)).toMatchObject({
    status: 'conflict',
    classification: 'detached_current',
    error: { code: 'TARGET_DETACHED' },
  });
  expect(byKindAndOp('createContainer', 'op1:create')).toMatchObject({
    status: 'conflict',
    error: { code: 'UNDO_STRUCTURE_CONFLICT' },
  });
  expect(results.find((r) => r.kind === 'globalVar')).toMatchObject({ status: 'restored' });

  const resolvedKinds = undoRes.report.resolvedSummary.map((s) => s.kind);
  expect(resolvedKinds).toContain('move');
  expect(resolvedKinds).toContain('globalVar');
  expect(undoRes.report.resolvedSummary.length).toBe(2);

  const domAfter = await page.evaluate(() => {
    const main = document.getElementById('main');
    const wrapper = window.__wrapper;
    const clone = window.__clone;
    return {
      mainChildren: Array.from(main.children),
      isFirstWrapper: main.children[0] === wrapper,
      isSecondOrigCard2: main.children[1] === window.__origCard2,
      wrapperChildCount: wrapper.children.length,
      wrapperFirstIsClone: wrapper.children[0] === clone,
      origCard1Connected: window.__origCard1.isConnected,
      cloneText: clone.textContent,
      cloneClass: clone.className,
      cloneColor: clone.style.color,
      cloneDataComponent: clone.getAttribute('data-component'),
      cloneRerenderAttr: clone.getAttribute('data-rerender'),
      cssVar: document.documentElement.style.getPropertyValue('--tx-h1'),
    };
  });

  expect(domAfter.mainChildren).toHaveLength(2);
  expect(domAfter.isFirstWrapper).toBe(true);
  expect(domAfter.isSecondOrigCard2).toBe(true);
  expect(domAfter.wrapperChildCount).toBe(1);
  expect(domAfter.wrapperFirstIsClone).toBe(true);
  expect(domAfter.origCard1Connected).toBe(false);
  expect(domAfter.cloneText).toBe('Card One Rerendered');
  expect(domAfter.cloneClass).toBe('card rerendered');
  expect(domAfter.cloneColor).toBe('');
  expect(domAfter.cloneDataComponent).toBeNull();
  expect(domAfter.cloneRerenderAttr).toBe('v2');
  expect(domAfter.cssVar).toBe('');
});

test('H2: external style mutation enforces atomic shorthand/longhand refusal while restoring unrelated styles and supports retry', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p1" style="margin-top: 4px; margin-right: 6px; margin-bottom: 8px; margin-left: 10px;">Para 1</p><p id="p2">Para 2</p></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const p1Id = findIdByText(ins.data, 'Para 1');
  const p2Id = findIdByText(ins.data, 'Para 2');

  const applyRes = await page.evaluate(
    ({ p1Id, p2Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H2 shorthand margin + independent styles',
          operations: [
            { operationId: 'op1', op: 'style', targetId: p1Id, set: { margin: '12px', color: 'rgb(200, 0, 0)' } },
            { operationId: 'op2', op: 'style', targetId: p2Id, set: { paddingLeft: '14px' } },
          ],
        },
      },
    }),
    { p1Id, p2Id, epoch: ins.data.meta.epoch, host: ins.data.meta.host }
  );
  expect(applyRes.success).toBe(true);
  expect(applyRes.undoDepth).toBe(1);

  // Hostile mutation: modify a single longhand inside the margin shorthand bundle.
  await page.evaluate(() => {
    document.getElementById('p1').style.marginLeft = '22px';
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(u1.status).toBe('partial');
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoVersion).toBe(3);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  const bundleRes = u1.report.results.find((r) => r.kind === 'visualStyleBundle' && r.operationId === 'op1');
  expect(bundleRes).toMatchObject({ status: 'conflict', mutated: false, error: { code: 'UNDO_STYLE_CONFLICT' } });
  expect(u1.report.results.find((r) => r.kind === 'visualStyleProp' && r.operationId === 'op1')).toMatchObject({ status: 'restored' });
  expect(u1.report.results.find((r) => r.kind === 'visualStyleProp' && r.operationId === 'op2')).toMatchObject({ status: 'restored' });
  expect(u1.report.resolvedSummary).toHaveLength(2);

  // Atomic guarantee: NONE of p1's margin longhands were reverted during conflict.
  const midDom = await page.evaluate(() => {
    const p1 = document.getElementById('p1');
    const p2 = document.getElementById('p2');
    return {
      mt: p1.style.marginTop,
      mr: p1.style.marginRight,
      mb: p1.style.marginBottom,
      ml: p1.style.marginLeft,
      color: p1.style.color,
      p2PadLeft: p2.style.paddingLeft,
    };
  });
  expect(midDom).toEqual({
    mt: '12px',
    mr: '12px',
    mb: '12px',
    ml: '22px',
    color: '',
    p2PadLeft: '',
  });

  // Restore margin-left to Transformer's applied value -> retry succeeds cleanly.
  await page.evaluate(() => {
    document.getElementById('p1').style.marginLeft = '12px';
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.topUndoVersion).toBeNull();
  expect(u2.report.hasResidualUndoRecord).toBe(false);
  expect(u2.report.resolvedSummary).toHaveLength(3);
  expect(u2.report.resolvedSummary[2].kind).toBe('visualStyleBundle');

  const finalDom = await page.evaluate(() => {
    const p1 = document.getElementById('p1');
    return {
      mt: p1.style.marginTop,
      mr: p1.style.marginRight,
      mb: p1.style.marginBottom,
      ml: p1.style.marginLeft,
    };
  });
  expect(finalDom).toEqual({ mt: '4px', mr: '6px', mb: '8px', ml: '10px' });
});

test('H3: external class removal and re-addition preserve site mutations while restoring unrelated classes and retrying safely', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p1" class="keep-me remove-me">P1</p><p id="p2">P2</p></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const p1Id = findIdByText(ins.data, 'P1');
  const p2Id = findIdByText(ins.data, 'P2');

  const applyRes = await page.evaluate(
    ({ p1Id, p2Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H3 add and remove classes',
          operations: [
            { operationId: 'op1', op: 'addClass', targetId: p1Id, class: 'tx-added' },
            { operationId: 'op2', op: 'removeClass', targetId: p1Id, class: 'remove-me' },
            { operationId: 'op3', op: 'addClass', targetId: p2Id, class: 'tx-clean' },
          ],
        },
      },
    }),
    { p1Id, p2Id, epoch: ins.data.meta.epoch, host: ins.data.meta.host }
  );
  expect(applyRes.success).toBe(true);

  // Hostile mutation: remove tx-added, re-add remove-me, and add site-extra on p1.
  await page.evaluate(() => {
    const p1 = document.getElementById('p1');
    p1.classList.remove('tx-added');
    p1.classList.add('remove-me', 'site-extra');
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(u1.status).toBe('partial');
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  expect(u1.report.results.find((r) => r.operationId === 'op1')).toMatchObject({ status: 'conflict', mutated: false, error: { code: 'UNDO_CLASS_CONFLICT' } });
  expect(u1.report.results.find((r) => r.operationId === 'op2')).toMatchObject({ status: 'conflict', mutated: false, error: { code: 'UNDO_CLASS_CONFLICT' } });
  expect(u1.report.results.find((r) => r.operationId === 'op3')).toMatchObject({ status: 'restored' });

  const midDom = await page.evaluate(() => ({
    p1Classes: Array.from(document.getElementById('p1').classList).sort(),
    p2HasClassAttr: document.getElementById('p2').hasAttribute('class'),
  }));
  expect(midDom).toEqual({
    p1Classes: ['keep-me', 'remove-me', 'site-extra'],
    p2HasClassAttr: false,
  });

  // Restore only Transformer's tracked class tokens; keep unrelated site-extra.
  await page.evaluate(() => {
    const p1 = document.getElementById('p1');
    p1.classList.add('tx-added');
    p1.classList.remove('remove-me');
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.report.hasResidualUndoRecord).toBe(false);

  const finalClasses = await page.evaluate(() => Array.from(document.getElementById('p1').classList).sort());
  expect(finalClasses).toEqual(['keep-me', 'remove-me', 'site-extra']);
});

test('H4: grouped child moved to another parent allows safe partial undo (C restored) and completes cleanly on retry', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0">Pre</p><article id="a1">A</article><article id="a2">B</article><article id="a3">C</article><p id="after">D</p></main><aside id="elsewhere"></aside>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(ins.data, 'A');
  const a2Id = findIdByText(ins.data, 'B');
  const a3Id = findIdByText(ins.data, 'C');

  const { applyRes } = await inspectAndApply(page, {
    version: '2.0',
    intent: 'H4 group A, B, C',
    operations: [
      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id, a3Id], anchor: a1Id, placement: 'before' },
    ],
  });
  expect(applyRes.success).toBe(true);

  await page.evaluate(() => {
    window.__a1 = document.getElementById('a1');
    window.__a2 = document.getElementById('a2');
    window.__a3 = document.getElementById('a3');
    window.__after = document.getElementById('after');
    window.__wrapper = document.getElementById('main').children[1];
    document.getElementById('elsewhere').appendChild(window.__a2);
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(u1.status).toBe('partial');
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoMovable).toBe(true);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  expect(u1.report.results.find((r) => r.kind === 'move' && r.targetId === a3Id)).toMatchObject({ status: 'restored', classification: 'restored' });
  expect(u1.report.results.find((r) => r.kind === 'move' && r.targetId === a2Id)).toMatchObject({ status: 'conflict', classification: 'moved_elsewhere', error: { code: 'UNDO_MOVE_CONFLICT' } });
  expect(u1.report.results.find((r) => r.kind === 'move' && r.targetId === a1Id)).toMatchObject({ status: 'conflict', classification: 'moved_elsewhere', error: { code: 'UNDO_MOVE_CONFLICT' } });
  expect(u1.report.results.find((r) => r.kind === 'createContainer')).toMatchObject({ status: 'conflict', error: { code: 'UNDO_STRUCTURE_CONFLICT' } });
  expect(countResidualEntries(u1.report.results, u1.report.resolvedSummary)).toBe(3);

  const midDom = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id || el.localName),
    wrapperChildren: Array.from(window.__wrapper.children).map((el) => el.id),
    elsewhereChildren: Array.from(document.getElementById('elsewhere').children).map((el) => el.id),
  }));
  expect(midDom).toEqual({
    mainChildren: ['p0', 'section', 'a3', 'after'],
    wrapperChildren: ['a1'],
    elsewhereChildren: ['a2'],
  });

  // Site returns B into its exact original gap between W(A) and C -> retry finishes cleanly.
  await page.evaluate(() => {
    document.getElementById('main').insertBefore(window.__a2, window.__a3);
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.report.hasResidualUndoRecord).toBe(false);
  expect(u2.report.alreadyRestoredCount).toBe(1);
  expect(u2.report.results.find((r) => r.kind === 'move' && r.targetId === a2Id)).toMatchObject({
    status: 'restored',
    classification: 'already_restored',
    mutated: false,
  });

  const finalDom = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    elsewhereCount: document.getElementById('elsewhere').children.length,
    wrapperConnected: window.__wrapper.isConnected,
    sameIdentity:
      document.getElementById('a1') === window.__a1 &&
      document.getElementById('a2') === window.__a2 &&
      document.getElementById('a3') === window.__a3 &&
      document.getElementById('after') === window.__after,
  }));
  expect(finalDom).toEqual({
    mainChildren: ['p0', 'a1', 'a2', 'a3', 'after'],
    elsewhereCount: 0,
    wrapperConnected: false,
    sameIdentity: true,
  });
});

test('H5a: original anchor moved blocks container removal without stealing anchor and resolves on retry', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0">Pre</p><p id="anchor">Anchor</p><p id="tail">Tail</p></main><aside id="other"></aside>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const anchorId = findIdByText(ins.data, 'Anchor');

  const { applyRes } = await inspectAndApply(page, {
    version: '2.0',
    intent: 'H5a create container before anchor',
    operations: [
      { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: anchorId, placement: 'before' },
      { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '10px' } },
    ],
  });
  expect(applyRes.success).toBe(true);

  await page.evaluate(() => {
    window.__anchor = document.getElementById('anchor');
    window.__wrapper = document.getElementById('main').children[1];
    document.getElementById('other').appendChild(window.__anchor);
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(u1.status).toBe('partial');
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoMovable).toBe(true);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  expect(u1.report.results.find((r) => r.kind === 'visualStyleBundle' && r.operationId === 'op2')).toMatchObject({ status: 'restored' });
  expect(u1.report.results.find((r) => r.kind === 'createContainer' && r.operationId === 'op1')).toMatchObject({
    status: 'conflict',
    error: { code: 'UNDO_STRUCTURE_CONFLICT' },
  });

  const midDom = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id || el.localName),
    otherChildren: Array.from(document.getElementById('other').children).map((el) => el.id),
    wrapperPadding: window.__wrapper.style.paddingTop,
  }));
  expect(midDom).toEqual({
    mainChildren: ['p0', 'div', 'tail'],
    otherChildren: ['anchor'],
    wrapperPadding: '',
  });

  // Return anchor directly after container -> retry removes container cleanly.
  await page.evaluate(() => {
    document.getElementById('main').insertBefore(window.__anchor, document.getElementById('tail'));
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.report.hasResidualUndoRecord).toBe(false);

  const finalDom = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    otherCount: document.getElementById('other').children.length,
    wrapperConnected: window.__wrapper.isConnected,
  }));
  expect(finalDom).toEqual({
    mainChildren: ['p0', 'anchor', 'tail'],
    otherCount: 0,
    wrapperConnected: false,
  });
});

test('H5b: original next sibling removed enforces strict originalNextRef without guessing W.nextSibling and completes on retry', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0">Pre</p><article id="a1">A</article><article id="a2">B</article><p id="after">D</p></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(ins.data, 'A');
  const a2Id = findIdByText(ins.data, 'B');

  const { applyRes } = await inspectAndApply(page, {
    version: '2.0',
    intent: 'H5b group A and B before D',
    operations: [
      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
    ],
  });
  expect(applyRes.success).toBe(true);

  await page.evaluate(() => {
    window.__a1 = document.getElementById('a1');
    window.__a2 = document.getElementById('a2');
    window.__after = document.getElementById('after');
    window.__wrapper = document.getElementById('main').children[1];
    window.__after.remove();
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(u1.status).toBe('conflict');
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoMovable).toBe(true);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(u1.report.resolvedSummary).toHaveLength(0);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  expect(u1.report.results.find((r) => r.kind === 'move' && r.targetId === a2Id)).toMatchObject({
    status: 'conflict',
    classification: 'moved_elsewhere',
    error: { code: 'UNDO_MOVE_CONFLICT' },
  });
  expect(u1.report.results.find((r) => r.kind === 'move' && r.targetId === a1Id)).toMatchObject({
    status: 'conflict',
    classification: 'moved_elsewhere',
    error: { code: 'UNDO_MOVE_CONFLICT' },
  });
  expect(u1.report.results.find((r) => r.kind === 'createContainer')).toMatchObject({
    status: 'conflict',
    error: { code: 'UNDO_STRUCTURE_CONFLICT' },
  });

  const midDom = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id || el.localName),
    wrapperChildren: Array.from(window.__wrapper.children).map((el) => el.id),
    afterConnected: window.__after.isConnected,
  }));
  expect(midDom).toEqual({
    mainChildren: ['p0', 'section'],
    wrapperChildren: ['a1', 'a2'],
    afterConnected: false,
  });

  // Reinserting the exact original #after node right after W restores the provable boundary on retry.
  await page.evaluate(() => {
    document.getElementById('main').appendChild(window.__after);
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.report.hasResidualUndoRecord).toBe(false);

  const finalDom = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    wrapperConnected: window.__wrapper.isConnected,
    sameAfterIdentity: document.getElementById('after') === window.__after,
  }));
  expect(finalDom).toEqual({
    mainChildren: ['p0', 'a1', 'a2', 'after'],
    wrapperConnected: false,
    sameAfterIdentity: true,
  });
});

test('H6: external owned-container attribute additions and overrides retain empty wrapper without removing site attrs', async ({ page }) => {
  // H6a: site adds data-site="keep" to c1; Transformer's own aria-label, style, and children all restore.
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">A</article><article id="a2">B</article></main>`
  );

  const insA = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1IdA = findIdByText(insA.data, 'A');
  const a2IdA = findIdByText(insA.data, 'B');

  const applyA = await page.evaluate(
    ({ a1Id, a2Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H6a group + style + aria-label on c1',
          operations: [
            { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
            { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' } },
            { operationId: 'op3', op: 'setAttr', targetId: 'c1', attrs: { 'aria-label': 'Group A' } },
          ],
        },
      },
    }),
    { a1Id: a1IdA, a2Id: a2IdA, epoch: insA.data.meta.epoch, host: insA.data.meta.host }
  );
  expect(applyA.success).toBe(true);

  await page.evaluate(() => {
    window.__wrapperA = document.getElementById('main').children[0];
    window.__wrapperA.setAttribute('data-site', 'keep');
  });

  const uA1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uA1.success).toBe(false);
  expect(uA1.status).toBe('partial');
  expect(uA1.undoDepth).toBe(1);
  expect(uA1.report.hasResidualUndoRecord).toBe(true);
  expect(uA1.report.results.find((r) => r.kind === 'visualAttr')).toMatchObject({ status: 'restored' });
  expect(uA1.report.results.find((r) => r.kind === 'createContainer')).toMatchObject({ status: 'conflict', error: { code: 'UNDO_CONTAINER_MODIFIED' } });
  expect(countResidualEntries(uA1.report.results, uA1.report.resolvedSummary)).toBe(1);

  const midA = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id || el.localName),
    wrapperChildCount: window.__wrapperA.childNodes.length,
    ariaLabel: window.__wrapperA.getAttribute('aria-label'),
    padding: window.__wrapperA.style.paddingTop,
    dataSite: window.__wrapperA.getAttribute('data-site'),
  }));
  expect(midA).toEqual({
    mainChildren: ['section', 'a1', 'a2'],
    wrapperChildCount: 0,
    ariaLabel: null,
    padding: '',
    dataSite: 'keep',
  });

  // Remove site attribute -> retry removes empty container cleanly.
  await page.evaluate(() => {
    window.__wrapperA.removeAttribute('data-site');
  });
  const uA2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uA2.success).toBe(true);
  expect(uA2.status).toBe('restored');
  expect(uA2.undoDepth).toBe(0);
  expect(await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    wrapperConnected: window.__wrapperA.isConnected,
  }))).toEqual({ mainChildren: ['a1', 'a2'], wrapperConnected: false });

  // H6b: site adds data-site="keep" AND overrides Transformer's aria-label.
  const insB = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1IdB = findIdByText(insB.data, 'A');
  const a2IdB = findIdByText(insB.data, 'B');

  const applyB = await page.evaluate(
    ({ a1Id, a2Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H6b group + style + aria-label on c1',
          operations: [
            { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
            { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' } },
            { operationId: 'op3', op: 'setAttr', targetId: 'c1', attrs: { 'aria-label': 'Group B' } },
          ],
        },
      },
    }),
    { a1Id: a1IdB, a2Id: a2IdB, epoch: insB.data.meta.epoch, host: insB.data.meta.host }
  );
  expect(applyB.success).toBe(true);

  await page.evaluate(() => {
    window.__wrapperB = document.getElementById('main').children[0];
    window.__wrapperB.setAttribute('data-site', 'keep');
    window.__wrapperB.setAttribute('aria-label', 'Site Override');
  });

  const uB = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uB.success).toBe(false);
  expect(uB.status).toBe('partial');
  expect(uB.undoDepth).toBe(1);
  expect(uB.report.results.find((r) => r.kind === 'visualAttr')).toMatchObject({ status: 'conflict', mutated: false, error: { code: 'UNDO_ATTR_CONFLICT' } });
  expect(uB.report.results.find((r) => r.kind === 'createContainer')).toMatchObject({ status: 'conflict', error: { code: 'UNDO_CONTAINER_MODIFIED' } });
  expect(countResidualEntries(uB.report.results, uB.report.resolvedSummary)).toBe(2);

  const midB = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id || el.localName),
    wrapperChildCount: window.__wrapperB.childNodes.length,
    ariaLabel: window.__wrapperB.getAttribute('aria-label'),
    padding: window.__wrapperB.style.paddingTop,
    dataSite: window.__wrapperB.getAttribute('data-site'),
  }));
  expect(midB).toEqual({
    mainChildren: ['section', 'a1', 'a2'],
    wrapperChildCount: 0,
    ariaLabel: 'Site Override',
    padding: '',
    dataSite: 'keep',
  });
});

test('H7: handles temporary detach/reattach retry and permanent target detachment without recreating nodes', async ({ page }) => {
  // H7a: temporary detach of grouped+styled child -> undo -> reattach -> retry succeeds cleanly.
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">A</article><article id="a2">B</article></main>`
  );

  const insA = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(insA.data, 'A');
  const a2Id = findIdByText(insA.data, 'B');

  const { applyRes: applyA } = await inspectAndApply(page, {
    version: '2.0',
    intent: 'H7a temporary detach inside group',
    operations: [
      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
      { operationId: 'op2', op: 'style', targetId: a2Id, set: { color: 'rgb(0, 90, 180)' } },
    ],
  });
  expect(applyA.success).toBe(true);

  await page.evaluate(() => {
    window.__a2 = document.getElementById('a2');
    window.__wrapper = document.getElementById('main').children[0];
    window.__a2.remove();
  });

  const uA1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uA1.success).toBe(false);
  expect(uA1.status).toBe('failed');
  expect(uA1.undoDepth).toBe(1);
  expect(uA1.topUndoMovable).toBe(true);
  expect(uA1.topUndoRetryable).toBe(true);
  expect(uA1.report.results.find((r) => r.kind === 'visualStyleProp')).toMatchObject({ status: 'failed', mutated: false, error: { code: 'TARGET_DISCONNECTED' } });
  expect(uA1.report.results.find((r) => r.kind === 'move' && r.targetId === a2Id)).toMatchObject({ status: 'conflict', classification: 'detached_current', error: { code: 'TARGET_DETACHED' } });
  expect(uA1.report.results.find((r) => r.kind === 'move' && r.targetId === a1Id)).toMatchObject({ status: 'conflict', classification: 'moved_elsewhere', error: { code: 'UNDO_MOVE_CONFLICT' } });
  expect(uA1.report.results.find((r) => r.kind === 'createContainer')).toMatchObject({ status: 'conflict', error: { code: 'UNDO_STRUCTURE_CONFLICT' } });

  // Reattach exact same a2 into wrapper -> retry completes all entries cleanly.
  await page.evaluate(() => {
    window.__wrapper.appendChild(window.__a2);
  });

  const uA2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uA2.success).toBe(true);
  expect(uA2.status).toBe('restored');
  expect(uA2.undoDepth).toBe(0);
  expect(uA2.report.hasResidualUndoRecord).toBe(false);

  expect(await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    a2Color: document.getElementById('a2').style.color,
    a2Same: document.getElementById('a2') === window.__a2,
    wrapperConnected: window.__wrapper.isConnected,
  }))).toEqual({
    mainChildren: ['a1', 'a2'],
    a2Color: '',
    a2Same: true,
    wrapperConnected: false,
  });

  // H7b: permanent detachment of standalone styled element never recreates it while restoring independent target.
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p1">Gone</p><p id="p2">Stays</p></main>`
  );

  const insB = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const p1Id = findIdByText(insB.data, 'Gone');
  const p2Id = findIdByText(insB.data, 'Stays');

  const applyB = await page.evaluate(
    ({ p1Id, p2Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H7b permanent detach',
          operations: [
            { operationId: 'op1', op: 'style', targetId: p1Id, set: { color: 'rgb(200, 10, 10)' } },
            { operationId: 'op2', op: 'style', targetId: p2Id, set: { color: 'rgb(10, 100, 200)' } },
          ],
        },
      },
    }),
    { p1Id, p2Id, epoch: insB.data.meta.epoch, host: insB.data.meta.host }
  );
  expect(applyB.success).toBe(true);

  await page.evaluate(() => {
    document.getElementById('p1').remove();
  });

  const uB = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uB.success).toBe(false);
  expect(uB.status).toBe('partial');
  expect(uB.undoDepth).toBe(1);
  expect(uB.report.hasResidualUndoRecord).toBe(true);
  expect(uB.report.results.find((r) => r.operationId === 'op1')).toMatchObject({ status: 'failed', mutated: false, error: { code: 'TARGET_DISCONNECTED' } });
  expect(uB.report.results.find((r) => r.operationId === 'op2')).toMatchObject({ status: 'restored' });

  expect(await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    p2Color: document.getElementById('p2').style.color,
  }))).toEqual({
    mainChildren: ['p2'],
    p2Color: '',
  });
});

test('H8: mixed partial conflict continues processing all independent visual, class, attr, move, and global entries', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><section id="g1"><article id="a1">A1</article><article id="a2">A2</article></section><p id="p1" class="base">P1</p><p id="p2">P2</p><p id="p3">P3</p></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(ins.data, 'A1');
  const a2Id = findIdByText(ins.data, 'A2');
  const p1Id = findIdByText(ins.data, 'P1');
  const p2Id = findIdByText(ins.data, 'P2');
  const p3Id = findIdByText(ins.data, 'P3');

  const applyRes = await page.evaluate(
    ({ a1Id, a2Id, p1Id, p2Id, p3Id, epoch, host }) => window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        expectedEpoch: epoch,
        expectedHost: host,
        plan: {
          version: '2.0',
          intent: 'H8 mixed conflicts with unrelated entries',
          global: {
            colorScheme: 'dark',
            cssVariables: { '--tx-h8': 'rgb(12, 34, 56)' },
          },
          operations: [
            { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
            { operationId: 'op2', op: 'style', targetId: p1Id, set: { color: 'rgb(210, 0, 0)' } },
            { operationId: 'op3', op: 'addClass', targetId: p1Id, class: 'tx-keep' },
            { operationId: 'op4', op: 'setAttr', targetId: p2Id, attrs: { 'data-component': 'note' } },
            { operationId: 'op5', op: 'style', targetId: p3Id, set: { paddingTop: '12px' } },
          ],
        },
      },
    }),
    { a1Id, a2Id, p1Id, p2Id, p3Id, epoch: ins.data.meta.epoch, host: ins.data.meta.host }
  );
  expect(applyRes.success).toBe(true);
  expect(applyRes.undoDepth).toBe(1);

  // Hostile mutations: add site-child inside c1 AND overwrite p1's inline color.
  await page.evaluate(() => {
    const wrapper = document.getElementById('g1').children[0];
    const siteChild = document.createElement('span');
    siteChild.id = 'site-child';
    wrapper.appendChild(siteChild);
    window.__wrapper = wrapper;
    window.__siteChild = siteChild;
    document.getElementById('p1').style.color = 'rgb(0, 150, 0)';
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(u1.status).toBe('partial');
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoVersion).toBe(3);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.topUndoMovable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  const results = u1.report.results;
  expect(results.find((r) => r.operationId === 'op5')).toMatchObject({ status: 'restored' });
  expect(results.find((r) => r.operationId === 'op4')).toMatchObject({ status: 'restored' });
  expect(results.find((r) => r.operationId === 'op3')).toMatchObject({ status: 'restored' });
  expect(results.find((r) => r.operationId === 'op2')).toMatchObject({ status: 'conflict', mutated: false, error: { code: 'UNDO_STYLE_CONFLICT' } });
  expect(results.find((r) => r.kind === 'move' && r.targetId === a2Id)).toMatchObject({ status: 'restored', classification: 'restored' });
  expect(results.find((r) => r.kind === 'move' && r.targetId === a1Id)).toMatchObject({ status: 'restored', classification: 'restored' });
  expect(results.find((r) => r.kind === 'createContainer')).toMatchObject({ status: 'conflict', error: { code: 'UNDO_CONTAINER_NOT_EMPTY' } });
  expect(results.find((r) => r.kind === 'globalVar')).toMatchObject({ status: 'restored' });
  expect(results.find((r) => r.kind === 'colorScheme')).toMatchObject({ status: 'restored' });
  expect(countResidualEntries(results, u1.report.resolvedSummary)).toBe(2);

  const midDom = await page.evaluate(() => ({
    g1Children: Array.from(document.getElementById('g1').children).map((el) => el.id || el.localName),
    wrapperChildren: Array.from(window.__wrapper.children).map((el) => el.id),
    siteChildSame: window.__wrapper.children[0] === window.__siteChild,
    p1Color: document.getElementById('p1').style.color,
    p1Class: document.getElementById('p1').className,
    p2Attr: document.getElementById('p2').getAttribute('data-component'),
    p3PadTop: document.getElementById('p3').style.paddingTop,
    colorScheme: document.documentElement.style.colorScheme,
    cssVar: document.documentElement.style.getPropertyValue('--tx-h8'),
  }));
  expect(midDom).toEqual({
    g1Children: ['div', 'a1', 'a2'],
    wrapperChildren: ['site-child'],
    siteChildSame: true,
    p1Color: 'rgb(0, 150, 0)',
    p1Class: 'base',
    p2Attr: null,
    p3PadTop: '',
    colorScheme: '',
    cssVar: '',
  });

  // Clear site interference -> retry resolves the 2 residual entries cleanly.
  await page.evaluate(() => {
    window.__siteChild.remove();
    document.getElementById('p1').style.color = 'rgb(210, 0, 0)';
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.topUndoVersion).toBeNull();
  expect(u2.report.hasResidualUndoRecord).toBe(false);
  expect(u2.report.resolvedSummary).toHaveLength(9);

  const finalDom = await page.evaluate(() => ({
    g1Children: Array.from(document.getElementById('g1').children).map((el) => el.id),
    wrapperConnected: window.__wrapper.isConnected,
    p1Color: document.getElementById('p1').style.color,
    p1Class: document.getElementById('p1').className,
  }));
  expect(finalDom).toEqual({
    g1Children: ['a1', 'a2'],
    wrapperConnected: false,
    p1Color: '',
    p1Class: 'base',
  });
});
