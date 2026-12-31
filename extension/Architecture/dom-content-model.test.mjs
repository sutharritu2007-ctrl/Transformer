import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_CONTAINER_TAGS,
  ALLOWED_CONTAINER_ROLES,
  validateContainerTag,
  validateContainerRole,
  validateContainerInsertion,
  validateGroupContentModel,
} from './dom-content-model.js';

describe('dom-content-model.js (V2.0)', () => {
  it('exports conservative frozen allowlists', () => {
    assert.deepEqual(ALLOWED_CONTAINER_TAGS, ['div', 'section', 'article', 'aside']);
    assert.equal(Object.isFrozen(ALLOWED_CONTAINER_TAGS), true);
    assert.deepEqual(ALLOWED_CONTAINER_ROLES, ['region', 'group']);
    assert.equal(Object.isFrozen(ALLOWED_CONTAINER_ROLES), true);
  });

  it('validates allowed and disallowed container tags and roles', () => {
    assert.equal(validateContainerTag('div').valid, true);
    assert.equal(validateContainerTag('SECTION').normalized, 'section');
    assert.equal(validateContainerTag('script').valid, false);
    assert.equal(validateContainerTag('main').valid, false);
    assert.equal(validateContainerTag('header').valid, false);
    assert.equal(validateContainerTag('nav').valid, false);
    assert.equal(validateContainerTag('table').valid, false);
    assert.equal(validateContainerTag('').valid, false);
    assert.equal(validateContainerTag(null).valid, false);

    assert.equal(validateContainerRole(undefined).valid, true);
    assert.equal(validateContainerRole('region').valid, true);
    assert.equal(validateContainerRole('group').valid, true);
    assert.equal(validateContainerRole('  REGION  ').valid, false);
    assert.equal(validateContainerRole('REGION').valid, false);
    assert.equal(validateContainerRole('region ').valid, false);
    assert.equal(validateContainerRole('button').valid, false);
    assert.equal(validateContainerRole('navigation').valid, false);
    assert.equal(validateContainerRole('').valid, false);
  });

  it('accepts safe container insertion inside flow parents and warns on semantic wrappers', () => {
    const divRes = validateContainerInsertion({ parentTag: 'main', containerTag: 'div' });
    assert.equal(divRes.valid, true);
    assert.equal(divRes.errors.length, 0);
    assert.equal(divRes.warnings.length, 0);

    const sectionRes = validateContainerInsertion({ parentTag: 'body', containerTag: 'section', containerRole: 'region' });
    assert.equal(sectionRes.valid, true);
    assert.ok(sectionRes.warnings.some((w) => w.code === 'SEMANTIC_WRAPPER_LANDMARK_RISK'));
  });

  it('rejects invalid HTML parent content models and ARIA parent roles', () => {
    for (const parentTag of ['table', 'thead', 'tbody', 'tfoot', 'tr', 'ul', 'ol', 'dl', 'select', 'optgroup', 'p', 'span', 'a', 'button', 'h1', 'svg']) {
      const res = validateContainerInsertion({ parentTag, containerTag: 'div' });
      assert.equal(res.valid, false, `Expected <${parentTag}> parent to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_PARENT_CONTENT_MODEL'));
    }

    for (const parentRole of ['list', 'menu', 'menubar', 'tablist', 'grid', 'tree', 'feed', 'radiogroup', 'table', 'rowgroup', 'row', 'listbox']) {
      const res = validateContainerInsertion({ parentTag: 'div', parentRole, containerTag: 'div' });
      assert.equal(res.valid, false, `Expected role="${parentRole}" parent to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_PARENT_ARIA_ROLE'));
    }
  });

  it('flags live preflight when inserting inside form/fieldset/details/figure', () => {
    for (const parentTag of ['form', 'fieldset', 'details', 'figure']) {
      const res = validateContainerInsertion({ parentTag, containerTag: 'div' });
      assert.equal(res.valid, true);
      assert.equal(res.requiresLivePreflight, true);
      assert.ok(res.warnings.some((w) => w.code === 'CONTENT_MODEL_REQUIRES_LIVE_PREFLIGHT'));
    }
  });

  it('rejects invalid child tags and child ARIA roles during grouping', () => {
    const valid = validateGroupContentModel({
      parentTag: 'main',
      containerTag: 'div',
      childTags: ['article', 'article'],
      childRoles: ['article', null],
    });
    assert.equal(valid.valid, true);
    assert.equal(valid.requiresLivePreflight, true);

    for (const childTag of ['li', 'dt', 'dd', 'tr', 'td', 'th', 'option', 'legend', 'iframe', 'video', 'audio', 'canvas', 'svg', 'select']) {
      const res = validateGroupContentModel({ parentTag: 'div', containerTag: 'div', childTags: ['p', childTag] });
      assert.equal(res.valid, false, `Expected child <${childTag}> to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_CHILD_CONTENT_MODEL'));
    }

    const badRole = validateGroupContentModel({
      parentTag: 'div',
      containerTag: 'div',
      childTags: ['div'],
      childRoles: ['listitem'],
    });
    assert.equal(badRole.valid, false);
    assert.ok(badRole.errors.some((e) => e.code === 'INVALID_CHILD_ARIA_ROLE'));
  });

  it('rejects multi-token ARIA fallback lists containing disallowed roles and allows valid fallback lists', () => {
    for (const parentRole of ['region list', 'group grid', 'complementary menu', 'region tree']) {
      const res = validateContainerInsertion({ parentTag: 'div', parentRole, containerTag: 'div' });
      assert.equal(res.valid, false, `Expected parentRole "${parentRole}" to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_PARENT_ARIA_ROLE'));
    }

    for (const childRole of ['presentation listitem', 'region option', 'group row', 'article tab']) {
      const res = validateGroupContentModel({
        parentTag: 'div',
        containerTag: 'div',
        childTags: ['div'],
        childRoles: [childRole],
      });
      assert.equal(res.valid, false, `Expected childRole "${childRole}" to be rejected`);
      assert.ok(res.errors.some((e) => e.code === 'INVALID_CHILD_ARIA_ROLE'));
    }

    // Valid multi-token fallback lists containing only permitted roles remain accepted.
    assert.equal(
      validateContainerInsertion({ parentTag: 'div', parentRole: 'region group', containerTag: 'div' }).valid,
      true
    );
    assert.equal(
      validateGroupContentModel({
        parentTag: 'div',
        containerTag: 'div',
        childTags: ['div'],
        childRoles: ['article region'],
      }).valid,
      true
    );

    // Malformed token syntax reports INVALID_PARENT_ROLE / INVALID_CHILD_ROLE (distinct from disallowed role).
    const badParent = validateContainerInsertion({ parentTag: 'div', parentRole: 'region bad!', containerTag: 'div' });
    assert.equal(badParent.valid, false);
    assert.ok(badParent.errors.some((e) => e.code === 'INVALID_PARENT_ROLE'));

    const badChild = validateGroupContentModel({
      parentTag: 'div',
      containerTag: 'div',
      childTags: ['div'],
      childRoles: ['article bad!'],
    });
    assert.equal(badChild.valid, false);
    assert.ok(badChild.errors.some((e) => e.code === 'INVALID_CHILD_ROLE'));
  });

  it('fails closed on malformed or missing inputs, inherited properties, and throwing getters', () => {
    const throwingInput = {};
    Object.defineProperty(throwingInput, 'parentTag', {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });
    const thrownRes = validateContainerInsertion(throwingInput);
    assert.equal(thrownRes.valid, false);
    assert.ok(thrownRes.errors.some((e) => e.code === 'INVALID_CONTENT_MODEL_INPUT'));

    const proxyThrowProto = new Proxy({}, {
      getPrototypeOf() {
        throw new Error('proto boom');
      },
    });
    const proxyRes = validateContainerInsertion(proxyThrowProto);
    assert.equal(proxyRes.valid, false);
    assert.ok(proxyRes.errors.some((e) => e.code === 'INVALID_CONTENT_MODEL_INPUT'));
    const proxyGroupRes = validateGroupContentModel(proxyThrowProto);
    assert.equal(proxyGroupRes.valid, false);
    assert.ok(proxyGroupRes.errors.some((e) => e.code === 'INVALID_CONTENT_MODEL_INPUT'));

    assert.equal(validateContainerInsertion(null).valid, false);
    assert.equal(validateContainerInsertion([]).valid, false);
    assert.equal(validateContainerInsertion({}).valid, false);
    assert.equal(validateContainerInsertion(Object.create({ parentTag: 'div', containerTag: 'div' })).valid, false);
    assert.equal(validateGroupContentModel({ parentTag: 'div', containerTag: 'div', childTags: [] }).valid, false);
    assert.equal(validateGroupContentModel({ parentTag: 'div', containerTag: 'div', childTags: ['div'], childRoles: ['a', 'b'] }).valid, false);
    assert.equal(validateGroupContentModel({ parentTag: 'div', containerTag: 'div', childTags: [123] }).valid, false);
    assert.equal(validateGroupContentModel({ parentTag: 'div', containerTag: 'div', childTags: ['div'], childRoles: ['bad role!'] }).valid, false);
  });
});
