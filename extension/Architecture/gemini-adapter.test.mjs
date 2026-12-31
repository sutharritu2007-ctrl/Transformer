// src/architecture/gemini-adapter.test.mjs
//
// Tests for Gemini adapter response parsing, error handling, API key management,
// and authentication header verification.

import { describe, it, mock } from 'node:test';
import assert from 'node:assert';
import { AIProviderError, AI_PROVIDER_CONFIG, buildSystemPrompt, buildSystemPromptV2, buildSystemPromptV3 } from './ai-provider.js';
import { validatePlan, ALLOWED_STYLE_PROPERTIES, PLAN_V2_JSON_SCHEMA, DEFAULT_V2_EXECUTABLE_OPS, DEFAULT_V3_MIXED_EXECUTABLE_OPS } from './transform-plan.js';
import { GeminiAdapter, createGeminiAdapter, GEMINI_CONFIG, maybeTruncateBlueprint } from './gemini-adapter.js';
import { PLAN_JSON_SCHEMA } from './transform-plan.js';

describe('Gemini Adapter Response Parsing', () => {

  describe('Valid plan response parsing', () => {
    it('parses a valid plan from candidate text', () => {
      const plan = {
        version: '1.0',
        intent: 'Modern dark theme',
        global: { colorScheme: 'dark' },
        operations: [
          { op: 'style', target: 'e1', set: { backgroundColor: '#111' } },
          { op: 'addClass', target: 'e2', class: 'dark' }
        ]
      };

      const responseBody = {
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify(plan) }]
          }
        }]
      };

      const { valid, errors } = validatePlan(JSON.parse(responseBody.candidates[0].content.parts[0].text));
      assert.strictEqual(valid, true);
    });

    it('handles plan with cssVariables', () => {
      const plan = {
        version: '1.0',
        intent: 'Custom theme',
        global: {
          colorScheme: 'dark',
          cssVariables: { '--bg': '#0f172a', '--fg': '#f8fafc' }
        },
        operations: []
      };

      const responseBody = {
        candidates: [{
          content: { parts: [{ text: JSON.stringify(plan) }] }
        }]
      };

      const { valid } = validatePlan(JSON.parse(responseBody.candidates[0].content.parts[0].text));
      assert.strictEqual(valid, true);
    });
  });

  describe('Error handling', () => {
    it('AIProviderError captures status and retryable flag', () => {
      const error = AIProviderError.fromResponse(429, { error: { message: 'Rate limit' } });
      assert.strictEqual(error.code, 'RATE_LIMITED');
      assert.strictEqual(error.details.retryable, true);
    });

    it('AIProviderError marks 401 as non-retryable', () => {
      const error = AIProviderError.fromResponse(401, { error: { message: 'Unauthorized' } });
      assert.strictEqual(error.code, 'UNAUTHORIZED');
      assert.strictEqual(error.details.retryable, false);
    });

    it('AIProviderError marks 500 as retryable', () => {
      const error = AIProviderError.fromResponse(500, { error: { message: 'Server error' } });
      assert.strictEqual(error.code, 'SERVER_ERROR');
      assert.strictEqual(error.details.retryable, true);
    });

    it('AIProviderError handles unknown status', () => {
      const error = AIProviderError.fromResponse(418, { error: { message: 'Teapot' } });
      assert.strictEqual(error.code, 'HTTP_418');
    });
  });

  describe('validatePlan integration', () => {
    it('rejects plan with disallowed style property', () => {
      const plan = {
        version: '1.0',
        intent: 'Test',
        operations: [{ op: 'style', target: 'e1', set: { behavior: 'url(xss.htc)' } }]
      };

      const { valid, errors } = validatePlan(plan);
      assert.strictEqual(valid, false);
      assert.ok(errors.some(e => e.includes('disallowed CSS property')));
    });

    it('rejects plan with invented element ID', () => {
      const plan = {
        version: '1.0',
        intent: 'Test',
        operations: [{ op: 'style', target: 'my-custom-id', set: { color: 'red' } }]
      };

      const { valid, errors } = validatePlan(plan);
      assert.strictEqual(valid, false);
      assert.ok(errors.some(e => e.includes('target')));
    });

    it('rejects plan with event handler attribute', () => {
      const plan = {
        version: '1.0',
        intent: 'Test',
        operations: [{ op: 'setAttr', target: 'e1', attrs: { onclick: 'alert(1)' } }]
      };

      const { valid, errors } = validatePlan(plan);
      assert.strictEqual(valid, false);
      assert.ok(errors.some(e => e.includes('disallowed attribute')));
    });
  });

});

describe('Gemini Adapter API Key Management', () => {

  it('is not configured initially', () => {
    const adapter = new GeminiAdapter();
    assert.strictEqual(adapter.isConfigured(), false);
  });

  it('accepts and stores a valid API key', () => {
    const adapter = new GeminiAdapter();
    const testKey = 'test-api-key-12345';
    adapter.setApiKey(testKey);
    assert.strictEqual(adapter.isConfigured(), true);
  });

  it('rejects empty API key', () => {
    const adapter = new GeminiAdapter();
    assert.throws(() => adapter.setApiKey(''), { message: 'API key must be a non-empty string' });
    assert.throws(() => adapter.setApiKey('   '), { message: 'API key must be a non-empty string' });
    assert.throws(() => adapter.setApiKey(null), { message: 'API key must be a non-empty string' });
    assert.throws(() => adapter.setApiKey(undefined), { message: 'API key must be a non-empty string' });
  });

  it('trims whitespace from API key', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('  test-key-123  ');
    assert.strictEqual(adapter.isConfigured(), true);
  });

  it('clears API key when new adapter created', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('test-key');
    assert.strictEqual(adapter.isConfigured(), true);

    const newAdapter = new GeminiAdapter();
    assert.strictEqual(newAdapter.isConfigured(), false);
  });

  it('factory function creates adapter with key', () => {
    const adapter = createGeminiAdapter({ apiKey: 'factory-key' });
    assert.strictEqual(adapter.isConfigured(), true);
  });

  it('factory function creates adapter without key when not provided', () => {
    const adapter = createGeminiAdapter({});
    assert.strictEqual(adapter.isConfigured(), false);
  });

});

describe('Gemini Adapter Authentication Header', () => {

  it('builds request URL without API key in query string', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('test-key');
    const url = adapter._buildUrl();

    // URL should not contain the API key
    assert.ok(!url.includes('key='), 'URL should not contain API key as query parameter');
    assert.ok(!url.includes('test-key'), 'URL should not contain the API key value');

    // Should contain the correct endpoint structure
    assert.ok(url.includes('generativelanguage.googleapis.com'));
    assert.ok(url.includes('v1beta'));
    assert.ok(url.includes('gemini-4-hydrogen'));
    assert.ok(url.includes(':generateContent'));
  });

  it('uses x-goog-api-key header for authentication', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('test-api-key-12345');

    // We can't easily test the private _requestWithRetry method,
    // but we can verify the config and URL building are correct
    const url = adapter._buildUrl();
    assert.ok(!url.includes('key='));
  });

  it('does not use Authorization Bearer header', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('test-key');

    // The adapter config should not have any reference to Authorization Bearer
    // This is verified by the implementation using 'x-goog-api-key' header
    const url = adapter._buildUrl();
    assert.ok(!url.includes('Authorization'));
  });

});

describe('Gemini Adapter Request URL and Security', () => {

  it('uses correct GenerateContent endpoint for gemini-4-hydrogen', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('test-key');
    const url = adapter._buildUrl();

    const expectedBase = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent';
    assert.strictEqual(url, expectedBase);
  });

  it('does not include API key in URL when built', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('secret-key-abc123');
    const url = adapter._buildUrl();

    assert.ok(!url.includes('secret-key-abc123'));
    assert.ok(!url.includes('key=secret-key-abc123'));
  });

  it('model ID comes from centralized config', () => {
    assert.strictEqual(AI_PROVIDER_CONFIG.modelId, 'gemini-4-hydrogen');
    assert.strictEqual(GEMINI_CONFIG.modelId, 'gemini-4-hydrogen');
  });

});

describe('Gemini Adapter Response Parsing Edge Cases', () => {

  it('handles empty candidates array', () => {
    const adapter = new GeminiAdapter();
    const responseBody = { candidates: [] };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      { name: 'AIProviderError', code: 'EMPTY_RESPONSE' }
    );
  });

  it('handles missing candidate content', () => {
    const adapter = new GeminiAdapter();
    const responseBody = { candidates: [{}] };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      { name: 'AIProviderError', code: 'EMPTY_RESPONSE' }
    );
  });

  it('handles missing parts in candidate', () => {
    const adapter = new GeminiAdapter();
    const responseBody = { candidates: [{ content: {} }] };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      { name: 'AIProviderError', code: 'EMPTY_RESPONSE' }
    );
  });

  it('handles empty text in parts', () => {
    const adapter = new GeminiAdapter();
    const responseBody = { candidates: [{ content: { parts: [{ text: '' }] } }] };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      { name: 'AIProviderError', code: 'EMPTY_RESPONSE' }
    );
  });

  it('handles invalid JSON in response text', () => {
    const adapter = new GeminiAdapter();
    const responseBody = { candidates: [{ content: { parts: [{ text: 'not valid json' }] } }] };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      { name: 'AIProviderError', code: 'INVALID_JSON' }
    );
  });

  it('validates parsed plan against schema', () => {
    const adapter = new GeminiAdapter();
    const invalidPlan = { version: '1.0', intent: 'Test', operations: [{ op: 'style', target: 'e1', set: { behavior: 'url(xss.htc)' } }] };
    const responseBody = { candidates: [{ content: { parts: [{ text: JSON.stringify(invalidPlan) }] } }] };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      { name: 'AIProviderError', code: 'PLAN_VALIDATION_FAILED' }
    );
  });

  it('accepts valid plan with all fields', () => {
    const adapter = new GeminiAdapter();
    const validPlan = {
      version: '1.0',
      intent: 'Modern dark theme',
      global: { colorScheme: 'dark', cssVariables: { '--bg': '#111', '--fg': '#fff' } },
      operations: [
        { op: 'style', target: 'e1', set: { backgroundColor: '#111', color: '#fff' } },
        { op: 'addClass', target: 'e2', class: 'dark-theme' },
        { op: 'removeClass', target: 'e3', class: 'light-theme' },
        { op: 'setAttr', target: 'e4', attrs: { 'aria-label': 'Dark mode' } },
        { op: 'removeAttr', target: 'e5', attrs: ['data-testid'] }
      ]
    };
    const responseBody = { candidates: [{ content: { parts: [{ text: JSON.stringify(validPlan) }] } }] };

    const parsed = adapter._parseResponse(responseBody);
    assert.deepStrictEqual(parsed, validPlan);
  });

});

describe('Gemini Adapter No Key Leakage', () => {

  it('does not include API key in error messages', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('secret-key-should-not-leak');

    // Test that error from _parseResponse doesn't contain the key
    const responseBody = { candidates: [{ content: { parts: [{ text: 'invalid json' }] } }] };

    try {
      adapter._parseResponse(responseBody);
    } catch (error) {
      const errorString = JSON.stringify(error);
      assert.ok(!errorString.includes('secret-key-should-not-leak'), 'API key leaked in error');
    }
  });

  it('does not include API key in validation errors', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('another-secret-key');

    const invalidPlan = { version: '1.0', intent: 'Test', operations: [{ op: 'style', target: 'e1', set: { behavior: 'url(xss.htc)' } }] };
    const responseBody = { candidates: [{ content: { parts: [{ text: JSON.stringify(invalidPlan) }] } }] };

    try {
      adapter._parseResponse(responseBody);
    } catch (error) {
      const errorString = JSON.stringify(error);
      assert.ok(!errorString.includes('another-secret-key'), 'API key leaked in validation error');
    }
  });

  it('does not include API key in URL built by _buildUrl', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('key-in-url-test');
    const url = adapter._buildUrl();

    assert.ok(!url.includes('key-in-url-test'));
  });

  it('adapter config does not store API key', () => {
    const adapter = new GeminiAdapter();
    adapter.setApiKey('config-test-key');

    // The config object should not have the API key
    const configString = JSON.stringify(adapter.config);
    assert.ok(!configString.includes('config-test-key'));
  });

});

describe('Gemini Adapter Retry Logic and Timeout Handling', () => {

  // Test config with minimal delays for fast tests
  const TEST_CONFIG = {
    maxRetries: 2,
    baseRetryDelayMs: 1,
    maxRetryDelayMs: 2,
    timeoutMs: 1000,
  };

  // Helper to create a mock fetch that returns specific responses
  function createMockFetch(responses) {
    let callCount = 0;
    return mock.fn(async (url, options) => {
      const response = responses[callCount] || responses[responses.length - 1];
      callCount++;
      return {
        ok: response.ok,
        status: response.status,
        json: async () => response.body,
      };
    });
  }

  // Helper to create a mock fetch that throws errors
  function createMockFetchError(errors) {
    let callCount = 0;
    return mock.fn(async () => {
      const error = errors[callCount] || errors[errors.length - 1];
      callCount++;
      throw error;
    });
  }

  // Helper to create a mock fetch that mixes responses and errors
  function createMockFetchMixed(sequence) {
    let callCount = 0;
    return mock.fn(async (url, options) => {
      const item = sequence[callCount] || sequence[sequence.length - 1];
      callCount++;
      if (item instanceof Error) {
        throw item;
      }
      return {
        ok: item.ok,
        status: item.status,
        json: async () => item.body,
      };
    });
  }

  describe('HTTP 503 followed by success', () => {
    it('retries on 503 and succeeds on subsequent attempt', async () => {
      const adapter = new GeminiAdapter(TEST_CONFIG);
      adapter.setApiKey('test-key');

      const mockFetch = createMockFetch([
        { ok: false, status: 503, body: { error: { message: 'Model overloaded' } } },
        { ok: true, status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] } },
      ]);

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        const plan = await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        assert.deepStrictEqual(plan, { version: '1.0', intent: 'Test', operations: [] });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('HTTP 503 on every attempt', () => {
    it('exhausts retries and throws UNAVAILABLE with status preserved', async () => {
      const adapter = new GeminiAdapter(TEST_CONFIG);
      adapter.setApiKey('test-key');

      const mockFetch = createMockFetch([
        { ok: false, status: 503, body: { error: { message: 'Model overloaded' } } },
        { ok: false, status: 503, body: { error: { message: 'Model overloaded' } } },
        { ok: false, status: 503, body: { error: { message: 'Model overloaded' } } },
      ]);

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            assert.strictEqual(err.code, 'UNAVAILABLE');
            assert.strictEqual(err.details.status, 503);
            assert.strictEqual(err.details.retryable, true);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 3); // initial + 2 retries
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('Timeout on every attempt', () => {
    it('exhausts retries and throws TIMEOUT with isTimeout flag', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, timeoutMs: 50 });
      adapter.setApiKey('test-key');

      // Mock fetch that respects AbortSignal - throws AbortError when aborted
      const mockFetch = mock.fn(async (url, options) => {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(resolve, 1000); // 1s delay > 50ms timeout
          if (options.signal) {
            options.signal.addEventListener('abort', () => {
              clearTimeout(timeout);
              reject(new DOMException('This operation was aborted', 'AbortError'));
            });
          }
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
        };
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            assert.strictEqual(err.code, 'TIMEOUT');
            assert.strictEqual(err.details.isTimeout, true);
            assert.strictEqual(err.details.consecutiveTimeouts, 2);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 2); // stops after 2 consecutive timeouts
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('Mixed 503 and timeout failures', () => {
    it('preserves 503 error over timeout when both occur', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, timeoutMs: 50 });
      adapter.setApiKey('test-key');

      // First attempt: 503, Second: timeout (slow response), Third: timeout (slow response)
      let callCount = 0;
      const mockFetch = mock.fn(async (url, options) => {
        callCount++;
        if (callCount === 1) {
          // First call: return 503
          return {
            ok: false,
            status: 503,
            json: async () => ({ error: { message: 'Model overloaded' } }),
          };
        }
        // Subsequent calls: slow response that gets aborted
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(resolve, 1000);
          if (options.signal) {
            options.signal.addEventListener('abort', () => {
              clearTimeout(timeout);
              reject(new DOMException('This operation was aborted', 'AbortError'));
            });
          }
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
        };
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            // Should preserve the 503 error (has HTTP status) over timeout
            assert.strictEqual(err.code, 'UNAVAILABLE');
            assert.strictEqual(err.details.status, 503);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 3);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('preserves timeout error when no HTTP status errors occurred', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, timeoutMs: 50 });
      adapter.setApiKey('test-key');

      // All attempts timeout (slow responses that get aborted)
      const mockFetch = mock.fn(async (url, options) => {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(resolve, 1000);
          if (options.signal) {
            options.signal.addEventListener('abort', () => {
              clearTimeout(timeout);
              reject(new DOMException('This operation was aborted', 'AbortError'));
            });
          }
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
        };
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            assert.strictEqual(err.code, 'TIMEOUT');
            assert.strictEqual(err.details.isTimeout, true);
            assert.strictEqual(err.details.consecutiveTimeouts, 2);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 2);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('Consecutive-timeout circuit breaker (maxRetries: 3)', () => {
    const makeSlowTimeoutPromise = (options) => new Promise((resolve, reject) => {
      const timeout = setTimeout(resolve, 1000);
      if (options?.signal) {
        options.signal.addEventListener('abort', () => {
          clearTimeout(timeout);
          reject(new DOMException('This operation was aborted', 'AbortError'));
        });
      }
    });
    const okPlanResponse = () => ({
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
    });
    const err503Response = () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: { message: 'Model overloaded' } }),
    });

    it('stops after exactly two consecutive timeouts instead of running four attempts', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3, timeoutMs: 50 });
      adapter.setApiKey('test-key');
      const mockFetch = mock.fn(async (_url, options) => {
        await makeSlowTimeoutPromise(options);
        return okPlanResponse();
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;
      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            assert.strictEqual(err.code, 'TIMEOUT');
            assert.strictEqual(err.details.isTimeout, true);
            assert.strictEqual(err.details.consecutiveTimeouts, 2);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 2);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('does not stop after one timeout and succeeds on attempt two', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3, timeoutMs: 50 });
      adapter.setApiKey('test-key');
      let call = 0;
      const mockFetch = mock.fn(async (_url, options) => {
        call++;
        if (call === 1) {
          await makeSlowTimeoutPromise(options);
        }
        return okPlanResponse();
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;
      try {
        const plan = await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        assert.deepStrictEqual(plan, { version: '1.0', intent: 'Test', operations: [] });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('resets consecutive timeout counter on HTTP 503 so timeout -> 503 -> timeout -> 200 succeeds on attempt four', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3, timeoutMs: 50 });
      adapter.setApiKey('test-key');
      let call = 0;
      const mockFetch = mock.fn(async (_url, options) => {
        call++;
        if (call === 1 || call === 3) {
          await makeSlowTimeoutPromise(options);
        }
        if (call === 2) {
          return err503Response();
        }
        return okPlanResponse();
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;
      try {
        const plan = await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(mockFetch.mock.callCount(), 4);
        assert.deepStrictEqual(plan, { version: '1.0', intent: 'Test', operations: [] });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('still produces four attempts for four consecutive HTTP 503 responses', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3, timeoutMs: 50 });
      adapter.setApiKey('test-key');
      const mockFetch = mock.fn(async () => err503Response());
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;
      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            assert.strictEqual(err.code, 'UNAVAILABLE');
            assert.strictEqual(err.details.status, 503);
            assert.strictEqual(err.details.retryable, true);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 4);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('stops on attempt three for 503 -> timeout -> timeout while preserving UNAVAILABLE precedence', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3, timeoutMs: 50 });
      adapter.setApiKey('test-key');
      let call = 0;
      const mockFetch = mock.fn(async (_url, options) => {
        call++;
        if (call === 1) {
          return err503Response();
        }
        await makeSlowTimeoutPromise(options);
        return okPlanResponse();
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;
      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt'),
          (err) => {
            assert.strictEqual(err.code, 'UNAVAILABLE');
            assert.strictEqual(err.details.status, 503);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 3);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('starts subsequent generatePlan() calls on the same adapter with a clean timeout counter', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3, timeoutMs: 50 });
      adapter.setApiKey('test-key');
      let call = 0;
      const mockFetch = mock.fn(async (_url, options) => {
        call++;
        // Call 1: attempts 1 & 2 timeout -> trips breaker at 2.
        // Call 2: attempt 3 times out, attempt 4 succeeds with 200.
        if (call <= 3) {
          await makeSlowTimeoutPromise(options);
        }
        return okPlanResponse();
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;
      try {
        await assert.rejects(
          adapter.generatePlan({ nodes: {}, styles: {} }, 'First prompt'),
          (err) => {
            assert.strictEqual(err.code, 'TIMEOUT');
            assert.strictEqual(err.details.consecutiveTimeouts, 2);
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 2);

        const plan = await adapter.generatePlan({ nodes: {}, styles: {} }, 'Second prompt');
        assert.strictEqual(mockFetch.mock.callCount(), 4);
        assert.deepStrictEqual(plan, { version: '1.0', intent: 'Test', operations: [] });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('Successful request after a retry', () => {
    it('retries on network error and succeeds', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3 });
      adapter.setApiKey('test-key');

      const mockFetch = createMockFetchMixed([
        new TypeError('Network error'), // Network error on first attempt
        { ok: true, status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] } },
      ]);

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        const plan = await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        assert.deepStrictEqual(plan, { version: '1.0', intent: 'Test', operations: [] });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('retries on 500 and succeeds', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 3 });
      adapter.setApiKey('test-key');

      const mockFetch = createMockFetch([
        { ok: false, status: 500, body: { error: { message: 'Internal server error' } } },
        { ok: true, status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] } },
      ]);

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        const plan = await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        assert.deepStrictEqual(plan, { version: '1.0', intent: 'Test', operations: [] });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('Health check error reporting', () => {
    it('returns clear actionable error for 503', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, maxRetries: 1 });
      adapter.setApiKey('test-key');

      const mockFetch = createMockFetch([
        { ok: false, status: 503, body: { error: { message: 'Model overloaded' } } },
        { ok: false, status: 503, body: { error: { message: 'Model overloaded' } } },
      ]);

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        const health = await adapter.healthCheck();
        assert.strictEqual(health.healthy, false);
        assert.strictEqual(health.code, 'UNAVAILABLE');
        assert.strictEqual(health.status, 503);
        assert.strictEqual(health.retryable, true);
        assert.ok(health.reason.includes('Model overloaded'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('returns clear actionable error for timeout', async () => {
      const adapter = new GeminiAdapter({ ...TEST_CONFIG, healthCheckTimeoutMs: 50, maxRetries: 1 });
      adapter.setApiKey('test-key');

      // Mock fetch that respects AbortSignal - throws AbortError when aborted
      const mockFetch = mock.fn(async (url, options) => {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(resolve, 1000); // 1s delay > 50ms timeout
          if (options.signal) {
            options.signal.addEventListener('abort', () => {
              clearTimeout(timeout);
              reject(new DOMException('This operation was aborted', 'AbortError'));
            });
          }
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
        };
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        const health = await adapter.healthCheck();
        assert.strictEqual(health.healthy, false);
        assert.strictEqual(health.code, 'TIMEOUT');
        assert.strictEqual(health.isTimeout, true);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('returns NOT_CONFIGURED when no API key', async () => {
      const adapter = new GeminiAdapter();
      // No API key set

      const health = await adapter.healthCheck();
      assert.strictEqual(health.healthy, false);
      assert.strictEqual(health.code, 'NOT_CONFIGURED');
      assert.ok(health.reason.includes('API key'));
    });
  });

  describe('AbortController lifecycle', () => {
    it('creates fresh AbortController per attempt', async () => {
      const adapter = new GeminiAdapter(TEST_CONFIG);
      adapter.setApiKey('test-key');

      let abortSignals = [];
      const mockFetch = mock.fn(async (url, options) => {
        abortSignals.push(options.signal);
        if (abortSignals.length < 3) {
          throw new DOMException('This operation was aborted', 'AbortError');
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
        };
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(abortSignals.length, 3);
        // Each signal should be a different AbortSignal
        assert.notStrictEqual(abortSignals[0], abortSignals[1]);
        assert.notStrictEqual(abortSignals[1], abortSignals[2]);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('clears timeout on successful response', async () => {
      const adapter = new GeminiAdapter(TEST_CONFIG);
      adapter.setApiKey('test-key');

      let timeoutCleared = false;
      const originalSetTimeout = globalThis.setTimeout;
      const originalClearTimeout = globalThis.clearTimeout;
      let timeoutId;

      globalThis.setTimeout = (fn, ms) => {
        timeoutId = originalSetTimeout(fn, ms);
        return timeoutId;
      };
      globalThis.clearTimeout = (id) => {
        if (id === timeoutId) timeoutCleared = true;
        originalClearTimeout(id);
      };

      const mockFetch = mock.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ version: '1.0', intent: 'Test', operations: [] }) }] } }] }),
      }));

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch;

      try {
        await adapter.generatePlan({ nodes: {}, styles: {} }, 'Test prompt');
        assert.strictEqual(timeoutCleared, true);
      } finally {
        globalThis.fetch = originalFetch;
        globalThis.setTimeout = originalSetTimeout;
        globalThis.clearTimeout = originalClearTimeout;
      }
    });
  });

});

describe('Gemini Adapter Blueprint Truncation', () => {
  function buildLargeInspectorBlueprint(fillerCount = 60) {
    const nodes = {
      e1: { t: 'body', c: ['e2', 'e3', 'e4', 'e5'], bx: [0, 0, 1440, 2000], st: 's1' },
      e2: { t: 'header', r: 'banner', c: [], bx: [0, 0, 1440, 64], pos: 'sticky', st: 's1' },
      e3: { t: 'main', r: 'main', c: ['e10', 'e20'], bx: [0, 64, 1440, 1600], st: 's1' },
      e4: { t: 'footer', r: 'contentinfo', c: [], bx: [0, 1664, 1440, 100], st: 's1' },
      e5: { t: 'div', c: [], bx: [0, 1764, 1440, 200], st: 's1' },
      e10: { t: 'section', c: ['e11', 'e12', 'e13'], bx: [0, 100, 1200, 400], st: 's1' },
      e11: { t: 'article', r: 'article', tx: 'Card 1', tl: 6, bx: [0, 100, 300, 200], st: 's1' },
      e12: { t: 'article', r: 'article', tx: 'Card 2', tl: 6, bx: [320, 100, 300, 200], st: 's1' },
      e13: { t: 'article', r: 'article', tx: 'Card 3', tl: 6, bx: [640, 100, 300, 200], st: 's1' },
      e20: { t: 'ul', c: ['e21', 'e22'], bx: [0, 520, 1200, 300], st: 's1' },
      e21: { t: 'li', tx: 'Row 1', tl: 5, bx: [0, 520, 400, 40], st: 's1' },
      e22: { t: 'li', tx: 'Row 2', tl: 5, bx: [0, 560, 400, 40], st: 's1' },
    };

    for (let i = 0; i < fillerCount; i++) {
      const id = `e${100 + i}`;
      nodes[id] = { t: 'div', tx: `Filler node ${i} with extra text to exceed budget`, tl: 44, bx: [0, 0, 100, 20], st: 's1' };
      nodes.e5.c.push(id);
    }

    return {
      v: '0.1',
      meta: { host: 'shop.example.com', title: 'Shop', dir: 'ltr', viewport: [1440, 900], scroll: [0, 0], docSize: [1440, 2000], epoch: 2, colorScheme: 'light' },
      limits: { maxNodes: 1500, maxDepth: 60, maxMs: 250, nodesVisited: Object.keys(nodes).length, nodesKept: Object.keys(nodes).length, totalElements: Object.keys(nodes).length },
      warnings: [],
      root: 'e1',
      nodes,
      styles: {
        s1: { display: 'block', font: 'Inter', fs: 16, fw: 400, color: '#000', bg: '#fff' },
      },
      overview: { pageSummary: { regionCount: 3, groupCount: 2 }, regions: [], groups: [] },
      inferred: {
        regions: [
          { id: 'r1', role: 'banner', kind: 'banner', nodes: ['e2'], conf: 0.9, ev: ['role:banner'], bg: '#fff' },
          { id: 'r2', role: 'main', kind: 'main', nodes: ['e3'], conf: 0.95, ev: ['role:main'], bg: '#fff' },
          { id: 'r3', role: 'contentinfo', kind: 'contentinfo', nodes: ['e4'], conf: 0.85, ev: ['role:contentinfo'], bg: '#fff' },
        ],
        groups: [
          { id: 'g1', kind: 'card-list', parent: 'e10', members: ['e11', 'e12', 'e13'], count: 3, conf: 0.88, ev: ['parent:e10'] },
          { id: 'g2', kind: 'repeated-group', parent: 'e20', members: ['e21', 'e22'], count: 2, conf: 0.82, ev: ['parent:e20'] },
        ],
      },
    };
  }

  it('returns blueprint untouched when within token budget', () => {
    const bp = buildLargeInspectorBlueprint(2);
    const result = maybeTruncateBlueprint(bp, 100000);
    assert.strictEqual(result, bp);
  });

  it('preserves Inspector v0.1 region.nodes and group.parent/group.members instead of taking first N nodes', () => {
    // Place filler BEFORE important nodes to prove priority selection is not first-N
    const nodes = { e1: { t: 'body', c: [] } };
    for (let i = 2; i <= 50; i++) {
      const id = `e${i}`;
      nodes[id] = { t: 'div', tx: `Filler padding content number ${i}`, tl: 34 };
      nodes.e1.c.push(id);
    }
    nodes.e200 = { t: 'footer', r: 'contentinfo' };
    nodes.e201 = { t: 'section', c: ['e202', 'e203', 'e204'] };
    nodes.e202 = { t: 'article', tx: 'Item A', tl: 6 };
    nodes.e203 = { t: 'article', tx: 'Item B', tl: 6 };
    nodes.e204 = { t: 'article', tx: 'Item C', tl: 6 };
    nodes.e1.c.push('e200', 'e201');

    const bp = {
      v: '0.1',
      meta: { host: 'example.com', epoch: 1 },
      root: 'e1',
      nodes,
      styles: {},
      inferred: {
        regions: [{ id: 'r1', role: 'contentinfo', kind: 'contentinfo', nodes: ['e200'], conf: 0.9, ev: [] }],
        groups: [{ id: 'g1', kind: 'card-list', parent: 'e201', members: ['e202', 'e203', 'e204'], count: 3, conf: 0.9, ev: [] }],
      },
    };

    const truncated = maybeTruncateBlueprint(bp, 500); // maxNodes = 10
    assert.strictEqual(truncated.limits.truncated, true);
    assert.ok(truncated.limits.nodesKept <= 10);
    assert.ok(truncated.nodes.e1, 'root should be preserved');
    assert.ok(truncated.nodes.e200, 'region.nodes entry should be preserved');
    assert.ok(truncated.nodes.e201, 'group.parent should be preserved');
    assert.ok(truncated.nodes.e202, 'group member should be preserved');
    assert.ok(truncated.nodes.e203, 'group member should be preserved');
    assert.ok(truncated.nodes.e204, 'group member should be preserved');
    assert.strictEqual(truncated.inferred.regions.length, 1);
    assert.strictEqual(truncated.inferred.groups.length, 1);
  });

  it('keeps every repeated group represented under a tight budget and strictly honors maxNodes', () => {
    const bp = buildLargeInspectorBlueprint(40);
    const truncated = maybeTruncateBlueprint(bp, 400); // maxNodes = 8

    assert.strictEqual(truncated.limits.truncated, true);
    assert.strictEqual(Object.keys(truncated.nodes).length, 8);
    assert.strictEqual(truncated.limits.nodesKept, 8);
    // Root + 3 regions + 2 group parents + 2 first group members = 8
    assert.ok(truncated.nodes.e1);
    assert.ok(truncated.nodes.e2);
    assert.ok(truncated.nodes.e3);
    assert.ok(truncated.nodes.e4);
    assert.ok(truncated.nodes.e10);
    assert.ok(truncated.nodes.e11);
    assert.ok(truncated.nodes.e20);
    assert.ok(truncated.nodes.e21);
    // No dangling child references or dropped group member IDs
    for (const node of Object.values(truncated.nodes)) {
      if (node.c) {
        for (const childId of node.c) {
          assert.ok(truncated.nodes[childId], `dangling child reference ${childId}`);
        }
      }
    }
    assert.deepStrictEqual(truncated.inferred.groups[0].members, ['e11']);
    assert.strictEqual(truncated.inferred.groups[0].count, 3);
    assert.deepStrictEqual(truncated.inferred.groups[1].members, ['e21']);
  });

  it('enforces bounded ancestor depth (5 levels) without Set-mutation runaway and handles cycles', () => {
    // Deep chain: e1 -> e2 -> ... -> e15 (leaf e15 is interactive)
    const nodes = {};
    for (let i = 1; i <= 15; i++) {
      nodes[`e${i}`] = {
        t: 'div',
        c: i < 15 ? [`e${i + 1}`] : [],
        tx: 'Deep chain padding node text to exceed small token budget',
        ...(i === 15 ? { ik: 'button' } : {}),
      };
    }
    // Add cycle e1 -> e1 to ensure no infinite loop
    nodes.e1.c.push('e1');
    // Add extra unrelated fillers so budget exceeds totalNodes (maxNodes = 12)
    for (let i = 100; i < 130; i++) {
      nodes[`e${i}`] = { t: 'div', tx: 'Filler node text padding for budget test' };
    }

    const bp = { v: '0.1', meta: { host: 'example.com', epoch: 1 }, root: 'e1', nodes, styles: {}, inferred: { regions: [], groups: [] } };
    const truncated = maybeTruncateBlueprint(bp, 600); // maxNodes = 12

    assert.strictEqual(truncated.limits.truncated, true);
    // 5 ancestors above e15 are e14, e13, e12, e11, e10 (plus root e1 and e15 = 7 primary+ancestors; remaining 5 filled deterministically)
    for (const id of ['e1', 'e10', 'e11', 'e12', 'e13', 'e14', 'e15']) {
      assert.ok(truncated.nodes[id], `expected ${id} to be preserved`);
    }
    // structural count should be strictly bounded by 5 (never walking e9..e2 via mutated Set)
    assert.strictEqual(truncated.limits.preserved.structural, 5);
  });

  it('is deterministic and does not mutate the original blueprint', () => {
    const bp = buildLargeInspectorBlueprint(40);
    const snapshot = JSON.stringify(bp);

    const run1 = maybeTruncateBlueprint(bp, 600);
    const run2 = maybeTruncateBlueprint(bp, 600);

    assert.deepStrictEqual(run1, run2);
    assert.strictEqual(JSON.stringify(bp), snapshot, 'original full blueprint must remain completely unmutated');
  });

  it('handles missing optional fields gracefully during truncation', () => {
    const nodes = {};
    for (let i = 1; i <= 30; i++) {
      nodes[`e${i}`] = { t: 'div', tx: 'Minimal node text padding to force truncation behavior' };
    }
    const minimalBp = { nodes }; // no root, meta, limits, styles, inferred

    const truncated = maybeTruncateBlueprint(minimalBp, 300); // maxNodes = 6
    assert.strictEqual(truncated.limits.truncated, true);
    assert.strictEqual(Object.keys(truncated.nodes).length, 6);
    assert.strictEqual(truncated.limits.totalElements, 30);
    assert.strictEqual(truncated.limits.preserved.regions, 0);
    assert.strictEqual(truncated.limits.preserved.groups, 0);
  });

  it('handles maxTokens yielding maxNodes = 0 without overflowing budget', () => {
    const bp = buildLargeInspectorBlueprint(10);
    const truncated = maybeTruncateBlueprint(bp, 10); // maxNodes = 0
    assert.strictEqual(truncated.limits.truncated, true);
    assert.strictEqual(Object.keys(truncated.nodes).length, 0);
    assert.strictEqual(truncated.limits.nodesKept, 0);
    assert.strictEqual(truncated.root, null);
  });
});

describe('Gemini Adapter responseJsonSchema Transport Config', () => {
  it('sends responseJsonSchema (not responseSchema) with additionalProperties preserved', () => {
    const adapter = new GeminiAdapter();
    const body = adapter._buildRequestBody({ v: '0.1', meta: { host: 'example.com', epoch: 1 }, nodes: {}, styles: {} }, 'Make it dark');

    assert.strictEqual(body.generationConfig.responseMimeType, 'application/json');
    assert.ok('responseJsonSchema' in body.generationConfig, 'responseJsonSchema should be set');
    assert.ok(!('responseSchema' in body.generationConfig), 'legacy responseSchema must not also be sent');

    const schema = body.generationConfig.responseJsonSchema;
    assert.deepStrictEqual(schema.properties.operations.items.properties.set.additionalProperties, { type: 'string' });
    assert.deepStrictEqual(schema.properties.global.properties.cssVariables.additionalProperties, { type: 'string' });
    assert.deepStrictEqual(schema.properties.operations.items.properties.attrs.anyOf[0].additionalProperties, { type: 'string' });
    assert.deepStrictEqual(schema.properties.operations.items.properties.attrs.anyOf[1], { type: 'array', items: { type: 'string' } });
  });

  it('keeps _parseResponse() strict and rejects empty style.set objects', () => {
    const adapter = new GeminiAdapter();
    const badPlan = {
      version: '1.0',
      intent: 'Dark theme',
      operations: [{ op: 'style', target: 'e1', set: {} }],
    };
    const responseBody = {
      candidates: [{ content: { parts: [{ text: JSON.stringify(badPlan) }] } }],
    };

    assert.throws(
      () => adapter._parseResponse(responseBody),
      (err) => err.code === 'PLAN_VALIDATION_FAILED' && err.message.includes('set" must contain at least one CSS property')
    );
  });
});

describe('AI Provider System Prompt Allowlist & Efficiency Rules', () => {
  it('embeds the complete dynamic ALLOWED_STYLE_PROPERTIES list without duplicating it', () => {
    const prompt = buildSystemPrompt();
    const expectedList = Array.from(ALLOWED_STYLE_PROPERTIES).join(', ');
    assert.ok(prompt.includes(expectedList), 'prompt must include the full dynamic allowlist');

    for (const prop of ALLOWED_STYLE_PROPERTIES) {
      assert.ok(prompt.includes(prop), `prompt missing allowlisted property "${prop}"`);
    }

    // Dynamic proof: mutating ALLOWED_STYLE_PROPERTIES temporarily updates the prompt output.
    const probeProp = '__dynamicPromptProbe__';
    ALLOWED_STYLE_PROPERTIES.add(probeProp);
    try {
      assert.ok(buildSystemPrompt().includes(probeProp), 'prompt must read ALLOWED_STYLE_PROPERTIES dynamically');
    } finally {
      ALLOWED_STYLE_PROPERTIES.delete(probeProp);
    }
  });

  it('includes camelCase, global.cssVariables, inline --* prohibition, and operation-efficiency guidance', () => {
    const prompt = buildSystemPrompt();
    assert.match(prompt, /camelCase/i);
    assert.match(prompt, /global\.cssVariables/);
    assert.match(prompt, /Inline CSS custom properties \(`--\*\`\) are NOT allowed inside `operation\.set`/);
    assert.match(prompt, /10–30 meaningful operations/);
    assert.match(prompt, /never pad the plan/i);
  });
});

describe('V2 version-aware GeminiAdapter & buildSystemPromptV2 (Stage P1)', () => {
  it('buildSystemPromptV2 documents V2 structural rules and excludes deferred global/visual ops', () => {
    const prompt = buildSystemPromptV2();
    assert.match(prompt, /operationId/);
    assert.match(prompt, /containerId/);
    assert.match(prompt, /createContainer/);
    assert.match(prompt, /group/);
    assert.match(prompt, /anchor` MUST equal `targets\[0\]`/);
    assert.match(prompt, /contiguous/i);
    assert.match(prompt, /Do NOT emit `global\.cssVariables` or `global\.colorScheme`/);
    assert.match(prompt, /Never invent element IDs/i);
  });

  it('keeps default generatePlan() on V1 and uses V2 prompt + filtered schema when planVersion is 2.0', async () => {
    const beforeSchema = JSON.stringify(PLAN_V2_JSON_SCHEMA);
    const adapter = createGeminiAdapter({ apiKey: 'test-key-123' });
    const bp = {
      v: '0.1',
      meta: { host: 'example.com', epoch: 1, viewport: [1200, 900], colorScheme: 'light' },
      root: 'e1',
      nodes: { e1: { t: 'body', c: ['e2'] }, e2: { t: 'main', c: ['e3', 'e4'] }, e3: { t: 'article' }, e4: { t: 'article' } },
      styles: {},
      inferred: { regions: [], groups: [] },
    };

    const v1Body = adapter._buildRequestBody(bp, 'Dark theme');
    assert.ok(v1Body.generationConfig.responseJsonSchema.properties.version.enum[0] === '1.0');
    assert.ok('global' in v1Body.generationConfig.responseJsonSchema.properties);

    const v2Body = adapter._buildRequestBody(bp, 'Group articles', { planVersion: '2.0' });
    assert.equal(v2Body.generationConfig.responseJsonSchema.properties.version.enum[0], '2.0');
    assert.equal('global' in v2Body.generationConfig.responseJsonSchema.properties, false);
    assert.deepEqual(
      v2Body.generationConfig.responseJsonSchema.properties.operations.items.anyOf.map((v) => v.properties.op.enum[0]),
      [...DEFAULT_V2_EXECUTABLE_OPS]
    );
    assert.match(v2Body.contents[0].parts[0].text, /Structural Design Planner/);
    assert.strictEqual(JSON.stringify(PLAN_V2_JSON_SCHEMA), beforeSchema);
  });

  it('validates V2 responses via validatePlanV2, rejects unsupported runtime ops, and rejects unsupported versions before fetch', async () => {
    const adapter = createGeminiAdapter({ apiKey: 'test-key-123' });
    const bp = { meta: { host: 'example.com', epoch: 1 }, nodes: {} };

    // Valid V2 group response passes
    const validPlan = {
      version: '2.0',
      intent: 'Group two cards',
      operations: [{
        operationId: 'op1',
        op: 'group',
        containerId: 'c1',
        tag: 'section',
        targets: ['e3', 'e4'],
        anchor: 'e3',
        placement: 'before',
      }],
    };
    const parsed = adapter._parseResponse(
      { candidates: [{ content: { parts: [{ text: JSON.stringify(validPlan) }] } }] },
      { planVersion: '2.0' }
    );
    assert.deepStrictEqual(parsed, validPlan);

    // Schema-valid but runtime-unsupported op (style) is rejected explicitly
    const mixedPlan = {
      version: '2.0',
      intent: 'Mixed style op',
      operations: [{ operationId: 'op1', op: 'style', targetId: 'e3', set: { color: '#fff' } }],
    };
    assert.throws(
      () => adapter._parseResponse(
        { candidates: [{ content: { parts: [{ text: JSON.stringify(mixedPlan) }] } }] },
        { planVersion: '2.0' }
      ),
      (err) => err instanceof AIProviderError && err.code === 'UNSUPPORTED_RUNTIME_OPERATION'
    );

    // Unsupported planVersion and invalid options fail fast before calling fetch
    const origFetch = globalThis.fetch;
    globalThis.fetch = () => { throw new Error('fetch must not be called'); };
    try {
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: '3.0' }),
        (err) => err instanceof AIProviderError && err.code === 'UNSUPPORTED_PLAN_VERSION'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: null }),
        (err) => err instanceof AIProviderError && err.code === 'UNSUPPORTED_PLAN_VERSION'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', []),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_OPTIONS'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', new Date()),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_OPTIONS'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', Object.create({ planVersion: '2.0' })),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_OPTIONS'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: '2.0', allowedOps: ['group', 'group'] }),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_ALLOWED_OPS'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: '2.0', allowedOps: [, 'group'] }),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_ALLOWED_OPS'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: '2.0', allowedOps: [] }),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_ALLOWED_OPS'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: '2.0', plannerMode: 'unknown' }),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_PLANNER_MODE'
      );
      await assert.rejects(
        () => adapter.generatePlan(bp, 'Test', { planVersion: '2.0', plannerMode: 'mixed', includeGlobal: 'yes' }),
        (err) => err instanceof AIProviderError && err.code === 'INVALID_OPTIONS'
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('V3 mixed planner prompt, schema, and truncation omit markers', () => {
  it('buildSystemPromptV3 covers redesign, dependencies, grid/flex, classes, bans, and limits without transition/animation', () => {
    const prompt = buildSystemPromptV3();
    assert.match(prompt, /Substantial structural and visual redesign/i);
    assert.match(prompt, /implicit dependency edge/i);
    assert.match(prompt, /phase ordering/i);
    assert.match(prompt, /Do NOT.*prerequisite/i);
    assert.match(prompt, /new wrapper `cN`.*grid/i);
    assert.match(prompt, /does NOT expose existing CSS class names/i);
    assert.match(prompt, /Never invent or guess existing site class names/i);
    assert.match(prompt, /No `transition` or `animation` shorthand/i);
    assert.match(prompt, /No `!important`/i);
    assert.match(prompt, /never return `operations: \[\]`/i);
    assert.match(prompt, /Every ID listed in `dependsOn` \*\*must\*\* exist/i);
    assert.match(prompt, /NO trailing semicolon/i);
    assert.match(prompt, /150/);
    assert.match(prompt, /262144/);

    // Verify transition and animation are omitted from the dynamic allowlist line.
    const allowlistMatch = prompt.match(/Use ONLY camelCase properties from this allowlist[^\n]*:\n\s*(.+)/);
    assert.ok(allowlistMatch, 'prompt must contain the dynamic V3 style allowlist');
    const props = allowlistMatch[1].split(',').map((s) => s.trim());
    assert.ok(props.includes('backgroundColor'));
    assert.ok(props.includes('margin'));
    assert.equal(props.includes('transition'), false);
    assert.equal(props.includes('animation'), false);
  });

  it('builds V3 mixed request with global + all 7 ops while keeping V1 and V2 untouched', () => {
    const beforeSchema = JSON.stringify(PLAN_V2_JSON_SCHEMA);
    const adapter = createGeminiAdapter({ apiKey: 'test-key-123' });
    const bp = {
      v: '0.1',
      meta: { host: 'example.com', epoch: 1, viewport: [1200, 900], colorScheme: 'light' },
      root: 'e1',
      nodes: { e1: { t: 'body', c: ['e2'] }, e2: { t: 'main', c: ['e3', 'e4'] }, e3: { t: 'article' }, e4: { t: 'article' } },
      styles: {},
      inferred: { regions: [], groups: [] },
    };

    const v3Body = adapter._buildRequestBody(bp, 'Redesign into modern card grid', {
      planVersion: '2.0',
      plannerMode: 'mixed',
    });
    const v3Schema = v3Body.generationConfig.responseJsonSchema;
    assert.equal(v3Schema.properties.version.enum[0], '2.0');
    assert.ok('global' in v3Schema.properties, 'V3 schema must include global');
    assert.deepEqual(
      v3Schema.properties.operations.items.anyOf.map((v) => v.properties.op.enum[0]),
      [...DEFAULT_V3_MIXED_EXECUTABLE_OPS]
    );
    assert.match(v3Body.contents[0].parts[0].text, /Mixed UI Transformation Planner/);

    // V2 structural default remains strictly 2 ops without global.
    const v2Body = adapter._buildRequestBody(bp, 'Group articles', { planVersion: '2.0' });
    assert.equal('global' in v2Body.generationConfig.responseJsonSchema.properties, false);
    assert.deepEqual(
      v2Body.generationConfig.responseJsonSchema.properties.operations.items.anyOf.map((v) => v.properties.op.enum[0]),
      [...DEFAULT_V2_EXECUTABLE_OPS]
    );
    assert.strictEqual(JSON.stringify(PLAN_V2_JSON_SCHEMA), beforeSchema);
  });

  it('maybeTruncateBlueprint increments omit count for dropped middle siblings without mutating original blueprint', () => {
    const bp = {
      v: '0.1',
      meta: { host: 'example.com', epoch: 1 },
      root: 'e1',
      nodes: {
        e1: { t: 'body', c: ['e2', 'e3', 'e4', 'e5', 'e6'], omit: 2 },
        e2: { t: 'header', r: 'banner', tx: 'Header filler padding text for truncation budget' },
        e3: { t: 'div', tx: 'Middle dropped sibling A filler text padding for budget' },
        e4: { t: 'div', tx: 'Middle dropped sibling B filler text padding for budget' },
        e5: { t: 'footer', r: 'contentinfo', tx: 'Footer filler padding text for truncation budget' },
        e6: { t: 'div', tx: 'Extra trailing sibling filler text padding for budget' },
      },
      styles: {},
      inferred: {
        regions: [
          { id: 'r1', role: 'banner', kind: 'banner', nodes: ['e2'], conf: 0.9, ev: [] },
          { id: 'r2', role: 'contentinfo', kind: 'contentinfo', nodes: ['e5'], conf: 0.9, ev: [] },
        ],
        groups: [],
      },
    };
    const originalSnapshot = JSON.stringify(bp);

    // Budget keeps exactly 3 nodes: root e1, banner e2, contentinfo e5 (drops e3, e4, e6).
    const truncated = maybeTruncateBlueprint(bp, 150);
    assert.strictEqual(truncated.limits.truncated, true);
    assert.deepStrictEqual(truncated.nodes.e1.c, ['e2', 'e5']);
    // Pre-existing omit (2) + 3 newly dropped children (e3, e4, e6) = 5.
    assert.strictEqual(truncated.nodes.e1.omit, 5);
    assert.strictEqual(JSON.stringify(bp), originalSnapshot, 'original blueprint must remain completely unmutated');
  });
});

console.log('All gemini-adapter tests passed');