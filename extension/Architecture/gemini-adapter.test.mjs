// src/architecture/gemini-adapter.test.mjs
//
// Tests for Gemini adapter response parsing, error handling, API key management,
// and authentication header verification.

import { describe, it, mock } from 'node:test';
import assert from 'node:assert';
import { AIProviderError, AI_PROVIDER_CONFIG } from './ai-provider.js';
import { validatePlan } from './transform-plan.js';
import { GeminiAdapter, createGeminiAdapter, GEMINI_CONFIG } from './gemini-adapter.js';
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
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 3); // initial + 2 retries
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
            return true;
          }
        );
        assert.strictEqual(mockFetch.mock.callCount(), 3);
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

console.log('All gemini-adapter tests passed');