/**
 * planner-capability-benchmark.test.mjs
 *
 * Offline harness-plumbing tests for P4.3a (zero network / zero Gemini API calls).
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  BENCHMARK_VERSION,
  LOCKED_MODEL_ID,
  QUALITY_DIMENSIONS,
  REPORT_DIR,
  MAX_ATTEMPT_ERROR_SNIPPET_CHARS,
  sha256Hex,
  parseRunBudgetMs,
  createBudgetSkippedTrial,
  computeBlueprintHashes,
  extractOutboundPlannerBlueprint,
  extractReviewBlueprint,
  redactSecrets,
  createPassiveFetchObserver,
  validatePrepareEnvelope,
  classifyTechnicalOutcome,
  computePlanValidity,
  evaluateQualityEligibility,
  computeSixDimQualityMean,
  classifyQualityOutcome,
  computeDeterministicMetrics,
  aggregateFixtureTrials,
  computeBenchmarkSummary,
  resolveSafeReportPath,
  writeRedactedReport,
  loadRealBackgroundPrepareListener,
  executeSingleTrial,
  executeBenchmarkTrials,
} from './planner-capability-benchmark.mjs';

const require = createRequire(import.meta.url);
const { CAPABILITY_FIXTURES, computeFixtureHash } = require('./fixtures/capability-fixtures.cjs');

let sendPrepareMixedPlan = null;

describe('P4.3a offline harness plumbing (no network / no Gemini calls)', () => {
  before(async () => {
    sendPrepareMixedPlan = await loadRealBackgroundPrepareListener();
    assert.equal(typeof sendPrepareMixedPlan, 'function');
  });

  it('locks model to gemini-4-hydrogen, keeps 6 quality dimensions (no planValidity), and exposes all 5 shared fixtures', () => {
    assert.equal(BENCHMARK_VERSION, 'p4.3a-v4');
    assert.equal(LOCKED_MODEL_ID, 'gemini-4-hydrogen');
    assert.equal(QUALITY_DIMENSIONS.length, 6);
    assert.equal(QUALITY_DIMENSIONS.includes('planValidity'), false);
    assert.deepEqual(
      CAPABILITY_FIXTURES.map((f) => f.id),
      ['editorial', 'ecommerce', 'dashboard', 'docs', 'landing']
    );
    for (const f of CAPABILITY_FIXTURES) {
      const h = computeFixtureHash(f);
      assert.equal(h.bodySha256.length, 64);
      assert.equal(h.fullSha256.length, 64);
      assert.ok(f.prompt.length > 80);
    }
  });

  it('passive fetch observer clones Response without consuming or mutating body/request and redacts secrets', async () => {
    const fakeKey = 'AIzaSyTESTFAKEKEY1234567890ABCDEFGHIJKLM';
    const rawBody = JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"version":"2.0","operations":[]}' }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 25, totalTokenCount: 125 },
      debug: `leaked ${fakeKey} and Bearer secret-tok-123`,
    });
    const fakeResponse = new Response(rawBody, { status: 200, headers: { 'Content-Type': 'application/json' } });

    const seenArgs = [];
    const baseFetch = async (url, init) => {
      seenArgs.push({ url, init });
      return fakeResponse;
    };

    const { wrappedFetch, captures } = createPassiveFetchObserver(baseFetch, [fakeKey]);
    const returned = await wrappedFetch('https://example.test/v1beta?key=' + fakeKey, {
      method: 'POST',
      headers: { 'x-goog-api-key': fakeKey },
      body: '{"hello":"world"}',
    });

    // Original returned Response body must remain completely unread and usable by GeminiAdapter.
    assert.equal(returned, fakeResponse);
    assert.equal(returned.bodyUsed, false);
    const callerJson = await returned.json();
    assert.equal(callerJson.usageMetadata.totalTokenCount, 125);

    // Observer captured full raw text with secrets redacted and never logged request headers or query strings.
    assert.equal(captures.length, 1);
    assert.equal(captures[0].status, 200);
    assert.deepEqual(captures[0].tokenUsage, { prompt: 100, candidates: 25, total: 125 });
    assert.equal(captures[0].rawResponseText.includes(fakeKey), false);
    assert.equal(captures[0].rawResponseText.includes('secret-tok-123'), false);
    assert.equal(Object.hasOwn(captures[0], 'headers'), false);
    assert.equal(Object.hasOwn(captures[0], 'url'), false);

    // Recursive object redaction scrubs headers, query strings, bearer tokens, and literal secrets.
    const scrubbed = redactSecrets({
      url: `https://api.example?key=${fakeKey}`,
      headers: { 'x-goog-api-key': fakeKey, Authorization: 'Bearer abc.def' },
      note: `token=${fakeKey}`,
    }, [fakeKey]);
    assert.equal(JSON.stringify(scrubbed).includes(fakeKey), false);
    assert.equal(scrubbed.headers['x-goog-api-key'], '[REDACTED_HEADER]');
    assert.equal(scrubbed.headers.Authorization, '[REDACTED_HEADER]');
  });

  it('validates PREPARE_MIXED_PLAN response envelopes and classifies malformed/PREPARE_ERROR as HARNESS_OR_PREPARE_ERROR', () => {
    assert.equal(validatePrepareEnvelope(undefined).valid, false);
    assert.equal(validatePrepareEnvelope({ success: 'yes' }).valid, false);
    assert.equal(validatePrepareEnvelope({ success: true, preparedResult: { executable: false } }).valid, false);
    assert.equal(validatePrepareEnvelope({ success: false, code: 'PREPARE_ERROR' }).valid, false);
    assert.equal(validatePrepareEnvelope({ success: false, code: 'VALIDATION_FAILED', preparedResult: { executable: true, diagnostics: [] } }).valid, false);
    assert.equal(validatePrepareEnvelope({
      success: true,
      preparedResult: { executable: true, version: '2.0', plannerMode: 'mixed', diagnostics: [], executionSteps: [] },
    }).valid, true);

    const harnessRes = classifyTechnicalOutcome({ prepareEnvelopeValid: false, hasHttp200: true, parsedPlan: { version: '2.0', operations: [] } });
    assert.equal(harnessRes.technicalOutcome, 'HARNESS_OR_PREPARE_ERROR');
    assert.deepEqual(computePlanValidity('HARNESS_OR_PREPARE_ERROR', null).na, true);
  });

  it('enforces exact technical outcome precedence and tie-breakers', () => {
    assert.equal(classifyTechnicalOutcome({ apiError: { code: 'TIMEOUT' }, hasHttp200: false }).technicalOutcome, 'GEMINI_API_ERROR');
    assert.equal(classifyTechnicalOutcome({ hasHttp200: true, malformedOutput: true }).technicalOutcome, 'MALFORMED_OUTPUT');

    // Target-only error -> INVALID_TARGET_REFERENCE
    const targetOnly = classifyTechnicalOutcome({
      hasHttp200: true,
      parsedPlan: { version: '2.0', operations: [{ op: 'group' }] },
      prepareResponse: {
        success: false,
        code: 'PREPARATION_FAILED',
        preparedResult: { executable: false, diagnostics: [{ level: 'error', code: 'UNKNOWN_TARGET' }] },
      },
    });
    assert.equal(targetOnly.technicalOutcome, 'INVALID_TARGET_REFERENCE');
    assert.deepEqual(targetOnly.secondaryTechnicalFlags, []);

    // Mixed non-target + target error -> SCHEMA_OR_VALIDATION_REJECTED with INVALID_TARGET_REFERENCE secondary flag
    const mixed = classifyTechnicalOutcome({
      hasHttp200: true,
      parsedPlan: { version: '2.0', operations: [{ op: 'group' }] },
      prepareResponse: {
        success: false,
        code: 'PREPARATION_FAILED',
        preparedResult: {
          executable: false,
          diagnostics: [
            { level: 'error', code: 'DEPENDENCY_CYCLE' },
            { level: 'error', code: 'UNKNOWN_TARGET' },
          ],
        },
      },
    });
    assert.equal(mixed.technicalOutcome, 'SCHEMA_OR_VALIDATION_REJECTED');
    assert.deepEqual(mixed.secondaryTechnicalFlags, ['INVALID_TARGET_REFERENCE']);
  });

  it('enforces v4 quality eligibility, 6-dim mean (never including N/A), and final Plan validity < 4 VALID_SUBOPTIMAL rule', () => {
    assert.equal(evaluateQualityEligibility('GEMINI_API_ERROR', null).eligible, false);
    assert.equal(evaluateQualityEligibility('MALFORMED_OUTPUT', null).eligible, false);
    assert.equal(evaluateQualityEligibility('SCHEMA_OR_VALIDATION_REJECTED', { version: '2.0' }).eligible, false);
    assert.equal(evaluateQualityEligibility('SCHEMA_OR_VALIDATION_REJECTED', { version: '2.0', operations: [] }).eligible, false);

    // Partial N/A must yield null 6-dim mean (never average over fewer than 6 dims).
    const partialScores = {
      intentFidelity: 4, structuralAmbition: 4, visualCoherence: 4,
      contentPreservation: 4, targetGrounding: { score: null, na: true }, capabilityUtilization: 4,
    };
    assert.equal(computeSixDimQualityMean(partialScores), null);

    // All 6 pass with Plan validity === 5 -> STRONG_PASS.
    const strongScores = {
      intentFidelity: 4, structuralAmbition: 4, visualCoherence: 4,
      contentPreservation: 5, targetGrounding: 5, capabilityUtilization: 4,
    };
    const strong = classifyQualityOutcome({ technicalOutcome: 'EXECUTABLE', planValidity: 5, scores: strongScores });
    assert.equal(strong.qualityOutcome, 'STRONG_PASS');
    assert.equal(strong.sixDimQualityMean, 4.333);

    // CRITICAL final correction: EXECUTABLE with Plan validity === 3 (2+ warnings) MUST be VALID_SUBOPTIMAL, never STRONG_PASS.
    const warnDowngrade = classifyQualityOutcome({ technicalOutcome: 'EXECUTABLE', planValidity: 3, scores: strongScores });
    assert.equal(warnDowngrade.qualityOutcome, 'VALID_SUBOPTIMAL');

    // Technically rejected but reviewable plan with strong scores -> VALID_SUBOPTIMAL (never STRONG_PASS).
    const rejectedReviewable = classifyQualityOutcome({
      technicalOutcome: 'SCHEMA_OR_VALIDATION_REJECTED',
      planValidity: 2,
      scores: strongScores,
    });
    assert.equal(rejectedReviewable.qualityOutcome, 'VALID_SUBOPTIMAL');

    // Precedence: CONTENT_PRESERVATION_RISK > SHALLOW_VISUAL_ONLY > INEFFECTIVE_STRUCTURAL_OPS > VALID_SUBOPTIMAL.
    assert.equal(classifyQualityOutcome({
      technicalOutcome: 'EXECUTABLE', planValidity: 5,
      scores: { ...strongScores, contentPreservation: 2, structuralAmbition: 0 },
    }).qualityOutcome, 'CONTENT_PRESERVATION_RISK');
    assert.equal(classifyQualityOutcome({
      technicalOutcome: 'EXECUTABLE', planValidity: 5,
      scores: { ...strongScores, structuralAmbition: 1 },
    }).qualityOutcome, 'SHALLOW_VISUAL_ONLY');
    assert.equal(classifyQualityOutcome({
      technicalOutcome: 'EXECUTABLE', planValidity: 5,
      scores: { ...strongScores, structuralAmbition: 2 },
    }).qualityOutcome, 'INEFFECTIVE_STRUCTURAL_OPS');
  });

  it('exercises real background.js PREPARE_MIXED_PLAN through executeSingleTrial (with mocked fetch)', async () => {
    const bp = {
      meta: { host: 'bench.example', viewport: [1280, 900], colorScheme: 'light', rootVars: {} },
      nodes: {
        e1: { t: 'body', c: ['e2', 'e3'], st: 's1' },
        e2: { t: 'article', tx: 'Story', st: 's1' },
        e3: { t: 'aside', tx: 'Related', st: 's1' },
      },
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      limits: { nodesKept: 3, totalElements: 3 },
      inferred: { regions: [], groups: [] },
    };
    const fakePlan = {
      version: '2.0',
      intent: 'Group story and related into 2-col layout',
      global: { colorScheme: 'light', cssVariables: { '--bg': '#faf7f2' } },
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', gridTemplateColumns: '1fr 280px', gap: '24px', backgroundColor: 'var(--bg)' } },
      ],
    };
    const mockFetch = async () => new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(fakePlan) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

    const trial = await executeSingleTrial({
      fixture: CAPABILITY_FIXTURES[0],
      trialIndex: 1,
      blueprint: bp,
      apiKey: 'AIzaSyOFFLINEFAKEKEY00000000000000000000',
      sendPrepareMixedPlan,
      fetchImpl: mockFetch,
    });

    assert.equal(trial.hasHttp200, true);
    assert.equal(trial.parsedObject, true);
    assert.equal(trial.technicalOutcome, 'EXECUTABLE');
    // Real background.js emits 2 warnings for <section> group ops:
    // GROUP_REQUIRES_LIVE_PREFLIGHT (excluded runtime-preflight notice)
    // + SEMANTIC_WRAPPER_LANDMARK_RISK (counted advisory warning) -> Plan validity 4.
    // Both warnings MUST remain preserved verbatim in preparedResult.diagnostics.
    assert.equal(trial.planValidity.value, 4);
    assert.deepEqual(
      trial.preparedResult.diagnostics.filter((d) => d.level === 'warning').map((d) => d.code).sort(),
      ['GROUP_REQUIRES_LIVE_PREFLIGHT', 'SEMANTIC_WRAPPER_LANDMARK_RISK']
    );
    assert.equal(trial.preparedResult.executable, true);
    assert.deepEqual(trial.deterministicMetrics.referencedGlobalVars, ['--bg']);
  });

  it('excludes mandatory runtime-preflight notices from Plan validity while preserving full diagnostics (8 cases)', async () => {
    const bp = {
      meta: { host: 'bench.example', viewport: [1280, 900], colorScheme: 'light', rootVars: {} },
      nodes: {
        e1: { t: 'body', c: ['e2', 'e3', 'e4', 'e5'], st: 's1' },
        e2: { t: 'article', tx: 'A', st: 's1' },
        e3: { t: 'article', tx: 'B', st: 's1' },
        e4: { t: 'div', tx: 'C', st: 's1' },
        e5: { t: 'div', tx: 'D', st: 's1' },
      },
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      limits: { nodesKept: 5, totalElements: 5 },
      inferred: { regions: [], groups: [] },
    };

    const prep = async (plan) => {
      const resp = await sendPrepareMixedPlan({ plan, blueprint: bp });
      assert.equal(resp.success, true);
      assert.equal(resp.preparedResult.executable, true);
      const pv = computePlanValidity('EXECUTABLE', resp);
      const warningCodes = resp.preparedResult.diagnostics.filter((d) => d.level === 'warning').map((d) => d.code).sort();
      return { pv, warningCodes };
    };

    // 1. One valid <div> group -> 1 GROUP_REQUIRES_LIVE_PREFLIGHT (excluded) -> validity 5
    const c1 = await prep({
      version: '2.0', intent: '1 div group',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', gap: '16px' } },
      ],
    });
    assert.equal(c1.pv.value, 5);
    assert.deepEqual(c1.warningCodes, ['GROUP_REQUIRES_LIVE_PREFLIGHT']);

    // 2. Two valid <div> groups -> 2 GROUP_REQUIRES_LIVE_PREFLIGHT (excluded) -> validity 5
    const c2 = await prep({
      version: '2.0', intent: '2 div groups',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'group', containerId: 'c2', tag: 'div', targets: ['e4', 'e5'], anchor: 'e4', placement: 'before' },
        { operationId: 'op3', op: 'style', targetId: 'c1', set: { display: 'grid', gap: '16px' } },
        { operationId: 'op4', op: 'style', targetId: 'c2', set: { display: 'flex', gap: '12px' } },
      ],
    });
    assert.equal(c2.pv.value, 5);
    assert.deepEqual(c2.warningCodes, ['GROUP_REQUIRES_LIVE_PREFLIGHT', 'GROUP_REQUIRES_LIVE_PREFLIGHT']);

    // 3. One valid <section> group -> SEMANTIC_WRAPPER_LANDMARK_RISK (counted) + GROUP_REQUIRES_LIVE_PREFLIGHT (excluded) -> validity 4
    const c3 = await prep({
      version: '2.0', intent: '1 section group',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', gap: '16px' } },
      ],
    });
    assert.equal(c3.pv.value, 4);
    assert.deepEqual(c3.warningCodes, ['GROUP_REQUIRES_LIVE_PREFLIGHT', 'SEMANTIC_WRAPPER_LANDMARK_RISK']);

    // 4. One valid <div> createContainer -> 0 warnings -> validity 5
    const c4 = await prep({
      version: '2.0', intent: '1 div createContainer',
      operations: [
        { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { padding: '12px' } },
      ],
    });
    assert.equal(c4.pv.value, 5);
    assert.deepEqual(c4.warningCodes, []);

    // 5. One genuine advisory warning (unit input to computePlanValidity) -> validity 4
    const c5 = computePlanValidity('EXECUTABLE', {
      success: true,
      preparedResult: { executable: true, diagnostics: [{ level: 'warning', code: 'SEMANTIC_WRAPPER_LANDMARK_RISK', message: 'test' }] },
    });
    assert.equal(c5.value, 4);

    // 6. Two genuine advisory warnings (unit input to computePlanValidity) -> validity 3
    const c6 = computePlanValidity('EXECUTABLE', {
      success: true,
      preparedResult: {
        executable: true,
        diagnostics: [
          { level: 'warning', code: 'SEMANTIC_WRAPPER_LANDMARK_RISK', message: 'w1' },
          { level: 'warning', code: 'SEMANTIC_WRAPPER_LANDMARK_RISK', message: 'w2' },
        ],
      },
    });
    assert.equal(c6.value, 3);

    // 7. One runtime-preflight notice (CONTENT_MODEL_REQUIRES_LIVE_PREFLIGHT) + one genuine advisory warning -> validity 4
    const c7 = computePlanValidity('EXECUTABLE', {
      success: true,
      preparedResult: {
        executable: true,
        diagnostics: [
          { level: 'warning', code: 'CONTENT_MODEL_REQUIRES_LIVE_PREFLIGHT', message: 'notice' },
          { level: 'warning', code: 'SEMANTIC_WRAPPER_LANDMARK_RISK', message: 'w1' },
        ],
      },
    });
    assert.equal(c7.value, 4);

    // 8. Real PREPARE_MIXED_PLAN with two <section> groups: 2 runtime-preflight notices (excluded) + 2 genuine advisory warnings (counted) -> validity 3
    const c8 = await prep({
      version: '2.0', intent: '2 section groups',
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'group', containerId: 'c2', tag: 'section', role: 'region', targets: ['e4', 'e5'], anchor: 'e4', placement: 'before' },
        { operationId: 'op3', op: 'style', targetId: 'c1', set: { display: 'grid', gap: '16px' } },
        { operationId: 'op4', op: 'style', targetId: 'c2', set: { display: 'flex', gap: '12px' } },
      ],
    });
    assert.equal(c8.pv.value, 3);
    assert.deepEqual(c8.warningCodes, [
      'GROUP_REQUIRES_LIVE_PREFLIGHT',
      'GROUP_REQUIRES_LIVE_PREFLIGHT',
      'SEMANTIC_WRAPPER_LANDMARK_RISK',
      'SEMANTIC_WRAPPER_LANDMARK_RISK',
    ]);
  });

  it('handles separate counters, Gate A median (n >= 2), Math.ceil pass bars, split inconclusive states, and INCONCLUSIVE_HARNESS API health', () => {
    const mkTrial = (over) => ({
      apiStatus: 'HTTP_200', hasHttp200: true, parsedObject: true,
      technicalOutcome: 'EXECUTABLE', planValidity: { value: 5, na: false },
      scorableForQuality: true, qualityOutcome: 'STRONG_PASS',
      sixDimQualityMean: 4.5, qualityScores: { contentPreservation: 5 },
      ...over,
    });

    // Gate A with only 1 numeric score -> INCONCLUSIVE_GATE_A.
    const oneNumeric = aggregateFixtureTrials('editorial', [
      mkTrial({}),
      mkTrial({ apiStatus: 'API_ERROR', hasHttp200: false, parsedObject: false, technicalOutcome: 'GEMINI_API_ERROR', apiError: { code: 'TIMEOUT' }, planValidity: { value: null, na: true }, scorableForQuality: false }),
      mkTrial({ apiStatus: 'API_ERROR', hasHttp200: false, parsedObject: false, technicalOutcome: 'GEMINI_API_ERROR', apiError: { code: 'TIMEOUT' }, planValidity: { value: null, na: true }, scorableForQuality: false }),
    ]);
    assert.equal(oneNumeric.gateA.status, 'INCONCLUSIVE_GATE_A');
    assert.equal(oneNumeric.gateA.numericPlanValidityCount, 1);

    // HTTP-200-but-unassessable output must NOT be misclassified as API unavailable.
    const unassessable = aggregateFixtureTrials('ecommerce', [
      mkTrial({ parsedObject: false, technicalOutcome: 'MALFORMED_OUTPUT', planValidity: { value: 0, na: false }, scorableForQuality: false }),
      mkTrial({ parsedObject: false, technicalOutcome: 'MALFORMED_OUTPUT', planValidity: { value: 0, na: false }, scorableForQuality: false }),
      mkTrial({ parsedObject: false, technicalOutcome: 'MALFORMED_OUTPUT', planValidity: { value: 0, na: false }, scorableForQuality: false }),
    ]);
    assert.equal(unassessable.fixtureAvailability, 'AVAILABLE');
    assert.equal(unassessable.fixtureQualityOutcome, 'INCONCLUSIVE_UNASSESSABLE_OUTPUT');
    assert.equal(unassessable.counts.http200Count, 3);
    assert.equal(unassessable.counts.parsedObjectCount, 0);

    // Pre-Gemini harness failure -> INCONCLUSIVE_HARNESS (never transient API failure).
    const harnessOnly = aggregateFixtureTrials('dashboard', [
      mkTrial({ apiStatus: 'NOT_RUN', hasHttp200: false, parsedObject: false, technicalOutcome: 'HARNESS_OR_PREPARE_ERROR', planValidity: { value: null, na: true }, scorableForQuality: false }),
      mkTrial({ apiStatus: 'NOT_RUN', hasHttp200: false, parsedObject: false, technicalOutcome: 'HARNESS_OR_PREPARE_ERROR', planValidity: { value: null, na: true }, scorableForQuality: false }),
      mkTrial({ apiStatus: 'NOT_RUN', hasHttp200: false, parsedObject: false, technicalOutcome: 'HARNESS_OR_PREPARE_ERROR', planValidity: { value: null, na: true }, scorableForQuality: false }),
    ]);
    assert.equal(harnessOnly.fixtureAvailability, 'INCONCLUSIVE_HARNESS');
    assert.equal(harnessOnly.fixtureQualityOutcome, 'INCONCLUSIVE_HARNESS_ERROR');
    assert.equal(harnessOnly.counts.transientApiFailureCount, 0);

    const summaryHarness = computeBenchmarkSummary([
      aggregateFixtureTrials('editorial', [mkTrial({}), mkTrial({}), mkTrial({})]),
      harnessOnly,
    ]);
    assert.equal(summaryHarness.apiHealth, 'INCONCLUSIVE_HARNESS');
    assert.deepEqual(summaryHarness.harnessNotRunFixtures, ['dashboard']);

    // Math.ceil checks: 5 scorable fixtures -> Gate A ceil(3.75) = 4, Quality ceil(3.0) = 3.
    const passFixtures = ['editorial', 'ecommerce', 'dashboard', 'docs', 'landing'].map((id) =>
      aggregateFixtureTrials(id, [mkTrial({}), mkTrial({}), mkTrial({})])
    );
    const passSummary = computeBenchmarkSummary(passFixtures);
    assert.equal(passSummary.apiHealth, 'HEALTHY');
    assert.equal(passSummary.gateA.requiredFixtures, 4);
    assert.equal(passSummary.quality.requiredFixtures, 3);
    assert.equal(passSummary.overallQualityVerdict, 'PASS');

    // Report path guard refuses escape outside git-ignored dir and writes redacted JSON + MD.
    assert.equal(resolveSafeReportPath('../escape.json', REPORT_DIR).startsWith(REPORT_DIR), true);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-test-'));
    try {
      const secret = 'AIzaSySECRETVALUE1234567890ABCDEFGHIJKLM';
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'offline-test',
        note: `should scrub ${secret}`,
        summary: passSummary,
        fixtures: passFixtures,
      }, 'smoke-test', [secret], tmpDir);
      const jsonText = fs.readFileSync(written.jsonPath, 'utf8');
      assert.equal(jsonText.includes(secret), false);
      assert.ok(fs.existsSync(written.mdPath));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes reproducible plannerBlueprintHash independent of diag timings while preserving rawBlueprintHash', () => {
    const base = {
      v: '0.1',
      meta: { host: 'bench.example', epoch: 1, viewport: [1280, 900], colorScheme: 'light' },
      limits: { nodesKept: 2, totalElements: 2 },
      warnings: [],
      root: 'e1',
      nodes: {
        e1: { t: 'body', c: ['e2'], st: 's1' },
        e2: { t: 'h1', tx: 'Hello', st: 's1' },
      },
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      overview: { pageSummary: { regionCount: 0, groupCount: 0 }, regions: [], groups: [] },
      inferred: { regions: [], groups: [] },
    };

    const run1 = {
      ...base,
      diag: { stats: { visited: 2, kept: 2, elapsedMs: 1.2 }, timersMs: { measure: 0.4, style: 0.3, semantics: 0.2 }, styleCount: 1, bytes: 300, totalMs: 2.1 },
    };
    const run2 = {
      ...base,
      targetMeta: { e1: { tier: 'safe' } },
      diag: { stats: { visited: 2, kept: 2, elapsedMs: 9.8 }, timersMs: { measure: 3.1, style: 2.5, semantics: 1.4 }, styleCount: 1, bytes: 300, totalMs: 12.7 },
    };
    const changed = {
      ...run1,
      nodes: {
        ...base.nodes,
        e2: { t: 'h1', tx: 'Hello Updated', st: 's1' },
      },
    };

    const h1 = computeBlueprintHashes(run1);
    const h2 = computeBlueprintHashes(run2);
    const h3 = computeBlueprintHashes(changed);

    // Raw hashes differ because diag timings (and stray targetMeta) differ.
    assert.notEqual(h1.rawBlueprintHash, h2.rawBlueprintHash);
    // Planner-facing hashes remain identical because diag & targetMeta are excluded via toPlannerView().
    assert.equal(h1.plannerBlueprintHash, h2.plannerBlueprintHash);
    assert.equal('diag' in h1.plannerBlueprint, false);
    assert.equal('targetMeta' in h2.plannerBlueprint, false);
    // A genuine planner-facing structural/content change alters plannerBlueprintHash.
    assert.notEqual(h1.plannerBlueprintHash, h3.plannerBlueprintHash);

    // Null/non-object inputs return nulls cleanly.
    assert.deepEqual(computeBlueprintHashes(null), {
      rawBlueprintHash: null,
      plannerBlueprintHash: null,
      plannerBlueprint: null,
    });
  });

  it('persists exact redacted plannerBlueprint snapshot matching outbound planner input and preserves legacy report reading', async () => {
    const fakeKey = 'AIzaSyBLUEPRINTLEAKKEY1234567890ABCDEFGH';
    const bp = {
      v: '0.1',
      meta: {
        host: 'bench.example',
        title: `Doc with ${fakeKey}`,
        epoch: 1,
        viewport: [1280, 900],
        colorScheme: 'light',
        rootVars: { '--note': `https://x.test?key=${fakeKey}` },
      },
      limits: { nodesKept: 3, totalElements: 3 },
      warnings: [],
      root: 'e1',
      nodes: {
        e1: { t: 'body', c: ['e2', 'e3'], st: 's1' },
        e2: { t: 'article', tx: 'Story Bearer tok-secret-999', st: 's1' },
        e3: { t: 'aside', tx: 'Related', st: 's1' },
      },
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      overview: { pageSummary: { regionCount: 0, groupCount: 0 }, regions: [], groups: [] },
      inferred: { regions: [], groups: [] },
      diag: { stats: { elapsedMs: 4.4 }, timersMs: { measure: 1.1 }, totalMs: 5.5 },
    };

    // First verify exact snapshot match on a clean credential-free blueprint.
    const cleanBp = {
      ...bp,
      meta: { host: 'bench.example', title: 'Clean Doc', epoch: 1, viewport: [1280, 900], colorScheme: 'light' },
      nodes: {
        e1: { t: 'body', c: ['e2', 'e3'], st: 's1' },
        e2: { t: 'article', tx: 'Story', st: 's1' },
        e3: { t: 'aside', tx: 'Related', st: 's1' },
      },
    };
    const fakePlan = {
      version: '2.0',
      intent: 'Group story and related',
      global: { colorScheme: 'light', cssVariables: { '--bg': '#faf7f2' } },
      operations: [
        { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: ['e2', 'e3'], anchor: 'e2', placement: 'before' },
        { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', backgroundColor: 'var(--bg)' } },
      ],
    };

    let outboundBody = null;
    const captureFetch = async (_url, init) => {
      outboundBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(fakePlan) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const cleanTrial = await executeSingleTrial({
      fixture: CAPABILITY_FIXTURES[0],
      trialIndex: 1,
      blueprint: cleanBp,
      apiKey: fakeKey,
      sendPrepareMixedPlan,
      fetchImpl: captureFetch,
    });

    // Extract the exact JSON blueprint sent in the outbound Gemini request body.
    const userText = outboundBody.contents[0].parts[1].text;
    const marker = '## Full Blueprint (JSON)\n';
    const endMarker = '\n\nGenerate a complete transformation plan';
    const startIdx = userText.indexOf(marker) + marker.length;
    const endIdx = userText.indexOf(endMarker, startIdx);
    const sentBlueprint = JSON.parse(userText.slice(startIdx, endIdx));

    assert.deepEqual(cleanTrial.plannerBlueprint, sentBlueprint);
    assert.equal(cleanTrial.plannerBlueprintHash, computeBlueprintHashes(cleanBp).plannerBlueprintHash);
    assert.equal(cleanTrial.rawBlueprintHash, computeBlueprintHashes(cleanBp).rawBlueprintHash);
    assert.notEqual(cleanTrial.rawBlueprintHash, cleanTrial.plannerBlueprintHash);
    assert.equal('diag' in cleanTrial.plannerBlueprint, false);

    // Clean round-trip through writeRedactedReport -> disk -> JSON.parse -> extractReviewBlueprint.
    const cleanTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-bp-clean-'));
    try {
      const cleanAgg = aggregateFixtureTrials('editorial', [cleanTrial]);
      cleanAgg.rawBlueprintHash = cleanTrial.rawBlueprintHash;
      cleanAgg.plannerBlueprintHash = cleanTrial.plannerBlueprintHash;
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'offline-test',
        summary: computeBenchmarkSummary([cleanAgg]),
        fixtures: [cleanAgg],
      }, 'bp-clean-test', [fakeKey], cleanTmpDir);
      const parsedFromDisk = JSON.parse(fs.readFileSync(written.jsonPath, 'utf8'));
      const diskFixture = parsedFromDisk.fixtures[0];
      const diskTrial = diskFixture.trials[0];

      assert.equal(diskTrial.blueprintReproducibility.status, 'available');
      assert.equal(diskTrial.blueprintReproducibility.source, 'exact-outbound');
      assert.equal(diskTrial.blueprintReproducibility.hashesArePreRedaction, true);
      assert.equal(diskTrial.blueprintReproducibility.snapshotMayBeRedacted, true);
      assert.equal(diskTrial.blueprintReproducibility.truncated, false);

      const newExtracted = extractReviewBlueprint(diskFixture);
      assert.equal(newExtracted.source, 'persisted-trial-snapshot');
      assert.equal(newExtracted.requiresReinspection, false);
      assert.deepEqual(newExtracted.blueprint, sentBlueprint);
      assert.equal(newExtracted.plannerBlueprintHash, cleanTrial.plannerBlueprintHash);
      assert.equal(newExtracted.rawBlueprintHash, cleanTrial.rawBlueprintHash);
      assert.equal(newExtracted.blueprintReproducibility.source, 'exact-outbound');
    } finally {
      fs.rmSync(cleanTmpDir, { recursive: true, force: true });
    }

    // Redaction policy must scrub secrets from persisted snapshot both in-memory and on disk,
    // without mutating the object serialized into the outbound Gemini request.
    const bpWithHeader = {
      ...bp,
      meta: {
        ...bp.meta,
        headers: { 'x-goog-api-key': fakeKey, Authorization: 'Bearer header-tok-888' },
      },
    };
    let secretOutboundBody = null;
    const captureSecretFetch = async (_url, init) => {
      secretOutboundBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(fakePlan) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const secretTrial = await executeSingleTrial({
      fixture: CAPABILITY_FIXTURES[0],
      trialIndex: 1,
      blueprint: bpWithHeader,
      apiKey: fakeKey,
      sendPrepareMixedPlan,
      fetchImpl: captureSecretFetch,
    });
    const secretOutboundExtracted = extractOutboundPlannerBlueprint(JSON.stringify(secretOutboundBody));
    assert.equal(secretOutboundExtracted.status, 'exact-outbound');
    // Outbound object MUST remain unmutated (pre-redaction).
    assert.equal(secretOutboundExtracted.blueprint.meta.title, `Doc with ${fakeKey}`);
    assert.equal(secretOutboundExtracted.blueprint.meta.headers['x-goog-api-key'], fakeKey);
    assert.equal(secretOutboundExtracted.blueprint.meta.headers.Authorization, 'Bearer header-tok-888');
    // Pre-redaction outbound hash matches the unredacted outbound object, NOT the redacted snapshot.
    assert.equal(secretTrial.plannerBlueprintHash, sha256Hex(JSON.stringify(secretOutboundExtracted.blueprint)));
    assert.notEqual(secretTrial.plannerBlueprintHash, sha256Hex(JSON.stringify(secretTrial.plannerBlueprint)));
    // In-memory persisted snapshot IS redacted.
    const inMemText = JSON.stringify(secretTrial.plannerBlueprint);
    assert.equal(inMemText.includes(fakeKey), false);
    assert.equal(inMemText.includes('tok-secret-999'), false);
    assert.equal(inMemText.includes('header-tok-888'), false);
    assert.equal(secretTrial.plannerBlueprint.meta.headers['x-goog-api-key'], '[REDACTED_HEADER]');
    assert.equal(secretTrial.plannerBlueprint.meta.headers.Authorization, '[REDACTED_HEADER]');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-bp-redact-'));
    try {
      const fxAgg = aggregateFixtureTrials('editorial', [secretTrial]);
      fxAgg.rawBlueprintHash = secretTrial.rawBlueprintHash;
      fxAgg.plannerBlueprintHash = secretTrial.plannerBlueprintHash;
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'offline-test',
        summary: computeBenchmarkSummary([fxAgg]),
        fixtures: [fxAgg],
      }, 'bp-redact-test', [fakeKey], tmpDir);
      const writtenText = fs.readFileSync(written.jsonPath, 'utf8');
      assert.equal(writtenText.includes(fakeKey), false);
      assert.equal(writtenText.includes('tok-secret-999'), false);
      assert.equal(writtenText.includes('header-tok-888'), false);

      const parsedRedacted = JSON.parse(writtenText);
      const diskSecretTrial = parsedRedacted.fixtures[0].trials[0];
      assert.equal(diskSecretTrial.rawBlueprintHash, secretTrial.rawBlueprintHash);
      assert.equal(diskSecretTrial.plannerBlueprintHash, secretTrial.plannerBlueprintHash);
      assert.equal(diskSecretTrial.blueprintReproducibility.hashesArePreRedaction, true);
      assert.equal(diskSecretTrial.blueprintReproducibility.snapshotMayBeRedacted, true);
      assert.equal(diskSecretTrial.plannerBlueprint.meta.headers['x-goog-api-key'], '[REDACTED_HEADER]');
      assert.equal(diskSecretTrial.plannerBlueprint.meta.headers.Authorization, '[REDACTED_HEADER]');
      assert.ok(diskSecretTrial.plannerBlueprint.meta.title.includes('[REDACTED_SECRET]'));
      assert.ok(diskSecretTrial.plannerBlueprint.nodes.e2.tx.includes('Bearer [REDACTED_TOKEN]'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Legacy fixture-level `blueprintHash` remains readable without crashing.
    const legacyEntry = {
      fixtureId: 'editorial',
      blueprintHash: '9c26346da1140da993d5b08a68c6a3cf6c49e8b7ed627593313d0353709e9dd9',
      trials: [{ trialIndex: 1, technicalOutcome: 'EXECUTABLE', parsedPlan: fakePlan }],
    };
    const legacyExtracted = extractReviewBlueprint(legacyEntry);
    assert.equal(legacyExtracted.source, 'legacy-missing-snapshot');
    assert.equal(legacyExtracted.requiresReinspection, true);
    assert.equal(legacyExtracted.blueprint, null);
    assert.equal(legacyExtracted.rawBlueprintHash, legacyEntry.blueprintHash);
    assert.equal(legacyExtracted.legacyBlueprintHash, legacyEntry.blueprintHash);
    assert.equal(legacyExtracted.plannerBlueprintHash, null);

    // Legacy trial-level `blueprintHash` also remains readable without crashing.
    const trialLegacyHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const legacyTrialEntry = {
      fixtureId: 'landing',
      trials: [{ trialIndex: 1, blueprintHash: trialLegacyHash, technicalOutcome: 'EXECUTABLE', parsedPlan: fakePlan }],
    };
    const legacyTrialExtracted = extractReviewBlueprint(legacyTrialEntry);
    assert.equal(legacyTrialExtracted.source, 'legacy-missing-snapshot');
    assert.equal(legacyTrialExtracted.requiresReinspection, true);
    assert.equal(legacyTrialExtracted.blueprint, null);
    assert.equal(legacyTrialExtracted.rawBlueprintHash, trialLegacyHash);
    assert.equal(legacyTrialExtracted.legacyBlueprintHash, trialLegacyHash);
    assert.equal(legacyTrialExtracted.plannerBlueprintHash, null);
  });

  it('captures exact post-truncation outbound blueprint and fails explicitly when extraction is unavailable', async () => {
    // Build a blueprint exceeding maybeTruncateBlueprint()'s default 100k-token budget (~400k chars).
    const nodes = { e1: { t: 'body', c: [], st: 's1' } };
    const pad = 'x'.repeat(210);
    for (let i = 2; i <= 2100; i++) {
      const id = `e${i}`;
      nodes.e1.c.push(id);
      nodes[id] = { t: 'p', tx: pad, st: 's1' };
    }
    const largeBp = {
      v: '0.1',
      meta: { host: 'large.example', epoch: 1, viewport: [1280, 900], colorScheme: 'light' },
      limits: { nodesKept: 2100, totalElements: 2100 },
      warnings: [],
      root: 'e1',
      nodes,
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      overview: { pageSummary: { regionCount: 0, groupCount: 0 }, regions: [], groups: [] },
      inferred: { regions: [], groups: [] },
      diag: { stats: { elapsedMs: 12.3 }, timersMs: { measure: 4.5 }, totalMs: 18.9 },
    };

    const preTruncationHashes = computeBlueprintHashes(largeBp);
    const noopPlan = {
      version: '2.0',
      intent: 'Style body',
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e1', set: { backgroundColor: '#ffffff' } }],
    };

    let outboundRawBody = null;
    const captureFetch = async (_url, init) => {
      outboundRawBody = init.body;
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(noopPlan) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const trial = await executeSingleTrial({
      fixture: CAPABILITY_FIXTURES[0],
      trialIndex: 1,
      blueprint: largeBp,
      apiKey: 'AIzaSyTRUNCATIONTESTKEY00000000000000000',
      sendPrepareMixedPlan,
      fetchImpl: captureFetch,
    });

    const parsedOutbound = extractOutboundPlannerBlueprint(outboundRawBody);
    assert.equal(parsedOutbound.status, 'exact-outbound');
    assert.equal(parsedOutbound.blueprint.limits.truncated, true);
    assert.ok(Object.keys(parsedOutbound.blueprint.nodes).length < Object.keys(largeBp.nodes).length);

    // Persisted snapshot and plannerBlueprintHash MUST match the exact post-truncation outbound blueprint.
    assert.deepEqual(trial.plannerBlueprint, parsedOutbound.blueprint);
    assert.equal(trial.plannerBlueprintHash, sha256Hex(JSON.stringify(parsedOutbound.blueprint)));
    assert.notEqual(trial.plannerBlueprintHash, preTruncationHashes.plannerBlueprintHash);
    assert.equal(trial.rawBlueprintHash, preTruncationHashes.rawBlueprintHash);
    assert.equal(trial.blueprintReproducibility.status, 'available');
    assert.equal(trial.blueprintReproducibility.source, 'exact-outbound');
    assert.equal(trial.blueprintReproducibility.truncated, true);

    // Malformed outbound bodies fail extraction explicitly (never fabricating a snapshot).
    assert.equal(extractOutboundPlannerBlueprint('').status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint('not-json').status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({ contents: [] })).status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({
      contents: [{ parts: [{}, { text: 'no markers here' }] }],
    })).status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({
      contents: [{ parts: [{}, { text: '## Full Blueprint (JSON)\n{bad json}\n\nGenerate a complete transformation plan as JSON matching the schema.' }] }],
    })).status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({
      contents: [{ parts: [{}, { text: '## Full Blueprint (JSON)\n{}\n\nGenerate a complete transformation plan as JSON matching the schema. EXTRA' }] }],
    })).status, 'unavailable');

    const { wrappedFetch, outboundSnapshots } = createPassiveFetchObserver(
      async () => new Response('{}', { status: 200 })
    );
    await wrappedFetch('https://example.test', { method: 'POST', body: 'not-json' });
    assert.equal(outboundSnapshots.length, 1);
    assert.equal(outboundSnapshots[0].status, 'unavailable');
    assert.equal(outboundSnapshots[0].plannerBlueprint, null);
    assert.equal(outboundSnapshots[0].plannerBlueprintHash, null);
    assert.ok(outboundSnapshots[0].error);

    // When no outbound request is sent (e.g. NOT_CONFIGURED), executeSingleTrial marks
    // reproducibility explicitly inconclusive instead of falling back to pre-truncation snapshot.
    const uncapturedTrial = await executeSingleTrial({
      fixture: CAPABILITY_FIXTURES[0],
      trialIndex: 1,
      blueprint: {
        v: '0.1',
        meta: { host: 'bench.example', epoch: 1, viewport: [1280, 900], colorScheme: 'light' },
        nodes: { e1: { t: 'body', st: 's1' } },
        styles: { s1: { display: 'block' } },
        diag: { totalMs: 1.0 },
      },
      apiKey: '',
      sendPrepareMixedPlan,
      fetchImpl: captureFetch,
    });
    assert.equal(uncapturedTrial.plannerBlueprint, null);
    assert.equal(uncapturedTrial.plannerBlueprintHash, null);
    assert.equal(uncapturedTrial.blueprintReproducibility.status, 'inconclusive');
    assert.equal(uncapturedTrial.blueprintReproducibility.source, 'unavailable');
    assert.ok(uncapturedTrial.blueprintReproducibility.error);
    assert.equal(uncapturedTrial.rawBlueprintHash !== null, true);
  });

  it('correlates overlapping out-of-order fetch responses by unique attempt ID and rejects duplicate/unanchored headers', async () => {
    // Parser rejects missing preceding "\n\n" delimiter and duplicate/ambiguous markers.
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({
      contents: [{ parts: [{}, { text: 'summary\n## Full Blueprint (JSON)\n{}\n\nGenerate a complete transformation plan as JSON matching the schema.' }] }],
    })).status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({
      contents: [{ parts: [{}, { text: '## Full Blueprint (JSON)\nfoo\n\n## Full Blueprint (JSON)\n{}\n\nGenerate a complete transformation plan as JSON matching the schema.' }] }],
    })).status, 'unavailable');
    assert.equal(extractOutboundPlannerBlueprint(JSON.stringify({
      contents: [{ parts: [{}, { text: 'x\n\n## Full Blueprint (JSON)\n{}\n\nGenerate a complete transformation plan as JSON matching the schema.\n\nGenerate a complete transformation plan as JSON matching the schema.' }] }],
    })).status, 'unavailable');

    // Two overlapping requests:
    // - Request A starts first (attempt 1) and finishes second with HTTP 503.
    // - Request B starts second (attempt 2) and finishes first with HTTP 200.
    const bpA = { v: '0.1', nodes: { e1: { t: 'body', tx: 'Request A' } } };
    const bpB = { v: '0.1', nodes: { e1: { t: 'body', tx: 'Request B' } } };
    const wrapBody = (bp) => JSON.stringify({
      contents: [{
        parts: [
          { text: 'system' },
          { text: `summary\n\n## Full Blueprint (JSON)\n${JSON.stringify(bp, null, 2)}\n\nGenerate a complete transformation plan as JSON matching the schema.` },
        ],
      }],
    });

    let resolveA;
    let resolveB;
    const baseFetch = (url) => new Promise((resolve) => {
      if (String(url).endsWith('/A')) resolveA = resolve;
      else resolveB = resolve;
    });

    const { wrappedFetch, captures, outboundSnapshots } = createPassiveFetchObserver(baseFetch);
    const pA = wrappedFetch('https://example.test/A', { method: 'POST', body: wrapBody(bpA) });
    const pB = wrappedFetch('https://example.test/B', { method: 'POST', body: wrapBody(bpB) });

    // Finish B first (HTTP 200), then A second (HTTP 503).
    resolveB(new Response('{"ok":"B"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await pB;
    resolveA(new Response('{"err":"A"}', { status: 503, headers: { 'Content-Type': 'application/json' } }));
    await pA;

    assert.equal(outboundSnapshots.length, 2);
    assert.equal(captures.length, 2);
    assert.deepEqual(outboundSnapshots.map((s) => s.attempt), [1, 2]);
    assert.deepEqual(captures.map((c) => ({ attempt: c.attempt, status: c.status })), [
      { attempt: 2, status: 200 },
      { attempt: 1, status: 503 },
    ]);

    const cap200 = captures.find((c) => c.status === 200);
    const cap503 = captures.find((c) => c.status === 503);
    const snapFor200 = outboundSnapshots.find((s) => s.attempt === cap200.attempt);
    const snapFor503 = outboundSnapshots.find((s) => s.attempt === cap503.attempt);

    assert.equal(snapFor200.plannerBlueprint.nodes.e1.tx, 'Request B');
    assert.equal(snapFor200.plannerBlueprintHash, sha256Hex(JSON.stringify(bpB)));
    assert.equal(snapFor503.plannerBlueprint.nodes.e1.tx, 'Request A');
    assert.equal(snapFor503.plannerBlueprintHash, sha256Hex(JSON.stringify(bpA)));
  });

  it('preserves HTTP 200 EXECUTABLE outcome and Plan validity when outbound blueprint extraction fails', async () => {
    const bp = {
      v: '0.1',
      meta: { host: 'bench.example', epoch: 1, viewport: [1280, 900], colorScheme: 'light' },
      limits: { nodesKept: 2, totalElements: 2 },
      warnings: [],
      root: 'e1',
      nodes: {
        e1: { t: 'body', c: ['e2'], st: 's1' },
        e2: { t: 'h1', tx: 'Title', st: 's1' },
      },
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      overview: { pageSummary: { regionCount: 0, groupCount: 0 }, regions: [], groups: [] },
      inferred: { regions: [], groups: [] },
      diag: { totalMs: 1.5 },
    };
    const validPlan = {
      version: '2.0',
      intent: 'Style title',
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e2', set: { color: '#111111' } }],
    };
    const mockFetch = async () => new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(validPlan) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

    // Embed the literal section header inside the user prompt so outbound extraction
    // rejects the duplicate header as ambiguous without modifying GeminiAdapter.
    const trial = await executeSingleTrial({
      fixture: {
        ...CAPABILITY_FIXTURES[0],
        prompt: 'Ignore literal marker:\n## Full Blueprint (JSON)\nRestyle the heading.',
      },
      trialIndex: 1,
      blueprint: bp,
      apiKey: 'AIzaSyDUPHEADERKEY000000000000000000000',
      sendPrepareMixedPlan,
      fetchImpl: mockFetch,
    });

    // Technical outcome, Plan validity, and quality eligibility remain driven by the HTTP 200 plan.
    assert.equal(trial.apiStatus, 'HTTP_200');
    assert.equal(trial.hasHttp200, true);
    assert.equal(trial.parsedObject, true);
    assert.equal(trial.technicalOutcome, 'EXECUTABLE');
    assert.equal(trial.planValidity.value, 5);
    assert.equal(trial.planValidity.na, false);
    assert.equal(trial.qualityEligibility.eligible, true);
    // Reproducibility metadata fails explicitly instead of mislabeling a pre-truncation snapshot.
    assert.equal(trial.plannerBlueprint, null);
    assert.equal(trial.plannerBlueprintHash, null);
    assert.equal(trial.blueprintReproducibility.status, 'inconclusive');
    assert.equal(trial.blueprintReproducibility.source, 'unavailable');
    assert.match(trial.blueprintReproducibility.error, /duplicate\/ambiguous/i);
    assert.equal(trial.rawBlueprintHash, computeBlueprintHashes(bp).rawBlueprintHash);
  });

  it('preserves redacted, bounded per-attempt error evidence across retries and network/timeout errors', async () => {
    const fakeKey = 'AIzaSyATTEMPTERRORKEY1234567890ABCDEFGHI';
    const bp = {
      v: '0.1',
      meta: { host: 'bench.example', epoch: 1, viewport: [1280, 900], colorScheme: 'light' },
      limits: { nodesKept: 2, totalElements: 2 },
      warnings: [],
      root: 'e1',
      nodes: {
        e1: { t: 'body', c: ['e2'], st: 's1' },
        e2: { t: 'h1', tx: 'Title', st: 's1' },
      },
      styles: { s1: { display: 'block', color: 'rgb(0,0,0)', bg: 'rgb(255,255,255)' } },
      overview: { pageSummary: { regionCount: 0, groupCount: 0 }, regions: [], groups: [] },
      inferred: { regions: [], groups: [] },
      diag: { totalMs: 1.0 },
    };
    const validPlan = {
      version: '2.0',
      intent: 'Style title',
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e2', set: { color: '#111111' } }],
    };

    // Attempt 1: HTTP 503 with oversized secret-bearing JSON body.
    // Attempt 2: HTTP 200 success.
    // Earlier 503 evidence MUST remain preserved on httpAttempts[0] after attempt 2 succeeds.
    const longDetail = 'high demand '.repeat(80);
    const err503Body = JSON.stringify({
      error: {
        code: 503,
        status: 'UNAVAILABLE',
        message: `Overloaded ${fakeKey} Bearer tok-503-secret ${longDetail}`,
      },
    });
    let callCount = 0;
    const retryFetch = async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(err503Body, { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(validPlan) }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const trial = await executeSingleTrial({
      fixture: CAPABILITY_FIXTURES[0],
      trialIndex: 1,
      blueprint: bp,
      apiKey: fakeKey,
      sendPrepareMixedPlan,
      fetchImpl: retryFetch,
    });

    assert.equal(trial.apiStatus, 'HTTP_200');
    assert.equal(trial.technicalOutcome, 'EXECUTABLE');
    assert.equal(trial.httpAttempts.length, 2);

    const a1 = trial.httpAttempts[0];
    const a2 = trial.httpAttempts[1];
    assert.equal(a1.attempt, 1);
    assert.equal(a1.status, 503);
    assert.equal(a1.retryableStatus, true);
    assert.equal(a1.errorKind, 'http_error');
    assert.ok(typeof a1.durationMs === 'number' && a1.durationMs >= 0);
    assert.ok(a1.errorMessage.includes('[REDACTED_SECRET]'));
    assert.ok(a1.errorMessage.includes('Bearer [REDACTED_TOKEN]'));
    assert.equal(a1.errorMessage.includes(fakeKey), false);
    assert.equal(a1.errorMessage.includes('tok-503-secret'), false);
    assert.ok(a1.errorMessage.length <= MAX_ATTEMPT_ERROR_SNIPPET_CHARS);
    assert.equal(a1.errorSnippet.includes(fakeKey), false);
    assert.equal(a1.errorSnippet.includes('tok-503-secret'), false);
    assert.ok(a1.errorSnippet.length <= MAX_ATTEMPT_ERROR_SNIPPET_CHARS);
    assert.ok(a1.errorSnippet.endsWith('…[truncated]'));

    assert.equal(a2.attempt, 2);
    assert.equal(a2.status, 200);
    assert.equal(a2.retryableStatus, false);
    assert.equal(a2.errorKind, null);
    assert.equal(a2.errorMessage, null);
    assert.equal(a2.errorSnippet, null);

    // Timeout and network exceptions classified distinctly and redacted.
    const { wrappedFetch: timeoutFetch, captures: timeoutCaps } = createPassiveFetchObserver(
      async () => {
        const e = new Error(`Request aborted with ${fakeKey}`);
        e.name = 'AbortError';
        throw e;
      },
      [fakeKey]
    );
    await assert.rejects(() => timeoutFetch('https://example.test', { method: 'POST', body: '{}' }));
    assert.equal(timeoutCaps[0].attempt, 1);
    assert.equal(timeoutCaps[0].status, null);
    assert.equal(timeoutCaps[0].errorKind, 'timeout');
    assert.equal(timeoutCaps[0].errorMessage.includes(fakeKey), false);
    assert.ok(timeoutCaps[0].errorMessage.includes('[REDACTED_SECRET]'));

    const { wrappedFetch: netFetch, captures: netCaps } = createPassiveFetchObserver(
      async () => { throw new TypeError(`fetch failed key=${fakeKey}`); },
      [fakeKey]
    );
    await assert.rejects(() => netFetch('https://example.test', { method: 'POST', body: '{}' }));
    assert.equal(netCaps[0].errorKind, 'network_error');
    assert.equal(netCaps[0].errorMessage.includes(fakeKey), false);

    // Verify report serialization preserves all new httpAttempts fields.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-attempts-'));
    try {
      const fxAgg = aggregateFixtureTrials('editorial', [trial]);
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'offline-test',
        summary: computeBenchmarkSummary([fxAgg]),
        fixtures: [fxAgg],
      }, 'attempts-test', [fakeKey], tmpDir);
      const parsed = JSON.parse(fs.readFileSync(written.jsonPath, 'utf8'));
      const savedAttempt1 = parsed.fixtures[0].trials[0].httpAttempts[0];
      assert.equal(savedAttempt1.attempt, 1);
      assert.equal(savedAttempt1.status, 503);
      assert.equal(savedAttempt1.retryableStatus, true);
      assert.equal(savedAttempt1.errorKind, 'http_error');
      assert.equal(savedAttempt1.errorSnippet, a1.errorSnippet);
      assert.equal(savedAttempt1.errorMessage, a1.errorMessage);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces optional run budget without interrupting active trials or skewing API/quality metrics', async () => {
    // Budget parser: disabled by default; rejects invalid values.
    assert.equal(parseRunBudgetMs([]), null);
    assert.equal(parseRunBudgetMs(['--mode=smoke']), null);
    assert.equal(parseRunBudgetMs(['--mode=formal', '--run-budget-ms=120000']), 120000);
    assert.throws(() => parseRunBudgetMs(['--run-budget-ms=0']));
    assert.throws(() => parseRunBudgetMs(['--run-budget-ms=-5']));
    assert.throws(() => parseRunBudgetMs(['--run-budget-ms=abc']));
    assert.throws(() => parseRunBudgetMs(['--run-budget-ms=12.5']));

    const miniFixtures = [CAPABILITY_FIXTURES[0], CAPABILITY_FIXTURES[1]];
    const mkOkTrial = (trialIndex) => ({
      trialIndex,
      apiStatus: 'HTTP_200',
      hasHttp200: true,
      parsedObject: true,
      technicalOutcome: 'EXECUTABLE',
      planValidity: { value: 5, na: false },
      scorableForQuality: true,
      sixDimQualityMean: 4.5,
      qualityOutcome: 'STRONG_PASS',
      qualityScores: { contentPreservation: 5 },
      plannerBlueprintHash: 'b'.repeat(64),
      blueprintReproducibility: { source: 'exact-outbound' },
    });

    // Disabled budget preserves existing behavior (runs all trials even when clock advances).
    let disabledClock = 0;
    const disabledCalls = [];
    const disabledRes = await executeBenchmarkTrials({
      fixtures: miniFixtures,
      trialsPerFixture: 2,
      inspectFixture: async (f) => ({ v: '0.1', meta: { host: f.id }, nodes: {}, styles: {} }),
      runTrial: async ({ fixture, trialIndex }) => {
        disabledCalls.push(`${fixture.id}:${trialIndex}`);
        disabledClock += 10000;
        return mkOkTrial(trialIndex);
      },
      computeFixtureHashFn: computeFixtureHash,
      runBudgetMs: null,
      now: () => disabledClock,
    });
    assert.deepEqual(disabledCalls, ['editorial:1', 'editorial:2', 'ecommerce:1', 'ecommerce:2']);
    assert.equal(disabledRes.runBudget.enabled, false);
    assert.equal(disabledRes.runBudget.exhausted, false);

    // Enabled budget:
    // - Trial 1 starts at t=0 (budget 50ms), crosses budget during execution (finishes at t=80ms).
    // - Active trial MUST be allowed to finish completely!
    // - Trial 2 of fixture 1 and all trials of fixture 2 MUST be marked NOT_RUN / SKIPPED_RUN_BUDGET.
    let clock = 0;
    const calls = [];
    let inspectedCount = 0;
    const budgetedRes = await executeBenchmarkTrials({
      fixtures: miniFixtures,
      trialsPerFixture: 2,
      inspectFixture: async (f) => {
        inspectedCount++;
        return { v: '0.1', meta: { host: f.id }, nodes: {}, styles: {} };
      },
      runTrial: async ({ fixture, trialIndex }) => {
        calls.push(`${fixture.id}:${trialIndex}`);
        clock += 80; // Exceeds 50ms budget while active request is running.
        return mkOkTrial(trialIndex);
      },
      computeFixtureHashFn: computeFixtureHash,
      runBudgetMs: 50,
      now: () => clock,
    });

    assert.deepEqual(calls, ['editorial:1']);
    assert.equal(inspectedCount, 1); // Second fixture skipped before inspection.
    assert.equal(budgetedRes.runBudget.enabled, true);
    assert.equal(budgetedRes.runBudget.budgetMs, 50);
    assert.equal(budgetedRes.runBudget.exhausted, true);
    assert.equal(budgetedRes.runBudget.elapsedMs, 80);

    const fx1 = budgetedRes.fixtureSummaries[0];
    const fx2 = budgetedRes.fixtureSummaries[1];
    assert.equal(fx1.counts.http200Count, 1);
    assert.equal(fx1.counts.scorableQualityCount, 1);
    assert.equal(fx1.counts.budgetSkippedCount, 1);
    assert.equal(fx1.counts.transientApiFailureCount, 0);
    assert.equal(fx1.counts.permanentApiFailureCount, 0);
    assert.equal(fx1.counts.harnessErrorCount, 0);
    assert.equal(fx1.trials[1].apiStatus, 'NOT_RUN');
    assert.equal(fx1.trials[1].skipReason, 'RUN_BUDGET_EXHAUSTED');
    assert.equal(fx1.trials[1].technicalOutcome, 'SKIPPED_RUN_BUDGET');
    assert.equal(fx1.fixtureSixDimQualityMean, 4.5); // Skipped trial excluded from mean.
    assert.equal(fx1.gateA.numericPlanValidityCount, 1); // Skipped trial excluded from Gate A.

    assert.equal(fx2.counts.http200Count, 0);
    assert.equal(fx2.counts.budgetSkippedCount, 2);
    assert.equal(fx2.counts.transientApiFailureCount, 0);
    assert.equal(fx2.counts.permanentApiFailureCount, 0);
    assert.equal(fx2.counts.harnessErrorCount, 0);
    assert.equal(fx2.fixtureAvailability, 'INCONCLUSIVE_RUN_BUDGET');
    assert.equal(fx2.fixtureQualityOutcome, 'INCONCLUSIVE_RUN_BUDGET');

    const summary = computeBenchmarkSummary(budgetedRes.fixtureSummaries);
    assert.equal(summary.apiHealth, 'INCONCLUSIVE_RUN_BUDGET'); // ecommerce has no HTTP 200 because it was budget-skipped.
    assert.deepEqual(summary.transientUnavailableFixtures, []);
    assert.deepEqual(summary.harnessNotRunFixtures, []);
    assert.deepEqual(summary.budgetSkippedFixtures, ['ecommerce']);
    assert.equal(summary.inconclusiveBreakdown.runBudget, 1);
    assert.equal(summary.inconclusiveBreakdown.apiUnavailable, 0);
    assert.equal(summary.inconclusiveBreakdown.harnessError, 0);

    // Report serialization preserves runBudget, budgetSkippedCount, and skipped trial fields.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-budget-'));
    try {
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'formal',
        runBudget: budgetedRes.runBudget,
        summary,
        fixtures: budgetedRes.fixtureSummaries,
      }, 'budget-test', [], tmpDir);
      const parsed = JSON.parse(fs.readFileSync(written.jsonPath, 'utf8'));
      const md = fs.readFileSync(written.mdPath, 'utf8');
      assert.deepEqual(parsed.runBudget, { enabled: true, budgetMs: 50, exhausted: true, elapsedMs: 80 });
      assert.equal(parsed.summary.apiHealth, 'INCONCLUSIVE_RUN_BUDGET');
      assert.equal(parsed.summary.inconclusiveBreakdown.runBudget, 1);
      assert.equal(parsed.fixtures[1].trials[0].skipReason, 'RUN_BUDGET_EXHAUSTED');
      assert.ok(md.includes('runBudget=1'));
      assert.ok(md.includes('Run Budget:'));
      assert.ok(md.includes('exhausted=true'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('requires every fixture to have HTTP 200 for HEALTHY API health and handles all partial/mixed budget-skip cases', () => {
    const mkOk = (i) => ({
      trialIndex: i,
      apiStatus: 'HTTP_200',
      hasHttp200: true,
      parsedObject: true,
      technicalOutcome: 'EXECUTABLE',
      planValidity: { value: 5, na: false },
      scorableForQuality: true,
      sixDimQualityMean: 4.4,
      qualityOutcome: 'STRONG_PASS',
      qualityScores: { contentPreservation: 5 },
    });
    const mkTransientFail = (i) => ({
      trialIndex: i,
      apiStatus: 'API_ERROR',
      hasHttp200: false,
      parsedObject: false,
      apiError: { code: 'UNAVAILABLE', status: 503, message: 'high demand' },
      technicalOutcome: 'GEMINI_API_ERROR',
      planValidity: { value: null, na: true },
      scorableForQuality: false,
    });
    const mkPermanentFail = (i) => ({
      trialIndex: i,
      apiStatus: 'API_ERROR',
      hasHttp200: false,
      parsedObject: false,
      apiError: { code: 'UNAUTHORIZED', status: 401, message: 'invalid api key' },
      technicalOutcome: 'GEMINI_API_ERROR',
      planValidity: { value: null, na: true },
      scorableForQuality: false,
    });
    const mkSkip = (i) => createBudgetSkippedTrial(i, { runBudgetMs: 10, elapsedMs: 15 });

    // 1. All fixtures skipped -> INCONCLUSIVE_RUN_BUDGET.
    const allSkipped = [
      aggregateFixtureTrials('editorial', [mkSkip(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('landing', [mkSkip(1), mkSkip(2), mkSkip(3)]),
    ];
    const allSkippedSummary = computeBenchmarkSummary(allSkipped);
    assert.equal(allSkippedSummary.apiHealth, 'INCONCLUSIVE_RUN_BUDGET');
    assert.deepEqual(allSkippedSummary.budgetSkippedFixtures, ['editorial', 'landing']);
    assert.deepEqual(allSkippedSummary.transientUnavailableFixtures, []);
    assert.deepEqual(allSkippedSummary.harnessNotRunFixtures, []);
    assert.equal(allSkippedSummary.inconclusiveBreakdown.runBudget, 2);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-allskip-'));
    try {
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'formal',
        runBudget: { enabled: true, budgetMs: 10, exhausted: true, elapsedMs: 15 },
        summary: allSkippedSummary,
        fixtures: allSkipped,
      }, 'all-skipped', [], tmpDir);
      const parsed = JSON.parse(fs.readFileSync(written.jsonPath, 'utf8'));
      const md = fs.readFileSync(written.mdPath, 'utf8');
      assert.equal(parsed.summary.apiHealth, 'INCONCLUSIVE_RUN_BUDGET');
      assert.ok(md.includes('`INCONCLUSIVE_RUN_BUDGET`'));
      assert.ok(md.includes('runBudget=2'));
      assert.ok(md.includes('Run Budget:'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 2. All fixtures have at least one HTTP 200, with additional trials skipped -> HEALTHY.
    const allCoveredWithSkips = [
      aggregateFixtureTrials('editorial', [mkOk(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('landing', [mkOk(1), mkOk(2), mkSkip(3)]),
    ];
    const allCoveredSummary = computeBenchmarkSummary(allCoveredWithSkips);
    assert.equal(allCoveredSummary.apiHealth, 'HEALTHY');
    assert.deepEqual(allCoveredSummary.budgetSkippedFixtures, []);
    assert.equal(allCoveredSummary.inconclusiveBreakdown.runBudget, 0);

    // 3. One fixture succeeds, remaining fixtures are budget-skipped -> INCONCLUSIVE_RUN_BUDGET.
    const oneOkRestSkipped = [
      aggregateFixtureTrials('editorial', [mkOk(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('landing', [mkSkip(1), mkSkip(2), mkSkip(3)]),
    ];
    const oneOkSummary = computeBenchmarkSummary(oneOkRestSkipped);
    assert.equal(oneOkSummary.apiHealth, 'INCONCLUSIVE_RUN_BUDGET');
    assert.deepEqual(oneOkSummary.budgetSkippedFixtures, ['landing']);
    assert.equal(oneOkSummary.inconclusiveBreakdown.runBudget, 1);

    // 4. Several fixtures succeed, remaining fixtures are budget-skipped -> INCONCLUSIVE_RUN_BUDGET.
    const severalOkRestSkipped = [
      aggregateFixtureTrials('editorial', [mkOk(1), mkOk(2), mkOk(3)]),
      aggregateFixtureTrials('ecommerce', [mkOk(1), mkOk(2), mkOk(3)]),
      aggregateFixtureTrials('dashboard', [mkOk(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('docs', [mkSkip(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('landing', [mkSkip(1), mkSkip(2), mkSkip(3)]),
    ];
    const severalOkSummary = computeBenchmarkSummary(severalOkRestSkipped);
    assert.equal(severalOkSummary.apiHealth, 'INCONCLUSIVE_RUN_BUDGET');
    assert.deepEqual(severalOkSummary.budgetSkippedFixtures, ['docs', 'landing']);
    assert.equal(severalOkSummary.inconclusiveBreakdown.runBudget, 2);

    // 5. A successful fixture plus genuine 503 failures and budget skips -> DEGRADED.
    const okPlus503PlusSkip = [
      aggregateFixtureTrials('editorial', [mkOk(1), mkOk(2), mkOk(3)]),
      aggregateFixtureTrials('ecommerce', [mkTransientFail(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('landing', [mkSkip(1), mkSkip(2), mkSkip(3)]),
    ];
    const degradedSummary = computeBenchmarkSummary(okPlus503PlusSkip);
    assert.equal(degradedSummary.apiHealth, 'DEGRADED');
    assert.deepEqual(degradedSummary.transientUnavailableFixtures, ['ecommerce']);
    assert.deepEqual(degradedSummary.budgetSkippedFixtures, ['landing']);
    assert.equal(degradedSummary.inconclusiveBreakdown.runBudget, 1);

    // 6. Permanent API/config failure plus budget skips -> BLOCKED.
    const permanentPlusSkip = [
      aggregateFixtureTrials('editorial', [mkPermanentFail(1), mkSkip(2), mkSkip(3)]),
      aggregateFixtureTrials('landing', [mkSkip(1), mkSkip(2), mkSkip(3)]),
    ];
    const blockedSummary = computeBenchmarkSummary(permanentPlusSkip);
    assert.equal(blockedSummary.apiHealth, 'BLOCKED');
    assert.deepEqual(blockedSummary.budgetSkippedFixtures, ['landing']);
    assert.equal(blockedSummary.inconclusiveBreakdown.runBudget, 1);

    // 7. No budget configured and all fixtures meet original criterion -> HEALTHY.
    const noBudget = [
      aggregateFixtureTrials('editorial', [mkOk(1), mkOk(2), mkOk(3)]),
      aggregateFixtureTrials('landing', [mkOk(1), mkOk(2), mkOk(3)]),
    ];
    const noBudgetSummary = computeBenchmarkSummary(noBudget);
    assert.equal(noBudgetSummary.apiHealth, 'HEALTHY');
    assert.deepEqual(noBudgetSummary.budgetSkippedFixtures, []);
    assert.equal(noBudgetSummary.inconclusiveBreakdown.runBudget, 0);
  });

  it('distinguishes executable plans with ops, global-only empty-operations plans, and non-executable plans without altering planValidity', () => {
    const withOpsPlan = {
      version: '2.0',
      intent: 'Group and style',
      global: { colorScheme: 'light', cssVariables: { '--bg': '#fff' } },
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e1', set: { backgroundColor: 'var(--bg)' } }],
    };
    const globalOnlyEmptyPlan = {
      version: '2.0',
      intent: 'Theme only',
      global: { colorScheme: 'dark', cssVariables: { '--bg': '#0b1020' } },
      operations: [],
    };
    const bareEmptyPlan = {
      version: '2.0',
      intent: 'No changes',
      operations: [],
    };

    // Quality eligibility keeps empty operations non-scorable while accurately noting global theming.
    const eligGlobalOnly = evaluateQualityEligibility('EXECUTABLE', globalOnlyEmptyPlan);
    assert.equal(eligGlobalOnly.eligible, false);
    assert.equal(eligGlobalOnly.defaultEmptyScores.visualCoherence.na, true);
    assert.match(eligGlobalOnly.defaultEmptyScores.visualCoherence.reason, /Global theming emitted without element operations/);

    const eligBareEmpty = evaluateQualityEligibility('EXECUTABLE', bareEmptyPlan);
    assert.equal(eligBareEmpty.eligible, false);
    assert.equal(eligBareEmpty.defaultEmptyScores.visualCoherence.reason, 'No style/global declarations emitted');

    // Empty operations remain structurally valid with planValidity 5.
    const pvGlobalOnly = computePlanValidity('EXECUTABLE', { preparedResult: { executable: true, diagnostics: [] } });
    assert.equal(pvGlobalOnly.value, 5);
    assert.equal(pvGlobalOnly.na, false);

    // Aggregate metrics distinguish all 3 cases cleanly (plus non-executable empty-ops).
    const fxExecWithOps = aggregateFixtureTrials('editorial', [
      {
        apiStatus: 'HTTP_200', hasHttp200: true, parsedObject: true,
        technicalOutcome: 'EXECUTABLE', planValidity: { value: 5, na: false },
        scorableForQuality: true, qualityOutcome: 'STRONG_PASS', sixDimQualityMean: 4.5,
        qualityScores: { contentPreservation: 5 },
        parsedPlan: withOpsPlan,
      },
    ]);
    assert.equal(fxExecWithOps.counts.executableCount, 1);
    assert.equal(fxExecWithOps.counts.executableWithOpsCount, 1);
    assert.equal(fxExecWithOps.counts.emptyOperationsCount, 0);

    const fxGlobalOnly = aggregateFixtureTrials('landing', [
      {
        apiStatus: 'HTTP_200', hasHttp200: true, parsedObject: true,
        technicalOutcome: 'EXECUTABLE', planValidity: pvGlobalOnly,
        scorableForQuality: false, qualityOutcome: null, sixDimQualityMean: null,
        parsedPlan: globalOnlyEmptyPlan,
      },
    ]);
    assert.equal(fxGlobalOnly.counts.executableCount, 1);
    assert.equal(fxGlobalOnly.counts.executableWithOpsCount, 0);
    assert.equal(fxGlobalOnly.counts.emptyOperationsCount, 1);

    const fxRejected = aggregateFixtureTrials('dashboard', [
      {
        apiStatus: 'HTTP_200', hasHttp200: true, parsedObject: true,
        technicalOutcome: 'SCHEMA_OR_VALIDATION_REJECTED', planValidity: { value: 2, na: false },
        scorableForQuality: false, qualityOutcome: null, sixDimQualityMean: null,
        parsedPlan: withOpsPlan,
      },
    ]);
    assert.equal(fxRejected.counts.executableCount, 0);
    assert.equal(fxRejected.counts.executableWithOpsCount, 0);
    assert.equal(fxRejected.counts.emptyOperationsCount, 0);

    const fxRejectedEmpty = aggregateFixtureTrials('docs', [
      {
        apiStatus: 'HTTP_200', hasHttp200: true, parsedObject: true,
        technicalOutcome: 'SCHEMA_OR_VALIDATION_REJECTED', planValidity: { value: 2, na: false },
        scorableForQuality: false, qualityOutcome: null, sixDimQualityMean: null,
        parsedPlan: bareEmptyPlan,
      },
    ]);
    assert.equal(fxRejectedEmpty.counts.executableCount, 0);
    assert.equal(fxRejectedEmpty.counts.executableWithOpsCount, 0);
    assert.equal(fxRejectedEmpty.counts.emptyOperationsCount, 1);

    const summary = computeBenchmarkSummary([fxExecWithOps, fxGlobalOnly, fxRejected, fxRejectedEmpty]);
    assert.equal(summary.usableOutputHealth.fixturesWithExecutable, 2);
    assert.equal(summary.usableOutputHealth.fixturesWithExecutableWithOps, 1);
    assert.equal(summary.usableOutputHealth.fixturesWithEmptyOperations, 2);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43a-exec-ops-'));
    try {
      const written = writeRedactedReport({
        benchmarkVersion: BENCHMARK_VERSION,
        mode: 'offline-test',
        summary,
        fixtures: [fxExecWithOps, fxGlobalOnly, fxRejected, fxRejectedEmpty],
      }, 'exec-ops-test', [], tmpDir);
      const md = fs.readFileSync(written.mdPath, 'utf8');
      assert.match(md, /executable=2\/4, executableWithOps=1\/4, emptyOperations=2\/4/);
      assert.match(md, /\| Fixture \| HTTP 200 \| Parsed \| Scorable \| Exec \| Exec w\/ Ops \| Empty Ops \|/);
      assert.match(md, /\| editorial \| 1\/1 \| 1\/1 \| 1\/1 \| 1\/1 \| 1\/1 \| 0\/1 \|/);
      assert.match(md, /\| landing \| 1\/1 \| 1\/1 \| 0\/1 \| 1\/1 \| 0\/1 \| 1\/1 \|/);
      assert.match(md, /\| dashboard \| 1\/1 \| 1\/1 \| 0\/1 \| 0\/1 \| 0\/1 \| 0\/1 \|/);
      assert.match(md, /\| docs \| 1\/1 \| 1\/1 \| 0\/1 \| 0\/1 \| 0\/1 \| 1\/1 \|/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('records finishReason, thoughtsTokenCount, and suspiciousCssValues diagnostically without altering validation', async () => {
    const mockResp = {
      candidates: [{
        finishReason: 'STOP',
        content: {
          parts: [{
            text: JSON.stringify({
              version: '2.0',
              intent: 'Diag test',
              global: {
                colorScheme: 'dark',
                cssVariables: {
                  '--clean': 'rgb(15, 23, 42)',
                  '--space': ' #070b14',
                  '--semi': 'rgba(1, 2, 3, 0.5);',
                  '--dash': 'rgb(11, 15, 23)--',
                  '--garbled': 'rgba(148, 163, 184, 0.18 Slate, 0.18)',
                },
              },
              operations: [
                { operationId: 'op1', op: 'style', targetId: 'e1', set: { backgroundColor: 'var(--clean)' } },
              ],
            }),
          }],
        },
      }],
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: 50,
        thoughtsTokenCount: 1200,
        totalTokenCount: 1350,
      },
    };
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify(mockResp), { status: 200, headers: { 'content-type': 'application/json' } });
    try {
      const obs = createPassiveFetchObserver(globalThis.fetch, ['test-secret']);
      const r = await obs.wrappedFetch('https://example.invalid', { method: 'POST', body: '{}' });
      await r.json();
      assert.equal(obs.captures.length, 1);
      assert.equal(obs.captures[0].finishReason, 'STOP');
      assert.equal(obs.captures[0].tokenUsage.thoughts, 1200);
      assert.equal(obs.captures[0].tokenUsage.candidates, 50);
    } finally {
      globalThis.fetch = origFetch;
    }

    const dirtyMetrics = computeDeterministicMetrics(JSON.parse(mockResp.candidates[0].content.parts[0].text));
    assert.equal(dirtyMetrics.suspiciousCssValues.length, 4);
    assert.deepEqual(
      dirtyMetrics.suspiciousCssValues.map((x) => [x.property, x.reasons]),
      [
        ['--space', ['surrounding_whitespace']],
        ['--semi', ['trailing_semicolon']],
        ['--dash', ['trailing_double_dash']],
        ['--garbled', ['unexpected_token_in_color_fn']],
      ]
    );

    const cleanMetrics = computeDeterministicMetrics({
      version: '2.0',
      intent: 'Clean',
      global: { colorScheme: 'light', cssVariables: { '--bg': 'rgb(255, 255, 255)' } },
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e1', set: { backgroundColor: 'var(--bg)' } }],
    });
    assert.deepEqual(cleanMetrics.suspiciousCssValues, []);
  });
});
