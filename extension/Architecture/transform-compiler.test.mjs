/**
 * transform-compiler.test.mjs
 *
 * Comprehensive test suite for Transformation Compiler Core
 * Tests valid operations, missing targets, invalid types, invalid CSS properties/values,
 * malformed payloads, multiple operations, conflicts, empty operations,
 * invalid blueprint/plan, global CSS variables, JSON serialization.
 *
 * Note: Many plan-structure validations are done by validatePlan() first.
 * This test suite focuses on compiler-specific validations:
 * - Target existence in blueprint
 * - CSS value validation (beyond property names)
 * - Conflict detection
 * - Blueprint metadata preservation
 * - Serialization
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { compilePlan, serializeCompileResult, deserializeCompileResult } from './transform-compiler.js';
import { validatePlan, OPERATION_TYPES, ALLOWED_STYLE_PROPERTIES, ALLOWED_ATTRIBUTES, PLAN_VERSION } from './transform-plan.js';

// ============================================================================
// Test Helpers
// ============================================================================

/** Create a realistic Inspector v0.1 blueprint for testing (matches serialize.js output) */
function createTestBlueprint(overrides = {}) {
  const { meta: metaOverrides, nodes: nodesOverrides, ...rest } = overrides;
  return {
    v: '0.1',
    meta: {
      host: 'example.com',
      title: 'Example Page',
      dir: 'ltr',
      viewport: [1440, 900],
      scroll: [0, 0],
      docSize: [1440, 2400],
      epoch: 1,
      colorScheme: 'light',
      ...metaOverrides
    },
    limits: {
      maxNodes: 1500,
      maxDepth: 60,
      maxMs: 250,
      nodesVisited: 10,
      nodesKept: 6,
      totalElements: 10
    },
    warnings: [],
    root: 'e1',
    nodes: nodesOverrides ?? {
      e1: { t: 'body', c: ['e2', 'e3', 'e4', 'e5', 'e6'], bx: [0, 0, 1440, 2400], st: 's1' },
      e2: { t: 'button', r: 'button', ik: 'button', n: 'Submit', bx: [20, 20, 120, 40], st: 's2' },
      e3: { t: 'span', tx: 'Label', tl: 5, bx: [20, 80, 60, 20], st: 's1' },
      e4: { t: 'input', ik: 'text', bx: [20, 120, 200, 36], st: 's2' },
      e5: { t: 'iframe', p: 'frame', bx: [20, 200, 560, 315] },
      e6: { t: 'input', r: 'textbox', ik: 'password', p: 'sensitive', bx: [20, 540, 200, 36] }
    },
    styles: {
      s1: { display: 'block', font: 'system-ui', fs: 16, fw: 400, color: 'rgb(0, 0, 0)', bg: 'rgb(255, 255, 255)' },
      s2: { display: 'inline-block', font: 'system-ui', fs: 14, fw: 500, color: 'rgb(0, 0, 0)', bg: 'rgba(0, 0, 0, 0)' }
    },
    overview: {
      pageSummary: { regionCount: 0, groupCount: 0, hasHeader: false, hasFooter: false, hasSidebar: false, hasMainContent: false },
      regions: [],
      groups: []
    },
    inferred: {
      regions: [],
      groups: []
    },
    ...rest
  };
}

/** Create a minimal valid plan for testing - passes validatePlan */
function createTestPlan(operations = []) {
  return {
    version: PLAN_VERSION,
    intent: 'Test transformation',
    global: {},
    operations: operations.length > 0 ? operations : [
      { op: 'style', target: 'e1', set: { color: 'red', backgroundColor: '#fff' } },
      { op: 'addClass', target: 'e2', class: 'highlight' }
    ]
  };
}

/** Create a plan that passes validatePlan but may fail compiler checks */
function createCompilerTestPlan(operations = []) {
  return {
    version: PLAN_VERSION,
    intent: 'Test transformation',
    global: {},
    operations: operations.length > 0 ? operations : [
      { op: 'style', target: 'e1', set: { color: 'red' } }
    ]
  };
}

/** Assert compilation result structure */
function assertCompileResult(result) {
  assert.ok(typeof result === 'object' && result !== null, 'Result should be an object');
  assert.ok(typeof result.success === 'boolean', 'Result should have success boolean');
  assert.ok(Array.isArray(result.instructions), 'Result should have instructions array');
  assert.ok(typeof result.global === 'object' && result.global !== null && !Array.isArray(result.global), 'Result should have global object');
  assert.ok(Array.isArray(result.diagnostics), 'Result should have diagnostics array');
  assert.ok(typeof result.blueprintMetadata === 'object' && result.blueprintMetadata !== null, 'Result should have blueprintMetadata object');
}

/** Count diagnostics by level */
function countDiagnostics(diagnostics, level) {
  return diagnostics.filter(d => d.level === level).length;
}

/** Find diagnostic by code */
function findDiagnostic(diagnostics, code) {
  return diagnostics.find(d => d.code === code);
}

// ============================================================================
// Test Suite
// ============================================================================

describe('transform-compiler.js', () => {
  let blueprint;
  let plan;

  beforeEach(() => {
    blueprint = createTestBlueprint();
    plan = createTestPlan();
  });

  // -------------------------------------------------------------------------
  // Valid Operations Tests
  // -------------------------------------------------------------------------

  describe('Valid Operations', () => {
    it('should compile valid style operation', () => {
      const testPlan = createTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red', backgroundColor: '#ffffff' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assertCompileResult(result);
      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 1);
      assert.equal(result.instructions[0].type, 'style');
      assert.equal(result.instructions[0].targetId, 'e1');
      assert.deepEqual(result.instructions[0].payload, { color: 'red', backgroundColor: '#ffffff' });
      assert.equal(countDiagnostics(result.diagnostics, 'error'), 0);
    });

    it('should compile valid addClass operation', () => {
      const testPlan = createTestPlan([
        { op: 'addClass', target: 'e2', class: 'highlight' }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 1);
      assert.equal(result.instructions[0].type, 'addClass');
      assert.equal(result.instructions[0].payload.className, 'highlight');
    });

    it('should compile valid removeClass operation', () => {
      const testPlan = createTestPlan([
        { op: 'removeClass', target: 'e2', class: 'primary' }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions[0].type, 'removeClass');
      assert.equal(result.instructions[0].payload.className, 'primary');
    });

    it('should compile valid setAttr operation with multiple attributes', () => {
      // Use only allowlisted attributes: data-testid, data-cy, data-component, aria-*
      const testPlan = createTestPlan([
        { op: 'setAttr', target: 'e3', attrs: { 'aria-label': 'Close button', 'data-testid': 'value' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      // setAttr produces one instruction per attribute
      assert.equal(result.instructions.length, 2);
      assert.equal(result.instructions[0].type, 'setAttr');
      assert.equal(result.instructions[0].payload.name, 'aria-label');
      assert.equal(result.instructions[1].payload.name, 'data-testid');
    });

    it('should compile valid removeAttr operation with multiple attributes', () => {
      // Use only allowlisted attributes
      const testPlan = createTestPlan([
        { op: 'removeAttr', target: 'e4', attrs: ['data-testid', 'title'] }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      // removeAttr produces one instruction per attribute
      assert.equal(result.instructions.length, 2);
      assert.equal(result.instructions[0].type, 'removeAttr');
      assert.equal(result.instructions[0].payload.name, 'data-testid');
      assert.equal(result.instructions[1].payload.name, 'title');
    });

    it('should compile multiple valid operations in deterministic order', () => {
      const testPlan = createTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } },
        { op: 'addClass', target: 'e2', class: 'first' },
        { op: 'setAttr', target: 'e3', attrs: { 'data-testid': '1' } },
        { op: 'style', target: 'e1', set: { fontSize: '14px' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 4);
      // Order should be preserved (0, 1, 2, 3)
      assert.equal(result.instructions[0].order, 0);
      assert.equal(result.instructions[1].order, 1);
      assert.equal(result.instructions[2].order, 2);
      assert.equal(result.instructions[3].order, 3);
    });

    it('should preserve CSS property names in camelCase (as used by engine)', () => {
      const testPlan = createTestPlan([
        { op: 'style', target: 'e1', set: { backgroundColor: '#fff', fontSize: '14px', marginTop: '10px' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.ok('backgroundColor' in result.instructions[0].payload);
      assert.ok('fontSize' in result.instructions[0].payload);
      assert.ok('marginTop' in result.instructions[0].payload);
    });

    it('should handle data-* allowlisted attributes', () => {
      const testPlan = createTestPlan([
        { op: 'setAttr', target: 'e1', attrs: { 'data-testid': 'test-value', 'data-cy': 'cy-value' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 2);
      assert.ok(result.instructions.some(i => i.payload.name === 'data-testid'));
      assert.ok(result.instructions.some(i => i.payload.name === 'data-cy'));
    });

    it('should handle aria-* attributes', () => {
      const testPlan = createTestPlan([
        { op: 'setAttr', target: 'e1', attrs: { 'aria-expanded': 'true', 'aria-hidden': 'false' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 2);
      assert.ok(result.instructions.some(i => i.payload.name === 'aria-expanded'));
      assert.ok(result.instructions.some(i => i.payload.name === 'aria-hidden'));
    });
  });

  // -------------------------------------------------------------------------
  // Missing Targets Tests (Compiler-specific: target existence in blueprint)
  // -------------------------------------------------------------------------

  describe('Missing Targets (Blueprint Lookup)', () => {
    it('should reject operation with non-existent target ID (valid format but not in blueprint)', () => {
      // Use valid format e\d+ but not in blueprint
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e999', set: { color: 'red' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(result.instructions.length, 0);
      assert.equal(findDiagnostic(result.diagnostics, 'TARGET_NOT_FOUND')?.code, 'TARGET_NOT_FOUND');
      assert.match(findDiagnostic(result.diagnostics, 'TARGET_NOT_FOUND')?.message || '', /e999/);
    });

    it('should continue processing other operations when one target is missing', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e999', set: { color: 'red' } },
        { op: 'addClass', target: 'e2', class: 'valid' }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false); // Has errors
      assert.equal(result.instructions.length, 1); // Second operation still compiled
      assert.equal(result.instructions[0].type, 'addClass');
      assert.equal(countDiagnostics(result.diagnostics, 'error'), 1);
    });

    it('should reject operations targeting protected frame nodes', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e5', set: { backgroundColor: '#000' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(result.instructions.length, 0);
      const error = findDiagnostic(result.diagnostics, 'PROTECTED_TARGET');
      assert.ok(error, 'Should emit PROTECTED_TARGET');
      assert.equal(error.targetId, 'e5');
      assert.equal(error.details.protectionReason, 'frame');
    });

    it('should reject operations targeting protected sensitive and editable nodes', () => {
      const bp = createTestBlueprint({
        nodes: {
          e1: { t: 'body', c: ['e2', 'e3'] },
          e2: { t: 'input', p: 'sensitive' },
          e3: { t: 'div', p: 'editable' }
        }
      });
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e2', set: { color: 'red' } },
        { op: 'addClass', target: 'e3', class: 'highlight' }
      ]);
      const result = compilePlan(testPlan, bp);

      assert.equal(result.success, false);
      assert.equal(result.instructions.length, 0);
      const protectedErrors = result.diagnostics.filter(d => d.code === 'PROTECTED_TARGET');
      assert.equal(protectedErrors.length, 2);
      assert.equal(protectedErrors[0].details.protectionReason, 'sensitive');
      assert.equal(protectedErrors[1].details.protectionReason, 'editable');
    });
  });

  // -------------------------------------------------------------------------
  // CSS Value Validation Tests (Compiler-specific: beyond property names)
  // -------------------------------------------------------------------------

  describe('CSS Value Validation', () => {
    it('should reject empty CSS value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: '' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE')?.code, 'INVALID_CSS_VALUE');
    });

    it('should reject non-string CSS value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 123 } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE')?.code, 'INVALID_CSS_VALUE');
    });

    it('should reject CSS expression() as invalid value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { width: 'expression(alert(1))' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
      assert.ok(error, 'Should have INVALID_CSS_VALUE error');
      assert.match(error.message, /expression/);
    });

    it('should reject javascript: URL as invalid value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { backgroundImage: 'url(javascript:alert(1))' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
      assert.ok(error, 'Should have INVALID_CSS_VALUE error');
      assert.match(error.message, /javascript:/);
    });

    it('should reject onload= in CSS value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { background: 'onload=alert(1)' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
      assert.ok(error, 'Should have INVALID_CSS_VALUE error');
      assert.match(error.message, /Event handlers in CSS values are prohibited/);
    });

    it('should reject onerror= in CSS value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { background: 'onerror=alert(1)' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
      assert.ok(error, 'Should have INVALID_CSS_VALUE error');
      assert.match(error.message, /Event handlers in CSS values are prohibited/);
    });

    it('should reject onclick= in CSS value', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { background: 'onclick=alert(1)' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
      assert.ok(error, 'Should have INVALID_CSS_VALUE error');
      assert.match(error.message, /Event handlers in CSS values are prohibited/);
    });

    it('should reject mixed-case dangerous patterns', () => {
      const testCases = [
        { prop: 'width', value: 'ExPrEsSiOn(alert(1))', pattern: /expression/ },
        { prop: 'background', value: 'JaVaScRiPt:alert(1)', pattern: /javascript:/ },
        { prop: 'background', value: 'OnLoAd=alert(1)', pattern: /Event handlers in CSS values are prohibited/ },
        { prop: 'background', value: 'OnErRoR=alert(1)', pattern: /Event handlers in CSS values are prohibited/ },
        { prop: 'background', value: 'OnClIcK=alert(1)', pattern: /Event handlers in CSS values are prohibited/ },
      ];

      for (const tc of testCases) {
        const testPlan = createCompilerTestPlan([
          { op: 'style', target: 'e1', set: { [tc.prop]: tc.value } }
        ]);
        const result = compilePlan(testPlan, blueprint);
        assert.equal(result.success, false, `Should reject ${tc.value}`);
        const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
        assert.ok(error, `Should have INVALID_CSS_VALUE for ${tc.value}`);
        assert.match(error.message, tc.pattern, `Message should match ${tc.pattern} for ${tc.value}`);
      }
    });

    it('should reject CSS hexadecimal escape variants of dangerous tokens', () => {
      // Escape terminated by non-hex digit: \65 = 'e', x is not hex -> \65xpression = expression
      const escapeExpr = '\\65xpression(alert(1))';
      // Escape terminated by whitespace: \6A = 'j', space consumed -> \6A avascript: = javascript:
      const escapeJs = '\\6A avascript:alert(1)';

      const testCases = [
        { prop: 'width', value: escapeExpr, pattern: /expression/ },
        { prop: 'backgroundImage', value: escapeJs, pattern: /javascript:/ },
      ];

      for (const tc of testCases) {
        const testPlan = createCompilerTestPlan([
          { op: 'style', target: 'e1', set: { [tc.prop]: tc.value } }
        ]);
        const result = compilePlan(testPlan, blueprint);
        assert.equal(result.success, false, `Should reject escaped ${tc.value}`);
        const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
        assert.ok(error, `Should have INVALID_CSS_VALUE for escaped ${tc.value}`);
        assert.match(error.message, tc.pattern, `Message should match ${tc.pattern}`);
      }
    });

    it('should reject operation with no valid CSS properties after filtering', () => {
      // Use properties in allowlist but with invalid values
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 123, backgroundColor: '' } } // Both invalid values
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'NO_VALID_STYLE_PROPERTIES')?.code, 'NO_VALID_STYLE_PROPERTIES');
    });

    it('should allow all properties in ALLOWED_STYLE_PROPERTIES', () => {
      const allowedSample = ['color', 'backgroundColor', 'fontSize', 'margin', 'padding', 'display', 'position', 'zIndex'];
      const payload = {};
      for (const prop of allowedSample) {
        payload[prop] = 'test';
      }
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: payload }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(Object.keys(result.instructions[0].payload).length, allowedSample.length);
    });

    it('should allow legitimate CSS functions: calc(), var(), gradients, transforms, safe URLs', () => {
      const legitimateValues = {
        'width': 'calc(100% - 20px)',
        'fontSize': 'clamp(1rem, 5vw, 3rem)',
        'color': 'rgb(255, 0, 0)',
        'background': 'linear-gradient(to right, red, blue)',
        'background': 'radial-gradient(circle, #fff, #000)',
        'background': 'repeating-linear-gradient(45deg, red, red 10px, blue 10px, blue 20px)',
        'transform': 'translate(10px, 20px) rotate(45deg) scale(1.5)',
        'backgroundImage': 'url("https://example.com/image.png")',
        'backgroundImage': 'url(/path/to/font.woff2)',
        'color': 'var(--primary-color)',
        'color': 'var(--spacing, 1rem)',
        'margin': 'env(safe-area-inset-top)',
        'width': 'max(50%, 300px)',
        'width': 'min(100%, 500px)',
      };

      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: legitimateValues }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true, 'All legitimate CSS values should be accepted');
      assert.equal(Object.keys(result.instructions[0].payload).length, Object.keys(legitimateValues).length);
    });
  });

  // -------------------------------------------------------------------------
  // Conflict Detection Tests (Compiler-specific)
  // -------------------------------------------------------------------------

  describe('Conflict Detection', () => {
    it('should warn on multiple style operations on same target', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } },
        { op: 'style', target: 'e1', set: { backgroundColor: 'blue' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true); // Warnings don't fail
      assert.equal(result.instructions.length, 2);
      const warning = findDiagnostic(result.diagnostics, 'CONFLICT_MULTIPLE_STYLE');
      assert.ok(warning, 'Should have CONFLICT_MULTIPLE_STYLE warning');
      assert.equal(warning.level, 'warning');
    });

    it('should warn once on addClass and removeClass for same class (deduplicated)', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'addClass', target: 'e1', class: 'highlight' },
        { op: 'removeClass', target: 'e1', class: 'highlight' }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      const warnings = result.diagnostics.filter(d => d.code === 'CONFLICT_CLASS_TOGGLE');
      assert.equal(warnings.length, 1, 'One logical class toggle conflict should emit exactly one warning');
      assert.equal(warnings[0].operationIndex, 0);
    });

    it('should warn on duplicate setAttr for same attribute', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'setAttr', target: 'e1', attrs: { 'data-testid': 'first' } },
        { op: 'setAttr', target: 'e1', attrs: { 'data-testid': 'second' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      const warning = findDiagnostic(result.diagnostics, 'CONFLICT_DUPLICATE_ATTR');
      assert.ok(warning, 'Should have CONFLICT_DUPLICATE_ATTR warning');
    });

    it('should warn once on setAttr and removeAttr for same attribute even with multiple setAttr ops', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'setAttr', target: 'e1', attrs: { 'data-testid': 'value' } },
        { op: 'setAttr', target: 'e1', attrs: { 'data-testid': 'value2' } },
        { op: 'removeAttr', target: 'e1', attrs: ['data-testid'] }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      const warnings = result.diagnostics.filter(d => d.code === 'CONFLICT_ATTR_SET_REMOVE');
      assert.equal(warnings.length, 1, 'One logical setAttr/removeAttr conflict should emit exactly one warning');
    });

    it('should not warn on different classes for addClass/removeClass', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'addClass', target: 'e1', class: 'class-a' },
        { op: 'removeClass', target: 'e1', class: 'class-b' }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      const warning = findDiagnostic(result.diagnostics, 'CONFLICT_CLASS_TOGGLE');
      assert.ok(!warning, 'Should not have CONFLICT_CLASS_TOGGLE for different classes');
    });
  });

  // -------------------------------------------------------------------------
  // Invalid Blueprint Tests (Inspector v0.1 Schema)
  // -------------------------------------------------------------------------

  describe('Invalid Blueprint', () => {
    it('should reject null blueprint', () => {
      const result = compilePlan(plan, null);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'INVALID_BLUEPRINT')?.code, 'INVALID_BLUEPRINT');
      assert.deepEqual(result.global, {});
    });

    it('should reject legacy synthetic blueprint without nodes map', () => {
      const legacyBlueprint = { inspectionId: 'test', timestamp: Date.now(), url: 'https://example.com/', elements: [{ id: 'e1' }] };
      const result = compilePlan(plan, legacyBlueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'INVALID_BLUEPRINT')?.code, 'INVALID_BLUEPRINT');
    });

    it('should reject blueprint with array or non-object nodes', () => {
      const arrayNodes = createTestBlueprint({ nodes: [{ t: 'body' }] });
      const stringNodes = createTestBlueprint({ nodes: 'not-an-object' });

      assert.equal(findDiagnostic(compilePlan(plan, arrayNodes).diagnostics, 'INVALID_BLUEPRINT')?.code, 'INVALID_BLUEPRINT');
      assert.equal(findDiagnostic(compilePlan(plan, stringNodes).diagnostics, 'INVALID_BLUEPRINT')?.code, 'INVALID_BLUEPRINT');
    });

    it('should reject blueprint with empty nodes map', () => {
      const emptyBlueprint = createTestBlueprint({ root: null, nodes: {} });
      const result = compilePlan(plan, emptyBlueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'EMPTY_BLUEPRINT')?.code, 'EMPTY_BLUEPRINT');
    });

    it('should reject blueprint with malformed node entries', () => {
      const malformedBlueprint = createTestBlueprint({
        nodes: { e1: 'not-a-node-object' }
      });
      const result = compilePlan(plan, malformedBlueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'INVALID_BLUEPRINT')?.code, 'INVALID_BLUEPRINT');
    });

    it('should reject blueprint whose root does not exist in nodes', () => {
      const badRootBlueprint = createTestBlueprint({ root: 'e999' });
      const result = compilePlan(plan, badRootBlueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'INVALID_BLUEPRINT')?.code, 'INVALID_BLUEPRINT');
    });
  });

  // -------------------------------------------------------------------------
  // Custom CSS Properties — V1 Status
  // -------------------------------------------------------------------------
  // Inline custom properties (--) in operation.set are DEFERRED to V2.
  // validatePlan() rejects them because they are not in ALLOWED_STYLE_PROPERTIES.
  // V1 supports:
  //   - global.cssVariables in the plan for defining custom properties
  //   - Standard CSS properties referencing variables via var(--name)
  // The following tests verify that validatePlan rejects inline --* properties.

  describe('Custom CSS Properties (Deferred to V2)', () => {
    it('should reject inline custom properties in operation.set at plan validation', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { '--primary-color': '#ff0000' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED');
      assert.ok(error, 'Should have PLAN_VALIDATION_FAILED');
      assert.match(error.message, /disallowed CSS property "--primary-color"/);
    });

    it('should reject multiple inline custom properties in operation.set', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { '--primary-color': '#ff0000', '--spacing': '1rem' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED');
      assert.ok(error, 'Should have PLAN_VALIDATION_FAILED');
      assert.match(error.message, /disallowed CSS property/);
    });
  });

  // -------------------------------------------------------------------------
  // Global Transformations Tests (colorScheme & cssVariables)
  // V1 supports global.cssVariables for defining custom properties.
  // Standard CSS properties can reference them via var(--name).
  // -------------------------------------------------------------------------

  describe('Global CSS Variables & colorScheme', () => {
    it('should preserve global.cssVariables and valid var(--name) reference', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'var(--primary)' } }
      ]);
      testPlan.global = { cssVariables: { '--primary': ' #ff0000 ' } };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.deepEqual(result.global, { cssVariables: { '--primary': '#ff0000' } });
      assert.equal(result.instructions[0].payload.color, 'var(--primary)');
      assert.equal(result.blueprintMetadata.elementCount, 6);
    });

    it('should preserve global.colorScheme', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { backgroundColor: '#111827' } }
      ]);
      testPlan.global = { colorScheme: 'dark' };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.deepEqual(result.global, { colorScheme: 'dark' });
    });

    it('should succeed for a global-only plan with empty operations', () => {
      const testPlan = {
        version: PLAN_VERSION,
        intent: 'Apply dark palette tokens',
        global: {
          colorScheme: 'dark',
          cssVariables: { '--bg': '#0f172a', '--fg': '#f8fafc' }
        },
        operations: []
      };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 0);
      assert.deepEqual(result.global, {
        colorScheme: 'dark',
        cssVariables: { '--bg': '#0f172a', '--fg': '#f8fafc' }
      });
    });

    it('should reject invalid CSS variable names without -- prefix', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } }
      ]);
      testPlan.global = { cssVariables: { primary: '#ff0000' } };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED')?.code, 'PLAN_VALIDATION_FAILED');
    });

    it('should reject malformed CSS variable names starting with --', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } }
      ]);
      testPlan.global = { cssVariables: { '--': '#ff0000', '--bad;name': '#000' } };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const nameErrors = result.diagnostics.filter(d => d.code === 'PLAN_VALIDATION_FAILED');
      assert.equal(nameErrors.length, 2);
      assert.ok(nameErrors.some(d => d.message.includes('"--"')));
      assert.ok(nameErrors.some(d => d.message.includes('"--bad;name"')));
      assert.equal(result.global.cssVariables, undefined);
    });

    it('should reject dangerous CSS variable values (expression, javascript:, event handlers, escapes)', () => {
      const dangerousValues = [
        'expression(alert(1))',
        'url(javascript:alert(1))',
        '\\65xpression(alert(1))',
        'onclick=alert(1)',
        ''
      ];

      for (const badValue of dangerousValues) {
        const testPlan = createCompilerTestPlan([
          { op: 'style', target: 'e1', set: { color: 'red' } }
        ]);
        testPlan.global = { cssVariables: { '--bad': badValue } };
        const result = compilePlan(testPlan, blueprint);

        assert.equal(result.success, false, `Should reject global CSS variable value: ${badValue}`);
        const error = findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED');
        assert.ok(error, `Expected PLAN_VALIDATION_FAILED for: ${badValue}`);
        assert.match(error.message, /Invalid value for CSS variable "--bad"/);
        assert.equal(result.global.cssVariables, undefined);
      }
    });

    it('should reject invalid global.colorScheme', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } }
      ]);
      testPlan.global = { colorScheme: 'neon' };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED')?.code, 'PLAN_VALIDATION_FAILED');
    });
  });

  // -------------------------------------------------------------------------
  // Attribute Allowlist Alignment Tests
  // -------------------------------------------------------------------------

  describe('Attribute Allowlist Enforcement', () => {
    it('should reject non-allowlisted data-* and aria-* attributes consistently', () => {
      for (const attr of ['data-custom-unlisted', 'aria-unlisted', 'onclick']) {
        const setPlan = createCompilerTestPlan([
          { op: 'setAttr', target: 'e1', attrs: { [attr]: 'value' } }
        ]);
        const removePlan = createCompilerTestPlan([
          { op: 'removeAttr', target: 'e1', attrs: [attr] }
        ]);

        const setResult = compilePlan(setPlan, blueprint);
        const removeResult = compilePlan(removePlan, blueprint);

        assert.equal(setResult.success, false, `setAttr should reject ${attr}`);
        assert.equal(removeResult.success, false, `removeAttr should reject ${attr}`);
        assert.ok(setResult.diagnostics.some(d => d.message.includes('disallowed attribute')), `Expected disallowed diagnostic for ${attr}`);
        assert.ok(removeResult.diagnostics.some(d => d.message.includes('disallowed attribute')), `Expected disallowed diagnostic for ${attr}`);
      }
    });
  });

  // -------------------------------------------------------------------------
  // JSON Serialization Tests
  // -------------------------------------------------------------------------

  describe('JSON Serialization', () => {
    it('should serialize compile result to JSON', () => {
      const result = compilePlan(plan, blueprint);
      const json = serializeCompileResult(result);

      assert.ok(typeof json === 'string');
      assert.ok(json.length > 0);

      // Should be valid JSON
      const parsed = JSON.parse(json);
      assert.equal(parsed.success, result.success);
      assert.equal(parsed.instructions.length, result.instructions.length);
      assert.deepEqual(parsed.global, result.global);
    });

    it('should deserialize JSON back to compile result including global and metadata', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'var(--fg)' } }
      ]);
      testPlan.global = {
        colorScheme: 'dark',
        cssVariables: { '--bg': '#111827', '--fg': '#f9fafb' }
      };
      const result = compilePlan(testPlan, blueprint);
      const json = serializeCompileResult(result);
      const deserialized = deserializeCompileResult(json);

      assert.equal(deserialized.success, result.success);
      assert.equal(deserialized.instructions.length, result.instructions.length);
      assert.deepEqual(deserialized.instructions[0], result.instructions[0]);
      assert.deepEqual(deserialized.global, result.global);
      assert.deepEqual(deserialized.diagnostics, result.diagnostics);
      assert.deepEqual(deserialized.blueprintMetadata, result.blueprintMetadata);
    });

    it('should reject deserialized compile result missing global field', () => {
      const result = compilePlan(plan, blueprint);
      const parsed = JSON.parse(serializeCompileResult(result));
      delete parsed.global;

      assert.throws(() => deserializeCompileResult(JSON.stringify(parsed)), /global/);
    });

    it('should reject deserialized compile result with invalid global.colorScheme', () => {
      const result = compilePlan(plan, blueprint);
      const parsed = JSON.parse(serializeCompileResult(result));
      parsed.global = { colorScheme: 'purple' };

      assert.throws(() => deserializeCompileResult(JSON.stringify(parsed)), /colorScheme/);
    });

    it('should reject deserialized compile result with invalid global.cssVariables key', () => {
      const result = compilePlan(plan, blueprint);
      const parsed = JSON.parse(serializeCompileResult(result));
      parsed.global = { cssVariables: { 'not-a-var': '#fff' } };

      assert.throws(() => deserializeCompileResult(JSON.stringify(parsed)), /cssVariables/);
    });

    it('should reject deserialized compile result with dangerous global.cssVariables values', () => {
      const result = compilePlan(plan, blueprint);
      for (const badValue of ['expression(alert(1))', 'url(javascript:alert(1))', '\\65xpression(alert(1))', 'onclick=alert(1)', '']) {
        const parsed = JSON.parse(serializeCompileResult(result));
        parsed.global = { cssVariables: { '--primary': badValue } };

        assert.throws(() => deserializeCompileResult(JSON.stringify(parsed)), /global\.cssVariables\.--primary/);
      }
    });

    it('should reject deserialized compile result with dangerous CSS values in style instructions', () => {
      const result = compilePlan(plan, blueprint);
      for (const badValue of ['expression(alert(1))', 'url(javascript:alert(1))', '\\6A avascript:alert(1)', 'onerror=alert(1)', '']) {
        const parsed = JSON.parse(serializeCompileResult(result));
        parsed.instructions[0].payload = { color: badValue };

        assert.throws(() => deserializeCompileResult(JSON.stringify(parsed)), /instructions\[0\]\.payload\.color/);
      }
    });

    it('should reject deserialized compile result with disallowed or V2 inline custom style properties', () => {
      const result = compilePlan(plan, blueprint);
      for (const badProp of ['behavior', '--inline-v2']) {
        const parsed = JSON.parse(serializeCompileResult(result));
        parsed.instructions[0].payload = { [badProp]: '#ff0000' };

        assert.throws(() => deserializeCompileResult(JSON.stringify(parsed)), /disallowed CSS property/);
      }
    });

    it('should reject deserialized compile result with tampered instruction metadata or payloads', () => {
      const base = JSON.parse(serializeCompileResult(compilePlan(plan, blueprint)));

      const badType = structuredClone(base);
      badType.instructions[0].type = 'evalJs';
      assert.throws(() => deserializeCompileResult(JSON.stringify(badType)), /unsupported operation type/);

      const badTarget = structuredClone(base);
      badTarget.instructions[0].targetId = 'not-an-id';
      assert.throws(() => deserializeCompileResult(JSON.stringify(badTarget)), /targetId/);

      const badOrder = structuredClone(base);
      badOrder.instructions[0].order = -1;
      assert.throws(() => deserializeCompileResult(JSON.stringify(badOrder)), /non-negative integer/);

      const emptyStyle = structuredClone(base);
      emptyStyle.instructions[0].payload = {};
      assert.throws(() => deserializeCompileResult(JSON.stringify(emptyStyle)), /at least one property/);

      const badClass = structuredClone(base);
      badClass.instructions[1].payload = { className: '123bad' };
      assert.throws(() => deserializeCompileResult(JSON.stringify(badClass)), /className/);

      const badAttrPlan = createCompilerTestPlan([
        { op: 'setAttr', target: 'e1', attrs: { 'aria-label': 'Ok' } },
        { op: 'removeAttr', target: 'e1', attrs: ['aria-hidden'] }
      ]);
      const attrResult = JSON.parse(serializeCompileResult(compilePlan(badAttrPlan, blueprint)));
      attrResult.instructions[0].payload.name = 'onclick';
      assert.throws(() => deserializeCompileResult(JSON.stringify(attrResult)), /not in allowlist/);

      const badRemoveAttr = JSON.parse(serializeCompileResult(compilePlan(badAttrPlan, blueprint)));
      badRemoveAttr.instructions[1].payload.name = 'data-unlisted';
      assert.throws(() => deserializeCompileResult(JSON.stringify(badRemoveAttr)), /not in allowlist/);
    });

    it('should round-trip all valid operation types including removeAttr and var(--name)', () => {
      const allOpsPlan = {
        version: PLAN_VERSION,
        intent: 'Full round-trip test',
        global: { colorScheme: 'dark', cssVariables: { '--accent': '#38bdf8' } },
        operations: [
          { op: 'style', target: 'e1', set: { color: 'var(--accent)' } },
          { op: 'addClass', target: 'e2', class: 'accent-btn' },
          { op: 'removeClass', target: 'e2', class: 'legacy-btn' },
          { op: 'setAttr', target: 'e3', attrs: { 'aria-label': 'Label' } },
          { op: 'removeAttr', target: 'e4', attrs: ['aria-hidden', 'tabindex'] }
        ]
      };
      const result = compilePlan(allOpsPlan, blueprint);
      assert.equal(result.success, true);

      const deserialized = deserializeCompileResult(serializeCompileResult(result));
      assert.deepEqual(deserialized, result);
    });

    it('should produce serializable instructions (no functions, symbols, etc.)', () => {
      const result = compilePlan(plan, blueprint);

      // This should not throw
      const json = JSON.stringify(result);
      const parsed = JSON.parse(json);

      assert.ok(Array.isArray(parsed.instructions));
      assert.ok(typeof parsed.global === 'object');
      assert.ok(Array.isArray(parsed.diagnostics));
    });

    it('should preserve instruction order in serialization', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } },
        { op: 'addClass', target: 'e2', class: 'second' }
      ]);
      const result = compilePlan(testPlan, blueprint);
      const json = serializeCompileResult(result);
      const deserialized = deserializeCompileResult(json);

      assert.equal(deserialized.instructions[0].type, 'style');
      assert.equal(deserialized.instructions[1].type, 'addClass');
      assert.equal(deserialized.instructions[0].order, 0);
      assert.equal(deserialized.instructions[1].order, 1);
    });
  });

  // -------------------------------------------------------------------------
  // Blueprint Metadata Tests (Inspector v0.1)
  // -------------------------------------------------------------------------

  describe('Blueprint Metadata Preservation', () => {
    it('should preserve version, epoch, host, title, viewport, colorScheme, and root from blueprint', () => {
      const customBlueprint = createTestBlueprint({
        v: '0.1',
        root: 'e1',
        meta: {
          host: 'docs.example.org',
          title: 'Docs Home',
          epoch: 7,
          viewport: [1280, 720],
          colorScheme: 'dark'
        }
      });
      const result = compilePlan(plan, customBlueprint);

      assert.equal(result.success, true);
      assert.equal(result.blueprintMetadata.version, '0.1');
      assert.equal(result.blueprintMetadata.epoch, 7);
      assert.equal(result.blueprintMetadata.host, 'docs.example.org');
      assert.equal(result.blueprintMetadata.title, 'Docs Home');
      assert.deepEqual(result.blueprintMetadata.viewport, [1280, 720]);
      assert.equal(result.blueprintMetadata.colorScheme, 'dark');
      assert.equal(result.blueprintMetadata.root, 'e1');
    });

    it('should preserve node count from blueprint.nodes', () => {
      const customBlueprint = createTestBlueprint({
        root: 'e1',
        nodes: {
          e1: { t: 'body', c: ['e2', 'e3', 'e4', 'e5'] },
          e2: { t: 'header' },
          e3: { t: 'main' },
          e4: { t: 'aside' },
          e5: { t: 'footer' }
        }
      });
      const result = compilePlan(plan, customBlueprint);

      assert.equal(result.blueprintMetadata.elementCount, 5);
    });

    it('should accept real Inspector-shaped blueprint without diag (toPlannerView output)', () => {
      const plannerViewBlueprint = {
        v: '0.1',
        meta: {
          host: 'shop.example.com',
          title: 'Catalog',
          dir: 'ltr',
          viewport: [1440, 900],
          scroll: [0, 0],
          docSize: [1440, 3200],
          epoch: 3,
          colorScheme: 'light',
          rootVars: { '--brand': '#2563eb' }
        },
        limits: { maxNodes: 1500, maxDepth: 60, maxMs: 250, nodesVisited: 4, nodesKept: 3, totalElements: 4 },
        warnings: [],
        root: 'e1',
        nodes: {
          e1: { t: 'body', c: ['e2', 'e12'], bx: [0, 0, 1440, 3200], st: 's1' },
          e2: { t: 'header', r: 'banner', bx: [0, 0, 1440, 64], pos: 'sticky', st: 's1' },
          e12: { t: 'main', r: 'main', bx: [0, 64, 1440, 2000], st: 's1' }
        },
        styles: {
          s1: { display: 'block', font: 'Inter', fs: 16, fw: 400, color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)' }
        },
        overview: {
          pageSummary: { regionCount: 2, groupCount: 0, hasHeader: true, hasFooter: false, hasSidebar: false, hasMainContent: true },
          regions: [],
          groups: []
        },
        inferred: {
          regions: [{ id: 'r1', role: 'banner', kind: 'banner', nodes: ['e2'], conf: 0.9, ev: ['role:banner'], bg: 'rgb(255, 255, 255)' }],
          groups: []
        }
      };
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e12', set: { backgroundColor: 'var(--surface)' } }
      ]);
      testPlan.global = {
        colorScheme: 'dark',
        cssVariables: { '--surface': '#0f172a' }
      };
      const result = compilePlan(testPlan, plannerViewBlueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions[0].targetId, 'e12');
      assert.deepEqual(result.global, {
        colorScheme: 'dark',
        cssVariables: { '--surface': '#0f172a' }
      });
      assert.equal(result.blueprintMetadata.epoch, 3);
      assert.equal(result.blueprintMetadata.host, 'shop.example.com');
      assert.equal(result.blueprintMetadata.elementCount, 3);
    });
  });

  // -------------------------------------------------------------------------
  // Edge Cases and Additional Coverage
  // -------------------------------------------------------------------------

  describe('Edge Cases', () => {
    it('should reject uppercase attribute names consistently with validatePlan', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'setAttr', target: 'e1', attrs: { 'DATA-TESTID': 'value' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED')?.code, 'PLAN_VALIDATION_FAILED');
    });

    it('should handle class names with hyphens and underscores', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'addClass', target: 'e1', class: 'my-class_name' }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions[0].payload.className, 'my-class_name');
    });

    it('should reject CSS values exceeding maximum length (2000 chars)', () => {
      const longValue = 'a'.repeat(2001); // Exceeds 2000 char limit
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { fontSize: longValue } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, false);
      const error = findDiagnostic(result.diagnostics, 'INVALID_CSS_VALUE');
      assert.ok(error, 'Should have INVALID_CSS_VALUE error');
      assert.match(error.message, /exceeds maximum length/);
    });

    it('should allow CSS values up to 2000 chars', () => {
      const longValue = 'a'.repeat(2000); // Exactly at limit
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { fontSize: longValue } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      // No warning for values at or under limit
      const warning = findDiagnostic(result.diagnostics, 'CSS_VALUE_WARNING');
      assert.ok(!warning, 'Should not warn on value at limit');
    });

    it('should handle CSS escape sequences that do not form dangerous patterns', () => {
      // Legitimate CSS escapes: \20 = space, \2E = ., \3A = :
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: {
          'fontFamily': '\\2E\\2E\\2E', // '...' (three dots)
          'background': '\\3A\\20test', // ': test'
        }}
      ]);
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true, 'Legitimate CSS escapes should be accepted');
      // Values should be stored as-is (original, not decoded)
      assert.equal(result.instructions[0].payload.fontFamily, '\\2E\\2E\\2E');
      assert.equal(result.instructions[0].payload.background, '\\3A\\20test');
    });

    it('should include operationIndex in diagnostics', () => {
      // Use valid target format that passes validatePlan but not in blueprint
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } },
        { op: 'style', target: 'e999', set: { color: 'blue' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      const error = findDiagnostic(result.diagnostics, 'TARGET_NOT_FOUND');
      assert.ok(error);
      assert.equal(error.operationIndex, 1); // Second operation (0-indexed)
    });

    it('should include targetId in diagnostics when available', () => {
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e999', set: { color: 'red' } }
      ]);
      const result = compilePlan(testPlan, blueprint);

      const error = findDiagnostic(result.diagnostics, 'TARGET_NOT_FOUND');
      assert.ok(error);
      assert.equal(error.targetId, 'e999');
    });

    it('should handle plan with extra properties gracefully', () => {
      const testPlan = {
        version: PLAN_VERSION,
        intent: 'Test',
        global: {},
        operations: [{ op: 'style', target: 'e1', set: { color: 'red' } }],
        extraField: 'ignored',
        metadata: { source: 'test' }
      };
      const result = compilePlan(testPlan, blueprint);

      assert.equal(result.success, true);
      assert.equal(result.instructions.length, 1);
    });

    it('should handle minimal Inspector blueprint node records', () => {
      const minimalBlueprint = {
        v: '0.1',
        meta: { host: 'minimal.example.com', epoch: 1 },
        root: 'e1',
        nodes: { e1: { t: 'body' } }
      };
      const testPlan = createCompilerTestPlan([
        { op: 'style', target: 'e1', set: { color: 'red' } }
      ]);
      const result = compilePlan(testPlan, minimalBlueprint);

      assert.equal(result.success, true);
      assert.equal(result.blueprintMetadata.elementCount, 1);
      assert.equal(result.blueprintMetadata.epoch, 1);
    });

    it('should not reject attribute values containing ordinary text like javascript: or onclick=', () => {
      // These are legitimate text values for data-* or aria-* attributes
      // The attribute NAME allowlist prevents actual event handlers
      const testCases = [
        { name: 'data-testid', value: 'This links to javascript:void(0) for fallback' },
        { name: 'aria-label', value: 'User clicked onclick handler' },
        { name: 'data-cy', value: 'const x = "javascript:alert(1)"' },
        { name: 'data-component', value: 'onload=initialize()' },
      ];

      for (const tc of testCases) {
        const testPlan = createCompilerTestPlan([
          { op: 'setAttr', target: 'e1', attrs: { [tc.name]: tc.value } }
        ]);
        const result = compilePlan(testPlan, blueprint);

        // Should succeed - only type and length validation, no substring checks
        assert.equal(result.success, true, `Should accept attribute value: ${tc.value}`);
        assert.equal(result.instructions[0].payload.value, tc.value);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Integration with validatePlan
  // -------------------------------------------------------------------------

  describe('Integration with validatePlan', () => {
    it('should use validatePlan for initial plan validation', () => {
      // Plan missing required fields - validatePlan will catch this
      const badPlan = { operations: [] }; // Missing version, intent
      const result = compilePlan(badPlan, blueprint);

      assert.equal(result.success, false);
      assert.equal(findDiagnostic(result.diagnostics, 'PLAN_VALIDATION_FAILED')?.code, 'PLAN_VALIDATION_FAILED');
    });

    it('should reject plan with empty style.set via validatePlan', () => {
      // This is caught by validatePlan first
      const badPlan = {
        version: PLAN_VERSION,
        intent: 'test',
        global: {},
        operations: [{ op: 'style', target: 'e1', set: {} }]
      };
      const result = compilePlan(badPlan, blueprint);

      assert.equal(result.success, false);
      assert.ok(countDiagnostics(result.diagnostics, 'error') > 0);
    });

    it('should reject plan with invalid class name via validatePlan', () => {
      const badPlan = {
        version: PLAN_VERSION,
        intent: 'test',
        global: {},
        operations: [{ op: 'addClass', target: 'e1', class: '123invalid' }]
      };
      const result = compilePlan(badPlan, blueprint);

      assert.equal(result.success, false);
      assert.ok(countDiagnostics(result.diagnostics, 'error') > 0);
    });
  });
});