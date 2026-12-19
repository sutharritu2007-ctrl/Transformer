import { createGeminiAdapter } from './gemini-adapter.js';

const adapter = createGeminiAdapter({
  apiKey: process.env.GEMINI_API_KEY,
  config: { modelId: 'gemini-3.8-flash' }
});

console.log('Testing model:', adapter.config.modelId);

const health = await adapter.healthCheck();
console.log('Health:', health);
