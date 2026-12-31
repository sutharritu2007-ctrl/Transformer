'use strict';

// Dedicated Playwright artifact output directory so test runs never clear
// benchmark reports stored under `extension/benchmark-results/`.
module.exports = {
  outputDir: './playwright-results',
};
