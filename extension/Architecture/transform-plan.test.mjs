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
      for (const badValue of ['expression(alert(1))', 'url(javascript:alert(1))', '\\65xpression(alert(1))', 'onclick=alert(1)', '   ']) {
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

});

console.log('All transform-plan tests passed');