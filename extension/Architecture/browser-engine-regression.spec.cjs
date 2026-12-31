const { test, expect } = require('playwright/test');
const path = require('node:path');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');
const TEST_URL = 'https://transformer-test.example/';

let compilerPromise = null;
function loadCompiler() {
  if (!compilerPromise) {
    compilerPromise = import('./transform-compiler.js');
  }
  return compilerPromise;
}

/**
 * Boot a real Chromium page at TEST_URL with a minimal chrome.runtime.onMessage
 * harness and load the real bundled Inspector, bundled Engine, and content.js.
 */
async function setupExtensionPage(page, bodyHtml, headHtml = '') {
  await page.route(TEST_URL, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en" style="--existing: #333333;"><head><meta charset="utf-8">${headHtml}</head><body>${bodyHtml}</body></html>`,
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
          return new Promise((resolve) => {
            let responded = false;
            const sendResponse = (resp) => {
              if (responded) return;
              responded = true;
              // Enforce strict JSON-serializability just like extension messaging.
              resolve(JSON.parse(JSON.stringify(resp)));
            };
            for (const listener of listeners) {
              listener(message, { id: 'test-popup' }, sendResponse);
            }
            if (!responded) {
              resolve(undefined);
            }
          });
        };
      })();
    `,
  });

  await page.addScriptTag({ path: inspectorBundlePath });
  await page.addScriptTag({ path: engineBundlePath });
  await page.addScriptTag({ path: contentScriptPath });
}

async function sendMsg(page, message) {
  return page.evaluate((msg) => window.__sendContentMessage(msg), message);
}

/** Find a blueprint node ID matching tag (and optional extra predicate fields). */
function findNodeId(blueprint, matcher) {
  for (const [id, node] of Object.entries(blueprint.nodes || {})) {
    if (matcher(node, id)) return id;
  }
  throw new Error('Matching node not found in blueprint');
}

async function compile(plan, blueprint) {
  const { compilePlan } = await loadCompiler();
  const result = compilePlan(plan, blueprint);
  return JSON.parse(JSON.stringify(result));
}

test('real inspect -> APPLY_PLAN -> DOM mutation -> UNDO_LAST restores full original state', async ({ page }) => {
  await setupExtensionPage(
    page,
    `
      <main id="main">
        <button id="cta" class="old-btn" aria-hidden="true" data-testid="cta" style="color: blue !important;">Click</button>
      </main>
    `
  );

  const listenerCount = await page.evaluate(() => window.__testListeners.length);
  expect(listenerCount).toBe(1);

  const inspectResp = await sendMsg(page, { type: 'INSPECT_PAGE' });
  expect(inspectResp.success).toBe(true);
  const bp = inspectResp.data;
  expect(bp.meta.epoch).toBe(1);
  expect(bp.meta.host).toBe('transformer-test.example');

  const mainId = findNodeId(bp, (n) => n.t === 'main');
  const btnId = findNodeId(bp, (n) => n.t === 'button');

  const compileResult = await compile(
    {
      version: '1.0',
      intent: 'Apply all five V1 ops plus global vars and colorScheme',
      global: {
        colorScheme: 'dark',
        cssVariables: { '--brand': '#38bdf8' },
      },
      operations: [
        { op: 'style', target: mainId, set: { backgroundColor: '#0f172a' } },
        { op: 'style', target: btnId, set: { color: 'rgb(255, 255, 255)' } },
        { op: 'addClass', target: btnId, class: 'new-btn' },
        { op: 'removeClass', target: btnId, class: 'old-btn' },
        { op: 'setAttr', target: btnId, attrs: { 'aria-label': 'Primary action' } },
        { op: 'removeAttr', target: btnId, attrs: ['aria-hidden'] },
      ],
    },
    bp
  );
  expect(compileResult.success).toBe(true);

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(true);
  expect(applyResp.status).toBe('applied');
  expect(applyResp.appliedCount).toBe(8); // 2 global + 6 ops
  expect(applyResp.failedCount).toBe(0);
  expect(applyResp.canUndo).toBe(true);
  expect(applyResp.undoDepth).toBe(1);
  expect('undoRecord' in applyResp).toBe(false);
  expect('undoRecord' in applyResp.report).toBe(false);

  const mutated = await page.evaluate(() => {
    const html = document.documentElement;
    const main = document.getElementById('main');
    const btn = document.getElementById('cta');
    return {
      existingVar: html.style.getPropertyValue('--existing').trim(),
      brandVar: html.style.getPropertyValue('--brand').trim(),
      colorScheme: html.style.getPropertyValue('color-scheme').trim(),
      mainBg: main.style.getPropertyValue('background-color'),
      btnColor: btn.style.getPropertyValue('color'),
      btnPri: btn.style.getPropertyPriority('color'),
      hasNew: btn.classList.contains('new-btn'),
      hasOld: btn.classList.contains('old-btn'),
      ariaLabel: btn.getAttribute('aria-label'),
      hasAriaHidden: btn.hasAttribute('aria-hidden'),
    };
  });
  expect(mutated.existingVar).toBe('#333333');
  expect(mutated.brandVar).toBe('#38bdf8');
  expect(mutated.colorScheme).toBe('dark');
  expect(mutated.mainBg).toBe('rgb(15, 23, 42)');
  expect(mutated.btnColor).toBe('rgb(255, 255, 255)');
  expect(mutated.btnPri).toBe('');
  expect(mutated.hasNew).toBe(true);
  expect(mutated.hasOld).toBe(false);
  expect(mutated.ariaLabel).toBe('Primary action');
  expect(mutated.hasAriaHidden).toBe(false);

  const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoResp.success).toBe(true);
  expect(undoResp.status).toBe('restored');
  expect(undoResp.canUndo).toBe(false);
  expect(undoResp.undoDepth).toBe(0);

  const restored = await page.evaluate(() => {
    const html = document.documentElement;
    const main = document.getElementById('main');
    const btn = document.getElementById('cta');
    return {
      existingVar: html.style.getPropertyValue('--existing').trim(),
      brandVar: html.style.getPropertyValue('--brand'),
      colorScheme: html.style.getPropertyValue('color-scheme'),
      mainHasStyle: main.hasAttribute('style'),
      btnColor: btn.style.getPropertyValue('color'),
      btnPri: btn.style.getPropertyPriority('color'),
      hasNew: btn.classList.contains('new-btn'),
      hasOld: btn.classList.contains('old-btn'),
      hasAriaLabel: btn.hasAttribute('aria-label'),
      ariaHidden: btn.getAttribute('aria-hidden'),
    };
  });
  expect(restored.existingVar).toBe('#333333');
  expect(restored.brandVar).toBe('');
  expect(restored.colorScheme).toBe('');
  expect(restored.mainHasStyle).toBe(false);
  expect(restored.btnColor).toBe('blue');
  expect(restored.btnPri).toBe('important');
  expect(restored.hasNew).toBe(false);
  expect(restored.hasOld).toBe(true);
  expect(restored.hasAriaLabel).toBe(false);
  expect(restored.ariaHidden).toBe('true');
});

test('exact shorthand and longhand inline-style restoration in Chromium', async ({ page }) => {
  await setupExtensionPage(
    page,
    `<div id="box" style="margin-top: 8px; padding: 4px;">Box</div>`
  );

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const boxId = findNodeId(bp, (n) => n.t === 'div');

  const compileResult = await compile(
    {
      version: '1.0',
      intent: 'Override margin shorthand',
      operations: [{ op: 'style', target: boxId, set: { margin: '24px' } }],
    },
    bp
  );

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(true);
  expect(await page.evaluate(() => document.getElementById('box').style.getPropertyValue('margin'))).toBe('24px');

  const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoResp.success).toBe(true);
  expect(undoResp.status).toBe('restored');

  const restored = await page.evaluate(() => {
    const box = document.getElementById('box');
    return {
      marginTop: box.style.getPropertyValue('margin-top'),
      marginBottom: box.style.getPropertyValue('margin-bottom'),
      padding: box.style.getPropertyValue('padding'),
    };
  });
  expect(restored.marginTop).toBe('8px');
  expect(restored.marginBottom).toBe('');
  expect(restored.padding).toBe('4px');
});

test('disconnected target fails safely while valid sibling executes (partial undoable)', async ({ page }) => {
  await setupExtensionPage(
    page,
    `<section><p id="gone">Remove me</p><p id="stay">Keep me</p></section>`
  );

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const pNodes = Object.entries(bp.nodes).filter(([, n]) => n.t === 'p');
  expect(pNodes.length).toBe(2);
  const goneId = pNodes.find(([, n]) => (n.tx || '').includes('Remove'))[0];
  const stayId = pNodes.find(([, n]) => (n.tx || '').includes('Keep'))[0];

  const compileResult = await compile(
    {
      version: '1.0',
      intent: 'Style both paragraphs',
      operations: [
        { op: 'style', target: goneId, set: { color: 'red' } },
        { op: 'addClass', target: stayId, class: 'survived' },
      ],
    },
    bp
  );

  // Remove target from DOM after inspect and compile
  await page.evaluate(() => document.getElementById('gone').remove());

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(false);
  expect(applyResp.status).toBe('partial');
  expect(applyResp.appliedCount).toBe(1);
  expect(applyResp.failedCount).toBe(1);
  expect(applyResp.report.results[0].error.code).toBe('TARGET_DISCONNECTED');
  expect(applyResp.report.results[1].status).toBe('applied');
  expect(applyResp.canUndo).toBe(true);
  expect(applyResp.undoDepth).toBe(1);
  expect(await page.evaluate(() => document.getElementById('stay').classList.contains('survived'))).toBe(true);

  const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoResp.success).toBe(true);
  expect(await page.evaluate(() => document.getElementById('stay').classList.contains('survived'))).toBe(false);
});

test('protected iframe, password, and runtime contenteditable targets are rejected with zero mutation', async ({ page }) => {
  await setupExtensionPage(
    page,
    `
      <iframe id="frame"></iframe>
      <input id="pw" type="password">
      <div id="edit">Editable later</div>
    `
  );

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const frameId = findNodeId(bp, (n) => n.t === 'iframe');
  const pwId = findNodeId(bp, (n) => n.t === 'input');
  const editId = findNodeId(bp, (n) => n.t === 'div');

  // Compiler rejects iframe & password immediately because Inspector sets node.p
  const protectedCompile = await compile(
    {
      version: '1.0',
      intent: 'Attempt protected targets',
      operations: [
        { op: 'style', target: frameId, set: { backgroundColor: '#000' } },
        { op: 'style', target: pwId, set: { backgroundColor: '#000' } },
      ],
    },
    bp
  );
  expect(protectedCompile.success).toBe(false);
  expect(protectedCompile.diagnostics.filter((d) => d.code === 'PROTECTED_TARGET').length).toBe(2);

  // Runtime defense-in-depth: bypass blueprint protection marker and mutate #edit to contenteditable
  const runtimeBp = structuredClone(bp);
  delete runtimeBp.nodes[frameId].p;
  delete runtimeBp.nodes[pwId].p;

  const runtimeCompile = await compile(
    {
      version: '1.0',
      intent: 'Runtime protection check',
      operations: [
        { op: 'style', target: frameId, set: { backgroundColor: '#000' } },
        { op: 'style', target: pwId, set: { backgroundColor: '#000' } },
        { op: 'style', target: editId, set: { backgroundColor: '#000' } },
      ],
    },
    runtimeBp
  );
  expect(runtimeCompile.success).toBe(true);

  await page.evaluate(() => {
    document.getElementById('edit').setAttribute('contenteditable', 'true');
  });

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: runtimeCompile } });
  expect(applyResp.success).toBe(false);
  expect(applyResp.status).toBe('failed');
  expect(applyResp.failedCount).toBe(3);
  expect(applyResp.appliedCount).toBe(0);
  expect(applyResp.canUndo).toBe(false);
  for (const r of applyResp.report.results) {
    expect(r.error.code).toBe('PROTECTED_TARGET');
    expect(r.changed).toBe(false);
  }

  const anyMutated = await page.evaluate(() => {
    return (
      document.getElementById('frame').hasAttribute('style') ||
      document.getElementById('pw').hasAttribute('style') ||
      document.getElementById('edit').hasAttribute('style')
    );
  });
  expect(anyMutated).toBe(false);
});

test('stale epoch rejected and reinspection preserves earlier undo record', async ({ page }) => {
  await setupExtensionPage(page, `<div id="target">Hello</div>`);

  const bp1 = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  expect(bp1.meta.epoch).toBe(1);
  const divId1 = findNodeId(bp1, (n) => n.t === 'div');

  const compile1 = await compile(
    {
      version: '1.0',
      intent: 'Epoch 1 change',
      operations: [{ op: 'addClass', target: divId1, class: 'from-epoch-1' }],
    },
    bp1
  );

  const apply1 = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: compile1 } });
  expect(apply1.success).toBe(true);
  expect(apply1.canUndo).toBe(true);
  expect(apply1.undoDepth).toBe(1);

  // Reinspect -> epoch advances to 2, undo stack MUST remain intact
  const bp2 = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  expect(bp2.meta.epoch).toBe(2);

  const statusResp = await sendMsg(page, { type: 'GET_UNDO_STATUS' });
  expect(statusResp).toEqual({
    success: true,
    canUndo: true,
    undoDepth: 1,
    currentEpoch: 2,
    hasValidRegistry: true,
    topUndoVersion: 1,
    topUndoRetryable: null,
    topUndoMovable: null,
  });

  // Reapplying epoch 1 plan after reinspect must fail with STALE_INSPECTION
  const staleResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: compile1 } });
  expect(staleResp.success).toBe(false);
  expect(staleResp.report.phase).toBe('preflight');
  expect(staleResp.report.error.code).toBe('STALE_INSPECTION');
  expect(staleResp.undoDepth).toBe(1);

  // Earlier epoch 1 undo record still restores DOM even while currentEpoch is 2
  const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoResp.success).toBe(true);
  expect(undoResp.status).toBe('restored');
  expect(undoResp.canUndo).toBe(false);
  expect(undoResp.undoDepth).toBe(0);
  expect(await page.evaluate(() => document.getElementById('target').classList.contains('from-epoch-1'))).toBe(false);
});

test('external inline style edit triggers UNDO_STYLE_CONFLICT without overwriting and pops record', async ({ page }) => {
  await setupExtensionPage(page, `<div id="box">Box</div>`);

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const boxId = findNodeId(bp, (n) => n.t === 'div');

  const compileResult = await compile(
    {
      version: '1.0',
      intent: 'Paint box red',
      operations: [{ op: 'style', target: boxId, set: { color: 'red' } }],
    },
    bp
  );

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(true);
  expect(applyResp.undoDepth).toBe(1);

  // External script modifies style after apply
  await page.evaluate(() => {
    document.getElementById('box').style.setProperty('color', 'purple');
  });

  const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoResp.success).toBe(false);
  expect(undoResp.status).toBe('conflict');
  expect(undoResp.conflictCount).toBe(1);
  expect(undoResp.report.results[0].error.code).toBe('UNDO_STYLE_CONFLICT');
  expect(undoResp.canUndo).toBe(false);
  expect(undoResp.undoDepth).toBe(0);
  expect(await page.evaluate(() => document.getElementById('box').style.getPropertyValue('color'))).toBe('purple');
});

test('multiple applies undo in LIFO order and empty stack returns UNDO_STACK_EMPTY', async ({ page }) => {
  await setupExtensionPage(page, `<div id="box">Box</div>`);

  const emptyUndo = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(emptyUndo.success).toBe(false);
  expect(emptyUndo.code).toBe('UNDO_STACK_EMPTY');
  expect(emptyUndo.canUndo).toBe(false);
  expect(emptyUndo.undoDepth).toBe(0);

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const boxId = findNodeId(bp, (n) => n.t === 'div');

  const planA = await compile(
    {
      version: '1.0',
      intent: 'Step A',
      operations: [
        { op: 'style', target: boxId, set: { color: 'rgb(255, 0, 0)' } },
        { op: 'addClass', target: boxId, class: 'step-a' },
      ],
    },
    bp
  );
  const planB = await compile(
    {
      version: '1.0',
      intent: 'Step B',
      operations: [
        { op: 'style', target: boxId, set: { color: 'rgb(0, 128, 0)' } },
        { op: 'addClass', target: boxId, class: 'step-b' },
      ],
    },
    bp
  );

  expect((await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: planA } })).undoDepth).toBe(1);
  expect((await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: planB } })).undoDepth).toBe(2);

  const undoB = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoB.success).toBe(true);
  expect(undoB.undoDepth).toBe(1);
  expect(await page.evaluate(() => ({
    color: document.getElementById('box').style.getPropertyValue('color'),
    hasA: document.getElementById('box').classList.contains('step-a'),
    hasB: document.getElementById('box').classList.contains('step-b'),
  }))).toEqual({ color: 'rgb(255, 0, 0)', hasA: true, hasB: false });

  const undoA = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoA.success).toBe(true);
  expect(undoA.canUndo).toBe(false);
  expect(undoA.undoDepth).toBe(0);
  expect(await page.evaluate(() => ({
    hasStyle: document.getElementById('box').hasAttribute('style'),
    hasA: document.getElementById('box').classList.contains('step-a'),
  }))).toEqual({ hasStyle: false, hasA: false });
});

test('undo stack enforces maximum depth of 20 records', async ({ page }) => {
  await setupExtensionPage(page, `<div id="box">Box</div>`);

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const boxId = findNodeId(bp, (n) => n.t === 'div');

  for (let i = 1; i <= 22; i++) {
    const compileResult = await compile(
      {
        version: '1.0',
        intent: `Apply ${i}`,
        operations: [{ op: 'addClass', target: boxId, class: `batch-${i}` }],
      },
      bp
    );
    const resp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
    expect(resp.success).toBe(true);
    expect(resp.undoDepth).toBe(Math.min(i, 20));
  }

  for (let i = 22; i >= 3; i--) {
    const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
    expect(undoResp.success).toBe(true);
    expect(undoResp.undoDepth).toBe(i - 3);
    const hasClass = await page.evaluate((cls) => document.getElementById('box').classList.contains(cls), `batch-${i}`);
    expect(hasClass).toBe(false);
  }

  // Batches 1 and 2 were evicted when stack exceeded 20
  const remaining = await page.evaluate(() => ({
    has1: document.getElementById('box').classList.contains('batch-1'),
    has2: document.getElementById('box').classList.contains('batch-2'),
  }));
  expect(remaining).toEqual({ has1: true, has2: true });

  const afterEmpty = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(afterEmpty.success).toBe(false);
  expect(afterEmpty.code).toBe('UNDO_STACK_EMPTY');
});

test('duplicate content script injection preserves state and single listener', async ({ page }) => {
  await setupExtensionPage(page, `<div id="box">Box</div>`);
  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  expect(bp.meta.epoch).toBe(1);

  // Re-inject content.js (simulating popup executeScript)
  await page.addScriptTag({ path: contentScriptPath });

  expect(await page.evaluate(() => window.__testListeners.length)).toBe(1);
  const statusResp = await sendMsg(page, { type: 'GET_UNDO_STATUS' });
  expect(statusResp).toEqual({
    success: true,
    canUndo: false,
    undoDepth: 0,
    currentEpoch: 1,
    hasValidRegistry: true,
    topUndoVersion: null,
    topUndoRetryable: null,
    topUndoMovable: null,
  });
});

test('failed inspection invalidates previous inspection state while preserving undo record', async ({ page }) => {
  await setupExtensionPage(page, `<div id="box">Box</div>`);

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  expect(bp.meta.epoch).toBe(1);
  const boxId = findNodeId(bp, (n) => n.t === 'div');

  const compileResult = await compile(
    {
      version: '1.0',
      intent: 'Add class before failed reinspection',
      operations: [{ op: 'addClass', target: boxId, class: 'before-failed-inspect' }],
    },
    bp
  );

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(true);
  expect(applyResp.canUndo).toBe(true);
  expect(applyResp.undoDepth).toBe(1);
  expect(await page.evaluate(() => document.getElementById('box').classList.contains('before-failed-inspect'))).toBe(true);

  const failedInspectResp = await page.evaluate(async () => {
    const origInspector = globalThis.TransformerInspector;
    try {
      // Replace the global object because esbuild exports getter-only properties.
      globalThis.TransformerInspector = {};
      return await window.__sendContentMessage({ type: 'INSPECT_PAGE' });
    } finally {
      globalThis.TransformerInspector = origInspector;
    }
  });

  expect(failedInspectResp.success).toBe(false);
  expect(failedInspectResp.code).toBe('MISSING_INSPECTOR');

  const statusResp = await sendMsg(page, { type: 'GET_UNDO_STATUS' });
  expect(statusResp).toEqual({
    success: true,
    canUndo: true,
    undoDepth: 1,
    currentEpoch: 2,
    hasValidRegistry: false,
    topUndoVersion: 1,
    topUndoRetryable: null,
    topUndoMovable: null,
  });

  const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoResp.success).toBe(true);
  expect(undoResp.status).toBe('restored');
  expect(undoResp.canUndo).toBe(false);
  expect(undoResp.undoDepth).toBe(0);
  expect(await page.evaluate(() => document.getElementById('box').classList.contains('before-failed-inspect'))).toBe(false);
});

test('thrown undo exception preserves the undo record for retry', async ({ page }) => {
  await setupExtensionPage(page, `<div id="box">Box</div>`);

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const boxId = findNodeId(bp, (n) => n.t === 'div');

  const compileResult = await compile(
    {
      version: '1.0',
      intent: 'Apply style before throwing undo',
      operations: [{ op: 'style', target: boxId, set: { color: 'rgb(255, 0, 0)' } }],
    },
    bp
  );

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(true);
  expect(applyResp.canUndo).toBe(true);
  expect(applyResp.undoDepth).toBe(1);
  expect(await page.evaluate(() => document.getElementById('box').style.getPropertyValue('color'))).toBe('rgb(255, 0, 0)');

  const failedUndoResp = await page.evaluate(async () => {
    const origEngine = globalThis.TransformerEngine;
    try {
      // Replace the global object because esbuild exports getter-only properties.
      globalThis.TransformerEngine = {
        applyTransformation: origEngine.applyTransformation,
        undoTransformation() {
          throw new Error('Simulated undo failure');
        },
      };
      return await window.__sendContentMessage({ type: 'UNDO_LAST' });
    } finally {
      globalThis.TransformerEngine = origEngine;
    }
  });

  expect(failedUndoResp.success).toBe(false);
  expect(failedUndoResp.code).toBe('UNDO_EXECUTION_ERROR');
  expect(failedUndoResp.undoDepth).toBe(1);
  expect(failedUndoResp.canUndo).toBe(true);

  const retryUndoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(retryUndoResp.success).toBe(true);
  expect(retryUndoResp.status).toBe('restored');
  expect(retryUndoResp.undoDepth).toBe(0);
  expect(retryUndoResp.canUndo).toBe(false);
  expect(await page.evaluate(() => document.getElementById('box').hasAttribute('style'))).toBe(false);
});
