/**
 * target-tier.test.mjs
 *
 * Stage 3D.2B.2.3 unit tests for the hardened trusted target-tier foundation.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as targetTierModule from './target-tier.js';
import {
  TARGET_TIERS,
  TARGET_TIER_LIST,
  isValidTargetTier,
  mergeTiers,
  validateTargetMeta,
  freezeTargetMeta,
  cloneTargetMetaSnapshot,
  computeSubtreeTiersFromRecords,
  classifyBlueprintNode,
} from './target-tier.js';
import { serialize, toPlannerView } from './serialize.js';

function makeRecord(overrides) {
  return {
    id: 'e1',
    depth: 0,
    tag: 'div',
    children: [],
    omitted: 0,
    repeated: 0,
    protect: null,
    descend: true,
    shadow: null,
    collapsed: false,
    drop: false,
    vis: 'visible',
    ...overrides,
  };
}

function makeCompleteFacts(overrides = {}) {
  return {
    hasOwnText: false,
    hasAriaHidden: false,
    hasEmptyAlt: false,
    hasPresentationRole: false,
    isSequentiallyFocusable: false,
    hasExplicitTabindex: false,
    svgHasTitle: false,
    svgHasDesc: false,
    svgHasInteractiveDescendant: false,
    svgHasFocusableDescendant: false,
    svgHasContent: false,
    evidenceError: false,
    ...overrides,
  };
}

const VALID_DECORATIVE_META = Object.freeze({
  tier: TARGET_TIERS.DECORATIVE,
  hasOwnText: false,
  hasInteractiveDescendant: false,
  hasContentDescendant: false,
  isAccessibilityHidden: false,
  isExplicitlyDecorative: true,
  protect: null,
  complete: true,
});

describe('target-tier.js (Stage 3D.2B.2.3 hardened)', () => {
  describe('export immutability, mergeTiers(), and validateTargetMeta()', () => {
    it('does not export a mutable VALID_TARGET_TIERS Set and freezes TARGET_TIER_LIST', () => {
      assert.equal('VALID_TARGET_TIERS' in targetTierModule, false);
      assert.equal(Object.isFrozen(TARGET_TIER_LIST), true);
      assert.throws(() => {
        TARGET_TIER_LIST.push('attacker-tier');
      }, TypeError);
      assert.equal(isValidTargetTier('attacker-tier'), false);
      assert.equal(isValidTargetTier('decorative'), true);
      assert.equal(isValidTargetTier('DECORATIVE'), false);
      assert.equal(isValidTargetTier(null), false);
    });

    it('merges tiers monotonically with unknown (null) stricter than decorative', () => {
      assert.equal(mergeTiers(TARGET_TIERS.DECORATIVE, TARGET_TIERS.DECORATIVE), TARGET_TIERS.DECORATIVE);
      assert.equal(mergeTiers(TARGET_TIERS.DECORATIVE, null), null);
      assert.equal(mergeTiers(null, TARGET_TIERS.DECORATIVE), null);
      assert.equal(mergeTiers(null, null), null);
      assert.equal(mergeTiers(TARGET_TIERS.DECORATIVE, TARGET_TIERS.STRUCTURAL_CONTAINER), TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(mergeTiers(null, TARGET_TIERS.STRUCTURAL_CONTAINER), TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(mergeTiers(TARGET_TIERS.STRUCTURAL_CONTAINER, TARGET_TIERS.CONTENT_BEARING), TARGET_TIERS.CONTENT_BEARING);
      assert.equal(mergeTiers(TARGET_TIERS.CONTENT_BEARING, TARGET_TIERS.INTERACTIVE), TARGET_TIERS.INTERACTIVE);
      assert.equal(mergeTiers(TARGET_TIERS.INTERACTIVE, TARGET_TIERS.DECORATIVE), TARGET_TIERS.INTERACTIVE);
      assert.equal(mergeTiers('bogus', TARGET_TIERS.DECORATIVE), null);
    });

    it('rejects class instances, arrays, unexpected keys, DOM refs, and contradictory metadata invariants', () => {
      assert.equal(validateTargetMeta(VALID_DECORATIVE_META).valid, true);

      // Null-prototype plain objects are accepted.
      const nullProto = Object.assign(Object.create(null), VALID_DECORATIVE_META);
      assert.equal(validateTargetMeta(nullProto).valid, true);

      // Class instances, arrays, Dates, Maps rejected.
      class FakeMeta {
        constructor() {
          Object.assign(this, VALID_DECORATIVE_META);
        }
      }
      assert.equal(validateTargetMeta(new FakeMeta()).valid, false);
      assert.equal(validateTargetMeta([]).valid, false);
      assert.equal(validateTargetMeta(new Date()).valid, false);
      assert.equal(validateTargetMeta(new Map()).valid, false);

      // Unexpected keys, DOM refs, forbidden keys rejected.
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, el: {} }).valid, false);
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, extra: true }).valid, false);
      assert.equal(validateTargetMeta(JSON.parse('{"__proto__":null}')).valid, false);

      // Missing required field rejected.
      const missingFlag = { ...VALID_DECORATIVE_META };
      delete missingFlag.isAccessibilityHidden;
      assert.equal(validateTargetMeta(missingFlag).valid, false);

      // Cross-field invariants: decorative requires complete + explicit proof + no text/desc/protect.
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, complete: false }).valid, false);
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, isExplicitlyDecorative: false }).valid, false);
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, hasOwnText: true }).valid, false);
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, hasContentDescendant: true }).valid, false);
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, hasInteractiveDescendant: true }).valid, false);
      assert.equal(validateTargetMeta({ ...VALID_DECORATIVE_META, protect: 'frame' }).valid, false);

      // Protected metadata cannot be marked decorative or content-bearing.
      assert.equal(validateTargetMeta({
        ...VALID_DECORATIVE_META,
        tier: TARGET_TIERS.CONTENT_BEARING,
        isExplicitlyDecorative: false,
        protect: 'sensitive',
      }).valid, false);
      assert.equal(validateTargetMeta({
        ...VALID_DECORATIVE_META,
        tier: TARGET_TIERS.INTERACTIVE,
        isExplicitlyDecorative: false,
        protect: 'sensitive',
      }).valid, true);

      // Contradictory metadata claiming isExplicitlyDecorative with descendants is rejected.
      assert.equal(validateTargetMeta({
        ...VALID_DECORATIVE_META,
        tier: TARGET_TIERS.STRUCTURAL_CONTAINER,
        hasContentDescendant: true,
      }).valid, false);
      assert.equal(validateTargetMeta({
        ...VALID_DECORATIVE_META,
        tier: TARGET_TIERS.STRUCTURAL_CONTAINER,
        hasInteractiveDescendant: true,
      }).valid, false);
    });

    it('freezeTargetMeta() validates strictly and throws TypeError on malformed or contradictory metadata', () => {
      const frozen = freezeTargetMeta({ ...VALID_DECORATIVE_META });
      assert.deepEqual(frozen, VALID_DECORATIVE_META);
      assert.equal(Object.isFrozen(frozen), true);

      assert.throws(() => freezeTargetMeta(null), TypeError);
      assert.throws(() => freezeTargetMeta({}), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, tier: 'bogus' }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, hasOwnText: 'false' }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, protect: 'unknown' }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, extra: 1 }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, el: {} }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, complete: false }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, hasContentDescendant: true }), TypeError);
      assert.throws(() => freezeTargetMeta({ ...VALID_DECORATIVE_META, hasInteractiveDescendant: true }), TypeError);
      assert.throws(() => freezeTargetMeta({
        ...VALID_DECORATIVE_META,
        tier: TARGET_TIERS.CONTENT_BEARING,
        isExplicitlyDecorative: false,
        protect: 'frame',
      }), TypeError);
    });
  });

  describe('computeSubtreeTiersFromRecords() strict precedence and decorative proof', () => {
    it('enforces interactive precedence including explicit tabindex="-1" and protected elements', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'button', ik: 'button', depth: 1 }),
        makeRecord({ id: 'e2', tag: 'div', role: 'link', depth: 1 }),
        makeRecord({ id: 'e3', tag: 'div', depth: 1 }), // sequentially focusable
        makeRecord({ id: 'e4', tag: 'div', depth: 1 }), // explicit tabindex="-1"
        makeRecord({ id: 'e5', tag: 'iframe', protect: 'frame', descend: false, depth: 1 }),
        makeRecord({ id: 'e6', tag: 'input', ik: 'password', protect: 'sensitive', descend: false, depth: 1 }),
        makeRecord({ id: 'e7', tag: 'div', protect: 'editable', descend: false, depth: 1 }),
      ];
      const liveFacts = {
        e1: makeCompleteFacts({ hasAriaHidden: true }),
        e2: makeCompleteFacts(),
        e3: makeCompleteFacts({ isSequentiallyFocusable: true }),
        e4: makeCompleteFacts({ hasExplicitTabindex: true, isSequentiallyFocusable: false, hasAriaHidden: true }),
        e5: makeCompleteFacts({ hasOwnText: null }),
        e6: makeCompleteFacts({ hasOwnText: null }),
        e7: makeCompleteFacts({ hasOwnText: null }),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);
      for (const id of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']) {
        assert.equal(meta[id].tier, TARGET_TIERS.INTERACTIVE, `Expected ${id} to be interactive`);
        assert.equal(meta[id].isExplicitlyDecorative, false);
      }
      assert.equal(meta.e1.isAccessibilityHidden, true);
      assert.equal(meta.e4.isAccessibilityHidden, true);
    });

    it('never treats aria-hidden or presentation/none alone as decorative proof', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'div', depth: 1 }), // empty + aria-hidden -> null
        makeRecord({ id: 'e2', tag: 'span', role: 'presentation', depth: 1 }), // empty + presentation -> null
        makeRecord({ id: 'e3', tag: 'i', role: 'none', depth: 1 }), // empty + none -> null
        makeRecord({ id: 'e4', tag: 'h2', depth: 1 }), // empty heading + aria-hidden -> content-bearing
        makeRecord({ id: 'e5', tag: 'main', depth: 1 }), // empty landmark + presentation -> structural-container
        makeRecord({ id: 'e6', tag: 'p', role: 'presentation', tx: 'Important copy', tl: 14, depth: 1 }), // presentation on content
        makeRecord({ id: 'e7', tag: 'p', tx: 'Hidden visually meaningful', tl: 26, depth: 1 }), // aria-hidden on content
      ];
      const liveFacts = {
        e1: makeCompleteFacts({ hasAriaHidden: true }),
        e2: makeCompleteFacts({ hasPresentationRole: true }),
        e3: makeCompleteFacts({ hasPresentationRole: true }),
        e4: makeCompleteFacts({ hasAriaHidden: true }),
        e5: makeCompleteFacts({ hasPresentationRole: true }),
        e6: makeCompleteFacts({ hasOwnText: true, hasPresentationRole: true }),
        e7: makeCompleteFacts({ hasOwnText: true, hasAriaHidden: true }),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);

      assert.equal(meta.e1.tier, null);
      assert.equal(meta.e1.isAccessibilityHidden, true);
      assert.equal(meta.e1.isExplicitlyDecorative, false);

      assert.equal(meta.e2.tier, null);
      assert.equal(meta.e2.isAccessibilityHidden, true);
      assert.equal(meta.e2.isExplicitlyDecorative, false);

      assert.equal(meta.e3.tier, null);
      assert.equal(meta.e3.isAccessibilityHidden, true);
      assert.equal(meta.e3.isExplicitlyDecorative, false);

      assert.equal(meta.e4.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e4.isAccessibilityHidden, true);
      assert.equal(meta.e4.isExplicitlyDecorative, false);

      assert.equal(meta.e5.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e5.isAccessibilityHidden, true);
      assert.equal(meta.e5.isExplicitlyDecorative, false);

      assert.equal(meta.e6.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e7.tier, TARGET_TIERS.CONTENT_BEARING);
    });

    it('never treats protected or null hasOwnText evidence as verified complete absence', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'iframe', protect: 'frame', descend: false, depth: 1 }),
        makeRecord({ id: 'e2', tag: 'input', ik: 'password', protect: 'sensitive', descend: false, depth: 1 }),
        makeRecord({ id: 'e3', tag: 'div', protect: 'editable', descend: false, depth: 1 }),
        makeRecord({ id: 'e4', tag: 'div', depth: 1 }), // non-protected but withheld/unknown own-text
        makeRecord({ id: 'e5', tag: 'div', depth: 1 }), // unknown aria-hidden
        makeRecord({ id: 'e6', tag: 'div', depth: 1 }), // unknown presentation role
        makeRecord({ id: 'e7', tag: 'img', depth: 1 }), // unknown alt attribute
      ];
      const liveFacts = {
        e1: makeCompleteFacts({ hasOwnText: null }),
        e2: makeCompleteFacts({ hasOwnText: null }),
        e3: makeCompleteFacts({ hasOwnText: null }),
        e4: makeCompleteFacts({ hasOwnText: null }),
        e5: makeCompleteFacts({ hasAriaHidden: null }),
        e6: makeCompleteFacts({ hasPresentationRole: null }),
        e7: makeCompleteFacts({ hasEmptyAlt: null }),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);

      for (const id of ['e1', 'e2', 'e3']) {
        assert.equal(meta[id].tier, TARGET_TIERS.INTERACTIVE);
        assert.equal(meta[id].complete, false, `Protected node ${id} with unknown hasOwnText must have complete === false`);
        assert.equal(meta[id].isExplicitlyDecorative, false);
      }
      assert.equal(meta.e4.tier, null);
      assert.equal(meta.e4.complete, false);
      assert.equal(meta.e5.complete, false);
      assert.equal(meta.e6.complete, false);
      assert.equal(meta.e7.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e7.complete, false);
    });

    it('handles images and SVG conservatively (neither empty-alt img nor SVG is decorative)', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'img', depth: 1 }), // explicit alt="" -> STILL content-bearing
        makeRecord({ id: 'e2', tag: 'img', n: 'Company logo', depth: 1 }), // meaningful alt -> content-bearing
        makeRecord({ id: 'e3', tag: 'img', depth: 1 }), // missing live facts -> content-bearing
        makeRecord({ id: 'e4', tag: 'svg', descend: false, depth: 1 }), // aria-hidden only -> STILL content-bearing
        makeRecord({ id: 'e5', tag: 'svg', descend: false, depth: 1 }), // title -> content-bearing
        makeRecord({ id: 'e6', tag: 'svg', descend: false, depth: 1 }), // desc -> content-bearing
        makeRecord({ id: 'e7', tag: 'svg', descend: false, depth: 1 }), // interactive descendant -> content-bearing
        makeRecord({ id: 'e8', tag: 'svg', descend: false, depth: 1 }), // focusable descendant -> content-bearing
        makeRecord({ id: 'e9', tag: 'img', role: 'img', depth: 1 }), // explicit/implicit role="img" with alt="" -> content-bearing
      ];
      const liveFacts = {
        e1: makeCompleteFacts({ hasEmptyAlt: true }),
        e2: makeCompleteFacts({ hasEmptyAlt: false }),
        e4: makeCompleteFacts({ hasAriaHidden: true }),
        e5: makeCompleteFacts({ hasAriaHidden: true, svgHasTitle: true }),
        e6: makeCompleteFacts({ hasPresentationRole: true, svgHasDesc: true }),
        e7: makeCompleteFacts({ hasAriaHidden: true, svgHasInteractiveDescendant: true }),
        e8: makeCompleteFacts({ hasAriaHidden: true, svgHasFocusableDescendant: true }),
        e9: makeCompleteFacts({ hasEmptyAlt: true }),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);
      assert.equal(meta.e1.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e1.isExplicitlyDecorative, false);
      assert.equal(meta.e1.complete, true);

      assert.equal(meta.e2.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e3.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e4.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e5.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e5.hasContentDescendant, true);
      assert.equal(meta.e6.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e6.hasContentDescendant, true);
      assert.equal(meta.e7.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e7.hasInteractiveDescendant, true);
      assert.equal(meta.e8.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e8.hasInteractiveDescendant, true);
      assert.equal(meta.e9.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e9.isExplicitlyDecorative, false);
    });

    it('never classifies empty-alt images inside icon-only buttons or image-only links as decorative', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'button', ik: 'button', children: ['e2'], depth: 0 }),
        makeRecord({ id: 'e2', tag: 'img', role: 'img', depth: 1 }),
        makeRecord({ id: 'e3', tag: 'a', role: 'link', ik: 'link', children: ['e4'], depth: 0 }),
        makeRecord({ id: 'e4', tag: 'img', role: 'img', depth: 1 }),
      ];
      const liveFacts = {
        e1: makeCompleteFacts({ hasOwnText: false }),
        e2: makeCompleteFacts({ hasEmptyAlt: true, hasOwnText: false }),
        e3: makeCompleteFacts({ hasOwnText: false }),
        e4: makeCompleteFacts({ hasEmptyAlt: true, hasOwnText: false }),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);

      assert.equal(meta.e1.tier, TARGET_TIERS.INTERACTIVE);
      assert.equal(meta.e1.hasContentDescendant, true);
      assert.equal(meta.e2.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e2.isExplicitlyDecorative, false);

      assert.equal(meta.e3.tier, TARGET_TIERS.INTERACTIVE);
      assert.equal(meta.e3.hasContentDescendant, true);
      assert.equal(meta.e4.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e4.isExplicitlyDecorative, false);
    });

    it('blocks decorative on incomplete, omitted, repeated, hidden, shadow, collapsed, dropped, and failed-evidence records', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'img', omitted: 2, depth: 1 }),
        makeRecord({ id: 'e2', tag: 'img', repeated: 5, depth: 1 }),
        makeRecord({ id: 'e3', tag: 'img', shadow: 'open', depth: 1 }),
        makeRecord({ id: 'e4', tag: 'img', hiddenSubtree: true, vis: 'hidden', descend: false, depth: 1 }),
        makeRecord({ id: 'e5', tag: 'img', descend: true, depth: 1 }), // evidenceError
        makeRecord({ id: 'e6', tag: 'img', depth: 1 }), // missing live facts entirely
        makeRecord({ id: 'e7', tag: 'div', collapsed: true, depth: 1 }),
        makeRecord({ id: 'e8', tag: 'div', drop: true, depth: 1 }),
        makeRecord({ id: 'e9', tag: 'div', children: ['e10'], depth: 0 }),
        makeRecord({ id: 'e10', tag: 'button', ik: 'button', depth: 1 }),
      ];
      const liveFacts = {
        e1: makeCompleteFacts({ hasEmptyAlt: true }),
        e2: makeCompleteFacts({ hasEmptyAlt: true }),
        e3: makeCompleteFacts({ hasEmptyAlt: true }),
        e4: makeCompleteFacts({ hasEmptyAlt: true }),
        e5: makeCompleteFacts({ hasEmptyAlt: true, evidenceError: true }),
        e7: makeCompleteFacts({ hasAriaHidden: true }),
        e8: makeCompleteFacts({ hasAriaHidden: true }),
        e9: makeCompleteFacts(),
        e10: makeCompleteFacts(),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);
      for (const id of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9']) {
        assert.notEqual(meta[id].tier, TARGET_TIERS.DECORATIVE, `Incomplete/ambiguous node ${id} must not be decorative`);
        if (id !== 'e9') {
          assert.equal(meta[id].complete, false, `Expected ${id} complete === false`);
        }
      }
      assert.equal(meta.e9.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e9.hasInteractiveDescendant, true);
    });

    it('fails closed on missing, malformed, or unknown protection metadata and propagates incompleteness to ancestors', () => {
      const missingProtect = makeRecord({ id: 'e1', tag: 'div', depth: 1 });
      delete missingProtect.protect;

      const records = [
        makeRecord({ id: 'e0', tag: 'section', children: ['e1'], depth: 0 }), // ancestor of incomplete e1
        missingProtect,
        makeRecord({ id: 'e2', tag: 'div', protect: 'unknown-kind', depth: 1 }),
        makeRecord({ id: 'e3', tag: 'div', protect: '', depth: 1 }),
        makeRecord({ id: 'e4', tag: 'div', protect: 123, depth: 1 }),
        makeRecord({ id: 'e5', tag: 'div', protect: undefined, depth: 1 }),
        makeRecord({ id: 'e6', tag: 'div', protect: null, depth: 1 }), // explicit null = unprotected & complete
        makeRecord({ id: 'e7', tag: 'iframe', protect: 'frame', descend: false, depth: 1 }), // valid protected
      ];
      const liveFacts = {
        e0: makeCompleteFacts(),
        e1: makeCompleteFacts(),
        e2: makeCompleteFacts(),
        e3: makeCompleteFacts(),
        e4: makeCompleteFacts(),
        e5: makeCompleteFacts(),
        e6: makeCompleteFacts(),
        e7: makeCompleteFacts({ hasOwnText: null }),
      };
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);

      for (const id of ['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e7']) {
        assert.equal(meta[id].complete, false, `Expected ${id} complete === false`);
        assert.equal(meta[id].isExplicitlyDecorative, false);
        assert.notEqual(meta[id].tier, TARGET_TIERS.DECORATIVE);
      }
      assert.equal(meta.e0.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e6.complete, true);
      assert.equal(meta.e6.protect, null);
      assert.equal(meta.e6.isExplicitlyDecorative, false);
      assert.equal(meta.e7.tier, TARGET_TIERS.INTERACTIVE);
      assert.equal(meta.e7.protect, 'frame');
    });

    it('fails closed on missing/malformed traversal completeness fields, descend:false on img, bad child IDs, and missing child records', () => {
      const missingOmitted = makeRecord({ id: 'e1', tag: 'div', depth: 1 });
      delete missingOmitted.omitted;
      const missingRepeated = makeRecord({ id: 'e2', tag: 'div', depth: 1 });
      delete missingRepeated.repeated;
      const missingShadow = makeRecord({ id: 'e3', tag: 'div', depth: 1 });
      delete missingShadow.shadow;
      const missingDescend = makeRecord({ id: 'e4', tag: 'div', depth: 1 });
      delete missingDescend.descend;
      const missingCollapsed = makeRecord({ id: 'e5', tag: 'div', depth: 1 });
      delete missingCollapsed.collapsed;
      const missingDrop = makeRecord({ id: 'e6', tag: 'div', depth: 1 });
      delete missingDrop.drop;
      const missingChildren = makeRecord({ id: 'e7', tag: 'div', depth: 1 });
      delete missingChildren.children;
      const missingDepth = makeRecord({ id: 'e8', tag: 'div' });
      delete missingDepth.depth;

      const records = [
        missingOmitted,
        missingRepeated,
        missingShadow,
        missingDescend,
        missingCollapsed,
        missingDrop,
        missingChildren,
        missingDepth,
        makeRecord({ id: 'e9', tag: 'div', omitted: -1, depth: 1 }),
        makeRecord({ id: 'e10', tag: 'div', repeated: Number.NaN, depth: 1 }),
        makeRecord({ id: 'e11', tag: 'div', shadow: 'closed', depth: 1 }),
        makeRecord({ id: 'e12', tag: 'div', hiddenSubtree: 'yes', depth: 1 }),
        makeRecord({ id: 'e13', tag: 'div', opacityHidden: true, depth: 1 }),
        makeRecord({ id: 'e14', tag: 'img', descend: false, depth: 1 }),
        makeRecord({ id: 'e15', tag: 'div', vis: 'zero', depth: 1 }),
        makeRecord({ id: 'e16', tag: 'div', children: ['e999'], depth: 0 }), // missing child record
        makeRecord({ id: 'e17', tag: 'div', children: ['bad-id'], depth: 0 }), // malformed child ID
        makeRecord({ id: 'e18', tag: 'div', children: ['e18'], depth: 0 }), // self-cycle
        makeRecord({ id: 'e19', tag: 'div', children: 'not-an-array', depth: 0 }), // malformed children
        makeRecord({ id: 'e20', tag: 'div', depth: 1 }), // undefined live fact field
        makeRecord({ id: 'e21', tag: 'div', children: ['e22'], depth: 0 }), // ancestor of incomplete e22
        makeRecord({ id: 'e22', tag: 'div', omitted: 1, depth: 1 }),
      ];

      const liveFacts = {};
      for (const rec of records) {
        liveFacts[rec.id] = makeCompleteFacts();
      }
      liveFacts.e20 = { ...makeCompleteFacts(), hasAriaHidden: undefined };

      const meta = computeSubtreeTiersFromRecords(records, liveFacts);
      for (const rec of records) {
        assert.equal(meta[rec.id].complete, false, `Expected ${rec.id} complete === false`);
        assert.equal(meta[rec.id].isExplicitlyDecorative, false);
        assert.notEqual(meta[rec.id].tier, TARGET_TIERS.DECORATIVE);
      }
      assert.equal(meta.e14.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e16.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e17.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e18.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e19.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e21.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
    });

    it('propagates collapsed-ancestor incompleteness downward without affecting unrelated branches and fails closed on graph anomalies', () => {
      const records = [
        // Root with two independent branches: e2 (folded wrappers + dropped leaf) and e6 (clean)
        makeRecord({ id: 'e1', tag: 'body', children: ['e2', 'e6'], depth: 0 }),
        makeRecord({ id: 'e2', tag: 'div', collapsed: true, children: ['e3', 'e4'], depth: 1 }),
        makeRecord({ id: 'e3', tag: 'i', drop: true, children: [], depth: 2 }),
        makeRecord({ id: 'e4', tag: 'div', collapsed: true, children: ['e5'], depth: 2 }),
        makeRecord({ id: 'e5', tag: 'p', tx: 'Nested surviving text', tl: 21, children: [], depth: 3 }),
        makeRecord({ id: 'e6', tag: 'section', children: ['e7'], depth: 1 }),
        makeRecord({ id: 'e7', tag: 'p', tx: 'Unaffected branch text', tl: 22, children: [], depth: 2 }),

        // Separate branch with single collapsed wrapper
        makeRecord({ id: 'e8', tag: 'div', collapsed: true, children: ['e9'], depth: 1 }),
        makeRecord({ id: 'e9', tag: 'p', tx: 'Direct surviving text', tl: 21, children: [], depth: 2 }),

        // Duplicate child reference inside one parent
        makeRecord({ id: 'e10', tag: 'div', children: ['e11', 'e11'], depth: 1 }),
        makeRecord({ id: 'e11', tag: 'p', tx: 'Dup child ref target', tl: 20, children: [], depth: 2 }),

        // Multi-parent (shared child across two parents)
        makeRecord({ id: 'e12', tag: 'div', children: ['e14'], depth: 1 }),
        makeRecord({ id: 'e13', tag: 'div', children: ['e14'], depth: 1 }),
        makeRecord({ id: 'e14', tag: 'p', tx: 'Shared child', tl: 12, children: [], depth: 2 }),

        // 2-node directed cycle (e15 -> e16 -> e15)
        makeRecord({ id: 'e15', tag: 'div', children: ['e16'], depth: 1 }),
        makeRecord({ id: 'e16', tag: 'div', children: ['e15'], depth: 2 }),

        // Duplicate record ID where first record was collapsed and second is not (same child)
        makeRecord({ id: 'e17', tag: 'div', collapsed: true, children: ['e18'], depth: 1 }),
        makeRecord({ id: 'e17', tag: 'div', collapsed: false, children: ['e18'], depth: 1 }),
        makeRecord({ id: 'e18', tag: 'p', tx: 'Under dup collapsed', tl: 19, children: [], depth: 2 }),

        // Duplicate record ID where first occurrence is collapsed -> e20 and last is NOT collapsed -> e21
        makeRecord({ id: 'e19', tag: 'div', collapsed: true, children: ['e20'], depth: 1 }),
        makeRecord({ id: 'e19', tag: 'div', collapsed: false, children: ['e21'], depth: 1 }),
        makeRecord({ id: 'e20', tag: 'p', tx: 'Earlier dup child', tl: 17, children: [], depth: 2 }),
        makeRecord({ id: 'e21', tag: 'p', tx: 'Later dup child', tl: 15, children: [], depth: 2 }),

        // Duplicate record ID where first occurrence is NOT collapsed -> e23 and last IS collapsed -> e24
        makeRecord({ id: 'e22', tag: 'div', collapsed: false, children: ['e23'], depth: 1 }),
        makeRecord({ id: 'e22', tag: 'div', collapsed: true, children: ['e24'], depth: 1 }),
        makeRecord({ id: 'e23', tag: 'p', tx: 'Earlier non-collapsed child', tl: 27, children: [], depth: 2 }),
        makeRecord({ id: 'e24', tag: 'p', tx: 'Later collapsed child', tl: 21, children: [], depth: 2 }),
      ];

      const liveFacts = {};
      for (const rec of records) {
        liveFacts[rec.id] = makeCompleteFacts({
          hasOwnText: Boolean(rec.tx),
        });
      }

      // Confirm computeSubtreeTiersFromRecords() never mutates input records.
      const snapshotBefore = JSON.stringify(records);
      const meta = computeSubtreeTiersFromRecords(records, liveFacts);
      assert.equal(JSON.stringify(records), snapshotBefore);

      // Collapsed branch & nested collapsed ancestors -> incomplete, tier preserved.
      for (const id of ['e1', 'e2', 'e3', 'e4', 'e5', 'e8', 'e9']) {
        assert.equal(meta[id].complete, false, `Expected ${id} complete === false`);
        assert.equal(meta[id].isExplicitlyDecorative, false);
        assert.notEqual(meta[id].tier, TARGET_TIERS.DECORATIVE);
      }
      assert.equal(meta.e5.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e9.tier, TARGET_TIERS.CONTENT_BEARING);

      // Unrelated clean branch stays complete!
      assert.equal(meta.e6.complete, true);
      assert.equal(meta.e6.tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(meta.e7.complete, true);
      assert.equal(meta.e7.tier, TARGET_TIERS.CONTENT_BEARING);

      // Graph anomalies and all duplicate-ID collapsed descendants fail closed.
      for (const id of ['e10', 'e12', 'e13', 'e14', 'e15', 'e16', 'e17', 'e18', 'e19', 'e20', 'e21', 'e22', 'e23', 'e24']) {
        assert.equal(meta[id].complete, false, `Expected ${id} complete === false`);
      }
      assert.equal(meta.e20.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e21.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e23.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(meta.e24.tier, TARGET_TIERS.CONTENT_BEARING);
    });
  });

  describe('planner separation and classifyBlueprintNode() provenance boundary', () => {
    it('serialize() never attaches targetMeta to planner-facing blueprint and toPlannerView() strips stray targetMeta', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'body', children: ['e2', 'e3'], depth: 0 }),
        makeRecord({ id: 'e2', tag: 'button', role: 'button', ik: 'button', n: 'Save', depth: 1 }),
        makeRecord({ id: 'e3', tag: 'img', depth: 1 }),
      ];
      const targetMeta = computeSubtreeTiersFromRecords(records, {
        e1: makeCompleteFacts(),
        e2: makeCompleteFacts(),
        e3: makeCompleteFacts({ hasEmptyAlt: true }),
      });

      const blueprint = serialize({
        records,
        stats: { visited: 3, kept: 3, elementsInRoot: 3 },
        warnings: [],
        styles: { table: {}, size: 0 },
        timers: {},
        config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
        meta: { host: 'example.com', title: 'Test', epoch: 1 },
        targetMeta, // even if passed, serialize() must NOT attach it to blueprint
      });

      assert.equal('targetMeta' in blueprint, false);
      assert.equal(JSON.stringify(blueprint).includes('targetMeta'), false);

      // Defensively inject a stray targetMeta and ensure toPlannerView() strips it.
      const tampered = { ...blueprint, targetMeta };
      const plannerView = toPlannerView(tampered);
      assert.equal('targetMeta' in plannerView, false);
      assert.equal('diag' in plannerView, false);
      assert.equal(JSON.stringify(plannerView).includes('targetMeta'), false);

      // Mutating plannerView cannot mutate the separate trusted snapshot.
      plannerView.targetMeta = { e2: VALID_DECORATIVE_META };
      assert.equal(targetMeta.e2.tier, TARGET_TIERS.INTERACTIVE);
      assert.equal(targetMeta.e3.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(targetMeta.e3.isExplicitlyDecorative, false);
      assert.equal(Object.isFrozen(targetMeta), true);
      assert.equal(Object.isFrozen(targetMeta.e2), true);
    });

    it('classifyBlueprintNode() ignores untrusted targetMeta on blueprints and never returns decorative', () => {
      const bp = {
        v: '0.1',
        root: 'e1',
        nodes: {
          e1: { t: 'div' },
          e2: { t: 'div', r: 'presentation' },
          e3: { t: 'img' },
          e4: { t: 'svg', r: 'presentation' },
          e5: { t: 'h1' },
          e6: { t: 'button', ik: 'button' },
          e7: { t: 'div', omit: 2 },
        },
        // Attempted spoofed snapshot on blueprint MUST be ignored.
        targetMeta: {
          e1: VALID_DECORATIVE_META,
          e2: VALID_DECORATIVE_META,
          e6: VALID_DECORATIVE_META,
        },
        inferred: { regions: [], groups: [] },
      };

      assert.equal(classifyBlueprintNode('e1', bp).tier, null);
      assert.equal(classifyBlueprintNode('e2', bp).tier, null);
      assert.equal(classifyBlueprintNode('e3', bp).tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(classifyBlueprintNode('e4', bp).tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(classifyBlueprintNode('e5', bp).tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(classifyBlueprintNode('e6', bp).tier, TARGET_TIERS.INTERACTIVE);
      assert.equal(classifyBlueprintNode('e7', bp).tier, TARGET_TIERS.STRUCTURAL_CONTAINER);
      assert.equal(classifyBlueprintNode('e99', bp), null);
      assert.equal(classifyBlueprintNode('__proto__', bp), null);

      // cloneTargetMetaSnapshot skips invalid/forbidden keys.
      const cloned = cloneTargetMetaSnapshot({
        e1: VALID_DECORATIVE_META,
        badId: VALID_DECORATIVE_META,
        e2: { ...VALID_DECORATIVE_META, complete: false },
      });
      assert.ok(cloned.e1);
      assert.equal('badId' in cloned, false);
      assert.equal('e2' in cloned, false);
    });

    it('classifyBlueprintNode() fails closed on unknown protection, malformed/missing children, incomplete/dropped/collapsed nodes, and cycles', () => {
      const bp = {
        v: '0.1',
        root: 'e1',
        nodes: {
          e1: { t: 'div', p: null }, // explicit unprotected
          e2: { t: 'div', p: 'unknown' }, // unknown protection
          e3: { t: 'div', p: 42 }, // malformed protection
          e4: { t: 'div', p: undefined }, // malformed explicit own p
          e5: { t: 'div', p: 'sensitive' }, // valid protected
          e6: { t: 'div', omit: -1 }, // malformed omit
          e7: { t: 'div', rep: 3 }, // repeated
          e8: { t: 'div', sr: 'open' }, // shadow root
          e9: { t: 'div', v: 'zero' }, // non-visible
          e10: { t: 'div', drop: true }, // dropped
          e11: { t: 'div', collapsed: true }, // collapsed
          e12: { t: 'div', descend: false }, // unwalked
          e13: { t: 'div', c: ['e999'] }, // missing child
          e14: { t: 'div', c: ['bad-id'] }, // malformed child ID
          e15: { t: 'div', c: 'not-an-array' }, // malformed children
          e16: { t: 'div', c: ['e17'] }, // ancestor of incomplete e17
          e17: { t: 'div', sr: 'closed' },
          e18: { t: 'div', c: ['e19'] }, // cycle e18 -> e19 -> e18
          e19: { t: 'div', c: ['e18'] },
          e20: { t: 'div', cw: -2 }, // malformed collapsed wrapper count
          e21: { t: 'div', cw: 2 }, // collapsed wrappers above node -> incomplete
          e22: { t: 'div', cw: 0 }, // explicit zero folded wrappers -> complete
          e23: { t: 'div', cw: 1 }, // single folded wrapper -> incomplete
          e24: { t: 'div', cw: 2, omit: 1 }, // cw + omit
          e25: { t: 'div', cw: 2, rep: 3 }, // cw + rep
          e26: { t: 'div', cw: 2, sr: 'open' }, // cw + shadow root
          e27: { t: 'div', cw: 2, c: ['e999'] }, // cw + missing child
          e28: { t: 'section', c: ['e29'] }, // ancestor of node with cw > 0
          e29: { t: 'p', cw: 1, tx: 'Folded child', tl: 12 },
        },
        inferred: { regions: [], groups: [] },
      };

      assert.equal(classifyBlueprintNode('e1', bp).complete, true);
      assert.equal(classifyBlueprintNode('e1', bp).protect, null);
      assert.equal(classifyBlueprintNode('e5', bp).tier, TARGET_TIERS.INTERACTIVE);
      assert.equal(classifyBlueprintNode('e5', bp).protect, 'sensitive');
      assert.equal(classifyBlueprintNode('e22', bp).complete, true);
      assert.equal(classifyBlueprintNode('e29', bp).complete, false);
      assert.equal(classifyBlueprintNode('e29', bp).tier, TARGET_TIERS.CONTENT_BEARING);

      for (const id of [
        'e2', 'e3', 'e4', 'e6', 'e7', 'e8', 'e9', 'e10', 'e11', 'e12',
        'e13', 'e14', 'e15', 'e16', 'e17', 'e18', 'e19', 'e20', 'e21',
        'e23', 'e24', 'e25', 'e26', 'e27', 'e28',
      ]) {
        const meta = classifyBlueprintNode(id, bp);
        assert.equal(meta.complete, false, `Expected blueprint node ${id} complete === false`);
        assert.equal(meta.isExplicitlyDecorative, false);
        assert.equal(meta.tier, TARGET_TIERS.STRUCTURAL_CONTAINER, `Expected blueprint node ${id} to be structural-container`);
      }
    });

    it('agrees between live-record classification and serialized-blueprint classification for folded wrappers', () => {
      const records = [
        makeRecord({ id: 'e1', tag: 'body', children: ['e2', 'e6'], depth: 0 }),
        makeRecord({ id: 'e2', tag: 'div', collapsed: true, children: ['e3', 'e4'], depth: 1 }),
        makeRecord({ id: 'e3', tag: 'i', drop: true, children: [], depth: 2 }),
        makeRecord({ id: 'e4', tag: 'div', collapsed: true, children: ['e5'], depth: 2 }),
        makeRecord({ id: 'e5', tag: 'p', tx: 'Hello world', tl: 11, children: [], depth: 3 }),
        makeRecord({ id: 'e6', tag: 'section', children: ['e7'], depth: 1 }),
        makeRecord({ id: 'e7', tag: 'p', tx: 'Clean branch', tl: 12, children: [], depth: 2 }),
      ];
      const liveFacts = {};
      for (const rec of records) {
        liveFacts[rec.id] = makeCompleteFacts({ hasOwnText: Boolean(rec.tx) });
      }

      // Compute live targetMeta BEFORE serialize() mutates records with cw.
      const liveMeta = computeSubtreeTiersFromRecords(records, liveFacts);

      const bp = serialize({
        records,
        stats: { visited: 7, kept: 4, elementsInRoot: 7 },
        warnings: [],
        styles: { table: {}, size: 0 },
        timers: {},
        config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
        meta: { host: 'example.com', title: 'Folded consistency', epoch: 1 },
      });

      assert.equal(bp.nodes.e5.cw, 2);
      assert.equal('e2' in bp.nodes, false);
      assert.equal('e3' in bp.nodes, false);
      assert.equal('e4' in bp.nodes, false);
      assert.equal(bp.nodes.e7.cw, undefined);

      // Both live-DOM and blueprint paths agree on surviving folded node e5 and clean branch e6/e7.
      assert.equal(liveMeta.e5.complete, false);
      assert.equal(classifyBlueprintNode('e5', bp).complete, false);
      assert.equal(liveMeta.e5.tier, TARGET_TIERS.CONTENT_BEARING);
      assert.equal(classifyBlueprintNode('e5', bp).tier, TARGET_TIERS.CONTENT_BEARING);

      assert.equal(liveMeta.e1.complete, false);
      assert.equal(classifyBlueprintNode('e1', bp).complete, false);

      assert.equal(liveMeta.e6.complete, true);
      assert.equal(classifyBlueprintNode('e6', bp).complete, true);
      assert.equal(liveMeta.e7.complete, true);
      assert.equal(classifyBlueprintNode('e7', bp).complete, true);
    });
  });
});
