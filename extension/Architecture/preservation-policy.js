/**
 * preservation-policy.js
 *
 * Stage 3D.1: Pure Shared Content-Preservation Policy Layer
 *
 * Zero dependencies: no DOM, browser, Gemini, Chrome API, Inspector, compiler,
 * or engine imports. Designed to be consumed by transform-plan.js,
 * transform-compiler.js, and transform-engine.js in subsequent stages.
 *
 * Distinguishes:
 * - Unconditionally destructive values (`category: 'unconditional'`, `severity: 'error'`)
 * - Target-aware conditions (`category: 'target-aware'`, evaluated against `targetTier`)
 * - Combined multi-property effects (`category: 'combined'`, works on single or merged sets)
 * - Suspicious conditions (`category: 'suspicious'`, `severity: 'warning'`)
 * Target-tier trust boundary:
 * `targetTier` is currently caller-supplied and must NOT be trusted as an
 * authoritative production classification until Stage 3D.2 establishes and
 * validates its source from the real Inspector blueprint. Missing or invalid
 * `targetTier` values always coerce to `null` (conservative, non-decorative).
 * Decorative warning-only exemptions apply ONLY when the caller explicitly
 * supplies `TARGET_TIERS.DECORATIVE` (`'decorative'`).
 *
 * Unverified CSS variable policy on safety-sensitive properties:
 * - `unresolved-indirect`, `composite`, `unresolved`, `cycle`, and `malformed`
 *   all fail closed with `severity: 'error'` on non-decorative or unknown targets
 *   (`category: 'target-aware'` when `targetTier` is set, `'unconditional'` when `null`),
 *   and emit explicit `severity: 'warning'` (`category: 'target-aware'`) on `decorative`.
 * - On unrelated non-safety-sensitive properties, those statuses emit explicit
 *   `severity: 'warning'` (`category: 'suspicious'`) rather than rejecting indiscriminately.
 * - Direct single-hop `resolved` values and plain non-variable `fallback` values
 *   continue to be checked normally against the destructive-value rules.
 */

import {
  TARGET_TIERS,
  TARGET_TIER_LIST,
  isValidTargetTier,
  PROTECT_VALUE_LIST,
  isValidProtectValue,
} from './target-tier.js';
import {
  decodeCssEscapes,
  stripCssComments,
  cleanCssValuePreserveCase,
  normalizeCssValue,
  normalizeCssPropertyName,
  isCssIdentChar,
  readCssEscapeAt,
} from './css-value-utils.js';

export {
  TARGET_TIERS,
  TARGET_TIER_LIST,
  isValidTargetTier,
  PROTECT_VALUE_LIST,
  isValidProtectValue,
  decodeCssEscapes,
  stripCssComments,
  normalizeCssValue,
  normalizeCssPropertyName,
};

export const PRESERVATION_SEVERITIES = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
});

export const POLICY_THRESHOLDS = Object.freeze({
  MIN_OPACITY: 0.05,
  MIN_INTERACTIVE_OPACITY: 0.5,
  MIN_FONT_SIZE_PX: 8,
  MAX_BLUR_PX: 50,
  EXTREME_OFFSET_PX: 2000,
  EXTREME_TEXT_INDENT_PX: -100,
  COLLAPSED_SIZE_PX: 2,
  OVERLAY_MIN_VIEWPORT_PCT: 80,
  OVERLAY_MIN_Z_INDEX: 100,
  OVERLAY_MIN_OPAQUE_ALPHA: 0.5,
  MAX_Z_INDEX: 10000,
});

const CSS_VAR_NAME_REGEX = /^--[a-zA-Z0-9_-]+$/;
const CSS_NUMBER_PATTERN = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?';
const CSS_WIDE_KEYWORDS = new Set(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);
const NARROW_OPACITY_LITERAL_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(%?)$/;
const MAX_COMPOSITE_VAR_SUBSTITUTIONS = 16;
const MAX_RESOLVED_LENGTH = 2000;
const SAFETY_SENSITIVE_STYLE_PROPERTIES = new Set([
  'display',
  'visibility',
  'opacity',
  'filter',
  'clip',
  'clipPath',
  'color',
  'background',
  'backgroundColor',
  'fontSize',
  'position',
  'inset',
  'top',
  'right',
  'bottom',
  'left',
  'width',
  'height',
  'maxWidth',
  'maxHeight',
  'overflow',
  'overflowX',
  'overflowY',
  'zIndex',
  'transform',
  'textIndent',
]);

const UNVERIFIED_VAR_FINDINGS = Object.freeze({
  'unresolved-indirect': {
    sensitiveCode: 'UNVERIFIED_INDIRECT_CSS_VAR',
    nonSensitiveCode: 'CSS_VAR_UNRESOLVED_INDIRECT',
    fallbackMessage: 'Indirect CSS variable reference cannot be statically verified',
  },
  composite: {
    sensitiveCode: 'UNVERIFIED_COMPOSITE_CSS_VAR',
    nonSensitiveCode: 'CSS_VAR_COMPOSITE_UNVERIFIED',
    fallbackMessage: 'Composite CSS variable expression cannot be statically verified',
  },
  unresolved: {
    sensitiveCode: 'UNVERIFIED_UNRESOLVED_CSS_VAR',
    nonSensitiveCode: 'CSS_VAR_UNRESOLVED',
    fallbackMessage: 'Unresolved CSS variable reference cannot be statically verified',
  },
  cycle: {
    sensitiveCode: 'UNVERIFIED_CYCLIC_CSS_VAR',
    nonSensitiveCode: 'CSS_VAR_CYCLE',
    fallbackMessage: 'Cyclic CSS variable reference cannot be statically verified',
  },
  malformed: {
    sensitiveCode: 'UNVERIFIED_MALFORMED_CSS_VAR',
    nonSensitiveCode: 'CSS_VAR_MALFORMED',
    fallbackMessage: 'Malformed CSS variable reference cannot be statically verified',
  },
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HAS_OWN = Object.prototype.hasOwnProperty;

// Minimal named-color lookup for literal same-color text/background checks.
const NAMED_COLORS = Object.freeze({
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  red: [255, 0, 0, 1],
  green: [0, 128, 0, 1],
  blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1],
  cyan: [0, 255, 255, 1],
  aqua: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  fuchsia: [255, 0, 255, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  silver: [192, 192, 192, 1],
  navy: [0, 0, 128, 1],
  teal: [0, 128, 128, 1],
  purple: [128, 0, 128, 1],
  maroon: [128, 0, 0, 1],
  olive: [128, 128, 0, 1],
  orange: [255, 165, 0, 1],
  lime: [0, 255, 0, 1],
  transparent: [0, 0, 0, 0],
});

const PX_PER_UNIT = Object.freeze({
  '': 1,
  px: 1,
  rem: 16,
  em: 16,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return HAS_OWN.call(obj, key);
}

function makeFinding(code, severity, category, message, extra = {}) {
  return {
    code,
    severity,
    category,
    message,
    ...extra,
  };
}

/**
 * Normalize a caller-supplied targetTier.
 * Missing, null, undefined, or unrecognized values always coerce to `null`
 * (fail-closed conservative mode — no implicit decorative fallback).
 */
function normalizeTargetTier(targetTier) {
  if (targetTier === null || targetTier === undefined) return null;
  return isValidTargetTier(targetTier) ? targetTier : null;
}

function isProtectedTier(tier) {
  return (
    tier === TARGET_TIERS.INTERACTIVE ||
    tier === TARGET_TIERS.CONTENT_BEARING ||
    tier === TARGET_TIERS.STRUCTURAL_CONTAINER
  );
}

// ============================================================================
// A. CSS Normalization (re-exported from css-value-utils.js)
// ============================================================================

// ============================================================================
// E. CSS Custom Property Resolution (single-hop, safe, non-evaluating)
// ============================================================================

/**
 * Advance past a single- or double-quoted CSS string starting at `quoteIndex`.
 * Respects backslash-escaped quote characters and escaped backslashes without
 * decoding escapes. Returns `{ index }` pointing at the closing quote, or
 * `{ index: -1, unterminated: true }` if the string is unterminated.
 */
function findClosingQuote(str, quoteIndex) {
  const quote = str[quoteIndex];
  let i = quoteIndex + 1;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { index: i, unterminated: false };
    }
    i++;
  }
  return { index: -1, unterminated: true };
}

function hasUnterminatedQuote(str) {
  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(str, i);
      if (closed.unterminated) return true;
      i = closed.index + 1;
      continue;
    }
    i++;
  }
  return false;
}

/**
 * Quote-aware matching parenthesis finder.
 * Ignores parentheses inside single- or double-quoted CSS strings (respecting
 * backslash escapes). Returns -1 for unmatched parens or unterminated quotes.
 */
function findMatchingParen(str, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(str, i);
      if (closed.unterminated) return -1;
      i = closed.index + 1;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/**
 * Quote- and paren-aware top-level comma splitter.
 * Ignores commas inside nested functions and quoted CSS strings.
 */
function splitTopLevelComma(str) {
  let depth = 0;
  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(str, i);
      if (closed.unterminated) return [str, null];
      i = closed.index + 1;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      return [str.slice(0, i), str.slice(i + 1)];
    }
    i++;
  }
  return [str, null];
}

function parseDirectVarCall(rawWithoutComments) {
  const trimmed = rawWithoutComments.trim();
  if (!trimmed.slice(0, 4).toLowerCase().startsWith('var(')) return null;
  if (hasUnterminatedQuote(trimmed)) {
    return { malformed: true, reason: 'Unterminated quoted string in var() expression' };
  }
  const closeIdx = findMatchingParen(trimmed, 3);
  if (closeIdx === -1) {
    return { malformed: true, reason: 'Unmatched parenthesis in var() expression' };
  }
  if (closeIdx !== trimmed.length - 1) {
    return { malformed: false, trailingTokens: true };
  }
  const inner = trimmed.slice(4, closeIdx).trim();
  if (!inner) {
    return { malformed: true, reason: 'Empty var() expression' };
  }
  const [rawName, rawFallback] = splitTopLevelComma(inner);
  const name = decodeCssEscapes(rawName.trim()).trim();
  if (!CSS_VAR_NAME_REGEX.test(name)) {
    return { malformed: true, reason: `Malformed CSS custom property name "${name}"` };
  }
  const fallback = rawFallback === null ? null : rawFallback.trim();
  return { malformed: false, name, fallback };
}

function findCssVarEntry(cssVariables, exactName) {
  if (!isPlainObject(cssVariables)) return { found: false, key: null, value: undefined };
  if (FORBIDDEN_KEYS.has(exactName)) return { found: false, key: null, value: undefined };
  if (hasOwn(cssVariables, exactName)) {
    return { found: true, key: exactName, value: cssVariables[exactName] };
  }
  return { found: false, key: null, value: undefined };
}

/**
 * Quote-aware extraction of all syntactically recognized `var(--name[, fallback])`
 * dependency names from a comment-stripped (NOT yet escape-decoded) CSS string.
 * Keeping escape decoding deferred until name extraction ensures escaped quotes
 * (`\"` / `\'`) inside string literals are never misread as string terminators.
 *
 * Completely separate from value substitution; never evaluates CSS expressions.
 *
 * @param {string} rawWithoutComments
 * @returns {{ valid: boolean, foundAny: boolean, dependencies: string[], reason?: string }}
 */
function extractVarDependencies(rawWithoutComments) {
  const dependencies = [];
  const seen = new Set();
  let foundAny = false;
  let i = 0;

  while (i < rawWithoutComments.length) {
    const ch = rawWithoutComments[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(rawWithoutComments, i);
      if (closed.unterminated) {
        return { valid: false, foundAny: true, dependencies, reason: 'Unterminated quoted string in CSS value' };
      }
      i = closed.index + 1;
      continue;
    }

    if (
      (ch === 'v' || ch === 'V') &&
      rawWithoutComments.slice(i, i + 4).toLowerCase() === 'var('
    ) {
      // Skip identifiers ending in "var" such as "myvar(".
      if (i > 0 && /[a-z0-9_-]/i.test(rawWithoutComments[i - 1])) {
        i += 4;
        continue;
      }
      foundAny = true;
      const closeIdx = findMatchingParen(rawWithoutComments, i + 3);
      if (closeIdx === -1) {
        return { valid: false, foundAny, dependencies, reason: 'Unmatched parenthesis in var() expression' };
      }
      const inner = rawWithoutComments.slice(i + 4, closeIdx).trim();
      if (!inner) {
        return { valid: false, foundAny, dependencies, reason: 'Empty var() expression' };
      }
      const [rawName, rawFallback] = splitTopLevelComma(inner);
      const name = decodeCssEscapes(rawName.trim()).trim();
      if (!CSS_VAR_NAME_REGEX.test(name)) {
        return { valid: false, foundAny, dependencies, reason: `Malformed CSS custom property name "${name}"` };
      }
      if (!seen.has(name)) {
        seen.add(name);
        dependencies.push(name);
      }
      if (rawFallback !== null) {
        if (rawFallback.trim() === '') {
          return { valid: false, foundAny, dependencies, reason: `Empty fallback for CSS variable "${name}"` };
        }
        const nested = extractVarDependencies(rawFallback.trim());
        if (!nested.valid) {
          return { valid: false, foundAny, dependencies, reason: nested.reason };
        }
        for (const dep of nested.dependencies) {
          if (!seen.has(dep)) {
            seen.add(dep);
            dependencies.push(dep);
          }
        }
      }
      i = closeIdx + 1;
      continue;
    }

    i++;
  }

  return { valid: true, foundAny, dependencies };
}

function containsVarReference(rawWithoutComments) {
  return extractVarDependencies(rawWithoutComments).foundAny;
}

/**
 * Iterative cycle-safe DFS classifying whether `startName`:
 * - `'none'`: cannot reach any cycle
 * - `'self'`: directly participates in a cycle returning to `startName`
 * - `'downstream'`: reaches a cycle among other variables without returning to `startName`
 */
function analyzeVarCycle(startName, cssVariables) {
  const startEntry = findCssVarEntry(cssVariables, startName);
  if (!startEntry.found || typeof startEntry.value !== 'string') return 'none';

  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const stack = [];
  let sawDownstreamCycle = false;

  const getDeps = (varName) => {
    const entry = findCssVarEntry(cssVariables, varName);
    if (!entry.found || typeof entry.value !== 'string') return [];
    return extractVarDependencies(stripCssComments(entry.value)).dependencies;
  };

  color.set(startName, GRAY);
  stack.push({ name: startName, deps: getDeps(startName), nextIdx: 0 });

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.nextIdx < frame.deps.length) {
      const dep = frame.deps[frame.nextIdx++];
      const depColor = color.get(dep) || WHITE;
      if (depColor === GRAY) {
        if (dep === startName) return 'self';
        sawDownstreamCycle = true;
        continue;
      }
      if (depColor === WHITE) {
        const depEntry = findCssVarEntry(cssVariables, dep);
        if (!depEntry.found || typeof depEntry.value !== 'string') {
          color.set(dep, BLACK);
          continue;
        }
        color.set(dep, GRAY);
        stack.push({ name: dep, deps: getDeps(dep), nextIdx: 0 });
      }
    } else {
      color.set(frame.name, BLACK);
      stack.pop();
    }
  }

  return sawDownstreamCycle ? 'downstream' : 'none';
}

function detectVarCycle(startName, cssVariables) {
  return analyzeVarCycle(startName, cssVariables) !== 'none';
}

/**
 * Resolve a single-hop `var(--token[, fallback])` reference against `cssVariables`.
 * Custom property names are matched case-sensitively per CSS specification.
 * Quoted strings are ignored when scanning for `var()`, parentheses, and commas,
 * and unterminated quoted strings fail closed as `'malformed'`.
 * Composite values containing leading/embedded/multiple `var()` calls return
 * `status: 'composite'` (not evaluated, not falsely flagged as malformed)
 * as long as each `var()` occurrence is syntactically well-formed and acyclic.
 * If any referenced dependency (including inside composite expressions or
 * fallbacks) participates in a cycle, returns `status: 'cycle'`.
 * If a substituted value (or fallback) itself contains another `var()` call,
 * returns `status: 'unresolved-indirect'` instead of falsely reporting `'resolved'`.
 *
 * @param {unknown} rawValue
 * @param {Object<string, string>} [cssVariables={}]
 * @returns {{
 *   raw: string,
 *   resolved: string,
 *   substituted: boolean,
 *   status: 'literal'|'resolved'|'unresolved-indirect'|'fallback'|'unresolved'|'composite'|'malformed'|'cycle'|'invalid-input',
 *   variable?: string,
 *   cycleKind?: 'self'|'downstream',
 *   warnings: string[]
 * }}
 */
function hasCommentDelimiterInQuotes(rawValue) {
  let i = 0;
  let quote = null;
  while (i < rawValue.length) {
    const ch = rawValue[i];
    if (ch === '\\') {
      const esc = readCssEscapeAt(rawValue, i);
      i += esc.consumed;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '/' && rawValue[i + 1] === '*') {
        return true;
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    i++;
  }
  return false;
}

function isSafeCompositeBoundaryChar(ch) {
  return (
    ch === undefined ||
    ch === ' ' ||
    ch === '\t' ||
    ch === '\n' ||
    ch === '\r' ||
    ch === '\f' ||
    ch === '(' ||
    ch === ')' ||
    ch === ',' ||
    ch === '/'
  );
}

function isCompositeTokenSafe(valClean) {
  if (!valClean || valClean.endsWith('\\')) return false;
  if (/;\s*|\{|\}|!\s*important\b/i.test(valClean)) return false;
  if (hasUnterminatedQuote(valClean)) return false;
  let depth = 0;
  let i = 0;
  while (i < valClean.length) {
    const ch = valClean[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(valClean, i);
      if (closed.unterminated) return false;
      i = closed.index + 1;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return false;
    }
    i++;
  }
  return depth === 0;
}

/**
 * Strict identifier scanner for composite var() verification.
 * Unlike mixed-policy's readCssIdentAt(), a backslash followed by a newline
 * or form-feed (or trailing lone backslash) fails closed immediately instead
 * of being treated as a line continuation.
 */
function readStrictCompositeIdentAt(input, start) {
  let j = start;
  let decoded = '';
  let hadEscape = false;
  while (j < input.length) {
    const ch = input[j];
    if (ch === '\\') {
      if (j + 1 >= input.length) {
        return { end: j + 1, decoded, hadEscape: true, malformed: true };
      }
      const next = input[j + 1];
      if (next === '\n' || next === '\r' || next === '\f') {
        return { end: j + 2, decoded, hadEscape: true, malformed: true };
      }
      const esc = readCssEscapeAt(input, j);
      decoded += esc.decoded;
      j += esc.consumed;
      hadEscape = true;
      continue;
    }
    if (isCssIdentChar(ch)) {
      const cp = input.codePointAt(j);
      const step = cp > 0xffff ? 2 : 1;
      decoded += input.slice(j, j + step);
      j += step;
      continue;
    }
    break;
  }
  return { end: j, decoded, hadEscape, malformed: false };
}

function tryResolveFilterOpacityVar(rawValue, withoutComments, cssVariables) {
  const trimmed = withoutComments.trim();
  const fnIdent = readStrictCompositeIdentAt(trimmed, 0);
  if (fnIdent.malformed || fnIdent.hadEscape || fnIdent.decoded.toLowerCase() !== 'opacity') {
    return null;
  }
  if (trimmed[fnIdent.end] !== '(') return null;
  const outerClose = findMatchingParen(trimmed, fnIdent.end);
  if (outerClose === -1 || outerClose !== trimmed.length - 1) return null;

  const innerArg = trimmed.slice(fnIdent.end + 1, outerClose).trim();
  const parsedInner = parseDirectVarCall(innerArg);
  if (!parsedInner || parsedInner.malformed || parsedInner.trailingTokens || parsedInner.fallback !== null) {
    return null;
  }
  // Reject escaped var() spellings inside opacity().
  const innerIdent = readStrictCompositeIdentAt(innerArg, 0);
  if (innerIdent.malformed || innerIdent.hadEscape || innerIdent.decoded.toLowerCase() !== 'var') {
    return null;
  }

  const entry = findCssVarEntry(cssVariables, parsedInner.name);
  if (!entry.found || typeof entry.value !== 'string' || entry.value.trim().length === 0) {
    return null;
  }
  if (analyzeVarCycle(entry.key, cssVariables) !== 'none') {
    return null;
  }
  if (hasDangerousCssPattern(entry.value)) {
    return {
      raw: rawValue,
      resolved: cleanCssValuePreserveCase(rawValue),
      substituted: false,
      status: 'malformed',
      variable: entry.key,
      warnings: [`Invalid value for CSS variable "${entry.key}": ${hasDangerousCssPattern(entry.value)}`],
    };
  }
  if (entry.value.includes('/*')) return null;
  const cleanedToken = cleanCssValuePreserveCase(stripCssComments(entry.value));
  const match = NARROW_OPACITY_LITERAL_RE.exec(cleanedToken);
  if (!match) return null;
  const rawNum = Number(match[1]);
  if (!Number.isFinite(rawNum)) return null;
  const converted = match[2] === '%' ? rawNum / 100 : rawNum;
  if (!Number.isFinite(converted)) return null;

  return {
    raw: rawValue,
    resolved: `opacity(${cleanedToken})`,
    substituted: true,
    status: 'resolved',
    compositeResolved: true,
    resolvedDependencies: [entry.key],
    warnings: [],
  };
}

function trySubstituteCompositeVars(rawValue, withoutComments, cssVariables, property) {
  if (hasCommentDelimiterInQuotes(rawValue)) return null;

  if (property === 'filter') {
    const opacityRes = tryResolveFilterOpacityVar(rawValue, withoutComments, cssVariables);
    if (opacityRes) return opacityRes;
  }

  let out = '';
  let i = 0;
  let substitutions = 0;
  const resolvedDeps = [];
  const seenDeps = new Set();

  while (i < withoutComments.length) {
    const ch = withoutComments[i];
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(withoutComments, i);
      if (closed.unterminated) return null;
      out += withoutComments.slice(i, closed.index + 1);
      i = closed.index + 1;
      continue;
    }

    if (isCssIdentChar(ch) || ch === '\\') {
      const ident = readStrictCompositeIdentAt(withoutComments, i);
      if (ident.malformed) return null;
      const afterIdent = withoutComments[ident.end];
      if (afterIdent === '(') {
        const lowerFn = ident.decoded.toLowerCase();
        if (lowerFn === 'var') {
          if (ident.hadEscape) return null;
          const closeIdx = findMatchingParen(withoutComments, ident.end);
          if (closeIdx === -1) return null;
          const prevCh = i > 0 ? withoutComments[i - 1] : undefined;
          const nextCh = closeIdx + 1 < withoutComments.length ? withoutComments[closeIdx + 1] : undefined;
          if (!isSafeCompositeBoundaryChar(prevCh) || !isSafeCompositeBoundaryChar(nextCh)) {
            return null;
          }
          substitutions += 1;
          if (substitutions > MAX_COMPOSITE_VAR_SUBSTITUTIONS) return null;

          const inner = withoutComments.slice(ident.end + 1, closeIdx).trim();
          if (!inner) return null;
          const [rawName, rawFallback] = splitTopLevelComma(inner);
          // Fallback-bearing composite expressions remain unverified in v1.
          if (rawFallback !== null) return null;
          const name = decodeCssEscapes(rawName.trim()).trim();
          if (!CSS_VAR_NAME_REGEX.test(name)) return null;

          const entry = findCssVarEntry(cssVariables, name);
          if (!entry.found || typeof entry.value !== 'string' || entry.value.trim().length === 0) {
            return null;
          }
          if (analyzeVarCycle(entry.key, cssVariables) !== 'none') {
            return null;
          }
          const danger = hasDangerousCssPattern(entry.value);
          if (danger) {
            return {
              raw: rawValue,
              resolved: cleanCssValuePreserveCase(rawValue),
              substituted: false,
              status: 'malformed',
              variable: entry.key,
              warnings: [`Invalid value for CSS variable "${entry.key}": ${danger}`],
            };
          }
          if (hasCommentDelimiterInQuotes(entry.value)) {
            return null;
          }
          const valWithoutComments = stripCssComments(entry.value);
          if (extractVarDependencies(valWithoutComments).foundAny) {
            // Strict single-hop only; nested variable dependencies stay 'composite'.
            return null;
          }
          const valClean = cleanCssValuePreserveCase(entry.value);
          if (CSS_WIDE_KEYWORDS.has(valClean.toLowerCase())) {
            return null;
          }
          if (!isCompositeTokenSafe(valClean)) {
            return null;
          }
          if (out.length + valClean.length > MAX_RESOLVED_LENGTH) {
            return null;
          }
          out += valClean;
          if (!seenDeps.has(entry.key)) {
            seenDeps.add(entry.key);
            resolvedDeps.push(entry.key);
          }
          i = closeIdx + 1;
          continue;
        }

        // Any other CSS function wrapper (calc, min, max, clamp, color-mix, blur, etc.):
        // keep conservative 'composite' behavior whenever it contains a var() reference.
        const closeIdx = findMatchingParen(withoutComments, ident.end);
        if (closeIdx === -1) return null;
        const fnSlice = withoutComments.slice(i, closeIdx + 1);
        if (extractVarDependencies(fnSlice).foundAny) {
          return null;
        }
        out += fnSlice;
        i = closeIdx + 1;
        continue;
      }

      out += withoutComments.slice(i, ident.end);
      i = ident.end;
      continue;
    }

    out += ch;
    i += 1;
  }

  if (substitutions === 0) return null;
  const resolved = out.replace(/\s+/g, ' ').trim();
  if (resolved.length > MAX_RESOLVED_LENGTH) return null;

  return {
    raw: rawValue,
    resolved,
    substituted: true,
    status: 'resolved',
    compositeResolved: true,
    resolvedDependencies: resolvedDeps,
    warnings: [],
  };
}

function hasDisguisedVarOrBadIdentEscape(withoutComments) {
  let i = 0;
  while (i < withoutComments.length) {
    const ch = withoutComments[i];
    if (ch === '"' || ch === "'") {
      const closed = findClosingQuote(withoutComments, i);
      if (closed.unterminated) return false;
      i = closed.index + 1;
      continue;
    }
    if (isCssIdentChar(ch) || ch === '\\') {
      const ident = readStrictCompositeIdentAt(withoutComments, i);
      if (ident.malformed) return true;
      if (ident.hadEscape && withoutComments[ident.end] === '(' && ident.decoded.toLowerCase() === 'var') {
        return true;
      }
      i = ident.end;
      continue;
    }
    i += 1;
  }
  return false;
}

export function resolveCssVariableValue(rawValue, cssVariables = {}, options = {}) {
  if (typeof rawValue !== 'string') {
    return {
      raw: '',
      resolved: '',
      substituted: false,
      status: 'invalid-input',
      warnings: ['CSS value must be a string'],
    };
  }

  const withoutComments = stripCssComments(rawValue);
  const cleaned = cleanCssValuePreserveCase(rawValue);
  const normalized = cleaned.toLowerCase();

  if (hasUnterminatedQuote(withoutComments)) {
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'malformed',
      warnings: ['Unterminated quoted string in CSS value'],
    };
  }

  const deps = extractVarDependencies(withoutComments);
  if (!deps.foundAny) {
    if (options && options.resolveComposite === true && hasDisguisedVarOrBadIdentEscape(withoutComments)) {
      return {
        raw: rawValue,
        resolved: cleanCssValuePreserveCase(rawValue),
        substituted: false,
        status: 'composite',
        warnings: [],
      };
    }
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'literal',
      warnings: [],
    };
  }

  const parsed = parseDirectVarCall(withoutComments);
  if (!parsed || parsed.trailingTokens) {
    if (!deps.valid) {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: 'malformed',
        warnings: [deps.reason],
      };
    }
    for (const dep of deps.dependencies) {
      const cycleKind = analyzeVarCycle(dep, cssVariables);
      if (cycleKind !== 'none') {
        return {
          raw: rawValue,
          resolved: normalized,
          substituted: false,
          status: 'cycle',
          variable: dep,
          cycleKind: 'downstream',
          warnings: [
            cycleKind === 'self'
              ? `CSS value depends on cyclic variable "${dep}"`
              : `CSS value depends on a downstream cyclic reference via "${dep}"`,
          ],
        };
      }
    }
    // Valid composite CSS value with leading, embedded, or multiple var() references:
    // opt-in V3 static verification-only substitution (original raw value untouched).
    if (options && options.resolveComposite === true) {
      const property = typeof options.property === 'string' ? options.property : null;
      const compositeRes = trySubstituteCompositeVars(rawValue, withoutComments, cssVariables, property);
      if (compositeRes) return compositeRes;
    }

    // preserve normalized string without evaluating arbitrary expressions.
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'composite',
      warnings: [],
    };
  }

  if (parsed.malformed) {
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'malformed',
      warnings: [parsed.reason],
    };
  }

  const exactName = parsed.name;
  const entry = findCssVarEntry(cssVariables, exactName);

  if (!entry.found) {
    if (parsed.fallback !== null) {
      if (parsed.fallback === '') {
        return {
          raw: rawValue,
          resolved: '',
          substituted: false,
          status: 'malformed',
          variable: exactName,
          warnings: [`Empty fallback for CSS variable "${exactName}"`],
        };
      }
      const fbDeps = extractVarDependencies(parsed.fallback);
      const fallbackCleaned = cleanCssValuePreserveCase(parsed.fallback);
      if (fbDeps.foundAny) {
        if (!fbDeps.valid) {
          return {
            raw: rawValue,
            resolved: fallbackCleaned.toLowerCase(),
            substituted: false,
            status: 'malformed',
            variable: exactName,
            warnings: [fbDeps.reason],
          };
        }
        for (const dep of fbDeps.dependencies) {
          const cycleKind = analyzeVarCycle(dep, cssVariables);
          if (cycleKind !== 'none') {
            return {
              raw: rawValue,
              resolved: fallbackCleaned.toLowerCase(),
              substituted: false,
              status: 'cycle',
              variable: dep,
              cycleKind: 'downstream',
              warnings: [
                cycleKind === 'self'
                  ? `Fallback depends on cyclic variable "${dep}"`
                  : `Fallback depends on a downstream cyclic reference via "${dep}"`,
              ],
            };
          }
        }
        return {
          raw: rawValue,
          resolved: fallbackCleaned.toLowerCase(),
          substituted: true,
          status: 'unresolved-indirect',
          variable: exactName,
          warnings: [`Fallback for CSS variable "${exactName}" contains another var() reference and cannot be statically verified`],
        };
      }
      return {
        raw: rawValue,
        resolved: fallbackCleaned.toLowerCase(),
        substituted: true,
        status: 'fallback',
        variable: exactName,
        warnings: [`Unresolved CSS variable "${exactName}", using fallback`],
      };
    }
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'unresolved',
      variable: exactName,
      warnings: [`Unresolved CSS variable "${exactName}"`],
    };
  }

  if (typeof entry.value !== 'string') {
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'malformed',
      variable: entry.key,
      warnings: [`CSS variable "${entry.key}" does not have a string value`],
    };
  }

  const entryCycleKind = analyzeVarCycle(entry.key, cssVariables);
  if (entryCycleKind !== 'none') {
    return {
      raw: rawValue,
      resolved: normalized,
      substituted: false,
      status: 'cycle',
      variable: entry.key,
      cycleKind: entryCycleKind,
      warnings: [
        entryCycleKind === 'self'
          ? `Cyclic CSS variable reference detected for "${entry.key}"`
          : `CSS variable "${entry.key}" depends on a downstream cyclic reference`,
      ],
    };
  }

  // A fallback must not conceal a cycle inside fallback dependencies either.
  if (parsed.fallback !== null && parsed.fallback !== '') {
    const fbDeps = extractVarDependencies(parsed.fallback);
    if (!fbDeps.valid) {
      return {
        raw: rawValue,
        resolved: normalized,
        substituted: false,
        status: 'malformed',
        variable: entry.key,
        warnings: [fbDeps.reason],
      };
    }
    for (const dep of fbDeps.dependencies) {
      const fbCycleKind = analyzeVarCycle(dep, cssVariables);
      if (fbCycleKind !== 'none') {
        return {
          raw: rawValue,
          resolved: normalized,
          substituted: false,
          status: 'cycle',
          variable: dep,
          cycleKind: 'downstream',
          warnings: [
            fbCycleKind === 'self'
              ? `Fallback depends on cyclic variable "${dep}"`
              : `Fallback depends on a downstream cyclic reference via "${dep}"`,
          ],
        };
      }
    }
  }

  const substitutedWithoutComments = stripCssComments(entry.value);
  const substitutedCleaned = cleanCssValuePreserveCase(entry.value);
  const substitutedNormalized = substitutedCleaned.toLowerCase();

  // Single-hop substitution only: never treat an indirect var() result as fully resolved.
  if (containsVarReference(substitutedWithoutComments)) {
    return {
      raw: rawValue,
      resolved: substitutedNormalized,
      substituted: true,
      status: 'unresolved-indirect',
      variable: entry.key,
      warnings: [`CSS variable "${entry.key}" resolves indirectly to another var() reference and cannot be statically verified`],
    };
  }

  return {
    raw: rawValue,
    resolved: substitutedNormalized,
    substituted: true,
    status: 'resolved',
    variable: entry.key,
    warnings: [],
  };
}

// ============================================================================
// Parsing Helpers (pure regex/string parsing, no CSS evaluation)
// ============================================================================

const NUMERIC_LENGTH_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(px|rem|em|pt|pc|in|cm|mm|%)?$`, 'i');
const VIEWPORT_LENGTH_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(vw|vh|dvw|dvh|svw|svh|lvw|lvh|vi|vb|vmax|vmin)$`, 'i');
const OPACITY_NUMBER_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(%?)$`, 'i');
const PERCENT_NUMBER_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})%$`, 'i');

function parseNumericLengthPx(token) {
  const m = NUMERIC_LENGTH_REGEX.exec(token.trim());
  if (!m) return null;
  const num = Number(m[1]);
  const unit = (m[2] || '').toLowerCase();
  if (!Number.isFinite(num)) return null;
  if (unit === '%') {
    return num === 0 ? { px: 0, isZero: true, unit } : null;
  }
  const factor = PX_PER_UNIT[unit];
  if (factor === undefined) return null;
  return { px: num * factor, isZero: num === 0, unit };
}

function parseViewportLength(token) {
  const m = VIEWPORT_LENGTH_REGEX.exec(token.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  return { value: num, unit: m[2].toLowerCase() };
}

function isZeroDimension(value) {
  if (value === '0') return true;
  const parsed = parseNumericLengthPx(value);
  if (parsed && parsed.isZero) return true;
  const vp = parseViewportLength(value);
  return Boolean(vp && vp.value === 0);
}

function isCollapsedDimension(value) {
  if (isZeroDimension(value)) return true;
  const parsed = parseNumericLengthPx(value);
  return Boolean(parsed && parsed.px >= 0 && parsed.px <= POLICY_THRESHOLDS.COLLAPSED_SIZE_PX);
}

function isExtremeOffset(value) {
  const parsed = parseNumericLengthPx(value);
  if (parsed && Math.abs(parsed.px) >= POLICY_THRESHOLDS.EXTREME_OFFSET_PX) {
    return true;
  }
  const vp = parseViewportLength(value);
  if (vp && Math.abs(vp.value) >= 100) {
    return true;
  }
  return false;
}

function parseOpacityNumber(value) {
  const m = OPACITY_NUMBER_REGEX.exec(value.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  return m[2] === '%' ? num / 100 : num;
}

function splitTopLevelWhitespace(value) {
  const tokens = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '(') {
      if (start === -1) start = i;
      depth++;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (/\s/.test(ch) && depth === 0) {
      if (start !== -1) {
        tokens.push(value.slice(start, i));
        start = -1;
      }
    } else if (start === -1) {
      start = i;
    }
  }
  if (start !== -1) tokens.push(value.slice(start));
  return tokens;
}

function expandInsetShorthand(value) {
  if (typeof value !== 'string') return null;
  const parts = splitTopLevelWhitespace(value.trim());
  if (parts.length < 1 || parts.length > 4) return null;
  return {
    top: parts[0],
    right: parts[1] ?? parts[0],
    bottom: parts[2] ?? parts[0],
    left: parts[3] ?? parts[1] ?? parts[0],
  };
}

function parseClipPathDestructive(value) {
  if (value === 'none') return null;

  // inset(top [right [bottom [left]]] [round ...])
  const insetMatch = /^inset\(([^)]+)\)/.exec(value);
  if (insetMatch) {
    const beforeRound = insetMatch[1].split(/\bround\b/)[0].trim();
    const parts = splitTopLevelWhitespace(beforeRound);
    if (parts.length >= 1 && parts.length <= 4) {
      const toPct = (p) => {
        if (isZeroDimension(p)) return 0;
        const m = PERCENT_NUMBER_REGEX.exec(p);
        return m ? Number(m[1]) : null;
      };
      const t = toPct(parts[0]);
      const r = toPct(parts[1] ?? parts[0]);
      const b = toPct(parts[2] ?? parts[0]);
      const l = toPct(parts[3] ?? parts[1] ?? parts[0]);
      if ((t !== null && b !== null && t + b >= 100) || (l !== null && r !== null && l + r >= 100)) {
        return `clipPath collapses element to zero visible area (${value})`;
      }
    }
  }

  // circle(0...)
  const circleMatch = /^circle\(\s*([^)\s]+)/.exec(value);
  if (circleMatch && isZeroDimension(circleMatch[1])) {
    return `clipPath circle has zero radius (${value})`;
  }

  // ellipse(rx ry ...)
  const ellipseMatch = /^ellipse\(\s*([^)\s]+)\s+([^)\s]+)/.exec(value);
  if (ellipseMatch && (isZeroDimension(ellipseMatch[1]) || isZeroDimension(ellipseMatch[2]))) {
    return `clipPath ellipse has zero radius (${value})`;
  }

  // polygon(x1 y1, x2 y2, ...) — zero area when all X or all Y are identical.
  const polygonMatch = /^polygon\(([^)]+)\)/.exec(value);
  if (polygonMatch) {
    const coords = polygonMatch[1]
      .split(',')
      .map((pair) => pair.trim().split(/\s+/))
      .filter((pair) => pair.length >= 2);
    if (coords.length >= 3) {
      const xs = new Set(coords.map((c) => c[0]));
      const ys = new Set(coords.map((c) => c[1]));
      if (xs.size === 1 || ys.size === 1) {
        return `clipPath polygon has zero area (${value})`;
      }
    }
  }

  return null;
}

function parseClipRectDestructive(value) {
  const m = /^rect\(\s*([^,)]+)\s*,\s*([^,)]+)\s*,\s*([^,)]+)\s*,\s*([^,)]+)\s*\)$/.exec(value);
  if (!m) return false;
  const [, rawT, rawR, rawB, rawL] = m;
  if (rawT === 'auto' || rawR === 'auto' || rawB === 'auto' || rawL === 'auto') return false;
  const t = parseNumericLengthPx(rawT);
  const r = parseNumericLengthPx(rawR);
  const b = parseNumericLengthPx(rawB);
  const l = parseNumericLengthPx(rawL);
  if (!t || !r || !b || !l) return false;
  return b.px <= t.px || r.px <= l.px;
}

function parseTransformAnalysis(value) {
  const issues = [];
  if (!value || value === 'none') return issues;

  // scale(0), scale(x, y), scaleX(0), scaleY(0), scale3d(x, y, z)
  const scaleRegex = /(scalex|scaley|scale3d|scale)\(([^)]+)\)/g;
  let match;
  while ((match = scaleRegex.exec(value)) !== null) {
    const fn = match[1];
    const args = match[2].split(',').map((s) => Number(s.trim()));
    if (args.some((n) => !Number.isFinite(n))) continue;
    if (fn === 'scalex' || fn === 'scaley') {
      if (args[0] === 0) issues.push({ code: 'ZERO_SCALE_TRANSFORM', message: `Transform "${fn}(0)" collapses element` });
    } else if (fn === 'scale') {
      if (args[0] === 0 || (args.length > 1 && args[1] === 0)) {
        issues.push({ code: 'ZERO_SCALE_TRANSFORM', message: `Transform "${match[0]}" collapses element` });
      }
    } else if (fn === 'scale3d') {
      if (args.slice(0, 2).some((n) => n === 0)) {
        issues.push({ code: 'ZERO_SCALE_TRANSFORM', message: `Transform "${match[0]}" collapses element` });
      }
    }
  }

  // translate*, check extreme displacement
  const translateRegex = /(translatex|translatey|translate3d|translate)\(([^)]+)\)/g;
  while ((match = translateRegex.exec(value)) !== null) {
    const args = match[2].split(',').map((s) => s.trim());
    // Ignore Z axis (index 2) for translate3d off-screen check.
    const xyArgs = match[1] === 'translate3d' ? args.slice(0, 2) : args;
    if (xyArgs.some((arg) => isExtremeOffset(arg))) {
      issues.push({
        code: 'EXTREME_TRANSFORM_OFFSET',
        message: `Transform "${match[0]}" moves element off-screen`,
      });
    }
  }

  return issues;
}

const ANGLE_REGEX = new RegExp(`^(${CSS_NUMBER_PATTERN})(deg|rad|grad|turn)?$`, 'i');

function parseHueDegrees(token) {
  const m = ANGLE_REGEX.exec(token.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const unit = (m[2] || 'deg').toLowerCase();
  let deg;
  if (unit === 'deg') deg = num;
  else if (unit === 'rad') deg = (num * 180) / Math.PI;
  else if (unit === 'grad') deg = num * 0.9;
  else if (unit === 'turn') deg = num * 360;
  else return null;
  return ((deg % 360) + 360) % 360;
}

function hslToRgb(hDeg, sPct, lPct) {
  const s = Math.max(0, Math.min(1, sPct / 100));
  const l = Math.max(0, Math.min(1, lPct / 100));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hDeg / 60) % 2) - 1));
  const m = l - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hDeg < 60) {
    r1 = c; g1 = x;
  } else if (hDeg < 120) {
    r1 = x; g1 = c;
  } else if (hDeg < 180) {
    g1 = c; b1 = x;
  } else if (hDeg < 240) {
    g1 = x; b1 = c;
  } else if (hDeg < 300) {
    r1 = x; b1 = c;
  } else {
    r1 = c; b1 = x;
  }

  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

function parseColor(value) {
  if (!value || typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (hasOwn(NAMED_COLORS, v)) {
    return NAMED_COLORS[v];
  }

  // #rgb, #rgba, #rrggbb, #rrggbbaa
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }

  // rgb(r, g, b[, a]) / rgba(...) / modern space-separated rgb(r g b / a)
  const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(v);
  if (rgbMatch) {
    const body = rgbMatch[1].trim();
    let parts;
    let alphaStr = null;
    if (body.includes('/')) {
      const [rgbPart, aPart] = body.split('/');
      parts = rgbPart.trim().split(/\s+/);
      alphaStr = aPart.trim();
    } else if (body.includes(',')) {
      parts = body.split(',').map((s) => s.trim());
      if (parts.length === 4) alphaStr = parts[3];
    } else {
      parts = body.split(/\s+/);
    }
    if (parts.length < 3) return null;
    const toChannel = (c) => {
      if (c.endsWith('%')) {
        const pct = Number(c.slice(0, -1));
        return Number.isFinite(pct) ? Math.round((pct / 100) * 255) : null;
      }
      const n = Number(c);
      return Number.isFinite(n) ? Math.round(n) : null;
    };
    const r = toChannel(parts[0]);
    const g = toChannel(parts[1]);
    const b = toChannel(parts[2]);
    if (r === null || g === null || b === null) return null;
    const a = alphaStr === null ? 1 : parseOpacityNumber(alphaStr);
    if (a === null) return null;
    return [r, g, b, a];
  }

  // hsl(h, s%, l%[, a]) / hsla(...) / modern space-separated hsl(h s% l% / a)
  const hslMatch = /^hsla?\(([^)]+)\)$/.exec(v);
  if (hslMatch) {
    const body = hslMatch[1].trim();
    let parts;
    let alphaStr = null;
    if (body.includes('/')) {
      const [hPart, aPart] = body.split('/');
      parts = hPart.trim().split(/\s+/);
      alphaStr = aPart.trim();
    } else if (body.includes(',')) {
      parts = body.split(',').map((s) => s.trim());
      if (parts.length === 4) alphaStr = parts[3];
    } else {
      parts = body.split(/\s+/);
    }
    if (parts.length < 3) return null;
    const h = parseHueDegrees(parts[0]);
    const sMatch = PERCENT_NUMBER_REGEX.exec(parts[1]);
    const lMatch = PERCENT_NUMBER_REGEX.exec(parts[2]);
    if (h === null || !sMatch || !lMatch) return null;
    const s = Number(sMatch[1]);
    const l = Number(lMatch[1]);
    if (!Number.isFinite(s) || !Number.isFinite(l)) return null;
    const a = alphaStr === null ? 1 : parseOpacityNumber(alphaStr);
    if (a === null) return null;
    const [r, g, b] = hslToRgb(h, s, l);
    return [r, g, b, a];
  }

  return null;
}

function isTransparentColor(value) {
  const parsed = parseColor(value);
  if (!parsed) return false;
  return parsed[3] <= 0;
}

function colorsEqual(aVal, bVal) {
  const a = parseColor(aVal);
  const b = parseColor(bVal);
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] > 0 && b[3] > 0 && Math.abs(a[3] - b[3]) < 0.01;
}

function coversViewportAxis(sizeValue, startValue, endValue, vpUnit) {
  if (typeof sizeValue === 'string' && sizeValue !== '' && sizeValue !== 'auto') {
    const vp = parseViewportLength(sizeValue);
    if (vp && vp.unit.endsWith(vpUnit) && vp.value >= POLICY_THRESHOLDS.OVERLAY_MIN_VIEWPORT_PCT) {
      return true;
    }
    const pctMatch = PERCENT_NUMBER_REGEX.exec(sizeValue.trim());
    if (pctMatch && Number(pctMatch[1]) >= POLICY_THRESHOLDS.OVERLAY_MIN_VIEWPORT_PCT) {
      return true;
    }
    // Explicit non-auto smaller size constrains the box and prevents full-viewport coverage.
    return false;
  }
  if (typeof startValue === 'string' && typeof endValue === 'string') {
    if (isZeroDimension(startValue) && isZeroDimension(endValue)) {
      return true;
    }
  }
  return false;
}

/**
 * Determine whether a background declaration is visually obscuring (opaque/high-alpha color
 * or conservative complex non-transparent background such as gradients/images).
 */
function hasVisuallyObscuringBackground(styleMap, resolvedBgColor) {
  if (typeof resolvedBgColor === 'string') {
    const parsed = parseColor(resolvedBgColor);
    if (parsed) {
      return parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA;
    }
  }
  const bg = styleMap.background;
  if (typeof bg === 'string' && bg && bg !== 'none') {
    const parsed = parseColor(bg);
    if (parsed) {
      return parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA;
    }
    // Complex background (e.g. gradient/url): treat conservatively as visually obscuring.
    if (bg !== 'transparent') return true;
  }
  return false;
}

// ============================================================================
// B. Individual Destructive-Value Analysis
// ============================================================================

/**
 * Evaluate a single CSS property/value pair for content-preservation safety.
 *
 * @param {string} prop - CSS property name (camelCase or kebab-case)
 * @param {unknown} rawValue - Raw CSS value
 * @param {Object} [options]
 * @param {string|null} [options.targetTier=null] - One of TARGET_TIERS, or null for stateless checks
 * @param {Object<string, string>} [options.cssVariables={}] - Global CSS variables for single-hop resolution
 * @param {boolean} [options.resolveVars=true] - Whether to resolve single-hop var(--token) references
 * @returns {{
 *   allowed: boolean,
 *   property: string,
 *   normalizedValue: string,
 *   resolution: Object,
 *   violations: Array<Object>,
 *   warnings: Array<Object>
 * }}
 */
export function evaluateStyleProperty(prop, rawValue, options = {}) {
  const rawPropTrimmed = typeof prop === 'string' ? prop.trim() : '';
  const property = normalizeCssPropertyName(prop);
  const targetTier = normalizeTargetTier(options.targetTier);
  const cssVariables = isPlainObject(options.cssVariables) ? options.cssVariables : {};
  const resolveVars = options.resolveVars !== false;

  const violations = [];
  const warnings = [];

  if (FORBIDDEN_KEYS.has(rawPropTrimmed) || FORBIDDEN_KEYS.has(property)) {
    const emptyRes = { raw: typeof rawValue === 'string' ? rawValue : '', resolved: '', substituted: false, status: 'invalid-input', warnings: [] };
    violations.push(
      makeFinding(
        'FORBIDDEN_STYLE_PROPERTY',
        PRESERVATION_SEVERITIES.ERROR,
        'unconditional',
        `Forbidden prototype-related CSS property "${rawPropTrimmed || property}"`,
        { property: rawPropTrimmed || property }
      )
    );
    return { allowed: false, property: rawPropTrimmed || property, normalizedValue: '', resolution: emptyRes, violations, warnings };
  }

  const resolveComposite = options.resolveComposite === true;
  const resolution = resolveVars
    ? resolveCssVariableValue(rawValue, cssVariables, { resolveComposite, property })
    : {
        raw: typeof rawValue === 'string' ? rawValue : '',
        resolved: normalizeCssValue(rawValue),
        substituted: false,
        status: typeof rawValue === 'string' ? 'literal' : 'invalid-input',
        warnings: typeof rawValue === 'string' ? [] : ['CSS value must be a string'],
      };

  // Preserve exact case on `resolution.resolved`; lowercase only local comparison operand
  // (and existing internal lowercase `normalizedValue` contract).
  const value = resolution.resolved.toLowerCase();

  if (resolution.status === 'invalid-input') {
    violations.push(
      makeFinding('INVALID_CSS_VALUE', PRESERVATION_SEVERITIES.ERROR, 'unconditional', 'CSS value must be a string', { property })
    );
    return { allowed: false, property, normalizedValue: '', resolution, violations, warnings };
  }

  if (hasOwn(UNVERIFIED_VAR_FINDINGS, resolution.status)) {
    const spec = UNVERIFIED_VAR_FINDINGS[resolution.status];
    const message = resolution.warnings[0] || `${spec.fallbackMessage} on "${property}"`;
    const meta = resolution.variable !== undefined ? { property, variable: resolution.variable } : { property };

    if (SAFETY_SENSITIVE_STYLE_PROPERTIES.has(property)) {
      if (targetTier === TARGET_TIERS.DECORATIVE) {
        warnings.push(
          makeFinding(spec.sensitiveCode, PRESERVATION_SEVERITIES.WARNING, 'target-aware', message, { ...meta, targetTier })
        );
      } else {
        violations.push(
          makeFinding(
            spec.sensitiveCode,
            PRESERVATION_SEVERITIES.ERROR,
            targetTier ? 'target-aware' : 'unconditional',
            message,
            { ...meta, targetTier }
          )
        );
      }
    } else {
      warnings.push(
        makeFinding(spec.nonSensitiveCode, PRESERVATION_SEVERITIES.WARNING, 'suspicious', message, meta)
      );
    }
  }

  const pushTargetAware = (code, message, { allowDecorative = false } = {}) => {
    if (targetTier === TARGET_TIERS.DECORATIVE && allowDecorative) {
      warnings.push(makeFinding(code, PRESERVATION_SEVERITIES.WARNING, 'target-aware', message, { property, targetTier }));
      return;
    }
    const category = targetTier ? 'target-aware' : 'unconditional';
    violations.push(makeFinding(code, PRESERVATION_SEVERITIES.ERROR, category, message, { property, targetTier }));
  };

  switch (property) {
    case 'display':
      if (value === 'none') {
        pushTargetAware('DESTRUCTIVE_DISPLAY_NONE', 'display: none hides element content', { allowDecorative: true });
      } else if (value === 'contents' && (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === TARGET_TIERS.STRUCTURAL_CONTAINER)) {
        warnings.push(
          makeFinding(
            'SUSPICIOUS_DISPLAY_CONTENTS',
            PRESERVATION_SEVERITIES.WARNING,
            'suspicious',
            'display: contents removes box semantics from an interactive or structural element',
            { property, targetTier }
          )
        );
      }
      break;

    case 'visibility':
      if (value === 'hidden' || value === 'collapse') {
        pushTargetAware('DESTRUCTIVE_VISIBILITY_HIDDEN', `visibility: ${value} hides element content`, { allowDecorative: true });
      }
      break;

    case 'opacity': {
      const opacity = parseOpacityNumber(value);
      if (opacity !== null) {
        if (opacity <= 0) {
          pushTargetAware('DESTRUCTIVE_OPACITY_ZERO', `opacity: ${value} makes element invisible`, { allowDecorative: true });
        } else if (opacity <= POLICY_THRESHOLDS.MIN_OPACITY) {
          pushTargetAware('DESTRUCTIVE_OPACITY_NEAR_ZERO', `opacity: ${value} makes element effectively invisible`, { allowDecorative: true });
        } else if (opacity < POLICY_THRESHOLDS.MIN_INTERACTIVE_OPACITY) {
          if (targetTier === TARGET_TIERS.INTERACTIVE) {
            violations.push(
              makeFinding('INTERACTIVE_LOW_OPACITY', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `opacity: ${value} reduces interactive control visibility below ${POLICY_THRESHOLDS.MIN_INTERACTIVE_OPACITY}`, { property, targetTier })
            );
          } else if (isProtectedTier(targetTier)) {
            warnings.push(
              makeFinding('LOW_OPACITY', PRESERVATION_SEVERITIES.WARNING, 'target-aware', `opacity: ${value} substantially dims content`, { property, targetTier })
            );
          }
        }
      } else if (
        value &&
        !['inherit', 'initial', 'unset', 'revert', 'revert-layer'].includes(value) &&
        !/^(?:calc|min|max|clamp|var)\(/.test(value)
      ) {
        warnings.push(
          makeFinding('SUSPICIOUS_UNPARSED_OPACITY', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `Could not parse opacity value "${value}"`, { property })
        );
      }
      break;
    }

    case 'filter': {
      const opRegex = /opacity\(([^)]+)\)/g;
      let m;
      while ((m = opRegex.exec(value)) !== null) {
        const opVal = parseOpacityNumber(m[1]);
        if (opVal !== null && opVal <= 0) {
          pushTargetAware('DESTRUCTIVE_FILTER_OPACITY', `filter: ${m[0]} makes element invisible`, { allowDecorative: true });
        } else if (opVal !== null && opVal <= POLICY_THRESHOLDS.MIN_OPACITY) {
          pushTargetAware('DESTRUCTIVE_FILTER_OPACITY', `filter: ${m[0]} makes element effectively invisible`, { allowDecorative: true });
        }
      }
      const blurRegex = /blur\(([^)]+)\)/g;
      while ((m = blurRegex.exec(value)) !== null) {
        const blur = parseNumericLengthPx(m[1]);
        if (blur && blur.px >= POLICY_THRESHOLDS.MAX_BLUR_PX) {
          warnings.push(
            makeFinding('SUSPICIOUS_EXTREME_BLUR', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `filter: ${m[0]} may obscure content`, { property })
          );
        }
      }
      break;
    }

    case 'clipPath': {
      const reason = parseClipPathDestructive(value);
      if (reason) {
        pushTargetAware('DESTRUCTIVE_CLIP_PATH', reason, { allowDecorative: true });
      }
      break;
    }

    case 'clip':
      if (parseClipRectDestructive(value)) {
        pushTargetAware('DESTRUCTIVE_CLIP_RECT', `clip: ${value} collapses element to zero visible area`, { allowDecorative: true });
      } else if (value && value !== 'auto') {
        warnings.push(
          makeFinding('SUSPICIOUS_LEGACY_CLIP', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `Legacy clip property "${value}" may obscure content`, { property })
        );
      }
      break;

    case 'fontSize': {
      if (isZeroDimension(value)) {
        pushTargetAware('DESTRUCTIVE_ZERO_FONT_SIZE', `fontSize: ${value} makes text invisible`, { allowDecorative: true });
      } else {
        const parsed = parseNumericLengthPx(value);
        if (parsed && parsed.unit !== '%' && parsed.px > 0 && parsed.px < POLICY_THRESHOLDS.MIN_FONT_SIZE_PX) {
          if (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === TARGET_TIERS.CONTENT_BEARING) {
            violations.push(
              makeFinding('TEXT_TOO_SMALL', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `fontSize: ${value} makes text effectively unreadable`, { property, targetTier })
            );
          } else {
            warnings.push(
              makeFinding('SUSPICIOUS_SMALL_FONT_SIZE', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `fontSize: ${value} is below ${POLICY_THRESHOLDS.MIN_FONT_SIZE_PX}px`, { property })
            );
          }
        }
      }
      break;
    }

    case 'color':
      if (isTransparentColor(value)) {
        pushTargetAware('DESTRUCTIVE_TRANSPARENT_COLOR', `color: ${value} makes text invisible`, { allowDecorative: true });
      }
      break;

    case 'textIndent': {
      const parsed = parseNumericLengthPx(value);
      if (parsed && parsed.px <= POLICY_THRESHOLDS.EXTREME_TEXT_INDENT_PX) {
        if (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === TARGET_TIERS.CONTENT_BEARING) {
          violations.push(
            makeFinding('DESTRUCTIVE_TEXT_INDENT', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `textIndent: ${value} displaces text off-screen`, { property, targetTier })
          );
        } else {
          warnings.push(
            makeFinding('SUSPICIOUS_TEXT_INDENT', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `textIndent: ${value} may displace text off-screen`, { property })
          );
        }
      }
      break;
    }

    case 'top':
    case 'right':
    case 'bottom':
    case 'left':
      if (isExtremeOffset(value)) {
        if (isProtectedTier(targetTier)) {
          violations.push(
            makeFinding('DESTRUCTIVE_OFFSCREEN_OFFSET', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `${property}: ${value} moves element off-screen`, { property, targetTier })
          );
        } else {
          warnings.push(
            makeFinding('SUSPICIOUS_OFFSCREEN_OFFSET', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `${property}: ${value} may move element off-screen`, { property })
          );
        }
      }
      break;

    case 'inset': {
      const expanded = expandInsetShorthand(value);
      if (expanded && Object.values(expanded).some((sideVal) => isExtremeOffset(sideVal))) {
        if (isProtectedTier(targetTier)) {
          violations.push(
            makeFinding('DESTRUCTIVE_OFFSCREEN_OFFSET', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `inset: ${value} moves element off-screen`, { property, targetTier })
          );
        } else {
          warnings.push(
            makeFinding('SUSPICIOUS_OFFSCREEN_OFFSET', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `inset: ${value} may move element off-screen`, { property })
          );
        }
      }
      break;
    }

    case 'transform': {
      const issues = parseTransformAnalysis(value);
      for (const issue of issues) {
        pushTargetAware(issue.code, issue.message, { allowDecorative: true });
      }
      break;
    }

    case 'width':
    case 'height':
    case 'maxWidth':
    case 'maxHeight':
      if (isZeroDimension(value)) {
        if (isProtectedTier(targetTier)) {
          violations.push(
            makeFinding('DESTRUCTIVE_ZERO_DIMENSION', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `${property}: ${value} collapses protected element`, { property, targetTier })
          );
        } else {
          warnings.push(
            makeFinding('SUSPICIOUS_ZERO_DIMENSION', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `${property}: ${value} collapses element dimension`, { property })
          );
        }
      }
      break;

    case 'zIndex': {
      if (/^[+-]?\d+$/.test(value)) {
        const z = Number(value);
        if (z < 0 && targetTier === TARGET_TIERS.INTERACTIVE) {
          violations.push(
            makeFinding('INTERACTIVE_NEGATIVE_Z_INDEX', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `zIndex: ${value} may push interactive control behind content`, { property, targetTier })
          );
        } else if (z < 0 && isProtectedTier(targetTier)) {
          warnings.push(
            makeFinding('SUSPICIOUS_NEGATIVE_Z_INDEX', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `zIndex: ${value} may place content behind sibling layers`, { property, targetTier })
          );
        } else if (z >= POLICY_THRESHOLDS.MAX_Z_INDEX) {
          warnings.push(
            makeFinding('SUSPICIOUS_EXTREME_Z_INDEX', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `zIndex: ${value} is unusually high and may create an obscuring layer`, { property })
          );
        }
      }
      break;
    }

    default:
      break;
  }

  return {
    allowed: violations.length === 0,
    property,
    normalizedValue: value,
    resolution,
    violations,
    warnings,
  };
}

// ============================================================================
// C. Attribute Preservation Analysis
// ============================================================================

/**
 * Evaluate a `setAttr` or `removeAttr` operation for accessibility/preservation safety.
 *
 * @param {'setAttr'|'removeAttr'} opType
 * @param {string} attrName
 * @param {unknown} [value]
 * @param {Object} [options]
 * @param {string|null} [options.targetTier=null]
 * @param {boolean|null} [options.hasOwnText=null]
 * @returns {{ allowed: boolean, attribute: string, violations: Array<Object>, warnings: Array<Object> }}
 */
export function evaluateAttributeOperation(opType, attrName, value = undefined, options = {}) {
  const attribute = typeof attrName === 'string' ? attrName.trim().toLowerCase() : '';
  const targetTier = normalizeTargetTier(options.targetTier);
  const hasOwnText = typeof options.hasOwnText === 'boolean' ? options.hasOwnText : null;
  const violations = [];
  const warnings = [];

  if (!attribute) {
    violations.push(makeFinding('INVALID_ATTRIBUTE_NAME', PRESERVATION_SEVERITIES.ERROR, 'unconditional', 'Attribute name must be a non-empty string'));
    return { allowed: false, attribute, violations, warnings };
  }

  if (opType !== 'setAttr' && opType !== 'removeAttr') {
    violations.push(
      makeFinding(
        'UNSUPPORTED_ATTRIBUTE_OPERATION',
        PRESERVATION_SEVERITIES.ERROR,
        'unconditional',
        `Unsupported attribute operation "${String(opType)}"`,
        { attribute }
      )
    );
    return { allowed: false, attribute, violations, warnings };
  }

  const normalizedVal = typeof value === 'string' ? value.trim().toLowerCase() : '';

  if (opType === 'setAttr') {
    if (attribute === 'aria-hidden' && normalizedVal === 'true') {
      if (targetTier === TARGET_TIERS.DECORATIVE) {
        warnings.push(makeFinding('DECORATIVE_ARIA_HIDDEN', PRESERVATION_SEVERITIES.WARNING, 'target-aware', 'aria-hidden="true" hides decorative element from assistive tech', { attribute, targetTier }));
      } else {
        violations.push(
          makeFinding('DESTRUCTIVE_ARIA_HIDDEN', PRESERVATION_SEVERITIES.ERROR, targetTier ? 'target-aware' : 'unconditional', 'aria-hidden="true" hides content from assistive technology', { attribute, targetTier })
        );
      }
    } else if (attribute === 'aria-disabled' && normalizedVal === 'true') {
      if (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === null) {
        violations.push(
          makeFinding('DESTRUCTIVE_ARIA_DISABLED', PRESERVATION_SEVERITIES.ERROR, targetTier ? 'target-aware' : 'unconditional', 'aria-disabled="true" marks control as disabled for assistive technology', { attribute, targetTier })
        );
      } else if (targetTier === TARGET_TIERS.DECORATIVE) {
        warnings.push(makeFinding('DECORATIVE_ARIA_DISABLED', PRESERVATION_SEVERITIES.WARNING, 'target-aware', 'aria-disabled="true" set on decorative element', { attribute, targetTier }));
      } else {
        warnings.push(makeFinding('SUSPICIOUS_ARIA_DISABLED', PRESERVATION_SEVERITIES.WARNING, 'suspicious', 'aria-disabled="true" set on non-interactive element', { attribute, targetTier }));
      }
    } else if (attribute === 'tabindex') {
      if (/^[+-]?\d+$/.test(normalizedVal)) {
        const ti = Number(normalizedVal);
        if (ti < 0) {
          if (targetTier === TARGET_TIERS.INTERACTIVE) {
            violations.push(makeFinding('DESTRUCTIVE_TABINDEX_NEGATIVE', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `tabindex="${value}" removes interactive control from keyboard navigation`, { attribute, targetTier }));
          } else if (targetTier === TARGET_TIERS.DECORATIVE) {
            warnings.push(makeFinding('DECORATIVE_TABINDEX_NEGATIVE', PRESERVATION_SEVERITIES.WARNING, 'target-aware', `tabindex="${value}" removes decorative element from keyboard tab order`, { attribute, targetTier }));
          } else {
            warnings.push(makeFinding('SUSPICIOUS_TABINDEX_NEGATIVE', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `tabindex="${value}" removes element from keyboard tab order`, { attribute, targetTier }));
          }
        } else if (ti > 0) {
          warnings.push(makeFinding('SUSPICIOUS_TABINDEX_POSITIVE', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `tabindex="${value}" overrides natural document focus order`, { attribute, targetTier }));
        }
      } else {
        warnings.push(makeFinding('INVALID_TABINDEX_VALUE', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `Non-integer tabindex value "${String(value)}"`, { attribute }));
      }
    } else if (attribute === 'role' && (normalizedVal === 'presentation' || normalizedVal === 'none')) {
      if (targetTier === TARGET_TIERS.DECORATIVE) {
        warnings.push(makeFinding('DECORATIVE_ROLE_REMOVAL', PRESERVATION_SEVERITIES.WARNING, 'target-aware', `role="${normalizedVal}" strips semantics from decorative element`, { attribute, targetTier }));
      } else {
        violations.push(
          makeFinding('DESTRUCTIVE_ROLE_REMOVAL', PRESERVATION_SEVERITIES.ERROR, targetTier ? 'target-aware' : 'unconditional', `role="${normalizedVal}" strips element semantics`, { attribute, targetTier })
        );
      }
    } else if ((attribute === 'aria-label' || attribute === 'aria-labelledby') && typeof value === 'string' && value.trim().length === 0) {
      const isLabelledBy = attribute === 'aria-labelledby';
      if (targetTier === TARGET_TIERS.INTERACTIVE) {
        violations.push(makeFinding(isLabelledBy ? 'EMPTY_ARIA_LABELLEDBY' : 'EMPTY_ARIA_LABEL', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `Empty ${attribute} removes accessible name from interactive control`, { attribute, targetTier }));
      } else if (targetTier === TARGET_TIERS.DECORATIVE) {
        warnings.push(makeFinding(isLabelledBy ? 'DECORATIVE_EMPTY_ARIA_LABELLEDBY' : 'DECORATIVE_EMPTY_ARIA_LABEL', PRESERVATION_SEVERITIES.WARNING, 'target-aware', `Empty ${attribute} on decorative element`, { attribute, targetTier }));
      } else {
        warnings.push(makeFinding(isLabelledBy ? 'SUSPICIOUS_EMPTY_ARIA_LABELLEDBY' : 'SUSPICIOUS_EMPTY_ARIA_LABEL', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `Empty ${attribute} may degrade accessibility`, { attribute, targetTier }));
      }
    }
  } else if (opType === 'removeAttr') {
    if (attribute === 'aria-label' || attribute === 'aria-labelledby') {
      const isLabelledBy = attribute === 'aria-labelledby';
      if (targetTier === TARGET_TIERS.INTERACTIVE && hasOwnText === false) {
        violations.push(makeFinding(isLabelledBy ? 'DESTRUCTIVE_REMOVE_ARIA_LABELLEDBY' : 'DESTRUCTIVE_REMOVE_ARIA_LABEL', PRESERVATION_SEVERITIES.ERROR, 'target-aware', `Removing ${attribute} from a control without visible text leaves it unnamed`, { attribute, targetTier }));
      } else if (targetTier === TARGET_TIERS.DECORATIVE) {
        warnings.push(makeFinding(isLabelledBy ? 'DECORATIVE_REMOVE_ARIA_LABELLEDBY' : 'DECORATIVE_REMOVE_ARIA_LABEL', PRESERVATION_SEVERITIES.WARNING, 'target-aware', `Removing ${attribute} from decorative element`, { attribute, targetTier }));
      } else {
        warnings.push(makeFinding(isLabelledBy ? 'SUSPICIOUS_REMOVE_ARIA_LABELLEDBY' : 'SUSPICIOUS_REMOVE_ARIA_LABEL', PRESERVATION_SEVERITIES.WARNING, 'suspicious', `Removing ${attribute} may degrade accessibility`, { attribute, targetTier }));
      }
    } else if (attribute === 'role' && isProtectedTier(targetTier)) {
      warnings.push(makeFinding('SUSPICIOUS_REMOVE_ROLE', PRESERVATION_SEVERITIES.WARNING, 'suspicious', 'Removing role may degrade element semantics', { attribute, targetTier }));
    }
  }

  return {
    allowed: violations.length === 0,
    attribute,
    violations,
    warnings,
  };
}

// ============================================================================
// D. Combined-Style & Cross-Operation Analysis
// ============================================================================

/**
 * Evaluate a single style map (from one `operation.set` or a pre-merged target state).
 * Runs individual property checks plus combined multi-property checks.
 * Does not mutate `styleSet`.
 *
 * @param {Object<string, string>} styleSet
 * @param {Object} [options]
 * @param {string|null} [options.targetTier=null]
 * @param {Object<string, string>} [options.cssVariables={}]
 * @returns {{
 *   allowed: boolean,
 *   effectiveStyles: Object<string, string>,
 *   violations: Array<Object>,
 *   warnings: Array<Object>,
 *   resolutions: Object<string, Object>
 * }}
 */
export function evaluateStyleSet(styleSet, options = {}) {
  const targetTier = normalizeTargetTier(options.targetTier);
  const violations = [];
  const warnings = [];
  const effectiveStyles = {};
  const resolutions = {};

  if (!isPlainObject(styleSet)) {
    violations.push(makeFinding('INVALID_STYLE_SET', PRESERVATION_SEVERITIES.ERROR, 'unconditional', 'Style set must be a plain object'));
    return { allowed: false, effectiveStyles, violations, warnings, resolutions };
  }

  // Track box offsets (expanding `inset` shorthand in order) and effective plain background color.
  const resolvedBox = { top: undefined, right: undefined, bottom: undefined, left: undefined };
  let resolvedBgColor = null;

  for (const rawProp of Object.keys(styleSet)) {
    const rawVal = styleSet[rawProp];
    const trimmedRawProp = rawProp.trim();
    const normProp = normalizeCssPropertyName(rawProp);
    if (FORBIDDEN_KEYS.has(trimmedRawProp) || FORBIDDEN_KEYS.has(normProp)) {
      violations.push(
        makeFinding(
          'FORBIDDEN_STYLE_PROPERTY',
          PRESERVATION_SEVERITIES.ERROR,
          'unconditional',
          `Forbidden prototype-related CSS property "${trimmedRawProp || normProp}"`,
          { property: trimmedRawProp || normProp }
        )
      );
      continue;
    }

    const res = evaluateStyleProperty(rawProp, rawVal, options);
    effectiveStyles[res.property] = res.normalizedValue;
    resolutions[res.property] = res.resolution;
    violations.push(...res.violations);
    warnings.push(...res.warnings);

    if (res.property === 'inset') {
      const expanded = expandInsetShorthand(res.normalizedValue);
      if (expanded) {
        resolvedBox.top = expanded.top;
        resolvedBox.right = expanded.right;
        resolvedBox.bottom = expanded.bottom;
        resolvedBox.left = expanded.left;
      }
    } else if (res.property === 'top' || res.property === 'right' || res.property === 'bottom' || res.property === 'left') {
      resolvedBox[res.property] = res.normalizedValue;
    } else if (res.property === 'backgroundColor') {
      resolvedBgColor = parseColor(res.normalizedValue) ? res.normalizedValue : null;
    } else if (res.property === 'background') {
      // Conservative: only extract plain single-color background shorthand.
      // A complex background shorthand resets any earlier background-color to unknown/conservative.
      resolvedBgColor = parseColor(res.normalizedValue) ? res.normalizedValue : null;
    }
  }

  // 1. Collapsed/zero dimensions combined with overflow clipping.
  const clipAll = effectiveStyles.overflow === 'hidden' || effectiveStyles.overflow === 'clip';
  const clipX = clipAll || effectiveStyles.overflowX === 'hidden' || effectiveStyles.overflowX === 'clip';
  const clipY = clipAll || effectiveStyles.overflowY === 'hidden' || effectiveStyles.overflowY === 'clip';
  const widthCollapsed =
    (typeof effectiveStyles.width === 'string' && isCollapsedDimension(effectiveStyles.width)) ||
    (typeof effectiveStyles.maxWidth === 'string' && isCollapsedDimension(effectiveStyles.maxWidth));
  const heightCollapsed =
    (typeof effectiveStyles.height === 'string' && isCollapsedDimension(effectiveStyles.height)) ||
    (typeof effectiveStyles.maxHeight === 'string' && isCollapsedDimension(effectiveStyles.maxHeight));

  if ((clipX && widthCollapsed) || (clipY && heightCollapsed)) {
    const boxCollapseProps = [];
    if (clipX && widthCollapsed) {
      if (effectiveStyles.overflow === 'hidden' || effectiveStyles.overflow === 'clip') {
        boxCollapseProps.push('overflow');
      }
      if (effectiveStyles.overflowX === 'hidden' || effectiveStyles.overflowX === 'clip') {
        boxCollapseProps.push('overflowX');
      }
      if (typeof effectiveStyles.width === 'string' && isCollapsedDimension(effectiveStyles.width)) {
        boxCollapseProps.push('width');
      }
      if (typeof effectiveStyles.maxWidth === 'string' && isCollapsedDimension(effectiveStyles.maxWidth)) {
        boxCollapseProps.push('maxWidth');
      }
    }
    if (clipY && heightCollapsed) {
      if (effectiveStyles.overflow === 'hidden' || effectiveStyles.overflow === 'clip') {
        boxCollapseProps.push('overflow');
      }
      if (effectiveStyles.overflowY === 'hidden' || effectiveStyles.overflowY === 'clip') {
        boxCollapseProps.push('overflowY');
      }
      if (typeof effectiveStyles.height === 'string' && isCollapsedDimension(effectiveStyles.height)) {
        boxCollapseProps.push('height');
      }
      if (typeof effectiveStyles.maxHeight === 'string' && isCollapsedDimension(effectiveStyles.maxHeight)) {
        boxCollapseProps.push('maxHeight');
      }
    }
    const severity = targetTier === TARGET_TIERS.DECORATIVE ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
    const target = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
    target.push(
      makeFinding(
        'COMBINED_BOX_COLLAPSE',
        severity,
        'combined',
        'Collapsed dimensions combined with overflow clipping hide element content',
        { properties: uniqueStrings(boxCollapseProps), targetTier }
      )
    );
  }

  // 2. Off-screen positioning combined across position + offset/inset/transform.
  const isOutOfFlow = effectiveStyles.position === 'fixed' || effectiveStyles.position === 'absolute';
  const extremeSides = ['top', 'right', 'bottom', 'left'].filter(
    (side) => typeof resolvedBox[side] === 'string' && isExtremeOffset(resolvedBox[side])
  );
  const hasExtremeEdge = extremeSides.length > 0;
  const hasExtremeTransform =
    typeof effectiveStyles.transform === 'string' &&
    parseTransformAnalysis(effectiveStyles.transform).some((i) => i.code === 'EXTREME_TRANSFORM_OFFSET');

  if (isOutOfFlow && (hasExtremeEdge || hasExtremeTransform)) {
    const offscreenProps = ['position'];
    if (hasExtremeEdge) {
      for (const side of extremeSides) {
        if (hasOwn(effectiveStyles, side) && isExtremeOffset(effectiveStyles[side])) {
          offscreenProps.push(side);
        }
      }
      if (hasOwn(effectiveStyles, 'inset')) {
        const expanded = expandInsetShorthand(effectiveStyles.inset);
        if (expanded && extremeSides.some((side) => isExtremeOffset(expanded[side]))) {
          offscreenProps.push('inset');
        }
      }
    }
    if (hasExtremeTransform) {
      offscreenProps.push('transform');
    }
    const severity = targetTier === TARGET_TIERS.DECORATIVE ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
    const target = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
    target.push(
      makeFinding(
        'COMBINED_OFFSCREEN_POSITIONING',
        severity,
        'combined',
        `${effectiveStyles.position} positioning combined with extreme offset moves element off-screen`,
        { properties: uniqueStrings(offscreenProps), targetTier }
      )
    );
  }

  // 3. Full-viewport overlays: separate visual concealment vs. interaction obstruction.
  //    Remains an error even for decorative targets because it affects the entire page.
  //    Limitation: Static analysis cannot reliably determine the containing block of a
  //    `position: absolute` element without DOM layout geometry. It is therefore treated
  //    conservatively like `position: fixed` until runtime geometry checks are integrated.
  const coversW = coversViewportAxis(effectiveStyles.width, resolvedBox.left, resolvedBox.right, 'vw');
  const coversH = coversViewportAxis(effectiveStyles.height, resolvedBox.top, resolvedBox.bottom, 'vh');
  const zVal = typeof effectiveStyles.zIndex === 'string' && /^[+-]?\d+$/.test(effectiveStyles.zIndex)
    ? Number(effectiveStyles.zIndex)
    : null;
  if (isOutOfFlow && coversW && coversH && zVal !== null && zVal >= POLICY_THRESHOLDS.OVERLAY_MIN_Z_INDEX) {
    const overlayProps = ['position', 'zIndex'];
    const expandedInset = hasOwn(effectiveStyles, 'inset')
      ? expandInsetShorthand(effectiveStyles.inset)
      : null;
    const wExplicitSize =
      typeof effectiveStyles.width === 'string' && effectiveStyles.width !== '' && effectiveStyles.width !== 'auto';
    const hExplicitSize =
      typeof effectiveStyles.height === 'string' && effectiveStyles.height !== '' && effectiveStyles.height !== 'auto';

    if (wExplicitSize) {
      overlayProps.push('width');
    } else {
      if (hasOwn(effectiveStyles, 'left') && isZeroDimension(effectiveStyles.left)) overlayProps.push('left');
      if (hasOwn(effectiveStyles, 'right') && isZeroDimension(effectiveStyles.right)) overlayProps.push('right');
      if (expandedInset && isZeroDimension(expandedInset.left) && isZeroDimension(expandedInset.right)) {
        overlayProps.push('inset');
      }
    }

    if (hExplicitSize) {
      overlayProps.push('height');
    } else {
      if (hasOwn(effectiveStyles, 'top') && isZeroDimension(effectiveStyles.top)) overlayProps.push('top');
      if (hasOwn(effectiveStyles, 'bottom') && isZeroDimension(effectiveStyles.bottom)) overlayProps.push('bottom');
      if (expandedInset && isZeroDimension(expandedInset.top) && isZeroDimension(expandedInset.bottom)) {
        overlayProps.push('inset');
      }
    }

    if (hasVisuallyObscuringBackground(effectiveStyles, resolvedBgColor)) {
      const obscuringBgProps = [];
      if (typeof resolvedBgColor === 'string') {
        const parsed = parseColor(resolvedBgColor);
        if (parsed && parsed[3] >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA) {
          if (
            hasOwn(effectiveStyles, 'backgroundColor') &&
            (parseColor(effectiveStyles.backgroundColor)?.[3] ?? 0) >= POLICY_THRESHOLDS.OVERLAY_MIN_OPAQUE_ALPHA
          ) {
            obscuringBgProps.push('backgroundColor');
          } else if (hasOwn(effectiveStyles, 'background')) {
            obscuringBgProps.push('background');
          }
        }
      }
      if (
        obscuringBgProps.length === 0 &&
        typeof effectiveStyles.background === 'string' &&
        effectiveStyles.background &&
        effectiveStyles.background !== 'none' &&
        effectiveStyles.background !== 'transparent'
      ) {
        obscuringBgProps.push('background');
      }
      violations.push(
        makeFinding(
          'COMBINED_FULLSCREEN_OVERLAY',
          PRESERVATION_SEVERITIES.ERROR,
          'combined',
          'Full-viewport opaque positioned overlay with high z-index can obscure page content',
          { properties: uniqueStrings([...overlayProps, ...obscuringBgProps]), targetTier }
        )
      );
    } else if (effectiveStyles.pointerEvents !== 'none') {
      // Note: `pointerEvents` is NOT currently in ALLOWED_STYLE_PROPERTIES in transform-plan.js.
      // Therefore the `pointerEvents: 'none'` exemption below is a direct-policy-only path
      // and cannot currently be reached through the production plan validator/compiler allowlist.
      violations.push(
        makeFinding(
          'COMBINED_FULLSCREEN_INTERACTION_BLOCK',
          PRESERVATION_SEVERITIES.ERROR,
          'combined',
          'Full-viewport positioned layer with high z-index can intercept pointer interactions even without an opaque background',
          { properties: uniqueStrings(overlayProps), targetTier }
        )
      );
    } else {
      warnings.push(
        makeFinding(
          'SUSPICIOUS_TRANSPARENT_FULLSCREEN_LAYER',
          PRESERVATION_SEVERITIES.WARNING,
          'suspicious',
          'Transparent full-viewport positioned layer with high z-index (pointer-events: none)',
          { properties: uniqueStrings([...overlayProps, 'pointerEvents']), targetTier }
        )
      );
    }
  }

  // 4. Same-color text and background concealment (literal colors, including plain background shorthand and HSL).
  if (typeof effectiveStyles.color === 'string' && typeof resolvedBgColor === 'string') {
    if (colorsEqual(effectiveStyles.color, resolvedBgColor)) {
      const severity = targetTier === TARGET_TIERS.DECORATIVE ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
      const target = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
      const bgProp = hasOwn(effectiveStyles, 'backgroundColor') ? 'backgroundColor' : 'background';
      target.push(
        makeFinding(
          'COMBINED_SAME_COLOR_CONCEALMENT',
          severity,
          'combined',
          `Text color "${effectiveStyles.color}" matches ${bgProp} "${resolvedBgColor}" and hides text`,
          { properties: ['color', bgProp], targetTier }
        )
      );
    }
  }

  return {
    allowed: violations.length === 0,
    effectiveStyles,
    violations,
    warnings,
    resolutions,
  };
}

/**
 * Merge multiple style operations targeting the same element in execution order
 * and evaluate the resulting combined state without mutating inputs.
 *
 * Accepts an array of style-set objects OR `{ set: Object }` operation wrappers.
 * Preserves CSS cascade ordering for `inset` vs longhands and `background` vs `backgroundColor`.
 * Rejects prototype-related keys (`__proto__`, `constructor`, `prototype`) explicitly.
 *
 * @param {Array<Object>} styleOperations
 * @param {Object} [options]
 * @returns {{
 *   allowed: boolean,
 *   effectiveStyles: Object<string, string>,
 *   violations: Array<Object>,
 *   warnings: Array<Object>,
 *   resolutions: Object<string, Object>
 * }}
 */
export function evaluateMergedTargetStyles(styleOperations, options = {}) {
  const mergedRaw = {};
  const forbiddenFindings = [];
  if (!Array.isArray(styleOperations)) {
    return {
      allowed: false,
      effectiveStyles: {},
      violations: [makeFinding('INVALID_STYLE_OPERATIONS', PRESERVATION_SEVERITIES.ERROR, 'unconditional', 'styleOperations must be an array')],
      warnings: [],
      resolutions: {},
    };
  }

  for (const op of styleOperations) {
    const styleSet = isPlainObject(op) && isPlainObject(op.set) ? op.set : op;
    if (!isPlainObject(styleSet)) continue;
    for (const rawProp of Object.keys(styleSet)) {
      const rawVal = styleSet[rawProp];
      const trimmedRawProp = rawProp.trim();
      const prop = normalizeCssPropertyName(rawProp);
      if (FORBIDDEN_KEYS.has(trimmedRawProp) || FORBIDDEN_KEYS.has(prop)) {
        forbiddenFindings.push(
          makeFinding(
            'FORBIDDEN_STYLE_PROPERTY',
            PRESERVATION_SEVERITIES.ERROR,
            'unconditional',
            `Forbidden prototype-related CSS property "${trimmedRawProp || prop}"`,
            { property: trimmedRawProp || prop }
          )
        );
        continue;
      }
      if (!prop) continue;
      // Preserve CSS cascade order for shorthands overriding earlier longhands.
      if (prop === 'inset') {
        delete mergedRaw.top;
        delete mergedRaw.right;
        delete mergedRaw.bottom;
        delete mergedRaw.left;
        delete mergedRaw.inset;
      } else if (prop === 'background') {
        delete mergedRaw.backgroundColor;
        delete mergedRaw.background;
      }
      mergedRaw[prop] = rawVal;
    }
  }

  const result = evaluateStyleSet(mergedRaw, options);
  if (forbiddenFindings.length > 0) {
    result.violations = [...forbiddenFindings, ...result.violations];
    result.allowed = false;
  }
  return result;
}

// ============================================================================
// E. Merged Attribute & Global CSS Variable Evaluation (Stage 3D.2C.1)
// ============================================================================

const ACCESSIBILITY_NAME_ATTRS = new Set(['aria-label', 'aria-labelledby']);

function uniqueStrings(list) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (typeof item === 'string' && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function expandAttributeOperations(attributeOperations) {
  const hasExplicitOrder = attributeOperations.every(
    (op) => isPlainObject(op) && Number.isInteger(op.order)
  );
  const indexed = attributeOperations.map((op, index) => ({ op, index }));
  if (hasExplicitOrder) {
    indexed.sort((a, b) => {
      if (a.op.order !== b.op.order) return a.op.order - b.op.order;
      const sa = Number.isInteger(a.op.sourceIndex) ? a.op.sourceIndex : a.index;
      const sb = Number.isInteger(b.op.sourceIndex) ? b.op.sourceIndex : b.index;
      if (sa !== sb) return sa - sb;
      const ia = typeof a.op.id === 'string' ? a.op.id : '';
      const ib = typeof b.op.id === 'string' ? b.op.id : '';
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    });
  }

  const expanded = [];
  for (const { op, index } of indexed) {
    if (!isPlainObject(op)) {
      expanded.push({
        operationId: `op-${index}`,
        index,
        opType: null,
        attribute: '',
        value: undefined,
        malformed: true,
      });
      continue;
    }

    const opType = typeof op.op === 'string' ? op.op : (typeof op.type === 'string' ? op.type : null);
    const operationId = typeof op.id === 'string' && op.id.trim().length > 0 ? op.id.trim() : `op-${index}`;

    // Compiled-instruction shape: { type, payload: { name, value? } }
    if (isPlainObject(op.payload)) {
      expanded.push({
        operationId,
        index,
        opType,
        attribute: typeof op.payload.name === 'string' ? op.payload.name : '',
        value: op.payload.value,
        malformed: false,
      });
      continue;
    }

    // Plan-operation shape: { op: 'setAttr', attrs: { name: value } }
    if (opType === 'setAttr' && isPlainObject(op.attrs)) {
      const entries = Object.entries(op.attrs);
      if (entries.length === 0) {
        expanded.push({ operationId, index, opType, attribute: '', value: undefined, malformed: true });
      } else {
        for (const [name, value] of entries) {
          expanded.push({ operationId, index, opType, attribute: name, value, malformed: false });
        }
      }
      continue;
    }

    // Plan-operation shape: { op: 'removeAttr', attrs: [name, ...] }
    if (opType === 'removeAttr' && Array.isArray(op.attrs)) {
      if (op.attrs.length === 0) {
        expanded.push({ operationId, index, opType, attribute: '', value: undefined, malformed: true });
      } else {
        for (const name of op.attrs) {
          expanded.push({
            operationId,
            index,
            opType,
            attribute: typeof name === 'string' ? name : '',
            value: undefined,
            malformed: typeof name !== 'string',
          });
        }
      }
      continue;
    }

    expanded.push({ operationId, index, opType, attribute: '', value: undefined, malformed: true });
  }

  return expanded;
}

/**
 * Evaluate the combined proposed attribute state for a single target across
 * multiple `setAttr` / `removeAttr` operations in deterministic order.
 *
 * Security & metadata rules:
 * - Never mutates `attributeOperations`, `options`, or `options.existingAttrs`.
 * - Only an explicitly present `protect: null` (with `complete === true`) counts
 *   as verified unprotected/complete metadata (`metadataStatus: 'known-complete'`).
 *   Missing or malformed `protect` or `complete` is treated as unknown/incomplete
 *   and invalidates any `decorative` tier exemption (effective tier becomes `null`).
 * - Per-operation diagnostics are preserved unconditionally even when a later
 *   operation reverses an earlier one.
 * - Combined accessibility diagnostics are derived strictly from the final
 *   effective attribute state and attribute only the operation IDs responsible
 *   for that final degrading state (never inventing IDs for existing attributes).
 * - Static accessible-name limitation: this evaluator cannot resolve arbitrary
 *   `aria-labelledby` ID references or compute the real accessible name without
 *   live DOM / reference evidence. Missing evidence never counts as proof of safety.
 *
 * @param {Array<Object>} attributeOperations
 * @param {Object} [options]
 * @param {string|null} [options.targetTier=null]
 * @param {boolean|null} [options.hasOwnText=null]
 * @param {boolean|null} [options.complete]
 * @param {string|null} [options.protect]
 * @param {Object<string, string>|null} [options.existingAttrs=null]
 * @returns {{
 *   allowed: boolean,
 *   effectiveTier: string|null,
 *   metadataStatus: 'known-complete'|'incomplete'|'unknown',
 *   effectiveAttrs: Object<string, string|null>,
 *   operationResults: Array<Object>,
 *   violations: Array<Object>,
 *   warnings: Array<Object>
 * }}
 */
export function evaluateMergedTargetAttributes(attributeOperations, options = {}) {
  const opts = isPlainObject(options) ? options : {};

  // Require own `targetTier`, `protect`, and `complete` properties — never trust inherited values.
  const hasTierProp = hasOwn(opts, 'targetTier');
  const rawTier = hasTierProp ? normalizeTargetTier(opts.targetTier) : null;

  // Strict protection metadata contract: only explicit own `protect: null` means unprotected.
  const hasProtectProp = hasOwn(opts, 'protect');
  const protectVal = hasProtectProp ? opts.protect : undefined;
  const protectIsExplicitNull = hasProtectProp && protectVal === null;
  const protectIsValidProtected = hasProtectProp && isValidProtectValue(protectVal);
  const protectInvalid = hasProtectProp && !protectIsExplicitNull && !protectIsValidProtected;

  const hasCompleteProp = hasOwn(opts, 'complete');
  const completeInvalid = hasCompleteProp && typeof opts.complete !== 'boolean';
  const completeIsTrue = hasCompleteProp && opts.complete === true;
  const completeIsFalse = hasCompleteProp && opts.complete === false;

  // `metadataStatus` tracks protection & completeness trust.
  // Optional fields (`targetTier`, `hasOwnText`) are checked separately when used.
  let metadataStatus = 'unknown';
  if (completeIsFalse || protectIsValidProtected || protectInvalid || completeInvalid) {
    metadataStatus = 'incomplete';
  } else if (completeIsTrue && protectIsExplicitNull) {
    metadataStatus = 'known-complete';
  }

  // Protected, incomplete, missing, or unknown metadata invalidates any decorative-tier exemption.
  const targetTier =
    rawTier === TARGET_TIERS.DECORATIVE && metadataStatus !== 'known-complete'
      ? null
      : rawTier;

  // Never treat false text evidence as verified unless metadata is known-complete.
  const effectiveHasOwnText =
    metadataStatus !== 'known-complete' || !hasOwn(opts, 'hasOwnText') || typeof opts.hasOwnText !== 'boolean'
      ? null
      : opts.hasOwnText;

  const violations = [];
  const warnings = [];
  const operationResults = [];
  const effectiveAttrs = {};
  const effectiveAttrMeta = new Map(); // attr -> { value: string|null, source: 'existing'|'operation', operationId: string|null }

  if (!Array.isArray(attributeOperations)) {
    violations.push(
      makeFinding(
        'INVALID_ATTRIBUTE_OPERATIONS',
        PRESERVATION_SEVERITIES.ERROR,
        'unconditional',
        'attributeOperations must be an array'
      )
    );
    return {
      allowed: false,
      effectiveTier: targetTier,
      metadataStatus,
      effectiveAttrs,
      operationResults,
      violations,
      warnings,
    };
  }

  const hasExistingAttrs = isPlainObject(opts.existingAttrs);
  const existingNormalized = {};
  if (hasExistingAttrs) {
    for (const rawKey of Object.keys(opts.existingAttrs)) {
      const key = rawKey.trim().toLowerCase();
      if (!key || FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(rawKey.trim())) continue;
      const val = opts.existingAttrs[rawKey];
      if (typeof val === 'string') {
        existingNormalized[key] = val;
        effectiveAttrs[key] = val;
        effectiveAttrMeta.set(key, { value: val, source: 'existing', operationId: null });
      }
    }
  }

  const expanded = expandAttributeOperations(attributeOperations);
  const opIdsByAttr = new Map(); // attr -> { set: string[], remove: string[] }

  const trackAttrOp = (attr, kind, operationId) => {
    let record = opIdsByAttr.get(attr);
    if (!record) {
      record = { set: [], remove: [] };
      opIdsByAttr.set(attr, record);
    }
    record[kind].push(operationId);
  };

  for (const item of expanded) {
    const rawAttr = typeof item.attribute === 'string' ? item.attribute.trim().toLowerCase() : '';
    if (item.malformed || FORBIDDEN_KEYS.has(rawAttr)) {
      const code = FORBIDDEN_KEYS.has(rawAttr) ? 'FORBIDDEN_ATTRIBUTE_NAME' : 'INVALID_ATTRIBUTE_OPERATION';
      const msg = FORBIDDEN_KEYS.has(rawAttr)
        ? `Forbidden prototype-related attribute "${rawAttr}"`
        : 'Malformed attribute operation entry';
      const finding = makeFinding(code, PRESERVATION_SEVERITIES.ERROR, 'unconditional', msg, {
        operationId: item.operationId,
        attribute: rawAttr,
      });
      violations.push(finding);
      operationResults.push({
        operationId: item.operationId,
        index: item.index,
        opType: item.opType,
        attribute: rawAttr,
        value: item.value,
        allowed: false,
        violations: [finding],
        warnings: [],
      });
      continue;
    }

    const perOp = evaluateAttributeOperation(item.opType, item.attribute, item.value, {
      targetTier,
      hasOwnText: effectiveHasOwnText,
    });

    const taggedViolations = perOp.violations.map((f) => ({ ...f, operationId: item.operationId }));
    const taggedWarnings = perOp.warnings.map((f) => ({ ...f, operationId: item.operationId }));
    violations.push(...taggedViolations);
    warnings.push(...taggedWarnings);

    operationResults.push({
      operationId: item.operationId,
      index: item.index,
      opType: item.opType,
      attribute: perOp.attribute,
      value: item.value,
      allowed: perOp.allowed,
      violations: taggedViolations,
      warnings: taggedWarnings,
    });

    const attr = perOp.attribute;
    if (!attr) continue;

    if (item.opType === 'setAttr' && typeof item.value === 'string') {
      effectiveAttrs[attr] = item.value;
      effectiveAttrMeta.set(attr, {
        value: item.value,
        source: 'operation',
        operationId: item.operationId,
      });
      trackAttrOp(attr, 'set', item.operationId);
    } else if (item.opType === 'removeAttr') {
      effectiveAttrs[attr] = null;
      effectiveAttrMeta.set(attr, {
        value: null,
        source: 'operation',
        operationId: item.operationId,
      });
      trackAttrOp(attr, 'remove', item.operationId);
    }
  }

  // Conflicting setAttr + removeAttr for the same attribute.
  for (const [attr, record] of opIdsByAttr.entries()) {
    if (record.set.length > 0 && record.remove.length > 0) {
      warnings.push(
        makeFinding(
          'CONFLICT_ATTR_SET_REMOVE',
          PRESERVATION_SEVERITIES.WARNING,
          'suspicious',
          `Attribute "${attr}" is both set and removed on the same target - final state depends on order`,
          {
            attribute: attr,
            operationIds: uniqueStrings([...record.set, ...record.remove]),
          }
        )
      );
    }
  }

  // Derive combined accessibility diagnostics STRICTLY from final effective state.
  const collectFinalOpIds = (entries) =>
    uniqueStrings(
      entries
        .filter((e) => e && e.source === 'operation' && typeof e.operationId === 'string')
        .map((e) => e.operationId)
    );
  const collectExistingAttrs = (entries) =>
    uniqueStrings(
      entries
        .filter((e) => e && e.source === 'existing' && typeof e.attr === 'string')
        .map((e) => e.attr)
    );

  const getFinalEntry = (attr) => {
    const meta = effectiveAttrMeta.get(attr);
    return meta ? { attr, ...meta } : null;
  };

  const ariaHiddenEntry = getFinalEntry('aria-hidden');
  const finalAriaHidden =
    ariaHiddenEntry &&
    typeof ariaHiddenEntry.value === 'string' &&
    ariaHiddenEntry.value.trim().toLowerCase() === 'true'
      ? ariaHiddenEntry
      : null;

  const ariaDisabledEntry = getFinalEntry('aria-disabled');
  const finalAriaDisabled =
    ariaDisabledEntry &&
    typeof ariaDisabledEntry.value === 'string' &&
    ariaDisabledEntry.value.trim().toLowerCase() === 'true'
      ? ariaDisabledEntry
      : null;

  const roleEntry = getFinalEntry('role');
  const finalPresentationRole =
    roleEntry &&
    typeof roleEntry.value === 'string' &&
    (roleEntry.value.trim().toLowerCase() === 'presentation' ||
      roleEntry.value.trim().toLowerCase() === 'none')
      ? roleEntry
      : null;

  const tabindexEntry = getFinalEntry('tabindex');
  const finalNegativeTabindex =
    tabindexEntry &&
    typeof tabindexEntry.value === 'string' &&
    /^[+-]?\d+$/.test(tabindexEntry.value.trim()) &&
    Number(tabindexEntry.value.trim()) < 0
      ? tabindexEntry
      : null;

  const finalRemovedOrEmptiedNameEntries = [];
  for (const nameAttr of ACCESSIBILITY_NAME_ATTRS) {
    const entry = getFinalEntry(nameAttr);
    if (!entry) continue;
    if (entry.value === null && entry.source === 'operation') {
      finalRemovedOrEmptiedNameEntries.push(entry);
    } else if (typeof entry.value === 'string' && entry.value.trim().length === 0) {
      finalRemovedOrEmptiedNameEntries.push(entry);
    }
  }

  const hasFinalAccessibleName =
    (typeof effectiveAttrs['aria-label'] === 'string' && effectiveAttrs['aria-label'].trim().length > 0) ||
    (typeof effectiveAttrs['aria-labelledby'] === 'string' && effectiveAttrs['aria-labelledby'].trim().length > 0);

  // Report pre-existing aria-hidden="true" without inventing any operation ID.
  if (finalAriaHidden && finalAriaHidden.source === 'existing') {
    warnings.push(
      makeFinding(
        'EXISTING_ARIA_HIDDEN_STATE',
        PRESERVATION_SEVERITIES.WARNING,
        'existing-state',
        'Element has pre-existing aria-hidden="true" state (not introduced by a transformation operation)',
        {
          attribute: 'aria-hidden',
          operationIds: [],
        }
      )
    );
  }

  // Final-state check for removing accessible name attributes when no replacement remains.
  const finalRemovedNameEntries = finalRemovedOrEmptiedNameEntries.filter(
    (e) => e.value === null && e.source === 'operation'
  );
  if (finalRemovedNameEntries.length > 0 && !hasFinalAccessibleName) {
    const previouslyNamed =
      hasExistingAttrs &&
      ((typeof existingNormalized['aria-label'] === 'string' && existingNormalized['aria-label'].trim().length > 0) ||
        (typeof existingNormalized['aria-labelledby'] === 'string' && existingNormalized['aria-labelledby'].trim().length > 0));
    const hasAlreadyFlaggedFinalRemoval = violations.some(
      (v) =>
        (v.code === 'DESTRUCTIVE_REMOVE_ARIA_LABEL' || v.code === 'DESTRUCTIVE_REMOVE_ARIA_LABELLEDBY') &&
        finalRemovedNameEntries.some((e) => e.operationId === v.operationId)
    );
    if (
      !hasAlreadyFlaggedFinalRemoval &&
      targetTier !== TARGET_TIERS.DECORATIVE &&
      (targetTier === TARGET_TIERS.INTERACTIVE || targetTier === null || previouslyNamed) &&
      effectiveHasOwnText !== true
    ) {
      violations.push(
        makeFinding(
          effectiveHasOwnText === false ? 'DESTRUCTIVE_REMOVE_ACCESSIBLE_NAME' : 'UNVERIFIED_REMOVE_ACCESSIBLE_NAME',
          PRESERVATION_SEVERITIES.ERROR,
          targetTier ? 'target-aware' : 'unconditional',
          effectiveHasOwnText === false
            ? 'Removing accessible name attribute leaves target unnamed'
            : metadataStatus === 'known-complete'
              ? 'Removing accessible name attribute cannot be verified safe because targetTier or own-text evidence was not supplied'
              : 'Removing accessible name attribute cannot be verified safe because protection/completeness metadata is unknown or incomplete',
          {
            targetTier,
            metadataStatus,
            previouslyNamed,
            operationIds: collectFinalOpIds(finalRemovedNameEntries),
          }
        )
      );
    }
  }

  // Combined accessibility degradations strictly from final effective state.
  const isDecorative = targetTier === TARGET_TIERS.DECORATIVE;
  const effectiveNameLossEntries = [
    ...(finalPresentationRole ? [finalPresentationRole] : []),
    ...(!hasFinalAccessibleName ? finalRemovedOrEmptiedNameEntries : []),
  ];

  if (finalNegativeTabindex && effectiveNameLossEntries.length > 0) {
    const contributing = [...effectiveNameLossEntries, finalNegativeTabindex];
    const opIds = collectFinalOpIds(contributing);
    const existingStateAttrs = collectExistingAttrs(contributing);
    if (opIds.length > 0) {
      const severity = isDecorative ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
      const bucket = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
      bucket.push(
        makeFinding(
          'COMBINED_A11Y_NAME_AND_FOCUS_LOSS',
          severity,
          'combined',
          'Final state combines accessible-name/role loss with negative tabindex',
          {
            targetTier,
            operationIds: opIds,
            ...(existingStateAttrs.length > 0 ? { existingStateAttrs } : {}),
          }
        )
      );
    }
  }

  const otherFinalA11yEntries = [
    ...(finalNegativeTabindex ? [finalNegativeTabindex] : []),
    ...(finalAriaDisabled ? [finalAriaDisabled] : []),
    ...(finalPresentationRole ? [finalPresentationRole] : []),
    ...(!hasFinalAccessibleName ? finalRemovedOrEmptiedNameEntries : []),
  ];
  if (finalAriaHidden && otherFinalA11yEntries.length > 0) {
    const contributing = [finalAriaHidden, ...otherFinalA11yEntries];
    const opIds = collectFinalOpIds(contributing);
    const existingStateAttrs = collectExistingAttrs(contributing);
    if (opIds.length > 0) {
      const severity = isDecorative ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
      const bucket = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
      bucket.push(
        makeFinding(
          'COMBINED_A11Y_HIDDEN_DEGRADATION',
          severity,
          'combined',
          'Final state combines aria-hidden="true" with additional accessibility-degrading attributes',
          {
            targetTier,
            operationIds: opIds,
            ...(existingStateAttrs.length > 0 ? { existingStateAttrs } : {}),
          }
        )
      );
    }
  }

  if (finalAriaDisabled && finalNegativeTabindex) {
    const contributing = [finalAriaDisabled, finalNegativeTabindex];
    const opIds = collectFinalOpIds(contributing);
    const existingStateAttrs = collectExistingAttrs(contributing);
    if (opIds.length > 0) {
      const severity = isDecorative ? PRESERVATION_SEVERITIES.WARNING : PRESERVATION_SEVERITIES.ERROR;
      const bucket = severity === PRESERVATION_SEVERITIES.ERROR ? violations : warnings;
      bucket.push(
        makeFinding(
          'COMBINED_A11Y_DISABLE_AND_UNFOCUSABLE',
          severity,
          'combined',
          'Final state combines aria-disabled="true" with negative tabindex',
          {
            targetTier,
            operationIds: opIds,
            ...(existingStateAttrs.length > 0 ? { existingStateAttrs } : {}),
          }
        )
      );
    }
  }

  return {
    allowed: violations.length === 0,
    effectiveTier: targetTier,
    metadataStatus,
    effectiveAttrs,
    operationResults,
    violations,
    warnings,
  };
}

const RUNTIME_VERIFICATION_NOTE =
  'Static evaluation checks only the declared global CSS variable graph. It cannot establish safety against existing site stylesheets that consume these custom properties; runtime before/after verification is required.';

function hasDangerousCssPattern(value) {
  const cleaned = cleanCssValuePreserveCase(value).toLowerCase();
  if (cleaned.includes('expression(')) return 'CSS expression() is deprecated and unsafe';
  if (cleaned.includes('javascript:')) return 'javascript: URLs in CSS values are prohibited';
  if (cleaned.includes('onload=') || cleaned.includes('onerror=') || cleaned.includes('onclick=')) {
    return 'Event handlers in CSS values are prohibited';
  }
  return null;
}

/**
 * Evaluate a `global.cssVariables` declaration graph statically.
 *
 * Important:
 * - Validates custom property names, value safety patterns, malformed `var()`
 *   syntax, cycles, and unresolved/indirect/composite/fallback references.
 * - Raw tokens such as `none`, `transparent`, `0`, or `0px` are NOT rejected
 *   in isolation because their effect depends on the consuming CSS property.
 * - Never mutates `cssVariables` or `options.existingVariables`.
 * - Explicitly flags that static evaluation cannot guarantee safety against
 *   existing site stylesheets (`requiresRuntimeVerification`).
 *
 * @param {Object<string, string>} cssVariables
 * @param {Object} [options]
 * @param {Object<string, string>|null} [options.existingVariables=null]
 * @returns {{
 *   allowed: boolean,
 *   variables: Object<string, Object>,
 *   violations: Array<Object>,
 *   warnings: Array<Object>,
 *   requiresRuntimeVerification: boolean,
 *   runtimeVerificationNote: string
 * }}
 */
export function evaluateGlobalCssVariables(cssVariables, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const existingVars = isPlainObject(opts.existingVariables) ? opts.existingVariables : null;
  const violations = [];
  const warnings = [];
  const variables = {};

  if (!isPlainObject(cssVariables)) {
    violations.push(
      makeFinding(
        'INVALID_CSS_VARIABLES',
        PRESERVATION_SEVERITIES.ERROR,
        'unconditional',
        'global.cssVariables must be a plain object'
      )
    );
    return {
      allowed: false,
      variables,
      violations,
      warnings,
      requiresRuntimeVerification: false,
      runtimeVerificationNote: RUNTIME_VERIFICATION_NOTE,
    };
  }

  let validVarCount = 0;

  for (const name of Object.keys(cssVariables)) {
    const rawValue = cssVariables[name];
    if (FORBIDDEN_KEYS.has(name)) {
      violations.push(
        makeFinding(
          'FORBIDDEN_CSS_VARIABLE_NAME',
          PRESERVATION_SEVERITIES.ERROR,
          'unconditional',
          `Forbidden prototype-related CSS variable name "${name}"`,
          { variable: name }
        )
      );
      continue;
    }

    if (!CSS_VAR_NAME_REGEX.test(name)) {
      violations.push(
        makeFinding(
          'INVALID_CSS_VARIABLE_NAME',
          PRESERVATION_SEVERITIES.ERROR,
          'unconditional',
          `Invalid CSS custom property name "${name}"`,
          { variable: name }
        )
      );
      continue;
    }

    if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
      violations.push(
        makeFinding(
          'INVALID_CSS_VARIABLE_VALUE',
          PRESERVATION_SEVERITIES.ERROR,
          'unconditional',
          `CSS variable "${name}" must have a non-empty string value`,
          { variable: name }
        )
      );
      continue;
    }

    if (rawValue.trim().length > 2000) {
      violations.push(
        makeFinding(
          'INVALID_CSS_VARIABLE_VALUE',
          PRESERVATION_SEVERITIES.ERROR,
          'unconditional',
          `CSS variable "${name}" exceeds maximum length (2000 chars)`,
          { variable: name }
        )
      );
      continue;
    }

    const dangerousReason = hasDangerousCssPattern(rawValue);
    if (dangerousReason) {
      violations.push(
        makeFinding(
          'INVALID_CSS_VARIABLE_VALUE',
          PRESERVATION_SEVERITIES.ERROR,
          'unconditional',
          `Invalid value for CSS variable "${name}": ${dangerousReason}`,
          { variable: name }
        )
      );
      continue;
    }

    validVarCount++;
    const extracted = extractVarDependencies(stripCssComments(rawValue));
    const resolution = resolveCssVariableValue(rawValue, cssVariables);
    const cycleKind = extracted.valid ? analyzeVarCycle(name, cssVariables) : 'none';
    const hasCycle = cycleKind !== 'none';
    const effectiveCycleKind = hasCycle
      ? cycleKind
      : (resolution.status === 'cycle' ? (resolution.cycleKind || 'downstream') : undefined);
    const effectiveStatus = hasCycle && resolution.status !== 'malformed' ? 'cycle' : resolution.status;
    const unresolvedDependencies = extracted.valid
      ? extracted.dependencies.filter((dep) => !findCssVarEntry(cssVariables, dep).found)
      : [];

    const cycleMessage = effectiveCycleKind === 'self'
      ? `Cyclic CSS variable reference detected for "${name}"`
      : `CSS variable "${name}" depends on a downstream cyclic reference${resolution.variable ? ` via "${resolution.variable}"` : ''}`;

    variables[name] = {
      name,
      raw: rawValue,
      resolved: resolution.resolved,
      status: effectiveStatus,
      substituted: effectiveStatus === 'cycle' ? false : resolution.substituted,
      dependencies: [...extracted.dependencies],
      ...(unresolvedDependencies.length > 0 ? { unresolvedDependencies } : {}),
      ...(resolution.variable !== undefined ? { referencedVariable: resolution.variable } : {}),
      ...(effectiveCycleKind !== undefined ? { cycleKind: effectiveCycleKind } : {}),
      warnings: hasCycle && resolution.status !== 'cycle'
        ? [cycleMessage, ...resolution.warnings]
        : [...resolution.warnings],
    };

    switch (effectiveStatus) {
      case 'cycle':
        violations.push(
          makeFinding(
            'GLOBAL_CSS_VAR_CYCLE',
            PRESERVATION_SEVERITIES.ERROR,
            'unconditional',
            hasCycle
              ? cycleMessage
              : (resolution.warnings[0] || cycleMessage),
            {
              variable: name,
              referencedVariable: resolution.variable,
              ...(effectiveCycleKind !== undefined ? { cycleKind: effectiveCycleKind } : {}),
            }
          )
        );
        break;
      case 'malformed':
        violations.push(
          makeFinding(
            'GLOBAL_CSS_VAR_MALFORMED',
            PRESERVATION_SEVERITIES.ERROR,
            'unconditional',
            resolution.warnings[0] || `Malformed var() reference in "${name}"`,
            { variable: name, referencedVariable: resolution.variable }
          )
        );
        break;
      case 'unresolved':
        warnings.push(
          makeFinding(
            'GLOBAL_CSS_VAR_UNRESOLVED',
            PRESERVATION_SEVERITIES.WARNING,
            'suspicious',
            resolution.warnings[0] || `Unresolved CSS variable reference in "${name}"`,
            { variable: name, referencedVariable: resolution.variable, requiresRuntimeVerification: true }
          )
        );
        break;
      case 'unresolved-indirect':
        warnings.push(
          makeFinding(
            'GLOBAL_CSS_VAR_INDIRECT',
            PRESERVATION_SEVERITIES.WARNING,
            'suspicious',
            resolution.warnings[0] || `Indirect CSS variable reference in "${name}" cannot be statically verified`,
            { variable: name, referencedVariable: resolution.variable, requiresRuntimeVerification: true }
          )
        );
        break;
      case 'composite':
        warnings.push(
          makeFinding(
            'GLOBAL_CSS_VAR_COMPOSITE',
            PRESERVATION_SEVERITIES.WARNING,
            'suspicious',
            `Composite var() expression in "${name}" cannot be statically verified`,
            { variable: name, requiresRuntimeVerification: true }
          )
        );
        break;
      case 'fallback':
        warnings.push(
          makeFinding(
            'GLOBAL_CSS_VAR_FALLBACK',
            PRESERVATION_SEVERITIES.WARNING,
            'suspicious',
            resolution.warnings[0] || `CSS variable "${name}" relies on a fallback value`,
            { variable: name, referencedVariable: resolution.variable, requiresRuntimeVerification: true }
          )
        );
        break;
      default:
        // 'literal' or direct single-hop 'resolved': statically valid, but site stylesheets
        // may still consume this variable in unsafe properties (requires runtime verification).
        break;
    }

    if (existingVars && hasOwn(existingVars, name)) {
      warnings.push(
        makeFinding(
          'GLOBAL_CSS_VAR_OVERRIDES_EXISTING',
          PRESERVATION_SEVERITIES.WARNING,
          'suspicious',
          `Global CSS variable "${name}" overrides an existing root custom property`,
          { variable: name, requiresRuntimeVerification: true }
        )
      );
    }
  }

  return {
    allowed: violations.length === 0,
    variables,
    violations,
    warnings,
    requiresRuntimeVerification: validVarCount > 0,
    runtimeVerificationNote: RUNTIME_VERIFICATION_NOTE,
  };
}
