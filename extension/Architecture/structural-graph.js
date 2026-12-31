/**
 * structural-graph.js
 *
 * Transformer V2.0: Pure structural dependency DAG, deterministic topological
 * ordering, group-lowering specification, and virtual-tree validator.
 *
 * Zero DOM, browser, Chrome API, compiler mutation, or engine dependencies.
 *
 * Responsibilities:
 * - Separate operationId (^op\d+), containerId (^c\d+), and Inspector ID (^e\d+).
 * - Validate operationId/containerId uniqueness and explicit dependsOn edges.
 * - Synthesize implicit container-declaration and macro-completion edges.
 * - Mark every dependency on a macro `group` op with requiresSuccess: true and
 *   completionScope: 'macro-all-lowered' (all lowered sub-instructions must succeed).
 * - Detect cycles deterministically and sort topologically with stable tie-breaking.
 * - Validate V2.1 structural plans against a pure virtual tree derived from
 *   Inspector blueprint v0.1, enforcing MAX_CONTAINERS = 30, MAX_ADDED_DEPTH = 1,
 *   group.anchor === group.targets[0], no nested grouping, and HTML content models.
 *
 * Required future V2.1 live engine preflight checks (out of scope for V2.0):
 * - Require an explicit `ownedContainers instanceof WeakSet` context parameter.
 * - For lowered group instruction sets (`opN:create` + `opN:move:0..k-1`):
 *   verify `createInstr.placement === 'before'` and
 *   `createInstr.anchor === firstMoveInstr.targetId` (reject tampered results with
 *   INVALID_GROUP_ANCHOR).
 * - Verify group targets share one live Element parent/root, are strictly contiguous
 *   in existing DOM order (`t_i.nextElementSibling === t_{i+1}`), have zero intervening
 *   comment nodes (`nodeType === 8`) or non-whitespace text nodes (`nodeType === 3`),
 *   and contain zero `ownedContainers` elements in targets or descendants.
 * - Verify insertionParent (NOT anchor itself) and all ancestors above it are absent
 *   from `ownedContainers`.
 * - Verify parent live computed display (non-flex/non-grid), form ownership, and
 *   safety.js protection on every target and descendant.
 * - On any failed/uncertain lowered step, abort dependents and unwind reverse-order
 *   journal using `W.nextSibling` as bookmark, retaining uncertain entries.
 */

import {
  validateAndSnapshotPlanV2,
  snapshotDataValueV2,
  V2_OPERATION_TYPES,
  V2_MAX_CONTAINERS,
  V2_MAX_ADDED_DEPTH,
  OP_ID_REGEX,
  CONTAINER_ID_REGEX,
  INSPECTOR_ID_REGEX,
  V2_TARGET_ID_REGEX,
} from './transform-plan.js';
import {
  validateContainerInsertion,
  validateGroupContentModel,
} from './dom-content-model.js';
import { isValidProtectValue } from './target-tier.js';

export {
  V2_MAX_CONTAINERS as MAX_CONTAINERS,
  V2_MAX_ADDED_DEPTH as MAX_ADDED_DEPTH,
  OP_ID_REGEX,
  CONTAINER_ID_REGEX,
  INSPECTOR_ID_REGEX,
  V2_TARGET_ID_REGEX,
};

const HAS_OWN = Object.prototype.hasOwnProperty;

const OP_PHASE = Object.freeze({
  [V2_OPERATION_TYPES.CREATE_CONTAINER]: 0,
  [V2_OPERATION_TYPES.GROUP]: 1,
  [V2_OPERATION_TYPES.STYLE]: 2,
  [V2_OPERATION_TYPES.ADD_CLASS]: 2,
  [V2_OPERATION_TYPES.REMOVE_CLASS]: 2,
  [V2_OPERATION_TYPES.SET_ATTR]: 2,
  [V2_OPERATION_TYPES.REMOVE_ATTR]: 2,
});

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function makeDiag(level, code, message, extra = {}) {
  return { level, code, message, ...extra };
}

function compareOpIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

const VALID_SHADOW_MODES = new Set(['open', 'closed']);

/**
 * Deterministic ready-queue tie-breaking:
 *   1. Structural phase (0: createContainer, 1: group, 2: V1 visual/attr ops)
 *   2. Original declaration order (`sourceIndex`, strictly unique per op)
 */
function compareQueueEntries(a, b) {
  if (a.phase !== b.phase) return a.phase - b.phase;
  return a.sourceIndex - b.sourceIndex;
}

function collectReferencedContainerIds(op) {
  const refs = new Set();
  if (typeof op.anchor === 'string' && CONTAINER_ID_REGEX.test(op.anchor)) {
    refs.add(op.anchor);
  }
  if (typeof op.targetId === 'string' && CONTAINER_ID_REGEX.test(op.targetId)) {
    refs.add(op.targetId);
  }
  if (Array.isArray(op.targets)) {
    for (const tid of op.targets) {
      if (typeof tid === 'string' && CONTAINER_ID_REGEX.test(tid)) {
        refs.add(tid);
      }
    }
  }
  return [...refs].sort(compareOpIds);
}

/**
 * Compute deterministic lowering metadata for a V2.1 `group` operation.
 * Preserves exact declared target order — never sorts targets.
 *
 * @param {Object} op - Validated `group` operation.
 * @returns {{ valid: boolean, error?: Object, lowered: Array<Object> }}
 */
export function lowerGroupOperation(rawOp) {
  const snapErrors = [];
  let op;
  try {
    if (!isStrictPlainObject(rawOp)) {
      return {
        valid: false,
        error: makeDiag('error', 'INVALID_GROUP_OPERATION', 'Expected a group operation object'),
        lowered: [],
      };
    }
    const snap = snapshotDataValueV2(rawOp, 'op', (code, message, path) => {
      snapErrors.push(makeDiag('error', code, message, { path }));
    });
    if (!snap.ok) {
      return {
        valid: false,
        error: snapErrors[0] || makeDiag('error', 'INVALID_GROUP_OPERATION', 'Failed to snapshot group operation'),
        lowered: [],
      };
    }
    op = snap.value;
  } catch (err) {
    return {
      valid: false,
      error: makeDiag(
        'error',
        'GROUP_READ_ERROR',
        `Failed to read group operation safely: ${err instanceof Error ? err.message : String(err)}`
      ),
      lowered: [],
    };
  }

  if (op.op !== V2_OPERATION_TYPES.GROUP) {
    return {
      valid: false,
      error: makeDiag('error', 'INVALID_GROUP_OPERATION', 'Expected a group operation object'),
      lowered: [],
    };
  }
  if (typeof op.operationId !== 'string' || !OP_ID_REGEX.test(op.operationId)) {
    return {
      valid: false,
      error: makeDiag('error', 'INVALID_OPERATION_ID', 'Group operationId must match /^op\\d+$/'),
      lowered: [],
    };
  }
  if (typeof op.containerId !== 'string' || !CONTAINER_ID_REGEX.test(op.containerId)) {
    return {
      valid: false,
      error: makeDiag('error', 'INVALID_CONTAINER_ID', 'Group containerId must match /^c\\d+$/'),
      lowered: [],
    };
  }
  if (!Array.isArray(op.targets) || op.targets.length === 0) {
    return {
      valid: false,
      error: makeDiag('error', 'INVALID_GROUP_TARGETS', 'Group targets must be a non-empty array'),
      lowered: [],
    };
  }
  for (let i = 0; i < op.targets.length; i++) {
    if (typeof op.targets[i] !== 'string' || !INSPECTOR_ID_REGEX.test(op.targets[i])) {
      return {
        valid: false,
        error: makeDiag(
          'error',
          typeof op.targets[i] === 'string' && CONTAINER_ID_REGEX.test(op.targets[i])
            ? 'NESTED_GROUPING_NOT_ALLOWED'
            : 'INVALID_GROUP_TARGET',
          `Group target at index ${i} must match /^e\\d+$/`
        ),
        lowered: [],
      };
    }
  }
  if (op.anchor !== op.targets[0]) {
    return {
      valid: false,
      error: makeDiag(
        'error',
        'INVALID_GROUP_ANCHOR',
        `group.anchor ("${String(op.anchor)}") must equal group.targets[0] ("${op.targets[0]}")`,
        { operationId: op.operationId, containerId: op.containerId }
      ),
      lowered: [],
    };
  }
  if (op.placement !== 'before') {
    return {
      valid: false,
      error: makeDiag('error', 'UNSUPPORTED_PLACEMENT', 'group.placement must be "before" in V2.1', {
        operationId: op.operationId,
      }),
      lowered: [],
    };
  }

  const createId = `${op.operationId}:create`;
  const lowered = [
    {
      id: createId,
      parentOperationId: op.operationId,
      type: V2_OPERATION_TYPES.CREATE_CONTAINER,
      containerId: op.containerId,
      tag: op.tag,
      anchor: op.targets[0],
      placement: 'before',
      ...(op.role !== undefined ? { role: op.role } : {}),
      ...(op.style !== undefined ? { style: { ...op.style } } : {}),
      ...(op.attrs !== undefined ? { attrs: { ...op.attrs } } : {}),
    },
  ];

  // Exact declared target order preserved (never sorted).
  for (let i = 0; i < op.targets.length; i++) {
    lowered.push({
      id: `${op.operationId}:move:${i}`,
      parentOperationId: op.operationId,
      type: 'move',
      targetId: op.targets[i],
      parentContainerId: op.containerId,
      position: { kind: 'end' },
      moveIndex: i,
    });
  }

  return { valid: true, lowered };
}

/**
 * Build the structural dependency DAG from a V2.0 plan.
 * Keeps operationId, containerId, and targetId strictly separate.
 *
 * @param {Object} plan
 * @returns {{
 *   valid: boolean,
 *   errors: Array<Object>,
 *   nodes: Map<string, Object>,
 *   containerDeclarations: Map<string, string>,
 *   edges: Array<Object>,
 *   orderedOperationIds: string[],
 *   orderedOperations: Array<Object>
 * }}
 */
export function buildStructuralGraph(plan) {
  const errors = [];
  const nodes = new Map();                 // operationId -> node metadata
  const containerDeclarations = new Map(); // containerId -> declaring operationId
  const edges = [];                        // One merged DAG edge per unique (from, to) pair
  const edgeByPair = new Map();            // `${from}->${to}` -> merged edge object

  const schemaCheck = validateAndSnapshotPlanV2(plan);
  if (!schemaCheck.valid || !schemaCheck.snapshot) {
    for (const d of schemaCheck.errorDetails) {
      errors.push(makeDiag('error', d.code, d.message, {
        path: d.path,
        ...(d.operationId ? { operationId: d.operationId } : {}),
      }));
    }
    return {
      valid: false,
      errors,
      nodes,
      containerDeclarations,
      edges,
      globalConfig: Object.freeze({}),
      orderedOperationIds: [],
      orderedOperations: [],
    };
  }

  const snapshotPlan = schemaCheck.snapshot;

  // Pass 1: register unique operationIds and containerId declarations from the immutable snapshot.
  for (let i = 0; i < snapshotPlan.operations.length; i++) {
    const op = snapshotPlan.operations[i];
    const opId = op.operationId;
    if (nodes.has(opId)) {
      errors.push(makeDiag('error', 'DUPLICATE_OPERATION_ID', `Duplicate operationId "${opId}"`, {
        operationId: opId,
        sourceIndex: i,
      }));
      continue;
    }

    const node = {
      operationId: opId,
      sourceIndex: i,
      phase: OP_PHASE[op.op] ?? 2,
      opType: op.op,
      op,
      isMacro: op.op === V2_OPERATION_TYPES.GROUP,
      declaredContainerId: null,
      dependencies: [],
      dependents: [],
    };

    if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER || op.op === V2_OPERATION_TYPES.GROUP) {
      if (containerDeclarations.has(op.containerId)) {
        errors.push(
          makeDiag(
            'error',
            'DUPLICATE_CONTAINER_ID',
            `Duplicate containerId declaration "${op.containerId}" (already declared by "${containerDeclarations.get(op.containerId)}")`,
            { operationId: opId, containerId: op.containerId }
          )
        );
      } else {
        containerDeclarations.set(op.containerId, opId);
        node.declaredContainerId = op.containerId;
      }
    }

    nodes.set(opId, node);
  }

  const addEdge = (from, to, kind, { isExplicit = false, containerId = undefined } = {}) => {
    const pairKey = `${from}->${to}`;
    const fromNode = nodes.get(from);
    const completionScope = fromNode?.isMacro ? 'macro-all-lowered' : 'operation';
    const existing = edgeByPair.get(pairKey);

    if (existing) {
      if (isExplicit) existing.explicit = true;
      else existing.implicit = true;
      if (!existing.kinds.includes(kind)) {
        existing.kinds.push(kind);
        existing.kinds.sort(compareOpIds);
      }
      if (containerId && !existing.containerIds.includes(containerId)) {
        existing.containerIds.push(containerId);
        existing.containerIds.sort(compareOpIds);
      }
      // Monotonic: macro completion semantics are never downgraded.
      if (completionScope === 'macro-all-lowered') {
        existing.completionScope = 'macro-all-lowered';
      }
      existing.requiresSuccess = true;
      return;
    }

    const edge = {
      from,
      to,
      explicit: isExplicit,
      implicit: !isExplicit,
      kinds: [kind],
      containerIds: containerId ? [containerId] : [],
      requiresSuccess: true,
      completionScope,
    };
    edgeByPair.set(pairKey, edge);
    edges.push(edge);
    if (fromNode) fromNode.dependents.push(to);
    const toNode = nodes.get(to);
    if (toNode) toNode.dependencies.push(from);
  };

  // Pass 2: validate explicit dependsOn and derive implicit container dependencies.
  for (const node of nodes.values()) {
    const op = node.op;

    if (Array.isArray(op.dependsOn)) {
      for (const depId of op.dependsOn) {
        if (depId === node.operationId) {
          errors.push(
            makeDiag('error', 'SELF_DEPENDENCY', `Operation "${node.operationId}" cannot depend on itself`, {
              operationId: node.operationId,
            })
          );
          continue;
        }
        if (!nodes.has(depId)) {
          errors.push(
            makeDiag(
              'error',
              'UNKNOWN_DEPENDENCY_OP',
              `Operation "${node.operationId}" depends on unknown operationId "${depId}"`,
              { operationId: node.operationId, dependencyId: depId }
            )
          );
          continue;
        }
        const depNode = nodes.get(depId);
        addEdge(depId, node.operationId, depNode.isMacro ? 'explicit-macro' : 'explicit', { isExplicit: true });
      }
    }

    // Implicit dependencies: any op referencing cX waits on the op declaring cX.
    // When the declaring op is a macro `group`, completionScope is 'macro-all-lowered'.
    for (const cId of collectReferencedContainerIds(op)) {
      if (!containerDeclarations.has(cId)) {
        errors.push(
          makeDiag(
            'error',
            'CONTAINER_NOT_DECLARED',
            `Operation "${node.operationId}" references undeclared containerId "${cId}"`,
            { operationId: node.operationId, containerId: cId }
          )
        );
        continue;
      }
      const declaringOpId = containerDeclarations.get(cId);
      if (declaringOpId === node.operationId) {
        // E.g. createContainer anchoring before its own containerId is a cycle.
        errors.push(
          makeDiag(
            'error',
            'SELF_DEPENDENCY',
            `Operation "${node.operationId}" references its own containerId "${cId}"`,
            { operationId: node.operationId, containerId: cId }
          )
        );
        continue;
      }
      const declaringNode = nodes.get(declaringOpId);
      addEdge(
        declaringOpId,
        node.operationId,
        declaringNode?.isMacro ? 'implicit-macro-completion' : 'implicit-container-declaration',
        { isExplicit: false, containerId: cId }
      );
    }
  }

  // Pass 3: deterministic topological ordering (Kahn's algorithm) with stable tie-breaking.
  const inDegree = new Map();
  for (const opId of nodes.keys()) inDegree.set(opId, 0);
  const adjacency = new Map();
  for (const opId of nodes.keys()) adjacency.set(opId, new Set());

  for (const edge of edges) {
    if (!adjacency.has(edge.from) || !inDegree.has(edge.to)) continue;
    const outs = adjacency.get(edge.from);
    if (!outs.has(edge.to)) {
      outs.add(edge.to);
      inDegree.set(edge.to, inDegree.get(edge.to) + 1);
    }
  }

  const ready = [];
  for (const [opId, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(nodes.get(opId));
  }
  ready.sort(compareQueueEntries);

  const orderedOperationIds = [];
  while (ready.length > 0) {
    const current = ready.shift();
    orderedOperationIds.push(current.operationId);

    const outs = adjacency.get(current.operationId);
    for (const nextId of outs) {
      const nextDeg = inDegree.get(nextId) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        ready.push(nodes.get(nextId));
      }
    }
    ready.sort(compareQueueEntries);
  }

  if (orderedOperationIds.length < nodes.size) {
    const cyclic = [...nodes.keys()]
      .filter((id) => !orderedOperationIds.includes(id))
      .sort(compareOpIds);
    errors.push(
      makeDiag(
        'error',
        'DEPENDENCY_CYCLE',
        `Structural dependency cycle detected involving operations: ${cyclic.join(', ')}`,
        { cycleOperationIds: cyclic }
      )
    );
  }

  const orderedOperations = orderedOperationIds.map((id) => nodes.get(id).op);

  // Deduplicate/sort per-node dependency lists for determinism.
  for (const node of nodes.values()) {
    node.dependencies = [...new Set(node.dependencies)].sort(compareOpIds);
    node.dependents = [...new Set(node.dependents)].sort(compareOpIds);
  }

  const globalConfig = snapshotPlan.global !== undefined
    ? snapshotPlan.global
    : Object.freeze({});

  return {
    valid: errors.length === 0,
    errors,
    nodes,
    containerDeclarations,
    edges,
    globalConfig,
    orderedOperationIds: errors.length === 0 ? orderedOperationIds : [],
    orderedOperations: errors.length === 0 ? orderedOperations : [],
  };
}

/**
 * Pure helper returning deterministic topological order for a constructed graph.
 * @param {ReturnType<typeof buildStructuralGraph>} graph
 * @returns {string[]}
 */
export function topologicalSortGraph(graph) {
  if (!graph || !graph.valid || !Array.isArray(graph.orderedOperationIds)) {
    return [];
  }
  return [...graph.orderedOperationIds];
}

/**
 * Check whether a blueprint node or any virtual descendant carries a protection reason (`p`)
 * or malformed protection metadata.
 */
function findProtectedDescendant(startId, siteNodes, visited = new Set()) {
  if (visited.has(startId)) return null;
  visited.add(startId);
  const node = siteNodes.get(startId);
  if (!node) return null;
  if (node.protectInvalid) {
    return { nodeId: startId, reason: 'invalid', invalid: true };
  }
  if (node.protect !== null) {
    return { nodeId: startId, reason: node.protect, invalid: false };
  }
  for (const childId of node.children) {
    const hit = findProtectedDescendant(childId, siteNodes, visited);
    if (hit) return hit;
  }
  return null;
}

/**
 * Check whether any grouped target or virtual descendant has incomplete/shadowed metadata
 * requiring an explicit live subtree-safety check.
 */
function findIncompleteDescendant(startId, siteNodes, visited = new Set()) {
  if (visited.has(startId)) return null;
  visited.add(startId);
  const node = siteNodes.get(startId);
  if (!node) return null;
  if (node.omitted > 0 || node.repeated > 0 || node.shadow !== null) {
    return startId;
  }
  for (const childId of node.children) {
    const hit = findIncompleteDescendant(childId, siteNodes, visited);
    if (hit) return hit;
  }
  return null;
}

/**
 * Walk strictly upward from `startParentId` (inclusive of insertionParent, exclusive of anchor)
 * to reject any protected site-node ancestor or malformed protection metadata.
 */
function findProtectedAncestor(startParentId, getVirtualNode) {
  const visited = new Set();
  let curId = startParentId;
  while (curId !== null && !visited.has(curId)) {
    visited.add(curId);
    const node = getVirtualNode(curId);
    if (!node) return null;
    if (node.namespace === 'site') {
      if (node.protectInvalid) {
        return { nodeId: curId, reason: 'invalid', invalid: true };
      }
      if (node.protect !== null) {
        return { nodeId: curId, reason: node.protect, invalid: false };
      }
    }
    curId = node.parentId;
  }
  return null;
}

function validateNonNegativeIntField(rawNode, key, id, errors) {
  if (!HAS_OWN.call(rawNode, key)) return { present: false, valid: true, value: 0 };
  const val = rawNode[key];
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
    errors.push(
      makeDiag(
        'error',
        'INVALID_BLUEPRINT_METADATA',
        `Blueprint node "${id}".${key} must be a non-negative integer when present`,
        { targetId: id, field: key }
      )
    );
    return { present: true, valid: false, value: null };
  }
  return { present: true, valid: true, value: val };
}

/**
 * Validate a V2.0 (V2.1 structural scope) plan against an Inspector blueprint v0.1
 * using a pure virtual tree with strictly separated `e` and `c` namespaces.
 *
 * Does NOT mutate the blueprint or any DOM.
 *
 * @param {Object} plan
 * @param {Object} blueprint - Inspector v0.1 blueprint.
 * @returns {{
 *   valid: boolean,
 *   errors: Array<Object>,
 *   warnings: Array<Object>,
 *   requiresLivePreflight: boolean,
 *   livePreflightRequirements: string[],
 *   orderedOperationIds: string[],
 *   loweredGroups: Map<string, Array<Object>>,
 *   virtualTree: { siteNodes: Map<string, Object>, containers: Map<string, Object> }
 * }}
 */
export function validateVirtualTree(plan, blueprint) {
  const errors = [];
  const warnings = [];
  const livePreflightReqs = new Set();
  const siteNodes = new Map();  // e\d+ -> virtual site node
  const containers = new Map(); // c\d+ -> virtual Transformer-created container
  const loweredGroups = new Map();

  const emptyResult = () => ({
    valid: false,
    errors,
    warnings,
    requiresLivePreflight: true,
    livePreflightRequirements: [...livePreflightReqs].sort(compareOpIds),
    globalConfig: Object.freeze({}),
    orderedOperationIds: [],
    orderedOperations: Object.freeze([]),
    graphNodes: Object.freeze({}),
    loweredGroups,
    virtualTree: { siteNodes, containers },
  });

  let blueprintIsPlain;
  try {
    blueprintIsPlain = isStrictPlainObject(blueprint);
  } catch (err) {
    errors.push(
      makeDiag('error', 'INVALID_BLUEPRINT', `Failed to inspect blueprint safely: ${err instanceof Error ? err.message : String(err)}`)
    );
    return emptyResult();
  }

  if (!blueprintIsPlain) {
    errors.push(makeDiag('error', 'INVALID_BLUEPRINT', 'Blueprint must be a plain object with a nodes map'));
    return emptyResult();
  }

  let rawNodes;
  try {
    rawNodes = HAS_OWN.call(blueprint, 'nodes') ? blueprint.nodes : undefined;
    if (!isStrictPlainObject(rawNodes)) {
      errors.push(makeDiag('error', 'INVALID_BLUEPRINT', 'Blueprint must be a plain object with a nodes map'));
      return emptyResult();
    }
  } catch (err) {
    errors.push(makeDiag('error', 'INVALID_BLUEPRINT', `Failed to read blueprint.nodes: ${err instanceof Error ? err.message : String(err)}`));
    return emptyResult();
  }

  const graph = buildStructuralGraph(plan);
  if (!graph.valid) {
    errors.push(...graph.errors);
    return emptyResult();
  }

  // Initialize and strictly validate virtual site nodes from blueprint.nodes (e\d+ namespace).
  let blueprintEntries;
  try {
    blueprintEntries = Object.entries(rawNodes);
  } catch (err) {
    errors.push(makeDiag('error', 'INVALID_BLUEPRINT', `Failed to enumerate blueprint.nodes: ${err instanceof Error ? err.message : String(err)}`));
    return emptyResult();
  }

  for (const [id, rawNode] of blueprintEntries) {
    let rawNodeIsPlain;
    try {
      rawNodeIsPlain = isStrictPlainObject(rawNode);
    } catch (err) {
      errors.push(
        makeDiag('error', 'INVALID_BLUEPRINT_NODE', `Failed to inspect blueprint node "${id}": ${err instanceof Error ? err.message : String(err)}`, { targetId: id })
      );
      return emptyResult();
    }

    if (!INSPECTOR_ID_REGEX.test(id) || !rawNodeIsPlain) {
      errors.push(makeDiag('error', 'INVALID_BLUEPRINT_NODE', `Invalid blueprint node entry "${id}"`, { targetId: id }));
      return emptyResult();
    }

    let nodeProtect = null;
    let protectInvalid = false;
    let rawChildren;
    let omitCheck;
    let repCheck;
    let cwCheck;
    let shadowVal = null;
    let rawTag;
    let rawRole = null;
    try {
      // Missing `p` means unprotected per serialize.js; explicit `p: null` is the unprotected
      // sentinel; own `p: undefined` or any non-null invalid value fails closed.
      if (HAS_OWN.call(rawNode, 'p')) {
        const rawProtect = rawNode.p;
        if (rawProtect === null) {
          nodeProtect = null;
        } else if (!isValidProtectValue(rawProtect)) {
          protectInvalid = true;
          errors.push(
            makeDiag(
              'error',
              'INVALID_PROTECTION_METADATA',
              `Blueprint node "${id}".p has invalid protection metadata`,
              { targetId: id }
            )
          );
        } else {
          nodeProtect = rawProtect;
        }
      }

      omitCheck = validateNonNegativeIntField(rawNode, 'omit', id, errors);
      repCheck = validateNonNegativeIntField(rawNode, 'rep', id, errors);
      cwCheck = validateNonNegativeIntField(rawNode, 'cw', id, errors);

      if (HAS_OWN.call(rawNode, 'sr')) {
        const rawSr = rawNode.sr;
        if (rawSr !== null && (typeof rawSr !== 'string' || !VALID_SHADOW_MODES.has(rawSr))) {
          errors.push(
            makeDiag(
              'error',
              'INVALID_BLUEPRINT_METADATA',
              `Blueprint node "${id}".sr must be "open", "closed", or null when present`,
              { targetId: id, field: 'sr' }
            )
          );
        } else {
          shadowVal = rawSr;
        }
      }

      if (HAS_OWN.call(rawNode, 'c')) {
        if (!Array.isArray(rawNode.c)) {
          errors.push(
            makeDiag('error', 'INVALID_CHILD_LIST', `Blueprint node "${id}".c must be an array of Inspector IDs`, { targetId: id })
          );
          rawChildren = [];
        } else {
          rawChildren = [...rawNode.c];
        }
      } else {
        rawChildren = [];
      }

      rawTag = HAS_OWN.call(rawNode, 't') ? rawNode.t : null;

      // Absent `r` is allowed (serialize.js omits `r` when unset).
      // Any explicitly present non-string or empty `r` (including null/undefined/number/bool/object/array) fails closed.
      if (HAS_OWN.call(rawNode, 'r')) {
        const candidateRole = rawNode.r;
        if (typeof candidateRole !== 'string' || candidateRole.trim().length === 0) {
          errors.push(
            makeDiag(
              'error',
              'INVALID_BLUEPRINT_METADATA',
              `Blueprint node "${id}".r must be a non-empty string when present`,
              { targetId: id, field: 'r' }
            )
          );
        } else {
          rawRole = candidateRole;
        }
      }
    } catch (err) {
      errors.push(
        makeDiag('error', 'INVALID_BLUEPRINT_NODE', `Failed to read blueprint node "${id}": ${err instanceof Error ? err.message : String(err)}`, { targetId: id })
      );
      return emptyResult();
    }

    siteNodes.set(id, {
      id,
      namespace: 'site',
      tag: typeof rawTag === 'string' ? rawTag.toLowerCase() : null,
      role: rawRole,
      protect: nodeProtect,
      protectInvalid,
      children: rawChildren,
      parentId: null,
      omitted: omitCheck.valid ? omitCheck.value : null,
      repeated: repCheck.valid ? repCheck.value : null,
      collapsedWrappers: cwCheck.valid ? cwCheck.value : null,
      shadow: shadowVal,
    });
  }

  if (errors.length > 0) {
    return emptyResult();
  }

  // Strictly validate child references: type, existence, duplicates, and parent uniqueness.
  for (const node of siteNodes.values()) {
    const seenChildren = new Set();
    for (let i = 0; i < node.children.length; i++) {
      const childId = node.children[i];
      if (typeof childId !== 'string' || !INSPECTOR_ID_REGEX.test(childId)) {
        errors.push(
          makeDiag(
            'error',
            'INVALID_CHILD_ID',
            `Blueprint node "${node.id}".c[${i}] must be a valid Inspector ID string (^e\\d+$)`,
            { targetId: node.id, index: i }
          )
        );
        continue;
      }
      if (seenChildren.has(childId)) {
        errors.push(
          makeDiag(
            'error',
            'DUPLICATE_CHILD_ID',
            `Blueprint node "${node.id}".c contains duplicate child ID "${childId}"`,
            { targetId: node.id, childId }
          )
        );
        continue;
      }
      seenChildren.add(childId);

      const child = siteNodes.get(childId);
      if (!child) {
        errors.push(
          makeDiag(
            'error',
            'MISSING_CHILD_NODE',
            `Blueprint node "${node.id}".c references missing node "${childId}"`,
            { targetId: node.id, childId }
          )
        );
        continue;
      }
      if (child.parentId !== null && child.parentId !== node.id) {
        errors.push(
          makeDiag(
            'error',
            'INVALID_BLUEPRINT_TREE',
            `Blueprint node "${childId}" appears under multiple parents ("${child.parentId}" and "${node.id}")`,
            { targetId: childId }
          )
        );
        continue;
      }
      child.parentId = node.id;
    }
  }

  if (errors.length > 0) {
    return emptyResult();
  }

  // Detect cycles in the blueprint node graph via 3-color DFS (0=unvisited, 1=visiting, 2=done).
  const visitState = new Map();
  const hasBlueprintCycle = (nodeId) => {
    visitState.set(nodeId, 1);
    const node = siteNodes.get(nodeId);
    for (const childId of node.children) {
      const state = visitState.get(childId) || 0;
      if (state === 1) {
        errors.push(
          makeDiag(
            'error',
            'BLUEPRINT_CYCLE',
            `Cycle detected in blueprint node graph involving "${nodeId}" -> "${childId}"`,
            { targetId: nodeId, childId }
          )
        );
        return true;
      }
      if (state === 0 && hasBlueprintCycle(childId)) {
        return true;
      }
    }
    visitState.set(nodeId, 2);
    return false;
  };
  for (const id of siteNodes.keys()) {
    if ((visitState.get(id) || 0) === 0 && hasBlueprintCycle(id)) {
      return emptyResult();
    }
  }

  const getVirtualNode = (id) => {
    if (INSPECTOR_ID_REGEX.test(id)) return siteNodes.get(id) || null;
    if (CONTAINER_ID_REGEX.test(id)) return containers.get(id) || null;
    return null;
  };

  /**
   * Walk strictly upward from `startParentId` (NOT from anchor itself!) to enforce
   * MAX_ADDED_DEPTH = 1 by resulting hierarchy.
   */
  const findOwnedAncestor = (startParentId) => {
    const visited = new Set();
    let curId = startParentId;
    while (curId !== null && !visited.has(curId)) {
      visited.add(curId);
      if (CONTAINER_ID_REGEX.test(curId) && containers.has(curId)) {
        return curId;
      }
      const curNode = getVirtualNode(curId);
      if (!curNode) return null;
      curId = curNode.parentId;
    }
    return null;
  };

  const addLiveReq = (req) => livePreflightReqs.add(req);

  const checkContainerBudget = () => {
    if (containers.size >= V2_MAX_CONTAINERS) {
      errors.push(
        makeDiag(
          'error',
          'MAX_CONTAINERS_EXCEEDED',
          `Creating another container exceeds MAX_CONTAINERS (${V2_MAX_CONTAINERS})`
        )
      );
      return false;
    }
    return true;
  };

  const failedOpIds = new Set();

  // Validate and simulate operations in deterministic topological order.
  for (const opId of graph.orderedOperationIds) {
    const graphNode = graph.nodes.get(opId);
    const op = graphNode.op;

    const failedDeps = graphNode.dependencies.filter((depId) => failedOpIds.has(depId));
    if (failedDeps.length > 0) {
      failedOpIds.add(opId);
      errors.push(
        makeDiag(
          'error',
          'DEPENDENCY_FAILED',
          `Operation "${opId}" skipped because prerequisite operation(s) failed: ${failedDeps.join(', ')}`,
          { operationId: opId, failedDependencies: failedDeps }
        )
      );
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.CREATE_CONTAINER) {
      if (!checkContainerBudget()) {
        failedOpIds.add(opId);
        continue;
      }

      if (op.placement !== 'before') {
        failedOpIds.add(opId);
        errors.push(
          makeDiag('error', 'UNSUPPORTED_PLACEMENT', `Placement "${op.placement}" is not allowed in V2.1`, {
            operationId: opId,
          })
        );
        continue;
      }

      const anchorNode = getVirtualNode(op.anchor);
      if (!anchorNode) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            'error',
            CONTAINER_ID_REGEX.test(op.anchor) ? 'USE_BEFORE_DECLARATION' : 'TARGET_NOT_FOUND',
            `Anchor "${op.anchor}" does not exist at operation "${opId}"`,
            { operationId: opId, targetId: op.anchor }
          )
        );
        continue;
      }

      if (anchorNode.namespace === 'site' && (anchorNode.protectInvalid || anchorNode.protect !== null)) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag('error', 'PROTECTED_TARGET', `Cannot anchor before protected node "${op.anchor}" (${anchorNode.protect})`, {
            operationId: opId,
            targetId: op.anchor,
          })
        );
        continue;
      }

      // Evaluate MAX_ADDED_DEPTH using insertionParent (anchor.parentId), NOT anchor itself.
      const insertionParentId = anchorNode.parentId;
      if (insertionParentId === null) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            'error',
            'MISSING_INSERTION_PARENT',
            `Anchor "${op.anchor}" has no parent in the blueprint; cannot insert before root/detached node`,
            { operationId: opId, targetId: op.anchor }
          )
        );
        continue;
      }

      const ownedAncestor = findOwnedAncestor(insertionParentId);
      if (ownedAncestor !== null) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            'error',
            'MAX_ADDED_DEPTH_EXCEEDED',
            `Inserting container "${op.containerId}" inside owned container "${ownedAncestor}" exceeds MAX_ADDED_DEPTH (${V2_MAX_ADDED_DEPTH})`,
            { operationId: opId, containerId: op.containerId, ownedAncestor }
          )
        );
        continue;
      }

      const protectedAncestor = findProtectedAncestor(insertionParentId, getVirtualNode);
      if (protectedAncestor !== null) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            'error',
            'PROTECTED_PARENT',
            `Cannot insert container "${op.containerId}" inside protected ancestor "${protectedAncestor.nodeId}" (${protectedAncestor.reason})`,
            {
              operationId: opId,
              containerId: op.containerId,
              protectedAncestorId: protectedAncestor.nodeId,
              protectionReason: protectedAncestor.reason,
            }
          )
        );
        continue;
      }

      const insertionParent = getVirtualNode(insertionParentId);
      if (!insertionParent) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag('error', 'MISSING_INSERTION_PARENT', `Insertion parent "${insertionParentId}" not found`, {
            operationId: opId,
            targetId: insertionParentId,
          })
        );
        continue;
      }

      const cm = validateContainerInsertion({
        parentTag: insertionParent.tag,
        parentRole: insertionParent.role,
        containerTag: op.tag,
        containerRole: op.role,
      });
      if (!cm.valid) {
        failedOpIds.add(opId);
        errors.push(...cm.errors.map((e) => ({ ...e, operationId: opId, containerId: op.containerId })));
        continue;
      }
      warnings.push(...cm.warnings.map((w) => ({ ...w, operationId: opId, containerId: op.containerId })));
      if (cm.requiresLivePreflight) addLiveReq('content-model-live-check');

      if (insertionParent.omitted > 0 || insertionParent.repeated > 0 || insertionParent.shadow) {
        addLiveReq('incomplete-parent-live-check');
      }
      addLiveReq('owned-containers-ancestor-check');

      // Insert virtual container as a sibling immediately before anchor.
      const anchorIdx = insertionParent.children.indexOf(op.anchor);
      if (anchorIdx >= 0) {
        insertionParent.children.splice(anchorIdx, 0, op.containerId);
      } else {
        insertionParent.children.push(op.containerId);
      }
      containers.set(op.containerId, {
        id: op.containerId,
        namespace: 'container',
        tag: op.tag,
        role: op.role ?? null,
        protect: null,
        parentId: insertionParentId,
        children: [],
        declaredBy: opId,
      });
      continue;
    }

    if (op.op === V2_OPERATION_TYPES.GROUP) {
      if (!checkContainerBudget()) {
        failedOpIds.add(opId);
        continue;
      }

      const lowerCheck = lowerGroupOperation(op);
      if (!lowerCheck.valid) {
        failedOpIds.add(opId);
        errors.push(lowerCheck.error);
        continue;
      }

      // Verify all targets exist in site namespace and are not protected (including descendants).
      const resolvedTargets = [];
      let targetError = false;
      for (const tid of op.targets) {
        if (CONTAINER_ID_REGEX.test(tid)) {
          errors.push(
            makeDiag('error', 'NESTED_GROUPING_NOT_ALLOWED', `Cannot group container "${tid}" in V2.1`, {
              operationId: opId,
              targetId: tid,
            })
          );
          targetError = true;
          continue;
        }
        const tNode = siteNodes.get(tid);
        if (!tNode) {
          errors.push(makeDiag('error', 'TARGET_NOT_FOUND', `Group target "${tid}" not found in blueprint`, {
            operationId: opId,
            targetId: tid,
          }));
          targetError = true;
          continue;
        }
        const protectedHit = findProtectedDescendant(tid, siteNodes);
        if (protectedHit) {
          errors.push(
            makeDiag(
              'error',
              protectedHit.nodeId === tid ? 'PROTECTED_TARGET' : 'PROTECTED_SUBTREE_TARGET',
              `Cannot group "${tid}": ${protectedHit.nodeId === tid ? 'node' : `descendant "${protectedHit.nodeId}"`} is protected (${protectedHit.reason})`,
              { operationId: opId, targetId: tid, protectedNodeId: protectedHit.nodeId, protectionReason: protectedHit.reason }
            )
          );
          targetError = true;
          continue;
        }
        resolvedTargets.push(tNode);
      }
      if (targetError) {
        failedOpIds.add(opId);
        continue;
      }

      const firstParentId = resolvedTargets[0].parentId;
      if (firstParentId === null) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag('error', 'MISSING_INSERTION_PARENT', `Group target "${resolvedTargets[0].id}" has no parent in blueprint`, {
            operationId: opId,
            targetId: resolvedTargets[0].id,
          })
        );
        continue;
      }

      // Reject if any target was already grouped into an owned container earlier in this plan.
      const ownedAncestor = findOwnedAncestor(firstParentId);
      if (ownedAncestor !== null) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            'error',
            'MAX_ADDED_DEPTH_EXCEEDED',
            `Group "${op.containerId}" would be nested inside owned container "${ownedAncestor}" (MAX_ADDED_DEPTH = ${V2_MAX_ADDED_DEPTH})`,
            { operationId: opId, containerId: op.containerId, ownedAncestor }
          )
        );
        continue;
      }

      const protectedAncestor = findProtectedAncestor(firstParentId, getVirtualNode);
      if (protectedAncestor !== null) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag(
            'error',
            'PROTECTED_PARENT',
            `Cannot group elements inside protected ancestor "${protectedAncestor.nodeId}" (${protectedAncestor.reason})`,
            {
              operationId: opId,
              containerId: op.containerId,
              protectedAncestorId: protectedAncestor.nodeId,
              protectionReason: protectedAncestor.reason,
            }
          )
        );
        continue;
      }

      let parentMismatch = false;
      for (let i = 1; i < resolvedTargets.length; i++) {
        if (resolvedTargets[i].parentId !== firstParentId) {
          errors.push(
            makeDiag(
              'error',
              'GROUP_TARGETS_PARENT_MISMATCH',
              `Group target "${resolvedTargets[i].id}" parent ("${String(resolvedTargets[i].parentId)}") does not match "${resolvedTargets[0].id}" parent ("${firstParentId}")`,
              { operationId: opId, targetId: resolvedTargets[i].id }
            )
          );
          parentMismatch = true;
        }
      }
      if (parentMismatch) {
        failedOpIds.add(opId);
        continue;
      }

      const parentNode = getVirtualNode(firstParentId);
      if (!parentNode) {
        failedOpIds.add(opId);
        errors.push(
          makeDiag('error', 'MISSING_INSERTION_PARENT', `Common parent "${firstParentId}" not found`, {
            operationId: opId,
            targetId: firstParentId,
          })
        );
        continue;
      }

      // Contiguity & exact DOM order check when blueprint parent children list is complete.
      const parentIsComplete =
        parentNode.namespace === 'site' &&
        parentNode.omitted === 0 &&
        parentNode.repeated === 0 &&
        parentNode.shadow === null;

      if (parentIsComplete) {
        const indices = resolvedTargets.map((t) => parentNode.children.indexOf(t.id));
        if (indices.some((idx) => idx < 0)) {
          failedOpIds.add(opId);
          errors.push(
            makeDiag('error', 'GROUP_TARGETS_NOT_DIRECT_CHILDREN', 'All group targets must be direct children of the common parent', {
              operationId: opId,
              parentId: firstParentId,
            })
          );
          continue;
        }
        let orderOk = true;
        for (let i = 0; i < indices.length - 1; i++) {
          if (indices[i + 1] < indices[i]) {
            errors.push(
              makeDiag(
                'error',
                'GROUP_TARGETS_OUT_OF_ORDER',
                `Group targets must appear in existing DOM order ("${resolvedTargets[i].id}" appears after "${resolvedTargets[i + 1].id}")`,
                { operationId: opId, parentId: firstParentId }
              )
            );
            orderOk = false;
            break;
          }
          if (indices[i + 1] !== indices[i] + 1) {
            errors.push(
              makeDiag(
                'error',
                'GROUP_TARGETS_NOT_CONTIGUOUS',
                `Group targets must be contiguous siblings between "${resolvedTargets[i].id}" and "${resolvedTargets[i + 1].id}"`,
                { operationId: opId, parentId: firstParentId }
              )
            );
            orderOk = false;
            break;
          }
        }
        if (!orderOk) {
          failedOpIds.add(opId);
          continue;
        }
      } else {
        addLiveReq('incomplete-parent-contiguity-check');
        warnings.push(
          makeDiag(
            'warning',
            'BLUEPRINT_INCOMPLETE_PARENT',
            `Parent "${firstParentId}" is incomplete (omit/rep/shadow); live engine preflight must verify contiguity and DOM order`,
            { operationId: opId, parentId: firstParentId }
          )
        );
      }

      if (resolvedTargets.some((t) => t.collapsedWrappers > 0) || parentNode.collapsedWrappers > 0) {
        addLiveReq('collapsed-wrapper-live-contiguity-check');
        warnings.push(
          makeDiag(
            'warning',
            'COLLAPSED_WRAPPER_PRESENT',
            `Collapsed wrappers were folded above "${firstParentId}" or grouped targets; live engine preflight must verify real parentNode and sibling adjacency`,
            { operationId: opId, parentId: firstParentId }
          )
        );
      }

      for (const t of resolvedTargets) {
        const incompleteDesc = findIncompleteDescendant(t.id, siteNodes);
        if (incompleteDesc !== null) {
          addLiveReq('subtree-safety-live-check');
          warnings.push(
            makeDiag(
              'warning',
              'INCOMPLETE_TARGET_SUBTREE',
              `Target "${t.id}" contains incomplete or shadowed node "${incompleteDesc}"; live engine preflight must verify subtree safety`,
              { operationId: opId, targetId: t.id, incompleteNodeId: incompleteDesc }
            )
          );
          break;
        }
      }

      const cm = validateGroupContentModel({
        parentTag: parentNode.tag,
        parentRole: parentNode.role,
        containerTag: op.tag,
        containerRole: op.role,
        childTags: resolvedTargets.map((t) => t.tag),
        childRoles: resolvedTargets.map((t) => t.role),
      });
      if (!cm.valid) {
        failedOpIds.add(opId);
        errors.push(...cm.errors.map((e) => ({ ...e, operationId: opId, containerId: op.containerId })));
        continue;
      }
      warnings.push(...cm.warnings.map((w) => ({ ...w, operationId: opId, containerId: op.containerId })));

      // Blueprint v0.1 lacks live comment nodes, inter-element text nodes, computed display,
      // form ownership, and prior-turn ownedContainers WeakSet membership.
      addLiveReq('intervening-comment-and-text-check');
      addLiveReq('parent-computed-display-check');
      addLiveReq('owned-containers-ancestor-and-descendant-check');
      addLiveReq('live-dom-order-and-contiguity-check');

      // Apply virtual grouping: insert container immediately before targets[0], reparent targets.
      const insertIdx = parentNode.children.indexOf(resolvedTargets[0].id);
      const targetIdSet = new Set(resolvedTargets.map((t) => t.id));
      parentNode.children.splice(insertIdx, 0, op.containerId);
      parentNode.children = parentNode.children.filter((cid) => !targetIdSet.has(cid));

      containers.set(op.containerId, {
        id: op.containerId,
        namespace: 'container',
        tag: op.tag,
        role: op.role ?? null,
        protect: null,
        parentId: firstParentId,
        children: resolvedTargets.map((t) => t.id),
        declaredBy: opId,
      });

      for (const t of resolvedTargets) {
        t.parentId = op.containerId;
      }
      loweredGroups.set(opId, lowerCheck.lowered);
      continue;
    }

    // V1-style visual/attr operations targeting e\d+ or declared c\d+.
    const targetNode = getVirtualNode(op.targetId);
    if (!targetNode) {
      failedOpIds.add(opId);
      errors.push(
        makeDiag(
          'error',
          CONTAINER_ID_REGEX.test(op.targetId) ? 'USE_BEFORE_DECLARATION' : 'TARGET_NOT_FOUND',
          `Target "${op.targetId}" does not exist at operation "${opId}"`,
          { operationId: opId, targetId: op.targetId }
        )
      );
      continue;
    }
    if (targetNode.namespace === 'site' && (targetNode.protectInvalid || targetNode.protect !== null)) {
      failedOpIds.add(opId);
      errors.push(
        makeDiag('error', 'PROTECTED_TARGET', `Target "${op.targetId}" is protected (${targetNode.protect})`, {
          operationId: opId,
          targetId: op.targetId,
        })
      );
    }
  }

  // Build an immutable, read-only snapshot of graph node metadata so callers
  // cannot mutate internal graph.nodes Maps or dependency arrays.
  const frozenGraphNodes = {};
  for (const [id, n] of graph.nodes.entries()) {
    frozenGraphNodes[id] = Object.freeze({
      operationId: n.operationId,
      sourceIndex: n.sourceIndex,
      phase: n.phase,
      opType: n.opType,
      isMacro: n.isMacro,
      declaredContainerId: n.declaredContainerId,
      dependencies: Object.freeze([...n.dependencies]),
      dependents: Object.freeze([...n.dependents]),
    });
  }
  Object.freeze(frozenGraphNodes);

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresLivePreflight: livePreflightReqs.size > 0,
    livePreflightRequirements: [...livePreflightReqs].sort(compareOpIds),
    globalConfig: graph.globalConfig,
    orderedOperationIds: errors.length === 0 ? [...graph.orderedOperationIds] : [],
    orderedOperations: errors.length === 0 ? Object.freeze([...graph.orderedOperations]) : Object.freeze([]),
    graphNodes: frozenGraphNodes,
    loweredGroups,
    virtualTree: { siteNodes, containers },
  };
}
