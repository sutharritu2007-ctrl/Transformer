import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CONTAINERS,
  MAX_ADDED_DEPTH,
  buildStructuralGraph,
  topologicalSortGraph,
  lowerGroupOperation,
  validateVirtualTree,
} from './structural-graph.js';

function makeBlueprint(overrides = {}) {
  return {
    v: '0.1',
    meta: { host: 'example.com', title: 'Test', epoch: 1, viewport: [1200, 900], colorScheme: 'light' },
    root: 'e1',
    nodes: {
      e1: { t: 'body', c: ['e2'] },
      e2: { t: 'main', r: 'main', c: ['e3', 'e4', 'e5', 'e6'] },
      e3: { t: 'article', c: ['e7'] },
      e4: { t: 'article' },
      e5: { t: 'article' },
      e6: { t: 'aside', c: ['e8'] },
      e7: { t: 'p', tx: 'Hello', tl: 5 },
      e8: { t: 'iframe', p: 'frame' },
    },
    styles: {},
    inferred: { regions: [], groups: [] },
    ...overrides,
  };
}

describe('structural-graph.js (V2.0)', () => {
  it('enforces exported V2.1 numeric limits', () => {
    assert.equal(MAX_CONTAINERS, 30);
    assert.equal(MAX_ADDED_DEPTH, 1);
  });

  it('builds DAG with separated operationId, containerId, and implicit/explicit dependencies', () => {
    const plan = {
      version: '2.0',
      intent: 'Group articles and style wrapper',
      operations: [
        {
          operationId: 'op3',
          op: 'style',
          targetId: 'c1',
          set: { padding: '16px' },
        },
        {
          operationId: 'op1',
          op: 'group',
          containerId: 'c1',
          tag: 'div',
          targets: ['e3', 'e4', 'e5'],
          anchor: 'e3',
          placement: 'before',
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

    const graph = buildStructuralGraph(plan);
    assert.equal(graph.valid, true, JSON.stringify(graph.errors));
    assert.deepEqual(topologicalSortGraph(graph), ['op1', 'op2', 'op3']);
    assert.equal(graph.containerDeclarations.get('c1'), 'op1');
    assert.equal(graph.containerDeclarations.get('c2'), 'op2');

    // Implicit dependency from group op1 -> style op3 MUST require macro completion + success.
    const macroEdge = graph.edges.find((e) => e.from === 'op1' && e.to === 'op3');
    assert.ok(macroEdge);
    assert.equal(macroEdge.explicit, false);
    assert.equal(macroEdge.implicit, true);
    assert.deepEqual(macroEdge.kinds, ['implicit-macro-completion']);
    assert.deepEqual(macroEdge.containerIds, ['c1']);
    assert.equal(macroEdge.requiresSuccess, true);
    assert.equal(macroEdge.completionScope, 'macro-all-lowered');

    // Explicit dependency on group op1 MUST also require macro completion + success.
    const explicitMacroEdge = graph.edges.find((e) => e.from === 'op1' && e.to === 'op2');
    assert.ok(explicitMacroEdge);
    assert.equal(explicitMacroEdge.explicit, true);
    assert.equal(explicitMacroEdge.implicit, true);
    assert.deepEqual(explicitMacroEdge.kinds, ['explicit-macro', 'implicit-macro-completion']);
    assert.deepEqual(explicitMacroEdge.containerIds, ['c1']);
    assert.equal(explicitMacroEdge.requiresSuccess, true);
    assert.equal(explicitMacroEdge.completionScope, 'macro-all-lowered');
    assert.equal(graph.edges.length, 2);
  });

  it('merges overlapping explicit and implicit edges into one consistent DAG edge', () => {
    const plan = {
      version: '2.0',
      intent: 'Explicit dependsOn duplicates implicit container declaration dependency',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' }, dependsOn: ['op1'] },
      ],
    };
    const graph = buildStructuralGraph(plan);
    assert.equal(graph.valid, true);
    assert.equal(graph.edges.length, 1);
    assert.deepEqual(graph.edges[0], {
      from: 'op1',
      to: 'op2',
      explicit: true,
      implicit: true,
      kinds: ['explicit-macro', 'implicit-macro-completion'],
      containerIds: ['c1'],
      requiresSuccess: true,
      completionScope: 'macro-all-lowered',
    });
    assert.deepEqual(graph.nodes.get('op1').dependents, ['op2']);
    assert.deepEqual(graph.nodes.get('op2').dependencies, ['op1']);
  });

  it('produces deterministic topological ordering with stable tie-breaking', () => {
    const plan = {
      version: '2.0',
      intent: 'Independent ops ordered deterministically by phase, index, operationId',
      operations: [
        { operationId: 'op9', op: 'style', targetId: 'e3', set: { color: 'red' } },
        { operationId: 'op2', op: 'createContainer', containerId: 'c2', tag: 'div', anchor: 'e4', placement: 'before' },
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
        { operationId: 'op5', op: 'group', containerId: 'c3', tag: 'div', targets: ['e4', 'e5'], anchor: 'e4', placement: 'before' },
      ],
    };

    const g1 = buildStructuralGraph(plan);
    const g2 = buildStructuralGraph(plan);
    assert.equal(g1.valid, true);
    assert.deepEqual(g1.orderedOperationIds, ['op2', 'op1', 'op5', 'op9']);
    assert.deepEqual(g1.orderedOperationIds, g2.orderedOperationIds);
  });

  it('rejects duplicate operationId, duplicate containerId, self/unknown/undeclared deps, and cycles', () => {
    const dupOp = buildStructuralGraph({
      version: '2.0',
      intent: 'Dup op',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'e3', set: { color: 'red' } },
        { operationId: 'op1', op: 'style', targetId: 'e4', set: { color: 'blue' } },
      ],
    });
    assert.equal(dupOp.valid, false);
    assert.ok(dupOp.errors.some((e) => e.code === 'DUPLICATE_OPERATION_ID'));

    const dupContainer = buildStructuralGraph({
      version: '2.0',
      intent: 'Dup container',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e4', placement: 'before' },
      ],
    });
    assert.equal(dupContainer.valid, false);
    assert.ok(dupContainer.errors.some((e) => e.code === 'DUPLICATE_CONTAINER_ID'));

    const selfDep = buildStructuralGraph({
      version: '2.0',
      intent: 'Self dep',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'e3', set: { color: 'red' }, dependsOn: ['op1'] },
      ],
    });
    assert.equal(selfDep.valid, false);
    assert.ok(selfDep.errors.some((e) => e.code === 'SELF_DEPENDENCY'));

    const unknownDep = buildStructuralGraph({
      version: '2.0',
      intent: 'Unknown dep',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'e3', set: { color: 'red' }, dependsOn: ['op99'] },
      ],
    });
    assert.equal(unknownDep.valid, false);
    assert.ok(unknownDep.errors.some((e) => e.code === 'UNKNOWN_DEPENDENCY_OP'));

    const undeclared = buildStructuralGraph({
      version: '2.0',
      intent: 'Undeclared c99',
      operations: [
        { operationId: 'op1', op: 'style', targetId: 'c99', set: { color: 'red' } },
      ],
    });
    assert.equal(undeclared.valid, false);
    assert.ok(undeclared.errors.some((e) => e.code === 'CONTAINER_NOT_DECLARED'));

    const cycle = buildStructuralGraph({
      version: '2.0',
      intent: 'Cycle',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'c2', placement: 'before' },
        { operationId: 'op2', op: 'createContainer', containerId: 'c2', tag: 'div', anchor: 'c1', placement: 'before' },
      ],
    });
    assert.equal(cycle.valid, false);
    assert.ok(cycle.errors.some((e) => e.code === 'DEPENDENCY_CYCLE'));

    // Implicit container declaration edge cannot be reversed by explicit dependsOn.
    const reverseDep = buildStructuralGraph({
      version: '2.0',
      intent: 'Reverse explicit dep',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before', dependsOn: ['op2'] },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' } },
      ],
    });
    assert.equal(reverseDep.valid, false);
    assert.ok(reverseDep.errors.some((e) => e.code === 'DEPENDENCY_CYCLE'));
  });

  it('lowers group operations preserving exact target order and anchor semantics', () => {
    const res = lowerGroupOperation({
      operationId: 'op2',
      op: 'group',
      containerId: 'c1',
      tag: 'div',
      targets: ['e3', 'e4', 'e5'],
      anchor: 'e3',
      placement: 'before',
      style: { display: 'grid' },
    });
    assert.equal(res.valid, true);
    assert.equal(res.lowered.length, 4);
    assert.equal(res.lowered[0].id, 'op2:create');
    assert.equal(res.lowered[0].anchor, 'e3');
    assert.equal(res.lowered[0].placement, 'before');
    assert.deepEqual(
      res.lowered.slice(1).map((m) => [m.id, m.targetId, m.parentContainerId, m.moveIndex]),
      [
        ['op2:move:0', 'e3', 'c1', 0],
        ['op2:move:1', 'e4', 'c1', 1],
        ['op2:move:2', 'e5', 'c1', 2],
      ]
    );

    const badAnchor = lowerGroupOperation({
      operationId: 'op2',
      op: 'group',
      containerId: 'c1',
      tag: 'div',
      targets: ['e3', 'e4'],
      anchor: 'e4',
      placement: 'before',
    });
    assert.equal(badAnchor.valid, false);
    assert.equal(badAnchor.error.code, 'INVALID_GROUP_ANCHOR');
  });

  it('validates virtual tree with sibling owned anchor allowed and nested owned parent rejected', () => {
    const bp = makeBlueprint();
    const validPlan = {
      version: '2.0',
      intent: 'Group articles then insert sibling container before owned wrapper c1',
      operations: [
        {
          operationId: 'op1',
          op: 'group',
          containerId: 'c1',
          tag: 'div',
          targets: ['e3', 'e4', 'e5'],
          anchor: 'e3',
          placement: 'before',
          style: { display: 'grid', gap: '16px' },
        },
        {
          operationId: 'op2',
          op: 'createContainer',
          containerId: 'c2',
          tag: 'div',
          anchor: 'c1', // Sibling of c1 under e2 (NOT nested!)
          placement: 'before',
        },
        {
          operationId: 'op3',
          op: 'style',
          targetId: 'c1',
          set: { padding: '12px' },
          dependsOn: ['op1'],
        },
      ],
    };

    const vt = validateVirtualTree(validPlan, bp);
    assert.equal(vt.valid, true, JSON.stringify(vt.errors));
    assert.equal(vt.requiresLivePreflight, true);
    assert.ok(vt.livePreflightRequirements.includes('intervening-comment-and-text-check'));
    assert.ok(vt.livePreflightRequirements.includes('owned-containers-ancestor-and-descendant-check'));
    assert.deepEqual(vt.virtualTree.siteNodes.get('e2').children, ['c2', 'c1', 'e6']);
    assert.deepEqual(vt.virtualTree.containers.get('c1').children, ['e3', 'e4', 'e5']);
    assert.equal(vt.virtualTree.containers.get('c2').parentId, 'e2');
    assert.equal(vt.loweredGroups.get('op1').length, 4);

    // Inserting before e3 AFTER op1 moved e3 inside c1 MUST be rejected (MAX_ADDED_DEPTH_EXCEEDED).
    const nestedPlan = {
      version: '2.0',
      intent: 'Try nesting c2 inside c1',
      operations: [
        {
          operationId: 'op1',
          op: 'group',
          containerId: 'c1',
          tag: 'div',
          targets: ['e3', 'e4'],
          anchor: 'e3',
          placement: 'before',
        },
        {
          operationId: 'op2',
          op: 'createContainer',
          containerId: 'c2',
          tag: 'div',
          anchor: 'e3', // e3 now lives inside c1!
          placement: 'before',
          dependsOn: ['op1'],
        },
      ],
    };
    const nestedVt = validateVirtualTree(nestedPlan, bp);
    assert.equal(nestedVt.valid, false);
    assert.ok(nestedVt.errors.some((e) => e.code === 'MAX_ADDED_DEPTH_EXCEEDED'));

    // Second group targeting already-grouped e3 MUST fail with MAX_ADDED_DEPTH_EXCEEDED.
    const doubleGroup = validateVirtualTree({
      version: '2.0',
      intent: 'Double group e3',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
        { operationId: 'op2', op: 'group', containerId: 'c2', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before', dependsOn: ['op1'] },
      ],
    }, bp);
    assert.equal(doubleGroup.valid, false);
    assert.ok(doubleGroup.errors.some((e) => e.code === 'MAX_ADDED_DEPTH_EXCEEDED'));
  });

  it('rejects out-of-order, non-contiguous, cross-parent, protected-subtree, and root-anchor operations', () => {
    const bp = makeBlueprint();

    const outOfOrder = validateVirtualTree({
      version: '2.0',
      intent: 'Out of order targets',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e4', 'e3'], anchor: 'e4', placement: 'before' },
      ],
    }, bp);
    assert.equal(outOfOrder.valid, false);
    assert.ok(outOfOrder.errors.some((e) => e.code === 'GROUP_TARGETS_OUT_OF_ORDER'));

    const nonContiguous = validateVirtualTree({
      version: '2.0',
      intent: 'Skip e4',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e5'], anchor: 'e3', placement: 'before' },
      ],
    }, bp);
    assert.equal(nonContiguous.valid, false);
    assert.ok(nonContiguous.errors.some((e) => e.code === 'GROUP_TARGETS_NOT_CONTIGUOUS'));

    const crossParent = validateVirtualTree({
      version: '2.0',
      intent: 'Cross parent',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e7', 'e4'], anchor: 'e7', placement: 'before' },
      ],
    }, bp);
    assert.equal(crossParent.valid, false);
    assert.ok(crossParent.errors.some((e) => e.code === 'GROUP_TARGETS_PARENT_MISMATCH'));

    const protectedSubtree = validateVirtualTree({
      version: '2.0',
      intent: 'Wrap aside containing iframe',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e5', 'e6'], anchor: 'e5', placement: 'before' },
      ],
    }, bp);
    assert.equal(protectedSubtree.valid, false);
    assert.ok(protectedSubtree.errors.some((e) => e.code === 'PROTECTED_SUBTREE_TARGET'));

    const rootAnchor = validateVirtualTree({
      version: '2.0',
      intent: 'Before root',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e1', placement: 'before' },
      ],
    }, bp);
    assert.equal(rootAnchor.valid, false);
    assert.ok(rootAnchor.errors.some((e) => e.code === 'MISSING_INSERTION_PARENT'));
  });

  it('reports live preflight requirements when blueprint parent is incomplete or has collapsed wrappers', () => {
    const bp = makeBlueprint({
      nodes: {
        e1: { t: 'body', c: ['e2'] },
        e2: { t: 'main', c: ['e3', 'e4'], omit: 2, rep: 0, cw: 1 },
        e3: { t: 'article', cw: 1 },
        e4: { t: 'article' },
      },
    });
    const vt = validateVirtualTree({
      version: '2.0',
      intent: 'Group on incomplete parent',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
      ],
    }, bp);
    assert.equal(vt.valid, true);
    assert.equal(vt.requiresLivePreflight, true);
    assert.ok(vt.livePreflightRequirements.includes('incomplete-parent-contiguity-check'));
    assert.ok(vt.livePreflightRequirements.includes('collapsed-wrapper-live-contiguity-check'));
    assert.ok(vt.warnings.some((w) => w.code === 'BLUEPRINT_INCOMPLETE_PARENT'));
    assert.ok(vt.warnings.some((w) => w.code === 'COLLAPSED_WRAPPER_PRESENT'));
  });

  it('fails closed on malformed blueprints and duplicate parent references', () => {
    const plan = { version: '2.0', intent: 'No-op', operations: [] };
    assert.equal(validateVirtualTree(plan, null).valid, false);
    assert.equal(validateVirtualTree(plan, {}).valid, false);
    assert.equal(validateVirtualTree(plan, { nodes: { bad: { t: 'div' } } }).valid, false);

    const dupParentBp = {
      v: '0.1',
      nodes: {
        e1: { t: 'body', c: ['e2', 'e3'] },
        e2: { t: 'div', c: ['e4'] },
        e3: { t: 'div', c: ['e4'] },
        e4: { t: 'p' },
      },
    };
    const res = validateVirtualTree(plan, dupParentBp);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.code === 'INVALID_BLUEPRINT_TREE'));
  });

  it('does not mutate the input blueprint', () => {
    const bp = makeBlueprint();
    const before = JSON.stringify(bp);
    const vt = validateVirtualTree({
      version: '2.0',
      intent: 'Group',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' },
      ],
    }, bp);
    assert.equal(vt.valid, true);
    assert.equal(JSON.stringify(bp), before);
  });

  it('rejects createContainer and group inside protected parents or ancestors (MAJOR-1)', () => {
    for (const reason of ['editable', 'frame', 'sensitive']) {
      const bp = {
        v: '0.1',
        nodes: {
          e1: { t: 'body', c: ['e2'] },
          e2: { t: 'div', p: reason, c: ['e3', 'e4'] },
          e3: { t: 'p' },
          e4: { t: 'p' },
        },
      };

      const grp = validateVirtualTree({
        version: '2.0',
        intent: `Group inside ${reason}`,
        operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' }],
      }, bp);
      assert.equal(grp.valid, false, `Expected group inside p:"${reason}" to fail`);
      assert.ok(grp.errors.some((e) => e.code === 'PROTECTED_PARENT' && e.protectionReason === reason));

      const cc = validateVirtualTree({
        version: '2.0',
        intent: `createContainer inside ${reason}`,
        operations: [{ operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' }],
      }, bp);
      assert.equal(cc.valid, false, `Expected createContainer inside p:"${reason}" to fail`);
      assert.ok(cc.errors.some((e) => e.code === 'PROTECTED_PARENT' && e.protectionReason === reason));
    }

    // Protected ancestor above an otherwise unprotected insertion parent.
    const deepBp = {
      v: '0.1',
      nodes: {
        e1: { t: 'body', c: ['e2'] },
        e2: { t: 'div', p: 'editable', c: ['e3'] },
        e3: { t: 'div', c: ['e4', 'e5'] },
        e4: { t: 'p' },
        e5: { t: 'p' },
      },
    };
    const deepRes = validateVirtualTree({
      version: '2.0',
      intent: 'Group beneath protected ancestor',
      operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e4', 'e5'], anchor: 'e4', placement: 'before' }],
    }, deepBp);
    assert.equal(deepRes.valid, false);
    assert.ok(deepRes.errors.some((e) => e.code === 'PROTECTED_PARENT' && e.protectedAncestorId === 'e2'));

    // Ordinary unprotected parent remains accepted.
    const okRes = validateVirtualTree({
      version: '2.0',
      intent: 'Group inside ordinary parent',
      operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' }],
    }, makeBlueprint());
    assert.equal(okRes.valid, true);
  });

  it('fails closed on malformed blueprint metadata, protection, child lists, missing nodes, and cycles (MAJOR-2)', () => {
    const emptyPlan = { version: '2.0', intent: 'No-op', operations: [] };

    const badMetaBp = {
      v: '0.1',
      nodes: {
        e1: { t: 'body', c: ['e2'] },
        e2: { t: 'main', c: ['e3'], omit: 'yes', rep: true, cw: -1, sr: 'shadow' },
        e3: { t: 'p', p: undefined },
      },
    };
    const badMeta = validateVirtualTree(emptyPlan, badMetaBp);
    assert.equal(badMeta.valid, false);
    assert.ok(badMeta.errors.some((e) => e.code === 'INVALID_BLUEPRINT_METADATA' && e.field === 'omit'));
    assert.ok(badMeta.errors.some((e) => e.code === 'INVALID_BLUEPRINT_METADATA' && e.field === 'rep'));
    assert.ok(badMeta.errors.some((e) => e.code === 'INVALID_BLUEPRINT_METADATA' && e.field === 'cw'));
    assert.ok(badMeta.errors.some((e) => e.code === 'INVALID_BLUEPRINT_METADATA' && e.field === 'sr'));
    assert.ok(badMeta.errors.some((e) => e.code === 'INVALID_PROTECTION_METADATA'));

    const invalidProtectBp = { v: '0.1', nodes: { e1: { t: 'body', p: 'unknown-reason' } } };
    const invalidProtect = validateVirtualTree(emptyPlan, invalidProtectBp);
    assert.equal(invalidProtect.valid, false);
    assert.ok(invalidProtect.errors.some((e) => e.code === 'INVALID_PROTECTION_METADATA'));

    const nonStringChild = validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'body', c: [123, null, 'e2'] }, e2: { t: 'p' } } });
    assert.equal(nonStringChild.valid, false);
    assert.ok(nonStringChild.errors.some((e) => e.code === 'INVALID_CHILD_ID'));

    const dupChild = validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'body', c: ['e2', 'e2'] }, e2: { t: 'p' } } });
    assert.equal(dupChild.valid, false);
    assert.ok(dupChild.errors.some((e) => e.code === 'DUPLICATE_CHILD_ID'));

    const missingChild = validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'body', c: ['e999'] } } });
    assert.equal(missingChild.valid, false);
    assert.ok(missingChild.errors.some((e) => e.code === 'MISSING_CHILD_NODE'));

    const cycleBp = validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'div', c: ['e2'] }, e2: { t: 'div', c: ['e1'] } } });
    assert.equal(cycleBp.valid, false);
    assert.ok(cycleBp.errors.some((e) => e.code === 'BLUEPRINT_CYCLE'));

    const nonArrayC = validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'div', c: 'e2' }, e2: { t: 'p' } } });
    assert.equal(nonArrayC.valid, false);
    assert.ok(nonArrayC.errors.some((e) => e.code === 'INVALID_CHILD_LIST'));

    const throwingBp = {};
    Object.defineProperty(throwingBp, 'nodes', { enumerable: true, get() { throw new Error('bp boom'); } });
    assert.equal(validateVirtualTree(emptyPlan, throwingBp).valid, false);
  });

  it('propagates DEPENDENCY_FAILED without misleading USE_BEFORE_DECLARATION when prerequisite fails (MINOR-3)', () => {
    const bp = makeBlueprint();
    const res = validateVirtualTree({
      version: '2.0',
      intent: 'op1 fails root anchor, op2 depends on c1, op3 is independent',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e1', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '8px' } },
        { operationId: 'op3', op: 'style', targetId: 'e3', set: { color: 'red' } },
      ],
    }, bp);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.operationId === 'op1' && e.code === 'MISSING_INSERTION_PARENT'));
    assert.ok(res.errors.some((e) => e.operationId === 'op2' && e.code === 'DEPENDENCY_FAILED'));
    assert.equal(res.errors.some((e) => e.code === 'USE_BEFORE_DECLARATION'), false);
    assert.equal(res.virtualTree.containers.size, 0);
  });

  it('flags incomplete/shadowed descendants inside grouped targets for live subtree-safety check (MINOR-4)', () => {
    const bp = {
      v: '0.1',
      nodes: {
        e1: { t: 'body', c: ['e2'] },
        e2: { t: 'main', c: ['e3', 'e4'] },
        e3: { t: 'div', c: ['e5'] },
        e4: { t: 'article' },
        e5: { t: 'div', sr: 'open' },
      },
    };
    const vt = validateVirtualTree({
      version: '2.0',
      intent: 'Group target with open shadow descendant',
      operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' }],
    }, bp);
    assert.equal(vt.valid, true);
    assert.ok(vt.livePreflightRequirements.includes('subtree-safety-live-check'));
    assert.ok(vt.warnings.some((w) => w.code === 'INCOMPLETE_TARGET_SUBTREE'));
  });

  it('V2.0.1: rejects stateful/throwing getters and Proxy traps without invoking getters or throwing', () => {
    const bp = makeBlueprint();
    let anchorCalls = 0;
    const statefulOp = {
      operationId: 'op1',
      op: 'createContainer',
      containerId: 'c1',
      tag: 'div',
      placement: 'before',
    };
    Object.defineProperty(statefulOp, 'anchor', {
      enumerable: true,
      get() {
        anchorCalls++;
        return anchorCalls <= 2 ? 'e3' : 'e4';
      },
    });
    const vt = validateVirtualTree({ version: '2.0', intent: 'Stateful anchor', operations: [statefulOp] }, bp);
    assert.equal(vt.valid, false);
    assert.equal(anchorCalls, 0);
    assert.ok(vt.errors.some((e) => e.code === 'ACCESSOR_PROPERTY_NOT_ALLOWED'));
    assert.equal(vt.virtualTree.containers.size, 0);

    // lowerGroupOperation catches throwing getters and Proxy getPrototypeOf traps.
    const throwOp = Object.defineProperty({}, 'op', { enumerable: true, get() { throw new Error('boom:op'); } });
    assert.equal(lowerGroupOperation(throwOp).valid, false);
    assert.equal(lowerGroupOperation(throwOp).error.code, 'ACCESSOR_PROPERTY_NOT_ALLOWED');

    const throwTargets = { op: 'group', operationId: 'op1', containerId: 'c1', tag: 'div', anchor: 'e3', placement: 'before' };
    Object.defineProperty(throwTargets, 'targets', { enumerable: true, get() { throw new Error('boom:targets'); } });
    assert.equal(lowerGroupOperation(throwTargets).valid, false);

    const proxyThrowProto = new Proxy({}, { getPrototypeOf() { throw new Error('boom:proto'); } });
    assert.equal(lowerGroupOperation(proxyThrowProto).valid, false);
    assert.equal(validateVirtualTree({ version: '2.0', intent: 'ok', operations: [] }, proxyThrowProto).valid, false);
  });

  it('V2.0.1: rejects malformed present blueprint roles (r) while preserving absent r', () => {
    const emptyPlan = { version: '2.0', intent: 'Check r', operations: [] };
    for (const badRole of [999, true, {}, [], null, undefined, '', '   ']) {
      const bp = {
        v: '0.1',
        nodes: {
          e1: { t: 'body', c: ['e2'] },
          e2: { t: 'div', r: badRole },
        },
      };
      const res = validateVirtualTree(emptyPlan, bp);
      assert.equal(res.valid, false, `Expected r=${JSON.stringify(badRole)} to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_BLUEPRINT_METADATA' && e.field === 'r'));
    }

    // Absent r and valid string r remain accepted.
    assert.equal(validateVirtualTree(emptyPlan, makeBlueprint()).valid, true);
  });

  it('V2.0.1: accepts absent p and explicit p: null, rejects own p: undefined and invalid values', () => {
    const emptyPlan = { version: '2.0', intent: 'Check p', operations: [] };

    // Absent p and explicit p: null both mean unprotected.
    assert.equal(validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'body' } } }).valid, true);
    const nullProtectRes = validateVirtualTree({
      version: '2.0',
      intent: 'Group with explicit p: null',
      operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e3', 'e4'], anchor: 'e3', placement: 'before' }],
    }, {
      v: '0.1',
      nodes: {
        e1: { t: 'body', c: ['e2'] },
        e2: { t: 'main', c: ['e3', 'e4'], p: null },
        e3: { t: 'article', p: null },
        e4: { t: 'article' },
      },
    });
    assert.equal(nullProtectRes.valid, true, JSON.stringify(nullProtectRes.errors));

    // Valid protection strings remain protected (accepted in blueprint, rejected as group target/parent).
    for (const reason of ['frame', 'editable', 'sensitive']) {
      assert.equal(validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'div', p: reason } } }).valid, true);
    }

    // Own p: undefined and invalid non-null values still fail closed.
    for (const badProtect of [undefined, '', 'custom', 123, true, {}, []]) {
      const res = validateVirtualTree(emptyPlan, { v: '0.1', nodes: { e1: { t: 'div', p: badProtect } } });
      assert.equal(res.valid, false, `Expected p=${JSON.stringify(badProtect)} to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_PROTECTION_METADATA'));
    }
  });
});
