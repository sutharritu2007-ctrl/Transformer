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

  // CSS Custom Properties (variables) - applied via style.setProperty
  // These are handled specially in the engine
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

/** Validates a transformation plan against the schema.
 *  @param {object} plan - The plan to validate.
 *  @returns {{ valid: boolean, errors: string[] }} */
export function validatePlan(plan) {
  const errors = [];

  if (!plan || typeof plan !== 'object') {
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
    if (typeof plan.global !== 'object' || plan.global === null) {
      errors.push('"global" must be an object');
    } else {
      if (plan.global.colorScheme !== undefined &&
          !['light', 'dark', 'light dark', 'auto'].includes(plan.global.colorScheme)) {
        errors.push('Invalid colorScheme value');
      }
      if (plan.global.cssVariables !== undefined) {
        if (typeof plan.global.cssVariables !== 'object' || plan.global.cssVariables === null) {
          errors.push('"global.cssVariables" must be an object');
        } else {
          for (const [key, value] of Object.entries(plan.global.cssVariables)) {
            if (!key.startsWith('--')) {
              errors.push(`CSS variable name must start with "--": ${key}`);
            }
            if (typeof value !== 'string') {
              errors.push(`CSS variable value must be string: ${key}`);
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

      if (!op || typeof op !== 'object') {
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
          if (!op.set || typeof op.set !== 'object') {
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
          if (!op.attrs || typeof op.attrs !== 'object') {
            errors.push(`${prefix}: "attrs" must be an object`);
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
              if (!ALLOWED_ATTRIBUTES.has(key)) {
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
          attrs: { type: 'object' }, // for setAttr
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