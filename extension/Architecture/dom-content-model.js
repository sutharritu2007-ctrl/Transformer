/**
 * dom-content-model.js
 *
 * Transformer V2.0: Pure, DOM-independent HTML content-model & ARIA structural
 * validation module for V2.1 container creation and same-parent grouping.
 *
 * Zero DOM, browser, Chrome API, compiler, or engine dependencies.
 * Fails closed on unknown, missing, or malformed structural relationships.
 */

const HAS_OWN = Object.prototype.hasOwnProperty;

/** Conservative allowlist of container tags for Transformer-created wrappers. */
export const ALLOWED_CONTAINER_TAGS = Object.freeze([
  'div',
  'section',
  'article',
  'aside',
]);
const ALLOWED_CONTAINER_TAG_SET = new Set(ALLOWED_CONTAINER_TAGS);

/** Conservative allowlist of non-interactive roles permitted on created wrappers. */
export const ALLOWED_CONTAINER_ROLES = Object.freeze([
  'region',
  'group',
]);
const ALLOWED_CONTAINER_ROLE_SET = new Set(ALLOWED_CONTAINER_ROLES);

/**
 * Parent element tags where inserting or grouping children inside a wrapper
 * container (div/section/article/aside) breaks HTML content models or widget semantics.
 */
export const DISALLOWED_GROUP_PARENT_TAGS = Object.freeze([
  // Table structures
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup',
  // List & definition structures
  'ul', 'ol', 'menu', 'dl',
  // Interactive selection / form widget internals
  'select', 'optgroup', 'datalist', 'option',
  // Opaque / media / embedded / scripting / metadata
  'svg', 'math', 'canvas', 'video', 'audio', 'picture', 'object', 'embed',
  'iframe', 'frame', 'map', 'script', 'style', 'noscript', 'template',
  'head', 'meta', 'link', 'base', 'title', 'textarea',
  // Phrasing-only & heading/interactive contexts where block wrappers are invalid HTML5
  'p', 'span', 'a', 'button', 'label', 'summary', 'legend',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'em', 'strong', 'small', 's', 'cite', 'q', 'dfn', 'abbr', 'ruby', 'rt', 'rp',
  'data', 'time', 'code', 'var', 'samp', 'kbd', 'sub', 'sup', 'i', 'b', 'u',
  'mark', 'bdi', 'bdo', 'br', 'wbr', 'pre',
]);
const DISALLOWED_GROUP_PARENT_TAG_SET = new Set(DISALLOWED_GROUP_PARENT_TAGS);

/**
 * ARIA parent roles whose direct-child ownership contract breaks when a wrapper
 * element is inserted between parent and children.
 */
export const DISALLOWED_GROUP_PARENT_ROLES = Object.freeze([
  'list', 'menu', 'menubar', 'tablist', 'grid', 'treegrid', 'tree',
  'feed', 'radiogroup', 'table', 'rowgroup', 'row', 'listbox', 'combobox',
]);
const DISALLOWED_GROUP_PARENT_ROLE_SET = new Set(DISALLOWED_GROUP_PARENT_ROLES);

/**
 * Tags that are stateful, protected, opaque, or structurally bound to a specific
 * parent and must not be placed inside a V2.1 grouping wrapper.
 */
export const DISALLOWED_GROUP_CHILD_TAGS = Object.freeze([
  // Structural dependents bound to specialized parents
  'li', 'dt', 'dd', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'col', 'colgroup', 'option', 'optgroup', 'legend', 'summary', 'figcaption',
  'source', 'track', 'param', 'area',
  // Protected / opaque / stateful / non-layout elements
  'iframe', 'frame', 'object', 'embed', 'canvas', 'video', 'audio',
  'svg', 'math', 'select', 'datalist', 'script', 'style', 'noscript', 'template',
]);
const DISALLOWED_GROUP_CHILD_TAG_SET = new Set(DISALLOWED_GROUP_CHILD_TAGS);

/** Child ARIA roles tied tightly to a specialized parent role. */
export const DISALLOWED_GROUP_CHILD_ROLES = Object.freeze([
  'listitem', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab',
  'option', 'gridcell', 'cell', 'row', 'rowheader', 'columnheader',
  'rowgroup', 'treeitem',
]);
const DISALLOWED_GROUP_CHILD_ROLE_SET = new Set(DISALLOWED_GROUP_CHILD_ROLES);

/** Parent tags that are allowed to hold a V2.1 wrapper only with live checks. */
const LIVE_CHECK_PARENT_TAGS = new Set(['form', 'fieldset', 'details', 'figure']);

const TAG_NAME_REGEX = /^[a-z][a-z0-9-]*$/;

function isStrictPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeTag(tag) {
  if (typeof tag !== 'string') return null;
  const trimmed = tag.trim().toLowerCase();
  if (!trimmed || !TAG_NAME_REGEX.test(trimmed)) return null;
  return trimmed;
}

function normalizeOptionalRole(role) {
  if (role === undefined || role === null || role === '') return { valid: true, roles: [] };
  if (typeof role !== 'string') return { valid: false, roles: [] };
  const trimmed = role.trim();
  if (!trimmed) return { valid: true, roles: [] };
  const tokens = trimmed.split(/\s+/).map((t) => t.toLowerCase());
  for (const token of tokens) {
    if (!/^[a-z][a-z0-9-]*$/.test(token)) {
      return { valid: false, roles: [] };
    }
  }
  return { valid: true, roles: tokens };
}

function diag(level, code, message, details = undefined) {
  return details !== undefined ? { level, code, message, details } : { level, code, message };
}

/**
 * Validate a container tag against the conservative V2.1 allowlist.
 * @param {unknown} tag
 * @returns {{ valid: boolean, normalized: string|null, error?: string }}
 */
export function validateContainerTag(tag) {
  const normalized = normalizeTag(tag);
  if (!normalized) {
    return { valid: false, normalized: null, error: 'Container tag must be a valid lowercase HTML tag name' };
  }
  if (!ALLOWED_CONTAINER_TAG_SET.has(normalized)) {
    return {
      valid: false,
      normalized,
      error: `Disallowed container tag "${normalized}". Allowed: ${ALLOWED_CONTAINER_TAGS.join(', ')}`,
    };
  }
  return { valid: true, normalized };
}

/**
 * Validate a container ARIA role against the conservative V2.1 allowlist.
 * @param {unknown} role
 * @returns {{ valid: boolean, normalized: string|null, error?: string }}
 */
export function validateContainerRole(role) {
  if (role === undefined) return { valid: true, normalized: null };
  if (typeof role !== 'string' || role.length === 0) {
    return { valid: false, normalized: null, error: 'Container role must be a non-empty string when provided' };
  }
  // Exact canonical lowercase match aligned with PLAN_V2_JSON_SCHEMA enum.
  if (!ALLOWED_CONTAINER_ROLE_SET.has(role)) {
    return {
      valid: false,
      normalized: role,
      error: `Disallowed container role "${role}". Allowed: ${ALLOWED_CONTAINER_ROLES.join(', ')}`,
    };
  }
  return { valid: true, normalized: role };
}

/**
 * Validate inserting an empty Transformer-created container inside a parent element.
 * Fails closed on malformed or missing structural facts.
 *
 * @param {Object} input
 * @param {string} input.parentTag - Parent element tag name.
 * @param {string|null} [input.parentRole] - Optional parent ARIA role.
 * @param {string} input.containerTag - Proposed wrapper tag name.
 * @param {string|null} [input.containerRole] - Optional proposed wrapper ARIA role.
 * @returns {{ valid: boolean, errors: Array<Object>, warnings: Array<Object>, requiresLivePreflight: boolean }}
 */
export function validateContainerInsertion(input) {
  const errors = [];
  const warnings = [];
  let requiresLivePreflight = false;

  let isPlain;
  try {
    isPlain = isStrictPlainObject(input);
  } catch (err) {
    return {
      valid: false,
      errors: [diag('error', 'INVALID_CONTENT_MODEL_INPUT', `Failed to inspect content-model input: ${err instanceof Error ? err.message : String(err)}`)],
      warnings,
      requiresLivePreflight: true,
    };
  }

  if (!isPlain) {
    return {
      valid: false,
      errors: [diag('error', 'INVALID_CONTENT_MODEL_INPUT', 'Content-model input must be a plain object')],
      warnings,
      requiresLivePreflight: true,
    };
  }

  let rawParentTag;
  let rawContainerTag;
  let rawContainerRole;
  let rawParentRole;
  try {
    rawParentTag = HAS_OWN.call(input, 'parentTag') ? input.parentTag : undefined;
    rawContainerTag = HAS_OWN.call(input, 'containerTag') ? input.containerTag : undefined;
    rawContainerRole = HAS_OWN.call(input, 'containerRole') ? input.containerRole : undefined;
    rawParentRole = HAS_OWN.call(input, 'parentRole') ? input.parentRole : null;
  } catch (err) {
    return {
      valid: false,
      errors: [diag('error', 'INVALID_CONTENT_MODEL_INPUT', `Failed to read content-model input: ${err instanceof Error ? err.message : String(err)}`)],
      warnings,
      requiresLivePreflight: true,
    };
  }

  const parentTag = normalizeTag(rawParentTag);
  if (!parentTag) {
    errors.push(diag('error', 'UNKNOWN_PARENT_TAG', 'Parent tag is missing or malformed; failing closed'));
    return { valid: false, errors, warnings, requiresLivePreflight: true };
  }

  const tagCheck = validateContainerTag(rawContainerTag);
  if (!tagCheck.valid) {
    errors.push(diag('error', 'DISALLOWED_CONTAINER_TAG', tagCheck.error, { containerTag: rawContainerTag }));
  }

  const containerRoleCheck = validateContainerRole(rawContainerRole);
  if (!containerRoleCheck.valid) {
    errors.push(diag('error', 'DISALLOWED_CONTAINER_ROLE', containerRoleCheck.error));
  }

  const parentRoleCheck = normalizeOptionalRole(rawParentRole);
  if (!parentRoleCheck.valid) {
    errors.push(diag('error', 'INVALID_PARENT_ROLE', 'Parent role is malformed; failing closed'));
  }

  if (DISALLOWED_GROUP_PARENT_TAG_SET.has(parentTag)) {
    errors.push(
      diag(
        'error',
        'INVALID_PARENT_CONTENT_MODEL',
        `Cannot insert a container inside <${parentTag}> without violating HTML content-model or layout semantics`,
        { parentTag, containerTag: tagCheck.normalized }
      )
    );
  }

  if (parentRoleCheck.valid) {
    for (const token of parentRoleCheck.roles) {
      if (DISALLOWED_GROUP_PARENT_ROLE_SET.has(token)) {
        errors.push(
          diag(
            'error',
            'INVALID_PARENT_ARIA_ROLE',
            `Cannot insert a container inside role token "${token}" without breaking ARIA ownership semantics`,
            { parentRole: token, containerTag: tagCheck.normalized }
          )
        );
      }
    }
  }

  if (tagCheck.valid && tagCheck.normalized !== 'div') {
    warnings.push(
      diag(
        'warning',
        'SEMANTIC_WRAPPER_LANDMARK_RISK',
        `Wrapper tag <${tagCheck.normalized}> may alter document outline or landmark navigation; prefer <div> unless semantic grouping is intended`,
        { containerTag: tagCheck.normalized }
      )
    );
  }

  if (LIVE_CHECK_PARENT_TAGS.has(parentTag)) {
    requiresLivePreflight = true;
    warnings.push(
      diag(
        'warning',
        'CONTENT_MODEL_REQUIRES_LIVE_PREFLIGHT',
        `Insertion inside <${parentTag}> requires live engine verification (form/legend/summary ownership)`,
        { parentTag }
      )
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresLivePreflight,
  };
}

/**
 * Validate wrapping one or more sibling children inside a new container under parent.
 * Fails closed on unknown, missing, or malformed parent/child facts.
 *
 * @param {Object} input
 * @param {string} input.parentTag
 * @param {string|null} [input.parentRole]
 * @param {string} input.containerTag
 * @param {string|null} [input.containerRole]
 * @param {Array<string>} input.childTags
 * @param {Array<string|null>} [input.childRoles]
 * @returns {{ valid: boolean, errors: Array<Object>, warnings: Array<Object>, requiresLivePreflight: boolean }}
 */
export function validateGroupContentModel(input) {
  const base = validateContainerInsertion(input);
  const errors = [...base.errors];
  const warnings = [...base.warnings];
  let requiresLivePreflight = base.requiresLivePreflight;

  let isPlain;
  try {
    isPlain = isStrictPlainObject(input);
  } catch (_) {
    return base;
  }

  if (!isPlain) {
    return base;
  }

  let childTags;
  let childRoles;
  let rawParentTag;
  try {
    childTags = HAS_OWN.call(input, 'childTags') ? input.childTags : null;
    childRoles = HAS_OWN.call(input, 'childRoles') && input.childRoles !== undefined
      ? input.childRoles
      : null;
    rawParentTag = HAS_OWN.call(input, 'parentTag') ? input.parentTag : undefined;
  } catch (err) {
    errors.push(
      diag('error', 'INVALID_CONTENT_MODEL_INPUT', `Failed to read content-model input: ${err instanceof Error ? err.message : String(err)}`)
    );
    return { valid: false, errors, warnings, requiresLivePreflight: true };
  }

  if (!Array.isArray(childTags) || childTags.length === 0) {
    errors.push(diag('error', 'INVALID_CHILD_TAGS', 'childTags must be a non-empty array of HTML tag names'));
    return { valid: false, errors, warnings, requiresLivePreflight: true };
  }

  if (childRoles !== null && (!Array.isArray(childRoles) || childRoles.length !== childTags.length)) {
    errors.push(diag('error', 'INVALID_CHILD_ROLES', 'childRoles must match childTags length when provided'));
    return { valid: false, errors, warnings, requiresLivePreflight: true };
  }

  const parentTag = normalizeTag(rawParentTag);

  for (let i = 0; i < childTags.length; i++) {
    const childTag = normalizeTag(childTags[i]);
    if (!childTag) {
      errors.push(
        diag('error', 'UNKNOWN_CHILD_TAG', `childTags[${i}] is missing or malformed; failing closed`, { index: i })
      );
      continue;
    }

    if (DISALLOWED_GROUP_CHILD_TAG_SET.has(childTag)) {
      errors.push(
        diag(
          'error',
          'INVALID_CHILD_CONTENT_MODEL',
          `Cannot wrap <${childTag}> inside a presentation container without breaking HTML or stateful widget semantics`,
          { index: i, childTag, parentTag }
        )
      );
    }

    if (childRoles) {
      const roleCheck = normalizeOptionalRole(childRoles[i]);
      if (!roleCheck.valid) {
        errors.push(
          diag('error', 'INVALID_CHILD_ROLE', `childRoles[${i}] is malformed; failing closed`, { index: i })
        );
      } else {
        for (const token of roleCheck.roles) {
          if (DISALLOWED_GROUP_CHILD_ROLE_SET.has(token)) {
            errors.push(
              diag(
                'error',
                'INVALID_CHILD_ARIA_ROLE',
                `Cannot wrap child with role token "${token}" inside a presentation container without breaking ARIA ownership`,
                { index: i, childRole: token, parentTag }
              )
            );
          }
        }
      }
    }
  }

  // Selector/flex/grid/intervening-node impacts always require live verification on real DOM.
  requiresLivePreflight = true;
  warnings.push(
    diag(
      'warning',
      'GROUP_REQUIRES_LIVE_PREFLIGHT',
      'Live engine preflight must verify parent display (non-flex/non-grid), absence of intervening comment/text nodes, form ownership, and ownedContainers depth'
    )
  );

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresLivePreflight,
  };
}
