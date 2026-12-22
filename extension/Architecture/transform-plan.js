// src/architecture/transform-plan.js
//
// Transformation Plan Schema v1.0
// Declarative operations only — no executable code, no arbitrary CSS injection.
// All element references use blueprint IDs (e1, e2, ...) resolved via registry.
//
// This module defines the contract between the AI planner and Transformer's
// execution pipeline. The schema is versioned and must be validated before
// any operations are applied.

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
  'boxShadow', 'outline', 'outlineWidth', 'outlineStyle', 'outlineColor',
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
 * Decode CSS hexadecimal escapes in a string.
 * CSS escapes: \XXXXX (1-6 hex digits, optional whitespace terminator) or \<char>.
 * The whitespace terminator is consumed but NOT part of the decoded output (per CSS spec).
 * This is a minimal decoder for security pattern detection, not a full CSS parser.
 * @param {string} str - Input string potentially containing CSS escapes
 * @returns {string} String with CSS hex escapes decoded
 */
export function decodeCssEscapes(str) {
  return str.replace(/\\([0-9a-fA-F]{1,6})\s?/g, (match, hex) => {
    const codePoint = parseInt(hex, 16);
    if (codePoint > 0x10FFFF || (codePoint >= 0xD800 && codePoint <= 0xDFFF)) {
      return match;
    }
    return String.fromCodePoint(codePoint);
  }).replace(/\\([^0-9a-fA-F])/g, (match, char) => {
    return char;
  });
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
          set: { type: 'object', minProperties: 1 },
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