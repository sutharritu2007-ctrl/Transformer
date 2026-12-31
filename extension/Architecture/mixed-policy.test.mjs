import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, toPlannerView } from './serialize.js';
import { validateMixedPlanPolicy } from './mixed-policy.js';

function makeBlueprint() {
  const raw = serialize({
    records: [
      { id: 'e1', tag: 'body', children: ['e2'], bx: [0, 0, 1200, 900], vis: 'visible', collapsed: false, drop: false },
      { id: 'e2', tag: 'main', role: 'main', children: ['e3', 'e4', 'e5'], bx: [0, 0, 1200, 900], vis: 'visible', collapsed: false, drop: false },
      { id: 'e3', tag: 'article', children: [], bx: [10, 10, 300, 100], vis: 'visible', collapsed: false, drop: false },
      { id: 'e4', tag: 'article', children: [], bx: [10, 120, 300, 100], vis: 'visible', collapsed: false, drop: false },
      { id: 'e5', tag: 'iframe', protect: 'frame', children: [], bx: [10, 230, 400, 200], vis: 'visible', collapsed: false, drop: false },
    ],
    stats: { visited: 5, kept: 5, elementsInRoot: 5 },
    warnings: [],
    styles: { table: {}, size: 0 },
    timers: { measure: 0, style: 0, semantics: 0 },
    config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
    meta: { host: 'mixed.example', title: 'Mixed Policy', dir: 'ltr', viewport: [1200, 900], scroll: [0, 0], docSize: [1200, 900], epoch: 3, colorScheme: 'light' },
    inferred: { regions: [], groups: [] },
  });
  return toPlannerView(raw);
}

describe('mixed-policy.js (Stage P3.1)', () => {
  it('merges createContainer.style and group.style with later style(c1) operations and catches combined box collapse', () => {
    const blueprint = makeBlueprint();

    // createContainer.style + later style(c1) causing COMBINED_BOX_COLLAPSE
    const createCollapse = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Collapse created container',
        operations: [
          {
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'div',
            anchor: 'e3',
            placement: 'before',
            style: { width: '0px' },
          },
          {
            operationId: 'op2',
            op: 'style',
            targetId: 'c1',
            set: { overflow: 'hidden' },
            dependsOn: ['op1'],
          },
        ],
      },
      blueprint
    );
    assert.equal(createCollapse.valid, false);
    assert.equal(createCollapse.executable, false);
    assert.ok(createCollapse.errors.some((d) => d.code === 'COMBINED_BOX_COLLAPSE' && d.targetId === 'c1'));

    // group.style + later style(c1) causing COMBINED_BOX_COLLAPSE
    const groupCollapse = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Collapse grouped container',
        operations: [
          {
            operationId: 'op1',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            style: { height: '0px' },
          },
          {
            operationId: 'op2',
            op: 'style',
            targetId: 'c1',
            set: { overflowY: 'hidden' },
            dependsOn: ['op1'],
          },
        ],
      },
      blueprint
    );
    assert.equal(groupCollapse.valid, false);
    assert.equal(groupCollapse.executable, false);
    assert.ok(groupCollapse.errors.some((d) => d.code === 'COMBINED_BOX_COLLAPSE' && d.targetId === 'c1'));

    // Valid createContainer + style(c1) passes cleanly and is JSON-safe
    const valid = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Safe container styling',
        operations: [
          {
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'section',
            role: 'region',
            anchor: 'e3',
            placement: 'before',
            style: { display: 'grid', gap: '12px' },
            attrs: { 'data-component': 'tx-hero', 'aria-label': 'Hero' },
          },
          {
            operationId: 'op2',
            op: 'style',
            targetId: 'c1',
            set: { padding: '16px', backgroundColor: '#0f172a' },
            dependsOn: ['op1'],
          },
        ],
      },
      blueprint
    );
    assert.equal(valid.valid, true);
    assert.equal(valid.executable, true);
    assert.deepEqual(valid.orderedOperationIds, ['op1', 'op2']);
    assert.equal(JSON.stringify(valid), JSON.stringify(JSON.parse(JSON.stringify(valid))));
  });

  it('merges multiple style(e3) operations, catches individual masked violations, and respects explicit DAG order before/after group', () => {
    const blueprint = makeBlueprint();

    // Multiple style(e3) ops combining into box collapse
    const mergedSite = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Split box collapse on e3',
        operations: [
          { operationId: 'op1', op: 'style', targetId: 'e3', set: { width: '0px' } },
          { operationId: 'op2', op: 'style', targetId: 'e3', set: { overflow: 'hidden' }, dependsOn: ['op1'] },
        ],
      },
      blueprint
    );
    assert.equal(mergedSite.valid, false);
    assert.ok(mergedSite.errors.some((d) => d.code === 'COMBINED_BOX_COLLAPSE' && d.targetId === 'e3'));

    // Individual dangerous display: none masked by later display: flex MUST still fail
    const maskedDangerous = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Masked display none',
        operations: [
          { operationId: 'op1', op: 'style', targetId: 'e3', set: { display: 'none' } },
          { operationId: 'op2', op: 'style', targetId: 'e3', set: { display: 'flex' }, dependsOn: ['op1'] },
        ],
      },
      blueprint
    );
    assert.equal(maskedDangerous.valid, false);
    assert.ok(maskedDangerous.errors.some((d) => d.operationId === 'op1'));

    // Explicit dependency forces visual op BEFORE group (reversing phase tie-breaker)
    const visualBeforeGroup = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Style e3 before group then style c1',
        operations: [
          { operationId: 'op1', op: 'style', targetId: 'e3', set: { padding: '8px' } },
          {
            operationId: 'op2',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            dependsOn: ['op1'],
          },
          { operationId: 'op3', op: 'style', targetId: 'c1', set: { gap: '16px' }, dependsOn: ['op2'] },
        ],
      },
      blueprint
    );
    assert.equal(visualBeforeGroup.valid, true, JSON.stringify(visualBeforeGroup.errors));
    assert.deepEqual(visualBeforeGroup.orderedOperationIds, ['op1', 'op2', 'op3']);

    // Visual op explicitly ordered AFTER group via dependsOn
    const visualAfterGroup = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Style e3 after group',
        operations: [
          {
            operationId: 'op1',
            op: 'group',
            containerId: 'c1',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
          },
          { operationId: 'op2', op: 'style', targetId: 'e3', set: { padding: '10px' }, dependsOn: ['op1'] },
        ],
      },
      blueprint
    );
    assert.equal(visualAfterGroup.valid, true);
    assert.deepEqual(visualAfterGroup.orderedOperationIds, ['op1', 'op2']);
  });

  it('validates merged container/site attributes, trusted metadata, and global CSS variable deferral', () => {
    const blueprint = makeBlueprint();

    // Initial container attrs + later valid setAttr(c1) succeeds
    const okAttrs = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Merged container attrs',
        operations: [
          {
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'section',
            role: 'region',
            anchor: 'e3',
            placement: 'before',
            attrs: { 'data-component': 'tx-group' },
          },
          {
            operationId: 'op2',
            op: 'setAttr',
            targetId: 'c1',
            attrs: { 'aria-label': 'Grouped cards' },
            dependsOn: ['op1'],
          },
        ],
      },
      blueprint
    );
    assert.equal(okAttrs.valid, true, JSON.stringify(okAttrs.errors));
    assert.equal(okAttrs.targetSummaries[0].metadataSource, 'owned-container');

    // Direct policy call on crafted virtual-tree result still catches protected semantic attr removal
    const craftedRes = validateMixedPlanPolicy(
      null,
      blueprint,
      {
        valid: true,
        errors: [],
        warnings: [],
        orderedOperationIds: ['op1', 'op2'],
        orderedOperations: [
          {
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'section',
            role: 'region',
            anchor: 'e3',
            placement: 'before',
            attrs: { 'data-component': 'tx-group', 'aria-label': 'Cards' },
          },
          {
            operationId: 'op2',
            op: 'removeAttr',
            targetId: 'c1',
            attrs: ['aria-label'],
          },
        ],
        globalConfig: {},
      }
    );
    assert.equal(craftedRes.valid, false);
    assert.ok(craftedRes.errors.some((d) => d.code === 'PROTECTED_CONTAINER_ATTR' && d.attribute === 'aria-label'));

    // Site element with trusted getTargetMeta uses registry-meta; deferred global var fails closed
    const withGlobal = validateMixedPlanPolicy(
      {
        version: '2.0',
        intent: 'Deferred var + unrelated global var',
        global: {
          colorScheme: 'dark',
          cssVariables: { '--bg': '#0f172a', '--bad': 'var(--bad)' },
        },
        operations: [
          { operationId: 'op1', op: 'style', targetId: 'e3', set: { backgroundColor: 'var(--bg)' } },
          { operationId: 'op2', op: 'style', targetId: 'e4', set: { color: 'var(--site-color)' } },
        ],
      },
      blueprint,
      null,
      {
        getTargetMeta(id) {
          if (id === 'e3') {
            return {
              tier: 'content-bearing',
              hasOwnText: true,
              hasInteractiveDescendant: false,
              hasContentDescendant: false,
              isAccessibilityHidden: false,
              isExplicitlyDecorative: false,
              protect: null,
              complete: true,
            };
          }
          if (id === 'e4') {
            // Invalid metadata record must fall back conservatively to blueprint classification.
            return { targetTier: 'decorative', protect: null, complete: true };
          }
          return null;
        },
      }
    );
    assert.equal(withGlobal.valid, false);
    assert.ok(withGlobal.warnings.some((d) => d.code === 'GLOBAL_THEME_DEFERRED'));
    assert.ok(withGlobal.errors.some((d) => d.code === 'GLOBAL_CSS_VAR_CYCLE'));
    assert.ok(withGlobal.errors.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR' && d.targetId === 'e3'));
    assert.equal(withGlobal.errors.some((d) => d.code === 'DEFERRED_GLOBAL_CSS_VAR' && d.targetId === 'e4'), false);
    assert.equal(withGlobal.targetSummaries.find((s) => s.targetId === 'e3').metadataSource, 'registry-meta');
    assert.equal(withGlobal.targetSummaries.find((s) => s.targetId === 'e4').metadataSource, 'blueprint');
  });

  it('fails closed on virtual-tree failure, malformed options, and throwing inputs without mutating inputs', () => {
    const blueprint = makeBlueprint();
    const bpBefore = JSON.stringify(blueprint);

    const vtFail = validateMixedPlanPolicy(
      {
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
      blueprint
    );
    assert.equal(vtFail.valid, false);
    assert.equal(vtFail.executable, false);
    assert.ok(vtFail.errors.length > 0);

    const badOpts = validateMixedPlanPolicy(
      { version: '2.0', intent: 'Bad opts', operations: [] },
      blueprint,
      null,
      []
    );
    assert.equal(badOpts.valid, false);
    assert.ok(badOpts.errors.some((d) => d.code === 'INVALID_POLICY_OPTIONS'));

    const throwingVt = {
      get valid() { throw new Error('boom:vt'); },
    };
    const threw = validateMixedPlanPolicy({}, blueprint, throwingVt);
    assert.equal(threw.valid, false);
    assert.equal(threw.executable, false);
    assert.ok(threw.errors.some((d) => d.code === 'MIXED_POLICY_ERROR'));

    assert.equal(JSON.stringify(blueprint), bpBefore);
  });

  it('threads resolveComposite opt-in through Pass 3a and Pass 3b while keeping default opt-out unchanged', () => {
    const blueprint = makeBlueprint();
    const plan = {
      version: '2.0',
      intent: 'Composite border with global token',
      global: { cssVariables: { '--border-subtle': 'rgb(221, 211, 194)' } },
      operations: [
        {
          operationId: 'op1',
          op: 'style',
          targetId: 'e2',
          set: { borderBottom: '1px solid var(--border-subtle)' },
        },
      ],
    };
    const rawBefore = JSON.stringify(plan);

    // Default (opt-out): emits CSS_VAR_COMPOSITE_UNVERIFIED warnings on both Pass 3a and Pass 3b.
    const optOut = validateMixedPlanPolicy(plan, blueprint, null, { checkDeferredGlobalVars: false });
    assert.equal(optOut.valid, true);
    assert.equal(optOut.warnings.filter((w) => w.code === 'CSS_VAR_COMPOSITE_UNVERIFIED').length, 2);

    // Non-boolean resolveComposite fails closed.
    const badFlag = validateMixedPlanPolicy(plan, blueprint, null, { resolveComposite: 'yes' });
    assert.equal(badFlag.valid, false);
    assert.ok(badFlag.errors.some((e) => e.code === 'INVALID_POLICY_OPTIONS'));

    // V3 opt-in: resolves cleanly across BOTH Pass 3a and Pass 3b, leaving original plan untouched.
    const optIn = validateMixedPlanPolicy(plan, blueprint, null, {
      checkDeferredGlobalVars: false,
      resolveComposite: true,
    });
    assert.equal(optIn.valid, true);
    assert.equal(optIn.warnings.filter((w) => w.code === 'CSS_VAR_COMPOSITE_UNVERIFIED').length, 0);
    assert.equal(JSON.stringify(plan), rawBefore);
  });
});
