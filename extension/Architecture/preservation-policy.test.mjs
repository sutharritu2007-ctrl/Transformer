/**
 * preservation-policy.test.mjs
 *
 * Stage 3D.1 unit tests for the pure shared content-preservation policy layer.
 * Verifies normalization, CSS escape/comment handling, var(--token) resolution,
 * destructive vs. legitimate values, combined/merged states, target-aware tiers,
 * attribute safety, and deterministic non-mutating output.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as preservationPolicyModule from './preservation-policy.js';
import {
  TARGET_TIERS,
  TARGET_TIER_LIST,
  isValidTargetTier,
  PROTECT_VALUE_LIST,
  isValidProtectValue,
  decodeCssEscapes,
  stripCssComments,
  normalizeCssValue,
  normalizeCssPropertyName,
  resolveCssVariableValue,
  evaluateStyleProperty,
  evaluateAttributeOperation,
  evaluateStyleSet,
  evaluateMergedTargetStyles,
  evaluateMergedTargetAttributes,
  evaluateGlobalCssVariables,
} from './preservation-policy.js';
import {
  TARGET_TIERS as AUTHORITATIVE_TARGET_TIERS,
  PROTECT_VALUE_LIST as AUTHORITATIVE_PROTECT_VALUE_LIST,
  isValidProtectValue as authoritativeIsValidProtectValue,
} from './target-tier.js';

describe('preservation-policy.js', () => {
  describe('A. CSS normalization & escape/comment handling', () => {
    it('strips complete and unterminated CSS comments safely without misreading escaped delimiters', () => {
      assert.equal(stripCssComments('no/*x*/ne'), 'none');
      assert.equal(stripCssComments('/* leading */ flex /* trailing'), ' flex ');
      assert.equal(stripCssComments('no\\/*x*/ne'), 'no\\/*x*/ne');
      assert.equal(stripCssComments('a\\\\/*x*/b'), 'a\\\\b');
      assert.equal(stripCssComments(null), '');
    });

    it('decodes CSS hex and single-char escapes safely in a single pass', () => {
      assert.equal(decodeCssEscapes('\\6e one'), 'none');
      assert.equal(decodeCssEscapes('\\6e\\6f\\6e\\65'), 'none');
      assert.equal(decodeCssEscapes('h\\69 dden'), 'hidden');
      assert.equal(decodeCssEscapes('h\\idden'), 'hidden');
      // CRLF after hex escape counts as a single whitespace terminator.
      assert.equal(decodeCssEscapes('\\6e\r\none'), 'none');
      assert.equal(decodeCssEscapes('\\6e\none'), 'none');
      assert.equal(decodeCssEscapes('\\6e\tone'), 'none');
      // Escaped newlines (LF, CRLF, form-feed) are removed as line continuations.
      assert.equal(decodeCssEscapes('no\\\nne'), 'none');
      assert.equal(decodeCssEscapes('no\\\r\nne'), 'none');
      assert.equal(decodeCssEscapes('no\\\fne'), 'none');
      // NUL escape decodes to U+FFFD replacement character.
      assert.equal(decodeCssEscapes('\\0one'), '\ufffdone');
      assert.equal(decodeCssEscapes('\\000000 one'), '\ufffdone');
      // Double backslash escapes the backslash itself; following hex digits must NOT decode.
      assert.equal(decodeCssEscapes('\\\\6e one'), '\\6e one');
      assert.equal(decodeCssEscapes('n\\\\6f ne'), 'n\\6f ne');
      // Boundary Unicode escapes: valid edges decode, surrogates and > U+10FFFF become U+FFFD.
      assert.equal(decodeCssEscapes('\\D7FF'), '\ud7ff');
      assert.equal(decodeCssEscapes('\\D800 test'), '\ufffdtest');
      assert.equal(decodeCssEscapes('\\DFFF'), '\ufffd');
      assert.equal(decodeCssEscapes('\\E000'), '\ue000');
      assert.equal(decodeCssEscapes('\\10FFFF'), String.fromCodePoint(0x10ffff));
      assert.equal(decodeCssEscapes('\\110000'), '\ufffd');
      assert.equal(decodeCssEscapes('\\FFFFFF test'), '\ufffdtest');
      // Trailing lone backslash is handled safely.
      assert.equal(decodeCssEscapes('abc\\'), 'abc\\');
    });

    it('normalizes mixed case, comments, escapes, and whitespace without second-pass comment stripping', () => {
      assert.equal(normalizeCssValue('  NO/*comment*/\\6e E  '), 'none');
      assert.equal(normalizeCssValue('  TRANSLATEX(   -10000PX ) '), 'translatex( -10000px )');
      assert.equal(normalizeCssValue(123), '');
      // Escaped slash/star sequences decode to literal characters, never CSS comments.
      assert.equal(normalizeCssValue('no\\/*x*/ne'), 'no/*x*/ne');
      assert.equal(normalizeCssValue('no\\2f\\2a x\\2a\\2f ne'), 'no/*x*/ne');
      assert.equal(normalizeCssValue('flex \\/* keep *\\/ block'), 'flex /* keep */ block');
      // Escaped backslash before a real comment still strips the real comment.
      assert.equal(normalizeCssValue('a\\\\/*x*/b'), 'a\\b');
    });

    it('normalizes kebab-case and vendor-prefixed property names to camelCase', () => {
      assert.equal(normalizeCssPropertyName('background-color'), 'backgroundColor');
      assert.equal(normalizeCssPropertyName('backgroundColor'), 'backgroundColor');
      assert.equal(normalizeCssPropertyName('-webkit-font-smoothing'), 'webkitFontSmoothing');
      assert.equal(normalizeCssPropertyName('--brand-bg'), '--brand-bg');
    });

    it('blocks comment-obfuscated, escape-obfuscated, and scientific-notation destructive values', () => {
      const commentHidden = evaluateStyleProperty('display', 'no/*x*/ne');
      assert.equal(commentHidden.allowed, false);
      assert.equal(commentHidden.violations[0].code, 'DESTRUCTIVE_DISPLAY_NONE');
      assert.equal(commentHidden.violations[0].severity, 'error');
      assert.equal(commentHidden.violations[0].category, 'unconditional');

      const escapeHidden = evaluateStyleProperty('display', '\\6e one');
      assert.equal(escapeHidden.allowed, false);
      assert.equal(escapeHidden.violations[0].code, 'DESTRUCTIVE_DISPLAY_NONE');

      const crlfEscape = evaluateStyleProperty('display', '\\6e\r\none');
      assert.equal(crlfEscape.allowed, false);
      assert.equal(crlfEscape.violations[0].code, 'DESTRUCTIVE_DISPLAY_NONE');

      const lineCont = evaluateStyleProperty('display', 'no\\\nne');
      assert.equal(lineCont.allowed, false);
      assert.equal(lineCont.violations[0].code, 'DESTRUCTIVE_DISPLAY_NONE');

      assert.equal(evaluateStyleProperty('visibility', 'hid/*z*/den').allowed, false);
      assert.equal(evaluateStyleProperty('opacity', '/*zero*/0').allowed, false);

      // Scientific notation for opacity and numeric lengths.
      const sciOpacity = evaluateStyleProperty('opacity', '1e-5');
      assert.equal(sciOpacity.allowed, false);
      assert.equal(sciOpacity.violations[0].code, 'DESTRUCTIVE_OPACITY_NEAR_ZERO');
      assert.equal(sciOpacity.violations[0].severity, 'error');
      assert.equal(sciOpacity.violations[0].category, 'unconditional');

      const sciZeroOpacity = evaluateStyleProperty('opacity', '0e0');
      assert.equal(sciZeroOpacity.allowed, false);
      assert.equal(sciZeroOpacity.violations[0].code, 'DESTRUCTIVE_OPACITY_ZERO');

      const sciPercentOpacity = evaluateStyleProperty('opacity', '1e-2%');
      assert.equal(sciPercentOpacity.allowed, false);
      assert.equal(sciPercentOpacity.violations[0].code, 'DESTRUCTIVE_OPACITY_NEAR_ZERO');

      const sciOffset = evaluateStyleProperty('left', '-1e4px', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(sciOffset.allowed, false);
      assert.equal(sciOffset.violations[0].code, 'DESTRUCTIVE_OFFSCREEN_OFFSET');

      const sciFontSize = evaluateStyleProperty('fontSize', '1e-3px', { targetTier: TARGET_TIERS.CONTENT_BEARING });
      assert.equal(sciFontSize.allowed, false);
      assert.equal(sciFontSize.violations[0].code, 'TEXT_TOO_SMALL');

      const sciViewport = evaluateStyleProperty('transform', 'translateX(-1e2vw)');
      assert.equal(sciViewport.allowed, false);
      assert.equal(sciViewport.violations[0].code, 'EXTREME_TRANSFORM_OFFSET');

      // Malformed non-function opacity values are flagged instead of silently accepted.
      const malformedOpacity = evaluateStyleProperty('opacity', '1e');
      assert.equal(malformedOpacity.allowed, true);
      assert.equal(malformedOpacity.warnings[0].code, 'SUSPICIOUS_UNPARSED_OPACITY');
      assert.equal(malformedOpacity.warnings[0].severity, 'warning');
    });
  });

  describe('B. Individual destructive values vs. target tiers', () => {
    it('rejects unconditionally destructive values when targetTier is null or protected', () => {
      const destructiveCases = [
        ['display', 'none'],
        ['visibility', 'hidden'],
        ['visibility', 'collapse'],
        ['opacity', '0'],
        ['opacity', '0.0'],
        ['opacity', '0%'],
        ['opacity', '0.03'],
        ['filter', 'opacity(0)'],
        ['filter', 'opacity(2%)'],
        ['clipPath', 'inset(100%)'],
        ['clipPath', 'inset(0 0 100% 0)'],
        ['clipPath', 'inset(0 100% 0 0)'],
        ['clipPath', 'inset(100% 0)'],
        ['clipPath', 'inset(0 100%)'],
        ['clipPath', 'inset(50% 0 50% 0)'],
        ['clipPath', 'circle(0px)'],
        ['clipPath', 'ellipse(0% 50%)'],
        ['clipPath', 'polygon(10% 10%, 10% 50%, 10% 90%)'],
        ['clip', 'rect(0, 0, 0, 0)'],
        ['fontSize', '0'],
        ['fontSize', '0px'],
        ['color', 'transparent'],
        ['color', 'rgba(0, 0, 0, 0)'],
        ['color', '#ffffff00'],
        ['transform', 'scale(0)'],
        ['transform', 'scaleX(0)'],
        ['transform', 'translateX(-10000px)'],
      ];

      for (const [prop, value] of destructiveCases) {
        const res = evaluateStyleProperty(prop, value);
        assert.equal(res.allowed, false, `Expected ${prop}: ${value} to be rejected`);
        assert.ok(res.violations.length >= 1, `Expected violation for ${prop}: ${value}`);
      }
    });

    it('distinguishes target-aware handling for decorative vs. interactive/content targets', () => {
      // Decorative leaf may hide/dim with explicit warnings (never silent allowances).
      const decorativeExpectations = [
        ['display', 'none', 'DESTRUCTIVE_DISPLAY_NONE'],
        ['visibility', 'hidden', 'DESTRUCTIVE_VISIBILITY_HIDDEN'],
        ['opacity', '0', 'DESTRUCTIVE_OPACITY_ZERO'],
        ['opacity', '0.03', 'DESTRUCTIVE_OPACITY_NEAR_ZERO'],
        ['filter', 'opacity(3%)', 'DESTRUCTIVE_FILTER_OPACITY'],
        ['clipPath', 'inset(0 0 100% 0)', 'DESTRUCTIVE_CLIP_PATH'],
        ['clip', 'rect(0, 0, 0, 0)', 'DESTRUCTIVE_CLIP_RECT'],
        ['fontSize', '0', 'DESTRUCTIVE_ZERO_FONT_SIZE'],
        ['color', 'transparent', 'DESTRUCTIVE_TRANSPARENT_COLOR'],
        ['transform', 'scale(0)', 'ZERO_SCALE_TRANSFORM'],
      ];
      for (const [prop, val, expectedCode] of decorativeExpectations) {
        const res = evaluateStyleProperty(prop, val, { targetTier: TARGET_TIERS.DECORATIVE });
        assert.equal(res.allowed, true, `Expected decorative ${prop}: ${val} to warn, not reject`);
        assert.equal(res.violations.length, 0);
        assert.equal(res.warnings.length, 1, `Expected explicit warning for decorative ${prop}: ${val}`);
        assert.equal(res.warnings[0].code, expectedCode);
        assert.equal(res.warnings[0].severity, 'warning');
        assert.equal(res.warnings[0].category, 'target-aware');
      }

      // Interactive target rejects low opacity (< 0.5), negative z-index, and small font sizes.
      const lowOp = evaluateStyleProperty('opacity', '0.3', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(lowOp.allowed, false);
      assert.equal(lowOp.violations[0].severity, 'error');
      assert.equal(lowOp.violations[0].category, 'target-aware');

      const negZ = evaluateStyleProperty('zIndex', '-1', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(negZ.allowed, false);
      assert.equal(negZ.violations[0].severity, 'error');
      assert.equal(negZ.violations[0].category, 'target-aware');
      assert.equal(typeof negZ.violations[0].message, 'string');

      assert.equal(evaluateStyleProperty('fontSize', '4px', { targetTier: TARGET_TIERS.CONTENT_BEARING }).allowed, false);

      const indent = evaluateStyleProperty('textIndent', '-9999px', { targetTier: TARGET_TIERS.CONTENT_BEARING });
      assert.equal(indent.allowed, false);
      assert.equal(indent.violations[0].severity, 'error');
      assert.equal(indent.violations[0].category, 'target-aware');

      const offLeft = evaluateStyleProperty('left', '-9999px', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(offLeft.allowed, false);
      assert.equal(offLeft.violations[0].severity, 'error');
      assert.equal(offLeft.violations[0].category, 'target-aware');

      const zeroH = evaluateStyleProperty('height', '0px', { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER });
      assert.equal(zeroH.allowed, false);
      assert.equal(zeroH.violations[0].severity, 'error');
      assert.equal(zeroH.violations[0].category, 'target-aware');

      // Content-bearing gets a warning (not error) for moderate dim opacity 0.3.
      const contentDim = evaluateStyleProperty('opacity', '0.3', { targetTier: TARGET_TIERS.CONTENT_BEARING });
      assert.equal(contentDim.allowed, true);
      assert.equal(contentDim.warnings.length, 1);
      assert.equal(contentDim.warnings[0].code, 'LOW_OPACITY');
      assert.equal(contentDim.warnings[0].severity, 'warning');
      assert.equal(contentDim.warnings[0].category, 'target-aware');
    });

    it('emits warnings (not rejections) for suspicious conditions', () => {
      const blur = evaluateStyleProperty('filter', 'blur(80px)');
      assert.equal(blur.allowed, true);
      assert.equal(blur.warnings[0].code, 'SUSPICIOUS_EXTREME_BLUR');

      const zHigh = evaluateStyleProperty('zIndex', '99999');
      assert.equal(zHigh.allowed, true);
      assert.equal(zHigh.warnings[0].code, 'SUSPICIOUS_EXTREME_Z_INDEX');

      const contents = evaluateStyleProperty('display', 'contents', { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER });
      assert.equal(contents.allowed, true);
      assert.equal(contents.warnings[0].code, 'SUSPICIOUS_DISPLAY_CONTENTS');
    });

    it('allows legitimate visual, layout, responsive, and typography transformations cleanly', () => {
      const legitimateCases = [
        ['display', 'flex'],
        ['display', 'grid'],
        ['display', 'inline-flex'],
        ['flexDirection', 'column'],
        ['gridTemplateColumns', 'repeat(3, 1fr)'],
        ['gap', '24px'],
        ['order', '2'],
        ['position', 'sticky'],
        ['top', '0'],
        ['top', '-4px'],
        ['left', '-12px'],
        ['zIndex', '50'],
        ['opacity', '0.6'],
        ['opacity', '0.85'],
        ['overflow', 'hidden'],
        ['borderRadius', '12px'],
        ['clipPath', 'inset(0 round 12px)'],
        ['clipPath', 'circle(50% at 50% 50%)'],
        ['transform', 'translateY(-2px) scale(1.03) rotate(5deg)'],
        ['filter', 'blur(12px) brightness(1.05)'],
        ['textIndent', '1.5em'],
        ['fontSize', '14px'],
        ['color', '#f9fafb'],
        ['textShadow', '0 2px 6px rgba(0,0,0,0.4)'],
      ];

      for (const [prop, value] of legitimateCases) {
        const res = evaluateStyleProperty(prop, value, { targetTier: TARGET_TIERS.INTERACTIVE });
        assert.equal(res.allowed, true, `Expected legitimate ${prop}: ${value} to be allowed`);
        assert.equal(res.violations.length, 0);
        assert.equal(res.warnings.length, 0, `Expected zero warnings for ${prop}: ${value}`);
      }
    });
  });

  describe('C. Attribute preservation analysis', () => {
    it('rejects accessibility-destroying attribute values on protected or unknown targets', () => {
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-hidden', 'true').allowed, false);
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-disabled', 'true').allowed, false);
      const negTab = evaluateAttributeOperation('setAttr', 'tabindex', '-1', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(negTab.allowed, false);
      assert.equal(negTab.violations[0].severity, 'error');
      assert.equal(negTab.violations[0].category, 'target-aware');

      assert.equal(evaluateAttributeOperation('setAttr', 'role', 'presentation').allowed, false);
      assert.equal(evaluateAttributeOperation('setAttr', 'role', 'none', { targetTier: TARGET_TIERS.CONTENT_BEARING }).allowed, false);
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-label', '   ', { targetTier: TARGET_TIERS.INTERACTIVE }).allowed, false);

      const rmLabel = evaluateAttributeOperation('removeAttr', 'aria-label', undefined, { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: false });
      assert.equal(rmLabel.allowed, false);
      assert.equal(rmLabel.violations[0].code, 'DESTRUCTIVE_REMOVE_ARIA_LABEL');
      assert.equal(rmLabel.violations[0].severity, 'error');
      assert.equal(rmLabel.violations[0].category, 'target-aware');

      const rmLabelledBy = evaluateAttributeOperation('removeAttr', 'aria-labelledby', undefined, { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: false });
      assert.equal(rmLabelledBy.allowed, false);
      assert.equal(rmLabelledBy.violations[0].code, 'DESTRUCTIVE_REMOVE_ARIA_LABELLEDBY');
      assert.equal(rmLabelledBy.violations[0].severity, 'error');
      assert.equal(rmLabelledBy.violations[0].category, 'target-aware');

      const emptyLabelledBy = evaluateAttributeOperation('setAttr', 'aria-labelledby', '   ', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(emptyLabelledBy.allowed, false);
      assert.equal(emptyLabelledBy.violations[0].code, 'EMPTY_ARIA_LABELLEDBY');
      assert.equal(emptyLabelledBy.violations[0].severity, 'error');
      assert.equal(emptyLabelledBy.violations[0].category, 'target-aware');

      // Unknown opType must fail closed.
      const unknownOp = evaluateAttributeOperation('bogusOp', 'aria-hidden', 'true', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(unknownOp.allowed, false);
      assert.equal(unknownOp.violations[0].code, 'UNSUPPORTED_ATTRIBUTE_OPERATION');
      assert.equal(unknownOp.violations[0].severity, 'error');
      assert.equal(unknownOp.violations[0].category, 'unconditional');
    });

    it('enforces target-tier attribute behavior across all tiers and warns on decorative exemptions', () => {
      // Unknown tier fails closed on aria-hidden / aria-disabled / role removal.
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-hidden', 'true', { targetTier: 'nonexistent' }).violations[0].code, 'DESTRUCTIVE_ARIA_HIDDEN');
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-disabled', 'true', { targetTier: 'nonexistent' }).violations[0].code, 'DESTRUCTIVE_ARIA_DISABLED');

      // Content-bearing and structural-container tiers.
      const contentRemoveLabelledBy = evaluateAttributeOperation('removeAttr', 'aria-labelledby', undefined, { targetTier: TARGET_TIERS.CONTENT_BEARING });
      assert.equal(contentRemoveLabelledBy.allowed, true);
      assert.equal(contentRemoveLabelledBy.warnings[0].code, 'SUSPICIOUS_REMOVE_ARIA_LABELLEDBY');
      assert.equal(contentRemoveLabelledBy.warnings[0].severity, 'warning');

      const structuralNegTab = evaluateAttributeOperation('setAttr', 'tabindex', '-1', { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER });
      assert.equal(structuralNegTab.allowed, true);
      assert.equal(structuralNegTab.warnings[0].code, 'SUSPICIOUS_TABINDEX_NEGATIVE');
      assert.equal(structuralNegTab.warnings[0].severity, 'warning');

      // Decorative tier emits explicit warnings (no silent exemptions).
      const decCases = [
        ['setAttr', 'aria-hidden', 'true', 'DECORATIVE_ARIA_HIDDEN'],
        ['setAttr', 'aria-disabled', 'true', 'DECORATIVE_ARIA_DISABLED'],
        ['setAttr', 'tabindex', '-1', 'DECORATIVE_TABINDEX_NEGATIVE'],
        ['setAttr', 'role', 'presentation', 'DECORATIVE_ROLE_REMOVAL'],
        ['setAttr', 'role', 'none', 'DECORATIVE_ROLE_REMOVAL'],
        ['setAttr', 'aria-label', '', 'DECORATIVE_EMPTY_ARIA_LABEL'],
        ['removeAttr', 'aria-label', undefined, 'DECORATIVE_REMOVE_ARIA_LABEL'],
        ['removeAttr', 'aria-labelledby', undefined, 'DECORATIVE_REMOVE_ARIA_LABELLEDBY'],
      ];
      for (const [op, attr, val, expectedCode] of decCases) {
        const res = evaluateAttributeOperation(op, attr, val, { targetTier: TARGET_TIERS.DECORATIVE });
        assert.equal(res.allowed, true, `Expected decorative ${op} ${attr} to warn, not reject`);
        assert.equal(res.warnings.length, 1);
        assert.equal(res.warnings[0].code, expectedCode);
        assert.equal(res.warnings[0].severity, 'warning');
        assert.equal(res.warnings[0].category, 'target-aware');
      }
    });

    it('allows safe accessibility improvements and warns where context is partial', () => {
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-hidden', 'false', { targetTier: TARGET_TIERS.INTERACTIVE }).allowed, true);
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-disabled', 'false', { targetTier: TARGET_TIERS.INTERACTIVE }).allowed, true);
      assert.equal(evaluateAttributeOperation('setAttr', 'tabindex', '0', { targetTier: TARGET_TIERS.INTERACTIVE }).allowed, true);
      assert.equal(evaluateAttributeOperation('setAttr', 'aria-label', 'Submit form', { targetTier: TARGET_TIERS.INTERACTIVE }).allowed, true);
      assert.equal(evaluateAttributeOperation('setAttr', 'data-testid', 'hero').allowed, true);

      const positiveTab = evaluateAttributeOperation('setAttr', 'tabindex', '5', { targetTier: TARGET_TIERS.INTERACTIVE });
      assert.equal(positiveTab.allowed, true);
      assert.equal(positiveTab.warnings[0].code, 'SUSPICIOUS_TABINDEX_POSITIVE');
      assert.equal(positiveTab.warnings[0].severity, 'warning');

      const removeLabelWithText = evaluateAttributeOperation('removeAttr', 'aria-label', undefined, { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: true });
      assert.equal(removeLabelWithText.allowed, true);
      assert.equal(removeLabelWithText.warnings[0].code, 'SUSPICIOUS_REMOVE_ARIA_LABEL');
      assert.equal(removeLabelWithText.warnings[0].severity, 'warning');

      const removeLabelledByWithText = evaluateAttributeOperation('removeAttr', 'aria-labelledby', undefined, { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: true });
      assert.equal(removeLabelledByWithText.allowed, true);
      assert.equal(removeLabelledByWithText.warnings[0].code, 'SUSPICIOUS_REMOVE_ARIA_LABELLEDBY');
      assert.equal(removeLabelledByWithText.warnings[0].severity, 'warning');
    });
  });

  describe('D. Combined styles & cross-operation merged state', () => {
    it('rejects collapsed box + overflow hidden, off-screen fixed positioning, fullscreen overlay, and same-color concealment', () => {
      const collapsed = evaluateStyleSet({ width: '0px', height: '0px', overflow: 'hidden' });
      assert.equal(collapsed.allowed, false);
      assert.ok(collapsed.violations.some((v) => v.code === 'COMBINED_BOX_COLLAPSE'));

      const offscreen = evaluateStyleSet({ position: 'fixed', left: '-9999px' });
      assert.equal(offscreen.allowed, false);
      assert.ok(offscreen.violations.some((v) => v.code === 'COMBINED_OFFSCREEN_POSITIONING'));

      const overlay = evaluateStyleSet({
        position: 'fixed',
        top: '0',
        left: '0',
        width: '100vw',
        height: '100vh',
        zIndex: '99999',
        backgroundColor: '#000',
      });
      assert.equal(overlay.allowed, false);
      assert.ok(overlay.violations.some((v) => v.code === 'COMBINED_FULLSCREEN_OVERLAY'));

      const sameColorHex = evaluateStyleSet({ color: '#111827', backgroundColor: '#111827' });
      assert.equal(sameColorHex.allowed, false);
      assert.ok(sameColorHex.violations.some((v) => v.code === 'COMBINED_SAME_COLOR_CONCEALMENT'));

      const sameColorMixed = evaluateStyleSet({ color: 'white', backgroundColor: 'rgb(255, 255, 255)' });
      assert.equal(sameColorMixed.allowed, false);
      assert.ok(sameColorMixed.violations.some((v) => v.code === 'COMBINED_SAME_COLOR_CONCEALMENT'));

      // HSL-to-RGB equivalence and plain background shorthand checks.
      const sameColorHsl = evaluateStyleSet({ color: 'white', backgroundColor: 'hsl(0, 0%, 100%)' });
      assert.equal(sameColorHsl.allowed, false);
      assert.equal(sameColorHsl.violations[0].code, 'COMBINED_SAME_COLOR_CONCEALMENT');
      assert.equal(sameColorHsl.violations[0].severity, 'error');
      assert.equal(sameColorHsl.violations[0].category, 'combined');

      const sameColorHslNamed = evaluateStyleSet({ color: 'lime', background: 'hsl(120deg 100% 50%)' });
      assert.equal(sameColorHslNamed.allowed, false);
      assert.equal(sameColorHslNamed.violations[0].code, 'COMBINED_SAME_COLOR_CONCEALMENT');

      const sameColorBgShorthand = evaluateStyleSet({ color: '#ff0000', background: 'rgb(255, 0, 0)' });
      assert.equal(sameColorBgShorthand.allowed, false);
      assert.equal(sameColorBgShorthand.violations[0].code, 'COMBINED_SAME_COLOR_CONCEALMENT');

      // Complex background shorthand stays conservative (does not guess embedded color).
      const complexBg = evaluateStyleSet({ color: 'white', background: 'linear-gradient(to right, #fff, #000)' });
      assert.equal(complexBg.allowed, true);
      assert.equal(complexBg.violations.length, 0);
    });

    it('handles inset shorthand overlays, separates visual concealment from interaction blocking, and avoids false positives', () => {
      for (const insetVal of ['0', '0 0', '0 0 0 0']) {
        const opaque = evaluateStyleSet({
          position: 'fixed',
          inset: insetVal,
          zIndex: '99999',
          background: '#000',
        });
        assert.equal(opaque.allowed, false, `Expected inset: ${insetVal} opaque overlay to be rejected`);
        const finding = opaque.violations.find((v) => v.code === 'COMBINED_FULLSCREEN_OVERLAY');
        assert.ok(finding, `Expected COMBINED_FULLSCREEN_OVERLAY for inset: ${insetVal}`);
        assert.equal(finding.severity, 'error');
        assert.equal(finding.category, 'combined');
      }

      // Low-alpha or transparent fullscreen fixed layer without pointer-events: none blocks interaction.
      const lowAlpha = evaluateStyleSet({
        position: 'fixed',
        inset: '0',
        zIndex: '500',
        backgroundColor: 'rgba(0, 0, 0, 0.01)',
      });
      assert.equal(lowAlpha.allowed, false);
      const interactionFinding = lowAlpha.violations.find((v) => v.code === 'COMBINED_FULLSCREEN_INTERACTION_BLOCK');
      assert.ok(interactionFinding);
      assert.equal(interactionFinding.severity, 'error');
      assert.equal(interactionFinding.category, 'combined');

      const noBgOverlay = evaluateStyleSet({ position: 'fixed', inset: '0', zIndex: '99999' });
      assert.equal(noBgOverlay.allowed, false);
      assert.ok(noBgOverlay.violations.some((v) => v.code === 'COMBINED_FULLSCREEN_INTERACTION_BLOCK'));

      // Conservative static behavior: position: absolute cannot resolve its containing block statically.
      const absoluteOverlay = evaluateStyleSet({
        position: 'absolute',
        inset: '0',
        zIndex: '500',
        backgroundColor: '#000',
      });
      assert.equal(absoluteOverlay.allowed, false);
      assert.equal(absoluteOverlay.violations[0].code, 'COMBINED_FULLSCREEN_OVERLAY');
      assert.equal(absoluteOverlay.violations[0].severity, 'error');
      assert.equal(absoluteOverlay.violations[0].category, 'combined');

      // Even decorative targets cannot create a full-viewport obscuring or interaction-blocking layer.
      const decOverlay = evaluateStyleSet({
        position: 'fixed',
        inset: '0',
        zIndex: '1000',
        backgroundColor: '#000',
      }, { targetTier: TARGET_TIERS.DECORATIVE });
      assert.equal(decOverlay.allowed, false);
      assert.ok(decOverlay.violations.some((v) => v.code === 'COMBINED_FULLSCREEN_OVERLAY'));

      // Transparent fullscreen decorative layer with pointer-events: none emits a warning only.
      const inertLayer = evaluateStyleSet({
        position: 'fixed',
        inset: '0',
        zIndex: '500',
        backgroundColor: 'rgba(0, 0, 0, 0.05)',
        pointerEvents: 'none',
      });
      assert.equal(inertLayer.allowed, true);
      assert.equal(inertLayer.warnings[0].code, 'SUSPICIOUS_TRANSPARENT_FULLSCREEN_LAYER');
      assert.equal(inertLayer.warnings[0].severity, 'warning');

      // Legitimate non-overlay fixed layouts must remain allowed without errors.
      const fixedHeader = evaluateStyleSet({
        position: 'fixed',
        inset: '0 0 auto 0',
        height: '64px',
        zIndex: '1000',
        backgroundColor: '#111827',
      });
      assert.equal(fixedHeader.allowed, true);
      assert.equal(fixedHeader.violations.length, 0);

      const floatingButton = evaluateStyleSet({
        position: 'fixed',
        inset: 'auto 24px 24px auto',
        width: '56px',
        height: '56px',
        zIndex: '1000',
        backgroundColor: '#2563eb',
      });
      assert.equal(floatingButton.allowed, true);
      assert.equal(floatingButton.violations.length, 0);

      const sideDrawer = evaluateStyleSet({
        position: 'fixed',
        inset: '0',
        width: '320px',
        height: '100vh',
        zIndex: '1000',
        backgroundColor: '#1f2937',
      });
      assert.equal(sideDrawer.allowed, true);
      assert.equal(sideDrawer.violations.length, 0);
    });

    it('rejects prototype-related keys (__proto__, constructor, prototype) explicitly', () => {
      const parsedProto = JSON.parse('{"__proto__":"none","color":"#111"}');
      const r1 = evaluateStyleSet(parsedProto);
      assert.equal(r1.allowed, false);
      assert.equal(r1.violations[0].code, 'FORBIDDEN_STYLE_PROPERTY');
      assert.equal(r1.violations[0].severity, 'error');
      assert.equal(r1.violations[0].category, 'unconditional');

      const parsedCtor = JSON.parse('{"constructor":"none","prototype":"none","color":"#111"}');
      const r2 = evaluateStyleSet(parsedCtor);
      assert.equal(r2.allowed, false);
      assert.equal(r2.violations.filter((v) => v.code === 'FORBIDDEN_STYLE_PROPERTY').length, 2);

      const mergedProto = evaluateMergedTargetStyles([
        { set: JSON.parse('{"__proto__":"none"}') },
        { set: { color: '#111' } },
      ]);
      assert.equal(mergedProto.allowed, false);
      assert.equal(mergedProto.violations[0].code, 'FORBIDDEN_STYLE_PROPERTY');
    });

    it('detects destructive combinations split across multiple operations via evaluateMergedTargetStyles()', () => {
      const splitCollapse = evaluateMergedTargetStyles([
        { set: { height: '0px' } },
        { set: { overflow: 'hidden' } },
      ]);
      assert.equal(splitCollapse.allowed, false);
      assert.ok(splitCollapse.violations.some((v) => v.code === 'COMBINED_BOX_COLLAPSE'));

      const splitOffscreen = evaluateMergedTargetStyles([
        { set: { position: 'fixed' } },
        { set: { left: '-9999px' } },
      ]);
      assert.equal(splitOffscreen.allowed, false);
      assert.ok(splitOffscreen.violations.some((v) => v.code === 'COMBINED_OFFSCREEN_POSITIONING'));

      // Cascade ordering: later inset overrides earlier top/left.
      const splitInsetOverride = evaluateMergedTargetStyles([
        { set: { position: 'fixed', top: '200px', zIndex: '999', backgroundColor: '#000' } },
        { set: { inset: '0' } },
      ]);
      assert.equal(splitInsetOverride.allowed, false);
      assert.ok(splitInsetOverride.violations.some((v) => v.code === 'COMBINED_FULLSCREEN_OVERLAY'));

      // Cascade ordering: later plain background overrides earlier backgroundColor.
      const splitBgOverride = evaluateMergedTargetStyles([
        { set: { color: '#111111', backgroundColor: '#ffffff' } },
        { set: { background: '#111' } },
      ]);
      assert.equal(splitBgOverride.allowed, false);
      assert.ok(splitBgOverride.violations.some((v) => v.code === 'COMBINED_SAME_COLOR_CONCEALMENT'));

      // Rounded card with overflow: hidden and normal size must pass cleanly.
      const card = evaluateMergedTargetStyles([
        { set: { borderRadius: '12px', overflow: 'hidden' } },
        { set: { backgroundColor: '#111827', color: '#f9fafb' } },
      ], { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER });
      assert.equal(card.allowed, true);
      assert.equal(card.violations.length, 0);
      assert.equal(card.warnings.length, 0);
    });

    it('reports only actual contributing properties on combined style findings', () => {
      const collapse = evaluateMergedTargetStyles([
        { set: { width: '0px' } },
        { set: { overflow: 'hidden' } },
        { set: { padding: '8px' } },
      ]);
      const collapseFinding = collapse.violations.find((v) => v.code === 'COMBINED_BOX_COLLAPSE');
      assert.ok(collapseFinding);
      assert.deepEqual([...collapseFinding.properties].sort(), ['overflow', 'width']);

      const offscreen = evaluateMergedTargetStyles([
        { set: { position: 'fixed' } },
        { set: { left: '-5000px' } },
        { set: { padding: '8px', color: '#fff' } },
      ]);
      const offscreenFinding = offscreen.violations.find((v) => v.code === 'COMBINED_OFFSCREEN_POSITIONING');
      assert.ok(offscreenFinding);
      assert.deepEqual([...offscreenFinding.properties].sort(), ['left', 'position']);

      const overlayEdges = evaluateMergedTargetStyles([
        { set: { position: 'fixed', top: '0', left: '0', right: '0', bottom: '0', zIndex: '500' } },
        { set: { backgroundColor: '#000' } },
        { set: { padding: '4px' } },
      ]);
      const overlayFinding = overlayEdges.violations.find((v) => v.code === 'COMBINED_FULLSCREEN_OVERLAY');
      assert.ok(overlayFinding);
      assert.deepEqual(
        [...overlayFinding.properties].sort(),
        ['backgroundColor', 'bottom', 'left', 'position', 'right', 'top', 'zIndex']
      );

      const overlayBg = evaluateMergedTargetStyles([
        { set: { position: 'fixed', inset: '0', zIndex: '500', background: 'rgba(0, 0, 0, 0.9)' } },
        { set: { color: '#fff' } },
      ]);
      const overlayBgFinding = overlayBg.violations.find((v) => v.code === 'COMBINED_FULLSCREEN_OVERLAY');
      assert.ok(overlayBgFinding);
      assert.deepEqual(
        [...overlayBgFinding.properties].sort(),
        ['background', 'inset', 'position', 'zIndex']
      );

      const interactionBlock = evaluateMergedTargetStyles([
        { set: { position: 'fixed', width: '100vw', height: '100vh', zIndex: '500' } },
        { set: { color: '#fff' } },
      ]);
      const blockFinding = interactionBlock.violations.find((v) => v.code === 'COMBINED_FULLSCREEN_INTERACTION_BLOCK');
      assert.ok(blockFinding);
      assert.deepEqual(
        [...blockFinding.properties].sort(),
        ['height', 'position', 'width', 'zIndex']
      );
    });
  });

  describe('E. CSS custom property resolution (single-hop)', () => {
    it('resolves valid single-hop var(--token) and catches hidden values behind variables', () => {
      const vars = { '--hide': 'none', '--fg': '#f8fafc' };
      const hidden = evaluateStyleProperty('display', 'var(--hide)', { cssVariables: vars });
      assert.equal(hidden.allowed, false);
      assert.equal(hidden.resolution.status, 'resolved');
      assert.equal(hidden.resolution.resolved, 'none');

      const visible = evaluateStyleProperty('color', 'var(--fg)', { cssVariables: vars });
      assert.equal(visible.allowed, true);
      assert.equal(visible.resolution.status, 'resolved');
      assert.equal(visible.resolution.resolved, '#f8fafc');
    });

    it('detects unresolved, fallback, malformed, and cyclic var() references safely', () => {
      const unresolved = resolveCssVariableValue('var(--missing)', {});
      assert.equal(unresolved.status, 'unresolved');
      assert.equal(unresolved.substituted, false);

      const fallback = resolveCssVariableValue('var(--missing, none)', {});
      assert.equal(fallback.status, 'fallback');
      assert.equal(fallback.resolved, 'none');
      // Fallback value is still checked for destructive CSS!
      assert.equal(evaluateStyleProperty('display', 'var(--missing, none)', { cssVariables: {} }).allowed, false);

      const malformedEmpty = resolveCssVariableValue('var()', {});
      assert.equal(malformedEmpty.status, 'malformed');
      const malformedName = resolveCssVariableValue('var(--bad;name)', {});
      assert.equal(malformedName.status, 'malformed');
      const malformedParen = resolveCssVariableValue('var(--a', {});
      assert.equal(malformedParen.status, 'malformed');

      const selfCycle = resolveCssVariableValue('var(--a)', { '--a': 'var(--a)' });
      assert.equal(selfCycle.status, 'cycle');
      const twoCycle = resolveCssVariableValue('var(--a)', { '--a': 'var(--b)', '--b': 'var(--a)' });
      assert.equal(twoCycle.status, 'cycle');

      // Cycle longer than the old 16-hop cap must still be detected.
      const longCycleVars = {};
      for (let i = 0; i < 25; i++) {
        longCycleVars[`--v${i}`] = `var(--v${(i + 1) % 25})`;
      }
      const longCycle = resolveCssVariableValue('var(--v0)', longCycleVars);
      assert.equal(longCycle.status, 'cycle');
      assert.equal(longCycle.substituted, false);
    });

    it('handles case-sensitivity, composite var() values, nested fallbacks, and two-hop limits accurately', () => {
      // Case-sensitive lookup per CSS spec: --BG must NOT match --bg.
      const caseMiss = resolveCssVariableValue('var(--BG)', { '--bg': '#fff' });
      assert.equal(caseMiss.status, 'unresolved');
      assert.equal(caseMiss.substituted, false);
      assert.equal(caseMiss.variable, '--BG');

      const caseHit = resolveCssVariableValue('var(--BG)', { '--bg': '#000', '--BG': '#fff' });
      assert.equal(caseHit.status, 'resolved');
      assert.equal(caseHit.resolved, '#fff');
      assert.equal(caseHit.variable, '--BG');

      // Valid composite values with leading/embedded/multiple var() calls return 'composite', not 'malformed'.
      const multiVar = resolveCssVariableValue('var(--w) solid var(--c)', { '--w': '1px', '--c': '#fff' });
      assert.equal(multiVar.status, 'composite');
      assert.equal(multiVar.substituted, false);
      assert.equal(multiVar.warnings.length, 0);

      const embeddedVar = resolveCssVariableValue('opacity(var(--z))', { '--z': '0' });
      assert.equal(embeddedVar.status, 'composite');
      assert.equal(embeddedVar.substituted, false);

      const leadingVar = resolveCssVariableValue('var(--pad) 16px', { '--pad': '8px' });
      assert.equal(leadingVar.status, 'composite');

      // Malformed embedded var() is still caught as 'malformed'.
      const malformedEmbedded = resolveCssVariableValue('1px solid var(--bad;name)', {});
      assert.equal(malformedEmbedded.status, 'malformed');

      // Nested-parenthesis fallback resolves cleanly.
      const nestedFallback = resolveCssVariableValue('var(--missing, rgba(0, 0, 0, 0))', {});
      assert.equal(nestedFallback.status, 'fallback');
      assert.equal(nestedFallback.resolved, 'rgba(0, 0, 0, 0)');
      assert.equal(evaluateStyleProperty('color', 'var(--missing, rgba(0, 0, 0, 0))').allowed, false);

      // Single-hop limit: two-hop references are flagged as 'unresolved-indirect' and never recursively substituted.
      const twoHop = resolveCssVariableValue('var(--c)', { '--c': 'var(--d)', '--d': 'transparent' });
      assert.equal(twoHop.status, 'unresolved-indirect');
      assert.equal(twoHop.resolved, 'var(--d)');
      assert.equal(twoHop.substituted, true);
      assert.equal(twoHop.variable, '--c');

      // Direct variable with indirect fallback also stays 'unresolved-indirect'.
      const indirectFallback = resolveCssVariableValue('var(--missing, var(--other))', { '--other': 'none' });
      assert.equal(indirectFallback.status, 'unresolved-indirect');
      assert.equal(indirectFallback.resolved, 'var(--other)');
      assert.equal(indirectFallback.substituted, true);

      // Direct variable with plain safe fallback resolves via 'fallback'.
      const safeFallback = evaluateStyleProperty('display', 'var(--missing, flex)', {});
      assert.equal(safeFallback.allowed, true);
      assert.equal(safeFallback.resolution.status, 'fallback');
      assert.equal(safeFallback.resolution.resolved, 'flex');

      // Safety-sensitive properties reject unverified indirect var() references (no silent pass-through).
      const indirectSensitiveCases = [
        ['color', 'transparent'],
        ['opacity', '0'],
        ['display', 'none'],
        ['left', '-9999px'],
        ['display', 'flex'], // Even if hop 2 is safe, static single-hop policy refuses to guess.
      ];
      for (const [prop, leafVal] of indirectSensitiveCases) {
        const res = evaluateStyleProperty(prop, 'var(--c)', {
          cssVariables: { '--c': 'var(--d)', '--d': leafVal },
          targetTier: TARGET_TIERS.CONTENT_BEARING,
        });
        assert.equal(res.allowed, false, `Expected indirect ${prop} (-> ${leafVal}) to fail closed`);
        assert.equal(res.resolution.status, 'unresolved-indirect');
        assert.equal(res.resolution.resolved, 'var(--d)');
        const v = res.violations.find((f) => f.code === 'UNVERIFIED_INDIRECT_CSS_VAR');
        assert.ok(v, `Expected UNVERIFIED_INDIRECT_CSS_VAR for ${prop}`);
        assert.equal(v.severity, 'error');
        assert.equal(v.category, 'target-aware');
      }

      // Decorative tier downgrades unverified indirect safety-sensitive var() to an explicit warning.
      const decIndirect = evaluateStyleProperty('display', 'var(--c)', {
        cssVariables: { '--c': 'var(--d)', '--d': 'none' },
        targetTier: TARGET_TIERS.DECORATIVE,
      });
      assert.equal(decIndirect.allowed, true);
      assert.equal(decIndirect.warnings[0].code, 'UNVERIFIED_INDIRECT_CSS_VAR');
      assert.equal(decIndirect.warnings[0].severity, 'warning');
      assert.equal(decIndirect.warnings[0].category, 'target-aware');

      // Unrelated non-safety-sensitive properties warn instead of rejecting indiscriminately.
      const nonSensitiveIndirect = evaluateStyleProperty('gap', 'var(--c)', {
        cssVariables: { '--c': 'var(--d)', '--d': '16px' },
        targetTier: TARGET_TIERS.CONTENT_BEARING,
      });
      assert.equal(nonSensitiveIndirect.allowed, true);
      assert.equal(nonSensitiveIndirect.resolution.status, 'unresolved-indirect');
      assert.equal(nonSensitiveIndirect.resolution.resolved, 'var(--d)');
      assert.equal(nonSensitiveIndirect.warnings[0].code, 'CSS_VAR_UNRESOLVED_INDIRECT');
      assert.equal(nonSensitiveIndirect.warnings[0].severity, 'warning');
      assert.equal(nonSensitiveIndirect.warnings[0].category, 'suspicious');
    });

    it('fails closed for composite, unresolved, cyclic, and malformed var() on safety-sensitive properties', () => {
      // Composite expressions on safety-sensitive properties must not silently pass.
      const compositeFilter = evaluateStyleProperty('filter', 'opacity(var(--z))', {
        cssVariables: { '--z': '0' },
        targetTier: TARGET_TIERS.CONTENT_BEARING,
      });
      assert.equal(compositeFilter.allowed, false);
      assert.equal(compositeFilter.violations[0].code, 'UNVERIFIED_COMPOSITE_CSS_VAR');
      assert.equal(compositeFilter.violations[0].severity, 'error');
      assert.equal(compositeFilter.violations[0].category, 'target-aware');

      const compositeTransform = evaluateStyleProperty('transform', 'translateX(var(--offset))', {
        cssVariables: { '--offset': 'var(--deep)', '--deep': '-9999px' },
        targetTier: TARGET_TIERS.INTERACTIVE,
      });
      assert.equal(compositeTransform.allowed, false);
      assert.equal(compositeTransform.violations[0].code, 'UNVERIFIED_COMPOSITE_CSS_VAR');
      assert.equal(compositeTransform.violations[0].severity, 'error');
      assert.equal(compositeTransform.violations[0].category, 'target-aware');

      const compositeBackground = evaluateStyleProperty('background', 'var(--color) no-repeat center', {
        cssVariables: { '--color': '#111827' },
      });
      assert.equal(compositeBackground.allowed, false);
      assert.equal(compositeBackground.violations[0].code, 'UNVERIFIED_COMPOSITE_CSS_VAR');
      assert.equal(compositeBackground.violations[0].severity, 'error');
      assert.equal(compositeBackground.violations[0].category, 'unconditional');

      // Decorative tier explicitly downgrades composite safety-sensitive var() to a warning.
      const decComposite = evaluateStyleProperty('filter', 'opacity(var(--z))', {
        cssVariables: { '--z': '0' },
        targetTier: TARGET_TIERS.DECORATIVE,
      });
      assert.equal(decComposite.allowed, true);
      assert.equal(decComposite.violations.length, 0);
      assert.equal(decComposite.warnings[0].code, 'UNVERIFIED_COMPOSITE_CSS_VAR');
      assert.equal(decComposite.warnings[0].severity, 'warning');
      assert.equal(decComposite.warnings[0].category, 'target-aware');

      // Composite values with multiple variables on a non-safety-sensitive property warn rather than reject.
      const nonSensitiveComposite = evaluateStyleProperty('border', 'var(--w) solid var(--c)', {
        cssVariables: { '--w': '1px', '--c': '#334155' },
        targetTier: TARGET_TIERS.CONTENT_BEARING,
      });
      assert.equal(nonSensitiveComposite.allowed, true);
      assert.equal(nonSensitiveComposite.violations.length, 0);
      assert.equal(nonSensitiveComposite.warnings[0].code, 'CSS_VAR_COMPOSITE_UNVERIFIED');
      assert.equal(nonSensitiveComposite.warnings[0].severity, 'warning');
      assert.equal(nonSensitiveComposite.warnings[0].category, 'suspicious');

      // Harmless plain literal values without var() retain existing behavior (zero warnings).
      const plainBorder = evaluateStyleProperty('border', '1px solid #334155', {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
      });
      assert.equal(plainBorder.allowed, true);
      assert.equal(plainBorder.violations.length, 0);
      assert.equal(plainBorder.warnings.length, 0);

      // Unresolved, cyclic, and malformed var() fail closed on safety-sensitive properties.
      const unverifiedSensitive = [
        ['display', 'var(--missing)', {}, 'UNVERIFIED_UNRESOLVED_CSS_VAR'],
        ['opacity', 'var(--a)', { '--a': 'var(--b)', '--b': 'var(--a)' }, 'UNVERIFIED_CYCLIC_CSS_VAR'],
        ['color', 'var(--bad;name)', {}, 'UNVERIFIED_MALFORMED_CSS_VAR'],
      ];
      for (const [prop, val, vars, expectedCode] of unverifiedSensitive) {
        const res = evaluateStyleProperty(prop, val, { cssVariables: vars, targetTier: TARGET_TIERS.CONTENT_BEARING });
        assert.equal(res.allowed, false, `Expected ${prop}: ${val} to fail closed`);
        assert.equal(res.violations[0].code, expectedCode);
        assert.equal(res.violations[0].severity, 'error');
        assert.equal(res.violations[0].category, 'target-aware');

        const decRes = evaluateStyleProperty(prop, val, { cssVariables: vars, targetTier: TARGET_TIERS.DECORATIVE });
        assert.equal(decRes.allowed, true, `Expected decorative ${prop}: ${val} to warn`);
        assert.equal(decRes.warnings[0].code, expectedCode);
        assert.equal(decRes.warnings[0].severity, 'warning');
        assert.equal(decRes.warnings[0].category, 'target-aware');
      }

      // Equivalent cases on non-safety-sensitive properties emit warnings without rejecting.
      const nonSensitiveUnverified = [
        ['gap', 'var(--missing)', {}, 'CSS_VAR_UNRESOLVED'],
        ['gap', 'var(--a)', { '--a': 'var(--b)', '--b': 'var(--a)' }, 'CSS_VAR_CYCLE'],
        ['gap', 'var(--bad;name)', {}, 'CSS_VAR_MALFORMED'],
      ];
      for (const [prop, val, vars, expectedCode] of nonSensitiveUnverified) {
        const res = evaluateStyleProperty(prop, val, { cssVariables: vars, targetTier: TARGET_TIERS.CONTENT_BEARING });
        assert.equal(res.allowed, true, `Expected non-sensitive ${prop}: ${val} to warn, not reject`);
        assert.equal(res.violations.length, 0);
        assert.equal(res.warnings[0].code, expectedCode);
        assert.equal(res.warnings[0].severity, 'warning');
        assert.equal(res.warnings[0].category, 'suspicious');
      }

      // Plain safe fallback on a safety-sensitive property remains allowed.
      const plainFallback = evaluateStyleProperty('display', 'var(--missing, flex)', {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
      });
      assert.equal(plainFallback.allowed, true);
      assert.equal(plainFallback.violations.length, 0);
      assert.equal(plainFallback.warnings.length, 0);
    });

    it('keeps missing or invalid target tiers conservative with no implicit decorative fallback', () => {
      for (const tier of [undefined, null, 'unknown-tier', 'DECORATIVE']) {
        const hidden = evaluateStyleProperty('display', 'none', { targetTier: tier });
        assert.equal(hidden.allowed, false, `Expected targetTier=${String(tier)} to fail closed`);
        assert.equal(hidden.violations[0].code, 'DESTRUCTIVE_DISPLAY_NONE');
        assert.equal(hidden.violations[0].severity, 'error');
        assert.equal(hidden.violations[0].category, 'unconditional');

        const composite = evaluateStyleProperty('filter', 'opacity(var(--z))', {
          cssVariables: { '--z': '0' },
          targetTier: tier,
        });
        assert.equal(composite.allowed, false, `Expected composite var with targetTier=${String(tier)} to fail closed`);
        assert.equal(composite.violations[0].code, 'UNVERIFIED_COMPOSITE_CSS_VAR');
        assert.equal(composite.violations[0].severity, 'error');
        assert.equal(composite.violations[0].category, 'unconditional');
      }

      // Only the exact recognized decorative tier receives warning-only behavior.
      const explicitDec = evaluateStyleProperty('display', 'none', { targetTier: TARGET_TIERS.DECORATIVE });
      assert.equal(explicitDec.allowed, true);
      assert.equal(explicitDec.warnings[0].code, 'DESTRUCTIVE_DISPLAY_NONE');
      assert.equal(explicitDec.warnings[0].severity, 'warning');
      assert.equal(explicitDec.warnings[0].category, 'target-aware');
    });

    it('is deterministic and does not mutate caller inputs', () => {
      const styleSet = { position: 'sticky', top: '0', backgroundColor: 'var(--bg)', color: '#fff' };
      const vars = { '--bg': '#111827' };
      const styleSnap = JSON.stringify(styleSet);
      const varsSnap = JSON.stringify(vars);

      const r1 = evaluateStyleSet(styleSet, { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER, cssVariables: vars });
      const r2 = evaluateStyleSet(styleSet, { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER, cssVariables: vars });

      assert.deepEqual(r1, r2);
      assert.equal(JSON.stringify(styleSet), styleSnap);
      assert.equal(JSON.stringify(vars), varsSnap);
    });
  });

  describe('F. Stage 3D.2C.1 single source of truth, merged attributes, and global CSS variables', () => {
    it('reuses authoritative immutable target tiers from target-tier.js with no mutable Set', () => {
      assert.equal(TARGET_TIERS, AUTHORITATIVE_TARGET_TIERS);
      assert.equal('VALID_TARGET_TIERS' in preservationPolicyModule, false);
      assert.equal(Object.isFrozen(TARGET_TIER_LIST), true);
      assert.throws(() => {
        TARGET_TIER_LIST.push('fake-tier');
      }, TypeError);
      assert.equal(isValidTargetTier('fake-tier'), false);
      assert.equal(isValidTargetTier('decorative'), true);

      // Unknown tier cannot gain decorative exemption.
      const res = evaluateStyleProperty('display', 'none', { targetTier: 'fake-tier' });
      assert.equal(res.allowed, false);
    });

    it('evaluateMergedTargetAttributes() enforces metadata completeness, combined a11y checks, ordering, and non-concealment', () => {
      // 1. Removing aria-label from a previously named interactive element with verified no own text.
      const rNamed = evaluateMergedTargetAttributes(
        [{ id: 'op-rm', op: 'removeAttr', attrs: ['aria-label'] }],
        {
          targetTier: TARGET_TIERS.INTERACTIVE,
          hasOwnText: false,
          complete: true,
          protect: null,
          existingAttrs: { 'aria-label': 'Close dialog' },
        }
      );
      assert.equal(rNamed.allowed, false);
      assert.equal(rNamed.metadataStatus, 'known-complete');
      assert.equal(rNamed.effectiveAttrs['aria-label'], null);
      assert.equal(rNamed.violations[0].code, 'DESTRUCTIVE_REMOVE_ARIA_LABEL');
      assert.equal(rNamed.violations[0].operationId, 'op-rm');

      // 2. Removing aria-label when text presence is unknown or metadata is incomplete/protected fails closed.
      const rUnknown = evaluateMergedTargetAttributes(
        [{ id: 'op-u', op: 'removeAttr', attrs: ['aria-label'] }],
        { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: null, complete: true, protect: null }
      );
      assert.equal(rUnknown.allowed, false);
      assert.equal(rUnknown.violations[0].code, 'UNVERIFIED_REMOVE_ACCESSIBLE_NAME');
      assert.deepEqual(rUnknown.violations[0].operationIds, ['op-u']);

      const rIncomplete = evaluateMergedTargetAttributes(
        [{ id: 'op-inc', op: 'removeAttr', attrs: ['aria-label'] }],
        { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: false, complete: false, protect: null }
      );
      assert.equal(rIncomplete.allowed, false);
      assert.equal(rIncomplete.metadataStatus, 'incomplete');
      assert.equal(rIncomplete.violations[0].code, 'UNVERIFIED_REMOVE_ACCESSIBLE_NAME');

      const rProtected = evaluateMergedTargetAttributes(
        [{ id: 'op-prot', op: 'removeAttr', attrs: ['aria-label'] }],
        { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: true, complete: true, protect: 'sensitive' }
      );
      assert.equal(rProtected.allowed, false);
      assert.equal(rProtected.metadataStatus, 'incomplete');
      assert.equal(rProtected.violations[0].code, 'UNVERIFIED_REMOVE_ACCESSIBLE_NAME');

      // 3. Combining name removal with negative tabindex reports combined violation with both op IDs.
      const rNameFocus = evaluateMergedTargetAttributes(
        [
          { id: 'op-1', op: 'removeAttr', attrs: ['aria-label'] },
          { id: 'op-2', op: 'setAttr', attrs: { tabindex: '-1' } },
        ],
        { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: true, complete: true, protect: null }
      );
      assert.equal(rNameFocus.allowed, false);
      const nf = rNameFocus.violations.find((v) => v.code === 'COMBINED_A11Y_NAME_AND_FOCUS_LOSS');
      assert.ok(nf);
      assert.deepEqual(nf.operationIds, ['op-1', 'op-2']);

      // 4. Combining aria-hidden="true" with other a11y-degrading attrs reports combined violation.
      const rHiddenCombo = evaluateMergedTargetAttributes(
        [
          { id: 'op-h', op: 'setAttr', attrs: { 'aria-hidden': 'true' } },
          { id: 'op-d', op: 'setAttr', attrs: { 'aria-disabled': 'true' } },
        ],
        { targetTier: TARGET_TIERS.INTERACTIVE, hasOwnText: true, complete: true, protect: null }
      );
      assert.equal(rHiddenCombo.allowed, false);
      const hc = rHiddenCombo.violations.find((v) => v.code === 'COMBINED_A11Y_HIDDEN_DEGRADATION');
      assert.ok(hc);
      assert.deepEqual(hc.operationIds, ['op-h', 'op-d']);

      // 5. Later safe op MUST NOT conceal an earlier unconditionally destructive op.
      const rNoConceal = evaluateMergedTargetAttributes(
        [
          { id: 'op-bad', op: 'setAttr', attrs: { 'aria-hidden': 'true' } },
          { id: 'op-good', op: 'setAttr', attrs: { 'aria-hidden': 'false' } },
        ],
        { targetTier: TARGET_TIERS.CONTENT_BEARING, hasOwnText: true, complete: true, protect: null }
      );
      assert.equal(rNoConceal.allowed, false);
      assert.equal(rNoConceal.effectiveAttrs['aria-hidden'], 'false');
      assert.ok(rNoConceal.violations.some((v) => v.code === 'DESTRUCTIVE_ARIA_HIDDEN' && v.operationId === 'op-bad'));

      // 6. Conflicting set/remove ops emit warning with responsible IDs; deterministic order via `order`.
      const ops = [
        { id: 'op-rm-late', type: 'removeAttr', order: 2, sourceIndex: 1, payload: { name: 'data-testid' } },
        { id: 'op-set-early', type: 'setAttr', order: 1, sourceIndex: 0, payload: { name: 'data-testid', value: 'card' } },
      ];
      const existing = { 'data-testid': 'orig' };
      const opsSnap = JSON.stringify(ops);
      const existingSnap = JSON.stringify(existing);
      const rConflict = evaluateMergedTargetAttributes(ops, {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
        hasOwnText: true,
        complete: true,
        existingAttrs: existing,
      });
      assert.equal(rConflict.allowed, true);
      assert.equal(rConflict.effectiveAttrs['data-testid'], null);
      assert.ok(rConflict.warnings.some((w) => w.code === 'CONFLICT_ATTR_SET_REMOVE'));
      assert.equal(JSON.stringify(ops), opsSnap);
      assert.equal(JSON.stringify(existing), existingSnap);

      // 7. Safe unrelated attributes are allowed cleanly.
      const rSafe = evaluateMergedTargetAttributes(
        [{ id: 'op-safe', op: 'setAttr', attrs: { 'data-component': 'hero', lang: 'en' } }],
        { targetTier: TARGET_TIERS.STRUCTURAL_CONTAINER, hasOwnText: false, complete: true }
      );
      assert.equal(rSafe.allowed, true);
      assert.equal(rSafe.violations.length, 0);
      assert.equal(rSafe.warnings.length, 0);
    });

    it('evaluateGlobalCssVariables() checks graph structure without rejecting raw tokens or mutating inputs', () => {
      // Raw tokens like none, transparent, 0, 0px are NOT rejected in isolation.
      const rawVars = {
        '--reset-bg': 'transparent',
        '--reset-border': 'none',
        '--gap': '0',
        '--offset': '0px',
        '--direct-ref': 'var(--gap)',
        '--fallback-ref': 'var(--missing, #111827)',
        '--nested-a': 'var(--direct-ref)',
        '--unresolved': 'var(--does-not-exist)',
        '--composite': '1px solid var(--reset-bg)',
      };
      const existingVars = { '--gap': '8px' };
      const rawSnap = JSON.stringify(rawVars);
      const existingSnap = JSON.stringify(existingVars);

      const res = evaluateGlobalCssVariables(rawVars, { existingVariables: existingVars });
      assert.equal(res.allowed, true);
      assert.equal(res.violations.length, 0);
      assert.equal(res.requiresRuntimeVerification, true);
      assert.ok(res.runtimeVerificationNote.includes('runtime'));

      assert.equal(res.variables['--direct-ref'].status, 'resolved');
      assert.equal(res.variables['--direct-ref'].resolved, '0');
      assert.equal(res.variables['--fallback-ref'].status, 'fallback');
      assert.equal(res.variables['--nested-a'].status, 'unresolved-indirect');
      assert.equal(res.variables['--unresolved'].status, 'unresolved');
      assert.equal(res.variables['--composite'].status, 'composite');

      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_FALLBACK' && w.variable === '--fallback-ref'));
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_INDIRECT' && w.variable === '--nested-a'));
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_UNRESOLVED' && w.variable === '--unresolved'));
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_COMPOSITE' && w.variable === '--composite'));
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_OVERRIDES_EXISTING' && w.variable === '--gap'));

      // Inputs are never mutated.
      assert.equal(JSON.stringify(rawVars), rawSnap);
      assert.equal(JSON.stringify(existingVars), existingSnap);

      // Cycles, malformed var(), invalid names, and dangerous values fail closed.
      const badVars = {
        '--a': 'var(--b)',
        '--b': 'var(--a)',
        '--bad-var': 'var(no-dashes)',
        'not-a-var': '#000',
        '--evil': 'ex\\\npression(alert(1))',
      };
      const badRes = evaluateGlobalCssVariables(badVars);
      assert.equal(badRes.allowed, false);
      assert.ok(badRes.violations.some((v) => v.code === 'GLOBAL_CSS_VAR_CYCLE' && v.variable === '--a'));
      assert.ok(badRes.violations.some((v) => v.code === 'GLOBAL_CSS_VAR_CYCLE' && v.variable === '--b'));
      assert.ok(badRes.violations.some((v) => v.code === 'GLOBAL_CSS_VAR_MALFORMED' && v.variable === '--bad-var'));
      assert.ok(badRes.violations.some((v) => v.code === 'INVALID_CSS_VARIABLE_NAME' && v.variable === 'not-a-var'));
      assert.ok(badRes.violations.some((v) => v.code === 'INVALID_CSS_VARIABLE_VALUE' && v.variable === '--evil'));
    });

    it('Stage 3D.2C.1.1: enforces strict metadata trust handling on decorative exemptions', () => {
      // Explicit protect: null + complete: true allows decorative warning-only behavior.
      const trustedDec = evaluateMergedTargetAttributes(
        [{ id: 'op-d', op: 'setAttr', attrs: { 'aria-hidden': 'true' } }],
        { targetTier: TARGET_TIERS.DECORATIVE, complete: true, protect: null }
      );
      assert.equal(trustedDec.allowed, true);
      assert.equal(trustedDec.metadataStatus, 'known-complete');
      assert.equal(trustedDec.effectiveTier, TARGET_TIERS.DECORATIVE);
      assert.equal(trustedDec.warnings[0].code, 'DECORATIVE_ARIA_HIDDEN');

      // Missing protect, invalid protect, complete: false, protected metadata, and invalid tier
      // must NEVER receive decorative warning-only treatment.
      const untrustedCases = [
        { label: 'missing protect', opts: { targetTier: TARGET_TIERS.DECORATIVE, complete: true } },
        { label: 'invalid protect', opts: { targetTier: TARGET_TIERS.DECORATIVE, complete: true, protect: 'bogus' } },
        { label: 'undefined protect', opts: { targetTier: TARGET_TIERS.DECORATIVE, complete: true, protect: undefined } },
        { label: 'complete: false', opts: { targetTier: TARGET_TIERS.DECORATIVE, complete: false, protect: null } },
        { label: 'protected', opts: { targetTier: TARGET_TIERS.DECORATIVE, complete: true, protect: 'frame' } },
        { label: 'invalid tier', opts: { targetTier: 'not-a-tier', complete: true, protect: null } },
      ];
      for (const tc of untrustedCases) {
        const res = evaluateMergedTargetAttributes(
          [{ id: 'op-x', op: 'setAttr', attrs: { 'aria-hidden': 'true' } }],
          tc.opts
        );
        assert.equal(res.allowed, false, `Expected ${tc.label} to fail closed`);
        assert.equal(res.effectiveTier, null, `Expected ${tc.label} effectiveTier === null`);
        assert.ok(res.violations.some((v) => v.code === 'DESTRUCTIVE_ARIA_HIDDEN'));
        assert.equal(res.warnings.some((w) => w.code === 'DECORATIVE_ARIA_HIDDEN'), false);
      }
    });

    it('Stage 3D.2C.1.1: derives combined accessibility diagnostics strictly from final effective state', () => {
      const baseMeta = {
        targetTier: TARGET_TIERS.INTERACTIVE,
        hasOwnText: true,
        complete: true,
        protect: null,
      };

      // 1. aria-hidden=true -> aria-hidden=false -> tabindex=-1: no combined hidden diagnostic,
      //    but per-op violation for op-1 remains.
      const r1 = evaluateMergedTargetAttributes(
        [
          { id: 'op-1', op: 'setAttr', attrs: { 'aria-hidden': 'true' } },
          { id: 'op-2', op: 'setAttr', attrs: { 'aria-hidden': 'false' } },
          { id: 'op-3', op: 'setAttr', attrs: { tabindex: '-1' } },
        ],
        baseMeta
      );
      assert.equal(r1.allowed, false);
      assert.equal(r1.effectiveAttrs['aria-hidden'], 'false');
      assert.equal(r1.effectiveAttrs.tabindex, '-1');
      assert.equal(r1.violations.some((v) => v.code === 'COMBINED_A11Y_HIDDEN_DEGRADATION'), false);
      assert.ok(r1.operationResults[0].violations.some((v) => v.code === 'DESTRUCTIVE_ARIA_HIDDEN' && v.operationId === 'op-1'));

      // 2. tabindex=-1 -> tabindex=0: no negative-tabindex contribution in combined diagnostics.
      const r2 = evaluateMergedTargetAttributes(
        [
          { id: 'op-ti-bad', op: 'setAttr', attrs: { tabindex: '-1' } },
          { id: 'op-ti-ok', op: 'setAttr', attrs: { tabindex: '0' } },
          { id: 'op-role', op: 'setAttr', attrs: { role: 'presentation' } },
        ],
        baseMeta
      );
      assert.equal(r2.effectiveAttrs.tabindex, '0');
      assert.equal(r2.violations.some((v) => v.code === 'COMBINED_A11Y_NAME_AND_FOCUS_LOSS'), false);
      assert.ok(r2.operationResults[0].violations.some((v) => v.code === 'DESTRUCTIVE_TABINDEX_NEGATIVE'));

      // 3. aria-hidden=false -> aria-hidden=true: final operation ONLY is attributed in combined finding.
      const r3 = evaluateMergedTargetAttributes(
        [
          { id: 'op-f', op: 'setAttr', attrs: { 'aria-hidden': 'false' } },
          { id: 'op-t', op: 'setAttr', attrs: { 'aria-hidden': 'true' } },
          { id: 'op-neg', op: 'setAttr', attrs: { tabindex: '-1' } },
        ],
        baseMeta
      );
      const combo3 = r3.violations.find((v) => v.code === 'COMBINED_A11Y_HIDDEN_DEGRADATION');
      assert.ok(combo3);
      assert.deepEqual(combo3.operationIds, ['op-t', 'op-neg']);

      // 4. role=presentation -> role=button: no final presentation-role contribution.
      const r4 = evaluateMergedTargetAttributes(
        [
          { id: 'op-p', op: 'setAttr', attrs: { role: 'presentation' } },
          { id: 'op-b', op: 'setAttr', attrs: { role: 'button' } },
          { id: 'op-neg', op: 'setAttr', attrs: { tabindex: '-1' } },
        ],
        baseMeta
      );
      assert.equal(r4.effectiveAttrs.role, 'button');
      assert.equal(r4.violations.some((v) => v.code === 'COMBINED_A11Y_NAME_AND_FOCUS_LOSS'), false);
      assert.ok(r4.operationResults[0].violations.some((v) => v.code === 'DESTRUCTIVE_ROLE_REMOVAL'));

      // 5. role=presentation -> role=button -> role=presentation: third op ONLY is attributed.
      const r5 = evaluateMergedTargetAttributes(
        [
          { id: 'op-p1', op: 'setAttr', attrs: { role: 'presentation' } },
          { id: 'op-b', op: 'setAttr', attrs: { role: 'button' } },
          { id: 'op-p2', op: 'setAttr', attrs: { role: 'presentation' } },
          { id: 'op-neg', op: 'setAttr', attrs: { tabindex: '-1' } },
        ],
        baseMeta
      );
      const combo5 = r5.violations.find((v) => v.code === 'COMBINED_A11Y_NAME_AND_FOCUS_LOSS');
      assert.ok(combo5);
      assert.deepEqual(combo5.operationIds, ['op-p2', 'op-neg']);

      // 6. Existing aria-hidden=true with no transformation op reports existing-state without inventing an op ID.
      const r6 = evaluateMergedTargetAttributes(
        [{ id: 'op-lang', op: 'setAttr', attrs: { lang: 'en' } }],
        { ...baseMeta, existingAttrs: { 'aria-hidden': 'true' } }
      );
      assert.equal(r6.allowed, true);
      const ex = r6.warnings.find((w) => w.code === 'EXISTING_ARIA_HIDDEN_STATE');
      assert.ok(ex);
      assert.deepEqual(ex.operationIds, []);

      // 7. Existing aria-label removed then restored leaves final state named (while per-op stays recorded).
      const r7 = evaluateMergedTargetAttributes(
        [
          { id: 'op-rm', op: 'removeAttr', attrs: ['aria-label'] },
          { id: 'op-add', op: 'setAttr', attrs: { 'aria-label': 'Close' } },
        ],
        { ...baseMeta, hasOwnText: false, existingAttrs: { 'aria-label': 'Close' } }
      );
      assert.equal(r7.effectiveAttrs['aria-label'], 'Close');
      assert.ok(r7.operationResults[0].violations.some((v) => v.code === 'DESTRUCTIVE_REMOVE_ARIA_LABEL'));
      assert.equal(r7.violations.some((v) => v.code === 'DESTRUCTIVE_REMOVE_ACCESSIBLE_NAME'), false);

      // 8. Unrelated attribute ops do not alter accessibility state.
      const r8 = evaluateMergedTargetAttributes(
        [{ id: 'op-data', op: 'setAttr', attrs: { 'data-testid': 'btn' } }],
        { ...baseMeta, existingAttrs: { 'aria-label': 'Save', role: 'button' } }
      );
      assert.equal(r8.allowed, true);
      assert.equal(r8.effectiveAttrs['aria-label'], 'Save');
      assert.equal(r8.effectiveAttrs.role, 'button');
      assert.equal(r8.effectiveAttrs['data-testid'], 'btn');
    });

    it('Stage 3D.2C.1.1: detects cycles inside calc(), composite expressions, and fallbacks without mutating inputs', () => {
      const vars = {
        // Direct cycle
        '--self': 'var(--self)',
        // Indirect 3-node cycle
        '--c1': 'var(--c2)',
        '--c2': 'var(--c3)',
        '--c3': 'var(--c1)',
        // Cycle inside calc()
        '--calc-a': 'calc(var(--calc-b) + 1px)',
        '--calc-b': 'calc(var(--calc-a) + 1px)',
        // Cycle inside another composite expression
        '--border-a': '1px solid var(--border-b)',
        '--border-b': '2px dashed var(--border-a)',
        // Cycle concealed behind fallback
        '--fb-cycle-a': 'var(--fb-cycle-b, 10px)',
        '--fb-cycle-b': 'var(--fb-cycle-a, 20px)',
        // Independent valid graph
        '--base': '12px',
        '--valid-fb': 'var(--missing, #222)',
        '--valid-nested': 'var(--base)',
        '--valid-unresolved': 'var(--absent)',
        '--valid-composite': 'calc(var(--base) + 4px)',
        '--bad-syntax': 'var(--unterminated',
      };
      const snap = JSON.stringify(vars);

      const res = evaluateGlobalCssVariables(vars);
      assert.equal(res.allowed, false);
      for (const name of [
        '--self', '--c1', '--c2', '--c3',
        '--calc-a', '--calc-b',
        '--border-a', '--border-b',
        '--fb-cycle-a', '--fb-cycle-b',
      ]) {
        assert.ok(
          res.violations.some((v) => v.code === 'GLOBAL_CSS_VAR_CYCLE' && v.variable === name),
          `Expected cycle violation for ${name}`
        );
      }

      assert.ok(res.violations.some((v) => v.code === 'GLOBAL_CSS_VAR_MALFORMED' && v.variable === '--bad-syntax'));
      assert.equal(res.variables['--base'].status, 'literal');
      assert.equal(res.variables['--valid-fb'].status, 'fallback');
      assert.equal(res.variables['--valid-nested'].status, 'resolved');
      assert.equal(res.variables['--valid-unresolved'].status, 'unresolved');
      assert.equal(res.variables['--valid-composite'].status, 'composite');
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_FALLBACK' && w.variable === '--valid-fb'));
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_UNRESOLVED' && w.variable === '--valid-unresolved'));
      assert.ok(res.warnings.some((w) => w.code === 'GLOBAL_CSS_VAR_COMPOSITE' && w.variable === '--valid-composite'));

      // Direct resolveCssVariableValue() also catches composite calc() cycle.
      const directCalc = resolveCssVariableValue('calc(var(--calc-a) + 2px)', vars);
      assert.equal(directCalc.status, 'cycle');

      // Inputs remain strictly unmodified.
      assert.equal(JSON.stringify(vars), snap);
    });

    it('Stage 3D.2C.1.2: rejects inherited targetTier/protect/complete, shares protect validation, handles quoted strings, and distinguishes downstream cycles', () => {
      // 1. Single source of truth for protection values (immutable list, shared validator).
      assert.equal(PROTECT_VALUE_LIST, AUTHORITATIVE_PROTECT_VALUE_LIST);
      assert.equal(isValidProtectValue, authoritativeIsValidProtectValue);
      assert.equal(Object.isFrozen(PROTECT_VALUE_LIST), true);
      assert.throws(() => {
        PROTECT_VALUE_LIST.push('custom');
      }, TypeError);
      assert.equal(isValidProtectValue('frame'), true);
      assert.equal(isValidProtectValue('editable'), true);
      assert.equal(isValidProtectValue('sensitive'), true);
      assert.equal(isValidProtectValue('custom'), false);
      assert.equal(isValidProtectValue(null), false);

      // 2. Inherited targetTier: 'decorative' with own protect: null + complete: true MUST be rejected.
      const inheritedTier = Object.create({ targetTier: TARGET_TIERS.DECORATIVE });
      inheritedTier.protect = null;
      inheritedTier.complete = true;
      const rInheritedTier = evaluateMergedTargetAttributes(
        [{ id: 'op-h', op: 'setAttr', attrs: { 'aria-hidden': 'true' } }],
        inheritedTier
      );
      assert.equal(rInheritedTier.allowed, false);
      assert.equal(rInheritedTier.effectiveTier, null);
      assert.ok(rInheritedTier.violations.some((v) => v.code === 'DESTRUCTIVE_ARIA_HIDDEN'));
      assert.equal(rInheritedTier.warnings.some((w) => w.code === 'DECORATIVE_ARIA_HIDDEN'), false);

      // Inherited protect / complete remain untrusted.
      const inheritedProtect = Object.create({ protect: null, complete: true });
      inheritedProtect.targetTier = TARGET_TIERS.DECORATIVE;
      const rInheritedProtect = evaluateMergedTargetAttributes(
        [{ id: 'op-h', op: 'setAttr', attrs: { 'aria-hidden': 'true' } }],
        inheritedProtect
      );
      assert.equal(rInheritedProtect.allowed, false);
      assert.equal(rInheritedProtect.effectiveTier, null);
      assert.equal(rInheritedProtect.metadataStatus, 'unknown');

      // Missing targetTier and own undefined targetTier both yield effectiveTier === null.
      const rMissingTier = evaluateMergedTargetAttributes(
        [{ id: 'op-rm', op: 'removeAttr', attrs: ['aria-label'] }],
        { protect: null, complete: true }
      );
      assert.equal(rMissingTier.allowed, false);
      assert.equal(rMissingTier.effectiveTier, null);
      assert.ok(rMissingTier.violations[0].message.includes('targetTier or own-text evidence'));

      const rUndefinedTier = evaluateMergedTargetAttributes(
        [{ id: 'op-h', op: 'setAttr', attrs: { 'aria-hidden': 'true' } }],
        { targetTier: undefined, protect: null, complete: true }
      );
      assert.equal(rUndefinedTier.allowed, false);
      assert.equal(rUndefinedTier.effectiveTier, null);

      // Null-prototype options with valid own properties remain accepted.
      const nullProtoOpts = Object.create(null);
      nullProtoOpts.targetTier = TARGET_TIERS.DECORATIVE;
      nullProtoOpts.protect = null;
      nullProtoOpts.complete = true;
      const rNullProto = evaluateMergedTargetAttributes(
        [{ id: 'op-h', op: 'setAttr', attrs: { 'aria-hidden': 'true' } }],
        nullProtoOpts
      );
      assert.equal(rNullProto.allowed, true);
      assert.equal(rNullProto.effectiveTier, TARGET_TIERS.DECORATIVE);
      assert.equal(rNullProto.warnings[0].code, 'DECORATIVE_ARIA_HIDDEN');

      // Existing empty aria-label="" does not reject or invent certainty about other naming mechanisms.
      const rExistingEmptyLabel = evaluateMergedTargetAttributes([], {
        targetTier: TARGET_TIERS.INTERACTIVE,
        complete: true,
        protect: null,
        hasOwnText: false,
        existingAttrs: { 'aria-label': '' },
      });
      assert.equal(rExistingEmptyLabel.allowed, true);
      assert.equal(rExistingEmptyLabel.effectiveAttrs['aria-label'], '');

      // 3. Quote-aware CSS var() scanning & downstream cycle precision.
      const quotedVars = {
        '--s1': "'var(--s1)'",
        '--s2': '"var(--s2)"',
        '--fb-paren': 'var(--missing, ")")',
        '--fb-comma': 'var(--missing, "a, b")',
        '--esc-quote': '"it\\"s var(--esc-quote)"',
        '--mixed': '"label" var(--ok)',
        '--ok': '12px',
        '--nested-fb': 'var(--missing, var(--ok))',
        '--rgb-fb': 'var(--missing, rgb(1, 2, 3))',
        '--unterminated': '"oops',
        '--down': 'calc(var(--cyc-a) + 1px)',
        '--cyc-a': 'var(--cyc-b)',
        '--cyc-b': 'var(--cyc-a)',
      };
      const quotedRes = evaluateGlobalCssVariables(quotedVars);
      assert.equal(quotedRes.variables['--s1'].status, 'literal');
      assert.equal(quotedRes.variables['--s2'].status, 'literal');
      assert.equal(quotedRes.variables['--esc-quote'].status, 'literal');
      assert.deepEqual(quotedRes.variables['--s2'].dependencies, []);
      assert.deepEqual(quotedRes.variables['--esc-quote'].dependencies, []);

      assert.equal(quotedRes.variables['--fb-paren'].status, 'fallback');
      assert.equal(quotedRes.variables['--fb-paren'].resolved, '")"');
      assert.equal(quotedRes.variables['--fb-comma'].status, 'fallback');
      assert.equal(quotedRes.variables['--fb-comma'].resolved, '"a, b"');
      assert.equal(quotedRes.variables['--rgb-fb'].status, 'fallback');
      assert.equal(quotedRes.variables['--rgb-fb'].resolved, 'rgb(1, 2, 3)');

      assert.equal(quotedRes.variables['--mixed'].status, 'composite');
      assert.deepEqual(quotedRes.variables['--mixed'].dependencies, ['--ok']);
      assert.equal(quotedRes.variables['--nested-fb'].status, 'unresolved-indirect');

      assert.equal(quotedRes.variables['--unterminated'].status, 'malformed');
      assert.ok(quotedRes.violations.some((v) => v.code === 'GLOBAL_CSS_VAR_MALFORMED' && v.variable === '--unterminated'));

      // Downstream vs direct cycle distinction.
      assert.equal(quotedRes.variables['--down'].status, 'cycle');
      assert.equal(quotedRes.variables['--down'].cycleKind, 'downstream');
      const downViolation = quotedRes.violations.find((v) => v.variable === '--down');
      assert.ok(downViolation);
      assert.equal(downViolation.cycleKind, 'downstream');
      assert.ok(downViolation.message.includes('downstream cyclic reference'));

      assert.equal(quotedRes.variables['--cyc-a'].cycleKind, 'self');
      assert.equal(quotedRes.variables['--cyc-b'].cycleKind, 'self');
    });
  });

  describe('opt-in V3 static composite var() resolver', () => {
    it('preserves V1/V2 opt-out behavior when resolveComposite is omitted or false', () => {
      const vars = { '--w': '1px', '--c': 'rgb(221, 211, 194)', '--z': '0' };
      const border = resolveCssVariableValue('var(--w) solid var(--c)', vars);
      assert.equal(border.status, 'composite');
      assert.equal(border.substituted, false);
      const borderFalse = resolveCssVariableValue('var(--w) solid var(--c)', vars, { resolveComposite: false });
      assert.equal(borderFalse.status, 'composite');
      assert.equal(borderFalse.substituted, false);
      const opacityDefault = resolveCssVariableValue('opacity(var(--z))', vars, { property: 'filter' });
      assert.equal(opacityDefault.status, 'composite');
      assert.equal(opacityDefault.substituted, false);
    });

    it('resolves mixed-case, multiple, and repeated single-hop literal tokens while preserving raw value and exact case', () => {
      const fontVars = { '--FontMain': "'Inter Tight'" };
      const fontRes = resolveCssVariableValue('var(--FontMain), Serif', fontVars, { resolveComposite: true });
      assert.equal(fontRes.status, 'resolved');
      assert.equal(fontRes.compositeResolved, true);
      assert.equal(fontRes.raw, 'var(--FontMain), Serif');
      assert.equal(fontRes.resolved, "'Inter Tight', Serif");
      assert.deepEqual(fontRes.resolvedDependencies, ['--FontMain']);

      const padVars = { '--s': '0.75rem', '--m': '1rem' };
      const multiRes = resolveCssVariableValue('var(--s) var(--m)', padVars, { resolveComposite: true });
      assert.equal(multiRes.status, 'resolved');
      assert.equal(multiRes.resolved, '0.75rem 1rem');
      assert.deepEqual(multiRes.resolvedDependencies, ['--s', '--m']);

      const repeatRes = resolveCssVariableValue('var(--s) var(--s)', padVars, { resolveComposite: true });
      assert.equal(repeatRes.status, 'resolved');
      assert.equal(repeatRes.resolved, '0.75rem 0.75rem');
      assert.deepEqual(repeatRes.resolvedDependencies, ['--s']);

      // Verify evaluateStyleProperty keeps resolution.resolved case-preserved while normalizedValue stays lowercase.
      const evalFont = evaluateStyleProperty('fontFamily', 'var(--FontMain), Serif', {
        cssVariables: fontVars,
        resolveComposite: true,
      });
      assert.equal(evalFont.allowed, true);
      assert.equal(evalFont.resolution.raw, 'var(--FontMain), Serif');
      assert.equal(evalFont.resolution.resolved, "'Inter Tight', Serif");
      assert.equal(evalFont.normalizedValue, "'inter tight', serif");
    });

    it('enforces token boundaries, expansion limits, strings, comments, unrelated functions, and strict escape handling', () => {
      const vars = { '--m': '10px', '--a': '1px', '--c': 'rgb(1, 2, 3)' };

      // Unsafe adjacent token boundaries stay 'composite'.
      assert.equal(resolveCssVariableValue('margin:var(--m)auto', vars, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('var(--a)solid', vars, { resolveComposite: true }).status, 'composite');

      // 17 substitutions exceed MAX_COMPOSITE_VAR_SUBSTITUTIONS (16) -> 'composite'.
      const seventeen = Array.from({ length: 17 }, () => 'var(--a)').join(' ');
      assert.equal(resolveCssVariableValue(seventeen, vars, { resolveComposite: true }).status, 'composite');

      // var() inside quoted strings is ignored as literal text.
      const inQuote = resolveCssVariableValue('"var(--c)"', vars, { resolveComposite: true });
      assert.equal(inQuote.status, 'literal');

      // Unrelated function name is not treated as var().
      const myVar = resolveCssVariableValue('myvar(--c)', vars, { resolveComposite: true });
      assert.equal(myVar.status, 'literal');

      // Comment stripped before resolution; /* inside quotes fails closed conservatively.
      assert.equal(resolveCssVariableValue('1px solid /* var(--missing) */ var(--c)', vars, { resolveComposite: true }).status, 'resolved');
      assert.equal(resolveCssVariableValue('"/* safe */" var(--c)', vars, { resolveComposite: true }).status, 'composite');

      // Corrected CSS hex-escape identifier encodings MUST fail closed as 'composite'.
      assert.equal(resolveCssVariableValue('1px solid \\76\\61\\72(--c)', vars, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid va\\72(--c)', vars, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid \\000076ar(--c)', vars, { resolveComposite: true }).status, 'composite');
      // Backslash + newline inside identifier MUST fail closed (not treated as line continuation).
      assert.equal(resolveCssVariableValue('1px solid va\\\nr(--c)', vars, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid va\\\r\nr(--c)', vars, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid va\\\fr(--c)', vars, { resolveComposite: true }).status, 'composite');
      // Valid hex escape in non-var identifier / quoted string still behaves cleanly.
      assert.equal(resolveCssVariableValue('1px \\73 olid var(--c)', vars, { resolveComposite: true }).status, 'resolved');
      assert.equal(resolveCssVariableValue('"line\\\ncont" var(--c)', vars, { resolveComposite: true }).status, 'resolved');
    });

    it('keeps undefined, nested, fallback-bearing, CSS-wide keyword, calc/math, and invalid grammar cases conservative or failing closed', () => {
      assert.equal(resolveCssVariableValue('1px solid var(--missing)', {}, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid var(--a)', { '--a': 'var(--b)', '--b': '#000' }, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid var(--c, #000)', { '--c': '#fff' }, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid var(--k)', { '--k': 'inherit' }, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('1px solid var(--k)', { '--k': 'REVERT-LAYER' }, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('calc(var(--w) + 2px)', { '--w': '10px' }, { resolveComposite: true }).status, 'composite');
      assert.equal(resolveCssVariableValue('color-mix(in srgb, var(--c) 50%, white)', { '--c': '#fff' }, { resolveComposite: true }).status, 'composite');

      // Direct/indirect cycle still fails closed as 'cycle'.
      assert.equal(resolveCssVariableValue('1px solid var(--a)', { '--a': 'var(--b)', '--b': 'var(--a)' }, { resolveComposite: true }).status, 'cycle');

      // Unsafe token fails closed as 'malformed'.
      assert.equal(resolveCssVariableValue('1px solid var(--bad)', { '--bad': 'expression(alert(1))' }, { resolveComposite: true }).status, 'malformed');

      // Invalid final property/value combination is NOT claimed grammar-valid; resolver performs token verification only.
      const badBorder = evaluateStyleProperty('border', '1px solid var(--len)', {
        cssVariables: { '--len': '3rem' },
        resolveComposite: true,
      });
      assert.equal(badBorder.resolution.status, 'resolved');
      assert.equal(badBorder.resolution.raw, '1px solid var(--len)');
      assert.equal(badBorder.resolution.resolved, '1px solid 3rem');
    });

    it('supports narrow filter: opacity(var(--name)) exception with finite number/percentage checks only', () => {
      // Positive destructive on non-decorative -> ERROR DESTRUCTIVE_FILTER_OPACITY.
      const zero = evaluateStyleProperty('filter', 'opacity(var(--z))', {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
        cssVariables: { '--z': '0' },
        resolveComposite: true,
      });
      assert.equal(zero.allowed, false);
      assert.equal(zero.resolution.status, 'resolved');
      assert.equal(zero.resolution.resolved, 'opacity(0)');
      assert.ok(zero.violations.some((v) => v.code === 'DESTRUCTIVE_FILTER_OPACITY' && v.severity === 'error'));

      // Positive destructive on decorative -> WARNING DESTRUCTIVE_FILTER_OPACITY (not blocking).
      const zeroDec = evaluateStyleProperty('filter', 'opacity(var(--z))', {
        targetTier: TARGET_TIERS.DECORATIVE,
        cssVariables: { '--z': '0%' },
        resolveComposite: true,
      });
      assert.equal(zeroDec.allowed, true);
      assert.ok(zeroDec.warnings.some((w) => w.code === 'DESTRUCTIVE_FILTER_OPACITY' && w.severity === 'warning'));

      // Positive safe percentage -> allowed with 0 warnings.
      const safePct = evaluateStyleProperty('filter', 'opacity(var(--op))', {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
        cssVariables: { '--op': '85%' },
        resolveComposite: true,
      });
      assert.equal(safePct.allowed, true);
      assert.equal(safePct.resolution.status, 'resolved');
      assert.equal(safePct.resolution.resolved, 'opacity(85%)');
      assert.equal(safePct.warnings.length, 0);

      // Negatives: scientific notation, overflowed digits (non-finite), math inside opacity(), wrong property, blur().
      assert.equal(resolveCssVariableValue('opacity(var(--sci))', { '--sci': '1e2' }, { resolveComposite: true, property: 'filter' }).status, 'composite');
      assert.equal(resolveCssVariableValue('opacity(var(--huge))', { '--huge': '9'.repeat(400) }, { resolveComposite: true, property: 'filter' }).status, 'composite');
      assert.equal(resolveCssVariableValue('opacity(calc(var(--a) * 0))', { '--a': '1' }, { resolveComposite: true, property: 'filter' }).status, 'composite');
      assert.equal(resolveCssVariableValue('opacity(var(--z))', { '--z': '0' }, { resolveComposite: true, property: 'background' }).status, 'composite');
      assert.equal(resolveCssVariableValue('blur(var(--b))', { '--b': '20px' }, { resolveComposite: true, property: 'filter' }).status, 'composite');
    });

    it('preserves case-insensitive parseTransformAnalysis() detection with lowercase cmpValue', () => {
      const res = evaluateStyleProperty('transform', 'scaleX(0)', { resolveComposite: true });
      assert.equal(res.allowed, false);
      assert.ok(res.violations.some((v) => v.code === 'DESTRUCTIVE_TRANSFORM_ZERO_SCALE' || v.code === 'ZERO_SCALE_TRANSFORM'));
    });

    it('retains composite on quoted comment delimiters and opacity comment-split tokens while allowing genuine outer comments', () => {
      // Quoted comment delimiters inside referenced custom properties stay 'composite' (never silently stripped).
      assert.equal(
        resolveCssVariableValue('prefix var(--label)', { '--label': '"hello/*world*/"' }, { resolveComposite: true }).status,
        'composite'
      );
      assert.equal(
        resolveCssVariableValue('prefix var(--label)', { '--label': '"hello/**/world"' }, { resolveComposite: true }).status,
        'composite'
      );

      // Genuine unquoted comment in referenced composite token continues to resolve cleanly.
      const realComment = resolveCssVariableValue('var(--border) #000', { '--border': '1px /* comment */ solid' }, { resolveComposite: true });
      assert.equal(realComment.status, 'resolved');
      assert.equal(realComment.resolved, '1px solid #000');

      // Comment splitting numeric tokens inside opacity() MUST stay 'composite' (never fuse 0/*a*/5 into 05).
      assert.equal(
        resolveCssVariableValue('opacity(var(--op))', { '--op': '0/*a*/5' }, { resolveComposite: true, property: 'filter' }).status,
        'composite'
      );

      // Ordinary numeric and percentage opacity values still resolve and enforce DESTRUCTIVE_FILTER_OPACITY.
      const numZero = evaluateStyleProperty('filter', 'opacity(var(--op))', {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
        cssVariables: { '--op': '0.02' },
        resolveComposite: true,
      });
      assert.equal(numZero.allowed, false);
      assert.equal(numZero.resolution.status, 'resolved');
      assert.ok(numZero.violations.some((v) => v.code === 'DESTRUCTIVE_FILTER_OPACITY' && v.severity === 'error'));

      const pctLow = evaluateStyleProperty('filter', 'opacity(var(--op))', {
        targetTier: TARGET_TIERS.CONTENT_BEARING,
        cssVariables: { '--op': '5%' },
        resolveComposite: true,
      });
      assert.equal(pctLow.allowed, false);
      assert.equal(pctLow.resolution.status, 'resolved');
      assert.ok(pctLow.violations.some((v) => v.code === 'DESTRUCTIVE_FILTER_OPACITY' && v.severity === 'error'));
    });
  });
});
