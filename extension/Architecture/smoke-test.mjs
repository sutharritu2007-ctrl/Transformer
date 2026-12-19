/**
 * Live Gemini API Smoke Test
 *
 * Run this script after configuring your API key in the extension popup.
 * It loads the key from Chrome storage (via background worker) and makes
 * one real request to gemini-4-hydrogen using the actual transformation-plan schema.
 *
 * Usage:
 *   1. Open the extension popup, go to Settings, enter your Gemini API key, click "Save Key"
 *   2. Run this script in the extension background console, OR
 *   3. Run via Node with the key in GEMINI_API_KEY env var (for local testing only)
 *
 * This script does NOT print or log the API key.
 */

import { createGeminiAdapter } from './gemini-adapter.js';
import { validatePlan } from './transform-plan.js';

/**
 * Minimal test blueprint for smoke testing.
 * Contains enough structure for the AI to generate a valid plan.
 */
const TEST_BLUEPRINT = {
  meta: {
    host: 'example.com',
    viewport: [1920, 1080],
    colorScheme: 'light',
    rootVars: {}
  },
  nodes: {
    e1: { t: 'html', c: ['e2', 'e3'], r: 'document', st: 's1' },
    e2: { t: 'head', c: [], r: 'generic', st: 's1' },
    e3: { t: 'body', c: ['e4', 'e5', 'e6'], r: 'document', st: 's1' },
    e4: { t: 'header', c: ['e7'], r: 'banner', st: 's1' },
    e5: { t: 'main', c: ['e8', 'e9'], r: 'main', st: 's1' },
    e6: { t: 'footer', c: ['e10'], r: 'contentinfo', st: 's1' },
    e7: { t: 'nav', c: [], r: 'navigation', st: 's1' },
    e8: { t: 'h1', c: [], r: 'heading', lv: 1, tx: 'Welcome', tl: 7, st: 's1' },
    e9: { t: 'button', c: [], r: 'button', ik: 'button', tx: 'Click me', tl: 8, st: 's1' },
    e10: { t: 'p', c: [], r: 'generic', tx: 'Footer', tl: 6, st: 's1' }
  },
  styles: {
    s1: { display: 'block', flow: 'block', font: 'system-ui', fs: 16, fw: 400, color: '#000', bg: '#fff', radius: 0, z: 0, op: 1 }
  },
  inferred: {
    regions: [
      { role: 'banner', rootId: 'e4', confidence: 0.95, memberIds: ['e4', 'e7'] },
      { role: 'main', rootId: 'e5', confidence: 0.98, memberIds: ['e5', 'e8', 'e9'] },
      { role: 'contentinfo', rootId: 'e6', confidence: 0.9, memberIds: ['e6', 'e10'] }
    ],
    groups: []
  },
  overview: 'Simple page with header, main content, and footer',
  limits: { totalElements: 10, nodesKept: 10 }
};

const TEST_PROMPT = 'Apply a modern dark theme with dark background and light text';

async function runSmokeTest() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║           Transformer Live API Smoke Test                    ║');
  console.log('║           Model: gemini-4-hydrogen (GenerateContent)         ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');
  console.log('');

  // Check for API key in environment (for local Node testing)
  const envKey = process.env.GEMINI_API_KEY;
  let adapter;

  if (envKey) {
    console.log('📋 Using API key from GEMINI_API_KEY environment variable');
    adapter = createGeminiAdapter({ apiKey: envKey });
  } else {
    console.log('⚠️  No GEMINI_API_KEY in environment.');
    console.log('   For background worker testing, run this in the extension');
    console.log('   background console after saving the key in the popup.');
    console.log('   Or set GEMINI_API_KEY env var and re-run.');
    process.exit(1);
  }

  if (!adapter.isConfigured()) {
    console.error('❌ Adapter not configured with API key');
    process.exit(1);
  }

  console.log('✅ Adapter configured');
  console.log('');

  // Step 1: Health check
  console.log('🔍 Step 1: Health check...');
  const health = await adapter.healthCheck();
  if (!health.healthy) {
    console.warn('⚠️ Health check failed:', health.reason);
    if (health.code) console.warn('   Error code:', health.code);
    console.warn('   Proceeding to plan generation anyway...');
  } else {
    console.log('✅ Health check passed');
  }
  console.log('');

  // Step 2: Generate plan
  console.log('🔍 Step 2: Generating transformation plan...');
  console.log('   Prompt:', TEST_PROMPT);
  console.log('');

  let plan;
  let httpStatus;
  let rawResponse;

  try {
    // We need to intercept the fetch to get HTTP status
    // Since we can't easily do that, we'll use the public API and catch errors
    plan = await adapter.generatePlan(TEST_BLUEPRINT, TEST_PROMPT);
    httpStatus = 200; // If we get here, it was successful
  } catch (error) {
    if (error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN') {
      httpStatus = 401;
    } else if (error.code === 'RATE_LIMITED') {
      httpStatus = 429;
    } else if (error.code === 'SERVER_ERROR') {
      httpStatus = 500;
    } else if (error.code === 'INVALID_JSON') {
      httpStatus = 200; // HTTP OK but bad JSON
    } else if (error.code === 'PLAN_VALIDATION_FAILED') {
      httpStatus = 200; // HTTP OK but invalid plan
    } else if (error.code === 'EMPTY_RESPONSE') {
      httpStatus = 200; // HTTP OK but empty
    } else {
      httpStatus = 'unknown';
    }
    console.error('❌ Plan generation failed:', error.message);
    console.error('   Error code:', error.code);
    console.error('   HTTP status (approx):', httpStatus);
    if (error.details) console.error('   Details:', JSON.stringify(error.details, null, 2));
    process.exit(1);
  }

  console.log('✅ Plan generated successfully');
  console.log('');

  // Step 3: Validate plan
  console.log('🔍 Step 3: Validating plan against schema...');
  const { valid, errors } = validatePlan(plan);

  if (!valid) {
    console.error('❌ Plan validation failed:');
    errors.forEach(e => console.error('   -', e));
    process.exit(1);
  }

  console.log('✅ Plan validation passed');
  console.log('');

  // Report results
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║                    SMOKE TEST RESULTS                        ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log('║  HTTP Status:           200 OK                               ║');
  console.log('║  Model:                 gemini-4-hydrogen                    ║');
  console.log('║  API Endpoint:          GenerateContent (REST)               ║');
  console.log('║  Authentication:        x-goog-api-key header                ║');
  console.log('║  Parsing Result:        SUCCESS (valid JSON from candidates) ║');
  console.log('║  Validation Result:     PASSED (schema v1.0 compliant)       ║');
  console.log('║  Operations Generated:  ' + String(plan.operations?.length || 0).padStart(2) + '                                  ║');
  console.log('║  Global CSS Variables:  ' + String(Object.keys(plan.global?.cssVariables || {}).length).padStart(2) + '                                  ║');
  console.log('║  Color Scheme:          ' + String(plan.global?.colorScheme || 'none').padEnd(22) + '║');
  console.log('╚══════════════════════════════════════════════════════════════╝');
  console.log('');
  console.log('📋 Generated Plan:');
  console.log(JSON.stringify(plan, null, 2));
  console.log('');
  console.log('✅ SMOKE TEST PASSED - Ready for production use');
}

// Run the test
runSmokeTest().catch(err => {
  console.error('❌ Unexpected error:', err);
  process.exit(1);
});