const { test, expect } = require('playwright/test');
const path = require('node:path');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const structuralBundlePath = path.resolve(__dirname, '../content/structural-engine.bundle.js');
const mixedBundlePath = path.resolve(__dirname, '../content/mixed-engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');
const TEST_URL = 'https://mixed-runtime-test.example/';

let compilerPromise = null;
function loadCompiler() {
  if (!compilerPromise) {
    compilerPromise = import('./transform-compiler.js');
  }
  return compilerPromise;
}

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

test('1. V3 success and undo: globals, colorScheme, group, shorthand style, class, and attr on original + owned targets', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0" class="old-cls" data-tag="orig">Lead</p><article id="a1" style="margin-top: 4px; margin-right: 6px; margin-bottom: 8px; margin-left: 10px;">One</article><article id="a2">Two</article><article id="a3">Three</article></main>`
  );

  const inspectRes = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(inspectRes.success).toBe(true);
  const a1Id = findIdByText(inspectRes.data, 'One');
  const a2Id = findIdByText(inspectRes.data, 'Two');

  const applyRes = await page.evaluate(({ a1Id, a2Id, epoch, host }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      expectedEpoch: epoch,
      expectedHost: host,
      plan: {
        version: '2.0',
        intent: 'Mixed global, structural, shorthand, class, and attr transformation',
        global: {
          colorScheme: 'dark',
          cssVariables: {
            '--tx-accent': 'rgb(20, 120, 220)',
          },
        },
        operations: [
          { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
          { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '16px', backgroundColor: 'rgb(24, 24, 32)' } },
          { operationId: 'op3', op: 'style', targetId: a1Id, set: { margin: '12px', color: 'rgb(230, 230, 240)' } },
          { operationId: 'op4', op: 'addClass', targetId: a1Id, class: 'tx-card' },
          { operationId: 'op5', op: 'setAttr', targetId: 'c1', attrs: { 'aria-label': 'Grouped Cards' } },
          { operationId: 'op6', op: 'setAttr', targetId: a1Id, attrs: { 'data-component': 'card' } },
        ],
      },
    },
  }), { a1Id, a2Id, epoch: inspectRes.data.meta.epoch, host: inspectRes.data.meta.host });

  expect(applyRes.success).toBe(true);
  expect(applyRes.status).toBe('applied');
  expect(applyRes.createdCount).toBe(1);
  expect(applyRes.movedCount).toBe(2);
  expect(applyRes.visualCount).toBeGreaterThanOrEqual(4);
  expect(applyRes.globalCount).toBe(2);
  expect(applyRes.createdContainerIds).toEqual(['c1']);
  expect(applyRes.canUndo).toBe(true);
  expect(applyRes.undoDepth).toBe(1);
  expect(applyRes.topUndoVersion).toBe(3);
  expect(applyRes.topUndoRetryable).toBe(true);
  expect(applyRes.topUndoMovable).toBe(true);
  expect(applyRes.report.schemaVersion).toBe(3);
  expect(applyRes.report.hasUndoRecord).toBe(true);
  expect(collectForbiddenKeys(applyRes)).toEqual([]);

  const afterState = await page.evaluate(() => {
    const main = document.getElementById('main');
    const wrapper = main.children[1];
    const a1 = document.getElementById('a1');
    return {
      colorScheme: document.documentElement.style.colorScheme,
      cssVar: document.documentElement.style.getPropertyValue('--tx-accent'),
      mainChildren: Array.from(main.children).map((el) => el.id || el.localName),
      wrapperChildren: Array.from(wrapper.children).map((el) => el.id),
      wrapperRole: wrapper.getAttribute('role'),
      wrapperAriaLabel: wrapper.getAttribute('aria-label'),
      wrapperPaddingTop: wrapper.style.paddingTop,
      a1MarginTop: a1.style.marginTop,
      a1MarginLeft: a1.style.marginLeft,
      a1Color: a1.style.color,
      a1HasClass: a1.classList.contains('tx-card'),
      a1DataAttr: a1.getAttribute('data-component'),
    };
  });

  expect(afterState).toEqual({
    colorScheme: 'dark',
    cssVar: 'rgb(20, 120, 220)',
    mainChildren: ['p0', 'section', 'a3'],
    wrapperChildren: ['a1', 'a2'],
    wrapperRole: 'region',
    wrapperAriaLabel: 'Grouped Cards',
    wrapperPaddingTop: '16px',
    a1MarginTop: '12px',
    a1MarginLeft: '12px',
    a1Color: 'rgb(230, 230, 240)',
    a1HasClass: true,
    a1DataAttr: 'card',
  });

  const undoStatus = await page.evaluate(() => window.__sendContentMessage({ type: 'GET_UNDO_STATUS' }));
  expect(undoStatus.topUndoVersion).toBe(3);
  expect(undoStatus.undoDepth).toBe(1);

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.undoDepth).toBe(0);
  expect(undoRes.topUndoVersion).toBeNull();
  expect(undoRes.report.schemaVersion).toBe(3);
  expect(undoRes.report.hasResidualUndoRecord).toBe(false);
  expect(undoRes.report.resolvedSummary.length).toBeGreaterThan(0);
  expect(collectForbiddenKeys(undoRes)).toEqual([]);

  const undoneState = await page.evaluate(() => {
    const a1 = document.getElementById('a1');
    return {
      colorScheme: document.documentElement.style.colorScheme,
      cssVar: document.documentElement.style.getPropertyValue('--tx-accent'),
      mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
      a1MarginTop: a1.style.marginTop,
      a1MarginRight: a1.style.marginRight,
      a1MarginBottom: a1.style.marginBottom,
      a1MarginLeft: a1.style.marginLeft,
      a1Color: a1.style.color,
      a1HasClass: a1.classList.contains('tx-card'),
      a1DataAttr: a1.getAttribute('data-component'),
    };
  });

  expect(undoneState).toEqual({
    colorScheme: '',
    cssVar: '',
    mainChildren: ['p0', 'a1', 'a2', 'a3'],
    a1MarginTop: '4px',
    a1MarginRight: '6px',
    a1MarginBottom: '8px',
    a1MarginLeft: '10px',
    a1Color: '',
    a1HasClass: false,
    a1DataAttr: null,
  });
});

test('2. Partial execution and rollback: clean rollback leaves no undo record; conflicted rollback retains residual record', async ({ page }) => {
  // 2a. Clean automatic rollback triggered by real-Chromium computed-style regression (display: none via class).
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`,
    `.tx-hide-it { display: none !important; }`
  );

  const i1 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(i1.data, 'One');
  const a2Id = findIdByText(i1.data, 'Two');

  const rbClean = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Trigger real runtime display:none regression',
        global: { cssVariables: { '--tx-rb': 'rgb(1, 2, 3)' } },
        operations: [
          { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
          { operationId: 'op2', op: 'addClass', targetId: a1Id, class: 'tx-hide-it' },
        ],
      },
    },
  }), { a1Id, a2Id });

  expect(rbClean.success).toBe(false);
  expect(rbClean.status).toBe('rolled-back');
  expect(rbClean.code).toBe('RUNTIME_PRESERVATION_VIOLATION');
  expect(rbClean.report.hasUndoRecord).toBe(false);
  expect(rbClean.undoDepth).toBe(0);
  expect(rbClean.topUndoVersion).toBeNull();
  expect(rbClean.report.verification.findings.some((f) => f.code === 'RUNTIME_DISPLAY_NONE')).toBe(true);
  expect(collectForbiddenKeys(rbClean)).toEqual([]);

  const cleanDom = await page.evaluate(() => ({
    children: Array.from(document.getElementById('main').children).map((el) => el.id),
    a1Hidden: document.getElementById('a1').classList.contains('tx-hide-it'),
    cssVar: document.documentElement.style.getPropertyValue('--tx-rb'),
  }));
  expect(cleanDom).toEqual({
    children: ['a1', 'a2'],
    a1Hidden: false,
    cssVar: '',
  });

  // 2b. Conflicted rollback: external child added inside wrapper W before rollback runs -> partial + residual undo record.
  await page.evaluate(() => {
    const origSetAttr = Element.prototype.setAttribute;
    window.__injectOnHide = true;
    Element.prototype.setAttribute = function (...args) {
      return origSetAttr.apply(this, args);
    };
    const origAdd = DOMTokenList.prototype.add;
    DOMTokenList.prototype.add = function (...tokens) {
      const res = origAdd.apply(this, tokens);
      if (window.__injectOnHide && tokens.includes('tx-hide-it')) {
        window.__injectOnHide = false;
        const w = document.getElementById('main').children[0];
        const ext = document.createElement('span');
        ext.id = 'ext-rollback-blocker';
        w.appendChild(ext);
        DOMTokenList.prototype.add = origAdd;
      }
      return res;
    };
  });

  const rbPartial = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Trigger conflicted rollback',
        operations: [
          { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
          { operationId: 'op2', op: 'addClass', targetId: a1Id, class: 'tx-hide-it' },
        ],
      },
    },
  }), { a1Id, a2Id });

  expect(rbPartial.success).toBe(false);
  expect(rbPartial.status).toBe('partial');
  expect(rbPartial.report.hasUndoRecord).toBe(true);
  expect(rbPartial.canUndo).toBe(true);
  expect(rbPartial.undoDepth).toBe(1);
  expect(rbPartial.topUndoVersion).toBe(3);
  expect(collectForbiddenKeys(rbPartial)).toEqual([]);

  // External child MUST still be preserved inside W.
  const partialDom = await page.evaluate(() => ({
    blockerExists: Boolean(document.getElementById('ext-rollback-blocker')),
    a1Hidden: document.getElementById('a1').classList.contains('tx-hide-it'),
  }));
  expect(partialDom).toEqual({ blockerExists: true, a1Hidden: false });
});

test('3. Residual undo and retry: external edit preserved, residual V3 stays on top, retry completes', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(ins.data, 'One');
  const a2Id = findIdByText(ins.data, 'Two');

  const applyRes = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Group and style',
        operations: [
          { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' },
          { operationId: 'op2', op: 'style', targetId: a1Id, set: { color: 'rgb(200, 0, 0)' } },
        ],
      },
    },
  }), { a1Id, a2Id });
  expect(applyRes.success).toBe(true);

  // External site edit: inject child inside W AND overwrite inline color on a1.
  await page.evaluate(() => {
    const w = document.getElementById('main').children[0];
    const x = document.createElement('span');
    x.id = 'site-x';
    w.appendChild(x);
    document.getElementById('a1').style.color = 'rgb(0, 128, 0)';
  });

  const u1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u1.success).toBe(false);
  expect(['partial', 'conflict']).toContain(u1.status);
  expect(u1.undoDepth).toBe(1);
  expect(u1.topUndoVersion).toBe(3);
  expect(u1.topUndoRetryable).toBe(true);
  expect(u1.report.hasResidualUndoRecord).toBe(true);
  expect(collectForbiddenKeys(u1)).toEqual([]);

  const midState = await page.evaluate(() => ({
    siteXPresent: Boolean(document.getElementById('site-x')),
    a1Color: document.getElementById('a1').style.color,
  }));
  expect(midState).toEqual({ siteXPresent: true, a1Color: 'rgb(0, 128, 0)' });

  // Remove interference (restore a1 color to Transformer's expected value and remove site-x).
  await page.evaluate(() => {
    document.getElementById('site-x').remove();
    document.getElementById('a1').style.color = 'rgb(200, 0, 0)';
  });

  const u2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(u2.success).toBe(true);
  expect(u2.status).toBe('restored');
  expect(u2.undoDepth).toBe(0);
  expect(u2.topUndoVersion).toBeNull();
  expect(u2.report.hasResidualUndoRecord).toBe(false);
  expect(u2.report.resolvedSummary.length).toBeGreaterThanOrEqual(3);

  const finalState = await page.evaluate(() => ({
    children: Array.from(document.getElementById('main').children).map((el) => el.id),
    a1Color: document.getElementById('a1').style.color,
  }));
  expect(finalState).toEqual({ children: ['a1', 'a2'], a1Color: '' });
});

test('4. V1/V2/V3 strict LIFO: V3 conflict blocks V2 and V1 until V3 resolves', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><p id="p0">Lead</p><article id="a1">One</article><article id="a2">Two</article><article id="a3">Three</article><article id="a4">Four</article></main>`
  );
  const { compilePlan } = await loadCompiler();

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const p0Id = findIdByText(ins.data, 'Lead');
  const a1Id = findIdByText(ins.data, 'One');
  const a2Id = findIdByText(ins.data, 'Two');
  const a3Id = findIdByText(ins.data, 'Three');
  const a4Id = findIdByText(ins.data, 'Four');

  // 1. V1 on p0
  const v1Compile = compilePlan(
    { version: '1.0', intent: 'V1 color', operations: [{ op: 'style', target: p0Id, set: { color: 'rgb(255, 0, 0)' } }] },
    ins.data
  );
  const r1 = await page.evaluate((cr) => window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult: cr } }), v1Compile);
  expect(r1.undoDepth).toBe(1);
  expect(r1.topUndoVersion).toBe(1);

  // 2. V2 group on a1, a2
  const r2 = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'V2 group',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
      },
    },
  }), { a1Id, a2Id });
  expect(r2.undoDepth).toBe(2);
  expect(r2.topUndoVersion).toBe(2);

  // 3. V3 mixed on a3, a4
  const r3 = await page.evaluate(({ a3Id, a4Id }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'V3 mixed',
        operations: [
          { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a3Id, a4Id], anchor: a3Id, placement: 'before' },
          { operationId: 'op2', op: 'style', targetId: a3Id, set: { color: 'rgb(0, 0, 255)' } },
        ],
      },
    },
  }), { a3Id, a4Id });
  expect(r3.undoDepth).toBe(3);
  expect(r3.topUndoVersion).toBe(3);

  // Block V3 undo with an external child inside V3's wrapper.
  await page.evaluate(() => {
    const wV3 = document.getElementById('main').children[2];
    const blk = document.createElement('span');
    blk.id = 'v3-blocker';
    wV3.appendChild(blk);
  });

  const uBlocked = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uBlocked.success).toBe(false);
  expect(uBlocked.undoDepth).toBe(3);
  expect(uBlocked.topUndoVersion).toBe(3);
  // V1 and V2 effects remain untouched.
  expect(await page.evaluate(() => document.getElementById('p0').style.color)).toBe('rgb(255, 0, 0)');
  expect(await page.evaluate(() => document.getElementById('main').children[1].localName)).toBe('div');

  // Resolve V3 -> unlocks V2 -> unlocks V1.
  await page.evaluate(() => document.getElementById('v3-blocker').remove());
  const uV3 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uV3.success).toBe(true);
  expect(uV3.undoDepth).toBe(2);
  expect(uV3.topUndoVersion).toBe(2);

  const uV2 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uV2.success).toBe(true);
  expect(uV2.undoDepth).toBe(1);
  expect(uV2.topUndoVersion).toBe(1);

  const uV1 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uV1.success).toBe(true);
  expect(uV1.undoDepth).toBe(0);
  expect(uV1.topUndoVersion).toBeNull();
  expect(await page.evaluate(() => ({
    children: Array.from(document.getElementById('main').children).map((el) => el.id),
    p0Color: document.getElementById('p0').style.color,
    a3Color: document.getElementById('a3').style.color,
  }))).toEqual({
    children: ['p0', 'a1', 'a2', 'a3', 'a4'],
    p0Color: '',
    a3Color: '',
  });
});

test('5. Reinspection, duplicate injection, and cross-version ownership (V2 <-> V3)', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article><article id="a3">Three</article><article id="a4">Four</article></main>`
  );

  const i1 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(i1.data, 'One');
  const a2Id = findIdByText(i1.data, 'Two');

  const v3Apply = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'V3 group',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
      },
    },
  }), { a1Id, a2Id });
  expect(v3Apply.success).toBe(true);

  await page.evaluate(() => {
    window.__prevMixed = globalThis.TransformerMixedEngine;
    window.__prevStruct = globalThis.TransformerStructuralEngine;
    window.__prevListeners = window.__testListeners.length;
  });

  // Duplicate injection of all 5 scripts in manifest order.
  await page.addScriptTag({ path: inspectorBundlePath });
  await page.addScriptTag({ path: engineBundlePath });
  await page.addScriptTag({ path: structuralBundlePath });
  await page.addScriptTag({ path: mixedBundlePath });
  await page.addScriptTag({ path: contentScriptPath });

  const afterDup = await page.evaluate(async () => ({
    sameMixed: globalThis.TransformerMixedEngine === window.__prevMixed,
    sameStruct: globalThis.TransformerStructuralEngine === window.__prevStruct,
    sameListeners: window.__testListeners.length === window.__prevListeners,
    status: await window.__sendContentMessage({ type: 'GET_UNDO_STATUS' }),
  }));
  expect(afterDup.sameMixed).toBe(true);
  expect(afterDup.sameStruct).toBe(true);
  expect(afterDup.sameListeners).toBe(true);
  expect(afterDup.status.undoDepth).toBe(1);
  expect(afterDup.status.topUndoVersion).toBe(3);

  // Reinspect advances epoch.
  const i2 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(i2.data.meta.epoch).toBe(2);

  // Stale epoch and host mismatch fail.
  const stale = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      expectedEpoch: 1,
      plan: { version: '2.0', intent: 'stale', operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }] },
    },
  }), findIdByText(i2.data, 'Three'));
  expect(stale.success).toBe(false);
  expect(stale.code).toBe('STALE_INSPECTION');

  const badHost = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      expectedHost: 'wrong.example',
      plan: { version: '2.0', intent: 'host', operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }] },
    },
  }), findIdByText(i2.data, 'Three'));
  expect(badHost.success).toBe(false);
  expect(badHost.code).toBe('HOST_MISMATCH');

  // Cross-version ownership: V2 MUST recognize V3-created container.
  const v2NestInV3 = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Try V2 nesting inside V3 wrapper',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }],
      },
    },
  }), findIdByText(i2.data, 'One'));
  expect(v2NestInV3.success).toBe(false);
  expect(v2NestInV3.code).toBe('MAX_ADDED_DEPTH_EXCEEDED');

  // Existing V3 undo still works after reinspection.
  const uV3 = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(uV3.success).toBe(true);
  expect(uV3.undoDepth).toBe(0);

  // Cross-version ownership reverse: V2 creates container -> reinspect -> V3 MUST recognize V2-created container.
  const i3 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const v2Apply = await page.evaluate(({ a3Id, a4Id }) => window.__sendContentMessage({
    type: 'APPLY_STRUCTURAL_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'V2 group',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a3Id, a4Id], anchor: a3Id, placement: 'before' }],
      },
    },
  }), { a3Id: findIdByText(i3.data, 'Three'), a4Id: findIdByText(i3.data, 'Four') });
  expect(v2Apply.success).toBe(true);

  const i4 = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const v3NestInV2 = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Try V3 nesting inside V2 wrapper',
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: id, placement: 'before' }],
      },
    },
  }), findIdByText(i4.data, 'Three'));
  expect(v3NestInV2.success).toBe(false);
  expect(v3NestInV2.code).toBe('MAX_ADDED_DEPTH_EXCEEDED');
});

test('6. JSON-safe responses and boundary failures: unsupported ops, missing engine, thrown/malformed undo, throwing getters', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(ins.data, 'One');
  const a2Id = findIdByText(ins.data, 'Two');

  // Unsupported op rejected before mutation.
  const unsup = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Unsupported move op',
        operations: [{ operationId: 'op1', op: 'move', targetId: id, anchor: id, placement: 'before' }],
      },
    },
  }), a1Id);
  expect(unsup.success).toBe(false);
  expect(unsup.code).toBe('UNSUPPORTED_MIXED_OPERATION');
  expect(collectForbiddenKeys(unsup)).toEqual([]);

  // Throwing getter on payload.plan is caught cleanly.
  const throwingPlan = await page.evaluate(() => {
    const payload = {};
    Object.defineProperty(payload, 'plan', {
      enumerable: true,
      get() { throw new Error('boom getter'); },
    });
    return window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload });
  });
  expect(throwingPlan.success).toBe(false);
  expect(throwingPlan.code).toBe('APPLY_MIXED_EXECUTION_ERROR');

  // Missing mixed engine on apply.
  const missingApply = await page.evaluate(({ a1Id, a2Id }) => {
    const saved = globalThis.TransformerMixedEngine;
    globalThis.TransformerMixedEngine = undefined;
    return window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: {
        plan: {
          version: '2.0',
          intent: 'Group',
          operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
        },
      },
    }).finally(() => { globalThis.TransformerMixedEngine = saved; });
  }, { a1Id, a2Id });
  expect(missingApply.success).toBe(false);
  expect(missingApply.code).toBe('MISSING_MIXED_ENGINE');

  // Valid apply for undo boundary tests.
  const ok = await page.evaluate(({ a1Id, a2Id }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Group',
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [a1Id, a2Id], anchor: a1Id, placement: 'before' }],
      },
    },
  }), { a1Id, a2Id });
  expect(ok.success).toBe(true);
  expect(collectForbiddenKeys(ok)).toEqual([]);

  // Missing mixed engine on undo preserves top record.
  const missingUndo = await page.evaluate(() => {
    const saved = globalThis.TransformerMixedEngine;
    globalThis.TransformerMixedEngine = undefined;
    return window.__sendContentMessage({ type: 'UNDO_LAST' })
      .finally(() => { globalThis.TransformerMixedEngine = saved; });
  });
  expect(missingUndo.success).toBe(false);
  expect(missingUndo.code).toBe('MISSING_MIXED_ENGINE');
  expect(missingUndo.undoDepth).toBe(1);
  expect(missingUndo.topUndoVersion).toBe(3);

  // Thrown V3 undo preserves top record.
  const thrownUndo = await page.evaluate(() => {
    const orig = globalThis.TransformerMixedEngine;
    globalThis.TransformerMixedEngine = {
      applyMixedPlan: orig.applyMixedPlan,
      undoMixedTransformation: () => { throw new Error('mixed undo boom'); },
    };
    return window.__sendContentMessage({ type: 'UNDO_LAST' })
      .finally(() => { globalThis.TransformerMixedEngine = orig; });
  });
  expect(thrownUndo.success).toBe(false);
  expect(thrownUndo.code).toBe('UNDO_EXECUTION_ERROR');
  expect(thrownUndo.undoDepth).toBe(1);
  expect(thrownUndo.topUndoVersion).toBe(3);

  // Malformed undo report (missing undoRecord) preserves top record.
  const malformedUndo = await page.evaluate(() => {
    const orig = globalThis.TransformerMixedEngine;
    globalThis.TransformerMixedEngine = {
      applyMixedPlan: orig.applyMixedPlan,
      undoMixedTransformation: () => ({ success: true, status: 'restored' }),
    };
    return window.__sendContentMessage({ type: 'UNDO_LAST' })
      .finally(() => { globalThis.TransformerMixedEngine = orig; });
  });
  expect(malformedUndo.success).toBe(false);
  expect(malformedUndo.code).toBe('MALFORMED_UNDO_REPORT');
  expect(malformedUndo.undoDepth).toBe(1);
  expect(malformedUndo.topUndoVersion).toBe(3);

  // Malformed non-null residual undoRecord preserves top record.
  const malformedResidual = await page.evaluate(() => {
    const orig = globalThis.TransformerMixedEngine;
    globalThis.TransformerMixedEngine = {
      applyMixedPlan: orig.applyMixedPlan,
      undoMixedTransformation: () => ({ success: false, status: 'partial', undoRecord: { bogus: true } }),
    };
    return window.__sendContentMessage({ type: 'UNDO_LAST' })
      .finally(() => { globalThis.TransformerMixedEngine = orig; });
  });
  expect(malformedResidual.success).toBe(false);
  expect(malformedResidual.code).toBe('MALFORMED_UNDO_REPORT');
  expect(malformedResidual.undoDepth).toBe(1);
  expect(malformedResidual.topUndoVersion).toBe(3);

  // Real undo still succeeds after all boundary failures.
  const finalUndo = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(finalUndo.success).toBe(true);
  expect(finalUndo.undoDepth).toBe(0);
  expect(collectForbiddenKeys(finalUndo)).toEqual([]);
});

test('7. Direct oversized APPLY_MIXED_PLAN fails before first DOM mutation in Chromium', async ({ page }) => {
  await setupRuntimePage(
    page,
    `<main id="main"><article id="a1">One</article><article id="a2">Two</article></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const a1Id = findIdByText(ins.data, 'One');

  const tooManyOpsRes = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Oversized ops count',
        operations: Array.from({ length: 151 }, (_, i) => ({
          operationId: `op${i + 1}`,
          op: 'style',
          targetId: id,
          set: { color: 'rgb(200, 10, 10)' },
        })),
      },
    },
  }), a1Id);

  expect(tooManyOpsRes.success).toBe(false);
  expect(tooManyOpsRes.code).toBe('MAX_OPERATIONS_EXCEEDED');
  expect(tooManyOpsRes.report.phase).toBe('preflight');
  expect(tooManyOpsRes.undoDepth).toBe(0);
  expect(collectForbiddenKeys(tooManyOpsRes)).toEqual([]);

  const tooManyBytesRes = await page.evaluate((id) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'x'.repeat(270000),
        global: { colorScheme: 'dark' },
        operations: [{ operationId: 'op1', op: 'style', targetId: id, set: { color: 'rgb(200, 10, 10)' } }],
      },
    },
  }), a1Id);

  expect(tooManyBytesRes.success).toBe(false);
  expect(tooManyBytesRes.code).toBe('MAX_PLAN_BYTES_EXCEEDED');
  expect(tooManyBytesRes.report.phase).toBe('preflight');
  expect(tooManyBytesRes.undoDepth).toBe(0);

  const domAfter = await page.evaluate(() => ({
    children: Array.from(document.getElementById('main').children).map((el) => el.id),
    a1Color: document.getElementById('a1').style.color,
    colorScheme: document.documentElement.style.colorScheme,
  }));
  expect(domAfter).toEqual({
    children: ['a1', 'a2'],
    a1Color: '',
    colorScheme: '',
  });
});
