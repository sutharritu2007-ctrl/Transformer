/**
 * background-compile.test.mjs
 *
 * Focused unit tests for Stage 3C.3 background.js COMPILE_PLAN handler
 * and preservation of existing background message routing.
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serialize, toPlannerView } from './serialize.js';
import { PLAN_VERSION, DEFAULT_V3_MIXED_EXECUTABLE_OPS } from './transform-plan.js';
import { V3_MIXED_LIMITS } from './v3-mixed-limits.js';

let messageListener = null;
let extractCssVarRefs = null;
const storageData = {};

function installChromeStub() {
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return key in storageData ? { [key]: storageData[key] } : {};
        },
        async set(entries) {
          Object.assign(storageData, entries);
        },
        async remove(key) {
          delete storageData[key];
        },
      },
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          messageListener = fn;
        },
      },
    },
  };
}

function sendBackgroundMessage(message) {
  return new Promise((resolve) => {
    let settled = false;
    let handled;
    let syncResponse;
    let hasSyncResponse = false;

    const sendResponse = (resp) => {
      const serialized = resp === undefined ? undefined : JSON.parse(JSON.stringify(resp));
      if (handled === undefined) {
        hasSyncResponse = true;
        syncResponse = serialized;
        return;
      }
      if (!settled) {
        settled = true;
        resolve({ handled, response: serialized });
      }
    };

    handled = messageListener(message, { id: 'test-popup' }, sendResponse);
    if (hasSyncResponse) {
      settled = true;
      resolve({ handled, response: syncResponse });
    } else if (handled !== true && !settled) {
      settled = true;
      resolve({ handled, response: undefined });
    }
  });
}

function buildBlueprint() {
  const raw = serialize({
    records: [
      { id: 'e1', tag: 'body', children: ['e2', 'e3'], bx: [0, 0, 1200, 900], vis: 'visible', collapsed: false, drop: false },
      { id: 'e2', tag: 'button', role: 'button', ik: 'button', n: 'Go', children: [], bx: [10, 10, 100, 40], vis: 'visible', collapsed: false, drop: false },
      { id: 'e3', tag: 'iframe', protect: 'frame', children: [], bx: [10, 80, 400, 200], vis: 'visible', collapsed: false, drop: false },
    ],
    stats: { visited: 3, kept: 3, elementsInRoot: 3 },
    warnings: [],
    styles: { table: {}, size: 0 },
    timers: { measure: 0, style: 0, semantics: 0 },
    config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
    meta: { host: 'bg-test.example', title: 'BG Test', dir: 'ltr', viewport: [1200, 900], scroll: [0, 0], docSize: [1200, 900], epoch: 2, colorScheme: 'light' },
    inferred: { regions: [], groups: [] },
  });
  return toPlannerView(raw);
}

describe('background.js COMPILE_PLAN handler (Stage 3C.3)', () => {
  before(async () => {
    installChromeStub();
    const bgMod = await import('../background.js');
    extractCssVarRefs = bgMod.extractCssVarRefs;
    assert.equal(typeof messageListener, 'function');
    assert.equal(typeof extractCssVarRefs, 'function');
  });

  it('compiles a valid plan + blueprint synchronously without calling Gemini/fetch', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('COMPILE_PLAN must never call fetch / Gemini');
    };

    try {
      const blueprint = buildBlueprint();
      const plan = {
        version: PLAN_VERSION,
        intent: 'Apply dark theme',
        global: { colorScheme: 'dark', cssVariables: { '--bg': '#0f172a' } },
        operations: [
          { op: 'style', target: 'e1', set: { backgroundColor: 'var(--bg)' } },
          { op: 'addClass', target: 'e2', class: 'dark-btn' },
        ],
      };

      const { handled, response } = await sendBackgroundMessage({
        type: 'COMPILE_PLAN',
        payload: { plan, blueprint },
      });

      assert.equal(handled, false);
      assert.equal(response.success, true);
      assert.equal(response.compileResult.success, true);
      assert.equal(response.compileResult.instructions.length, 2);
      assert.deepEqual(response.compileResult.global, {
        colorScheme: 'dark',
        cssVariables: { '--bg': '#0f172a' },
      });
      assert.equal(response.compileResult.blueprintMetadata.epoch, 2);
      assert.equal(response.compileResult.blueprintMetadata.host, 'bg-test.example');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('rejects malformed payloads and missing plan/blueprint safely', async () => {
    const badPayload = await sendBackgroundMessage({ type: 'COMPILE_PLAN', payload: null });
    assert.equal(badPayload.response.success, false);
    assert.equal(badPayload.response.code, 'INVALID_PAYLOAD');

    const missingPlan = await sendBackgroundMessage({ type: 'COMPILE_PLAN', payload: { blueprint: buildBlueprint() } });
    assert.equal(missingPlan.response.success, false);
    assert.equal(missingPlan.response.code, 'MISSING_PLAN');

    const missingBlueprint = await sendBackgroundMessage({
      type: 'COMPILE_PLAN',
      payload: { plan: { version: PLAN_VERSION, intent: 'x', operations: [] } },
    });
    assert.equal(missingBlueprint.response.success, false);
    assert.equal(missingBlueprint.response.code, 'MISSING_BLUEPRINT');
  });

  it('returns compilation diagnostics when plan compilation fails (e.g. protected target)', async () => {
    const blueprint = buildBlueprint();
    const plan = {
      version: PLAN_VERSION,
      intent: 'Target protected iframe',
      operations: [{ op: 'style', target: 'e3', set: { backgroundColor: '#000' } }],
    };

    const { response } = await sendBackgroundMessage({
      type: 'COMPILE_PLAN',
      payload: { plan, blueprint },
    });

    assert.equal(response.success, false);
    assert.equal(response.code, 'COMPILATION_FAILED');
    assert.equal(response.compileResult.success, false);
    assert.equal(response.compileResult.diagnostics[0].code, 'PROTECTED_TARGET');
  });

  it('rejects policy-violating plans cleanly without calling Gemini/fetch', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error('COMPILE_PLAN must never call fetch / Gemini');
    };
    try {
      const blueprint = buildBlueprint();
      const plan = {
        version: PLAN_VERSION,
        intent: 'Hide heading via split style ops and cyclic var',
        global: { cssVariables: { '--a': 'var(--b)', '--b': 'var(--a)' } },
        operations: [
          { op: 'style', target: 'e1', set: { width: '0px' } },
          { op: 'style', target: 'e1', set: { overflow: 'hidden' } },
        ],
      };

      const { response } = await sendBackgroundMessage({
        type: 'COMPILE_PLAN',
        payload: { plan, blueprint },
      });

      assert.equal(response.success, false);
      assert.equal(response.code, 'COMPILATION_FAILED');
      assert.equal(response.compileResult.success, false);
      assert.ok(response.compileResult.diagnostics.some((d) => d.code === 'COMBINED_BOX_COLLAPSE'));
      assert.ok(response.compileResult.diagnostics.some((d) => d.code === 'GLOBAL_CSS_VAR_CYCLE'));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('preserves existing CLEAR_API_KEY, GET_API_KEY_STATUS, and unhandled INSPECT_PAGE behavior', async () => {
    const clear = await sendBackgroundMessage({ type: 'CLEAR_API_KEY' });
    assert.equal(clear.handled, true);
    assert.equal(clear.response.success, true);

    const status = await sendBackgroundMessage({ type: 'GET_API_KEY_STATUS' });
    assert.equal(status.handled, true);
    assert.equal(status.response.success, true);
    assert.equal(status.response.configured, false);

    const inspect = await sendBackgroundMessage({ type: 'INSPECT_PAGE' });
    assert.equal(inspect.handled, false);
    assert.equal(inspect.response, undefined);
  });
});

function buildStructuralBlueprint() {
  const raw = serialize({
    records: [
      { id: 'e1', tag: 'body', children: ['e2'], bx: [0, 0, 1200, 900], vis: 'visible', collapsed: false, drop: false },
      { id: 'e2', tag: 'main', role: 'main', children: ['e3', 'e4', 'e5'], bx: [0, 0, 1200, 900], vis: 'visible', collapsed: false, drop: false },
      { id: 'e3', tag: 'article', children: [], bx: [10, 10, 300, 100], vis: 'visible', collapsed: false, drop: false },
      { id: 'e4', tag: 'article', children: [], bx: [10, 120, 300, 100], vis: 'visible', collapsed: false, drop: false },
      { id: 'e5', tag: 'article', children: [], bx: [10, 230, 300, 100], vis: 'visible', collapsed: false, drop: false },
    ],
    stats: { visited: 5, kept: 5, elementsInRoot: 5 },
    warnings: [],
    styles: { table: {}, size: 0 },
    timers: { measure: 0, style: 0, semantics: 0 },
    config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
    meta: { host: 'bg-v2.example', title: 'BG V2 Test', dir: 'ltr', viewport: [1200, 900], scroll: [0, 0], docSize: [1200, 900], epoch: 5, colorScheme: 'light' },
    inferred: { regions: [], groups: [] },
  });
  return toPlannerView(raw);
}

describe('background.js V2 GENERATE_PLAN & PREPARE_STRUCTURAL_PLAN (Stage P1)', () => {
  it('routes missing version to V1, explicit 2.0 to V2, and rejects unsupported versions/ops', async () => {
    const blueprint = buildStructuralBlueprint();
    await sendBackgroundMessage({ type: 'SET_API_KEY', payload: { apiKey: 'sk-test-stub' } }).catch(() => {});
    // Stub fetch for both health check and plan generation
    const origFetch = globalThis.fetch;
    let nextPlan = null;
    let lastRequestBody = null;
    globalThis.fetch = async (url, init) => {
      const parsed = JSON.parse(init.body);
      if (parsed.contents?.[0]?.parts?.[0]?.text === 'ping') {
        return { ok: true, status: 200, async json() { return { candidates: [{ content: { parts: [{ text: 'pong' }] } }] }; } };
      }
      lastRequestBody = parsed;
      return {
        ok: true,
        status: 200,
        async json() {
          return { candidates: [{ content: { parts: [{ text: JSON.stringify(nextPlan) }] } }] };
        },
      };
    };

    try {
      await sendBackgroundMessage({ type: 'SET_API_KEY', payload: { apiKey: 'sk-test-key' } });

      // Unsupported version (and explicit null) rejected before fetch
      const badVer = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Test', planVersion: '9.9' },
      });
      assert.equal(badVer.response.success, false);
      assert.equal(badVer.response.code, 'UNSUPPORTED_PLAN_VERSION');

      const nullVer = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Test', planVersion: null },
      });
      assert.equal(nullVer.response.success, false);
      assert.equal(nullVer.response.code, 'UNSUPPORTED_PLAN_VERSION');

      // Missing version defaults to V1
      nextPlan = { version: '1.0', intent: 'V1 dark', operations: [{ op: 'style', target: 'e2', set: { color: '#fff' } }] };
      const v1Default = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Make dark' },
      });
      assert.equal(v1Default.response.success, true);
      assert.equal(v1Default.response.plan.version, '1.0');
      assert.equal(lastRequestBody.generationConfig.responseJsonSchema.properties.version.enum[0], '1.0');

      // Explicit V1 unchanged
      const v1Explicit = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Make dark', planVersion: '1.0' },
      });
      assert.equal(v1Explicit.response.success, true);
      assert.equal(v1Explicit.response.plan.version, '1.0');

      // Explicit V2 validates V2 and returns planVersion + executableOps
      nextPlan = {
        version: '2.0',
        intent: 'Group articles',
        operations: [{
          operationId: 'op1',
          op: 'group',
          containerId: 'c1',
          tag: 'section',
          targets: ['e3', 'e4'],
          anchor: 'e3',
          placement: 'before',
        }],
      };
      const v2Ok = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Group articles', planVersion: '2.0' },
      });
      assert.equal(v2Ok.response.success, true);
      assert.equal(v2Ok.response.planVersion, '2.0');
      assert.deepEqual(v2Ok.response.executableOps, ['createContainer', 'group']);
      assert.equal(lastRequestBody.generationConfig.responseJsonSchema.properties.version.enum[0], '2.0');

      // Unsupported op in V2 response rejected explicitly
      nextPlan = {
        version: '2.0',
        intent: 'Mixed style',
        operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#fff' } }],
      };
      const v2BadOp = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Style', planVersion: '2.0' },
      });
      assert.equal(v2BadOp.response.success, false);
      assert.equal(v2BadOp.response.code, 'UNSUPPORTED_RUNTIME_OPERATION');

      // Valid V1 empty plan returned under V2 request is rejected by validatePlanV2
      nextPlan = { version: '1.0', intent: 'Wrong version', operations: [] };
      const v2WrongVer = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Group', planVersion: '2.0' },
      });
      assert.equal(v2WrongVer.response.success, false);
      assert.equal(v2WrongVer.response.code, 'PLAN_VALIDATION_FAILED');
    } finally {
      globalThis.fetch = origFetch;
      await sendBackgroundMessage({ type: 'CLEAR_API_KEY' });
    }

    // Background V2 handler explicitly invokes validatePlanV2() rather than validatePlanByVersion().
    const bgSrc = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
    assert.match(bgSrc, /validatePlanV2\(plan\)/);
    assert.doesNotMatch(bgSrc, /validatePlanByVersion\(/);
  });

  it('PREPARE_STRUCTURAL_PLAN prepares valid createContainer + group plans without calling fetch or mutating inputs', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = () => { throw new Error('PREPARE_STRUCTURAL_PLAN must never call fetch'); };
    try {
      const blueprint = buildStructuralBlueprint();
      const plan = {
        version: '2.0',
        intent: 'Group articles and add sibling container',
        operations: [
          {
            operationId: 'op1',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            role: 'region',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            style: { display: 'grid', gap: '12px' },
          },
          {
            operationId: 'op2',
            op: 'createContainer',
            containerId: 'c2',
            tag: 'div',
            anchor: 'c1',
            placement: 'before',
            dependsOn: ['op1'],
          },
        ],
      };
      const planBefore = JSON.stringify(plan);
      const bpBefore = JSON.stringify(blueprint);

      const { handled, response } = await sendBackgroundMessage({
        type: 'PREPARE_STRUCTURAL_PLAN',
        payload: { plan, blueprint },
      });

      assert.equal(handled, false);
      assert.equal(response.success, true);
      const pr = response.preparedResult;
      assert.equal(pr.version, '2.0');
      assert.equal(pr.executable, true);
      assert.equal(pr.requiresLivePreflight, true);
      assert.deepEqual(pr.blueprintMetadata, { epoch: 5, host: 'bg-v2.example' });
      assert.deepEqual(pr.orderedOperationIds, ['op1', 'op2']);
      assert.equal(pr.originalOperations.length, 2);
      assert.deepEqual(pr.originalOperations.map((o) => o.operationId), ['op1', 'op2']);
      // Flattened lowered instructions distinguish createContainer + move steps from original ops
      assert.deepEqual(
        pr.loweredInstructions.map((s) => `${s.id}:${s.type}`),
        ['op1:create:createContainer', 'op1:move:0:move', 'op1:move:1:move', 'op2:createContainer']
      );
      assert.equal('virtualTree' in pr, false);
      assert.equal('loweredGroups' in pr, false);
      assert.equal(JSON.stringify(plan), planBefore);
      assert.equal(JSON.stringify(blueprint), bpBefore);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('PREPARE_STRUCTURAL_PLAN rejects malformed payloads, style-policy violations, and unsupported ops explicitly', async () => {
    const blueprint = buildStructuralBlueprint();

    const badPayload = await sendBackgroundMessage({ type: 'PREPARE_STRUCTURAL_PLAN', payload: 'bad' });
    assert.equal(badPayload.response.success, false);
    assert.equal(badPayload.response.code, 'INVALID_PAYLOAD');

    const missingPlan = await sendBackgroundMessage({ type: 'PREPARE_STRUCTURAL_PLAN', payload: { blueprint } });
    assert.equal(missingPlan.response.success, false);
    assert.equal(missingPlan.response.code, 'MISSING_PLAN');

    const missingBp = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: { plan: { version: '2.0', intent: 'x', operations: [] } },
    });
    assert.equal(missingBp.response.success, false);
    assert.equal(missingBp.response.code, 'MISSING_BLUEPRINT');

    // Style-policy violation (display: none) fails preparation
    const hiddenRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Hide container',
          operations: [{
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'div',
            anchor: 'e3',
            placement: 'before',
            style: { display: 'none' },
          }],
        },
      },
    });
    assert.equal(hiddenRes.response.success, false);
    assert.equal(hiddenRes.response.preparedResult.executable, false);
    assert.ok(hiddenRes.response.preparedResult.diagnostics.some((d) => d.level === 'error'));

    // Unsupported op (style) is explicitly rejected (never omitted)
    const unsupRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Mixed plan',
          global: { colorScheme: 'dark' },
          operations: [
            { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
            { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' } },
          ],
        },
      },
    });
    assert.equal(unsupRes.response.success, false);
    assert.equal(unsupRes.response.code, 'UNSUPPORTED_RUNTIME_OPERATION');
    assert.equal(unsupRes.response.preparedResult.executable, false);
    assert.deepEqual(unsupRes.response.preparedResult.loweredInstructions, []);
    assert.equal(unsupRes.response.preparedResult.originalOperations.length, 2);
    assert.ok(unsupRes.response.preparedResult.diagnostics.some((d) => d.code === 'UNSUPPORTED_RUNTIME_OPERATION'));
    assert.ok(unsupRes.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));
  });

  it('PREPARE_STRUCTURAL_PLAN preserves topological DAG order for reversed ops and clears loweredInstructions on virtual-tree failure', async () => {
    const blueprint = buildStructuralBlueprint();

    // op2 listed BEFORE op1 in plan.operations, yet depends on op1
    const reversed = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Reversed order DAG test',
          operations: [
            {
              operationId: 'op2',
              op: 'createContainer',
              containerId: 'c2',
              tag: 'div',
              anchor: 'c1',
              placement: 'before',
              dependsOn: ['op1'],
            },
            {
              operationId: 'op1',
              op: 'group',
              containerId: 'c1',
              tag: 'section',
              targets: ['e3', 'e4'],
              anchor: 'e3',
              placement: 'before',
            },
          ],
        },
      },
    });
    assert.equal(reversed.response.success, true);
    const pr = reversed.response.preparedResult;
    assert.equal(pr.executable, true);
    assert.deepEqual(pr.orderedOperationIds, ['op1', 'op2']);
    assert.deepEqual(
      pr.loweredInstructions.map((s) => ({ id: s.id, parentOperationId: s.parentOperationId, type: s.type, ...(s.moveIndex !== undefined ? { moveIndex: s.moveIndex } : {}) })),
      [
        { id: 'op1:create', parentOperationId: 'op1', type: 'createContainer' },
        { id: 'op1:move:0', parentOperationId: 'op1', type: 'move', moveIndex: 0 },
        { id: 'op1:move:1', parentOperationId: 'op1', type: 'move', moveIndex: 1 },
        { id: 'op2', parentOperationId: 'op2', type: 'createContainer' },
      ]
    );

    // validateVirtualTree() failure (non-contiguous group targets e3 + e5) returns executable: false and empty loweredInstructions
    const vtFail = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Non-contiguous group',
          operations: [
            {
              operationId: 'op1',
              op: 'group',
              containerId: 'c1',
              tag: 'section',
              targets: ['e3', 'e5'],
              anchor: 'e3',
              placement: 'before',
            },
          ],
        },
      },
    });
    assert.equal(vtFail.response.success, false);
    assert.equal(vtFail.response.preparedResult.executable, false);
    assert.equal(vtFail.response.preparedResult.requiresLivePreflight, true);
    assert.deepEqual(vtFail.response.preparedResult.loweredInstructions, []);
    assert.ok(vtFail.response.preparedResult.diagnostics.some((d) => d.level === 'error'));

    // Throwing getter on blueprint.meta is caught cleanly (never escapes uncaught)
    const throwingMetaBp = { ...blueprint };
    Object.defineProperty(throwingMetaBp, 'meta', {
      enumerable: true,
      get() { throw new Error('boom:meta'); },
    });
    const metaErr = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint: throwingMetaBp,
        plan: { version: '2.0', intent: 'Safe error', operations: [] },
      },
    });
    assert.equal(metaErr.response.success, false);
    assert.equal(metaErr.response.code, 'PREPARE_ERROR');
  });

  it('PREPARE_STRUCTURAL_PLAN rejects deferred global.cssVariables referenced by createContainer.style and group.style while keeping CSS safety active', async () => {
    const blueprint = buildStructuralBlueprint();

    // 1. Safe deferred global var referenced by createContainer.style
    const createDeferred = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Deferred var on createContainer',
          global: { cssVariables: { '--layout-display': 'flex' } },
          operations: [{
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'div',
            anchor: 'e3',
            placement: 'before',
            style: { display: 'var(--layout-display)' },
          }],
        },
      },
    });
    assert.equal(createDeferred.response.success, false);
    assert.equal(createDeferred.response.preparedResult.executable, false);
    assert.deepEqual(createDeferred.response.preparedResult.loweredInstructions, []);
    assert.ok(createDeferred.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));
    assert.ok(createDeferred.response.preparedResult.diagnostics.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR'));

    // 2. Safe deferred global var referenced inside composite value on group.style
    const groupDeferred = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Deferred var on group',
          global: { cssVariables: { '--card-border': '#334155' } },
          operations: [{
            operationId: 'op1',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            style: { border: '1px solid var(--card-border)' },
          }],
        },
      },
    });
    assert.equal(groupDeferred.response.success, false);
    assert.equal(groupDeferred.response.preparedResult.executable, false);
    assert.deepEqual(groupDeferred.response.preparedResult.loweredInstructions, []);
    assert.ok(groupDeferred.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));
    assert.ok(groupDeferred.response.preparedResult.diagnostics.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR'));

    // 3. Unsafe deferred global var value still triggers CSS preservation violation alongside deferred diagnostics
    const unsafeDeferred = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Unsafe deferred var',
          global: { cssVariables: { '--hide': 'none' } },
          operations: [{
            operationId: 'op1',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            style: { display: 'var(--hide)' },
          }],
        },
      },
    });
    assert.equal(unsafeDeferred.response.success, false);
    assert.equal(unsafeDeferred.response.preparedResult.executable, false);
    assert.deepEqual(unsafeDeferred.response.preparedResult.loweredInstructions, []);
    assert.ok(unsafeDeferred.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));
    assert.ok(unsafeDeferred.response.preparedResult.diagnostics.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR'));
    assert.ok(unsafeDeferred.response.preparedResult.diagnostics.some((d) => d.code !== 'DEFERRED_GLOBAL_CSS_VAR' && d.level === 'error'));
  });

  it('extractCssVarRefs() is quote-aware, escape-aware, supports non-ASCII/escaped names, and PREPARE_STRUCTURAL_PLAN enforces it accurately', async () => {
    // 1. `/*` inside a quoted string must not hide a subsequent var().
    assert.deepEqual(extractCssVarRefs('url("a/*b") var(--deferred)'), ['--deferred']);
    // 2. Escaped quotes (\" and \22 ) and escaped backslash before closing quote must not corrupt boundaries.
    assert.deepEqual(extractCssVarRefs('"foo\\" var(--hidden)" var(--deferred)'), ['--deferred']);
    assert.deepEqual(extractCssVarRefs('"foo\\22 var(--hidden)" var(--deferred)'), ['--deferred']);
    assert.deepEqual(extractCssVarRefs('"foo\\\\" var(--deferred)'), ['--deferred']);
    assert.deepEqual(extractCssVarRefs('\\" var(--deferred)'), ['--deferred']);
    // 3. Literal var(--deferred) inside quoted strings is ignored.
    assert.deepEqual(extractCssVarRefs('"var(--deferred)"'), []);
    assert.deepEqual(extractCssVarRefs("'var(--deferred)'"), []);
    // 4. Comments containing var(--deferred) are ignored while real refs after (and nested) are detected.
    assert.deepEqual(extractCssVarRefs('/* var(--ignored) */ VAR( /* var(--also) */ --deferred, var(--fb))'), ['--deferred', '--fb']);
    // 5. Non-ASCII and escaped custom property names & escaped var() function name.
    assert.deepEqual(extractCssVarRefs('var(--café)'), ['--café']);
    assert.deepEqual(extractCssVarRefs('va\\72 (\\2d\\2d deferred)'), ['--deferred']);
    assert.deepEqual(extractCssVarRefs('my-var(--not-a-var)'), []);

    // Behavioral PREPARE_STRUCTURAL_PLAN checks:
    const blueprint = buildStructuralBlueprint();

    // A. `/*` inside quoted string still catches deferred variable on group.style.
    const commentInQuoteRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Quoted comment marker with deferred var',
          global: { cssVariables: { '--deferred': '#111827' } },
          operations: [{
            operationId: 'op1',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            style: { background: 'url("https://example.test/a/*b") var(--deferred)' },
          }],
        },
      },
    });
    assert.equal(commentInQuoteRes.response.success, false);
    assert.equal(commentInQuoteRes.response.preparedResult.executable, false);
    assert.deepEqual(commentInQuoteRes.response.preparedResult.loweredInstructions, []);
    assert.ok(commentInQuoteRes.response.preparedResult.diagnostics.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR'));

    // B. Variable NOT defined in global.cssVariables does not trigger DEFERRED_GLOBAL_CSS_VAR.
    const nonDeferredRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Non-deferred var alongside unrelated deferred global var',
          global: { cssVariables: { '--other-theme-var': '#0f172a' } },
          operations: [{
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'div',
            anchor: 'e3',
            placement: 'before',
            style: { color: 'var(--site-existing-color)' },
          }],
        },
      },
    });
    assert.equal(
      nonDeferredRes.response.preparedResult.diagnostics.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR'),
      false
    );
    assert.ok(nonDeferredRes.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));
  });

  it('PREPARE_STRUCTURAL_PLAN enforces mixed-policy merged checks (global cycle, create+style box collapse, and c-target setAttr rejection)', async () => {
    const blueprint = buildStructuralBlueprint();

    // 1. Global CSS variable cycle fails preparation even when no container references it
    const cycleRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Cyclic global var',
          global: { cssVariables: { '--a': 'var(--b)', '--b': 'var(--a)' } },
          operations: [{
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'div',
            anchor: 'e3',
            placement: 'before',
          }],
        },
      },
    });
    assert.equal(cycleRes.response.success, false);
    assert.equal(cycleRes.response.preparedResult.executable, false);
    assert.deepEqual(cycleRes.response.preparedResult.loweredInstructions, []);
    assert.ok(cycleRes.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_CSS_VAR_CYCLE'));
    assert.ok(cycleRes.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));

    // 2. Disallowed setAttr on c1 fails validation with loweredInstructions: []
    const badAttrRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Disallowed attr on c1',
          operations: [
            { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
            { operationId: 'op2', op: 'setAttr', targetId: 'c1', attrs: { 'aria-hidden': 'true' }, dependsOn: ['op1'] },
          ],
        },
      },
    });
    assert.equal(badAttrRes.response.success, false);
    assert.equal(badAttrRes.response.preparedResult.executable, false);
    assert.deepEqual(badAttrRes.response.preparedResult.loweredInstructions, []);
    assert.ok(badAttrRes.response.preparedResult.diagnostics.some((d) => d.code === 'DISALLOWED_CONTAINER_ATTR'));

    // 3. createContainer.style + later style(c1) catches COMBINED_BOX_COLLAPSE alongside UNSUPPORTED_RUNTIME_OPERATION
    const collapseRes = await sendBackgroundMessage({
      type: 'PREPARE_STRUCTURAL_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Combined box collapse on c1',
          operations: [
            { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before', style: { width: '0px' } },
            { operationId: 'op2', op: 'style', targetId: 'c1', set: { overflow: 'hidden' }, dependsOn: ['op1'] },
          ],
        },
      },
    });
    assert.equal(collapseRes.response.success, false);
    assert.equal(collapseRes.response.preparedResult.executable, false);
    assert.deepEqual(collapseRes.response.preparedResult.loweredInstructions, []);
    assert.ok(collapseRes.response.preparedResult.diagnostics.some((d) => d.code === 'COMBINED_BOX_COLLAPSE'));
    assert.ok(collapseRes.response.preparedResult.diagnostics.some((d) => d.code === 'UNSUPPORTED_RUNTIME_OPERATION'));
  });
});

describe('background.js V3 Mixed Planner & PREPARE_MIXED_PLAN', () => {
  function buildMixedBlueprint() {
    return serialize({
      records: [
        { id: 'e1', tag: 'body', parent: -1, children: ['e2'], collapsed: false, drop: false, shadow: null },
        { id: 'e2', tag: 'main', role: 'main', parent: 0, children: ['e3', 'e4', 'e5'], collapsed: false, drop: false, shadow: null, st: 's1' },
        { id: 'e3', tag: 'article', parent: 1, children: [], collapsed: false, drop: false, shadow: null, tx: 'Card 1', tl: 6 },
        { id: 'e4', tag: 'article', parent: 1, children: [], collapsed: false, drop: false, shadow: null, tx: 'Card 2', tl: 6 },
        { id: 'e5', tag: 'p', parent: 1, children: [], collapsed: false, drop: false, shadow: null, tx: 'Note', tl: 4 },
      ],
      stats: { visited: 5, kept: 5, elementsInRoot: 5 },
      warnings: [],
      styles: { table: { s1: { display: 'block', font: 'Inter', fs: 16, fw: 400, color: '#000', bg: '#fff' } }, size: 1 },
      timers: {},
      config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
      meta: { host: 'mixed.example', epoch: 7, viewport: [1200, 900], colorScheme: 'light' },
    });
  }

  it('GENERATE_PLAN routes plannerMode: "mixed" with global + 7 ops and rejects invalid plannerMode', async () => {
    await sendBackgroundMessage({ type: 'SET_API_KEY', payload: { apiKey: 'mixed-test-key' } });
    const blueprint = buildMixedBlueprint();

    const validPlan = {
      version: '2.0',
      intent: 'Modern dark card grid',
      global: { colorScheme: 'dark', cssVariables: { '--bg': '#111827' } },
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', backgroundColor: 'var(--bg)' } },
        { operationId: 'op3', op: 'addClass', targetId: 'c1', class: 'card-grid' },
        { operationId: 'op4', op: 'setAttr', targetId: 'c1', attrs: { 'aria-label': 'Cards' } },
      ],
    };

    let capturedBody = null;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify(validPlan) }] } }],
        }),
      };
    };

    try {
      const ok = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Redesign as dark grid', planVersion: '2.0', plannerMode: 'mixed' },
      });
      assert.equal(ok.response.success, true);
      assert.equal(ok.response.planVersion, '2.0');
      assert.equal(ok.response.plannerMode, 'mixed');
      assert.deepEqual(ok.response.executableOps, [...DEFAULT_V3_MIXED_EXECUTABLE_OPS]);
      assert.ok('global' in capturedBody.generationConfig.responseJsonSchema.properties);
      assert.match(capturedBody.contents[0].parts[0].text, /Mixed UI Transformation Planner/);

      const badOnV1 = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Nope', plannerMode: 'mixed' },
      });
      assert.equal(badOnV1.response.success, false);
      assert.equal(badOnV1.response.code, 'INVALID_PLANNER_MODE');

      const badMode = await sendBackgroundMessage({
        type: 'GENERATE_PLAN',
        payload: { blueprint, prompt: 'Nope', planVersion: '2.0', plannerMode: 'bogus' },
      });
      assert.equal(badMode.response.success, false);
      assert.equal(badMode.response.code, 'INVALID_PLANNER_MODE');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('PREPARE_MIXED_PLAN succeeds with complete executionSteps, suppresses only GLOBAL_THEME_DEFERRED, and rejects transition/animation/!important', async () => {
    const blueprint = buildMixedBlueprint();
    const okRes = await sendBackgroundMessage({
      type: 'PREPARE_MIXED_PLAN',
      payload: {
        blueprint,
        plan: {
          version: '2.0',
          intent: 'Complete mixed redesign',
          global: { colorScheme: 'dark', cssVariables: { '--tx-bg': '#111827', '--tx-fg': '#f9fafb' } },
          operations: [
            { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
            { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', backgroundColor: 'var(--tx-bg)', color: 'var(--tx-fg)' } },
            { operationId: 'op3', op: 'addClass', targetId: 'e5', class: 'tx-note' },
            { operationId: 'op4', op: 'removeClass', targetId: 'e5', class: 'tx-note' },
            { operationId: 'op5', op: 'setAttr', targetId: 'c1', attrs: { 'aria-label': 'Card grid' } },
            { operationId: 'op6', op: 'removeAttr', targetId: 'e5', attrs: ['data-testid'] },
          ],
        },
      },
    });
    assert.equal(okRes.response.success, true);
    const pr = okRes.response.preparedResult;
    assert.equal(pr.executable, true);
    assert.equal(pr.plannerMode, 'mixed');
    assert.equal(pr.requiresLivePreflight, true);
    assert.deepEqual(pr.globalConfig, { colorScheme: 'dark', cssVariableKeys: ['--tx-bg', '--tx-fg'] });
    assert.equal(pr.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'), false);
    assert.equal(pr.diagnostics.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR'), false);
    assert.ok(pr.executionSteps.some((s) => s.kind === 'global.colorScheme'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'global.cssVariable' && s.variable === '--tx-bg'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'createContainer' && s.containerId === 'c1'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'move' && s.targetId === 'e3'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'style' && s.targetId === 'c1'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'addClass' && s.targetId === 'e5'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'removeClass' && s.targetId === 'e5'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'setAttr' && s.targetId === 'c1'));
    assert.ok(pr.executionSteps.some((s) => s.kind === 'removeAttr' && s.targetId === 'e5'));

    // Non-GLOBAL_THEME_DEFERRED diagnostics remain preserved (e.g. incomplete parent warning).
    const bpIncomplete = buildMixedBlueprint();
    bpIncomplete.nodes.e2.omit = 1;
    const warnRes = await sendBackgroundMessage({
      type: 'PREPARE_MIXED_PLAN',
      payload: {
        blueprint: bpIncomplete,
        plan: {
          version: '2.0',
          intent: 'Keep other warnings',
          global: { colorScheme: 'dark' },
          operations: [
            { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
          ],
        },
      },
    });
    assert.equal(warnRes.response.success, true);
    assert.equal(warnRes.response.preparedResult.diagnostics.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'), false);
    assert.equal(warnRes.response.preparedResult.diagnostics.some((d) => d.code === 'BLUEPRINT_INCOMPLETE_PARENT'), true);

    // Reject transition, animation, and !important with empty executionSteps.
    for (const [badSet, expectedCode] of [
      [{ transition: 'all 0.2s' }, 'DEFERRED_STYLE_SHORTHAND'],
      [{ animation: 'fade 1s' }, 'DEFERRED_STYLE_SHORTHAND'],
      [{ color: 'red !important' }, 'IMPORTANT_NOT_ALLOWED'],
    ]) {
      const badRes = await sendBackgroundMessage({
        type: 'PREPARE_MIXED_PLAN',
        payload: {
          blueprint,
          plan: {
            version: '2.0',
            intent: 'Rejected style',
            operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: badSet }],
          },
        },
      });
      assert.equal(badRes.response.success, false);
      assert.equal(badRes.response.preparedResult.executable, false);
      assert.deepEqual(badRes.response.preparedResult.executionSteps, []);
      assert.ok(badRes.response.preparedResult.diagnostics.some((d) => d.code === expectedCode));
    }
  });

  it('PREPARE_MIXED_PLAN enforces every V3 resource budget boundary cleanly', async () => {
    const blueprint = buildMixedBlueprint();
    const prep = (plan) => sendBackgroundMessage({ type: 'PREPARE_MIXED_PLAN', payload: { blueprint, plan } });

    // 1. MAX_OPERATIONS = 150
    const makeOps = (n) => Array.from({ length: n }, (_, i) => ({
      operationId: `op${i + 1}`, op: 'addClass', targetId: 'e5', class: `c${i}`,
    }));
    const opsOk = await prep({ version: '2.0', intent: 'ops ok', operations: makeOps(V3_MIXED_LIMITS.MAX_OPERATIONS) });
    assert.equal(opsOk.response.success, true);
    const opsBad = await prep({ version: '2.0', intent: 'ops bad', operations: makeOps(V3_MIXED_LIMITS.MAX_OPERATIONS + 1) });
    assert.equal(opsBad.response.success, false);
    assert.equal(opsBad.response.code, 'MAX_OPERATIONS_EXCEEDED');
    assert.deepEqual(opsBad.response.preparedResult.executionSteps, []);

    // 2. MAX_GLOBAL_CSS_VARS = 80
    const makeVars = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`--v${i}`, '#111111']));
    const varsOk = await prep({ version: '2.0', intent: 'vars ok', global: { cssVariables: makeVars(V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS) }, operations: [] });
    assert.equal(varsOk.response.success, true);
    const varsBad = await prep({ version: '2.0', intent: 'vars bad', global: { cssVariables: makeVars(V3_MIXED_LIMITS.MAX_GLOBAL_CSS_VARS + 1) }, operations: [] });
    assert.equal(varsBad.response.success, false);
    assert.equal(varsBad.response.code, 'MAX_GLOBAL_CSS_VARS_EXCEEDED');

    // 3. MAX_STYLE_PROPS_PER_OP = 40
    const styleProps = [
      'color', 'backgroundColor', 'backgroundSize', 'backgroundRepeat', 'backgroundOrigin',
      'backgroundClip', 'opacity', 'fontFamily', 'fontSize', 'fontWeight',
      'fontStyle', 'lineHeight', 'letterSpacing', 'textTransform', 'textDecoration',
      'textAlign', 'whiteSpace', 'wordBreak', 'overflowWrap', 'marginTop',
      'marginRight', 'marginBottom', 'marginLeft', 'paddingTop', 'paddingRight',
      'paddingBottom', 'paddingLeft', 'minWidth', 'minHeight', 'maxWidth',
      'maxHeight', 'boxSizing', 'flexDirection', 'flexWrap', 'justifyContent',
      'alignItems', 'alignContent', 'rowGap', 'columnGap', 'flexGrow',
      'flexShrink',
    ];
    const makeStyleSet = (n) => Object.fromEntries(styleProps.slice(0, n).map((k) => [k, '1px']));
    const styleBad = await prep({
      version: '2.0',
      intent: 'style props bad',
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e5', set: makeStyleSet(V3_MIXED_LIMITS.MAX_STYLE_PROPS_PER_OP + 1) }],
    });
    assert.equal(styleBad.response.success, false);
    assert.equal(styleBad.response.code, 'MAX_STYLE_PROPS_EXCEEDED');

    // 4. MAX_GROUP_TARGETS = 60
    const groupBad = await prep({
      version: '2.0',
      intent: 'group targets bad',
      operations: [{
        operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section',
        targets: Array.from({ length: V3_MIXED_LIMITS.MAX_GROUP_TARGETS + 1 }, (_, i) => `e${10 + i}`),
        anchor: 'e10', placement: 'before',
      }],
    });
    assert.equal(groupBad.response.success, false);
    assert.equal(groupBad.response.code, 'MAX_GROUP_TARGETS_EXCEEDED');

    // 5. MAX_DEPENDS_ON_PER_OP = 30
    const depsBad = await prep({
      version: '2.0',
      intent: 'deps bad',
      operations: [
        ...Array.from({ length: V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP + 1 }, (_, i) => ({
          operationId: `op${i + 1}`, op: 'addClass', targetId: 'e5', class: `d${i}`,
        })),
        {
          operationId: 'op99', op: 'addClass', targetId: 'e5', class: 'last',
          dependsOn: Array.from({ length: V3_MIXED_LIMITS.MAX_DEPENDS_ON_PER_OP + 1 }, (_, i) => `op${i + 1}`),
        },
      ],
    });
    assert.equal(depsBad.response.success, false);
    assert.equal(depsBad.response.code, 'MAX_DEPENDS_ON_EXCEEDED');

    // 6. MAX_ATTRS_PER_OP = 20
    const attrsBad = await prep({
      version: '2.0',
      intent: 'attrs bad',
      operations: [{
        operationId: 'op1', op: 'removeAttr', targetId: 'e5',
        attrs: Array.from({ length: V3_MIXED_LIMITS.MAX_ATTRS_PER_OP + 1 }, () => 'data-testid'),
      }],
    });
    assert.equal(attrsBad.response.success, false);
    assert.equal(attrsBad.response.code, 'MAX_ATTRS_EXCEEDED');

    // 7. MAX_PLAN_BYTES = 262144
    const bytesBad = await prep({
      version: '2.0',
      intent: 'x'.repeat(V3_MIXED_LIMITS.MAX_PLAN_BYTES + 100),
      operations: [],
    });
    assert.equal(bytesBad.response.success, false);
    assert.equal(bytesBad.response.code, 'MAX_PLAN_BYTES_EXCEEDED');
  });
});
