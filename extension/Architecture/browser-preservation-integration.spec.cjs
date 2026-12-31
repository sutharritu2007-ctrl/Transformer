const { test, expect } = require('playwright/test');
const path = require('node:path');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');
const TEST_URL = 'https://preservation-test.example/';

let modulesPromise = null;
function loadModules() {
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import('./serialize.js'),
      import('./transform-plan.js'),
      import('./transform-compiler.js'),
    ]).then(([serializeMod, planMod, compilerMod]) => ({
      toPlannerView: serializeMod.toPlannerView,
      validatePlan: planMod.validatePlan,
      PLAN_VERSION: planMod.PLAN_VERSION,
      compilePlan: compilerMod.compilePlan,
      serializeCompileResult: compilerMod.serializeCompileResult,
      deserializeCompileResult: compilerMod.deserializeCompileResult,
    }));
  }
  return modulesPromise;
}

/**
 * Boot a real Chromium page at TEST_URL with the real bundled Inspector,
 * bundled Engine, and content.js wired to a strict JSON-serializing
 * chrome.runtime.onMessage harness.
 */
async function setupExtensionPage(page, bodyHtml, headHtml = '', htmlStyle = '--existing: #333333;') {
  await page.route(TEST_URL, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en" style="${htmlStyle}"><head><meta charset="utf-8">${headHtml}</head><body>${bodyHtml}</body></html>`,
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

function findNodeId(blueprint, matcher) {
  for (const [id, node] of Object.entries(blueprint.nodes || {})) {
    if (matcher(node, id)) return id;
  }
  throw new Error('Matching node not found in blueprint');
}

async function runPlannerAndCompilerPipeline(plan, rawBlueprint) {
  const {
    toPlannerView,
    validatePlan,
    compilePlan,
    serializeCompileResult,
    deserializeCompileResult,
  } = await loadModules();
  const plannerBlueprint = toPlannerView(rawBlueprint);
  const validation = validatePlan(plan);
  if (!validation.valid) {
    return { plannerBlueprint, validation, compileResult: null };
  }
  const compiled = compilePlan(plan, plannerBlueprint);
  const wire = serializeCompileResult(compiled);
  const deserialized = deserializeCompileResult(wire);
  return {
    plannerBlueprint,
    validation,
    compileResult: JSON.parse(JSON.stringify(deserialized)),
  };
}

function buildCraftedCompileResult(epoch, host, instructions, global = {}, extra = {}) {
  return {
    success: true,
    blueprintMetadata: {
      version: '0.1',
      epoch,
      host,
      title: 'Crafted',
      viewport: [1200, 900],
      colorScheme: 'light',
      root: 'e1',
      elementCount: 1,
    },
    global,
    instructions,
    diagnostics: [],
    ...extra,
  };
}

test('full pipeline preserves metadata isolation and enforces trusted tiers in Chromium', async ({ page }) => {
  await setupExtensionPage(
    page,
    `
      <header id="hdr"><h1>Heading</h1></header>
      <main id="main">
        <p id="lead">Meaningful paragraph content</p>
        <button id="cta" type="button">Action</button>
        <img id="empty-alt-img" alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">
        <iframe id="fr" title="Frame"></iframe>
        <input id="pw" type="password" aria-label="Password">
        <span id="dec" aria-hidden="true"></span>
      </main>
    `,
    `<style>
      #hdr, #main, #lead { display: block; padding: 8px; }
      #cta { padding: 8px 16px; }
      #empty-alt-img { width: 24px; height: 24px; display: block; }
    </style>`
  );

  // 1. Direct real Inspector call confirms registry holds trusted targetMeta while blueprint does not.
  const directMeta = await page.evaluate(() => {
    const res = globalThis.TransformerInspector.inspect({ epoch: 99 });
    const hasMetaOnBlueprint = 'targetMeta' in res.blueprint;
    const find = (tag, pred = () => true) => {
      for (const [id, n] of Object.entries(res.blueprint.nodes)) {
        if (n.t === tag && pred(n, id)) return id;
      }
      return null;
    };
    const h1Id = find('h1');
    const btnId = find('button');
    const imgId = find('img');
    const mainId = find('main');
    const iframeId = find('iframe');
    const pwId = find('input');
    return {
      hasMetaOnBlueprint,
      h1Meta: res.registry.getMeta(h1Id),
      btnMeta: res.registry.getMeta(btnId),
      imgMeta: res.registry.getMeta(imgId),
      mainMeta: res.registry.getMeta(mainId),
      iframeMeta: res.registry.getMeta(iframeId),
      pwMeta: res.registry.getMeta(pwId),
    };
  });

  expect(directMeta.hasMetaOnBlueprint).toBe(false);
  expect(directMeta.h1Meta.tier).toBe('content-bearing');
  expect(directMeta.btnMeta.tier).toBe('interactive');
  expect(directMeta.mainMeta.tier).toBe('structural-container');
  // Stage 3D.2B.2: empty-alt img must NEVER be classified decorative.
  expect(directMeta.imgMeta.tier).not.toBe('decorative');
  expect(directMeta.iframeMeta.protect).toBe('frame');
  expect(directMeta.pwMeta.protect).toBe('sensitive');

  // 2. Full content-script INSPECT_PAGE -> validatePlan -> compilePlan -> serialize -> deserialize -> APPLY_PLAN -> UNDO_LAST
  const inspectResp = await sendMsg(page, { type: 'INSPECT_PAGE' });
  expect(inspectResp.success).toBe(true);
  const bp = inspectResp.data;
  expect('targetMeta' in bp).toBe(false);
  const leadId = findNodeId(bp, (n) => n.t === 'p');
  const btnId = findNodeId(bp, (n) => n.t === 'button');
  const h1Id = findNodeId(bp, (n) => n.t === 'h1');
  const mainId = findNodeId(bp, (n) => n.t === 'main');

  const safePipeline = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Safe contrast-preserving visual polish',
      operations: [
        { op: 'style', target: leadId, set: { color: 'rgb(15, 23, 42)', backgroundColor: 'rgb(241, 245, 249)' } },
        { op: 'style', target: btnId, set: { borderRadius: '6px' } },
      ],
    },
    bp
  );
  expect('diag' in safePipeline.plannerBlueprint).toBe(false);
  expect(safePipeline.validation.valid).toBe(true);
  expect(safePipeline.compileResult.success).toBe(true);

  const applySafe = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: safePipeline.compileResult } });
  expect(applySafe.success).toBe(true);
  expect(applySafe.status).toBe('applied');
  expect(applySafe.report.verification.status).toBe('passed');
  expect(applySafe.canUndo).toBe(true);
  expect(applySafe.undoDepth).toBe(1);

  const undoSafe = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(undoSafe.success).toBe(true);
  expect(undoSafe.status).toBe('restored');
  expect(undoSafe.undoDepth).toBe(0);

  // 3. Crafted CompileResults bypassing the compiler are rejected atomically by engine preflight.
  const craftedCases = [
    buildCraftedCompileResult(
      bp.meta.epoch,
      bp.meta.host,
      [{ id: 'style-1', sourceIndex: 0, order: 0, type: 'style', targetId: h1Id, payload: { display: 'none' } }],
      {},
      { targetMeta: { [h1Id]: { tier: 'decorative', protect: null, complete: true, hasOwnText: false } } }
    ),
    buildCraftedCompileResult(bp.meta.epoch, bp.meta.host, [
      { id: 'style-1', sourceIndex: 0, order: 0, type: 'style', targetId: mainId, payload: { width: '0px' } },
      { id: 'style-2', sourceIndex: 1, order: 1, type: 'style', targetId: mainId, payload: { overflow: 'hidden' } },
    ]),
    buildCraftedCompileResult(bp.meta.epoch, bp.meta.host, [], {
      cssVariables: { '--a': 'var(--b)', '--b': 'var(--a)' },
    }),
    buildCraftedCompileResult(bp.meta.epoch, bp.meta.host, [
      { id: 'setAttr-1', sourceIndex: 0, order: 0, type: 'setAttr', targetId: btnId, payload: { name: 'aria-hidden', value: 'true' } },
    ]),
    buildCraftedCompileResult(bp.meta.epoch, bp.meta.host, [
      { id: 'setAttr-1', sourceIndex: 0, order: 0, type: 'setAttr', targetId: btnId, payload: { name: 'aria-disabled', value: 'true' } },
    ]),
    buildCraftedCompileResult(bp.meta.epoch, bp.meta.host, [
      { id: 'removeAttr-1', sourceIndex: 0, order: 0, type: 'removeAttr', targetId: btnId, payload: { name: 'aria-label' } },
      { id: 'setAttr-1', sourceIndex: 1, order: 1, type: 'setAttr', targetId: btnId, payload: { name: 'tabindex', value: '-1' } },
    ]),
  ];

  for (const crafted of craftedCases) {
    const resp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: crafted } });
    expect(resp.success).toBe(false);
    expect(resp.report.phase).toBe('preflight');
    expect(resp.report.error.code).toBe('PRESERVATION_POLICY_VIOLATION');
    expect(resp.canUndo).toBe(false);
    expect(resp.undoDepth).toBe(0);
  }

  // Confirm DOM remained completely untouched by every rejected crafted payload.
  const untouched = await page.evaluate(() => ({
    h1HasStyle: document.querySelector('h1').hasAttribute('style'),
    mainHasStyle: document.getElementById('main').hasAttribute('style'),
    btnAriaHidden: document.getElementById('cta').getAttribute('aria-hidden'),
    btnAriaDisabled: document.getElementById('cta').getAttribute('aria-disabled'),
    btnTabindex: document.getElementById('cta').getAttribute('tabindex'),
    htmlHasVarA: document.documentElement.style.getPropertyValue('--a'),
  }));
  expect(untouched).toEqual({
    h1HasStyle: false,
    mainHasStyle: false,
    btnAriaHidden: null,
    btnAriaDisabled: null,
    btnTabindex: null,
    htmlHasVarA: '',
  });
});

test('missing or throwing registry.getMeta fails closed with zero decorative exemption', async ({ page }) => {
  await setupExtensionPage(page, `<div id="card" style="width: 200px; height: 60px;">Card</div>`);

  const outcome = await page.evaluate(() => {
    const { blueprint, registry } = globalThis.TransformerInspector.inspect({ epoch: 1 });
    const cardId = Object.keys(blueprint.nodes).find((id) => blueprint.nodes[id].t === 'div');
    const crafted = {
      success: true,
      blueprintMetadata: {
        version: '0.1',
        epoch: 1,
        host: location.hostname,
        title: 'Test',
        viewport: [1200, 900],
        colorScheme: 'light',
        root: 'e1',
        elementCount: 1,
      },
      global: {},
      instructions: [
        { id: 'style-1', sourceIndex: 0, order: 0, type: 'style', targetId: cardId, payload: { display: 'none' } },
      ],
      diagnostics: [],
    };

    const noMetaRegistry = {
      epoch: registry.epoch,
      resolve: (id) => registry.resolve(id),
    };
    const rMissing = globalThis.TransformerEngine.applyTransformation(crafted, {
      registry: noMetaRegistry,
      expectedEpoch: 1,
      expectedHost: location.hostname,
      rootElement: document.documentElement,
    });

    const throwingMetaRegistry = {
      epoch: registry.epoch,
      resolve: (id) => registry.resolve(id),
      getMeta() {
        throw new Error('Metadata read failed');
      },
    };
    const rThrowing = globalThis.TransformerEngine.applyTransformation(crafted, {
      registry: throwingMetaRegistry,
      expectedEpoch: 1,
      expectedHost: location.hostname,
      rootElement: document.documentElement,
    });

    const malformedMetaRegistry = {
      epoch: registry.epoch,
      resolve: (id) => registry.resolve(id),
      getMeta() {
        return { tier: 'decorative', protect: null, complete: 'yes' };
      },
    };
    const rMalformed = globalThis.TransformerEngine.applyTransformation(crafted, {
      registry: malformedMetaRegistry,
      expectedEpoch: 1,
      expectedHost: location.hostname,
      rootElement: document.documentElement,
    });

    return {
      missingCode: rMissing.error?.code,
      throwingCode: rThrowing.error?.code,
      malformedCode: rMalformed.error?.code,
      displayAfter: getComputedStyle(document.getElementById('card')).display,
    };
  });

  expect(outcome).toEqual({
    missingCode: 'PRESERVATION_POLICY_VIOLATION',
    throwingCode: 'PRESERVATION_POLICY_VIOLATION',
    malformedCode: 'PRESERVATION_POLICY_VIOLATION',
    displayAfter: 'block',
  });
});

test('runtime verification detects class-induced visual regressions and rolls back only affected target', async ({ page }) => {
  await setupExtensionPage(
    page,
    `
      <main>
        <p id="safe-target">Safe sibling</p>
        <p id="bad-target">Protected content</p>
      </main>
    `,
    `<style>
      main p {
        display: block;
        width: 240px;
        height: 48px;
        color: rgb(17, 24, 39);
        background-color: rgb(255, 255, 255);
      }
      .safe-accent { border-left: 4px solid rgb(56, 189, 248); }
      .reg-display-none { display: none; }
      .reg-visibility-hidden { visibility: hidden; }
      .reg-opacity-zero { opacity: 0; }
      .reg-collapse { width: 0; height: 0; overflow: hidden; }
      .reg-offscreen { position: fixed; left: -5000px; top: 0; }
      .reg-same-color { color: rgb(255, 0, 0); background-color: rgb(255, 0, 0); }
    </style>`
  );

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const pNodes = Object.entries(bp.nodes).filter(([, n]) => n.t === 'p');
  expect(pNodes.length).toBe(2);
  const [safeId, badId] = pNodes.map(([id]) => id);

  const regressionCases = [
    { cls: 'reg-display-none', expectedCode: 'RUNTIME_DISPLAY_NONE' },
    { cls: 'reg-visibility-hidden', expectedCode: 'RUNTIME_VISIBILITY_HIDDEN' },
    { cls: 'reg-opacity-zero', expectedCode: 'RUNTIME_OPACITY_ZERO' },
    { cls: 'reg-collapse', expectedCode: 'RUNTIME_BOX_COLLAPSED' },
    { cls: 'reg-offscreen', expectedCode: 'RUNTIME_OFFSCREEN_DISPLACEMENT' },
    { cls: 'reg-same-color', expectedCode: 'RUNTIME_SAME_COLOR_CONCEALMENT' },
  ];

  for (const tc of regressionCases) {
    const { compileResult } = await runPlannerAndCompilerPipeline(
      {
        version: '1.0',
        intent: `Test ${tc.cls}`,
        operations: [
          { op: 'addClass', target: safeId, class: 'safe-accent' },
          { op: 'addClass', target: badId, class: tc.cls },
        ],
      },
      bp
    );
    expect(compileResult.success).toBe(true);

    const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
    expect(applyResp.success).toBe(false);
    expect(applyResp.status).toBe('partial');
    expect(applyResp.report.verification.status).toBe('rolled-back');
    expect(applyResp.report.verification.findings.some((f) => f.code === tc.expectedCode && f.severity === 'confirmed')).toBe(true);
    expect(applyResp.canUndo).toBe(true);
    expect(applyResp.undoDepth).toBe(1);

    const domState = await page.evaluate((cls) => ({
      safeHasAccent: document.getElementById('safe-target').classList.contains('safe-accent'),
      badHasReg: document.getElementById('bad-target').classList.contains(cls),
      badDisplay: getComputedStyle(document.getElementById('bad-target')).display,
      badVisibility: getComputedStyle(document.getElementById('bad-target')).visibility,
      badOpacity: getComputedStyle(document.getElementById('bad-target')).opacity,
    }), tc.cls);
    expect(domState.safeHasAccent).toBe(true);
    expect(domState.badHasReg).toBe(false);
    expect(domState.badDisplay).toBe('block');
    expect(domState.badVisibility).toBe('visible');
    expect(domState.badOpacity).toBe('1');

    // Undo cleans up the safe sibling without reintroducing the regression.
    const undoResp = await sendMsg(page, { type: 'UNDO_LAST' });
    expect(undoResp.success).toBe(true);
    expect(undoResp.status).toBe('restored');
    expect(undoResp.undoDepth).toBe(0);
    expect(await page.evaluate(() => document.getElementById('safe-target').classList.contains('safe-accent'))).toBe(false);
  }
});

test('global CSS variable regression rolls back only owned variable and preserves unrelated root styles', async ({ page }) => {
  await setupExtensionPage(
    page,
    `<div id="card">Readable card text</div>`,
    `<style>
      #card {
        display: block;
        width: 240px;
        height: 60px;
        color: rgb(17, 24, 39);
        background-color: var(--surface, rgb(255, 255, 255));
      }
      .card-framed { border: 2px solid rgb(59, 130, 246); }
    </style>`,
    '--existing: #333333; --user-keep: 42px;'
  );

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const cardId = findNodeId(bp, (n) => n.t === 'div');

  const { compileResult } = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Set surface var to exact text color',
      global: {
        cssVariables: { '--surface': 'rgb(17, 24, 39)' },
      },
      operations: [
        { op: 'addClass', target: cardId, class: 'card-framed' },
      ],
    },
    bp
  );
  expect(compileResult.success).toBe(true);
  expect(compileResult.diagnostics.some((d) => d.code === 'GLOBAL_CSS_VARS_REQUIRE_RUNTIME_VERIFICATION')).toBe(true);

  const applyResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult } });
  expect(applyResp.success).toBe(false);
  expect(applyResp.status).toBe('rolled-back');
  expect(applyResp.report.verification.status).toBe('rolled-back');
  expect(applyResp.report.verification.findings.some((f) => f.code === 'RUNTIME_SAME_COLOR_CONCEALMENT')).toBe(true);
  expect(applyResp.report.verification.findings.some((f) => f.code === 'RUNTIME_GLOBAL_CONSUMERS_UNVERIFIED')).toBe(true);
  expect(applyResp.undoDepth).toBe(0);

  const rootAfter = await page.evaluate(() => ({
    existing: document.documentElement.style.getPropertyValue('--existing').trim(),
    userKeep: document.documentElement.style.getPropertyValue('--user-keep').trim(),
    surface: document.documentElement.style.getPropertyValue('--surface'),
    cardFramed: document.getElementById('card').classList.contains('card-framed'),
    cardBg: getComputedStyle(document.getElementById('card')).backgroundColor,
  }));
  expect(rootAfter).toEqual({
    existing: '#333333',
    userKeep: '42px',
    surface: '',
    cardFramed: false,
    cardBg: 'rgb(255, 255, 255)',
  });
});

test('uncertain class and attribute outcomes are retained through content.js across reinspection and undo reports conflict', async ({ page }) => {
  await setupExtensionPage(
    page,
    `<div id="box">Box</div>`
  );

  // Case A: uncertain class mutation
  const bp1 = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const boxId1 = findNodeId(bp1, (n) => n.t === 'div');
  const classPlan = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Add class with uncertain outcome',
      operations: [{ op: 'addClass', target: boxId1, class: 'uncertain-cls' }],
    },
    bp1
  );
  expect(classPlan.compileResult.success).toBe(true);

  const classApplyResp = await page.evaluate(async (compileResult) => {
    const el = document.getElementById('box');
    const origAdd = el.classList.add.bind(el.classList);
    const origContains = el.classList.contains.bind(el.classList);
    let failContains = false;
    el.classList.add = function (...args) {
      origAdd(...args);
      failContains = true;
      throw new Error('add threw after mutating');
    };
    el.classList.contains = function (cls) {
      if (failContains) throw new Error('contains threw during verification');
      return origContains(cls);
    };
    try {
      return await window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult } });
    } finally {
      el.classList.add = origAdd;
      el.classList.contains = origContains;
    }
  }, classPlan.compileResult);

  expect(classApplyResp.success).toBe(false);
  expect(classApplyResp.status).toBe('failed');
  expect(classApplyResp.report.results[0].changed).toBe(false);
  expect(classApplyResp.report.results[0].outcomeUnverified).toBe(true);
  expect(classApplyResp.report.verification.status).toBe('unverifiable');
  expect(classApplyResp.report.requiresRuntimeVerification).toBe(true);
  expect(classApplyResp.canUndo).toBe(true);
  expect(classApplyResp.undoDepth).toBe(1);

  expect(await sendMsg(page, { type: 'GET_UNDO_STATUS' })).toMatchObject({
    success: true,
    canUndo: true,
    undoDepth: 1,
    currentEpoch: 1,
  });

  // Subsequent INSPECT_PAGE must NOT discard the retained uncertain undo record.
  const bp2 = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  expect(bp2.meta.epoch).toBe(2);
  expect(await sendMsg(page, { type: 'GET_UNDO_STATUS' })).toMatchObject({
    canUndo: true,
    undoDepth: 1,
    currentEpoch: 2,
  });

  const classUndoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(classUndoResp.success).toBe(false);
  expect(classUndoResp.status).toBe('conflict');
  expect(classUndoResp.conflictCount).toBe(1);
  expect(classUndoResp.report.results[0].error.code).toBe('UNDO_CLASS_CONFLICT');
  expect(await page.evaluate(() => document.getElementById('box').classList.contains('uncertain-cls'))).toBe(true);
  expect(classUndoResp.undoDepth).toBe(0);

  // Case B: uncertain attribute mutation (uses allowed attribute 'data-component')
  const boxId2 = findNodeId(bp2, (n) => n.t === 'div');
  const attrPlan = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Set safe attr with uncertain outcome',
      operations: [{ op: 'setAttr', target: boxId2, attrs: { 'data-component': 'active' } }],
    },
    bp2
  );
  expect(attrPlan.validation.valid).toBe(true);
  expect(attrPlan.compileResult.success).toBe(true);

  const attrApplyResp = await page.evaluate(async (compileResult) => {
    const el = document.getElementById('box');
    const origSetAttr = el.setAttribute.bind(el);
    const origHasAttr = el.hasAttribute.bind(el);
    let failHasAttr = false;
    el.setAttribute = function (name, val) {
      origSetAttr(name, val);
      if (name === 'data-component') {
        failHasAttr = true;
        throw new Error('setAttribute threw after mutating');
      }
    };
    el.hasAttribute = function (name) {
      if (failHasAttr && name === 'data-component') {
        throw new Error('hasAttribute threw during verification');
      }
      return origHasAttr(name);
    };
    try {
      return await window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult } });
    } finally {
      el.setAttribute = origSetAttr;
      el.hasAttribute = origHasAttr;
    }
  }, attrPlan.compileResult);

  expect(attrApplyResp.success).toBe(false);
  expect(attrApplyResp.status).toBe('failed');
  expect(attrApplyResp.report.results[0].changed).toBe(false);
  expect(attrApplyResp.report.results[0].outcomeUnverified).toBe(true);
  expect(attrApplyResp.report.verification.status).toBe('unverifiable');
  expect(attrApplyResp.canUndo).toBe(true);
  expect(attrApplyResp.undoDepth).toBe(1);

  const attrUndoResp = await sendMsg(page, { type: 'UNDO_LAST' });
  expect(attrUndoResp.success).toBe(false);
  expect(attrUndoResp.status).toBe('conflict');
  expect(attrUndoResp.conflictCount).toBe(1);
  expect(attrUndoResp.report.results[0].error.code).toBe('UNDO_ATTR_CONFLICT');
  expect(await page.evaluate(() => document.getElementById('box').getAttribute('data-component'))).toBe('active');
});

test('runtime rollback detects external edit conflicts without overwriting and handles suspicious/disconnected outcomes', async ({ page }) => {
  await setupExtensionPage(
    page,
    `
      <main>
        <button id="btn" type="button">Submit</button>
        <p id="victim">Victim content</p>
        <p id="vanish">Temporary node</p>
      </main>
    `,
    `<style>
      button { padding: 8px 16px; opacity: 1; }
      p { display: block; width: 200px; height: 40px; }
      .low-op { opacity: 0.2; }
      .hide-now { display: none; }
      .safe-pad { padding: 10px; }
    </style>`
  );

  const bp = (await sendMsg(page, { type: 'INSPECT_PAGE' })).data;
  const btnId = findNodeId(bp, (n) => n.t === 'button');
  const pNodes = Object.entries(bp.nodes).filter(([, n]) => n.t === 'p');
  const victimId = pNodes.find(([, n]) => (n.tx || '').includes('Victim'))[0];
  const vanishId = pNodes.find(([, n]) => (n.tx || '').includes('Temporary'))[0];

  // 1. Suspicious interactive low opacity is reported without false rollback.
  const suspPlan = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Dim button moderately',
      operations: [{ op: 'addClass', target: btnId, class: 'low-op' }],
    },
    bp
  );
  const suspResp = await sendMsg(page, { type: 'APPLY_PLAN', payload: { compileResult: suspPlan.compileResult } });
  expect(suspResp.success).toBe(true);
  expect(suspResp.status).toBe('applied');
  expect(suspResp.report.verification.status).toBe('suspicious');
  expect(suspResp.report.verification.findings.some((f) => f.code === 'RUNTIME_INTERACTIVE_LOW_OPACITY' && f.severity === 'suspicious')).toBe(true);
  expect(await page.evaluate(() => document.getElementById('btn').classList.contains('low-op'))).toBe(true);
  await sendMsg(page, { type: 'UNDO_LAST' });

  // 2. External class modification occurring before rollback triggers ROLLBACK_CLASS_CONFLICT without overwriting.
  const conflictPlan = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Hide class with external edit conflict',
      operations: [
        { op: 'addClass', target: victimId, class: 'hide-now' },
        { op: 'addClass', target: btnId, class: 'safe-pad' },
      ],
    },
    bp
  );

  const realConflictResp = await page.evaluate(async (compileResult) => {
    const victim = document.getElementById('victim');
    const origGetComputed = window.getComputedStyle;
    let firstVictimReadAfterAdd = false;
    window.getComputedStyle = function (el, pseudo) {
      const cs = origGetComputed.call(window, el, pseudo);
      if (el === victim && victim.classList.contains('hide-now') && !firstVictimReadAfterAdd) {
        firstVictimReadAfterAdd = true;
        // Wrap classList.contains on victim to simulate an external edit removing hide-now
        // right before rollback's expected-state check runs.
        const origContains = victim.classList.contains.bind(victim.classList);
        const origRemove = victim.classList.remove.bind(victim.classList);
        victim.classList.contains = function (cls) {
          if (cls === 'hide-now') {
            victim.classList.contains = origContains;
            origRemove('hide-now');
            victim.setAttribute('data-external', 'kept');
            return false;
          }
          return origContains(cls);
        };
      }
      return cs;
    };
    try {
      return await window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult } });
    } finally {
      window.getComputedStyle = origGetComputed;
    }
  }, conflictPlan.compileResult);

  expect(realConflictResp.success).toBe(false);
  expect(realConflictResp.report.verification.status).toBe('rollback-conflict');
  expect(
    realConflictResp.report.verification.rollbacks.some((r) =>
      r.results.some((x) => x.error?.code === 'ROLLBACK_CLASS_CONFLICT')
    )
  ).toBe(true);
  expect(await page.evaluate(() => document.getElementById('victim').getAttribute('data-external'))).toBe('kept');
  expect(realConflictResp.canUndo).toBe(true);
  expect(realConflictResp.undoDepth).toBe(1);
  await sendMsg(page, { type: 'UNDO_LAST' });

  // 3. Disconnected target before runtime verification reports RUNTIME_TARGET_DISCONNECTED (unverifiable).
  const vanishPlan = await runPlannerAndCompilerPipeline(
    {
      version: '1.0',
      intent: 'Style node that gets disconnected',
      operations: [{ op: 'addClass', target: vanishId, class: 'safe-pad' }],
    },
    bp
  );
  const vanishResp = await page.evaluate(async (compileResult) => {
    const el = document.getElementById('vanish');
    const origAdd = el.classList.add.bind(el.classList);
    el.classList.add = function (...args) {
      origAdd(...args);
      el.remove();
    };
    try {
      return await window.__sendContentMessage({ type: 'APPLY_PLAN', payload: { compileResult } });
    } finally {
      el.classList.add = origAdd;
    }
  }, vanishPlan.compileResult);

  expect(vanishResp.success).toBe(true);
  expect(vanishResp.report.verification.status).toBe('unverifiable');
  expect(vanishResp.report.verification.findings.some((f) => f.code === 'RUNTIME_TARGET_DISCONNECTED' && f.severity === 'unverifiable')).toBe(true);
  expect(vanishResp.report.requiresRuntimeVerification).toBe(true);
});
