/**
 * target-tier.js
 *
 * Stage 3D.2B.2.3: Duplicate-ID Collapsed-Branch Correction
 *
 * Zero DOM, Chrome API, Gemini, compiler, or engine dependencies.
 * Provides deterministic, conservative target-tier classification from:
 * 1. Traversal records + verified live-DOM evidence extracted by inspect.js
 *    (post-order descendant propagation via computeSubtreeTiersFromRecords()).
 * 2. Serialized Inspector v0.1 blueprints (classifyBlueprintNode()).
 *
 * Security & provenance rules:
 * - Shape validation (validateTargetMeta) proves ONLY structural validity,
 *   NOT trusted inspection provenance. Trusted provenance comes solely from
 *   the content-script registry's write-once metadata or the separate frozen
 *   `targetMeta` sibling returned directly by inspect().
 * - Never reads planner/Gemini output or plan fields.
 * - `aria-hidden="true"`, `role="presentation"`, and `role="none"` are
 *   accessibility-hiding markers, NOT visual-decorative proof. They are kept
 *   separate (`isAccessibilityHidden`) from `isExplicitlyDecorative`.
 * - Empty `alt=""` on `<img>` is accessibility evidence, NOT proof that an
 *   image is visually insignificant or safe to hide. Decorative `<img>`
 *   classification is disabled; non-interactive `<img>` elements (including
 *   explicit or implicit `role="img"`) classify conservatively as
 *   `content-bearing`, and interactive ones classify as `interactive`.
 * - Required precedence:
 *     1. interactive
 *     2. content-bearing
 *     3. structural-container
 *     4. unknown (`null`)
 *     5. decorative (currently disabled; never emitted by classification paths)
 * - SVG elements are never automatically classified as decorative.
 * - Unknown/withheld evidence (such as `facts.hasOwnText === null` on protected
 *   nodes or textareas, unknown/malformed `protect`, or missing/malformed
 *   traversal completeness fields) forces `complete === false`. Callers must
 *   NOT treat false boolean flags (`hasOwnText`, `isAccessibilityHidden`,
 *   `hasInteractiveDescendant`, `hasContentDescendant`) as verified absence when
 *   `complete === false` or `protect !== null`.
 * - Incomplete traversal (omitted, repeated, shadow, hiddenSubtree, opacityHidden,
 *   descend !== true, opaque subtrees, collapsed/dropped records, missing child
 *   records, malformed child references, or failed DOM evidence reads) never
 *   qualifies as decorative or complete.
 * - Note: `complete` reflects inspected light-DOM traversal coverage only, not
 *   unwalked closed shadow roots or cross-origin frames.
 */

export const TARGET_TIERS = Object.freeze({
  INTERACTIVE: 'interactive',
  CONTENT_BEARING: 'content-bearing',
  STRUCTURAL_CONTAINER: 'structural-container',
  DECORATIVE: 'decorative',
});

// Immutable public lists; the lookup Sets stay private so consumers cannot mutate them.
export const TARGET_TIER_LIST = Object.freeze(Object.values(TARGET_TIERS));
const INTERNAL_VALID_TARGET_TIERS = new Set(TARGET_TIER_LIST);

export const PROTECT_VALUE_LIST = Object.freeze(['frame', 'editable', 'sensitive']);
const VALID_PROTECT_VALUES = new Set(PROTECT_VALUE_LIST);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'el']);
const HAS_OWN = Object.prototype.hasOwnProperty;

// Strictly monotonic protection order:
//   interactive > content-bearing > structural-container > null (unknown) > decorative
// Unknown (`null`) intentionally ranks ABOVE `decorative` so uncertainty never downgrades safety.
const MERGE_RANK = new Map([
  [TARGET_TIERS.DECORATIVE, 0],
  [null, 1],
  [TARGET_TIERS.STRUCTURAL_CONTAINER, 2],
  [TARGET_TIERS.CONTENT_BEARING, 3],
  [TARGET_TIERS.INTERACTIVE, 4],
]);

const INTERACTIVE_TAGS = new Set([
  'button', 'input', 'select', 'textarea', 'summary',
  'label', 'details', 'option', 'optgroup', 'area',
]);

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'checkbox', 'radio', 'switch', 'tab',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option',
  'slider', 'spinbutton', 'combobox', 'textbox', 'searchbox',
  'listbox', 'gridcell',
]);

const CONTENT_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'dt', 'dd',
  'blockquote', 'pre', 'code', 'figcaption', 'caption', 'th', 'td',
  'img', 'picture', 'video', 'audio', 'canvas', 'svg', 'iframe',
  'frame', 'object', 'embed', 'math', 'map', 'table', 'time',
  'address', 'legend',
]);

const CONTENT_ROLES = new Set([
  'heading', 'img', 'figure', 'document', 'article', 'listitem',
  'term', 'definition', 'cell', 'rowheader', 'columnheader',
  'alert', 'status', 'log', 'marquee', 'timer',
]);

const STRUCTURAL_TAGS = new Set([
  'body', 'main', 'header', 'footer', 'nav', 'aside', 'section',
  'article', 'form', 'fieldset', 'dialog', 'ul', 'ol', 'dl',
  'thead', 'tbody', 'tfoot', 'tr', 'figure',
]);

const STRUCTURAL_ROLES = new Set([
  'banner', 'navigation', 'main', 'complementary', 'contentinfo',
  'region', 'form', 'search', 'dialog', 'alertdialog', 'article',
  'list', 'menu', 'menubar', 'tablist', 'tabpanel', 'toolbar',
  'tree', 'grid', 'feed', 'application', 'group',
]);

const OPAQUE_MEDIA_TAGS = new Set([
  'svg', 'canvas', 'video', 'audio', 'object', 'embed',
  'select', 'datalist', 'math',
]);

const ALLOWED_META_KEYS = new Set([
  'tier',
  'hasOwnText',
  'hasInteractiveDescendant',
  'hasContentDescendant',
  'isAccessibilityHidden',
  'isExplicitlyDecorative',
  'protect',
  'complete',
]);

const NODE_ID_RE = /^e\d+$/;

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj, key) {
  return HAS_OWN.call(obj, key);
}

function isValidNodeId(id) {
  return typeof id === 'string' && NODE_ID_RE.test(id);
}

function isValidNonNegativeInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Parse protection metadata strictly without silently converting missing,
 * malformed, or unknown values into verified unprotected `null`.
 *
 * - For traversal records (`allowAbsent = false`, per traversal.js):
 *   `protect` MUST be an own property equal to `null` or a valid protect string.
 * - For serialized blueprint nodes (`allowAbsent = true`, per serialize.js:36
 *   which omits `p` when `rec.protect === null`):
 *   absent `p` or explicit `p: null` means unprotected; any other own value
 *   that is not in VALID_PROTECT_VALUES is unknown/malformed.
 */
function readProtectField(obj, key, allowAbsent) {
  if (!hasOwn(obj, key)) {
    return allowAbsent
      ? { protect: null, protectUnknown: false }
      : { protect: null, protectUnknown: true };
  }
  const value = obj[key];
  if (value === null) {
    return { protect: null, protectUnknown: false };
  }
  if (typeof value === 'string' && VALID_PROTECT_VALUES.has(value)) {
    return { protect: value, protectUnknown: false };
  }
  return { protect: null, protectUnknown: true };
}

/**
 * Evaluate single-node completeness fields on a serialized blueprint node
 * (and defensive hybrid traversal fields if present).
 * Never assumes unknown/malformed fields mean complete/empty.
 */
function hasBlueprintNodeIncompleteness(node, tag) {
  if (typeof tag !== 'string' || tag.length === 0) return true;
  if (OPAQUE_MEDIA_TAGS.has(tag)) return true;

  const { protectUnknown } = readProtectField(node, 'p', true);
  if (protectUnknown) return true;

  // serialize.js omits omit/rep/cw when 0, sr when null, v when 'visible'.
  // Positive cw means collapsed/folded wrappers were removed above this node
  // during serialization (possibly along with dropped leaves or unrecorded attrs).
  if (hasOwn(node, 'omit') && (!isValidNonNegativeInt(node.omit) || node.omit > 0)) return true;
  if (hasOwn(node, 'rep') && (!isValidNonNegativeInt(node.rep) || node.rep > 0)) return true;
  if (hasOwn(node, 'cw') && (!isValidNonNegativeInt(node.cw) || node.cw > 0)) return true;
  if (hasOwn(node, 'sr') && node.sr !== null) return true;
  if (hasOwn(node, 'v') && node.v !== 'visible') return true;

  // Defensive checks if raw/hybrid traversal flags appear on a blueprint node.
  if (hasOwn(node, 'drop') && node.drop !== false) return true;
  if (hasOwn(node, 'collapsed') && node.collapsed !== false) return true;
  if (hasOwn(node, 'descend') && node.descend !== true) return true;
  if (hasOwn(node, 'hiddenSubtree') && node.hiddenSubtree !== false) return true;
  if (hasOwn(node, 'opacityHidden') && node.opacityHidden !== false) return true;

  if (hasOwn(node, 'c') && !Array.isArray(node.c)) return true;

  return false;
}

/**
 * Return whether `tier` is an exact recognized target-tier string.
 * @param {unknown} tier
 * @returns {boolean}
 */
export function isValidTargetTier(tier) {
  return typeof tier === 'string' && INTERNAL_VALID_TARGET_TIERS.has(tier);
}

/**
 * Return whether `value` is an exact recognized protection reason string.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidProtectValue(value) {
  return typeof value === 'string' && VALID_PROTECT_VALUES.has(value);
}

function normalizeTier(tier) {
  return isValidTargetTier(tier) ? tier : null;
}

/**
 * Monotonic, conservative merge of two target tiers.
 * Never downgrades protection; unknown (`null`) beats `decorative`.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {'interactive'|'content-bearing'|'structural-container'|'decorative'|null}
 */
export function mergeTiers(a, b) {
  const normA = normalizeTier(a);
  const normB = normalizeTier(b);
  const rankA = MERGE_RANK.get(normA);
  const rankB = MERGE_RANK.get(normB);
  return rankA >= rankB ? normA : normB;
}

/**
 * Validate a target metadata record's structure and cross-field invariants.
 *
 * NOTE: Structural validity does NOT prove trusted inspection provenance.
 * Only metadata retrieved from the content-script registry or the separate
 * frozen snapshot returned by inspect() carries trusted provenance.
 * Also, false boolean flags (`hasOwnText`, `isAccessibilityHidden`,
 * `hasInteractiveDescendant`, `hasContentDescendant`) must NOT be interpreted
 * as verified absence when `complete === false` or `protect !== null` (evidence
 * may be withheld, incomplete, or unavailable).
 *
 * @param {unknown} meta
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateTargetMeta(meta) {
  if (!isStrictPlainObject(meta)) {
    return { valid: false, error: 'Target metadata must be a plain object' };
  }

  for (const key of Object.keys(meta)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return { valid: false, error: `Forbidden metadata key "${key}"` };
    }
    if (!ALLOWED_META_KEYS.has(key)) {
      return { valid: false, error: `Unexpected metadata key "${key}"` };
    }
  }

  if (!hasOwn(meta, 'tier') || (meta.tier !== null && !isValidTargetTier(meta.tier))) {
    return { valid: false, error: `Invalid target tier "${String(meta.tier)}"` };
  }

  for (const boolKey of [
    'hasOwnText',
    'hasInteractiveDescendant',
    'hasContentDescendant',
    'isAccessibilityHidden',
    'isExplicitlyDecorative',
    'complete',
  ]) {
    if (!hasOwn(meta, boolKey) || typeof meta[boolKey] !== 'boolean') {
      return { valid: false, error: `Metadata field "${boolKey}" must be a boolean` };
    }
  }

  if (
    !hasOwn(meta, 'protect') ||
    (meta.protect !== null && (typeof meta.protect !== 'string' || !VALID_PROTECT_VALUES.has(meta.protect)))
  ) {
    return { valid: false, error: `Invalid metadata protect value "${String(meta.protect)}"` };
  }

  // Cross-field invariants: prevent contradictory or unsafe metadata records.
  if (meta.tier === TARGET_TIERS.DECORATIVE) {
    if (!meta.complete) {
      return { valid: false, error: 'Decorative tier requires complete === true' };
    }
    if (!meta.isExplicitlyDecorative) {
      return { valid: false, error: 'Decorative tier requires isExplicitlyDecorative === true' };
    }
    if (meta.hasOwnText) {
      return { valid: false, error: 'Decorative tier cannot have hasOwnText === true' };
    }
    if (meta.hasContentDescendant) {
      return { valid: false, error: 'Decorative tier cannot have hasContentDescendant === true' };
    }
    if (meta.hasInteractiveDescendant) {
      return { valid: false, error: 'Decorative tier cannot have hasInteractiveDescendant === true' };
    }
    if (meta.protect !== null) {
      return { valid: false, error: 'Decorative tier cannot be protected' };
    }
  }

  if (meta.protect !== null && meta.tier !== TARGET_TIERS.INTERACTIVE && meta.tier !== null) {
    return { valid: false, error: `Protected metadata (${meta.protect}) must have tier "interactive" or null` };
  }

  if (meta.isExplicitlyDecorative && meta.protect !== null) {
    return { valid: false, error: 'Protected metadata cannot claim isExplicitlyDecorative === true' };
  }

  if (meta.isExplicitlyDecorative && meta.hasOwnText) {
    return { valid: false, error: 'Metadata with own text cannot claim isExplicitlyDecorative === true' };
  }

  if (meta.isExplicitlyDecorative && meta.hasContentDescendant) {
    return { valid: false, error: 'Metadata with content descendants cannot claim isExplicitlyDecorative === true' };
  }

  if (meta.isExplicitlyDecorative && meta.hasInteractiveDescendant) {
    return { valid: false, error: 'Metadata with interactive descendants cannot claim isExplicitlyDecorative === true' };
  }

  return { valid: true };
}

/**
 * Validate and create a frozen defensive copy of a target metadata record.
 * Throws TypeError on invalid or contradictory metadata rather than silently
 * coercing fields into valid-looking metadata.
 * @param {Object} meta
 * @returns {Readonly<Object>}
 */
export function freezeTargetMeta(meta) {
  const check = validateTargetMeta(meta);
  if (!check.valid) {
    throw new TypeError(`freezeTargetMeta(): invalid target metadata - ${check.error}`);
  }
  return Object.freeze({
    tier: meta.tier,
    hasOwnText: meta.hasOwnText,
    hasInteractiveDescendant: meta.hasInteractiveDescendant,
    hasContentDescendant: meta.hasContentDescendant,
    isAccessibilityHidden: meta.isAccessibilityHidden,
    isExplicitlyDecorative: meta.isExplicitlyDecorative,
    protect: meta.protect,
    complete: meta.complete,
  });
}

/**
 * Clone a `{ [id]: meta }` snapshot into a frozen plain object with zero DOM refs.
 * Invalid entries are skipped safely.
 * @param {unknown} snapshot
 * @returns {Readonly<Object<string, Readonly<Object>>>}
 */
export function cloneTargetMetaSnapshot(snapshot) {
  const out = {};
  if (!isStrictPlainObject(snapshot)) {
    return Object.freeze(out);
  }
  for (const id of Object.keys(snapshot)) {
    if (FORBIDDEN_KEYS.has(id) || !isValidNodeId(id)) continue;
    const meta = snapshot[id];
    if (!validateTargetMeta(meta).valid) continue;
    out[id] = freezeTargetMeta(meta);
  }
  return Object.freeze(out);
}

/**
 * Analyze the traversal record graph without mutating any record:
 * - Uses ALL record occurrences per ID (`allRecordsById`) so earlier duplicate
 *   records' children cannot be masked by later entries in `byId`.
 * - Builds parent relationships exclusively from each record's `children` array.
 * - Flags parents with duplicate entries inside `children`.
 * - Flags nodes referenced by more than one distinct parent (`multiParentIds`).
 * - Flags nodes participating in directed cycles (`inCycleIds`) via iterative
 *   3-color DFS (stack-safe).
 * - Propagates collapsed-ancestor incompleteness (`hasCollapsedAncestorIds`)
 *   via cycle-safe BFS from any record whose `collapsed` flag is missing,
 *   malformed, or true — without affecting unrelated branches.
 */
function analyzeRecordGraph(byId, allRecordsById, collapsedRecordIds) {
  const parentIdsByChild = new Map();
  const duplicateChildParentIds = new Set();

  for (const [parentId, recs] of allRecordsById.entries()) {
    for (const rec of recs) {
      if (!hasOwn(rec, 'children') || !Array.isArray(rec.children)) continue;
      const seen = new Set();
      for (const childId of rec.children) {
        if (!isValidNodeId(childId)) continue;
        if (seen.has(childId)) {
          duplicateChildParentIds.add(parentId);
        } else {
          seen.add(childId);
        }
        if (!byId.has(childId)) continue;
        let parents = parentIdsByChild.get(childId);
        if (!parents) {
          parents = new Set();
          parentIdsByChild.set(childId, parents);
        }
        parents.add(parentId);
      }
    }
  }

  const multiParentIds = new Set();
  for (const [childId, parents] of parentIdsByChild.entries()) {
    if (parents.size > 1) multiParentIds.add(childId);
  }

  // Propagate collapsed-ancestor incompleteness strictly downward from
  // collapsed / missing-collapsed / malformed-collapsed records across every
  // occurrence of each visited ID.
  const hasCollapsedAncestorIds = new Set();
  const queue = [...collapsedRecordIds];
  const visited = new Set(collapsedRecordIds);
  let head = 0;
  while (head < queue.length) {
    const curId = queue[head++];
    const curRecs = allRecordsById.get(curId);
    if (!curRecs) continue;
    for (const curRec of curRecs) {
      if (!hasOwn(curRec, 'children') || !Array.isArray(curRec.children)) continue;
      for (const childId of curRec.children) {
        if (!isValidNodeId(childId) || !byId.has(childId)) continue;
        if (childId !== curId) {
          hasCollapsedAncestorIds.add(childId);
        }
        if (!visited.has(childId)) {
          visited.add(childId);
          queue.push(childId);
        }
      }
    }
  }

  // Collect all distinct valid child IDs per node ID across duplicate occurrences
  // so iterative cycle detection covers every recorded edge.
  const allChildrenById = new Map();
  for (const [id, recs] of allRecordsById.entries()) {
    const childSet = new Set();
    for (const rec of recs) {
      if (!hasOwn(rec, 'children') || !Array.isArray(rec.children)) continue;
      for (const cid of rec.children) {
        if (isValidNodeId(cid) && byId.has(cid)) {
          childSet.add(cid);
        }
      }
    }
    allChildrenById.set(id, [...childSet]);
  }

  // Iterative 3-color DFS to detect directed cycles without risking call-stack overflow.
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const inCycleIds = new Set();
  for (const startId of byId.keys()) {
    if ((color.get(startId) || WHITE) !== WHITE) continue;
    const stack = [{ id: startId, nextIdx: 0 }];
    const path = [startId];
    color.set(startId, GRAY);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const children = allChildrenById.get(frame.id) || [];
      if (frame.nextIdx < children.length) {
        const cid = children[frame.nextIdx++];
        const cColor = color.get(cid) || WHITE;
        if (cColor === GRAY) {
          const cycleStart = path.lastIndexOf(cid);
          if (cycleStart >= 0) {
            for (let k = cycleStart; k < path.length; k++) {
              inCycleIds.add(path[k]);
            }
          } else {
            inCycleIds.add(frame.id);
            inCycleIds.add(cid);
          }
        } else if (cColor === WHITE) {
          color.set(cid, GRAY);
          path.push(cid);
          stack.push({ id: cid, nextIdx: 0 });
        }
      } else {
        color.set(frame.id, BLACK);
        stack.pop();
        path.pop();
      }
    }
  }

  return {
    hasCollapsedAncestorIds,
    multiParentIds,
    inCycleIds,
    duplicateChildParentIds,
  };
}

/**
 * Determine target metadata deterministically from traversal records using
 * post-order descendant propagation. Never accesses the DOM directly.
 *
 * `liveFactsById` is an optional plain map produced by inspect.js containing
 * verified live-DOM facts per node ID (missing/failed reads are `null` or
 * `evidenceError: true`, never silently coerced to `false`):
 *   {
 *     hasOwnText: boolean | null,
 *     hasAriaHidden: boolean | null,
 *     hasEmptyAlt: boolean | null,
 *     hasPresentationRole: boolean | null,
 *     isSequentiallyFocusable: boolean | null,
 *     hasExplicitTabindex: boolean | null,
 *     svgHasTitle: boolean | null,
 *     svgHasDesc: boolean | null,
 *     svgHasInteractiveDescendant: boolean | null,
 *     svgHasFocusableDescendant: boolean | null,
 *     svgHasContent: boolean | null,
 *     evidenceError?: boolean,
 *   }
 *
 * Precedence:
 *   1. interactive
 *   2. content-bearing
 *   3. structural-container
 *   4. unknown (null)
 *   5. decorative (currently disabled in Stage 3D.2B.2+; never emitted)
 *
 * @param {Array<Object>} records - Traversal records from traverse()
 * @param {Object<string, Object>|null} [liveFactsById=null]
 * @returns {Readonly<Object<string, Readonly<Object>>>}
 */
export function computeSubtreeTiersFromRecords(records, liveFactsById = null) {
  const result = {};
  if (!Array.isArray(records) || records.length === 0) {
    return Object.freeze(result);
  }

  const byId = new Map();
  const allRecordsById = new Map();
  const duplicateIds = new Set();
  const collapsedRecordIds = new Set();
  for (const rec of records) {
    if (isStrictPlainObject(rec) && isValidNodeId(rec.id)) {
      if (byId.has(rec.id)) {
        duplicateIds.add(rec.id);
      }
      let occurrences = allRecordsById.get(rec.id);
      if (!occurrences) {
        occurrences = [];
        allRecordsById.set(rec.id, occurrences);
      }
      occurrences.push(rec);
      // Track collapsed/malformed-collapsed before overwriting duplicate IDs so
      // an earlier collapsed record cannot be masked by a later non-collapsed one.
      if (!hasOwn(rec, 'collapsed') || rec.collapsed !== false) {
        collapsedRecordIds.add(rec.id);
      }
      byId.set(rec.id, rec);
    }
  }

  const {
    hasCollapsedAncestorIds,
    multiParentIds,
    inCycleIds,
    duplicateChildParentIds,
  } = analyzeRecordGraph(byId, allRecordsById, collapsedRecordIds);

  // Evaluate deepest records first so descendant metadata propagates upward.
  const ordered = [...byId.values()].sort((a, b) => {
    const da = isValidNonNegativeInt(a.depth) ? a.depth : -1;
    const db = isValidNonNegativeInt(b.depth) ? b.depth : -1;
    return db - da;
  });

  for (const rec of ordered) {
    const id = rec.id;
    const tag = typeof rec.tag === 'string' ? rec.tag.trim().toLowerCase() : '';
    const role = typeof rec.role === 'string' ? rec.role.trim().toLowerCase() : '';
    const facts =
      isStrictPlainObject(liveFactsById) &&
      hasOwn(liveFactsById, id) &&
      isStrictPlainObject(liveFactsById[id])
        ? liveFactsById[id]
        : null;

    const evidenceError = Boolean(facts?.evidenceError === true);
    const hasValidChildrenArray = hasOwn(rec, 'children') && Array.isArray(rec.children);
    const childIds = hasValidChildrenArray ? rec.children : [];
    const { protect, protectUnknown } = readProtectField(rec, 'protect', false);

    // Note: when `facts.hasOwnText === null` (e.g., privacy-withheld protected
    // nodes or textareas), `hasOwnText` stays boolean `false` here to preserve
    // the frozen metadata schema, while `evidenceUnknown` forces `complete = false`.
    // Consumers must NOT treat false boolean flags (`hasOwnText`,
    // `isAccessibilityHidden`, `hasInteractiveDescendant`, `hasContentDescendant`)
    // as verified absence when `complete === false` or `protect !== null`.
    const hasOwnText = Boolean(
      facts?.hasOwnText === true ||
      (typeof rec.tx === 'string' && rec.tx.trim().length > 0) ||
      (typeof rec.tl === 'number' && rec.tl > 0)
    );
    const hasAccessibleName = typeof rec.n === 'string' && rec.n.trim().length > 0;

    // Accessibility-hiding markers are tracked separately and NEVER prove decorative status alone.
    const isPresentationRole =
      role === 'presentation' || role === 'none' || facts?.hasPresentationRole === true;
    const isAccessibilityHidden = Boolean(
      facts?.hasAriaHidden === true || isPresentationRole
    );

    // Explicit positive focusability: both sequential (tabIndex >= 0) and explicit tabindex="-1"
    // are treated conservatively as interactive.
    const ownInteractive = Boolean(
      rec.ik ||
      INTERACTIVE_TAGS.has(tag) ||
      INTERACTIVE_ROLES.has(role) ||
      facts?.isSequentiallyFocusable === true ||
      facts?.hasExplicitTabindex === true ||
      protect !== null
    );

    // SVG is never automatically classified as decorative (may hold graphics, titles, or interactions).
    const svgIsMeaningful = tag === 'svg' && (
      facts?.svgHasTitle !== false ||
      facts?.svgHasDesc !== false ||
      facts?.svgHasInteractiveDescendant !== false ||
      facts?.svgHasFocusableDescendant !== false ||
      facts?.svgHasContent !== false
    );

    // Stage 3D.2B.2: Decorative image classification is disabled.
    // An empty `alt=""` attribute is accessibility evidence, not proof that an
    // image is visually insignificant or safe to hide. Both implicit and
    // author-specified `role="img"` are treated conservatively as content-bearing.
    // `facts.hasEmptyAlt` remains collected by inspect.js for future use without
    // granting a decorative exemption here.
    const isExplicitlyDecorative = false;

    const ownContent = Boolean(
      hasOwnText ||
      hasAccessibleName ||
      CONTENT_TAGS.has(tag) ||
      CONTENT_ROLES.has(role) ||
      svgIsMeaningful
    );

    // Per traversal.js, safety.js, and geometry.js:
    // - omitted, repeated: required non-negative integers (0 = none)
    // - shadow: required null | 'open' | 'closed' (null = no shadow root)
    // - descend, collapsed, drop: required booleans (true / false / false)
    // - hiddenSubtree, opacityHidden: optional booleans set only when true
    // - vis: 'visible' | 'hidden' | 'zero' (non-'visible' or malformed = incomplete)
    // - depth: required non-negative integer
    // Missing, malformed, or unknown completeness evidence never proves an empty subtree.
    const omittedIncomplete = !hasOwn(rec, 'omitted') || !isValidNonNegativeInt(rec.omitted) || rec.omitted > 0;
    const repeatedIncomplete = !hasOwn(rec, 'repeated') || !isValidNonNegativeInt(rec.repeated) || rec.repeated > 0;
    const shadowIncomplete = !hasOwn(rec, 'shadow') || rec.shadow !== null;
    const hiddenSubtreeIncomplete =
      (hasOwn(rec, 'hiddenSubtree') && rec.hiddenSubtree !== false) ||
      (hasOwn(rec, 'opacityHidden') && rec.opacityHidden !== false);
    const visIncomplete = hasOwn(rec, 'vis') && rec.vis !== 'visible';
    const descendIncomplete = !hasOwn(rec, 'descend') || rec.descend !== true;
    const collapsedIncomplete = !hasOwn(rec, 'collapsed') || rec.collapsed !== false;
    const droppedIncomplete = !hasOwn(rec, 'drop') || rec.drop !== false;
    const depthIncomplete = !hasOwn(rec, 'depth') || !isValidNonNegativeInt(rec.depth);
    const tagIncomplete = tag.length === 0;

    const hasIncompleteSubtreeFlags = Boolean(
      duplicateIds.has(id) ||
      duplicateChildParentIds.has(id) ||
      multiParentIds.has(id) ||
      inCycleIds.has(id) ||
      hasCollapsedAncestorIds.has(id) ||
      tagIncomplete ||
      depthIncomplete ||
      protectUnknown ||
      !hasValidChildrenArray ||
      omittedIncomplete ||
      repeatedIncomplete ||
      shadowIncomplete ||
      hiddenSubtreeIncomplete ||
      visIncomplete ||
      descendIncomplete ||
      OPAQUE_MEDIA_TAGS.has(tag) ||
      collapsedIncomplete ||
      droppedIncomplete
    );

    const evidenceUnknown = Boolean(
      evidenceError ||
      facts === null ||
      typeof facts.hasOwnText !== 'boolean' ||
      typeof facts.hasAriaHidden !== 'boolean' ||
      typeof facts.hasPresentationRole !== 'boolean' ||
      typeof facts.hasEmptyAlt !== 'boolean' ||
      typeof facts.isSequentiallyFocusable !== 'boolean' ||
      typeof facts.hasExplicitTabindex !== 'boolean'
    );

    let hasInteractiveDescendant = Boolean(
      tag === 'svg' &&
      (facts?.svgHasInteractiveDescendant === true || facts?.svgHasFocusableDescendant === true)
    );
    let hasContentDescendant = Boolean(
      tag === 'svg' &&
      (facts?.svgHasTitle === true || facts?.svgHasDesc === true || facts?.svgHasContent === true)
    );
    let hasProtectedDescendant = false;
    let anyChildIncomplete = false;

    for (const childId of childIds) {
      if (!isValidNodeId(childId) || childId === id) {
        anyChildIncomplete = true;
        continue;
      }
      const childMeta = hasOwn(result, childId) ? result[childId] : null;
      if (!childMeta) {
        anyChildIncomplete = true;
        continue;
      }
      if (childMeta.tier === TARGET_TIERS.INTERACTIVE || childMeta.hasInteractiveDescendant) {
        hasInteractiveDescendant = true;
      }
      if (childMeta.tier === TARGET_TIERS.CONTENT_BEARING || childMeta.hasContentDescendant) {
        hasContentDescendant = true;
      }
      if (childMeta.protect !== null) {
        hasProtectedDescendant = true;
      }
      if (!childMeta.complete) {
        anyChildIncomplete = true;
      }
    }

    const complete = !hasIncompleteSubtreeFlags && !anyChildIncomplete && !evidenceUnknown;

    // Required precedence:
    //   1. interactive -> 2. content-bearing -> 3. structural-container -> 4. unknown (null) -> 5. decorative
    let tier = null;
    if (ownInteractive) {
      tier = TARGET_TIERS.INTERACTIVE;
    } else if (ownContent) {
      tier = TARGET_TIERS.CONTENT_BEARING;
    } else if (
      hasInteractiveDescendant ||
      hasContentDescendant ||
      hasProtectedDescendant ||
      childIds.length > 0 ||
      STRUCTURAL_TAGS.has(tag) ||
      STRUCTURAL_ROLES.has(role) ||
      omittedIncomplete ||
      repeatedIncomplete ||
      shadowIncomplete ||
      hiddenSubtreeIncomplete ||
      collapsedIncomplete ||
      droppedIncomplete ||
      !hasValidChildrenArray
    ) {
      tier = TARGET_TIERS.STRUCTURAL_CONTAINER;
    } else if (
      isExplicitlyDecorative &&
      complete &&
      childIds.length === 0 &&
      !hasInteractiveDescendant &&
      !hasContentDescendant &&
      !hasProtectedDescendant &&
      protect === null
    ) {
      tier = TARGET_TIERS.DECORATIVE;
    } else {
      // Unknown / ambiguous evidence always stays null.
      tier = null;
    }

    result[id] = freezeTargetMeta({
      tier,
      hasOwnText,
      hasInteractiveDescendant,
      hasContentDescendant,
      isAccessibilityHidden,
      isExplicitlyDecorative,
      protect,
      complete,
    });
  }

  return Object.freeze(result);
}

/**
 * Conservatively classify a node from a serialized Inspector v0.1 blueprint.
 *
 * Security boundary:
 * - Shape validation does NOT prove trusted inspection provenance. This function
 *   deliberately ignores any `blueprint.targetMeta` field so untrusted or
 *   planner-supplied objects can never grant decorative exemptions.
 * - Because serialized blueprints omit live `alt=""`, `tabindex="-1"`, and SVG
 *   internals, this fallback NEVER returns `decorative` (`isExplicitlyDecorative`
 *   is always `false`).
 * - Collapsed-wrapper completeness: positive `cw` means collapsed/folded
 *   wrappers were removed above this node during serialization, so `cw > 0`
 *   (as well as malformed `cw`) forces `complete === false`.
 * - Accessibility-hidden caveat: `aria-hidden` is NOT serialized in blueprint
 *   v0.1 (`NODE_KEYS`). Its absence in a blueprint cannot establish that the
 *   element is accessibility-visible, and this fallback cannot recover it —
 *   `isAccessibilityHidden` here reflects only `role="presentation"` /
 *   `role="none"`. Live-DOM `targetMeta` (from `computeSubtreeTiersFromRecords()`
 *   / `registry.getMeta()`) carries the directly observed `aria-hidden` fact.
 *   Accessibility-hidden state never establishes decorative status.
 *
 * @param {string} nodeId
 * @param {Object} blueprint
 * @returns {Readonly<Object>|null}
 */
export function classifyBlueprintNode(nodeId, blueprint) {
  if (!isValidNodeId(nodeId)) return null;
  if (!isStrictPlainObject(blueprint) || !isStrictPlainObject(blueprint.nodes)) return null;
  if (!hasOwn(blueprint.nodes, nodeId)) return null;

  const node = blueprint.nodes[nodeId];
  if (!isStrictPlainObject(node)) return null;

  const tag = typeof node.t === 'string' ? node.t.trim().toLowerCase() : '';
  const role = typeof node.r === 'string' ? node.r.trim().toLowerCase() : '';
  // serialize.js:36 omits `p` when `rec.protect === null`.
  // Absent `p` or explicit `p: null` means unprotected; any other own value is unknown/malformed.
  const { protect } = readProtectField(node, 'p', true);
  const childIds = hasOwn(node, 'c') && Array.isArray(node.c) ? node.c : [];

  const hasOwnText = Boolean(
    (typeof node.tx === 'string' && node.tx.trim().length > 0) ||
    (typeof node.tl === 'number' && node.tl > 0)
  );
  const hasAccessibleName = typeof node.n === 'string' && node.n.trim().length > 0;
  const isAccessibilityHidden = role === 'presentation' || role === 'none';

  const ownInteractive = Boolean(
    node.ik ||
    INTERACTIVE_TAGS.has(tag) ||
    INTERACTIVE_ROLES.has(role) ||
    protect !== null
  );

  const ownContent = Boolean(
    hasOwnText ||
    hasAccessibleName ||
    CONTENT_TAGS.has(tag) ||
    CONTENT_ROLES.has(role)
  );

  // Cycle-safe completeness check over this node and any referenced descendants.
  let complete = !hasBlueprintNodeIncompleteness(node, tag);
  if (complete && childIds.length > 0) {
    const visited = new Set([nodeId]);
    const queue = [...childIds];
    while (queue.length > 0) {
      const cid = queue.shift();
      if (!isValidNodeId(cid) || cid === nodeId || !hasOwn(blueprint.nodes, cid)) {
        complete = false;
        break;
      }
      if (visited.has(cid)) {
        complete = false;
        break;
      }
      visited.add(cid);
      const childNode = blueprint.nodes[cid];
      if (!isStrictPlainObject(childNode)) {
        complete = false;
        break;
      }
      const childTag = typeof childNode.t === 'string' ? childNode.t.trim().toLowerCase() : '';
      if (hasBlueprintNodeIncompleteness(childNode, childTag)) {
        complete = false;
        break;
      }
      if (hasOwn(childNode, 'c')) {
        if (!Array.isArray(childNode.c)) {
          complete = false;
          break;
        }
        for (const grandChildId of childNode.c) {
          queue.push(grandChildId);
        }
      }
    }
  }

  let inRegionOrGroup = false;
  if (isStrictPlainObject(blueprint.inferred)) {
    if (Array.isArray(blueprint.inferred.regions)) {
      inRegionOrGroup = blueprint.inferred.regions.some(
        (r) => isStrictPlainObject(r) && Array.isArray(r.nodes) && r.nodes.includes(nodeId)
      );
    }
    if (!inRegionOrGroup && Array.isArray(blueprint.inferred.groups)) {
      inRegionOrGroup = blueprint.inferred.groups.some(
        (g) => isStrictPlainObject(g) && (g.parent === nodeId || (Array.isArray(g.members) && g.members.includes(nodeId)))
      );
    }
  }

  // Fallback precedence (never returns decorative without trusted live evidence).
  let tier = null;
  if (ownInteractive) {
    tier = TARGET_TIERS.INTERACTIVE;
  } else if (ownContent) {
    tier = TARGET_TIERS.CONTENT_BEARING;
  } else if (
    childIds.length > 0 ||
    STRUCTURAL_TAGS.has(tag) ||
    STRUCTURAL_ROLES.has(role) ||
    inRegionOrGroup ||
    !complete
  ) {
    tier = TARGET_TIERS.STRUCTURAL_CONTAINER;
  } else {
    tier = null;
  }

  return freezeTargetMeta({
    tier,
    hasOwnText,
    hasInteractiveDescendant: false,
    hasContentDescendant: false,
    isAccessibilityHidden,
    isExplicitlyDecorative: false,
    protect,
    complete,
  });
}
