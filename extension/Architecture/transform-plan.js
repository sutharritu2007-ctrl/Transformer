// src/architecture/transform-plan.js
//
// Transformation Plan Schema v1.0
// Declarative operations only — no executable code, no arbitrary CSS injection.
// All element references use blueprint IDs (e1, e2, ...) resolved via registry.
//
// This module defines the contract between the AI planner and Transformer's
// execution pipeline. The schema is versioned and must be validated before
// any operations are applied.

import { decodeCssEscapes } from './css-value-utils.js';
import {
  ALLOWED_CONTAINER_TAGS,
  ALLOWED_CONTAINER_ROLES,
  validateContainerTag,
  validateContainerRole,
} from './dom-content-model.js';

export { decodeCssEscapes };

/** Current plan schema version. */
export const PLAN_VERSION = '1.0';

/** Supported CSS properties for the 'style' operation.
 *  Allowlisted to prevent arbitrary style injection.
 *  Property names use camelCase (JS style property names). */
export const ALLOWED_STYLE_PROPERTIES = new Set([
  // Color & Background
  'color', 'backgroundColor', 'background', 'backgroundImage',
  'backgroundSize', 'backgroundPosition', 'backgroundRepeat',
  'backgroundAttachment', 'backgroundOrigin', 'backgroundClip',
  'opacity',

  // Typography
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle',
  'lineHeight', 'letterSpacing', 'textTransform', 'textDecoration',
  'textAlign', 'whiteSpace', 'wordBreak', 'overflowWrap',
  'fontVariant', 'fontStretch', 'fontOpticalSizing',
  'webkitFontSmoothing', 'mozOsxFontSmoothing',

  // Layout - Box Model
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
  'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight',
  'boxSizing',

  // Layout - Flexbox
  'display', 'flexDirection', 'flexWrap', 'flexFlow',
  'justifyContent', 'alignItems', 'alignContent',
  'gap', 'rowGap', 'columnGap',
  'flex', 'flexGrow', 'flexShrink', 'flexBasis',
  'alignSelf', 'order',

  // Layout - Grid
  'gridTemplateColumns', 'gridTemplateRows', 'gridTemplateAreas',
  'gridColumn', 'gridRow', 'gridArea',
  'gridAutoFlow', 'gridAutoColumns', 'gridAutoRows',
  'placeItems', 'placeContent', 'placeSelf',

  // Layout - Positioning
  'position', 'top', 'right', 'bottom', 'left',
  'zIndex', 'overflow', 'overflowX', 'overflowY',
  'visibility', 'clip', 'clipPath',

  // Borders & Shadows
  'border', 'borderWidth', 'borderStyle', 'borderColor',
  'borderTop', 'borderRight', 'borderBottom', 'borderLeft',
  'borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius',
  'borderBottomLeftRadius', 'borderBottomRightRadius',
  'boxShadow', 'textShadow', 'outline', 'outlineWidth', 'outlineStyle', 'outlineColor',
  'outlineOffset',

  // Transforms & Transitions
  'transform', 'transformOrigin', 'transformStyle',
  'transition', 'transitionProperty', 'transitionDuration',
  'transitionTimingFunction', 'transitionDelay',
  'animation', 'animationName', 'animationDuration',
  'animationTimingFunction', 'animationDelay',
  'animationIterationCount', 'animationDirection',
  'animationFillMode', 'animationPlayState',

  // Visual Effects
  'filter', 'backdropFilter', 'mixBlendMode',
  'isolation', 'objectFit', 'objectPosition',

  // Lists & Tables
  'listStyle', 'listStyleType', 'listStylePosition', 'listStyleImage',
  'borderCollapse', 'borderSpacing', 'captionSide',
  'tableLayout', 'emptyCells',

  // Text Overflow
  'textOverflow', 'textIndent', 'verticalAlign',
  'writingMode', 'direction', 'textOrientation',

  // Scroll
  'scrollBehavior', 'scrollSnapType', 'scrollSnapAlign',
  'scrollPadding', 'scrollMargin',

  // CSS Custom Properties (variables):
  //   - Inline --* properties in operation.set are DEFERRED to V2 (not in this allowlist).
  //   - V1 supports global.cssVariables for defining variables.
  //   - Standard properties can reference variables via var(--name).
]);

/** Allowlisted attributes for setAttr/removeAttr operations. */
export const ALLOWED_ATTRIBUTES = new Set([
  'aria-label', 'aria-labelledby', 'aria-describedby',
  'aria-expanded', 'aria-hidden', 'aria-live', 'aria-atomic',
  'aria-controls', 'aria-current', 'aria-disabled', 'aria-selected',
  'role', 'tabindex', 'title', 'lang', 'dir',
  'data-testid', 'data-cy', 'data-component',
]);

/** Operation types (closed vocabulary). */
export const OPERATION_TYPES = Object.freeze({
  STYLE: 'style',
  ADD_CLASS: 'addClass',
  REMOVE_CLASS: 'removeClass',
  SET_ATTR: 'setAttr',
  REMOVE_ATTR: 'removeAttr',
});

/** Allowed values for plan.global.colorScheme. */
export const ALLOWED_COLOR_SCHEMES = new Set(['light', 'dark', 'light dark', 'auto']);

/** Allowed CSS custom property name format (for V1 global.cssVariables). */
export const CSS_VARIABLE_NAME_REGEX = /^--[a-zA-Z0-9_-]+$/;

/** Check whether a value is a non-null, non-array plain object. */
export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate and normalize a CSS value (shared by plan validator and compiler).
 * Rejects dangerous patterns (expression(), javascript: URLs, event handlers)
 * with basic CSS escape decoding. Not a full CSS parser; defense-in-depth only.
 * @param {string} prop - CSS property name
 * @param {string} value - CSS value
 * @returns {{valid: boolean, normalized: string, warning?: string}} Validation result
 */
export function validateCssValue(prop, value) {
  if (typeof value !== 'string') {
    return { valid: false, normalized: '', warning: 'CSS value must be a string' };
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { valid: false, normalized: '', warning: 'CSS value cannot be empty' };
  }

  const decodedForCheck = decodeCssEscapes(trimmed);
  const lowerValue = decodedForCheck.toLowerCase();

  if (lowerValue.includes('expression(')) {
    return { valid: false, normalized: '', warning: 'CSS expression() is deprecated and unsafe' };
  }
  if (lowerValue.includes('javascript:')) {
    return { valid: false, normalized: '', warning: 'javascript: URLs in CSS values are prohibited' };
  }
  if (lowerValue.includes('onload=') || lowerValue.includes('onerror=') || lowerValue.includes('onclick=')) {
    return { valid: false, normalized: '', warning: 'Event handlers in CSS values are prohibited' };
  }

  if (trimmed.length > 2000) {
    return { valid: false, normalized: '', warning: 'CSS value exceeds maximum length (2000 chars)' };
  }

  return {
    valid: true,
    normalized: trimmed,
    warning: undefined
  };
}

/** Validates a transformation plan against the schema.
 *  @param {object} plan - The plan to validate.
 *  @returns {{ valid: boolean, errors: string[] }} */
export function validatePlan(plan) {
  const errors = [];

  if (!isPlainObject(plan)) {
    return { valid: false, errors: ['Plan must be an object'] };
  }

  // Version
  if (plan.version !== PLAN_VERSION) {
    errors.push(`Unsupported plan version: ${plan.version}. Expected ${PLAN_VERSION}`);
  }

  // Intent (required, string)
  if (!plan.intent || typeof plan.intent !== 'string' || plan.intent.trim().length === 0) {
    errors.push('Missing or empty "intent"');
  }

  // Global (optional)
  if (plan.global !== undefined) {
    if (!isPlainObject(plan.global)) {
      errors.push('"global" must be an object');
    } else {
      if (plan.global.colorScheme !== undefined &&
          (typeof plan.global.colorScheme !== 'string' || !ALLOWED_COLOR_SCHEMES.has(plan.global.colorScheme))) {
        errors.push('Invalid colorScheme value');
      }
      if (plan.global.cssVariables !== undefined) {
        if (!isPlainObject(plan.global.cssVariables)) {
          errors.push('"global.cssVariables" must be an object');
        } else {
          for (const [key, value] of Object.entries(plan.global.cssVariables)) {
            if (!CSS_VARIABLE_NAME_REGEX.test(key)) {
              errors.push(
                key.startsWith('--')
                  ? `Invalid CSS custom property name "${key}"`
                  : `CSS variable name must start with "--": ${key}`
              );
            }
            if (typeof value !== 'string') {
              errors.push(`CSS variable value must be string: ${key}`);
            } else {
              const valueResult = validateCssValue(key, value);
              if (!valueResult.valid) {
                errors.push(`Invalid value for CSS variable "${key}": ${valueResult.warning}`);
              }
            }
          }
        }
      }
    }
  }

  // Operations (required array)
  if (!Array.isArray(plan.operations)) {
    errors.push('Missing or invalid "operations" array');
  } else {
    for (let i = 0; i < plan.operations.length; i++) {
      const op = plan.operations[i];
      const prefix = `operations[${i}]`;

      if (!isPlainObject(op)) {
        errors.push(`${prefix}: must be an object`);
        continue;
      }

      // Operation type
      if (!op.op || !Object.values(OPERATION_TYPES).includes(op.op)) {
        errors.push(`${prefix}: invalid or missing "op". Allowed: ${Object.values(OPERATION_TYPES).join(', ')}`);
        continue;
      }

      // Target (required for all operations)
      if (!op.target || typeof op.target !== 'string' || !/^e\d+$/.test(op.target)) {
        errors.push(`${prefix}: "target" must be a blueprint ID (e.g., "e12")`);
      }

      // Per-operation validation
      switch (op.op) {
        case OPERATION_TYPES.STYLE:
          if (!isPlainObject(op.set)) {
            errors.push(`${prefix}: "set" must be an object for style operations`);
          } else if (Object.keys(op.set).length === 0) {
            errors.push(`${prefix}: "set" must contain at least one CSS property`);
          } else {
            for (const prop of Object.keys(op.set)) {
              if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
                errors.push(`${prefix}: disallowed CSS property "${prop}"`);
              }
            }
          }
          break;

        case OPERATION_TYPES.ADD_CLASS:
        case OPERATION_TYPES.REMOVE_CLASS:
          if (!op.class || typeof op.class !== 'string' || op.class.trim().length === 0) {
            errors.push(`${prefix}: "class" must be a non-empty string`);
          } else if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(op.class)) {
            errors.push(`${prefix}: invalid class name "${op.class}"`);
          }
          break;

        case OPERATION_TYPES.SET_ATTR:
          if (!isPlainObject(op.attrs)) {
            errors.push(`${prefix}: "attrs" must be an object`);
          } else if (Object.keys(op.attrs).length === 0) {
            errors.push(`${prefix}: "attrs" must contain at least one attribute`);
          } else {
            for (const [key, value] of Object.entries(op.attrs)) {
              if (!ALLOWED_ATTRIBUTES.has(key)) {
                errors.push(`${prefix}: disallowed attribute "${key}"`);
              }
              if (typeof value !== 'string') {
                errors.push(`${prefix}: attribute values must be strings`);
              }
            }
          }
          break;

        case OPERATION_TYPES.REMOVE_ATTR:
          if (!Array.isArray(op.attrs) || op.attrs.length === 0) {
            errors.push(`${prefix}: "attrs" must be a non-empty array of attribute names`);
          } else {
            for (const key of op.attrs) {
              if (typeof key !== 'string') {
                errors.push(`${prefix}: attribute names must be strings`);
              } else if (!ALLOWED_ATTRIBUTES.has(key)) {
                errors.push(`${prefix}: disallowed attribute "${key}"`);
              }
            }
          }
          break;
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Creates a minimal valid plan (for testing). */
export function createEmptyPlan(intent) {
  return {
    version: PLAN_VERSION,
    intent: intent || 'No transformation',
    global: {},
    operations: [],
  };
}

/** JSON Schema for structured output (Gemini response_format). */
export const PLAN_JSON_SCHEMA = {
  type: 'object',
  properties: {
    version: { type: 'string', const: PLAN_VERSION },
    intent: { type: 'string', minLength: 1 },
    global: {
      type: 'object',
      properties: {
        colorScheme: { type: 'string', enum: ['light', 'dark', 'light dark', 'auto'] },
        cssVariables: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
      },
      additionalProperties: false,
    },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: Object.values(OPERATION_TYPES) },
          target: { type: 'string', pattern: '^e\\d+$' },
          set: {
            type: 'object',
            minProperties: 1,
            additionalProperties: { type: 'string' },
          },
          class: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_-]*$' },
          attrs: {
            anyOf: [
              { type: 'object', additionalProperties: { type: 'string' } }, // setAttr: { name: value }
              { type: 'array', items: { type: 'string' }, minItems: 1 },   // removeAttr: [name, ...]
            ],
          },
        },
        required: ['op', 'target'],
        // Note: per-op property requirements enforced by validatePlan, not JSON Schema
      },
    },
  },
  required: ['version', 'intent', 'operations'],
  additionalProperties: false,
};

/**
 * Converts the canonical schema to a Gemini-compatible schema.
 * Gemini's GenerateContent structured output supports a subset of JSON Schema.
 * Unsupported keywords removed/converted:
 * - const → single-value enum
 * - additionalProperties → removed (not supported)
 * @returns {object} Gemini-compatible schema (new object, canonical unchanged)
 */
export function toGeminiSchema() {
  // Deep clone the canonical schema
  const schema = JSON.parse(JSON.stringify(PLAN_JSON_SCHEMA));

  // Recursively convert unsupported keywords
  function convert(node) {
    if (!node || typeof node !== 'object') return;

    // Convert const to single-value enum
    if ('const' in node) {
      node.enum = [node.const];
      delete node.const;
    }

    // Remove additionalProperties (not supported by Gemini)
    if ('additionalProperties' in node) {
      delete node.additionalProperties;
    }

    // Recurse into nested objects
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') {
        convert(value);
      }
    }
  }

  convert(schema);
  return schema;
}

const UNSUPPORTED_GEMINI_JSON_SCHEMA_CONSTRAINTS = [
  'minProperties',
  'maxProperties',
  'minItems',
  'maxItems',
  'minLength',
  'maxLength',
  'pattern',
];

/**
 * Converts the canonical PLAN_JSON_SCHEMA into a transport schema for Gemini's
 * `generationConfig.responseJsonSchema`.
 *
 * Unlike the legacy `toGeminiSchema()` (OpenAPI 3.0 subset for `responseSchema`),
 * `toGeminiJsonSchema()` preserves `additionalProperties` (including string-value
 * schemas for open-ended maps like `style.set`, `global.cssVariables`, and
 * `setAttr.attrs`) while converting `const` to a single-value `enum` and stripping
 * unsupported counting/regex constraints only from the transport copy.
 *
 * Throws if the resulting schema contains a bare `type: 'object'` node without
 * `properties` or `additionalProperties`.
 *
 * @returns {object} Gemini responseJsonSchema-compatible schema (new object, canonical unchanged)
 */
export function toGeminiJsonSchema() {
  const schema = JSON.parse(JSON.stringify(PLAN_JSON_SCHEMA));

  function convert(node, path) {
    if (!node || typeof node !== 'object') return;

    if (Array.isArray(node)) {
      node.forEach((item, idx) => convert(item, `${path}[${idx}]`));
      return;
    }

    if ('const' in node) {
      node.enum = [node.const];
      delete node.const;
    }

    for (const key of UNSUPPORTED_GEMINI_JSON_SCHEMA_CONSTRAINTS) {
      if (key in node) {
        delete node[key];
      }
    }

    if (node.type === 'object') {
      const hasProperties =
        node.properties &&
        typeof node.properties === 'object' &&
        !Array.isArray(node.properties) &&
        Object.keys(node.properties).length > 0;
      const hasAdditionalProperties = 'additionalProperties' in node;
      if (!hasProperties && !hasAdditionalProperties) {
        throw new Error(`toGeminiJsonSchema(): bare object schema without properties or additionalProperties at ${path}`);
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object') {
        convert(value, `${path}.${key}`);
      }
    }
  }

  convert(schema, 'root');
  return schema;
}

// =============================================================================
// Transformer V2.0 Schema, Validation & Flat Gemini Transport Schema
// (Additive only — V1 contracts above remain strictly unchanged.)
// =============================================================================

export const PLAN_VERSION_V2 = '2.0';

export const V2_OPERATION_TYPES = Object.freeze({
  STYLE: OPERATION_TYPES.STYLE,
  ADD_CLASS: OPERATION_TYPES.ADD_CLASS,
  REMOVE_CLASS: OPERATION_TYPES.REMOVE_CLASS,
  SET_ATTR: OPERATION_TYPES.SET_ATTR,
  REMOVE_ATTR: OPERATION_TYPES.REMOVE_ATTR,
  CREATE_CONTAINER: 'createContainer',
  GROUP: 'group',
});

export const V2_ALLOWED_PLACEMENTS = Object.freeze(['before']);
export const V2_MAX_CONTAINERS = 30;
export const V2_MAX_ADDED_DEPTH = 1;
export const DEFAULT_V2_EXECUTABLE_OPS = Object.freeze([
  V2_OPERATION_TYPES.CREATE_CONTAINER,
  V2_OPERATION_TYPES.GROUP,
]);
export const DEFAULT_V3_MIXED_EXECUTABLE_OPS = Object.freeze([
  V2_OPERATION_TYPES.CREATE_CONTAINER,
  V2_OPERATION_TYPES.GROUP,
  V2_OPERATION_TYPES.STYLE,
  V2_OPERATION_TYPES.ADD_CLASS,
  V2_OPERATION_TYPES.REMOVE_CLASS,
  V2_OPERATION_TYPES.SET_ATTR,
  V2_OPERATION_TYPES.REMOVE_ATTR,
]);

export const OP_ID_REGEX = /^op\d+$/;
export const CONTAINER_ID_REGEX = /^c\d+$/;
export const INSPECTOR_ID_REGEX = /^e\d+$/;
export const V2_TARGET_ID_REGEX = /^(?:e|c)\d+$/;

export const V2_CONTAINER_ALLOWED_ATTRS = Object.freeze([
  'data-component',
  'aria-label',
  'role',
  'dir',
  'lang',
]);
const V2_CONTAINER_ALLOWED_ATTR_SET = new Set(V2_CONTAINER_ALLOWED_ATTRS);
const V2_CONTAINER_PROTECTED_REMOVE_ATTRS = new Set([
  'data-component',
  'role',
  'aria-label',
]);

const V2_DEFERRED_OPS = new Set(['move', 'reorder', 'unwrap', 'removeContainer']);
const V2_CLASS_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const V2_TOP_LEVEL_KEYS = new Set(['version', 'intent', 'global', 'operations']);
const V2_GLOBAL_KEYS = new Set(['colorScheme', 'cssVariables']);
const V2_ALLOWED_OP_SET = new Set(Object.values(V2_OPERATION_TYPES));
const V2_HAS_OWN = Object.prototype.hasOwnProperty;

const V2_OP_ALLOWED_KEYS = Object.freeze({
  createContainer: new Set([
    'operationId', 'op', 'containerId', 'tag', 'anchor', 'placement',
    'role', 'style', 'attrs', 'dependsOn',
  ]),
  group: new Set([
    'operationId', 'op', 'containerId', 'tag', 'targets', 'anchor', 'placement',
    'role', 'style', 'attrs', 'dependsOn',
  ]),
  style: new Set(['operationId', 'op', 'targetId', 'set', 'dependsOn']),
  addClass: new Set(['operationId', 'op', 'targetId', 'class', 'dependsOn']),
  removeClass: new Set(['operationId', 'op', 'targetId', 'class', 'dependsOn']),
  setAttr: new Set(['operationId', 'op', 'targetId', 'attrs', 'dependsOn']),
  removeAttr: new Set(['operationId', 'op', 'targetId', 'attrs', 'dependsOn']),
});

function isStrictPlainObjectV2(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateStyleMapV2(styleObj, path, pushError, operationId) {
  if (!isStrictPlainObjectV2(styleObj)) {
    pushError('INVALID_STYLE_MAP', `${path}: must be a plain object`, path, operationId);
    return;
  }
  const entries = Object.entries(styleObj);
  if (entries.length === 0) {
    pushError('EMPTY_STYLE_MAP', `${path}: must contain at least one CSS property`, path, operationId);
    return;
  }
  for (const [prop, value] of entries) {
    if (!ALLOWED_STYLE_PROPERTIES.has(prop)) {
      pushError('DISALLOWED_CSS_PROPERTY', `${path}.${prop}: disallowed CSS property "${prop}"`, `${path}.${prop}`, operationId);
      continue;
    }
    const check = validateCssValue(prop, value);
    if (!check.valid) {
      pushError('INVALID_CSS_VALUE', `${path}.${prop}: ${check.warning}`, `${path}.${prop}`, operationId);
    }
  }
}

function validateContainerAttrsV2(attrsObj, path, pushError, operationId) {
  if (!isStrictPlainObjectV2(attrsObj)) {
    pushError('INVALID_CONTAINER_ATTRS', `${path}: must be a plain object`, path, operationId);
    return;
  }
  for (const [key, value] of Object.entries(attrsObj)) {
    if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(key)) {
      pushError(
        'DISALLOWED_CONTAINER_ATTR',
        key === 'class'
          ? `${path}.class: modify container classes via addClass/removeClass, not setAttr/attrs`
          : `${path}.${key}: disallowed container attribute "${key}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(', ')}`,
        `${path}.${key}`,
        operationId
      );
      continue;
    }
    if (typeof value !== 'string') {
      pushError('INVALID_ATTR_VALUE', `${path}.${key}: attribute value must be a string`, `${path}.${key}`, operationId);
      continue;
    }
    if (key === 'role') {
      const roleCheck = validateContainerRole(value);
      if (!roleCheck.valid) {
        pushError('DISALLOWED_CONTAINER_ROLE', `${path}.role: ${roleCheck.error}`, `${path}.role`, operationId);
      }
    } else if (key === 'aria-label' && value.trim().length === 0) {
      pushError('INVALID_ATTR_VALUE', `${path}.aria-label: must be a non-empty string`, `${path}.aria-label`, operationId);
    }
  }
}

function validateDependsOnV2(dependsOn, path, pushError, operationId) {
  if (dependsOn === undefined) return;
  if (!Array.isArray(dependsOn)) {
    pushError('INVALID_DEPENDS_ON', `${path}: "dependsOn" must be an array of operation IDs (^op\\d+$)`, path, operationId);
    return;
  }
  const seen = new Set();
  for (let i = 0; i < dependsOn.length; i++) {
    const dep = dependsOn[i];
    if (typeof dep !== 'string' || !OP_ID_REGEX.test(dep)) {
      pushError(
        'INVALID_DEPENDENCY_REF',
        `${path}[${i}]: dependency "${String(dep)}" must match /^op\\d+$/`,
        `${path}[${i}]`,
        operationId
      );
      continue;
    }
    if (seen.has(dep)) {
      pushError(
        'DUPLICATE_DEPENDENCY_REF',
        `${path}[${i}]: duplicate dependency "${dep}"`,
        `${path}[${i}]`,
        operationId
      );
      continue;
    }
    seen.add(dep);
  }
}

/**
 * Single-read, immutable data-property snapshot helper for untrusted V2 objects/arrays.
 * Reads property descriptors without invoking getters; rejects accessor-backed fields,
 * sparse arrays, circular references, and excessive nesting.
 *
 * @param {unknown} value
 * @param {string} path
 * @param {Function} pushError
 * @param {WeakSet<object>} [seen]
 * @param {number} [depth]
 * @returns {{ ok: boolean, value: any }}
 */
export function snapshotDataValueV2(value, path, pushError, seen = new WeakSet(), depth = 0) {
  if (depth > 8) {
    pushError('INPUT_MAX_DEPTH_EXCEEDED', `${path}: exceeds maximum nesting depth`, path);
    return { ok: false, value: null };
  }

  if (value === null || value === undefined || typeof value !== 'object') {
    return { ok: true, value };
  }

  if (seen.has(value)) {
    pushError('CIRCULAR_INPUT_REFERENCE', `${path}: circular reference detected`, path);
    return { ok: false, value: null };
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const lenDesc = Object.getOwnPropertyDescriptor(value, 'length');
      const len = lenDesc && 'value' in lenDesc ? lenDesc.value : value.length;
      const out = new Array(len);
      let ok = true;
      for (let i = 0; i < len; i++) {
        const desc = Object.getOwnPropertyDescriptor(value, String(i));
        if (!desc) {
          pushError('SPARSE_ARRAY_NOT_ALLOWED', `${path}[${i}]: sparse array holes are not allowed`, `${path}[${i}]`);
          ok = false;
          continue;
        }
        if (desc.get || desc.set) {
          pushError('ACCESSOR_PROPERTY_NOT_ALLOWED', `${path}[${i}]: accessor-backed array elements are not allowed`, `${path}[${i}]`);
          ok = false;
          continue;
        }
        const elem = snapshotDataValueV2(desc.value, `${path}[${i}]`, pushError, seen, depth + 1);
        if (!elem.ok) ok = false;
        out[i] = elem.value;
      }
      return { ok, value: Object.freeze(out) };
    }

    if (!isStrictPlainObjectV2(value)) {
      pushError('INVALID_INPUT_OBJECT', `${path}: must be a plain object`, path);
      return { ok: false, value: null };
    }

    const keys = Object.keys(value);
    const out = {};
    let ok = true;
    for (const key of keys) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc) continue;
      if (desc.get || desc.set) {
        pushError(
          'ACCESSOR_PROPERTY_NOT_ALLOWED',
          `${path}.${key}: accessor-backed properties (getters/setters) are not allowed`,
          `${path}.${key}`
        );
        ok = false;
        continue;
      }
      const prop = snapshotDataValueV2(desc.value, `${path}.${key}`, pushError, seen, depth + 1);
      if (!prop.ok) ok = false;
      out[key] = prop.value;
    }
    return { ok, value: Object.freeze(out) };
  } finally {
    seen.delete(value);
  }
}

/**
 * Validate a Transformer V2.0 plan from a single immutable data-property snapshot
 * and return both diagnostics and the frozen snapshot for downstream graph/virtual-tree
 * stages so caller objects are never reread.
 *
 * @param {unknown} plan
 * @returns {{ valid: boolean, errors: string[], errorDetails: Array<{ code: string, message: string, path: string, operationId?: string }>, snapshot: Object|null }}
 */
export function validateAndSnapshotPlanV2(plan) {
  const errorDetails = [];
  const pushError = (code, message, path, operationId = undefined) => {
    const detail = operationId !== undefined ? { code, message, path, operationId } : { code, message, path };
    errorDetails.push(detail);
  };

  try {
    if (!isStrictPlainObjectV2(plan)) {
      pushError('INVALID_PLAN', 'Plan must be a plain object', 'plan');
      return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails, snapshot: null };
    }
    const snap = snapshotDataValueV2(plan, 'plan', pushError);
    if (!snap.ok) {
      return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails, snapshot: null };
    }
    const result = validatePlanV2Inner(snap.value, errorDetails, pushError);
    return { ...result, snapshot: result.valid ? snap.value : null };
  } catch (err) {
    pushError(
      'PLAN_READ_ERROR',
      `Failed to read plan safely: ${err instanceof Error ? err.message : String(err)}`,
      'plan'
    );
    return {
      valid: false,
      errors: errorDetails.map((d) => d.message),
      errorDetails,
      snapshot: null,
    };
  }
}

/**
 * Strictly validate a Transformer V2.0 transformation plan (V2.1 structural scope).
 * Completely separate from V1 validatePlan(); never alters V1 behavior.
 *
 * @param {unknown} plan
 * @returns {{ valid: boolean, errors: string[], errorDetails: Array<{ code: string, message: string, path: string, operationId?: string }> }}
 */
export function validatePlanV2(plan) {
  const { valid, errors, errorDetails } = validateAndSnapshotPlanV2(plan);
  return { valid, errors, errorDetails };
}

function validatePlanV2Inner(plan, errorDetails, pushError) {
  if (!isStrictPlainObjectV2(plan)) {
    pushError('INVALID_PLAN', 'Plan must be a plain object', 'plan');
    return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails };
  }

  for (const key of Object.keys(plan)) {
    if (!V2_TOP_LEVEL_KEYS.has(key)) {
      pushError('UNEXPECTED_FIELD', `Unexpected top-level field "${key}"`, key);
    }
  }

  if (plan.version !== PLAN_VERSION_V2) {
    pushError(
      'UNSUPPORTED_PLAN_VERSION',
      `Unsupported plan version: ${String(plan.version)}. Expected ${PLAN_VERSION_V2}`,
      'version'
    );
  }

  if (!plan.intent || typeof plan.intent !== 'string' || plan.intent.trim().length === 0) {
    pushError('INVALID_INTENT', 'Missing or empty "intent"', 'intent');
  }

  if (V2_HAS_OWN.call(plan, 'global') && plan.global !== undefined) {
    if (!isStrictPlainObjectV2(plan.global)) {
      pushError('INVALID_GLOBAL', '"global" must be a plain object', 'global');
    } else {
      for (const key of Object.keys(plan.global)) {
        if (!V2_GLOBAL_KEYS.has(key)) {
          pushError('UNEXPECTED_FIELD', `Unexpected global field "${key}"`, `global.${key}`);
        }
      }
      if (
        V2_HAS_OWN.call(plan.global, 'colorScheme') &&
        plan.global.colorScheme !== undefined &&
        (typeof plan.global.colorScheme !== 'string' || !ALLOWED_COLOR_SCHEMES.has(plan.global.colorScheme))
      ) {
        pushError('INVALID_COLOR_SCHEME', 'Invalid colorScheme value', 'global.colorScheme');
      }
      if (V2_HAS_OWN.call(plan.global, 'cssVariables') && plan.global.cssVariables !== undefined) {
        if (!isStrictPlainObjectV2(plan.global.cssVariables)) {
          pushError('INVALID_GLOBAL_CSS_VARS', '"global.cssVariables" must be a plain object', 'global.cssVariables');
        } else {
          for (const [key, value] of Object.entries(plan.global.cssVariables)) {
            if (!CSS_VARIABLE_NAME_REGEX.test(key)) {
              pushError(
                'INVALID_CSS_VAR_NAME',
                key.startsWith('--')
                  ? `Invalid CSS custom property name "${key}"`
                  : `CSS variable name must start with "--": ${key}`,
                `global.cssVariables.${key}`
              );
            }
            if (typeof value !== 'string') {
              pushError('INVALID_CSS_VAR_VALUE', `CSS variable value must be string: ${key}`, `global.cssVariables.${key}`);
            } else {
              const valueResult = validateCssValue(key, value);
              if (!valueResult.valid) {
                pushError(
                  'INVALID_CSS_VAR_VALUE',
                  `Invalid value for CSS variable "${key}": ${valueResult.warning}`,
                  `global.cssVariables.${key}`
                );
              }
            }
          }
        }
      }
    }
  }

  if (!Array.isArray(plan.operations)) {
    pushError('INVALID_OPERATIONS', 'Missing or invalid "operations" array', 'operations');
    return { valid: false, errors: errorDetails.map((d) => d.message), errorDetails };
  }

  let declaredContainerCount = 0;

  for (let i = 0; i < plan.operations.length; i++) {
    const op = plan.operations[i];
    const prefix = `operations[${i}]`;

    if (!isStrictPlainObjectV2(op)) {
      pushError('INVALID_OPERATION', `${prefix}: must be a plain object`, prefix);
      continue;
    }

    const rawOpId = V2_HAS_OWN.call(op, 'operationId') ? op.operationId : undefined;
    const validOpId = typeof rawOpId === 'string' && OP_ID_REGEX.test(rawOpId);
    const opIdForDiag = validOpId ? rawOpId : undefined;
    if (!validOpId) {
      pushError(
        'INVALID_OPERATION_ID',
        `${prefix}.operationId: must match /^op\\d+$/`,
        `${prefix}.operationId`
      );
    }

    const opType = V2_HAS_OWN.call(op, 'op') ? op.op : undefined;
    if (typeof opType !== 'string' || !V2_ALLOWED_OP_SET.has(opType)) {
      if (typeof opType === 'string' && V2_DEFERRED_OPS.has(opType)) {
        pushError(
          'UNSUPPORTED_OPERATION',
          `${prefix}.op: operation "${opType}" is deferred and not supported in V2.1`,
          `${prefix}.op`,
          opIdForDiag
        );
      } else {
        pushError(
          'INVALID_OPERATION_TYPE',
          `${prefix}.op: invalid or missing "op". Allowed: ${Object.values(V2_OPERATION_TYPES).join(', ')}`,
          `${prefix}.op`,
          opIdForDiag
        );
      }
      continue;
    }

    const allowedKeys = V2_OP_ALLOWED_KEYS[opType];
    for (const key of Object.keys(op)) {
      if (!allowedKeys.has(key)) {
        pushError(
          'UNEXPECTED_FIELD',
          `${prefix}.${key}: unexpected field "${key}" for "${opType}"`,
          `${prefix}.${key}`,
          opIdForDiag
        );
      }
    }

    if (V2_HAS_OWN.call(op, 'dependsOn')) {
      validateDependsOnV2(op.dependsOn, `${prefix}.dependsOn`, pushError, opIdForDiag);
    }

    switch (opType) {
      case V2_OPERATION_TYPES.CREATE_CONTAINER:
      case V2_OPERATION_TYPES.GROUP: {
        declaredContainerCount++;
        if (typeof op.containerId !== 'string' || !CONTAINER_ID_REGEX.test(op.containerId)) {
          pushError(
            'INVALID_CONTAINER_ID',
            `${prefix}.containerId: must match /^c\\d+$/`,
            `${prefix}.containerId`,
            opIdForDiag
          );
        }

        const tagCheck = validateContainerTag(V2_HAS_OWN.call(op, 'tag') ? op.tag : undefined);
        if (!tagCheck.valid) {
          pushError('DISALLOWED_CONTAINER_TAG', `${prefix}.tag: ${tagCheck.error}`, `${prefix}.tag`, opIdForDiag);
        }

        let topRoleNormalized = null;
        let hasTopRole = false;
        if (V2_HAS_OWN.call(op, 'role') && op.role !== undefined) {
          hasTopRole = true;
          const roleCheck = validateContainerRole(op.role);
          if (!roleCheck.valid) {
            pushError('DISALLOWED_CONTAINER_ROLE', `${prefix}.role: ${roleCheck.error}`, `${prefix}.role`, opIdForDiag);
          } else {
            topRoleNormalized = roleCheck.normalized;
          }
        }

        if (typeof op.anchor !== 'string' || !V2_TARGET_ID_REGEX.test(op.anchor)) {
          pushError(
            'INVALID_ANCHOR',
            `${prefix}.anchor: must match /^(?:e|c)\\d+$/`,
            `${prefix}.anchor`,
            opIdForDiag
          );
        }

        if (op.placement !== 'before') {
          pushError(
            'UNSUPPORTED_PLACEMENT',
            `${prefix}.placement: must be "before" in V2.1`,
            `${prefix}.placement`,
            opIdForDiag
          );
        }

        if (V2_HAS_OWN.call(op, 'style') && op.style !== undefined) {
          validateStyleMapV2(op.style, `${prefix}.style`, pushError, opIdForDiag);
        }

        if (V2_HAS_OWN.call(op, 'attrs') && op.attrs !== undefined) {
          validateContainerAttrsV2(op.attrs, `${prefix}.attrs`, pushError, opIdForDiag);
          if (
            hasTopRole &&
            isStrictPlainObjectV2(op.attrs) &&
            V2_HAS_OWN.call(op.attrs, 'role') &&
            op.attrs.role !== undefined
          ) {
            const attrRoleCheck = validateContainerRole(op.attrs.role);
            if (topRoleNormalized !== null && attrRoleCheck.valid && topRoleNormalized !== attrRoleCheck.normalized) {
              pushError(
                'CONFLICTING_CONTAINER_ROLE',
                `${prefix}: conflicting container role declarations between role ("${topRoleNormalized}") and attrs.role ("${attrRoleCheck.normalized}")`,
                `${prefix}.attrs.role`,
                opIdForDiag
              );
            }
          }
        }

        if (opType === V2_OPERATION_TYPES.GROUP) {
          if (!Array.isArray(op.targets) || op.targets.length === 0) {
            pushError(
              'INVALID_GROUP_TARGETS',
              `${prefix}.targets: must be a non-empty array of Inspector IDs (^e\\d+$)`,
              `${prefix}.targets`,
              opIdForDiag
            );
          } else {
            const seenTargets = new Set();
            for (let j = 0; j < op.targets.length; j++) {
              const tid = op.targets[j];
              if (typeof tid !== 'string' || !INSPECTOR_ID_REGEX.test(tid)) {
                const isContainerRef = typeof tid === 'string' && CONTAINER_ID_REGEX.test(tid);
                pushError(
                  isContainerRef ? 'NESTED_GROUPING_NOT_ALLOWED' : 'INVALID_GROUP_TARGET',
                  isContainerRef
                    ? `${prefix}.targets[${j}]: nested grouping of container "${tid}" is not allowed in V2.1`
                    : `${prefix}.targets[${j}]: target "${String(tid)}" must match /^e\\d+$/`,
                  `${prefix}.targets[${j}]`,
                  opIdForDiag
                );
                continue;
              }
              if (seenTargets.has(tid)) {
                pushError(
                  'DUPLICATE_GROUP_TARGET',
                  `${prefix}.targets[${j}]: duplicate target "${tid}"`,
                  `${prefix}.targets[${j}]`,
                  opIdForDiag
                );
                continue;
              }
              seenTargets.add(tid);
            }

            if (typeof op.anchor === 'string' && op.anchor !== op.targets[0]) {
              pushError(
                'INVALID_GROUP_ANCHOR',
                `${prefix}.anchor: group.anchor ("${op.anchor}") must equal group.targets[0] ("${String(op.targets[0])}")`,
                `${prefix}.anchor`,
                opIdForDiag
              );
            }
          }
        }
        break;
      }

      case V2_OPERATION_TYPES.STYLE: {
        if (typeof op.targetId !== 'string' || !V2_TARGET_ID_REGEX.test(op.targetId)) {
          pushError('INVALID_TARGET_ID', `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
        }
        validateStyleMapV2(op.set, `${prefix}.set`, pushError, opIdForDiag);
        break;
      }

      case V2_OPERATION_TYPES.ADD_CLASS:
      case V2_OPERATION_TYPES.REMOVE_CLASS: {
        if (typeof op.targetId !== 'string' || !V2_TARGET_ID_REGEX.test(op.targetId)) {
          pushError('INVALID_TARGET_ID', `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
        }
        if (typeof op.class !== 'string' || op.class.trim().length === 0 || !V2_CLASS_NAME_REGEX.test(op.class)) {
          pushError('INVALID_CLASS_NAME', `${prefix}.class: invalid class name "${String(op.class)}"`, `${prefix}.class`, opIdForDiag);
        }
        break;
      }

      case V2_OPERATION_TYPES.SET_ATTR: {
        const isContainerTarget = typeof op.targetId === 'string' && CONTAINER_ID_REGEX.test(op.targetId);
        if (typeof op.targetId !== 'string' || !V2_TARGET_ID_REGEX.test(op.targetId)) {
          pushError('INVALID_TARGET_ID', `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
        }
        if (!isStrictPlainObjectV2(op.attrs)) {
          pushError('INVALID_ATTRS', `${prefix}.attrs: must be a plain object`, `${prefix}.attrs`, opIdForDiag);
        } else if (Object.keys(op.attrs).length === 0) {
          pushError('EMPTY_ATTRS', `${prefix}.attrs: must contain at least one attribute`, `${prefix}.attrs`, opIdForDiag);
        } else if (isContainerTarget) {
          // Dedicated Transformer-owned container validation (prevents bypassing createContainer.attrs rules).
          validateContainerAttrsV2(op.attrs, `${prefix}.attrs`, pushError, opIdForDiag);
        } else {
          for (const [key, value] of Object.entries(op.attrs)) {
            if (!ALLOWED_ATTRIBUTES.has(key)) {
              pushError('DISALLOWED_ATTRIBUTE', `${prefix}.attrs.${key}: disallowed attribute "${key}"`, `${prefix}.attrs.${key}`, opIdForDiag);
            }
            if (typeof value !== 'string') {
              pushError('INVALID_ATTR_VALUE', `${prefix}.attrs.${key}: attribute values must be strings`, `${prefix}.attrs.${key}`, opIdForDiag);
            }
          }
        }
        break;
      }

      case V2_OPERATION_TYPES.REMOVE_ATTR: {
        const isContainerTarget = typeof op.targetId === 'string' && CONTAINER_ID_REGEX.test(op.targetId);
        if (typeof op.targetId !== 'string' || !V2_TARGET_ID_REGEX.test(op.targetId)) {
          pushError('INVALID_TARGET_ID', `${prefix}.targetId: must match /^(?:e|c)\\d+$/`, `${prefix}.targetId`, opIdForDiag);
        }
        if (!Array.isArray(op.attrs) || op.attrs.length === 0) {
          pushError('INVALID_ATTRS', `${prefix}.attrs: must be a non-empty array of attribute names`, `${prefix}.attrs`, opIdForDiag);
        } else {
          for (let j = 0; j < op.attrs.length; j++) {
            const key = op.attrs[j];
            if (typeof key !== 'string') {
              pushError('INVALID_ATTR_NAME', `${prefix}.attrs[${j}]: attribute names must be strings`, `${prefix}.attrs[${j}]`, opIdForDiag);
            } else if (isContainerTarget) {
              // Fail closed on container targets: data-component, role, and aria-label cannot be removed,
              // and attributes outside V2_CONTAINER_ALLOWED_ATTRS are rejected.
              if (V2_CONTAINER_PROTECTED_REMOVE_ATTRS.has(key)) {
                pushError(
                  'PROTECTED_CONTAINER_ATTR',
                  `${prefix}.attrs[${j}]: removing protected container attribute "${key}" is not allowed`,
                  `${prefix}.attrs[${j}]`,
                  opIdForDiag
                );
              } else if (!V2_CONTAINER_ALLOWED_ATTR_SET.has(key)) {
                pushError(
                  'DISALLOWED_CONTAINER_ATTR',
                  `${prefix}.attrs[${j}]: disallowed container attribute "${key}". Allowed: ${V2_CONTAINER_ALLOWED_ATTRS.join(', ')}`,
                  `${prefix}.attrs[${j}]`,
                  opIdForDiag
                );
              }
            } else if (!ALLOWED_ATTRIBUTES.has(key)) {
              pushError('DISALLOWED_ATTRIBUTE', `${prefix}.attrs[${j}]: disallowed attribute "${key}"`, `${prefix}.attrs[${j}]`, opIdForDiag);
            }
          }
        }
        break;
      }
    }
  }

  if (declaredContainerCount > V2_MAX_CONTAINERS) {
    pushError(
      'MAX_CONTAINERS_EXCEEDED',
      `Plan declares ${declaredContainerCount} containers, exceeding MAX_CONTAINERS (${V2_MAX_CONTAINERS})`,
      'operations'
    );
  }

  return {
    valid: errorDetails.length === 0,
    errors: errorDetails.map((d) => d.message),
    errorDetails,
  };
}

/**
 * Version-dispatching validator preserving strict separation between V1 (1.0) and V2 (2.0).
 * @param {unknown} plan
 */
export function validatePlanByVersion(plan) {
  let version;
  try {
    if (!isStrictPlainObjectV2(plan)) {
      return { valid: false, errors: ['Plan must be an object'] };
    }
    const versionDesc = Object.getOwnPropertyDescriptor(plan, 'version');
    if (versionDesc && (versionDesc.get || versionDesc.set)) {
      return { valid: false, errors: ['plan.version: accessor-backed properties (getters/setters) are not allowed'] };
    }
    version = versionDesc ? versionDesc.value : undefined;
  } catch (err) {
    return {
      valid: false,
      errors: [`Failed to read plan safely: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  if (version === PLAN_VERSION) {
    return validatePlan(plan);
  }
  if (version === PLAN_VERSION_V2) {
    return validatePlanV2(plan);
  }
  return {
    valid: false,
    errors: [`Unsupported plan version: ${String(version)}. Expected ${PLAN_VERSION} or ${PLAN_VERSION_V2}`],
  };
}

/**
 * Flat canonical JSON Schema for Transformer V2.0 (V2.1 structural scope).
 * Keeps each operation variant explicit at operations.items.anyOf with zero recursion.
 * Strict semantic checks (anchor === targets[0], ID uniqueness, DAG cycles, allowlists)
 * remain enforced by validatePlanV2() and structural-graph.js.
 */
export const PLAN_V2_JSON_SCHEMA = {
  type: 'object',
  properties: {
    version: { type: 'string', const: PLAN_VERSION_V2 },
    intent: { type: 'string', minLength: 1 },
    global: {
      type: 'object',
      properties: {
        colorScheme: { type: 'string', enum: ['light', 'dark', 'light dark', 'auto'] },
        cssVariables: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
      },
      additionalProperties: false,
    },
    operations: {
      type: 'array',
      items: {
        anyOf: [
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.CREATE_CONTAINER },
              containerId: { type: 'string', pattern: '^c\\d+$' },
              tag: { type: 'string', enum: [...ALLOWED_CONTAINER_TAGS] },
              anchor: { type: 'string', pattern: '^(?:e|c)\\d+$' },
              placement: { type: 'string', enum: [...V2_ALLOWED_PLACEMENTS] },
              role: { type: 'string', enum: [...ALLOWED_CONTAINER_ROLES] },
              style: { type: 'object', minProperties: 1, additionalProperties: { type: 'string' } },
              attrs: { type: 'object', additionalProperties: { type: 'string' } },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'containerId', 'tag', 'anchor', 'placement'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.GROUP },
              containerId: { type: 'string', pattern: '^c\\d+$' },
              tag: { type: 'string', enum: [...ALLOWED_CONTAINER_TAGS] },
              targets: { type: 'array', minItems: 1, items: { type: 'string', pattern: '^e\\d+$' } },
              anchor: { type: 'string', pattern: '^e\\d+$' },
              placement: { type: 'string', enum: [...V2_ALLOWED_PLACEMENTS] },
              role: { type: 'string', enum: [...ALLOWED_CONTAINER_ROLES] },
              style: { type: 'object', minProperties: 1, additionalProperties: { type: 'string' } },
              attrs: { type: 'object', additionalProperties: { type: 'string' } },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'containerId', 'tag', 'targets', 'anchor', 'placement'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.STYLE },
              targetId: { type: 'string', pattern: '^(?:e|c)\\d+$' },
              set: { type: 'object', minProperties: 1, additionalProperties: { type: 'string' } },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'targetId', 'set'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.ADD_CLASS },
              targetId: { type: 'string', pattern: '^(?:e|c)\\d+$' },
              class: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_-]*$' },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'targetId', 'class'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.REMOVE_CLASS },
              targetId: { type: 'string', pattern: '^(?:e|c)\\d+$' },
              class: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_-]*$' },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'targetId', 'class'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.SET_ATTR },
              targetId: { type: 'string', pattern: '^(?:e|c)\\d+$' },
              attrs: { type: 'object', minProperties: 1, additionalProperties: { type: 'string' } },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'targetId', 'attrs'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              operationId: { type: 'string', pattern: '^op\\d+$' },
              op: { type: 'string', const: V2_OPERATION_TYPES.REMOVE_ATTR },
              targetId: { type: 'string', pattern: '^(?:e|c)\\d+$' },
              attrs: { type: 'array', minItems: 1, items: { type: 'string' } },
              dependsOn: { type: 'array', items: { type: 'string', pattern: '^op\\d+$' } },
            },
            required: ['operationId', 'op', 'targetId', 'attrs'],
            additionalProperties: false,
          },
        ],
      },
    },
  },
  required: ['version', 'intent', 'operations'],
  additionalProperties: false,
};

/**
 * Converts PLAN_V2_JSON_SCHEMA into a Gemini responseJsonSchema-compatible transport schema.
 * Keeps operation variants explicit, strips unsupported counting/regex constraints,
 * converts const to single-value enum, preserves additionalProperties on maps,
 * optionally filters operation variants to `allowedOps` (e.g. `['createContainer', 'group']`),
 * and does not mutate PLAN_V2_JSON_SCHEMA or affect V1 schemas.
 *
 * @param {Object} [options={}]
 * @param {string[]} [options.allowedOps] - Optional non-empty list of allowed V2 operation names.
 * @param {boolean} [options.includeGlobal=true] - Set false to omit deferred `global` block.
 * @returns {object}
 */
export function toGeminiJsonSchemaV2(options = {}) {
  if (!isStrictPlainObjectV2(options)) {
    throw new Error('toGeminiJsonSchemaV2(): options must be a plain object when provided');
  }

  let allowedSet = null;
  if (Object.prototype.hasOwnProperty.call(options, 'allowedOps') && options.allowedOps !== undefined) {
    if (!Array.isArray(options.allowedOps) || options.allowedOps.length === 0) {
      throw new Error('toGeminiJsonSchemaV2(): allowedOps must be a non-empty array of V2 operation names');
    }
    allowedSet = new Set();
    for (let i = 0; i < options.allowedOps.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(options.allowedOps, i)) {
        throw new Error('toGeminiJsonSchemaV2(): allowedOps must not be a sparse array');
      }
      const opName = options.allowedOps[i];
      if (typeof opName !== 'string' || !V2_ALLOWED_OP_SET.has(opName)) {
        throw new Error(`toGeminiJsonSchemaV2(): invalid V2 operation name "${String(opName)}" in allowedOps`);
      }
      if (allowedSet.has(opName)) {
        throw new Error(`toGeminiJsonSchemaV2(): duplicate V2 operation name "${opName}" in allowedOps`);
      }
      allowedSet.add(opName);
    }
  }

  let includeGlobal = true;
  if (Object.prototype.hasOwnProperty.call(options, 'includeGlobal') && options.includeGlobal !== undefined) {
    if (typeof options.includeGlobal !== 'boolean') {
      throw new Error('toGeminiJsonSchemaV2(): includeGlobal must be a boolean when provided');
    }
    includeGlobal = options.includeGlobal;
  }

  const schema = JSON.parse(JSON.stringify(PLAN_V2_JSON_SCHEMA));

  if (!includeGlobal && schema.properties && 'global' in schema.properties) {
    delete schema.properties.global;
  }

  if (allowedSet) {
    const variants = schema.properties?.operations?.items?.anyOf;
    if (!Array.isArray(variants)) {
      throw new Error('toGeminiJsonSchemaV2(): missing operations.items.anyOf in PLAN_V2_JSON_SCHEMA');
    }
    const filtered = variants.filter((variant) => {
      const opConst = variant?.properties?.op?.const;
      return typeof opConst === 'string' && allowedSet.has(opConst);
    });
    if (filtered.length !== allowedSet.size) {
      throw new Error('toGeminiJsonSchemaV2(): could not match all requested allowedOps in PLAN_V2_JSON_SCHEMA');
    }
    schema.properties.operations.items.anyOf = filtered;
  }

  function convert(node, path) {
    if (!node || typeof node !== 'object') return;

    if (Array.isArray(node)) {
      node.forEach((item, idx) => convert(item, `${path}[${idx}]`));
      return;
    }

    if ('const' in node) {
      node.enum = [node.const];
      delete node.const;
    }

    for (const key of UNSUPPORTED_GEMINI_JSON_SCHEMA_CONSTRAINTS) {
      if (key in node) {
        delete node[key];
      }
    }

    if (node.type === 'object') {
      const hasProperties =
        node.properties &&
        typeof node.properties === 'object' &&
        !Array.isArray(node.properties) &&
        Object.keys(node.properties).length > 0;
      const hasAdditionalProperties = 'additionalProperties' in node;
      if (!hasProperties && !hasAdditionalProperties) {
        throw new Error(`toGeminiJsonSchemaV2(): bare object schema without properties or additionalProperties at ${path}`);
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object') {
        convert(value, `${path}.${key}`);
      }
    }
  }

  convert(schema, 'root');
  return schema;
}