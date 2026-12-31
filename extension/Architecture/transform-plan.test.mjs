// src/architecture/transform-plan.test.mjs
//
// Tests for transformation plan schema validation.

import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  validatePlan,
  PLAN_VERSION,
  ALLOWED_STYLE_PROPERTIES,
  ALLOWED_ATTRIBUTES,
  OPERATION_TYPES,
  createEmptyPlan,
  PLAN_JSON_SCHEMA,
  toGeminiSchema,
  toGeminiJsonSchema,
  PLAN_VERSION_V2,
  V2_OPERATION_TYPES,
  DEFAULT_V2_EXECUTABLE_OPS,
  V2_MAX_CONTAINERS,
  V2_MAX_ADDED_DEPTH,
  validatePlanV2,
  validatePlanByVersion,
  PLAN_V2_JSON_SCHEMA,
  toGeminiJsonSchemaV2,
} from './transform-plan.js';

describe('Transform Plan Schema Validation', () => {

  describe('validatePlan()', () => {

    it('accepts a minimal valid plan', () => {
      const plan = createEmptyPlan('Test intent');
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
      assert.deepStrictEqual(result.errors, []);
    });

    it('rejects plan with wrong version', () => {
      const plan = createEmptyPlan('Test');
      plan.version = '0.9';
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('version')));
    });

    it('rejects plan with missing intent', () => {
      const plan = createEmptyPlan('Test');
      delete plan.intent;
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('intent')));
    });

    it('rejects plan with empty intent', () => {
      const plan = createEmptyPlan('   ');
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('intent')));
    });

    it('rejects plan with missing operations array', () => {
      const plan = createEmptyPlan('Test');
      delete plan.operations;
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('operations')));
    });

    it('accepts valid style operation', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12',
        set: { backgroundColor: '#111827', borderRadius: '12px' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects style operation with disallowed CSS property', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12',
        set: { behavior: 'url(xss.htc)' } // Not in allowlist
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('disallowed CSS property')));
    });

    it('accepts valid addClass operation', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.ADD_CLASS,
        target: 'e12',
        class: 'dark-theme'
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects addClass with invalid class name', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.ADD_CLASS,
        target: 'e12',
        class: '123invalid'
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('invalid class name')));
    });

    it('accepts valid removeClass operation', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.REMOVE_CLASS,
        target: 'e12',
        class: 'old-class'
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('accepts valid setAttr operation', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.SET_ATTR,
        target: 'e12',
        attrs: { 'aria-label': 'Main navigation', role: 'navigation' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects setAttr with disallowed attribute', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.SET_ATTR,
        target: 'e12',
        attrs: { onclick: 'alert(1)' } // Not in allowlist
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('disallowed attribute')));
    });

    it('rejects setAttr with non-string value', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.SET_ATTR,
        target: 'e12',
        attrs: { 'aria-label': 123 }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('attribute values must be strings')));
    });

    it('accepts valid removeAttr operation', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.REMOVE_ATTR,
        target: 'e12',
        attrs: ['aria-hidden', 'tabindex']
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects removeAttr with non-array attrs', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.REMOVE_ATTR,
        target: 'e12',
        attrs: 'aria-hidden' // Should be array
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('attrs" must be a non-empty array')));
    });

    it('rejects removeAttr with object attrs', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.REMOVE_ATTR,
        target: 'e12',
        attrs: { 'aria-hidden': 'true' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('attrs" must be a non-empty array')));
    });

    it('rejects removeAttr with empty array', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.REMOVE_ATTR,
        target: 'e12',
        attrs: []
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('attrs" must be a non-empty array')));
    });

    it('rejects removeAttr with non-string or disallowed attribute names', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.REMOVE_ATTR,
        target: 'e12',
        attrs: [123, 'onclick']
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('attribute names must be strings')));
      assert.ok(result.errors.some(e => e.includes('disallowed attribute "onclick"')));
    });

    it('rejects setAttr with array attrs', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.SET_ATTR,
        target: 'e12',
        attrs: ['aria-label']
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('attrs" must be an object')));
    });

    it('rejects setAttr with empty attrs object', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.SET_ATTR,
        target: 'e12',
        attrs: {}
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('at least one attribute')));
    });

    it('rejects array values where plain objects are required', () => {
      assert.strictEqual(validatePlan([]).valid, false);

      const arrayGlobal = createEmptyPlan('Test');
      arrayGlobal.global = [];
      assert.strictEqual(validatePlan(arrayGlobal).valid, false);

      const arrayVars = createEmptyPlan('Test');
      arrayVars.global = { cssVariables: [] };
      assert.strictEqual(validatePlan(arrayVars).valid, false);

      const arrayOp = createEmptyPlan('Test');
      arrayOp.operations = [[]];
      assert.strictEqual(validatePlan(arrayOp).valid, false);

      const arraySet = createEmptyPlan('Test');
      arraySet.operations = [{ op: OPERATION_TYPES.STYLE, target: 'e1', set: [] }];
      assert.strictEqual(validatePlan(arraySet).valid, false);
    });

    it('rejects malformed global CSS variable names including bare --', () => {
      for (const badName of ['--', '--bad;name', '--with space', 'no-prefix']) {
        const plan = createEmptyPlan('Test');
        plan.global = { cssVariables: { [badName]: '#111827' } };
        const result = validatePlan(plan);
        assert.strictEqual(result.valid, false, `Should reject CSS variable name "${badName}"`);
      }
    });

    it('rejects dangerous or empty global CSS variable values', () => {
      for (const badValue of ['expression(alert(1))', 'url(javascript:alert(1))', '\\65xpression(alert(1))', 'ex\\\npression(alert(1))', 'onclick=alert(1)', '   ']) {
        const plan = createEmptyPlan('Test');
        plan.global = { cssVariables: { '--bg': badValue } };
        const result = validatePlan(plan);
        assert.strictEqual(result.valid, false, `Should reject CSS variable value "${badValue}"`);
      }
    });

    it('rejects operation with invalid target ID format', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'invalid-id',
        set: { color: 'red' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('target" must be a blueprint ID')));
    });

    it('accepts global colorScheme and cssVariables', () => {
      const plan = createEmptyPlan('Test');
      plan.global = {
        colorScheme: 'dark',
        cssVariables: { '--bg': '#111', '--fg': '#fff' }
      };
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects invalid colorScheme', () => {
      const plan = createEmptyPlan('Test');
      plan.global = { colorScheme: 'purple' };
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('colorScheme')));
    });

    it('rejects cssVariables with invalid names', () => {
      const plan = createEmptyPlan('Test');
      plan.global = { cssVariables: { 'invalid': '#111' } };
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('must start with')));
    });

    it('accepts multiple operations', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [
        { op: OPERATION_TYPES.STYLE, target: 'e1', set: { backgroundColor: '#111' } },
        { op: OPERATION_TYPES.ADD_CLASS, target: 'e2', class: 'card' },
        { op: OPERATION_TYPES.SET_ATTR, target: 'e3', attrs: { 'aria-label': 'Menu' } },
      ];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects style operation with empty set object', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12',
        set: {}
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('set" must contain at least one CSS property')));
    });

    it('rejects style operation with missing set', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12'
        // set is missing
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('set" must be an object')));
    });

    it('accepts style operation with single valid CSS property', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12',
        set: { backgroundColor: '#111827' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('accepts style operation with multiple valid CSS properties', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12',
        set: { backgroundColor: '#111827', color: '#f9fafb', borderColor: '#374151' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, true);
    });

    it('rejects style operation with invalid CSS property among valid ones', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [{
        op: OPERATION_TYPES.STYLE,
        target: 'e12',
        set: { backgroundColor: '#111827', behavior: 'url(xss.htc)' }
      }];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('disallowed CSS property')));
    });

    it('rejects plan with all empty style operations', () => {
      const plan = createEmptyPlan('Test');
      plan.operations = [
        { op: OPERATION_TYPES.STYLE, target: 'e1', set: {} },
        { op: OPERATION_TYPES.STYLE, target: 'e2', set: {} },
      ];
      const result = validatePlan(plan);
      assert.strictEqual(result.valid, false);
      assert.ok(result.errors.some(e => e.includes('set" must contain at least one CSS property')));
    });

  });

  describe('ALLOWED_STYLE_PROPERTIES', () => {
    it('includes common layout properties', () => {
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('display'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('gridTemplateColumns'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('flexDirection'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('gap'));
    });

    it('includes color and background properties', () => {
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('color'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('backgroundColor'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('opacity'));
    });

    it('includes typography properties', () => {
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('fontFamily'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('fontSize'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('lineHeight'));
    });

    it('includes visual shadow properties including textShadow', () => {
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('boxShadow'));
      assert.ok(ALLOWED_STYLE_PROPERTIES.has('textShadow'));
    });

    it('excludes dangerous properties', () => {
      assert.ok(!ALLOWED_STYLE_PROPERTIES.has('behavior'));
      assert.ok(!ALLOWED_STYLE_PROPERTIES.has('expression'));
      assert.ok(!ALLOWED_STYLE_PROPERTIES.has('content')); // ::before/::after content
    });
  });

  describe('ALLOWED_ATTRIBUTES', () => {
    it('includes ARIA attributes', () => {
      assert.ok(ALLOWED_ATTRIBUTES.has('aria-label'));
      assert.ok(ALLOWED_ATTRIBUTES.has('aria-hidden'));
      assert.ok(ALLOWED_ATTRIBUTES.has('role'));
    });

    it('excludes event handlers', () => {
      assert.ok(!ALLOWED_ATTRIBUTES.has('onclick'));
      assert.ok(!ALLOWED_ATTRIBUTES.has('onload'));
      assert.ok(!ALLOWED_ATTRIBUTES.has('onerror'));
    });

    it('excludes style attribute', () => {
      assert.ok(!ALLOWED_ATTRIBUTES.has('style'));
    });
  });

  describe('PLAN_JSON_SCHEMA', () => {
    it('has required top-level properties', () => {
      assert.ok(PLAN_JSON_SCHEMA.properties.version);
      assert.ok(PLAN_JSON_SCHEMA.properties.intent);
      assert.ok(PLAN_JSON_SCHEMA.properties.operations);
      assert.ok(PLAN_JSON_SCHEMA.required.includes('version'));
      assert.ok(PLAN_JSON_SCHEMA.required.includes('intent'));
      assert.ok(PLAN_JSON_SCHEMA.required.includes('operations'));
    });

    it('enforces version const', () => {
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.version.const, PLAN_VERSION);
    });

    it('defines operation types enum', () => {
      const opSchema = PLAN_JSON_SCHEMA.properties.operations.items.properties.op;
      assert.deepStrictEqual(opSchema.enum, Object.values(OPERATION_TYPES));
    });

    it('supports both setAttr object and removeAttr string array for attrs', () => {
      const attrsSchema = PLAN_JSON_SCHEMA.properties.operations.items.properties.attrs;
      assert.ok(Array.isArray(attrsSchema.anyOf));
      const objectBranch = attrsSchema.anyOf.find(b => b.type === 'object');
      const arrayBranch = attrsSchema.anyOf.find(b => b.type === 'array');
      assert.ok(objectBranch, 'expected object branch for setAttr');
      assert.deepStrictEqual(objectBranch.additionalProperties, { type: 'string' });
      assert.ok(arrayBranch, 'expected array branch for removeAttr');
      assert.deepStrictEqual(arrayBranch.items, { type: 'string' });
      assert.strictEqual(arrayBranch.minItems, 1);
    });
  });

  describe('toGeminiSchema()', () => {
    it('returns a new object (does not mutate canonical)', () => {
      const geminiSchema = toGeminiSchema();
      assert.notStrictEqual(geminiSchema, PLAN_JSON_SCHEMA);
      assert.notStrictEqual(geminiSchema.properties, PLAN_JSON_SCHEMA.properties);
      assert.notStrictEqual(geminiSchema.properties.global, PLAN_JSON_SCHEMA.properties.global);
      assert.notStrictEqual(geminiSchema.properties.operations, PLAN_JSON_SCHEMA.properties.operations);
    });

    it('converts const to single-value enum for version', () => {
      const geminiSchema = toGeminiSchema();
      const versionSchema = geminiSchema.properties.version;
      assert.ok(!('const' in versionSchema), 'const should be removed');
      assert.ok('enum' in versionSchema, 'enum should be present');
      assert.deepStrictEqual(versionSchema.enum, [PLAN_VERSION]);
    });

    it('removes additionalProperties from root schema', () => {
      const geminiSchema = toGeminiSchema();
      assert.ok(!('additionalProperties' in geminiSchema), 'root additionalProperties should be removed');
    });

    it('removes additionalProperties from global object', () => {
      const geminiSchema = toGeminiSchema();
      assert.ok(!('additionalProperties' in geminiSchema.properties.global), 'global additionalProperties should be removed');
    });

    it('removes additionalProperties from cssVariables', () => {
      const geminiSchema = toGeminiSchema();
      const cssVarsSchema = geminiSchema.properties.global.properties.cssVariables;
      assert.ok(!('additionalProperties' in cssVarsSchema), 'cssVariables additionalProperties should be removed');
    });

    it('preserves required fields', () => {
      const geminiSchema = toGeminiSchema();
      assert.deepStrictEqual(geminiSchema.required, ['version', 'intent', 'operations']);
    });

    it('preserves properties structure', () => {
      const geminiSchema = toGeminiSchema();
      assert.ok(geminiSchema.properties.version);
      assert.ok(geminiSchema.properties.intent);
      assert.ok(geminiSchema.properties.global);
      assert.ok(geminiSchema.properties.operations);
    });

    it('preserves colorScheme enum', () => {
      const geminiSchema = toGeminiSchema();
      const colorSchemeSchema = geminiSchema.properties.global.properties.colorScheme;
      assert.deepStrictEqual(colorSchemeSchema.enum, ['light', 'dark', 'light dark', 'auto']);
    });

    it('preserves operations array structure', () => {
      const geminiSchema = toGeminiSchema();
      const operationsSchema = geminiSchema.properties.operations;
      assert.strictEqual(operationsSchema.type, 'array');
      assert.ok(operationsSchema.items);
      assert.ok(operationsSchema.items.properties.op);
      assert.ok(operationsSchema.items.properties.target);
      assert.ok(operationsSchema.items.properties.set);
      assert.ok(operationsSchema.items.properties.class);
      assert.ok(operationsSchema.items.properties.attrs);
    });

    it('preserves op enum in operations', () => {
      const geminiSchema = toGeminiSchema();
      const opSchema = geminiSchema.properties.operations.items.properties.op;
      assert.deepStrictEqual(opSchema.enum, Object.values(OPERATION_TYPES));
    });

    it('preserves target pattern', () => {
      const geminiSchema = toGeminiSchema();
      const targetSchema = geminiSchema.properties.operations.items.properties.target;
      assert.strictEqual(targetSchema.pattern, '^e\\d+$');
    });

    it('preserves class pattern', () => {
      const geminiSchema = toGeminiSchema();
      const classSchema = geminiSchema.properties.operations.items.properties.class;
      assert.strictEqual(classSchema.pattern, '^[a-zA-Z][a-zA-Z0-9_-]*$');
    });

    it('preserves intent minLength', () => {
      const geminiSchema = toGeminiSchema();
      assert.strictEqual(geminiSchema.properties.intent.minLength, 1);
    });

    it('preserves minProperties on style set', () => {
      const geminiSchema = toGeminiSchema();
      const setSchema = geminiSchema.properties.operations.items.properties.set;
      assert.strictEqual(setSchema.minProperties, 1);
    });

    it('preserves setAttr object and removeAttr array branches in Gemini attrs schema', () => {
      const geminiSchema = toGeminiSchema();
      const attrsSchema = geminiSchema.properties.operations.items.properties.attrs;
      assert.ok(Array.isArray(attrsSchema.anyOf));
      const objectBranch = attrsSchema.anyOf.find(b => b.type === 'object');
      const arrayBranch = attrsSchema.anyOf.find(b => b.type === 'array');
      assert.ok(objectBranch);
      assert.ok(!('additionalProperties' in objectBranch));
      assert.ok(arrayBranch);
      assert.deepStrictEqual(arrayBranch.items, { type: 'string' });
      assert.strictEqual(arrayBranch.minItems, 1);
    });

    it('canonical schema unchanged after conversion', () => {
      // Verify canonical still has const
      assert.ok('const' in PLAN_JSON_SCHEMA.properties.version);
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.version.const, PLAN_VERSION);

      // Verify canonical still has additionalProperties
      assert.ok('additionalProperties' in PLAN_JSON_SCHEMA);
      assert.strictEqual(PLAN_JSON_SCHEMA.additionalProperties, false);

      assert.ok('additionalProperties' in PLAN_JSON_SCHEMA.properties.global);
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.global.additionalProperties, false);

      assert.ok('additionalProperties' in PLAN_JSON_SCHEMA.properties.global.properties.cssVariables);
      assert.deepStrictEqual(PLAN_JSON_SCHEMA.properties.global.properties.cssVariables.additionalProperties, { type: 'string' });
    });

    it('gemini schema contains no unsupported keywords', () => {
      const geminiSchema = toGeminiSchema();

      function checkNoUnsupported(node, path = 'root') {
        if (!node || typeof node !== 'object') return;
        assert.ok(!('const' in node), `const found at ${path}`);
        assert.ok(!('additionalProperties' in node), `additionalProperties found at ${path}`);
        for (const [key, value] of Object.entries(node)) {
          if (value && typeof value === 'object') {
            checkNoUnsupported(value, `${path}.${key}`);
          }
        }
      }

      checkNoUnsupported(geminiSchema);
    });
  });

  describe('toGeminiJsonSchema()', () => {
    it('does not mutate PLAN_JSON_SCHEMA and returns a new object', () => {
      const before = JSON.stringify(PLAN_JSON_SCHEMA);
      const jsonSchema = toGeminiJsonSchema();

      assert.notStrictEqual(jsonSchema, PLAN_JSON_SCHEMA);
      assert.notStrictEqual(jsonSchema.properties.operations, PLAN_JSON_SCHEMA.properties.operations);
      assert.strictEqual(JSON.stringify(PLAN_JSON_SCHEMA), before);
    });

    it('preserves additionalProperties for open-ended string maps (style.set, global.cssVariables, setAttr.attrs)', () => {
      const jsonSchema = toGeminiJsonSchema();
      const setSchema = jsonSchema.properties.operations.items.properties.set;
      const cssVarsSchema = jsonSchema.properties.global.properties.cssVariables;
      const attrsSchema = jsonSchema.properties.operations.items.properties.attrs;
      const setAttrBranch = attrsSchema.anyOf.find((b) => b.type === 'object');
      const removeAttrBranch = attrsSchema.anyOf.find((b) => b.type === 'array');

      assert.strictEqual(jsonSchema.additionalProperties, false);
      assert.strictEqual(jsonSchema.properties.global.additionalProperties, false);
      assert.deepStrictEqual(setSchema.additionalProperties, { type: 'string' });
      assert.deepStrictEqual(cssVarsSchema.additionalProperties, { type: 'string' });
      assert.deepStrictEqual(setAttrBranch.additionalProperties, { type: 'string' });
      assert.deepStrictEqual(removeAttrBranch, { type: 'array', items: { type: 'string' } });
    });

    it('converts const to single-value enum and preserves core structural keywords', () => {
      const jsonSchema = toGeminiJsonSchema();

      assert.ok(!('const' in jsonSchema.properties.version));
      assert.deepStrictEqual(jsonSchema.properties.version.enum, [PLAN_VERSION]);
      assert.deepStrictEqual(jsonSchema.required, ['version', 'intent', 'operations']);
      assert.deepStrictEqual(jsonSchema.properties.operations.items.required, ['op', 'target']);
      assert.deepStrictEqual(jsonSchema.properties.operations.items.properties.op.enum, Object.values(OPERATION_TYPES));
      assert.deepStrictEqual(jsonSchema.properties.global.properties.colorScheme.enum, ['light', 'dark', 'light dark', 'auto']);
    });

    it('removes unsupported counting and regex constraints only from transport schema', () => {
      const jsonSchema = toGeminiJsonSchema();
      const banned = ['const', 'minProperties', 'maxProperties', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern'];

      function check(node, path = 'root') {
        if (!node || typeof node !== 'object') return;
        for (const key of banned) {
          assert.ok(!(key in node), `found "${key}" at ${path}`);
        }
        if (node.type === 'object') {
          const hasProps = node.properties && Object.keys(node.properties).length > 0;
          const hasAdditional = 'additionalProperties' in node;
          assert.ok(hasProps || hasAdditional, `bare object schema at ${path}`);
        }
        for (const [k, v] of Object.entries(node)) {
          if (v && typeof v === 'object') check(v, `${path}.${k}`);
        }
      }

      check(jsonSchema);

      // Canonical PLAN_JSON_SCHEMA retains its original constraints intact
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.version.const, PLAN_VERSION);
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.intent.minLength, 1);
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.operations.items.properties.set.minProperties, 1);
      assert.deepStrictEqual(PLAN_JSON_SCHEMA.properties.operations.items.properties.set.additionalProperties, { type: 'string' });
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.operations.items.properties.target.pattern, '^e\\d+$');
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.operations.items.properties.class.pattern, '^[a-zA-Z][a-zA-Z0-9_-]*$');
      assert.strictEqual(PLAN_JSON_SCHEMA.properties.operations.items.properties.attrs.anyOf[1].minItems, 1);
    });
  });

  describe('V2.0 schema validation & flat Gemini transport schema', () => {
    it('accepts valid V2.0 plans with createContainer, group, and all five V1 ops', () => {
      const plan = {
        version: PLAN_VERSION_V2,
        intent: 'Group cards into grid and style wrapper',
        global: {
          colorScheme: 'dark',
          cssVariables: { '--bg': '#0f172a' },
        },
        operations: [
          {
            operationId: 'op1',
            op: V2_OPERATION_TYPES.CREATE_CONTAINER,
            containerId: 'c1',
            tag: 'div',
            anchor: 'e2',
            placement: 'before',
            role: 'region',
            style: { display: 'grid', gap: '16px' },
            attrs: { 'data-component': 'tx-shell', 'aria-label': 'Layout shell' },
            dependsOn: [],
          },
          {
            operationId: 'op2',
            op: V2_OPERATION_TYPES.GROUP,
            containerId: 'c2',
            tag: 'section',
            targets: ['e3', 'e4'],
            anchor: 'e3',
            placement: 'before',
            style: { display: 'flex', gap: '12px' },
            dependsOn: ['op1'],
          },
          { operationId: 'op3', op: V2_OPERATION_TYPES.STYLE, targetId: 'c2', set: { padding: '8px' }, dependsOn: ['op2'] },
          { operationId: 'op4', op: V2_OPERATION_TYPES.ADD_CLASS, targetId: 'e3', class: 'card-active' },
          { operationId: 'op5', op: V2_OPERATION_TYPES.REMOVE_CLASS, targetId: 'e3', class: 'card-old' },
          { operationId: 'op6', op: V2_OPERATION_TYPES.SET_ATTR, targetId: 'c1', attrs: { 'aria-label': 'Main shell' } },
          { operationId: 'op7', op: V2_OPERATION_TYPES.REMOVE_ATTR, targetId: 'e3', attrs: ['aria-hidden'] },
        ],
      };

      const res = validatePlanV2(plan);
      assert.strictEqual(res.valid, true, JSON.stringify(res.errorDetails));
      assert.strictEqual(validatePlanByVersion(plan).valid, true);
      assert.strictEqual(V2_MAX_CONTAINERS, 30);
      assert.strictEqual(V2_MAX_ADDED_DEPTH, 1);
    });

    it('keeps V1 validatePlan() strict on version 1.0 and ^e\\d+$ targets', () => {
      const v1Valid = {
        version: '1.0',
        intent: 'Style e1',
        operations: [{ op: 'style', target: 'e1', set: { color: '#fff' } }],
      };
      assert.strictEqual(validatePlan(v1Valid).valid, true);
      assert.strictEqual(validatePlanByVersion(v1Valid).valid, true);

      const v1WithC = {
        version: '1.0',
        intent: 'Invalid c target in V1',
        operations: [{ op: 'style', target: 'c1', set: { color: '#fff' } }],
      };
      assert.strictEqual(validatePlan(v1WithC).valid, false);
      assert.strictEqual(validatePlanByVersion({ version: '3.0', intent: 'Bad', operations: [] }).valid, false);
      assert.strictEqual(validatePlanV2(v1Valid).valid, false);
    });

    it('rejects invalid identity namespaces, unexpected fields, deferred ops, and invalid group/placement rules', () => {
      const badIds = validatePlanV2({
        version: '2.0',
        intent: 'Bad IDs',
        extraTop: true,
        operations: [
          {
            operationId: 'c1',
            op: 'createContainer',
            containerId: 'e1',
            tag: 'div',
            anchor: 'op1',
            placement: 'after',
            dependsOn: ['c1', 'e2', 'op2', 'op2'],
            unexpected: true,
          },
          {
            operationId: 'op2',
            op: 'group',
            containerId: 'c2',
            tag: 'div',
            targets: ['e3', 'c1', 'e3'],
            anchor: 'e4',
            placement: 'before',
          },
        ],
      });
      assert.strictEqual(badIds.valid, false);
      const codes = new Set(badIds.errorDetails.map((d) => d.code));
      assert.ok(codes.has('UNEXPECTED_FIELD'));
      assert.ok(codes.has('INVALID_OPERATION_ID'));
      assert.ok(codes.has('INVALID_CONTAINER_ID'));
      assert.ok(codes.has('INVALID_ANCHOR'));
      assert.ok(codes.has('UNSUPPORTED_PLACEMENT'));
      assert.ok(codes.has('INVALID_DEPENDENCY_REF'));
      assert.ok(codes.has('DUPLICATE_DEPENDENCY_REF'));
      assert.ok(codes.has('NESTED_GROUPING_NOT_ALLOWED'));
      assert.ok(codes.has('DUPLICATE_GROUP_TARGET'));
      assert.ok(codes.has('INVALID_GROUP_ANCHOR'));

      for (const deferredOp of ['move', 'reorder', 'unwrap', 'removeContainer']) {
        const res = validatePlanV2({
          version: '2.0',
          intent: `Deferred ${deferredOp}`,
          operations: [{ operationId: 'op1', op: deferredOp }],
        });
        assert.strictEqual(res.valid, false);
        assert.ok(res.errorDetails.some((d) => d.code === 'UNSUPPORTED_OPERATION'));
      }
    });

    it('rejects more than MAX_CONTAINERS (30) declarations, accepts exactly 30, and checks container attrs', () => {
      const makeContainers = (count) =>
        Array.from({ length: count }, (_, i) => ({
          operationId: `op${i + 1}`,
          op: 'createContainer',
          containerId: `c${i + 1}`,
          tag: 'div',
          anchor: 'e2',
          placement: 'before',
        }));

      const exactlyMax = validatePlanV2({ version: '2.0', intent: 'Max containers', operations: makeContainers(30) });
      assert.strictEqual(exactlyMax.valid, true);

      const tooMany = validatePlanV2({ version: '2.0', intent: 'Too many containers', operations: makeContainers(31) });
      assert.strictEqual(tooMany.valid, false);
      assert.ok(tooMany.errorDetails.some((d) => d.code === 'MAX_CONTAINERS_EXCEEDED'));

      const badAttrs = validatePlanV2({
        version: '2.0',
        intent: 'Bad container attrs',
        operations: [
          {
            operationId: 'op1',
            op: 'createContainer',
            containerId: 'c1',
            tag: 'div',
            anchor: 'e2',
            placement: 'before',
            attrs: { 'aria-hidden': 'true', tabindex: '-1', role: 'button' },
          },
        ],
      });
      assert.strictEqual(badAttrs.valid, false);
      assert.ok(badAttrs.errorDetails.some((d) => d.code === 'DISALLOWED_CONTAINER_ATTR'));
      assert.ok(badAttrs.errorDetails.some((d) => d.code === 'DISALLOWED_CONTAINER_ROLE'));
    });

    it('emits flat Gemini V2 transport schema with explicit op variants and zero unsupported keywords', () => {
      const transport = toGeminiJsonSchemaV2();
      const banned = ['const', 'minProperties', 'maxProperties', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern'];

      function check(node, path = 'root') {
        if (!node || typeof node !== 'object') return;
        for (const key of banned) {
          assert.ok(!(key in node), `found "${key}" at ${path}`);
        }
        if (node.type === 'object') {
          const hasProps = node.properties && Object.keys(node.properties).length > 0;
          const hasAdditional = 'additionalProperties' in node;
          assert.ok(hasProps || hasAdditional, `bare object schema at ${path}`);
        }
        for (const [k, v] of Object.entries(node)) {
          if (v && typeof v === 'object') check(v, `${path}.${k}`);
        }
      }

      check(transport);
      assert.deepStrictEqual(transport.properties.version.enum, ['2.0']);
      const variants = transport.properties.operations.items.anyOf;
      assert.strictEqual(variants.length, 7);
      assert.deepStrictEqual(
        variants.map((v) => v.properties.op.enum[0]),
        ['createContainer', 'group', 'style', 'addClass', 'removeClass', 'setAttr', 'removeAttr']
      );

      // Canonical PLAN_V2_JSON_SCHEMA remains unmutated and retains exact patterns.
      assert.strictEqual(PLAN_V2_JSON_SCHEMA.properties.version.const, '2.0');
      assert.strictEqual(variants[0].properties.placement.enum.length, 1);
      assert.strictEqual(variants[0].properties.placement.enum[0], 'before');
      assert.strictEqual(PLAN_V2_JSON_SCHEMA.properties.operations.items.anyOf[0].properties.anchor.pattern, '^(?:e|c)\\d+$');
      assert.strictEqual(PLAN_V2_JSON_SCHEMA.properties.operations.items.anyOf[1].properties.targets.items.pattern, '^e\\d+$');
      assert.strictEqual(PLAN_V2_JSON_SCHEMA.properties.operations.items.anyOf[2].properties.targetId.pattern, '^(?:e|c)\\d+$');
    });

    it('handles matching, conflicting, malformed, and single-source container role declarations', () => {
      const baseOp = { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' };

      assert.strictEqual(validatePlanV2({ version: '2.0', intent: 'Match', operations: [{ ...baseOp, role: 'region', attrs: { role: 'region' } }] }).valid, true);
      assert.strictEqual(validatePlanV2({ version: '2.0', intent: 'Single top', operations: [{ ...baseOp, role: 'group' }] }).valid, true);
      assert.strictEqual(validatePlanV2({ version: '2.0', intent: 'Single attr', operations: [{ ...baseOp, attrs: { role: 'region' } }] }).valid, true);

      const conflict = validatePlanV2({ version: '2.0', intent: 'Conflict', operations: [{ ...baseOp, role: 'region', attrs: { role: 'group' } }] });
      assert.strictEqual(conflict.valid, false);
      assert.ok(conflict.errorDetails.some((d) => d.code === 'CONFLICTING_CONTAINER_ROLE'));

      const nonCanonical = validatePlanV2({ version: '2.0', intent: 'Non-canonical role', operations: [{ ...baseOp, role: '  REGION  ' }] });
      assert.strictEqual(nonCanonical.valid, false);
      assert.ok(nonCanonical.errorDetails.some((d) => d.code === 'DISALLOWED_CONTAINER_ROLE'));

      const malformedAttr = validatePlanV2({ version: '2.0', intent: 'Malformed attr role', operations: [{ ...baseOp, role: 'region', attrs: { role: 123 } }] });
      assert.strictEqual(malformedAttr.valid, false);
      assert.ok(malformedAttr.errorDetails.some((d) => d.code === 'INVALID_ATTR_VALUE'));
    });

    it('fails closed on malformed V2 plan inputs, stateful/throwing getters, sparse arrays, and Proxy traps', () => {
      // Stateful anchor getter must be rejected without ever being invoked.
      let anchorInvocations = 0;
      const statefulAnchorOp = {
        operationId: 'op1',
        op: 'createContainer',
        containerId: 'c1',
        tag: 'div',
        placement: 'before',
      };
      Object.defineProperty(statefulAnchorOp, 'anchor', {
        enumerable: true,
        get() {
          anchorInvocations++;
          return anchorInvocations === 1 ? 'e3' : 'e4';
        },
      });
      const statefulPlan = { version: '2.0', intent: 'Stateful anchor', operations: [statefulAnchorOp] };
      const statefulRes = validatePlanV2(statefulPlan);
      assert.strictEqual(statefulRes.valid, false);
      assert.strictEqual(anchorInvocations, 0);
      assert.ok(statefulRes.errorDetails.some((d) => d.code === 'ACCESSOR_PROPERTY_NOT_ALLOWED'));

      // Stateful operations array getter must also be rejected without being invoked.
      let opsInvocations = 0;
      const statefulOpsPlan = { version: '2.0', intent: 'Stateful ops' };
      Object.defineProperty(statefulOpsPlan, 'operations', {
        enumerable: true,
        get() {
          opsInvocations++;
          return [];
        },
      });
      const opsRes = validatePlanV2(statefulOpsPlan);
      assert.strictEqual(opsRes.valid, false);
      assert.strictEqual(opsInvocations, 0);
      assert.ok(opsRes.errorDetails.some((d) => d.code === 'ACCESSOR_PROPERTY_NOT_ALLOWED'));

      // Sparse operations array must be rejected.
      const sparsePlan = { version: '2.0', intent: 'Sparse', operations: [, { operationId: 'op1', op: 'style', targetId: 'e2', set: { color: 'red' } }] };
      const sparseRes = validatePlanV2(sparsePlan);
      assert.strictEqual(sparseRes.valid, false);
      assert.ok(sparseRes.errorDetails.some((d) => d.code === 'SPARSE_ARRAY_NOT_ALLOWED'));

      // Circular reference must fail closed without throwing.
      const circularOp = { operationId: 'op1', op: 'style', targetId: 'e2' };
      circularOp.set = circularOp;
      const circularRes = validatePlanV2({ version: '2.0', intent: 'Circular', operations: [circularOp] });
      assert.strictEqual(circularRes.valid, false);
      assert.ok(circularRes.errorDetails.some((d) => d.code === 'CIRCULAR_INPUT_REFERENCE'));

      // validatePlanByVersion must catch throwing version getter and Proxy getPrototypeOf trap.
      const throwVersion = Object.defineProperty({}, 'version', {
        enumerable: true,
        get() {
          throw new Error('boom:version');
        },
      });
      assert.strictEqual(validatePlanByVersion(throwVersion).valid, false);
      const proxyThrowProto = new Proxy({}, {
        getPrototypeOf() {
          throw new Error('boom:proto');
        },
      });
      assert.strictEqual(validatePlanByVersion(proxyThrowProto).valid, false);

      const throwingPlan = { version: '2.0', intent: 'Throw', operations: [{ operationId: 'op1', op: 'style', targetId: 'e2' }] };
      Object.defineProperty(throwingPlan.operations[0], 'set', {
        enumerable: true,
        get() {
          throw new Error('hostile getter');
        },
      });
      const thrownRes = validatePlanV2(throwingPlan);
      assert.strictEqual(thrownRes.valid, false);
      assert.ok(thrownRes.errorDetails.some((d) => d.code === 'ACCESSOR_PROPERTY_NOT_ALLOWED'));

      assert.strictEqual(validatePlanV2(null).valid, false);
      assert.strictEqual(validatePlanV2([]).valid, false);
      assert.strictEqual(validatePlanV2(Object.create({ version: '2.0', intent: 'Inherited', operations: [] })).valid, false);
      assert.strictEqual(validatePlanV2({ version: '2.0', intent: 'Bad ops', operations: 'nope' }).valid, false);
      assert.strictEqual(validatePlanV2({ version: '2.0', intent: 'Array op', operations: [[]] }).valid, false);
    });

    it('filters toGeminiJsonSchemaV2() by allowedOps and includeGlobal without mutating canonical schema', () => {
      assert.deepStrictEqual([...DEFAULT_V2_EXECUTABLE_OPS], ['createContainer', 'group']);

      const filtered = toGeminiJsonSchemaV2({
        allowedOps: [...DEFAULT_V2_EXECUTABLE_OPS],
        includeGlobal: false,
      });
      const filteredVariants = filtered.properties.operations.items.anyOf;
      assert.strictEqual(filteredVariants.length, 2);
      assert.deepStrictEqual(
        filteredVariants.map((v) => v.properties.op.enum[0]),
        ['createContainer', 'group']
      );
      assert.strictEqual('global' in filtered.properties, false);
      assert.ok(filtered.required.includes('version'));
      assert.ok(filtered.required.includes('intent'));
      assert.ok(filtered.required.includes('operations'));

      // Full no-arg schema still exposes all 7 variants and global.
      const full = toGeminiJsonSchemaV2();
      assert.strictEqual(full.properties.operations.items.anyOf.length, 7);
      assert.strictEqual('global' in full.properties, true);

      // Canonical PLAN_V2_JSON_SCHEMA remains unmutated.
      assert.strictEqual(PLAN_V2_JSON_SCHEMA.properties.operations.items.anyOf.length, 7);
      assert.strictEqual('global' in PLAN_V2_JSON_SCHEMA.properties, true);

      // Invalid options and allowedOps throw explicitly.
      assert.throws(() => toGeminiJsonSchemaV2({ allowedOps: [] }), Error);
      assert.throws(() => toGeminiJsonSchemaV2({ allowedOps: 'group' }), Error);
      assert.throws(() => toGeminiJsonSchemaV2({ allowedOps: ['bogusOp'] }), Error);
      assert.throws(() => toGeminiJsonSchemaV2({ allowedOps: ['group', 'group'] }), Error);
      assert.throws(() => toGeminiJsonSchemaV2({ allowedOps: [, 'group'] }), Error);
      assert.throws(() => toGeminiJsonSchemaV2({ includeGlobal: 'false' }), Error);
      assert.throws(() => toGeminiJsonSchemaV2({ includeGlobal: 0 }), Error);
      assert.throws(() => toGeminiJsonSchemaV2([]), Error);
      assert.throws(() => toGeminiJsonSchemaV2(null), Error);
      assert.throws(() => toGeminiJsonSchemaV2(new Date()), Error);
      assert.throws(() => toGeminiJsonSchemaV2(Object.create({ includeGlobal: false })), Error);
      assert.throws(() => toGeminiJsonSchemaV2(Object.create({ allowedOps: ['group'] })), Error);
      assert.strictEqual(PLAN_V2_JSON_SCHEMA.properties.operations.items.anyOf.length, 7);
      assert.strictEqual('global' in PLAN_V2_JSON_SCHEMA.properties, true);
    });

    it('enforces strict V2 container attribute validation for setAttr/removeAttr on c targets while preserving e targets', () => {
      const baseCreate = {
        operationId: 'op1',
        op: 'createContainer',
        containerId: 'c1',
        tag: 'section',
        anchor: 'e2',
        placement: 'before',
      };

      // Accepted container attrs via setAttr
      const okContainer = validatePlanV2({
        version: '2.0',
        intent: 'Valid container attrs',
        operations: [
          baseCreate,
          {
            operationId: 'op2',
            op: 'setAttr',
            targetId: 'c1',
            attrs: {
              'data-component': 'tx-hero',
              'aria-label': 'Hero section',
              role: 'region',
              dir: 'ltr',
              lang: 'en',
            },
            dependsOn: ['op1'],
          },
          {
            operationId: 'op3',
            op: 'removeAttr',
            targetId: 'c1',
            attrs: ['dir', 'lang'],
            dependsOn: ['op2'],
          },
        ],
      });
      assert.strictEqual(okContainer.valid, true, JSON.stringify(okContainer.errorDetails));

      // Rejected setAttr cases on c1
      const badCases = [
        [{ role: 'button' }, 'DISALLOWED_CONTAINER_ROLE'],
        [{ 'aria-label': '   ' }, 'INVALID_ATTR_VALUE'],
        [{ 'aria-hidden': 'true' }, 'DISALLOWED_CONTAINER_ATTR'],
        [{ tabindex: '-1' }, 'DISALLOWED_CONTAINER_ATTR'],
        [{ onclick: 'alert(1)' }, 'DISALLOWED_CONTAINER_ATTR'],
        [{ class: 'foo' }, 'DISALLOWED_CONTAINER_ATTR'],
      ];
      for (const [attrs, expectedCode] of badCases) {
        const res = validatePlanV2({
          version: '2.0',
          intent: 'Bad container setAttr',
          operations: [
            baseCreate,
            { operationId: 'op2', op: 'setAttr', targetId: 'c1', attrs, dependsOn: ['op1'] },
          ],
        });
        assert.strictEqual(res.valid, false, `Expected failure for ${JSON.stringify(attrs)}`);
        assert.ok(
          res.errorDetails.some((d) => d.code === expectedCode),
          `Expected code ${expectedCode} for ${JSON.stringify(attrs)}, got ${JSON.stringify(res.errorDetails)}`
        );
      }

      // Rejected removeAttr cases on c1
      for (const attr of ['data-component', 'role', 'aria-label']) {
        const res = validatePlanV2({
          version: '2.0',
          intent: `Remove protected ${attr}`,
          operations: [
            baseCreate,
            { operationId: 'op2', op: 'removeAttr', targetId: 'c1', attrs: [attr], dependsOn: ['op1'] },
          ],
        });
        assert.strictEqual(res.valid, false);
        assert.ok(res.errorDetails.some((d) => d.code === 'PROTECTED_CONTAINER_ATTR'));
      }
      const removeDisallowed = validatePlanV2({
        version: '2.0',
        intent: 'Remove disallowed attr on c1',
        operations: [
          baseCreate,
          { operationId: 'op2', op: 'removeAttr', targetId: 'c1', attrs: ['aria-hidden'], dependsOn: ['op1'] },
        ],
      });
      assert.strictEqual(removeDisallowed.valid, false);
      assert.ok(removeDisallowed.errorDetails.some((d) => d.code === 'DISALLOWED_CONTAINER_ATTR'));

      // Existing webpage e target attribute operations remain valid
      const okSite = validatePlanV2({
        version: '2.0',
        intent: 'Valid e target attr ops',
        operations: [
          { operationId: 'op1', op: 'setAttr', targetId: 'e3', attrs: { 'aria-label': 'Read more', tabindex: '0' } },
          { operationId: 'op2', op: 'removeAttr', targetId: 'e3', attrs: ['aria-hidden'] },
        ],
      });
      assert.strictEqual(okSite.valid, true, JSON.stringify(okSite.errorDetails));
    });
  });

});

console.log('All transform-plan tests passed');