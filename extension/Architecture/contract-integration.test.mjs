/**
 * contract-integration.test.mjs
 *
 * Cross-stage integration tests exercising the actual production functions:
 *   serialize() + toPlannerView()  (Page Inspector serializer)
 *   -> validatePlan()              (Plan Validator)
 *   -> compilePlan()               (Transformation Compiler)
 *   -> serializeCompileResult()    (Wire serialization)
 *   -> deserializeCompileResult()  (Hardened deserialization)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, toPlannerView } from './serialize.js';
import { validatePlan, PLAN_VERSION } from './transform-plan.js';
import {
  compilePlan,
  serializeCompileResult,
  deserializeCompileResult,
} from './transform-compiler.js';

function buildRealPlannerViewBlueprint() {
  const records = [
    {
      id: 'e1',
      tag: 'body',
      children: ['e2', 'e3', 'e4', 'e5'],
      bx: [0, 0, 1440, 1800],
      vis: 'visible',
      st: 's1',
      collapsed: false,
      drop: false,
    },
    {
      id: 'e2',
      tag: 'header',
      role: 'banner',
      children: ['e6'],
      bx: [0, 0, 1440, 64],
      vis: 'visible',
      pos: 'sticky',
      st: 's1',
      collapsed: false,
      drop: false,
    },
    {
      id: 'e3',
      tag: 'main',
      role: 'main',
      children: ['e7'],
      bx: [0, 64, 1440, 1600],
      vis: 'visible',
      st: 's1',
      collapsed: false,
      drop: false,
    },
    {
      id: 'e4',
      tag: 'iframe',
      protect: 'frame',
      children: [],
      bx: [24, 900, 560, 315],
      vis: 'visible',
      collapsed: false,
      drop: false,
    },
    {
      id: 'e5',
      tag: 'input',
      role: 'textbox',
      ik: 'password',
      protect: 'sensitive',
      children: [],
      bx: [24, 1250, 240, 40],
      vis: 'visible',
      collapsed: false,
      drop: false,
    },
    {
      id: 'e6',
      tag: 'button',
      role: 'button',
      ik: 'button',
      n: 'Toggle theme',
      children: [],
      bx: [1300, 12, 120, 40],
      vis: 'visible',
      st: 's2',
      collapsed: false,
      drop: false,
    },
    {
      id: 'e7',
      tag: 'h1',
      role: 'heading',
      lv: 1,
      tx: 'Welcome',
      tl: 7,
      children: [],
      bx: [24, 96, 320, 48],
      vis: 'visible',
      st: 's1',
      collapsed: false,
      drop: false,
    },
  ];

  const styles = {
    table: {
      s1: { display: 'block', font: 'system-ui', fs: 16, fw: 400, color: 'rgb(17, 24, 39)', bg: 'rgb(255, 255, 255)' },
      s2: { display: 'inline-block', font: 'system-ui', fs: 14, fw: 500, color: 'rgb(17, 24, 39)', bg: 'rgba(0, 0, 0, 0)' },
    },
    size: 2,
  };

  const rawBlueprint = serialize({
    records,
    stats: { visited: records.length, kept: records.length, elementsInRoot: records.length },
    warnings: [{ code: 'opaque-frame', node: 'e4' }],
    styles,
    timers: { measure: 0.4, style: 0.3, semantics: 0.2 },
    config: { maxNodes: 1500, maxDepth: 60, maxMs: 250 },
    meta: {
      host: 'integration.example.org',
      title: 'Integration Fixture',
      dir: 'ltr',
      viewport: [1440, 900],
      scroll: [0, 0],
      docSize: [1440, 1800],
      epoch: 5,
      colorScheme: 'light',
      rootVars: { '--existing': '#333' },
    },
    inferred: {
      regions: [
        { id: 'r1', role: 'banner', kind: 'banner', nodes: ['e2'], conf: 0.92, ev: ['role:banner'], bg: 'rgb(255, 255, 255)' },
        { id: 'r2', role: 'main', kind: 'main', nodes: ['e3'], conf: 0.95, ev: ['role:main'], bg: 'rgb(255, 255, 255)' },
      ],
      groups: [],
    },
  });

  // Return actual planner-view output (diag stripped)
  return toPlannerView(rawBlueprint);
}

describe('Real Inspector -> Validator -> Compiler -> Serialization Integration', () => {
  it('compiles and round-trips all five V1 ops plus global config from real serialize()/toPlannerView() output', () => {
    const blueprint = buildRealPlannerViewBlueprint();
    assert.equal('diag' in blueprint, false, 'toPlannerView() must strip diag');

    const plan = {
      version: PLAN_VERSION,
      intent: 'Apply dark theme and accessibility tweaks',
      global: {
        colorScheme: 'dark',
        cssVariables: { '--bg': '#0f172a', '--fg': '#f8fafc' },
      },
      operations: [
        { op: 'style', target: 'e1', set: { backgroundColor: 'var(--bg)', color: 'var(--fg)' } },
        { op: 'addClass', target: 'e6', class: 'theme-btn' },
        { op: 'removeClass', target: 'e6', class: 'legacy-btn' },
        { op: 'setAttr', target: 'e6', attrs: { 'aria-label': 'Switch theme' } },
        { op: 'removeAttr', target: 'e6', attrs: ['aria-hidden', 'tabindex'] },
      ],
    };

    const validation = validatePlan(plan);
    assert.equal(validation.valid, true, `Unexpected validation errors: ${validation.errors.join('; ')}`);

    const compiled = compilePlan(plan, blueprint);
    assert.equal(compiled.success, true);
    assert.equal(compiled.diagnostics.filter((d) => d.level === 'error').length, 0);
    assert.equal(compiled.instructions.length, 6);
    assert.deepEqual(compiled.global, {
      colorScheme: 'dark',
      cssVariables: { '--bg': '#0f172a', '--fg': '#f8fafc' },
    });
    assert.deepEqual(compiled.blueprintMetadata, {
      version: '0.1',
      epoch: 5,
      host: 'integration.example.org',
      title: 'Integration Fixture',
      viewport: [1440, 900],
      colorScheme: 'light',
      root: 'e1',
      elementCount: 7,
    });

    const roundTripped = deserializeCompileResult(serializeCompileResult(compiled));
    assert.deepEqual(roundTripped, compiled);
  });

  it('rejects operations targeting real protected nodes emitted by serialize()', () => {
    const blueprint = buildRealPlannerViewBlueprint();
    const plan = {
      version: PLAN_VERSION,
      intent: 'Attempt to style protected nodes',
      operations: [
        { op: 'style', target: 'e4', set: { backgroundColor: '#000' } }, // iframe (p: 'frame')
        { op: 'style', target: 'e5', set: { color: '#fff' } },           // password (p: 'sensitive')
      ],
    };

    assert.equal(validatePlan(plan).valid, true);

    const compiled = compilePlan(plan, blueprint);
    assert.equal(compiled.success, false);
    assert.equal(compiled.instructions.length, 0);
    const protectedErrors = compiled.diagnostics.filter((d) => d.code === 'PROTECTED_TARGET');
    assert.equal(protectedErrors.length, 2);
    assert.equal(protectedErrors[0].details.protectionReason, 'frame');
    assert.equal(protectedErrors[1].details.protectionReason, 'sensitive');
  });

  it('rejects operations targeting missing node IDs against real serialize() output', () => {
    const blueprint = buildRealPlannerViewBlueprint();
    const plan = {
      version: PLAN_VERSION,
      intent: 'Target a nonexistent element',
      operations: [
        { op: 'style', target: 'e999', set: { color: 'red' } },
      ],
    };

    assert.equal(validatePlan(plan).valid, true);

    const compiled = compilePlan(plan, blueprint);
    assert.equal(compiled.success, false);
    assert.equal(compiled.instructions.length, 0);
    const error = compiled.diagnostics.find((d) => d.code === 'TARGET_NOT_FOUND');
    assert.ok(error);
    assert.equal(error.targetId, 'e999');
  });

  it('compiles and round-trips a global-only plan with empty operations', () => {
    const blueprint = buildRealPlannerViewBlueprint();
    const plan = {
      version: PLAN_VERSION,
      intent: 'Define global dark theme tokens only',
      global: {
        colorScheme: 'dark',
        cssVariables: { '--surface': '#111827', '--text': '#f9fafb' },
      },
      operations: [],
    };

    assert.equal(validatePlan(plan).valid, true);

    const compiled = compilePlan(plan, blueprint);
    assert.equal(compiled.success, true);
    assert.equal(compiled.instructions.length, 0);
    assert.deepEqual(compiled.global, {
      colorScheme: 'dark',
      cssVariables: { '--surface': '#111827', '--text': '#f9fafb' },
    });

    const roundTripped = deserializeCompileResult(serializeCompileResult(compiled));
    assert.deepEqual(roundTripped, compiled);
    assert.equal(roundTripped.global.colorScheme, 'dark');
    assert.deepEqual(roundTripped.global.cssVariables, { '--surface': '#111827', '--text': '#f9fafb' });
  });

  it('rejects destructive preservation-policy plans against real serialize()/toPlannerView() output', () => {
    const blueprint = buildRealPlannerViewBlueprint();
    const plan = {
      version: PLAN_VERSION,
      intent: 'Hide main content and break button accessibility',
      operations: [
        { op: 'style', target: 'e7', set: { display: 'none' } },
        { op: 'removeAttr', target: 'e6', attrs: ['aria-label'] },
        { op: 'setAttr', target: 'e6', attrs: { tabindex: '-1' } },
      ],
    };

    assert.equal(validatePlan(plan).valid, true);

    const compiled = compilePlan(plan, blueprint);
    assert.equal(compiled.success, false);
    assert.ok(compiled.diagnostics.some((d) => d.code === 'DESTRUCTIVE_DISPLAY_NONE' && d.targetId === 'e7'));
    assert.ok(compiled.diagnostics.some((d) => d.code === 'UNVERIFIED_REMOVE_ACCESSIBLE_NAME' && d.targetId === 'e6'));
    assert.ok(compiled.diagnostics.some((d) => d.code === 'COMBINED_A11Y_NAME_AND_FOCUS_LOSS' && d.targetId === 'e6'));

    const roundTripped = deserializeCompileResult(serializeCompileResult(compiled));
    assert.deepEqual(roundTripped, compiled);
  });
});
