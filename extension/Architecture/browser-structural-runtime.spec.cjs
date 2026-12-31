const { test, expect } = require('playwright/test');
const path = require('node:path');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const structuralBundlePath = path.resolve(__dirname, '../content/structural-engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');
const TEST_URL = 'https://structural-runtime-test.example/';

let compilerPromise = null;
function loadCompiler() {
  if (!compilerPromise) {
    compilerPromise = import('./transform-compiler.js');
  }
  return compilerPromise;
}

async function setupRuntimePage(page, bodyHtml) {
  await page.route(TEST_URL, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body>${bodyHtml}</body></html>`,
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
                // Enforce strict JSON-serializability like Chrome extension messaging.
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

  // Load in the exact manifest.json / CONTENT_SCRIPT_FILES order.
  await page.addScriptTag({ path: inspectorBundlePath });
  await page.addScriptTag({ path: engineBundlePath });
  await page.addScriptTag({ path: structuralBundlePath });
  await page.addScriptTag({ path: contentScriptPath });
}

function findIdByText(blueprint, text) {
  return Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].tx === text);
}

test('1. V1-only regression: INSPECT_PAGE -> APPLY_PLAN -> UNDO_LAST via content.js', async ({ page }) => {
  await setupRuntimePage(page, `<main id="main"><p id="p1">Hello V1</p></main>`);
  const { compilePlan } = await loadCompiler();

  const inspectRes = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(inspectRes.success).toBe(true);
  const p1Id = findIdByText(inspectRes.data, 'Hello V1');
  const compileResult = compilePlan(
    { version: '1.0', intent: 'Color p1', operations: [{ op: 'style', target: p1Id, set: { color: 'rgb(10, 20, 30)' } }] },
    inspectRes.data
  );
  expect(compileResult.success).toBe(true);

  const applyRes = await page.evaluate((cr) => window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult: cr } }), compileResult);
  expect(applyRes.success).toBe(true);
  expect(applyRes.canUndo).toBe(true);
  expect(applyRes.undoDepth).toBe(1);
  expect(applyRes.topUndoVersion).toBe(1);
  expect(applyRes.topUndoRetryable).toBeNull();
  expect(applyRes.topUndoMovable).toBeNull();

  const colorAfter = await page.evaluate(() => document.getElementById('p1').style.color);
  expect(colorAfter).toBe('rgb(10, 20, 30)');

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.undoDepth).toBe(0);
  expect(undoRes.topUndoVersion).toBeNull();
  const colorUndone = await page.evaluate(() => document.getElementById('p1').style.color);
  expect(colorUndone).toBe('');
});

test('2 & 14. V2 createContainer/group apply and undo with strictly JSON-safe responses and no undoRecord leakage', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0">Lead</p><article id="a1">One</article><article id="a2">Two</article><article id="a3">Three</article></main>`
  );

  const inspectRes = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(inspectRes.data, 'One');
  const a2Id = findIdByText(inspectRes.data, 'Two');

  const applyRes = await page.evaluate(({ a1Id, a2Id, epoch, host }) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      expectedEpoch: epoch,
      expectedHost: host,
      plan: {
        version: '2.0',
        intent: 'Group One and Two',
        operations: [
          { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
          { operationId: 'op2', op: 'createContainer', containerId: 'c2', tag: 'div', anchor: 'c1', placement: 'before' },
        ],
      },
    },
  }), { a1Id, a2Id, epoch: inspectRes.data.meta.epoch, host: inspectRes.data.meta.host });

  expect(applyRes.success).toBe(true);
  expect(applyRes.status).toBe('applied');
  expect(applyRes.createdCount).toBe(2);
  expect(applyRes.movedCount).toBe(2);
  expect(applyRes.createdContainerIds).toEqual(['c1', 'c2']);
  expect(applyRes.canUndo).toBe(true);
  expect(applyRes.undoDepth).toBe(1);
  expect(applyRes.topUndoVersion).toBe(2);
  expect(applyRes.topUndoRetryable).toBe(true);
  expect(applyRes.topUndoMovable).toBe(true);
  // Ensure internal undoRecord / journal / refs never leak.
  expect('undoRecord' in applyRes).toBe(false);
  expect('undoRecord' in applyRes.report).toBe(false);
  expect('journal' in applyRes.report).toBe(false);
  expect('ownedContainers' in applyRes.report).toBe(false);
  expect(applyRes.report.hasUndoRecord).toBe(true);

  const domAfter = await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id || el.localName));
  expect(domAfter).toEqual(['p0', 'div', 'section', 'a3']);

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.restoredCount).toBe(4);
  expect(undoRes.undoDepth).toBe(0);
  expect(undoRes.topUndoVersion).toBeNull();
  expect('undoRecord' in undoRes).toBe(false);
  expect('undoRecord' in undoRes.report).toBe(false);
  expect(undoRes.report.hasResidualUndoRecord).toBe(false);

  const domFinal = await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id));
  expect(domFinal).toEqual(['p0', 'a1', 'a2', 'a3']);
});

test('3, 15 & 16. Interleaved V1/V2 chronological LIFO undo, conflict retains top without popping V1, completion unlocks V1', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0">Lead</p><article id="a1">One</article><article id="a2">Two</article><article id="a3">Three</article></main>`
  );
  const { compilePlan } = await loadCompiler();

  const inspectRes = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const p0Id = findIdByText(inspectRes.data, 'Lead');
  const a1Id = findIdByText(inspectRes.data, 'One');
  const a2Id = findIdByText(inspectRes.data, 'Two');

  const v1Style = compilePlan(
    { version: '1.0', intent: 'Color p0', operations: [{ op: 'style', target: p0Id, set: { color: 'rgb(255, 0, 0)' } }] },
    inspectRes.data
  );

  // 1. V1 apply on p0
  const r1 = await page.evaluate((cr) => window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult: cr } }), v1Style);
  expect(r1.undoDepth).toBe(1);
  expect(r1.topUndoVersion).toBe(1);

  // 2. V2 group on a1, a2
  const r2 = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Group a1..a2',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
      },
    },
  }), { a1Id, a2Id });
  expect(r2.undoDepth).toBe(2);
  expect(r2.topUndoVersion).toBe(2);

  // 3. Site inserts X inside W -> V2 undo returns partial conflict and MUST NOT pop older V1 record.
  await page.evaluate(() => {
    const w = document.getElementById('main').children[1];
    const x = document.createElement('span');
    x.id = 'site-x';
    w.appendChild(x);
  });
  const uConflict = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uConflict.success).toBe(false);
  expect(uConflict.status).toBe('partial');
  expect(uConflict.undoDepth).toBe(2);
  expect(uConflict.topUndoVersion).toBe(2);
  expect(uConflict.report.hasResidualUndoRecord).toBe(true);
  // V1 color on p0 is still applied.
  expect(await page.evaluate(() => document.getElementById('p0').style.color)).toBe('rgb(255, 0, 0)');

  // 4. Site removes X -> second UNDO_LAST completes V2 and pops it, exposing V1 on top.
  await page.evaluate(() => document.getElementById('site-x').remove());
  const uV2Done = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uV2Done.success).toBe(true);
  expect(uV2Done.status).toBe('restored');
  expect(uV2Done.undoDepth).toBe(1);
  expect(uV2Done.topUndoVersion).toBe(1);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual(['p0', 'a1', 'a2', 'a3']);

  // 5. Third UNDO_LAST restores older V1 record.
  const uV1Done = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uV1Done.success).toBe(true);
  expect(uV1Done.undoDepth).toBe(0);
  expect(await page.evaluate(() => document.getElementById('p0').style.color)).toBe('');
});

test('4 & 5. Reinspection before undo and idempotent duplicate injection preserve engine reference, state, and single listener', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  const inspect1 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(inspect1.data, 'One');
  const a2Id = findIdByText(inspect1.data, 'Two');

  const applyRes = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Group',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
      },
    },
  }), { a1Id, a2Id });
  expect(applyRes.success).toBe(true);

  // Save engine reference & listener count before duplicate injection.
  await page.evaluate(() => {
    window.__prevStructuralEngine = globalThis.TransformerStructuralEngine;
    window.__prevListenerCount = window.__testListeners.length;
  });

  // Duplicate injection of all 4 scripts in exact order.
  await page.addScriptTag({ path: inspectorBundlePath });
  await page.addScriptTag({ path: engineBundlePath });
  await page.addScriptTag({ path: structuralBundlePath });
  await page.addScriptTag({ path: contentScriptPath });

  const afterDup = await page.evaluate(async () => {
    const status = await window.__sendContentMessage({ type: 'GET_UNDO_STATUS' });
    return {
      sameEngineRef: globalThis.TransformerStructuralEngine === window.__prevStructuralEngine,
      listenerCountUnchanged: window.__testListeners.length === window.__prevListenerCount,
      status,
    };
  });
  expect(afterDup.sameEngineRef).toBe(true);
  expect(afterDup.listenerCountUnchanged).toBe(true);
  expect(afterDup.status.undoDepth).toBe(1);
  expect(afterDup.status.topUndoVersion).toBe(2);

  // Reinspection advances epoch before undo.
  const inspect2 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(inspect2.data.meta.epoch).toBe(2);

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.undoDepth).toBe(0);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual(['a1', 'a2']);
});

test('6, 7 & 8. Stale epoch, host mismatch, and persistent ownedContainers across reinspection', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  const i1 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(i1.data, 'One');
  const a2Id = findIdByText(i1.data, 'Two');
  const plan = {
    version: '2.0',
    intent: 'Group',
    operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
  };

  // Stale epoch rejection
  const staleRes = await page.evaluate((p) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: { plan: p, expectedEpoch: 999 },
  }), plan);
  expect(staleRes.success).toBe(false);
  expect(staleRes.code).toBe('STALE_INSPECTION');

  // Host mismatch rejection
  const hostRes = await page.evaluate((p) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: { plan: p, expectedHost: 'evil.example' },
  }), plan);
  expect(hostRes.success).toBe(false);
  expect(hostRes.code).toBe('HOST_MISMATCH');

  // Valid apply creates owned wrapper W.
  const okRes = await page.evaluate((p) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: { plan: p },
  }), plan);
  expect(okRes.success).toBe(true);

  // Reinspect -> attempt to nest a new container inside W (ownedContainers persisted across reinspection).
  const i2 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const innerA1 = findIdByText(i2.data, 'One');
  const nestRes = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Try nested container inside owned W',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }],
      },
    },
  }), innerA1);
  expect(nestRes.success).toBe(false);
  expect(nestRes.code).toBe('MAX_ADDED_DEPTH_EXCEEDED');
});

test('9, 10, 11, 12 & 13. Residual retry, missing V2 engine on apply/undo, thrown V2 undo, and unsupported op rejection', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  const inspectRes = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(inspectRes.data, 'One');
  const a2Id = findIdByText(inspectRes.data, 'Two');

  // 13. Unsupported op (style) rejected at runtime boundary before mutation
  const unsupRes = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Disallowed style op',
        operations: [{ operationId: 'op1', op: 'style', targetId: id, set: { color: 'red' } }],
      },
    },
  }), a1Id);
  expect(unsupRes.success).toBe(false);
  expect(unsupRes.code).toBe('UNSUPPORTED_STRUCTURAL_OPERATION');

  // 10. Missing V2 engine on apply
  const missingApply = await page.evaluate(({ a1Id, a2Id }) => {
    const saved = globalThis.TransformerStructuralEngine;
    globalThis.TransformerStructuralEngine = undefined;
    return window.__sendContentMessage({
      type: 'APPLY_STRUCTURAL_PLAN',
      payload: {
        plan: {
          version: '2.0',
          intent: 'Group',
          operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
        },
      },
    }).finally(() => { globalThis.TransformerStructuralEngine = saved; });
  }, { a1Id, a2Id });
  expect(missingApply.success).toBe(false);
  expect(missingApply.code).toBe('MISSING_STRUCTURAL_ENGINE');

  // Valid apply for undo tests
  const ok = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Group',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
      },
    },
  }), { a1Id, a2Id });
  expect(ok.success).toBe(true);

  // 11. Missing V2 engine on undo preserves record
  const missingUndo = await page.evaluate(() => {
    const saved = globalThis.TransformerStructuralEngine;
    globalThis.TransformerStructuralEngine = undefined;
    return window.__sendContentMessage({ type: 'UNDO_LAST' })
      .finally(() => { globalThis.TransformerStructuralEngine = saved; });
  });
  expect(missingUndo.success).toBe(false);
  expect(missingUndo.code).toBe('MISSING_STRUCTURAL_ENGINE');
  expect(missingUndo.undoDepth).toBe(1);
  expect(missingUndo.topUndoVersion).toBe(2);

  // 12. Thrown V2 undo preserves record
  const thrownUndo = await page.evaluate(() => {
    const orig = globalThis.TransformerStructuralEngine;
    globalThis.TransformerStructuralEngine = {
      applyStructuralPlan: orig.applyStructuralPlan,
      undoStructuralTransformation: () => { throw new Error('undo boom'); },
    };
    return window.__sendContentMessage({ type: 'UNDO_LAST' })
      .finally(() => { globalThis.TransformerStructuralEngine = orig; });
  });
  expect(thrownUndo.success).toBe(false);
  expect(thrownUndo.code).toBe('UNDO_EXECUTION_ERROR');
  expect(thrownUndo.undoDepth).toBe(1);
  expect(thrownUndo.topUndoVersion).toBe(2);

  // 9. Residual undo after site child X added -> retry removes W after X removed
  await page.evaluate(() => {
    const w = document.getElementById('main').children[0];
    const x = document.createElement('span');
    x.id = 'x-child';
    w.appendChild(x);
  });
  const partialUndo = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(partialUndo.success).toBe(false);
  expect(partialUndo.status).toBe('partial');
  expect(partialUndo.undoDepth).toBe(1);
  expect(partialUndo.topUndoMovable).toBe(true);
  expect(partialUndo.topUndoRetryable).toBe(true);

  await page.evaluate(() => document.getElementById('x-child').remove());
  const retryUndo = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(retryUndo.success).toBe(true);
  expect(retryUndo.undoDepth).toBe(0);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual(['a1', 'a2']);
});

test('17. Shared undo stack enforces MAX_UNDO_DEPTH = 20 and evicts oldest while preserving ownedContainers', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  // Apply 21 sibling containers across reinspections (oldest must be evicted).
  for (let i = 0; i < 21; i++) {
    const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
    const a1Id = findIdByText(ins.data, 'One');
    const res = await page.evaluate((id) => window.__sendContentMessage({
      type: 'APPLY_STRUCTURAL_PLAN',
      payload: {
        plan: {
          version: '2.0',
          intent: 'Sibling wrapper',
          operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }],
        },
      },
    }), a1Id);
    expect(res.success).toBe(true);
    expect(res.undoDepth).toBe(Math.min(i + 1, 20));
  }

  // Undo 20 times -> stack empties cleanly, leaving 1 oldest wrapper still owned and connected.
  for (let i = 0; i < 20; i++) {
    const u = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
    expect(u.success).toBe(true);
    expect(u.undoDepth).toBe(19 - i);
  }
  const remaining = await page.evaluate(() => document.getElementById('main').children.length);
  expect(remaining).toBe(3); // 1 evicted wrapper + a1 + a2
  const emptyUndo = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(emptyUndo.code).toBe('UNDO_STACK_EMPTY');

  // Verify ownership survives undo-record eviction via observable MAX_ADDED_DEPTH rejection.
  await page.evaluate(() => {
    const main = document.getElementById('main');
    const evictedWrapper = main.children[0];
    window.__evictedWrapper = evictedWrapper;
    const child = document.createElement('p');
    child.id = 'evicted-child';
    child.textContent = 'Inside evicted';
    evictedWrapper.appendChild(child);
  });

  const reinspect = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(reinspect.success).toBe(true);
  const evictedChildId = findIdByText(reinspect.data, 'Inside evicted');
  expect(typeof evictedChildId).toBe('string');

  const nestRes = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Attempt nesting inside evicted owned wrapper',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }],
      },
    },
  }), evictedChildId);
  expect(nestRes.success).toBe(false);
  expect(nestRes.code).toBe('MAX_ADDED_DEPTH_EXCEEDED');
  expect(nestRes.undoDepth).toBe(0);

  const evictedState = await page.evaluate(() => {
    const main = document.getElementById('main');
    const w = window.__evictedWrapper;
    return {
      stillConnectedInMain: w.parentNode === main && w.isConnected,
      childCount: w.children.length,
      childId: w.children[0]?.id,
      childText: w.children[0]?.textContent,
    };
  });
  expect(evictedState).toEqual({
    stillConnectedInMain: true,
    childCount: 1,
    childId: 'evicted-child',
    childText: 'Inside evicted',
  });

  const statusAfter = await page.evaluate(() => window.__sendContentMessage({ type: 'GET_UNDO_STATUS' }));
  expect(statusAfter.canUndo).toBe(false);
  expect(statusAfter.undoDepth).toBe(0);
  expect(statusAfter.topUndoVersion).toBeNull();
});
