/**
 * css-value-utils.js
 *
 * Stage 3D.2C.1: Shared pure CSS escaping, comment-stripping, and normalization
 * utilities. Zero dependencies (prevents circular imports across transform-plan.js
 * and preservation-policy.js).
 *
 * Security notes:
 * - `decodeCssEscapes()` is a single-pass lexer implementing CSS Syntax Level 3
 *   escape handling:
 *     - Hex escapes of 1–6 hex digits with optional single whitespace terminator
 *       (CRLF counts as one terminator).
 *     - Escaped newlines (LF, CRLF, CR, form-feed) removed as line continuations.
 *     - NUL (\0), surrogate (0xD800–0xDFFF), and out-of-range (> 0x10FFFF)
 *       escapes replaced with U+FFFD.
 *     - Double-backslash sequences decoded once without re-decoding the result.
 * - `stripCssComments()` strips real CSS comments (`/* ... *\/`), including
 *   unterminated trailing comments, while respecting backslash escapes.
 * - Not a full CSS parser; used for deterministic security/policy analysis.
 */

function isHexDigit(ch) {
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x46) || // A-F
    (code >= 0x61 && code <= 0x66)    // a-f
  );
}

function isCssEscapeWhitespace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

/**
 * Single-pass CSS escape lexer.
 * @param {unknown} input
 * @returns {string}
 */
export function decodeCssEscapes(input) {
  if (typeof input !== 'string') return '';
  let result = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch !== '\\') {
      result += ch;
      i++;
      continue;
    }

    // Trailing lone backslash at end of input.
    if (i + 1 >= input.length) {
      result += '\\';
      break;
    }

    const next = input[i + 1];

    // Escaped newlines (CSS line continuations): CRLF, LF, CR, FF.
    if (next === '\r') {
      i += input[i + 2] === '\n' ? 3 : 2;
      continue;
    }
    if (next === '\n' || next === '\f') {
      i += 2;
      continue;
    }

    // Hexadecimal escape: 1–6 hex digits + optional whitespace terminator.
    if (isHexDigit(next)) {
      let j = i + 1;
      let hexCount = 0;
      while (j < input.length && hexCount < 6 && isHexDigit(input[j])) {
        j++;
        hexCount++;
      }
      const hex = input.slice(i + 1, j);
      if (j < input.length && isCssEscapeWhitespace(input[j])) {
        if (input[j] === '\r' && input[j + 1] === '\n') {
          j += 2;
        } else {
          j += 1;
        }
      }
      const codePoint = parseInt(hex, 16);
      if (
        codePoint === 0 ||
        !Number.isFinite(codePoint) ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        result += '\ufffd';
      } else {
        result += String.fromCodePoint(codePoint);
      }
      i = j;
      continue;
    }

    // Single-character escape (including \\, \', \i, etc.).
    result += next;
    i += 2;
  }

  return result;
}

/**
 * Strip real CSS comments (`/* ... *\/`), including unterminated trailing comments.
 * Escape-aware so backslash-escaped slash/star sequences (e.g. `\/*`) do not
 * start comments, while an escaped backslash before a real comment (`\\/*`)
 * still strips the comment.
 * @param {unknown} input
 * @returns {string}
 */
export function stripCssComments(input) {
  if (typeof input !== 'string') return '';
  let result = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      result += ch;
      if (i + 1 < input.length) {
        result += input[i + 1];
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && input[i + 1] === '*') {
      const endIdx = input.indexOf('*/', i + 2);
      if (endIdx === -1) break;
      i = endIdx + 2;
      continue;
    }
    result += ch;
    i++;
  }

  return result;
}

/**
 * Strip comments, decode CSS escapes once, collapse whitespace, and trim while
 * preserving letter case (required for case-sensitive custom property names).
 * @param {unknown} value
 * @returns {string}
 */
export function cleanCssValuePreserveCase(value) {
  if (typeof value !== 'string') return '';
  // Per CSS Syntax Level 3, comments are stripped before escape decoding.
  // Escaped slash/star sequences (e.g. \/* or \2f\2a) are literal characters,
  // never comment delimiters, so a second comment-stripping pass must not run.
  const withoutComments = stripCssComments(value);
  const decoded = decodeCssEscapes(withoutComments);
  return decoded.replace(/\s+/g, ' ').trim();
}

/**
 * Normalize a CSS value for deterministic policy analysis:
 * strips comments, decodes escapes, collapses whitespace, trims, and lowercases.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeCssValue(value) {
  return cleanCssValuePreserveCase(value).toLowerCase();
}

export function isCssIdentChar(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x80) return true;
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    code === 0x5f ||                  // _
    code === 0x2d                     // -
  );
}

export function readCssEscapeAt(input, idx) {
  if (idx + 1 >= input.length) {
    return { consumed: 1, decoded: '\\' };
  }
  const next = input[idx + 1];
  if (next === '\r') {
    const consumed = input[idx + 2] === '\n' ? 3 : 2;
    return { consumed, decoded: '' };
  }
  if (next === '\n' || next === '\f') {
    return { consumed: 2, decoded: '' };
  }
  if (isHexDigit(next)) {
    let j = idx + 1;
    let count = 0;
    while (j < input.length && count < 6 && isHexDigit(input[j])) {
      j++;
      count++;
    }
    if (j < input.length && isCssEscapeWhitespace(input[j])) {
      j += input[j] === '\r' && input[j + 1] === '\n' ? 2 : 1;
    }
    const raw = input.slice(idx, j);
    return { consumed: j - idx, decoded: decodeCssEscapes(raw) };
  }
  return { consumed: 2, decoded: decodeCssEscapes(input.slice(idx, idx + 2)) };
}

export function readCssIdentAt(input, start) {
  let j = start;
  let decoded = '';
  while (j < input.length) {
    const ch = input[j];
    if (ch === '\\') {
      const esc = readCssEscapeAt(input, j);
      decoded += esc.decoded;
      j += esc.consumed;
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
  return { end: j, decoded };
}

/**
 * Normalize a CSS property name to canonical camelCase (preserving custom `--*` names).
 * @param {unknown} prop
 * @returns {string}
 */
export function normalizeCssPropertyName(prop) {
  if (typeof prop !== 'string') return '';
  const trimmed = prop.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('--')) return trimmed;
  if (!trimmed.includes('-')) return trimmed;
  // Convert vendor prefixes like -webkit-font-smoothing -> webkitFontSmoothing.
  const withoutLeadingDash = trimmed.startsWith('-') ? trimmed.slice(1) : trimmed;
  return withoutLeadingDash.toLowerCase().replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}
