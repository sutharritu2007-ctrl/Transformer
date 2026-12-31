const { test, expect } = require('playwright/test');
const path = require('node:path');
const fs = require('node:fs');

const popupHtmlPath = path.resolve(__dirname, '../popup/popup.html');
const popupGlassJsPath = path.resolve(__dirname, '../popup/popup-glass.js');
const popupJsPath = path.resolve(__dirname, '../popup/popup.js');
const popupCssPath = path.resolve(__dirname, '../popup/popup.css');

let compilerPromise = null;
function loadCompiler() {
  if (!compilerPromise) {
    compilerPromise = import('./transform-compiler.js');
  }
  return compilerPromise;
}

/**
 * Load the real popup.html / popup.css / popup.js in Chromium with a simulated
 * chrome API layer (runtime, tabs, scripting, storage) wired to real compilePlan().
 * NOTE: This tests popup orchestration with a messaging shim, not a full unpacked
 * Chrome extension installation.
 */
async function setupPopup(page, {
  tabUrl = 'https://demo.example/',
  initiallyInjected = false,
  initialCanUndo = false,
  initialUndoDepth = 0,
  initialEpoch = 0,
  initialTopUndoVersion = null,
  initialTopUndoRetryable = null,
  initialTopUndoMovable = null,
} = {}) {
  const html = fs.readFileSync(popupHtmlPath, 'utf8')
    .replace(/<link[^>]+fonts\.googleapis\.com[^>]*>/gi, '')
    .replace(/<link[^>]+fonts\.gstatic\.com[^>]*>/gi, '')
    .replace('<link rel ="stylesheet" href="popup.css">', '')
    .replace('<script src="popup-glass.js"></script>', '')
    .replace('<script src="popup.js"></script>', '');

  const { compilePlan } = await loadCompiler();

  await page.exposeFunction('__hostCompilePlan', (plan, blueprint) => {
    const compileResult = compilePlan(plan, blueprint);
    return JSON.parse(JSON.stringify(compileResult));
  });

  await page.setContent(html);
  await page.addStyleTag({ path: popupCssPath });

  await page.addScriptTag({
    content: `
      (() => {
        const state = {
          injected: ${JSON.stringify(initiallyInjected)},
          injectCalls: [],
          runtimeMessages: [],
          tabMessages: [],
          epoch: ${JSON.stringify(initialEpoch)},
          canUndo: ${JSON.stringify(initialCanUndo)},
          undoDepth: ${JSON.stringify(initialUndoDepth)},
          topUndoVersion: ${JSON.stringify(initialTopUndoVersion)},
          topUndoRetryable: ${JSON.stringify(initialTopUndoRetryable)},
          topUndoMovable: ${JSON.stringify(initialTopUndoMovable)},
          nextPlan: null,
          nextGenerateResponse: null,
          nextPrepareResponse: null,
          nextApplyResponse: null,
          nextApplyStructuralResponse: null,
          nextUndoResponse: null,
          deferGenerate: false,
          deferPrepare: false,
          deferApplyStructural: false,
          pendingCallbacks: {},
          tabUrl: ${JSON.stringify(tabUrl)},
          tabId: 101,
          makeBlueprint(epoch) {
            return {
              v: '0.1',
              meta: { host: 'demo.example', title: 'Demo', dir: 'ltr', viewport: [1200, 900], scroll: [0, 0], docSize: [1200, 900], epoch, colorScheme: 'light' },
              limits: { maxNodes: 1500, maxDepth: 60, maxMs: 250, nodesVisited: 2, nodesKept: 2, totalElements: 2 },
              warnings: [],
              root: 'e1',
              nodes: {
                e1: { t: 'body', c: ['e2'] },
                e2: { t: 'button', r: 'button', ik: 'button', n: 'Go' },
              },
              styles: {},
              overview: { pageSummary: { regionCount: 0, groupCount: 0 }, regions: [], groups: [] },
              inferred: { regions: [], groups: [] },
            };
          },
        };
        window.__popupTest = state;

        window.chrome = {
          storage: {
            local: {
              async remove() {},
            },
          },
          tabs: {
            async query() {
              return [{ id: state.tabId, url: state.tabUrl }];
            },
            async sendMessage(tabId, message) {
              state.tabMessages.push({ tabId, type: message?.type, payload: message?.payload });
              if (!state.injected) {
                throw new Error('Could not establish connection. Receiving end does not exist.');
              }
              if (message?.type === 'INSPECT_PAGE') {
                state.epoch += 1;
                return { success: true, data: state.makeBlueprint(state.epoch) };
              }
              if (message?.type === 'GET_UNDO_STATUS') {
                return {
                  success: true,
                  canUndo: state.canUndo,
                  undoDepth: state.undoDepth,
                  topUndoVersion: state.canUndo ? state.topUndoVersion : null,
                  topUndoRetryable: state.canUndo ? state.topUndoRetryable : null,
                  topUndoMovable: state.canUndo ? state.topUndoMovable : null,
                  currentEpoch: state.epoch,
                  hasValidRegistry: state.epoch > 0,
                };
              }
              if (message?.type === 'APPLY_MIXED_PLAN') {
                if (state.nextApplyMixedResponse) {
                  const custom = state.nextApplyMixedResponse;
                  state.nextApplyMixedResponse = null;
                  if (typeof custom.canUndo === 'boolean') state.canUndo = custom.canUndo;
                  if (typeof custom.undoDepth === 'number') state.undoDepth = custom.undoDepth;
                  if ('topUndoVersion' in custom) state.topUndoVersion = custom.topUndoVersion;
                  if ('topUndoRetryable' in custom) state.topUndoRetryable = custom.topUndoRetryable;
                  if ('topUndoMovable' in custom) state.topUndoMovable = custom.topUndoMovable;
                  return custom;
                }
                state.canUndo = true;
                state.undoDepth += 1;
                state.topUndoVersion = 3;
                state.topUndoRetryable = true;
                state.topUndoMovable = true;
                return {
                  success: true,
                  status: 'applied',
                  createdCount: 1,
                  movedCount: 2,
                  visualCount: 3,
                  globalCount: 2,
                  failedCount: 0,
                  skippedCount: 0,
                  createdContainerIds: ['c1'],
                  executedOperationIds: ['op1', 'op2'],
                  report: { schemaVersion: 3, success: true, status: 'applied' },
                  canUndo: state.canUndo,
                  undoDepth: state.undoDepth,
                  topUndoVersion: state.topUndoVersion,
                  topUndoRetryable: state.topUndoRetryable,
                  topUndoMovable: state.topUndoMovable,
                };
              }
              if (message?.type === 'APPLY_STRUCTURAL_PLAN') {
                const respond = () => {
                  if (state.nextApplyStructuralResponse) {
                    const custom = state.nextApplyStructuralResponse;
                    state.nextApplyStructuralResponse = null;
                    if (typeof custom.canUndo === 'boolean') state.canUndo = custom.canUndo;
                    if (typeof custom.undoDepth === 'number') state.undoDepth = custom.undoDepth;
                    if ('topUndoVersion' in custom) state.topUndoVersion = custom.topUndoVersion;
                    if ('topUndoRetryable' in custom) state.topUndoRetryable = custom.topUndoRetryable;
                    if ('topUndoMovable' in custom) state.topUndoMovable = custom.topUndoMovable;
                    return custom;
                  }
                  state.canUndo = true;
                  state.undoDepth += 1;
                  state.topUndoVersion = 2;
                  state.topUndoRetryable = true;
                  state.topUndoMovable = true;
                  return {
                    success: true,
                    status: 'applied',
                    createdCount: 1,
                    movedCount: 2,
                    failedCount: 0,
                    skippedCount: 0,
                    createdContainerIds: ['c1'],
                    report: { schemaVersion: 2, success: true, status: 'applied', createdCount: 1, movedCount: 2 },
                    canUndo: state.canUndo,
                    undoDepth: state.undoDepth,
                    topUndoVersion: state.topUndoVersion,
                    topUndoRetryable: state.topUndoRetryable,
                    topUndoMovable: state.topUndoMovable,
                  };
                };
                if (state.deferApplyStructural) {
                  state.deferApplyStructural = false;
                  return new Promise((resolve) => {
                    state.pendingCallbacks.applyStructural = (override) => resolve(override ?? respond());
                  });
                }
                return respond();
              }
              if (message?.type === 'APPLY_PLAN') {
                if (state.nextApplyResponse) {
                  const custom = state.nextApplyResponse;
                  state.nextApplyResponse = null;
                  if (typeof custom.canUndo === 'boolean') state.canUndo = custom.canUndo;
                  if (typeof custom.undoDepth === 'number') state.undoDepth = custom.undoDepth;
                  return custom;
                }
                state.canUndo = true;
                state.undoDepth += 1;
                return {
                  success: true,
                  status: 'applied',
                  appliedCount: message.payload.compileResult.instructions.length,
                  noopCount: 0,
                  failedCount: 0,
                  report: { success: true, status: 'applied' },
                  canUndo: state.canUndo,
                  undoDepth: state.undoDepth,
                };
              }
              if (message?.type === 'UNDO_LAST') {
                if (state.nextUndoResponse) {
                  const custom = state.nextUndoResponse;
                  state.nextUndoResponse = null;
                  if (typeof custom.canUndo === 'boolean') state.canUndo = custom.canUndo;
                  if (typeof custom.undoDepth === 'number') state.undoDepth = custom.undoDepth;
                  if ('topUndoVersion' in custom) state.topUndoVersion = custom.topUndoVersion;
                  if ('topUndoRetryable' in custom) state.topUndoRetryable = custom.topUndoRetryable;
                  if ('topUndoMovable' in custom) state.topUndoMovable = custom.topUndoMovable;
                  return custom;
                }
                if (state.undoDepth === 0) {
                  return {
                    success: false,
                    status: 'empty',
                    error: 'No transformation available to undo.',
                    code: 'UNDO_STACK_EMPTY',
                    canUndo: false,
                    undoDepth: 0,
                    topUndoVersion: null,
                    topUndoRetryable: null,
                    topUndoMovable: null,
                  };
                }
                state.undoDepth -= 1;
                state.canUndo = state.undoDepth > 0;
                if (!state.canUndo) {
                  state.topUndoVersion = null;
                  state.topUndoRetryable = null;
                  state.topUndoMovable = null;
                }
                return {
                  success: true,
                  status: 'restored',
                  restoredCount: 1,
                  conflictCount: 0,
                  failedCount: 0,
                  report: { success: true, status: 'restored' },
                  canUndo: state.canUndo,
                  undoDepth: state.undoDepth,
                  topUndoVersion: state.topUndoVersion,
                  topUndoRetryable: state.topUndoRetryable,
                  topUndoMovable: state.topUndoMovable,
                };
              }
              throw new Error('Unexpected tab message: ' + message?.type);
            },
          },
          scripting: {
            async executeScript(details) {
              state.injectCalls.push(details);
              state.injected = true;
            },
          },
          runtime: {
            lastError: null,
            sendMessage(message, callback) {
              state.runtimeMessages.push({ type: message?.type, payload: message?.payload });
              if (message?.type === 'GET_API_KEY_STATUS') {
                callback({ success: true, configured: true, valid: true });
                return;
              }
              if (message?.type === 'GENERATE_PLAN') {
                const respond = (override) => {
                  if (override) {
                    callback(override);
                    return;
                  }
                  if (state.nextGenerateResponse) {
                    const custom = state.nextGenerateResponse;
                    state.nextGenerateResponse = null;
                    callback(custom);
                    return;
                  }
                  const plan = state.nextPlan || {
                    version: '1.0',
                    intent: 'Dark theme',
                    global: { colorScheme: 'dark', cssVariables: { '--bg': '#111827' } },
                    operations: [{ op: 'style', target: 'e1', set: { backgroundColor: 'var(--bg)' } }],
                  };
                  if (message?.payload?.planVersion === '2.0' && message?.payload?.plannerMode === 'mixed') {
                    callback({
                      success: true,
                      plan,
                      planVersion: '2.0',
                      plannerMode: 'mixed',
                      executableOps: ['createContainer', 'group', 'style', 'addClass', 'removeClass', 'setAttr', 'removeAttr'],
                    });
                  } else if (message?.payload?.planVersion === '2.0') {
                    callback({ success: true, plan, planVersion: '2.0', executableOps: ['createContainer', 'group'] });
                  } else {
                    callback({ success: true, plan });
                  }
                };
                if (state.deferGenerate) {
                  state.deferGenerate = false;
                  state.pendingCallbacks.generate = respond;
                  return;
                }
                respond();
                return;
              }
              if (message?.type === 'PREPARE_MIXED_PLAN') {
                if (state.nextPrepareMixedResponse) {
                  const custom = state.nextPrepareMixedResponse;
                  state.nextPrepareMixedResponse = null;
                  callback(custom);
                  return;
                }
                const bp = message?.payload?.blueprint || {};
                const plan = message?.payload?.plan || {};
                const cssVars = plan.global?.cssVariables ? Object.keys(plan.global.cssVariables) : [];
                callback({
                  success: true,
                  preparedResult: {
                    version: '2.0',
                    plannerMode: 'mixed',
                    success: true,
                    blueprintMetadata: { epoch: bp.meta?.epoch ?? null, host: bp.meta?.host ?? null },
                    globalConfig: { colorScheme: plan.global?.colorScheme ?? null, cssVariableKeys: cssVars },
                    orderedOperationIds: ['op1', 'op2', 'op3'],
                    originalOperations: [
                      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
                      { operationId: 'op2', op: 'style', targetId: 'c1', styleKeys: ['display', 'backgroundColor'] },
                      { operationId: 'op3', op: 'setAttr', targetId: 'c1', attrKeys: ['aria-label'] },
                    ],
                    executionSteps: [
                      ...(plan.global?.colorScheme ? [{ kind: 'global.colorScheme', colorScheme: plan.global.colorScheme }] : []),
                      ...cssVars.map((v) => ({ kind: 'global.cssVariable', variable: v })),
                      { kind: 'createContainer', operationId: 'op1:create', containerId: 'c1', tag: 'section', anchor: 'e2' },
                      { kind: 'move', operationId: 'op1:move:0', targetId: 'e2', parentContainerId: 'c1', moveIndex: 0 },
                      { kind: 'style', operationId: 'op2', targetId: 'c1', styleKeys: ['display', 'backgroundColor'] },
                      { kind: 'setAttr', operationId: 'op3', targetId: 'c1', attrKeys: ['aria-label'] },
                    ],
                    diagnostics: [],
                    requiresLivePreflight: true,
                    livePreflightRequirements: ['parent-computed-display-check'],
                    executable: true,
                  },
                });
                return;
              }
              if (message?.type === 'PREPARE_STRUCTURAL_PLAN') {
                const respond = (override) => {
                  if (override) {
                    callback(override);
                    return;
                  }
                  if (state.nextPrepareResponse) {
                    const custom = state.nextPrepareResponse;
                    state.nextPrepareResponse = null;
                    callback(custom);
                    return;
                  }
                  const bp = message?.payload?.blueprint || {};
                  callback({
                    success: true,
                    preparedResult: {
                      version: '2.0',
                      success: true,
                      blueprintMetadata: { epoch: bp.meta?.epoch ?? null, host: bp.meta?.host ?? null },
                      orderedOperationIds: ['op1'],
                      originalOperations: [
                        {
                          operationId: 'op1',
                          op: 'group',
                          containerId: 'c1',
                          tag: 'section',
                          role: 'region',
                          targets: ['e2', 'e3'],
                          anchor: 'e2',
                          placement: 'before',
                          styleKeys: ['display', 'gap'],
                          attrKeys: ['aria-label'],
                        },
                      ],
                      loweredInstructions: [
                        { id: 'op1:create', parentOperationId: 'op1', type: 'createContainer', containerId: 'c1', tag: 'section', anchor: 'e2', placement: 'before' },
                        { id: 'op1:move:0', parentOperationId: 'op1', type: 'move', targetId: 'e2', parentContainerId: 'c1', moveIndex: 0 },
                        { id: 'op1:move:1', parentOperationId: 'op1', type: 'move', targetId: 'e3', parentContainerId: 'c1', moveIndex: 1 },
                      ],
                      diagnostics: [],
                      requiresLivePreflight: true,
                      livePreflightRequirements: ['live-dom-order-and-contiguity-check'],
                      executable: true,
                    },
                  });
                };
                if (state.deferPrepare) {
                  state.deferPrepare = false;
                  state.pendingCallbacks.prepare = respond;
                  return;
                }
                respond();
                return;
              }
              if (message?.type === 'COMPILE_PLAN') {
                window.__hostCompilePlan(message.payload.plan, message.payload.blueprint)
                  .then((compileResult) => {
                    callback({
                      success: compileResult.success,
                      compileResult,
                      ...(compileResult.success ? {} : { error: 'Compilation failed', code: 'COMPILATION_FAILED' }),
                    });
                  });
                return;
              }
              callback({ success: true });
            },
          },
        };
      })();
    `,
  });

  await page.addScriptTag({ path: popupGlassJsPath });
  await page.addScriptTag({ path: popupJsPath });
}

test('send-first injection installs bundles in order on missing receiver and skips reinjection', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: false });

  await page.click('#inspect');
  await expect(page.locator('#status')).toContainText('Ready: 2 elements (epoch 1)');

  const injectCalls = await page.evaluate(() => window.__popupTest.injectCalls);
  expect(injectCalls).toHaveLength(1);
  expect(injectCalls[0].files).toEqual([
    'content/inspector.bundle.js',
    'content/engine.bundle.js',
    'content/structural-engine.bundle.js',
    'content/mixed-engine.bundle.js',
    'content/content.js',
  ]);

  // Second inspect must NOT reinject because a listener already exists
  await page.click('#inspect');
  await expect(page.locator('#status')).toContainText('epoch 2');
  expect(await page.evaluate(() => window.__popupTest.injectCalls.length)).toBe(1);
});

test('full Inspect -> Generate -> Compile -> Preview -> Apply -> Undo workflow', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });

  await page.click('#inspect');
  await expect(page.locator('#status')).toContainText('epoch 1');

  await page.fill('#prompt', 'Make it dark');
  await page.click('#submit');

  await expect(page.locator('#plan-preview-section')).toBeVisible();
  await expect(page.locator('#plan-summary')).toContainText('1 compiled instruction, 1 CSS variable, colorScheme: dark');
  await expect(page.locator('#compile-diagnostics')).toContainText('Compiled with 1 warning');
  await expect(page.locator('#compile-diagnostics')).toContainText('runtime before/after verification is required');
  await expect(page.locator('#apply-plan')).toBeEnabled();

  await page.click('#apply-plan');
  await expect(page.locator('#main-section')).toBeVisible();
  await expect(page.locator('#status')).toContainText('Apply: applied (1 applied)');
  await expect(page.locator('#undo-btn')).toBeEnabled();
  await expect(page.locator('#undo-btn')).toContainText('Undo Last (1)');

  const applyMsg = await page.evaluate(() =>
    window.__popupTest.tabMessages.find((m) => m.type === 'APPLY_PLAN')
  );
  expect(applyMsg.payload.compileResult.success).toBe(true);
  expect(applyMsg.payload.compileResult.blueprintMetadata.epoch).toBe(1);

  await page.click('#undo-btn');
  await expect(page.locator('#status')).toContainText('Undo: restored (1 restored)');
  await expect(page.locator('#undo-btn')).toBeDisabled();
});

test('compilation failure displays diagnostics and disables Apply Plan', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });
  await page.evaluate(() => {
    window.__popupTest.nextPlan = {
      version: '1.0',
      intent: 'Bad target',
      operations: [{ op: 'style', target: 'e999', set: { color: 'red' } }],
    };
  });

  await page.click('#inspect');
  await page.fill('#prompt', 'Break it');
  await page.click('#submit');

  await expect(page.locator('#plan-preview-section')).toBeVisible();
  await expect(page.locator('#compile-diagnostics')).toContainText('Compilation failed');
  await expect(page.locator('#apply-plan')).toBeDisabled();
});

test('failed Apply stays on preview, disables Apply on stale error, and popup reopen keeps Undo state', async ({ page }) => {
  await setupPopup(page, {
    initiallyInjected: true,
    initialCanUndo: true,
    initialUndoDepth: 2,
    initialEpoch: 1,
  });

  // Reopened popup reflects existing content-script undo state via GET_UNDO_STATUS
  await expect(page.locator('#undo-btn')).toBeEnabled();
  await expect(page.locator('#undo-btn')).toContainText('Undo Last (2)');

  await page.click('#inspect');
  await page.fill('#prompt', 'Apply stale');
  await page.click('#submit');
  await expect(page.locator('#apply-plan')).toBeEnabled();

  await page.evaluate(() => {
    window.__popupTest.nextApplyResponse = {
      success: false,
      status: 'failed',
      appliedCount: 0,
      noopCount: 0,
      failedCount: 0,
      report: { success: false, phase: 'preflight', status: 'failed', error: { code: 'STALE_INSPECTION', message: 'Inspection epoch mismatch' } },
      canUndo: true,
      undoDepth: 2,
    };
  });

  await page.click('#apply-plan');
  await expect(page.locator('#plan-preview-section')).toBeVisible();
  await expect(page.locator('#preview-status')).toContainText('Inspection epoch mismatch');
  await expect(page.locator('#apply-plan')).toBeDisabled();
});

test('restricted browser URL reports clear error without attempting injection', async ({ page }) => {
  await setupPopup(page, { tabUrl: 'chrome://settings', initiallyInjected: false });

  await page.click('#inspect');
  await expect(page.locator('#status')).toContainText('browser-internal or restricted pages');
  expect(await page.evaluate(() => window.__popupTest.injectCalls.length)).toBe(0);
});

test('default mode is V1 and omits planVersion in GENERATE_PLAN payload', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });

  await expect(page.locator('#plan-mode')).toHaveValue('1.0');
  await page.click('#inspect');
  await page.fill('#prompt', 'Make it dark');
  await page.click('#submit');
  await expect(page.locator('#plan-preview-section')).toBeVisible();

  const genMsg = await page.evaluate(() =>
    window.__popupTest.runtimeMessages.find((m) => m.type === 'GENERATE_PLAN')
  );
  expect('planVersion' in genMsg.payload).toBe(false);
  expect(genMsg.payload.prompt).toBe('Make it dark');
});

test('full V2 workflow generates, prepares, previews 4 sections, applies original plan, and undoes', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });
  const originalV2Plan = {
    version: '2.0',
    intent: 'Group cards into section',
    operations: [{
      operationId: 'op1',
      op: 'group',
      containerId: 'c1',
      tag: 'section',
      role: 'region',
      targets: ['e2', 'e3'],
      anchor: 'e2',
      placement: 'before',
      style: { display: 'grid', gap: '12px' },
      attrs: { 'aria-label': 'Card group' },
    }],
  };
  await page.evaluate((plan) => { window.__popupTest.nextPlan = plan; }, originalV2Plan);

  await page.selectOption('#plan-mode', '2.0');
  await page.click('#inspect');
  await page.fill('#prompt', 'Group cards');
  await page.click('#submit');

  await expect(page.locator('#plan-preview-section')).toBeVisible();
  const preview = page.locator('#v2-preview-details');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('A. Planned Changes');
  await expect(preview).toContainText('Group cards into section');
  await expect(preview).toContainText('op1: Group e2, e3 inside new <section> container c1 before e2 (role: region, 2 style keys, 1 attr key)');
  await expect(preview).toContainText('B. Execution Steps');
  await expect(preview).toContainText('Create container: <section> c1 before e2');
  await expect(preview).toContainText('Move target: e2 into c1 (step 1)');
  await expect(preview).toContainText('Move target: e3 into c1 (step 2)');
  await expect(preview).toContainText('C. Diagnostics');
  await expect(preview).toContainText('D. Live Preflight');
  await expect(preview).toContainText('Final checks run against the live page before DOM changes. Preparation does not guarantee that the transformation will succeed.');
  await expect(page.locator('#apply-plan')).toBeEnabled();

  const genMsg = await page.evaluate(() =>
    window.__popupTest.runtimeMessages.find((m) => m.type === 'GENERATE_PLAN')
  );
  expect(genMsg.payload.planVersion).toBe('2.0');

  const prepMsg = await page.evaluate(() =>
    window.__popupTest.runtimeMessages.find((m) => m.type === 'PREPARE_STRUCTURAL_PLAN')
  );
  expect(prepMsg.payload.plan).toEqual(originalV2Plan);

  await page.click('#apply-plan');
  await expect(page.locator('#main-section')).toBeVisible();
  await expect(page.locator('#status')).toContainText('Structural apply: applied (1 created, 2 moved)');
  await expect(page.locator('#undo-btn')).toHaveText('Undo Last (1)');
  await expect(page.locator('#undo-meta')).toContainText('Structural change (V2, retryable, movable)');

  // Verify APPLY_STRUCTURAL_PLAN received original plan (raw style/attrs), NOT preparedResult.
  const applyMsg = await page.evaluate(() =>
    window.__popupTest.tabMessages.find((m) => m.type === 'APPLY_STRUCTURAL_PLAN')
  );
  expect(applyMsg.payload.plan).toEqual(originalV2Plan);
  expect(applyMsg.payload.plan.operations[0].style).toEqual({ display: 'grid', gap: '12px' });
  expect(applyMsg.payload.plan.operations[0].attrs).toEqual({ 'aria-label': 'Card group' });
  expect('preparedResult' in applyMsg.payload).toBe(false);
  expect(applyMsg.payload.expectedEpoch).toBe(1);
  expect(applyMsg.payload.expectedHost).toBe('demo.example');

  await page.evaluate(() => {
    window.__popupTest.nextUndoResponse = {
      success: true,
      status: 'restored',
      restoredCount: 3,
      alreadyRestoredCount: 0,
      conflictCount: 0,
      failedCount: 0,
      movable: false,
      retryable: false,
      report: { schemaVersion: 2, success: true, status: 'restored', hasResidualUndoRecord: false },
      canUndo: false,
      undoDepth: 0,
      topUndoVersion: null,
      topUndoRetryable: null,
      topUndoMovable: null,
    };
  });
  await page.click('#undo-btn');
  await expect(page.locator('#status')).toContainText('Undo: restored (3 restored)');
  await expect(page.locator('#undo-btn')).toBeDisabled();
  await expect(page.locator('#undo-btn')).toHaveText('Undo Last');
  await expect(page.locator('#undo-meta')).toHaveText('');
});

test('V2 non-executable preparation displays diagnostics, 0 steps, warning vs error classes, and disables Apply', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });
  await page.evaluate(() => {
    window.__popupTest.nextPlan = {
      version: '2.0',
      intent: 'Mixed deferred plan',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' } },
      ],
    };
    window.__popupTest.nextPrepareResponse = {
      success: false,
      code: 'UNSUPPORTED_RUNTIME_OPERATION',
      error: 'Unsupported op style',
      preparedResult: {
        version: '2.0',
        success: false,
        blueprintMetadata: { epoch: 1, host: 'demo.example' },
        orderedOperationIds: ['op1', 'op2'],
        originalOperations: [
          { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' },
          { operationId: 'op2', op: 'style', targetId: 'c1' },
        ],
        loweredInstructions: [],
        diagnostics: [
          { level: 'warning', code: 'GLOBAL_THEME_DEFERRED', message: 'Global theme deferred' },
          { level: 'error', code: 'UNSUPPORTED_RUNTIME_OPERATION', message: 'Operation op2 uses style' },
        ],
        requiresLivePreflight: true,
        livePreflightRequirements: [],
        executable: false,
      },
    };
  });

  await page.selectOption('#plan-mode', '2.0');
  await page.click('#inspect');
  await page.fill('#prompt', 'Mix it');
  await page.click('#submit');

  await expect(page.locator('#plan-preview-section')).toBeVisible();
  await expect(page.locator('#apply-plan')).toBeDisabled();
  await expect(page.locator('#v2-preview-details')).toContainText('Not executable: 0 runtime steps will execute.');
  await expect(page.locator('.v2-unsupported')).toContainText('Unsupported operation "style"');
  await expect(page.locator('.v2-diag-warning')).toContainText('GLOBAL_THEME_DEFERRED');
  await expect(page.locator('.v2-diag-error').filter({ hasText: 'UNSUPPORTED_RUNTIME_OPERATION' })).toBeVisible();
  const warnColor = await page.locator('.v2-diag-warning').evaluate((el) => getComputedStyle(el).color);
  const errColor = await page.locator('.v2-diag-error').filter({ hasText: 'UNSUPPORTED_RUNTIME_OPERATION' }).evaluate((el) => getComputedStyle(el).color);
  expect(warnColor).not.toBe(errColor);
});

test('mode switch invalidates pending GENERATE_PLAN and PREPARE_STRUCTURAL_PLAN responses', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });
  await page.selectOption('#plan-mode', '2.0');
  await page.click('#inspect');
  await page.fill('#prompt', 'Slow V2');

  await page.evaluate(() => { window.__popupTest.deferGenerate = true; });
  await page.click('#submit');
  await expect(page.locator('#submit')).toHaveText('Generating...');

  // Switch back to V1 while V2 generation is still pending
  await page.selectOption('#plan-mode', '1.0');
  await page.evaluate(() => {
    window.__popupTest.pendingCallbacks.generate({
      success: true,
      plan: { version: '2.0', intent: 'Stale V2', operations: [] },
      planVersion: '2.0',
      executableOps: ['createContainer', 'group'],
    });
  });
  await page.waitForTimeout(50);
  await expect(page.locator('#main-section')).toBeVisible();
  await expect(page.locator('#plan-preview-section')).toBeHidden();
  expect(await page.evaluate(() =>
    window.__popupTest.runtimeMessages.some((m) => m.type === 'PREPARE_STRUCTURAL_PLAN')
  )).toBe(false);

  // Now test deferred PREPARE_STRUCTURAL_PLAN invalidated by mode switch
  await page.selectOption('#plan-mode', '2.0');
  await page.evaluate(() => {
    window.__popupTest.nextPlan = { version: '2.0', intent: 'Pending prep', operations: [] };
    window.__popupTest.deferPrepare = true;
  });
  await page.click('#submit');
  await expect(page.locator('#submit')).toHaveText('Preparing...');
  await page.selectOption('#plan-mode', '1.0');
  await page.evaluate(() => {
    window.__popupTest.pendingCallbacks.prepare({
      success: true,
      preparedResult: {
        version: '2.0',
        success: true,
        blueprintMetadata: { epoch: 1, host: 'demo.example' },
        orderedOperationIds: [],
        originalOperations: [],
        loweredInstructions: [],
        diagnostics: [],
        requiresLivePreflight: true,
        livePreflightRequirements: [],
        executable: true,
      },
    });
  });
  await page.waitForTimeout(50);
  await expect(page.locator('#main-section')).toBeVisible();
  await expect(page.locator('#plan-preview-section')).toBeHidden();
});

test('new inspection invalidates pending V2 generation and in-flight apply responses', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });
  await page.selectOption('#plan-mode', '2.0');
  await page.click('#inspect');
  await expect(page.locator('#status')).toContainText('epoch 1');

  await page.fill('#prompt', 'Reinspect race');
  // First verify a pending GENERATE_PLAN response is ignored after a new inspection.
  await page.evaluate(() => { window.__popupTest.deferGenerate = true; });
  await page.click('#submit');
  await expect(page.locator('#submit')).toHaveText('Generating...');
  // Simulate a re-inspection occurring while GENERATE_PLAN is still in flight
  // (inspectButton is normally disabled during generation; re-enable to exercise the guard).
  await page.evaluate(() => {
    const btn = document.getElementById('inspect');
    btn.disabled = false;
    btn.click();
  });
  await expect(page.locator('#status')).toContainText('epoch 2');
  await page.evaluate(() => {
    window.__popupTest.pendingCallbacks.generate({
      success: true,
      plan: { version: '2.0', intent: 'Stale epoch 1 gen', operations: [] },
      planVersion: '2.0',
      executableOps: ['createContainer', 'group'],
    });
  });
  await page.waitForTimeout(50);
  await expect(page.locator('#plan-preview-section')).toBeHidden();
  await expect(page.locator('#submit')).toHaveText('Transform');
  expect(await page.evaluate(() =>
    window.__popupTest.runtimeMessages.some((m) => m.type === 'PREPARE_STRUCTURAL_PLAN')
  )).toBe(false);

  // Now verify an in-flight APPLY_STRUCTURAL_PLAN response is ignored after a new inspection.
  await page.evaluate(() => {
    window.__popupTest.nextPlan = {
      version: '2.0',
      intent: 'Epoch 2 plan',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' }],
    };
  });
  await page.click('#submit');
  await expect(page.locator('#apply-plan')).toBeEnabled();

  await page.evaluate(() => { window.__popupTest.deferApplyStructural = true; });
  await page.click('#apply-plan');
  await page.evaluate(() => { document.getElementById('inspect').click(); });
  await expect(page.locator('#status')).toContainText('epoch 3');

  await page.evaluate(() => {
    window.__popupTest.pendingCallbacks.applyStructural({
      success: true,
      status: 'applied',
      createdCount: 1,
      movedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      canUndo: true,
      undoDepth: 1,
      topUndoVersion: 2,
      topUndoRetryable: true,
      topUndoMovable: true,
    });
  });
  await page.waitForTimeout(50);
  // Stale apply response must NOT overwrite epoch 3 ready status
  await expect(page.locator('#status')).toContainText('epoch 3');
});

test('rolled-back V2 apply is reported as failure, stale apply disables Apply, and mixed V1/V2 LIFO undo works', async ({ page }) => {
  await setupPopup(page, {
    initiallyInjected: true,
    initialCanUndo: true,
    initialUndoDepth: 2,
    initialEpoch: 1,
    initialTopUndoVersion: 2,
    initialTopUndoRetryable: true,
    initialTopUndoMovable: true,
  });

  // Initial mixed stack metadata (V2 on top)
  await expect(page.locator('#undo-btn')).toHaveText('Undo Last (2)');
  await expect(page.locator('#undo-meta')).toContainText('Structural change (V2, retryable, movable)');

  // Pop V2 conflict (residual record retained, NOT retryable, NOT movable)
  await page.evaluate(() => {
    window.__popupTest.nextUndoResponse = {
      success: false,
      status: 'conflict',
      restoredCount: 0,
      alreadyRestoredCount: 1,
      conflictCount: 1,
      failedCount: 0,
      movable: false,
      retryable: false,
      report: { schemaVersion: 2, success: false, status: 'conflict', hasResidualUndoRecord: true },
      canUndo: true,
      undoDepth: 2,
      topUndoVersion: 2,
      topUndoRetryable: false,
      topUndoMovable: false,
    };
  });
  await page.click('#undo-btn');
  await expect(page.locator('#status')).toContainText('Undo: conflict (0 restored, 1 already restored, 1 conflict) [not retryable, not movable]');
  await expect(page.locator('#undo-btn')).toHaveText('Undo Last (2)');
  await expect(page.locator('#undo-meta')).toContainText('Structural change (V2, not retryable, not movable)');

  // Missing structural engine error
  await page.evaluate(() => {
    window.__popupTest.nextUndoResponse = {
      success: false,
      error: 'TransformerStructuralEngine is not available.',
      code: 'MISSING_STRUCTURAL_ENGINE',
      canUndo: true,
      undoDepth: 2,
      topUndoVersion: 2,
      topUndoRetryable: false,
      topUndoMovable: false,
    };
  });
  await page.click('#undo-btn');
  await expect(page.locator('#status')).toContainText('TransformerStructuralEngine is not available.');

  // After V2 pops, V1 is now top of LIFO stack
  await page.evaluate(() => {
    window.__popupTest.nextUndoResponse = {
      success: true,
      status: 'restored',
      restoredCount: 3,
      alreadyRestoredCount: 0,
      conflictCount: 0,
      failedCount: 0,
      movable: false,
      retryable: false,
      report: { schemaVersion: 2, success: true, status: 'restored', hasResidualUndoRecord: false },
      canUndo: true,
      undoDepth: 1,
      topUndoVersion: 1,
      topUndoRetryable: null,
      topUndoMovable: null,
    };
  });
  await page.click('#undo-btn');
  await expect(page.locator('#undo-btn')).toHaveText('Undo Last (1)');
  await expect(page.locator('#undo-meta')).toContainText('Visual change (V1)');

  // No dismiss/skip button exists
  expect(await page.locator('button:has-text("Dismiss"), button:has-text("Skip")').count()).toBe(0);

  // V2 stale error disables Apply; rolled-back reports failure (never success)
  await page.selectOption('#plan-mode', '2.0');
  await page.click('#inspect');
  await page.evaluate(() => {
    window.__popupTest.nextPlan = {
      version: '2.0',
      intent: 'Rollback test',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' }],
    };
  });
  await page.fill('#prompt', 'Test rollback');
  await page.click('#submit');
  await expect(page.locator('#apply-plan')).toBeEnabled();

  await page.evaluate(() => {
    window.__popupTest.nextApplyStructuralResponse = {
      success: false,
      status: 'failed',
      code: 'STALE_INSPECTION',
      error: 'Inspection epoch mismatch.',
      createdCount: 0,
      movedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      canUndo: true,
      undoDepth: 1,
      topUndoVersion: 1,
      topUndoRetryable: null,
      topUndoMovable: null,
    };
  });
  await page.click('#apply-plan');
  await expect(page.locator('#plan-preview-section')).toBeVisible();
  await expect(page.locator('#apply-plan')).toBeDisabled();

  // Re-prepare and return rolled-back
  await page.click('#cancel-plan');
  await page.fill('#prompt', 'Trigger rollback');
  await page.evaluate(() => {
    window.__popupTest.nextPlan = {
      version: '2.0',
      intent: 'Rollback test 2',
      operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' }],
    };
  });
  await page.click('#submit');
  await page.evaluate(() => {
    window.__popupTest.nextApplyStructuralResponse = {
      success: false,
      status: 'rolled-back',
      error: 'Post-apply verification failed',
      createdCount: 0,
      movedCount: 0,
      failedCount: 1,
      skippedCount: 0,
      canUndo: true,
      undoDepth: 1,
      topUndoVersion: 1,
      topUndoRetryable: null,
      topUndoMovable: null,
    };
  });
  await page.click('#apply-plan');
  await expect(page.locator('#main-section')).toBeVisible();
  await expect(page.locator('#status')).toContainText('rolled-back (changes were rolled back; transformation did not succeed)');
  await expect(page.locator('#status')).toHaveClass(/status-error/);
  const statusColor = await page.locator('#status').evaluate((el) => getComputedStyle(el).color);
  expect(statusColor).toBe('rgb(252, 165, 165)');
});

test('V2 preview renders intent, operation, and diagnostic strings as plain text (XSS safe)', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });
  await page.evaluate(() => {
    window.__popupTest.nextPlan = {
      version: '2.0',
      intent: '<img src=x onerror="window.__xss=1">Intent',
      operations: [{
        operationId: 'op1',
        op: 'createContainer',
        containerId: 'c1',
        tag: '<script>window.__xss=2</script>',
        anchor: 'e2',
        placement: 'before',
      }],
    };
    window.__popupTest.nextPrepareResponse = {
      success: false,
      code: 'PREPARATION_FAILED',
      preparedResult: {
        version: '2.0',
        success: false,
        blueprintMetadata: { epoch: 1, host: 'demo.example' },
        orderedOperationIds: ['op1'],
        originalOperations: [{
          operationId: 'op1',
          op: 'createContainer',
          containerId: 'c1',
          tag: '<script>window.__xss=2</script>',
          anchor: 'e2',
          placement: 'before',
        }],
        loweredInstructions: [],
        diagnostics: [
          { level: 'error', code: '<b>ERR</b>', message: '<svg onload="window.__xss=3">boom</svg>' },
        ],
        requiresLivePreflight: true,
        livePreflightRequirements: [],
        executable: false,
      },
    };
  });

  await page.selectOption('#plan-mode', '2.0');
  await page.click('#inspect');
  await page.fill('#prompt', 'XSS probe');
  await page.click('#submit');

  await expect(page.locator('#v2-preview-details')).toBeVisible();
  expect(await page.evaluate(() => Boolean(window.__xss))).toBe(false);
  expect(await page.locator('#v2-preview-details img, #v2-preview-details script, #v2-preview-details svg, #v2-preview-details b').count()).toBe(0);
  await expect(page.locator('#v2-preview-details')).toContainText('<img src=x onerror="window.__xss=1">Intent');
  await expect(page.locator('#v2-preview-details')).toContainText('<script>window.__xss=2</script>');
  await expect(page.locator('#v2-preview-details')).toContainText('<svg onload="window.__xss=3">boom</svg>');
});

test('Mixed (V3) full workflow: generate, prepare, preview, apply original plan only, V3 undo/residual status, and 64KB preview truncation', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: true });

  await page.evaluate(() => {
    // Large intent (> 64 KB) proves displayed JSON preview truncates while full plan is still sent to APPLY_MIXED_PLAN.
    window.__popupTest.largeIntent = `Modern grid redesign ${'A'.repeat(70000)}`;
    window.__popupTest.nextPlan = {
      version: '2.0',
      intent: window.__popupTest.largeIntent,
      global: { colorScheme: 'dark', cssVariables: { '--bg': '#111827' } },
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', backgroundColor: 'var(--bg)' } },
        { operationId: 'op3', op: 'setAttr', targetId: 'c1', attrs: { 'aria-label': 'Grid' } },
      ],
    };
  });

  await page.selectOption('#plan-mode', 'mixed');
  await page.click('#inspect');
  await page.fill('#prompt', 'Reorganize into dark card grid');
  await page.click('#submit');

  await expect(page.locator('#v2-preview-details')).toBeVisible();
  await expect(page.locator('#v2-preview-details')).toContainText('Global theme: colorScheme: dark, 1 CSS variable');
  await expect(page.locator('#v2-preview-details')).toContainText('Global color scheme: dark');
  await expect(page.locator('#v2-preview-details')).toContainText('Global CSS variable: --bg');
  await expect(page.locator('#v2-preview-details')).toContainText('Style c1 (2 properties)');
  await expect(page.locator('#v2-preview-details')).toContainText('Set 1 attr on c1');

  // Verify displayed JSON preview is truncated with explicit notice.
  const previewJson = await page.locator('#plan-json').textContent();
  expect(previewJson).toContain('Preview truncated at 65536 bytes');
  expect(previewJson.length).toBeLessThan(67000);

  // Apply -> sends APPLY_MIXED_PLAN with FULL untruncated plan and NO executionSteps.
  await page.click('#apply-plan');
  await expect(page.locator('#main-section')).toBeVisible();
  await expect(page.locator('#status')).toContainText('Mixed apply: applied');
  await expect(page.locator('#undo-meta')).toContainText('Next undo: Mixed change (V3, retryable, movable)');

  const msgs = await page.evaluate(() => ({
    runtime: window.__popupTest.runtimeMessages,
    tab: window.__popupTest.tabMessages,
    largeIntentLen: window.__popupTest.largeIntent.length,
  }));
  const genMsg = msgs.runtime.find((m) => m.type === 'GENERATE_PLAN');
  expect(genMsg.payload.planVersion).toBe('2.0');
  expect(genMsg.payload.plannerMode).toBe('mixed');
  expect(msgs.runtime.some((m) => m.type === 'PREPARE_MIXED_PLAN')).toBe(true);

  const applyMsg = msgs.tab.find((m) => m.type === 'APPLY_MIXED_PLAN');
  expect(applyMsg).toBeTruthy();
  expect(applyMsg.payload.plan.intent.length).toBe(msgs.largeIntentLen);
  expect('executionSteps' in applyMsg.payload).toBe(false);

  // Simulate partial/residual V3 undo then complete retry.
  await page.evaluate(() => {
    window.__popupTest.nextUndoResponse = {
      success: false,
      status: 'partial',
      restoredCount: 1,
      alreadyRestoredCount: 0,
      conflictCount: 1,
      failedCount: 0,
      movable: true,
      retryable: true,
      report: { schemaVersion: 3, hasResidualUndoRecord: true },
      canUndo: true,
      undoDepth: 1,
      topUndoVersion: 3,
      topUndoRetryable: true,
      topUndoMovable: true,
    };
  });
  await page.click('#undo-btn');
  await expect(page.locator('#status')).toContainText('Undo: partial');
  await expect(page.locator('#status')).toContainText('retryable');
  await expect(page.locator('#undo-meta')).toContainText('Mixed change (V3, retryable, movable)');

  await page.click('#undo-btn');
  await expect(page.locator('#status')).toContainText('Undo: restored');
  await expect(page.locator('#undo-btn')).toBeDisabled();
});

test('glassmorphism: adaptive dark/warm/cool ambient themes, graceful fallback, and zero extra open-time injection', async ({ page }) => {
  await setupPopup(page, { initiallyInjected: false });

  // Open on uninjected tab -> must fall back cleanly to neutral dark glass without calling executeScript.
  const openState = await page.evaluate(() => ({
    injectCalls: window.__popupTest.injectCalls.length,
    source: document.documentElement.dataset.ambientSource,
    mode: document.documentElement.dataset.ambientMode,
    temp: document.documentElement.dataset.ambientTemp,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--ambient-accent-rgb').trim(),
  }));
  expect(openState.injectCalls).toBe(0);
  expect(openState.source).toBe('fallback');
  expect(openState.mode).toBe('dark');
  expect(openState.temp).toBe('neutral');

  const applied = await page.evaluate(() => {
    const G = globalThis.TransformerPopupGlass;
    const sample = (raw) => {
      G.applyAmbientTheme(raw);
      const cs = getComputedStyle(document.documentElement);
      return {
        mode: document.documentElement.dataset.ambientMode,
        temp: document.documentElement.dataset.ambientTemp,
        envBase: cs.getPropertyValue('--env-base-rgb').trim(),
        envBg: cs.getPropertyValue('--env-spatial-bg').trim(),
        accent: cs.getPropertyValue('--ambient-accent-rgb').trim(),
        surfaceAlpha: Number(cs.getPropertyValue('--glass-surface-alpha').trim()),
        textPrimary: cs.getPropertyValue('--text-primary').trim(),
      };
    };
    return {
      dark: sample({
        primaryRgb: [10, 14, 24], secondaryRgb: [18, 26, 44], accentRgb: [99, 102, 241],
        samples: [{ x: 0.16, y: 0.14, rgb: [10, 14, 24] }, { x: 0.5, y: 0.5, rgb: [24, 30, 62] }, { x: 0.84, y: 0.86, rgb: [14, 18, 32] }],
        luminance: 0.06, saturation: 0.4, temperature: 'cool', isDark: true, source: 'dom',
      }),
      warm: sample({
        primaryRgb: [246, 232, 210], secondaryRgb: [224, 178, 128], accentRgb: [180, 74, 42],
        samples: [{ x: 0.16, y: 0.14, rgb: [246, 232, 210] }, { x: 0.5, y: 0.5, rgb: [252, 244, 228] }, { x: 0.84, y: 0.86, rgb: [224, 178, 128] }],
        luminance: 0.88, saturation: 0.55, temperature: 'warm', isDark: false, source: 'dom',
      }),
      cool: sample({
        primaryRgb: [220, 242, 250], secondaryRgb: [30, 160, 195], accentRgb: [14, 165, 233],
        luminance: 0.86, saturation: 0.72, temperature: 'cool', isDark: false, source: 'dom',
      }),
      malformed: sample({ primaryRgb: ['bad', NaN], accentRgb: null, temperature: 'neon' }),
    };
  });

  expect(applied.dark.mode).toBe('dark');
  expect(applied.dark.temp).toBe('cool');
  expect(applied.dark.surfaceAlpha).toBeLessThan(0.25);
  expect(applied.dark.envBg).toContain('24, 30, 62');
  expect(applied.warm.mode).toBe('light');
  expect(applied.warm.temp).toBe('warm');
  expect(applied.warm.surfaceAlpha).toBeLessThan(0.35);
  expect(applied.warm.envBg).toContain('246, 232, 210');
  expect(applied.warm.envBg).toContain('224, 178, 128');
  expect(applied.warm.textPrimary).toContain('12, 16, 26');
  expect(applied.cool.temp).toBe('cool');
  expect(applied.warm.accent).not.toBe(applied.cool.accent);
  expect(applied.dark.envBase).not.toBe(applied.warm.envBase);
  expect(applied.malformed.mode).toBe('dark');
  expect(applied.malformed.temp).toBe('neutral');
  expect(applied.malformed.surfaceAlpha).toBeLessThan(0.25);
});

test('glassmorphism: real content.js GET_AMBIENT_THEME extracts warm and dark DOM palettes read-only', async ({ browser }) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const contentScript = fs.readFileSync(path.resolve(__dirname, '../content/content.js'), 'utf8');

  const samplePage = async (html) => {
    const p = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    try {
      await p.setContent(html);
      await p.addScriptTag({
        content: `
          (() => {
            const listeners = [];
            window.chrome = { runtime: { onMessage: { addListener(fn) { listeners.push(fn); } } } };
            window.__ask = (msg) => new Promise((res) => {
              for (const fn of listeners) fn(msg, {}, res);
            });
          })();
        `,
      });
      await p.addScriptTag({ content: contentScript });
      return await p.evaluate(async () => {
        const beforeHtml = document.body.innerHTML;
        const beforeStatus = await window.__ask({ type: 'GET_UNDO_STATUS' });
        const res = await window.__ask({ type: 'GET_AMBIENT_THEME' });
        const afterStatus = await window.__ask({ type: 'GET_UNDO_STATUS' });
        return {
          res,
          domUnchanged: document.body.innerHTML === beforeHtml,
          epochUnchanged: beforeStatus.currentEpoch === afterStatus.currentEpoch,
          undoUnchanged: beforeStatus.undoDepth === afterStatus.undoDepth,
        };
      });
    } finally {
      await p.close();
    }
  };

  const warm = await samplePage(`
    <style>
      body { margin: 0; background: #f6efe2; color: #2b2118; }
      header { padding: 20px; background: #f1e3ca; }
      button { background: #c2410c; color: #fff; padding: 10px 16px; }
    </style>
    <header><button type="button">Order</button></header>
    <main style="padding: 40px;">Warm editorial surface</main>
  `);
  expect(warm.res.success).toBe(true);
  expect(warm.res.theme.source).toBe('dom');
  expect(warm.res.theme.isDark).toBe(false);
  expect(warm.res.theme.temperature).toBe('warm');
  expect(warm.res.theme.samples.length).toBeGreaterThanOrEqual(3);
  expect(warm.domUnchanged).toBe(true);
  expect(warm.epochUnchanged).toBe(true);
  expect(warm.undoUnchanged).toBe(true);

  const dark = await samplePage(`
    <style>
      body { margin: 0; background: #070b14; color: #f1f5f9; }
      main { padding: 60px; background: linear-gradient(135deg, #0f172a, #1e1b4b); }
      button { background: #38bdf8; color: #04111f; }
    </style>
    <main><button type="button">Launch</button></main>
  `);
  expect(dark.res.success).toBe(true);
  expect(dark.res.theme.source).toBe('dom');
  expect(dark.res.theme.isDark).toBe(true);
  expect(dark.res.theme.temperature).toBe('cool');
  expect(dark.domUnchanged).toBe(true);
  expect(dark.epochUnchanged).toBe(true);
  expect(dark.undoUnchanged).toBe(true);
});

test('glassmorphism: smooth cursor reflection tracks pointer, boosts proximity glow, and resets on exit', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 560 });
  await setupPopup(page, { initiallyInjected: true });

  await page.mouse.move(300, 260);
  await page.waitForTimeout(320);

  const active = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const panel = document.getElementById('main-section');
    const pcs = getComputedStyle(panel);
    return {
      cx: parseFloat(cs.getPropertyValue('--cursor-x')),
      cy: parseFloat(cs.getPropertyValue('--cursor-y')),
      act: parseFloat(cs.getPropertyValue('--cursor-active')),
      glow: parseFloat(pcs.getPropertyValue('--panel-glow')),
    };
  });
  expect(active.act).toBeGreaterThan(0.7);
  expect(active.glow).toBeGreaterThan(0.5);
  expect(active.cx).toBeGreaterThan(55);

  await page.evaluate(() => {
    document.dispatchEvent(new PointerEvent('pointerleave'));
  });
  await page.waitForTimeout(650);

  const rested = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      cx: parseFloat(cs.getPropertyValue('--cursor-x')),
      cy: parseFloat(cs.getPropertyValue('--cursor-y')),
      act: parseFloat(cs.getPropertyValue('--cursor-active')),
    };
  });
  expect(rested.act).toBeLessThan(0.08);
  expect(Math.abs(rested.cx - 50)).toBeLessThan(3);
  expect(Math.abs(rested.cy - 16)).toBeLessThan(3);

  // Switch sections (refreshes cached bounds without errors) and verify glass surfaces exist.
  await page.click('#settings-btn');
  await expect(page.locator('#settings-section')).toBeVisible();
  await page.click('#back-btn');
  await expect(page.locator('#main-section')).toBeVisible();

  // Verify primary foreground text on the liquid glass base meets WCAG AA (>= 4.5:1) in both modes.
  const contrastCheck = await page.evaluate(() => {
    const G = globalThis.TransformerPopupGlass;
    const relLum = ([r, g, b]) => {
      const ch = [r, g, b].map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const ratio = (bg, fg) => {
      const l1 = relLum(bg);
      const l2 = relLum(fg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const parseTriplet = (s) => s.split(',').map((v) => Number(v.trim()));
    const cs = getComputedStyle(document.documentElement);

    const darkRatio = ratio(parseTriplet(cs.getPropertyValue('--env-base-rgb')), [255, 255, 255]);

    G.applyAmbientTheme({
      primaryRgb: [248, 244, 238], secondaryRgb: [232, 224, 214], accentRgb: [180, 90, 60],
      luminance: 0.92, saturation: 0.16, temperature: 'warm', isDark: false, source: 'dom',
    });
    const lightRatio = ratio(parseTriplet(cs.getPropertyValue('--env-base-rgb')), [12, 16, 26]);
    return { darkRatio, lightRatio };
  });
  expect(contrastCheck.darkRatio).toBeGreaterThanOrEqual(4.5);
  expect(contrastCheck.lightRatio).toBeGreaterThanOrEqual(4.5);
});
