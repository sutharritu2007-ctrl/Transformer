/**
 * registry.test.mjs
 *
 * Stage 3D.2B.1 unit tests for registry write-once metadata storage,
 * validation, defensive copies, and epoch isolation.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from './registry.js';
import { TARGET_TIERS } from './target-tier.js';

const VALID_META = {
  tier: TARGET_TIERS.INTERACTIVE,
  hasOwnText: true,
  hasInteractiveDescendant: false,
  hasContentDescendant: false,
  isAccessibilityHidden: false,
  isExplicitlyDecorative: false,
  protect: null,
  complete: true,
};

describe('registry.js write-once metadata storage', () => {
  it('stores validated metadata write-once and returns frozen defensive copies', () => {
    const reg = createRegistry(7);
    const el = { tagName: 'BUTTON' };
    const id = reg.assign(el);

    assert.equal(reg.getMeta(id), null);
    assert.equal(reg.getMeta('e999'), null);
    assert.equal(reg.getMeta(null), null);

    const input = { ...VALID_META };
    reg.setMeta(id, input);

    // Duplicate write must throw and preserve original metadata.
    assert.throws(() => reg.setMeta(id, { ...VALID_META, hasOwnText: false }), /write-once/i);

    // Mutating caller input after setMeta must not affect stored metadata.
    input.tier = TARGET_TIERS.DECORATIVE;
    const stored = reg.getMeta(id);
    assert.equal(stored.tier, TARGET_TIERS.INTERACTIVE);
    assert.equal(stored.hasOwnText, true);
    assert.equal(Object.isFrozen(stored), true);
    assert.throws(() => {
      stored.tier = TARGET_TIERS.DECORATIVE;
    }, TypeError);

    // Calling getMeta twice returns distinct frozen copies.
    const stored2 = reg.getMeta(id);
    assert.deepEqual(stored, stored2);
    assert.notEqual(stored, stored2);
    assert.equal('el' in stored, false);
  });

  it('rejects unknown IDs, DOM refs, class instances, and invalid metadata shapes', () => {
    const reg = createRegistry(1);
    const el = { tagName: 'DIV' };
    const id = reg.assign(el);

    class FakeMeta {
      constructor() {
        Object.assign(this, VALID_META);
      }
    }

    assert.throws(() => reg.setMeta('e999', VALID_META));
    assert.throws(() => reg.setMeta(null, VALID_META));
    assert.throws(() => reg.setMeta(id, { ...VALID_META, el }));
    assert.throws(() => reg.setMeta(id, new FakeMeta()));
    assert.throws(() => reg.setMeta(id, { ...VALID_META, tier: 'invalid' }));
    assert.throws(() => reg.setMeta(id, { ...VALID_META, hasOwnText: 'true' }));
    assert.throws(() => reg.setMeta(id, { ...VALID_META, protect: 'unknown' }));
    assert.throws(() => reg.setMeta(id, { ...VALID_META, tier: TARGET_TIERS.DECORATIVE, complete: true, isExplicitlyDecorative: false, hasOwnText: false }));
    assert.equal(reg.getMeta(id), null);
  });

  it('isolates metadata per registry epoch', () => {
    const reg1 = createRegistry(1);
    const reg2 = createRegistry(2);
    const el = { tagName: 'P' };

    const id1 = reg1.assign(el);
    const id2 = reg2.assign(el);
    assert.equal(id1, id2);

    reg1.setMeta(id1, { ...VALID_META, tier: TARGET_TIERS.CONTENT_BEARING });
    assert.equal(reg1.getMeta(id1).tier, TARGET_TIERS.CONTENT_BEARING);
    assert.equal(reg2.getMeta(id2), null);
    assert.equal(reg1.epoch, 1);
    assert.equal(reg2.epoch, 2);
  });
});
