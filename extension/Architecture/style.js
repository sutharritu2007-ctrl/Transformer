// src/inspector/styles.js
//
// Collects a SMALL, allowlisted set of computed styles and interns them:
// identical combinations are stored once in a table, and records only keep a
// short reference ("s4"). A page with 2,000 elements usually has a few dozen
// distinct looks, so the table stays small.
//
// Allowlist (v0.1): display, flow, font, fs, fw, color, bg, bgImg, radius.
// Deliberately NOT collected: padding/margin/gap (derivable from boxes),
// border, shadow, z-index, transform, any URL.

export function createStyleTable() {
  const idByKey = new Map();
  const table = {};
  let counter = 0;

  return {
    table,

    /** Store an entry (or find the identical one) and return its id. */
    intern(entry) {
      // Entries are always built with keys in the same order, so the JSON
      // string is a reliable identity key.
      const key = JSON.stringify(entry);
      let id = idByKey.get(key);
      if (!id) {
        id = 's' + ++counter;
        idByKey.set(key, id);
        table[id] = entry;
      }
      return id;
    },

    get size() {
      return counter;
    },
  };
}

function firstFamily(value) {
  return (value || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
}

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * @param {object} rec
 * @param {CSSStyleDeclaration} cs   the same object geometry.js used
 * @param {object} styles            from createStyleTable()
 */
export function collectStyle(rec, cs, styles) {
  const display = cs.display;

  const entry = {
    display,
    font: firstFamily(cs.fontFamily),
    fs: round1(parseFloat(cs.fontSize) || 0),
    fw: parseInt(cs.fontWeight, 10) || 400,
    color: cs.color,
    bg: cs.backgroundColor,
  };

  if (display.includes('flex')) {
    entry.flow = cs.flexDirection.startsWith('column') ? 'column' : 'row';
  } else if (display.includes('grid')) {
    entry.flow = 'grid';
  }

  if (cs.backgroundImage && cs.backgroundImage !== 'none') entry.bgImg = true;

  if (cs.borderRadius && cs.borderRadius !== '0px') entry.radius = cs.borderRadius;

  // For positioned elements: z-index and opacity affect stacking/visibility
  if (rec.pos) {
    const zi = parseInt(cs.zIndex, 10);
    if (Number.isFinite(zi) && zi !== 0) entry.z = zi;
    const op = parseFloat(cs.opacity);
    if (Number.isFinite(op) && op < 1) entry.op = round1(op);
  }

  // CSS custom properties on this element (design tokens), capped
  const vars = {};
  try {
    for (let i = 0; i < cs.length; i++) {
      const name = cs[i];
      if (name.startsWith('--')) {
        vars[name] = cs.getPropertyValue(name).trim();
        if (Object.keys(vars).length >= 8) break; // cap per element
      }
    }
  } catch (_) {}
  if (Object.keys(vars).length) entry.vars = vars;

  rec.st = styles.intern(entry);
}