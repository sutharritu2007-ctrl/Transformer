/**
 * css-value-utils.test.mjs
 *
 * Stage 3D.2C.1 focused unit tests for the shared CSS escape decoder,
 * comment stripper, and normalization helpers.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeCssEscapes,
  stripCssComments,
  cleanCssValuePreserveCase,
  normalizeCssValue,
  normalizeCssPropertyName,
} from './css-value-utils.js';
import {
  decodeCssEscapes as planDecodeCssEscapes,
  validateCssValue,
} from './transform-plan.js';
import {
  decodeCssEscapes as policyDecodeCssEscapes,
} from './preservation-policy.js';

describe('css-value-utils.js (shared CSS decoder & normalization)', () => {
  it('is the single shared decodeCssEscapes implementation used by transform-plan and preservation-policy', () => {
    assert.equal(planDecodeCssEscapes, decodeCssEscapes);
    assert.equal(policyDecodeCssEscapes, decodeCssEscapes);
  });

  it('decodes escaped characters, hex escapes, and optional single whitespace terminators', () => {
    assert.equal(decodeCssEscapes('\\6e one'), 'none');
    assert.equal(decodeCssEscapes('\\6e\\6f\\6e\\65'), 'none');
    assert.equal(decodeCssEscapes('h\\69 dden'), 'hidden');
    assert.equal(decodeCssEscapes('h\\idden'), 'hidden');
    assert.equal(decodeCssEscapes('\\6e\r\none'), 'none');
    assert.equal(decodeCssEscapes('\\6e\none'), 'none');
    assert.equal(decodeCssEscapes('\\6e\tone'), 'none');
    assert.equal(decodeCssEscapes('\\6e  one'), 'n one'); // only ONE terminator consumed
    assert.equal(decodeCssEscapes('abc\\'), 'abc\\');
    assert.equal(decodeCssEscapes(null), '');
  });

  it('handles escaped newlines (LF, CRLF, CR, form-feed) as line continuations', () => {
    assert.equal(decodeCssEscapes('no\\\nne'), 'none');
    assert.equal(decodeCssEscapes('no\\\r\nne'), 'none');
    assert.equal(decodeCssEscapes('no\\\rne'), 'none');
    assert.equal(decodeCssEscapes('no\\\fne'), 'none');
  });

  it('replaces NUL, surrogates, and out-of-range Unicode code points with U+FFFD', () => {
    assert.equal(decodeCssEscapes('\\0one'), '\ufffdone');
    assert.equal(decodeCssEscapes('\\000000 one'), '\ufffdone');
    assert.equal(decodeCssEscapes('\\D7FF'), '\ud7ff');
    assert.equal(decodeCssEscapes('\\D800 test'), '\ufffdtest');
    assert.equal(decodeCssEscapes('\\DFFF'), '\ufffd');
    assert.equal(decodeCssEscapes('\\E000'), '\ue000');
    assert.equal(decodeCssEscapes('\\10FFFF'), String.fromCodePoint(0x10ffff));
    assert.equal(decodeCssEscapes('\\110000'), '\ufffd');
    assert.equal(decodeCssEscapes('\\FFFFFF test'), '\ufffdtest');
  });

  it('does not decode backslash sequences twice', () => {
    assert.equal(decodeCssEscapes('\\\\6e one'), '\\6e one');
    assert.equal(decodeCssEscapes('n\\\\6f ne'), 'n\\6f ne');
    assert.equal(decodeCssEscapes('\\\\65xpression(1)'), '\\65xpression(1)');
  });

  it('strips comments before decoding escapes without second-pass comment stripping', () => {
    assert.equal(stripCssComments('no/*x*/ne'), 'none');
    assert.equal(stripCssComments('/* lead */ flex /* tail'), ' flex ');
    assert.equal(stripCssComments('no\\/*x*/ne'), 'no\\/*x*/ne');
    assert.equal(stripCssComments('a\\\\/*x*/b'), 'a\\\\b');
    assert.equal(cleanCssValuePreserveCase('  Var(--BG)  '), 'Var(--BG)');
    assert.equal(normalizeCssValue('no\\2f\\2a x\\2a\\2f ne'), 'no/*x*/ne');
    assert.equal(normalizeCssValue('a\\\\/*x*/b'), 'a\\b');
  });

  it('normalizes kebab-case and vendor-prefixed property names to camelCase while preserving --*', () => {
    assert.equal(normalizeCssPropertyName('background-color'), 'backgroundColor');
    assert.equal(normalizeCssPropertyName('-webkit-font-smoothing'), 'webkitFontSmoothing');
    assert.equal(normalizeCssPropertyName('--BrandColor'), '--BrandColor');
    assert.equal(normalizeCssPropertyName(''), '');
  });

  it('preserves dangerous CSS-value rejection in transform-plan.js using the hardened decoder', () => {
    assert.equal(validateCssValue('background', 'expression(alert(1))').valid, false);
    assert.equal(validateCssValue('background', '\\65xpression(alert(1))').valid, false);
    assert.equal(validateCssValue('background', 'ex\\\npression(alert(1))').valid, false);
    assert.equal(validateCssValue('background', 'url(javascript:alert(1))').valid, false);
    assert.equal(validateCssValue('background', 'url(java\\73 cript:alert(1))').valid, false);
    assert.equal(validateCssValue('background', 'onerror=alert(1)').valid, false);
    assert.equal(validateCssValue('color', '#ffffff').valid, true);
  });
});
