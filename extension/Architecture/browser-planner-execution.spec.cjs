'use strict';

/**
 * browser-planner-execution.spec.cjs
 *
 * P4.3b: Replay previously generated, successfully prepared P4.3a smoke plans
 * (`editorial` and `landing`) in real Chromium through the existing 5-bundle
 * runtime (`INSPECT_PAGE` -> `APPLY_MIXED_PLAN` -> `UNDO_LAST`).
 *
 * Source plans (reconstructed from preserved session output; NOT byte-exact):
 *   extension/benchmark-results/p4.3a/recovered-smoke-plans-2026-12-25.json
 *
 * Reconstructed-artifact & legacy-snapshot caveat:
 *   The original Dec 25 smoke report was cleared by Playwright's default
 *   `test-results/` outputDir before permanent directory separation was added.
 *   This replay input was reconstructed strictly from preserved tool output
 *   without inventing missing `group.attrs` or empty `dependsOn` keys
 *   (`reconstructedFromLogs: true`, `exactOriginalMatch: false`,
 *   `omittedOriginalBytes: { editorial: 365, landing: 237 }`).
 *   It also predates persisted `trial.plannerBlueprint` snapshots and stores
 *   only fixture-level raw `blueprintHash` (which includes nondeterministic
 *   `blueprint.diag` timings). Therefore this spec uses
 *   `extractReviewBlueprint()`'s legacy compatibility path and verifies every
 *   referenced `eN` target semantically (tag, role, text, child structure,
 *   connectivity, uniqueness) BEFORE calling `APPLY_MIXED_PLAN`. It does NOT
 *   claim cryptographic blueprint or original-file byte equivalence.
 *
 * Projection limitations noted from `extension/content/content.js`:
 *   - `projectMixedResultList()` (`content.js:269-299`) reports op-level
 *     status (`applied` / `noop` / `failed` / `skipped`), not per-CSS-property
 *     noop results inside a single `op: 'style'` call. This spec therefore
 *     verifies every planned inline CSS declaration directly on the live DOM.
 *   - `projectMixedUndoReport()` (`content.js:355-372`) exposes
 *     `hasResidualUndoRecord`, counts, `results`, and `resolvedSummary`, not
 *     the raw internal `undoRecord.entries` array (which holds WeakRefs).
 *
 * Note on helper reuse:
 *   `browser-transform-capability.spec.cjs` defines `setupPage`,
 *   `snapshotInvariants`, and `checkIdentityPreserved` as file-local helpers
 *   (not exported), and scope forbids modifying existing test files. This spec
 *   reuses `capability-fixtures.cjs` directly and `extractReviewBlueprint()`
 *   from `planner-capability-benchmark.mjs`, keeping minimal matching runtime
 *   setup helpers locally.
 */

const { test, expect } = require('playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  BASE_CSS,
  DEFAULT_VIEWPORT,
  SVG_PLACEHOLDER,
  getFixtureById,
  computeFixtureHash,
} = require('./fixtures/capability-fixtures.cjs');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const structuralBundlePath = path.resolve(__dirname, '../content/structural-engine.bundle.js');
const mixedBundlePath = path.resolve(__dirname, '../content/mixed-engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');

const SMOKE_REPORT_PATH = path.resolve(
  __dirname,
  '../benchmark-results/p4.3a/recovered-smoke-plans-2026-12-25.json'
);
const BENCHMARK_MODULE_URL = pathToFileURL(
  path.resolve(__dirname, './planner-capability-benchmark.mjs')
).href;
const BASE_URL = 'https://p43a-bench.example/';

// Expected semantic identity tables for legacy `eN` target verification.
// Used strictly for pre-apply safety checks and test-side DOM assertions;
// never supplied to the transformation engine.
const EXPECTED_TARGETS = Object.freeze({
  editorial: Object.freeze({
    e1: { selector: 'body', tag: 'body', children: ['e2', 'e3'] },
    e2: { selector: '#site-header', tag: 'header', role: 'banner', children: ['e4', 'e5'] },
    e3: { selector: '#main', tag: 'main', role: 'main', children: ['e6', 'e7'] },
    e4: { selector: '#brand', tag: 'a', role: 'link', text: 'The Dispatch' },
    e5: { selector: '#bookmark-btn', tag: 'button', role: 'button', text: 'Bookmark', children: ['e8'] },
    e6: { selector: '#story', tag: 'article', role: 'article', children: ['e9', 'e10', 'e11', 'e12', 'e13', 'e14', 'e15'] },
    e7: { selector: '#related', tag: 'aside', role: 'complementary', children: ['e16', 'e17', 'e18'] },
    e8: { selector: '#bm-count', tag: 'span', text: '0' },
    e9: { selector: '#headline', tag: 'h1', role: 'heading', text: 'Understanding Urban Transit' },
    e10: { selector: '#meta', tag: 'p', text: 'By Priya Rao' },
    e11: { selector: '#hero-fig', tag: 'figure', children: ['e19'] },
    e12: { selector: '#p1', tag: 'p', text: 'Modern cities depend' },
    e13: { selector: '#p2', tag: 'p', text: 'Dedicated lanes' },
    e14: { selector: '#subhead', tag: 'h2', role: 'heading', text: 'Design Lessons' },
    e15: { selector: '#p3', tag: 'p', text: 'Good stations pair' },
    e16: { selector: '#related > h3', tag: 'h3', role: 'heading', text: 'Related Stories' },
    e17: { selector: '#rel-1', tag: 'a', role: 'link', text: 'Cycling Corridors' },
    e18: { selector: '#rel-2', tag: 'a', role: 'link', text: 'Regional Rail' },
    e19: { selector: '#hero-img', tag: 'img', role: 'img', name: 'Transit illustration' },
  }),
  landing: Object.freeze({
    e1: { selector: 'body', tag: 'body', children: ['e2', 'e3'] },
    e2: { selector: '#lp-header', tag: 'header', role: 'banner', children: ['e4'] },
    e3: { selector: '#main', tag: 'main', role: 'main', children: ['e5', 'e6', 'e7', 'e8', 'e9', 'e10'] },
    e4: { selector: '#lp-brand', tag: 'a', role: 'link', text: 'Acme Cloud' },
    e5: { selector: '#hero', tag: 'section', children: ['e11', 'e12', 'e13', 'e14'] },
    e6: { selector: '#feat-1', tag: 'div', children: ['e15', 'e16'] },
    e7: { selector: '#feat-2', tag: 'div', children: ['e17', 'e18'] },
    e8: { selector: '#feat-3', tag: 'div', children: ['e19', 'e20'] },
    e9: { selector: '#quote', tag: 'blockquote', text: 'Saved our redesign review cycle.' },
    e10: { selector: '#bottom-cta', tag: 'section', children: ['e21', 'e22'] },
    e11: { selector: '#hero-title', tag: 'h1', role: 'heading', text: 'Ship Safer UI Changes' },
    e12: { selector: '#hero-sub', tag: 'p', text: 'Declarative, reversible' },
    e13: { selector: '#hero-link', tag: 'a', role: 'link', text: 'Explore features' },
    e14: { selector: '#hero-cta', tag: 'button', role: 'button', text: 'Get Started', children: ['e23'] },
    e15: { selector: '#feat-1 > h3', tag: 'h3', role: 'heading', text: 'Fast' },
    e16: { selector: '#feat-1 > p', tag: 'p', text: 'Deterministic DAG execution.' },
    e17: { selector: '#feat-2 > h3', tag: 'h3', role: 'heading', text: 'Safe' },
    e18: { selector: '#feat-2 > p', tag: 'p', text: 'Live preservation verification.' },
    e19: { selector: '#feat-3 > h3', tag: 'h3', role: 'heading', text: 'Reversible' },
    e20: { selector: '#feat-3 > p', tag: 'p', text: 'Conflict-safe residual undo.' },
    e21: { selector: '#bottom-cta > h2', tag: 'h2', role: 'heading', text: 'Ready to try it?' },
    e22: { selector: '#bottom-btn', tag: 'button', role: 'button', text: 'Start Free' },
    e23: { selector: '#cta-count', tag: 'span', text: '0' },
  }),
});

function camelToKebab(prop) {
  if (typeof prop !== 'string') return '';
  if (prop.startsWith('--')) return prop;
  const converted = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  if (prop.startsWith('webkit') || prop.startsWith('moz') || prop.startsWith('ms')) {
    return `-${converted}`;
  }
  return converted;
}

function collectReferencedSiteTargets(plan) {
  const ids = new Set();
  for (const op of plan.operations || []) {
    if (typeof op.anchor === 'string' && op.anchor.startsWith('e')) ids.add(op.anchor);
    if (typeof op.targetId === 'string' && op.targetId.startsWith('e')) ids.add(op.targetId);
    if (Array.isArray(op.targets)) {
      for (const tid of op.targets) {
        if (typeof tid === 'string' && tid.startsWith('e')) ids.add(tid);
      }
    }
  }
  return Array.from(ids).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

function countOpStatuses(results) {
  const counts = { applied: 0, noop: 0, failed: 0, skipped: 0, other: 0 };
  for (const r of results || []) {
    const s = r?.status;
    if (s === 'applied' || s === 'noop' || s === 'failed' || s === 'skipped') {
      counts[s]++;
    } else {
      counts.other++;
    }
  }
  return counts;
}

async function loadSavedSmokeCase(fixtureId) {
  const raw = JSON.parse(fs.readFileSync(SMOKE_REPORT_PATH, 'utf8'));
  const fixtureEntry = raw.fixtures.find((f) => f.fixtureId === fixtureId);
  if (!fixtureEntry || !Array.isArray(fixtureEntry.trials) || !fixtureEntry.trials[0]) {
    throw new Error(`Saved smoke report missing fixture "${fixtureId}" trial 0`);
  }
  const { extractReviewBlueprint } = await import(BENCHMARK_MODULE_URL);
  const reviewBp = extractReviewBlueprint(fixtureEntry, fixtureEntry.trials[0]);
  return {
    artifactMeta: {
      reconstructedFromLogs: Boolean(raw.reconstructedFromLogs),
      exactOriginalMatch: Boolean(raw.exactOriginalMatch),
      omittedOriginalBytes: raw.omittedOriginalBytes || null,
      sourceArtifact: raw.sourceArtifact || null,
      missingFields: Array.isArray(raw.missingFields) ? raw.missingFields : [],
    },
    fixtureEntry,
    trial: fixtureEntry.trials[0],
    plan: fixtureEntry.trials[0].parsedPlan,
    preparedResult: fixtureEntry.trials[0].preparedResult,
    reviewBp,
  };
}

async function setupPage(page, fixture) {
  const url = `${BASE_URL}${fixture.pathSuffix}`;
  await page.route(url, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
        ${BASE_CSS}
        ${fixture.styleCss || ''}
      </style></head><body>${fixture.htmlBody}</body></html>`,
    });
  });

  await page.setViewportSize(fixture.viewport || DEFAULT_VIEWPORT);
  await page.goto(url);

  await page.addScriptTag({
    content: `
      (() => {
        const listeners = [];
        window.__testListeners = listeners;
        window.chrome = {
          runtime: {
            onMessage: {
              addListener(fn) { listeners.push(fn); },
              removeListener(fn) {
                const idx = listeners.indexOf(fn);
                if (idx >= 0) listeners.splice(idx, 1);
              },
            },
          },
        };
        window.__sendContentMessage = (message) => {
          return new Promise((resolve, reject) => {
            let responded = false;
            const sendResponse = (resp) => {
              if (responded) return;
              responded = true;
              try {
                resolve(JSON.parse(JSON.stringify(resp)));
              } catch (err) {
                reject(err);
              }
            };
            for (const listener of listeners) {
              listener(message, { id: 'p43b-planner-replay' }, sendResponse);
            }
          });
        };
      })();
    `,
  });

  await page.addScriptTag({ path: inspectorBundlePath });
  await page.addScriptTag({ path: engineBundlePath });
  await page.addScriptTag({ path: structuralBundlePath });
  await page.addScriptTag({ path: mixedBundlePath });
  await page.addScriptTag({ path: contentScriptPath });
}

async function verifySemanticTargetsBeforeApply(page, fixtureId, blueprint, plan) {
  const table = EXPECTED_TARGETS[fixtureId];
  const referencedIds = collectReferencedSiteTargets(plan);
  expect(referencedIds.length).toBeGreaterThan(0);

  const mismatches = [];
  const selectorsToCheck = [];
  const seenElements = new Set();

  for (const id of referencedIds) {
    const expected = table[id];
    if (!expected) {
      mismatches.push({ id, reason: 'No expected semantic fingerprint defined' });
      continue;
    }
    const node = blueprint.nodes?.[id];
    if (!node) {
      mismatches.push({ id, reason: 'Missing in fresh INSPECT_PAGE blueprint' });
      continue;
    }
    if (node.t !== expected.tag) {
      mismatches.push({ id, reason: `Tag mismatch: expected ${expected.tag}, got ${node.t}` });
    }
    if (expected.role && node.r !== expected.role) {
      mismatches.push({ id, reason: `Role mismatch: expected ${expected.role}, got ${node.r}` });
    }
    if (expected.text && !(node.tx || '').includes(expected.text) && !(node.n || '').includes(expected.text)) {
      mismatches.push({ id, reason: `Text mismatch: expected "${expected.text}", got tx=${JSON.stringify(node.tx)} n=${JSON.stringify(node.n)}` });
    }
    if (expected.name && node.n !== expected.name) {
      mismatches.push({ id, reason: `Name mismatch: expected "${expected.name}", got ${JSON.stringify(node.n)}` });
    }
    if (expected.children && JSON.stringify(node.c || []) !== JSON.stringify(expected.children)) {
      mismatches.push({ id, reason: `Children mismatch: expected ${JSON.stringify(expected.children)}, got ${JSON.stringify(node.c || [])}` });
    }
    if (seenElements.has(expected.selector)) {
      mismatches.push({ id, reason: `Ambiguous duplicate selector "${expected.selector}"` });
    }
    seenElements.add(expected.selector);
    selectorsToCheck.push({ id, selector: expected.selector, tag: expected.tag });
  }

  const domChecks = await page.evaluate((items) => {
    const refs = new Set();
    return items.map((item) => {
      const matches = document.querySelectorAll(item.selector);
      const el = matches[0] || null;
      const duplicateRef = Boolean(el && refs.has(el));
      if (el) refs.add(el);
      return {
        id: item.id,
        selector: item.selector,
        matchCount: matches.length,
        connected: Boolean(el && el.isConnected),
        tagMatches: Boolean(el && el.localName === item.tag),
        duplicateRef,
      };
    });
  }, selectorsToCheck);

  for (const c of domChecks) {
    if (c.matchCount !== 1 || !c.connected || !c.tagMatches || c.duplicateRef) {
      mismatches.push({ id: c.id, reason: `Live DOM check failed: ${JSON.stringify(c)}` });
    }
  }

  expect(mismatches, `Pre-apply semantic target verification failed for ${fixtureId}`).toEqual([]);
  return { referencedIds, verifiedCount: selectorsToCheck.length };
}

async function snapshotDomBaseline(page, selectors) {
  return page.evaluate((sels) => {
    window.__p43bRefs = sels.map((sel) => document.querySelector(sel));
    const root = document.documentElement;
    return {
      text: document.body.textContent.replace(/\s+/g, ' ').trim(),
      links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute('href'),
      })),
      images: Array.from(document.querySelectorAll('img')).map((img) => ({
        id: img.id || '',
        src: img.getAttribute('src') || '',
        alt: img.getAttribute('alt') || '',
      })),
      controls: Array.from(document.querySelectorAll('button, input, select, textarea')).map((el) => ({
        tag: el.localName,
        id: el.id || '',
        type: el.getAttribute('type') || '',
        name: el.getAttribute('name') || '',
        cls: el.getAttribute('class'),
        disabled: Boolean(el.disabled),
      })),
      attrsBySelector: Object.fromEntries(sels.map((sel) => {
        const el = document.querySelector(sel);
        return [sel, {
          hasStyle: el.hasAttribute('style'),
          styleValue: el.getAttribute('style'),
          hasClass: el.hasAttribute('class'),
          classValue: el.getAttribute('class'),
        }];
      })),
      rootHasStyle: root.hasAttribute('style'),
      rootStyleValue: root.getAttribute('style'),
      rootColorScheme: root.style.colorScheme,
      mainChildren: Array.from(document.getElementById('main')?.children || []).map((el) => el.id),
      storyChildren: Array.from(document.getElementById('story')?.children || []).map((el) => el.id),
      relatedChildren: Array.from(document.getElementById('related')?.children || []).map((el) => el.id || el.localName),
      heroChildren: Array.from(document.getElementById('hero')?.children || []).map((el) => el.id),
    };
  }, selectors);
}

const BORDER_SIDE_OVERRIDE_PROPS = Object.freeze({
  borderTop: 'top',
  borderRight: 'right',
  borderBottom: 'bottom',
  borderLeft: 'left',
});

function resolveBorderVarTokens(raw, cssVars) {
  return String(raw).trim().replace(/var\((--[a-zA-Z0-9_-]+)\)/g, (_, name) => {
    if (Object.prototype.hasOwnProperty.call(cssVars, name)) {
      return String(cssVars[name]).trim();
    }
    throw new Error(`Unresolved CSS variable in border assertion: ${name}`);
  });
}

function parseExpectedBorderShorthand(raw, cssVars) {
  const resolved = resolveBorderVarTokens(raw, cssVars);
  const match = resolved.match(/^(\d+(?:\.\d+)?px)\s+(solid|dashed|dotted|double|none)\s+(.+)$/);
  if (!match) {
    throw new Error(`Unsupported border shorthand format in assertion: "${resolved}"`);
  }
  return { width: match[1], style: match[2], color: match[3].trim() };
}

async function verifyInlinePlannedStylesAndGlobals(page, fixtureId, plan) {
  const table = EXPECTED_TARGETS[fixtureId];
  const cssVarsMap = plan.global?.cssVariables || {};
  const containerSelectorById = {};
  for (const op of plan.operations || []) {
    if (op.op === 'group' && op.containerId && Array.isArray(op.targets) && op.targets.length > 0) {
      const firstChildSel = table[op.targets[0]]?.selector;
      if (firstChildSel) {
        containerSelectorById[op.containerId] = {
          tag: op.tag,
          firstChildSelector: firstChildSel,
          expectedChildSelectors: op.targets.map((tid) => table[tid]?.selector),
        };
      }
    }
  }

  const styleChecks = (plan.operations || [])
    .filter((op) => op.op === 'style' && op.set)
    .map((op) => {
      const entries = Object.entries(op.set);
      const borderIdx = entries.findIndex(([prop]) => prop === 'border');
      const hasLaterSideOverride = borderIdx !== -1 && entries.slice(borderIdx + 1).some(
        ([prop]) => Object.prototype.hasOwnProperty.call(BORDER_SIDE_OVERRIDE_PROPS, prop)
      );
      let expectedBorderSides = null;
      if (hasLaterSideOverride) {
        const base = parseExpectedBorderShorthand(entries[borderIdx][1], cssVarsMap);
        expectedBorderSides = { top: { ...base }, right: { ...base }, bottom: { ...base }, left: { ...base } };
        for (let i = borderIdx + 1; i < entries.length; i++) {
          const [prop, value] = entries[i];
          const side = BORDER_SIDE_OVERRIDE_PROPS[prop];
          if (side) {
            expectedBorderSides[side] = parseExpectedBorderShorthand(value, cssVarsMap);
          }
        }
      }
      return {
        operationId: op.operationId,
        targetId: op.targetId,
        selector: op.targetId.startsWith('e') ? table[op.targetId]?.selector : null,
        containerMeta: op.targetId.startsWith('c') ? containerSelectorById[op.targetId] : null,
        expectedBorderSides,
        props: entries.map(([prop, value]) => ({
          camel: prop,
          kebab: camelToKebab(prop),
          expectedValue: String(value),
          skipInlineSerialization: prop === 'border' && hasLaterSideOverride,
        })),
      };
    });

  const globalVars = Object.entries(cssVarsMap);
  const expectedColorScheme = plan.global?.colorScheme || null;

  return page.evaluate(({ styleChecks, globalVars, expectedColorScheme, containerSelectorById }) => {
    const missingProps = [];
    const borderSideMismatches = [];
    const borderSideResults = [];
    let checkedPropCount = 0;
    let overriddenBorderCount = 0;

    for (const check of styleChecks) {
      let el = null;
      if (check.selector) {
        el = document.querySelector(check.selector);
      } else if (check.containerMeta) {
        const firstChild = document.querySelector(check.containerMeta.firstChildSelector);
        el = firstChild ? firstChild.parentElement : null;
      }
      if (!el) {
        missingProps.push({ operationId: check.operationId, targetId: check.targetId, reason: 'Target element not found' });
        continue;
      }
      for (const p of check.props) {
        if (p.skipInlineSerialization) {
          continue;
        }
        checkedPropCount++;
        const actualInline = el.style.getPropertyValue(p.kebab);
        if (!actualInline) {
          missingProps.push({
            operationId: check.operationId,
            targetId: check.targetId,
            camel: p.camel,
            kebab: p.kebab,
            expectedValue: p.expectedValue,
            actualInline,
          });
        }
      }
      if (check.expectedBorderSides) {
        overriddenBorderCount++;
        const cs = getComputedStyle(el);
        const sides = [
          ['top', cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
          ['right', cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
          ['bottom', cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
          ['left', cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
        ];
        const actualSides = {};
        for (const [side, width, style, color] of sides) {
          const expected = check.expectedBorderSides[side];
          actualSides[side] = { width, style, color };
          if (width !== expected.width || style !== expected.style || color !== expected.color) {
            borderSideMismatches.push({
              operationId: check.operationId,
              targetId: check.targetId,
              side,
              expected,
              actual: actualSides[side],
            });
          }
        }
        borderSideResults.push({
          operationId: check.operationId,
          targetId: check.targetId,
          inlineBorder: el.style.getPropertyValue('border'),
          actualSides,
        });
      }
    }

    const rootStyle = document.documentElement.style;
    const missingGlobalVars = [];
    for (const [k, v] of globalVars) {
      const actual = rootStyle.getPropertyValue(k).trim();
      if (!actual) missingGlobalVars.push({ name: k, expected: v, actual });
    }

    const wrappers = Object.entries(containerSelectorById).map(([cid, meta]) => {
      const firstChild = document.querySelector(meta.firstChildSelector);
      const wrapper = firstChild ? firstChild.parentElement : null;
      const expectedEls = meta.expectedChildSelectors.map((sel) => document.querySelector(sel));
      const actualChildren = wrapper ? Array.from(wrapper.children) : [];
      return {
        containerId: cid,
        tagMatches: Boolean(wrapper && wrapper.localName === meta.tag),
        actualTag: wrapper ? wrapper.localName : null,
        expectedTag: meta.tag,
        exactChildrenOrder: Boolean(
          wrapper &&
          actualChildren.length === expectedEls.length &&
          expectedEls.every((el, idx) => actualChildren[idx] === el)
        ),
        wrapperRect: wrapper ? wrapper.getBoundingClientRect().toJSON() : null,
        display: wrapper ? getComputedStyle(wrapper).display : null,
        background: wrapper ? wrapper.style.getPropertyValue('background') : null,
        backgroundImage: wrapper ? getComputedStyle(wrapper).backgroundImage : null,
      };
    });

    return {
      checkedPropCount,
      missingProps,
      overriddenBorderCount,
      borderSideMismatches,
      borderSideResults,
      globalVarCount: globalVars.length,
      missingGlobalVars,
      expectedColorScheme,
      actualColorScheme: rootStyle.colorScheme,
      wrappers,
      bodyWebkitFontSmoothing: document.body.style.getPropertyValue('-webkit-font-smoothing'),
      bodyUnprefixedWebkitFontSmoothing: document.body.style.getPropertyValue('webkit-font-smoothing'),
    };
  }, { styleChecks, globalVars, expectedColorScheme, containerSelectorById });
}

async function measureOverflowAndZeroSize(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const horizontalOverflow = doc.scrollWidth > window.innerWidth;
    const zeroSizeVisible = [];
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (['SCRIPT', 'STYLE'].includes(el.tagName)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        zeroSizeVisible.push({ tag: el.localName, id: el.id || '', width: r.width, height: r.height });
      }
    }
    return {
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: doc.scrollHeight,
      innerHeight: window.innerHeight,
      horizontalOverflow,
      zeroSizeVisible,
    };
  });
}

async function measureContrastPairs(page, pairs) {
  return page.evaluate((pairSpecs) => {
    const parseRgba = (str) => {
      const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(String(str || '').trim());
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    };
    const relLum = ({ r, g, b }) => {
      const chan = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
    };
    const contrastRatio = (c1, c2) => {
      const l1 = relLum(c1);
      const l2 = relLum(c2);
      return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
    };

    return pairSpecs.map((spec) => {
      const fgEl = document.querySelector(spec.fg);
      const bgEl = document.querySelector(spec.bg);
      if (!fgEl || !bgEl) {
        return { label: spec.label, status: 'inconclusive', ratio: null, reason: 'Element not found' };
      }
      const fgCs = getComputedStyle(fgEl);
      const bgCs = getComputedStyle(bgEl);
      if (bgCs.backgroundImage && bgCs.backgroundImage !== 'none') {
        return {
          label: spec.label,
          status: 'inconclusive',
          ratio: null,
          fgColor: fgCs.color,
          bgImage: bgCs.backgroundImage,
          reason: 'Gradient or image background cannot be reduced to a single opaque RGB color',
        };
      }
      const fg = parseRgba(fgCs.color);
      const bg = parseRgba(bgCs.backgroundColor);
      if (!fg || !bg || fg.a < 1 || bg.a < 1) {
        return {
          label: spec.label,
          status: 'inconclusive',
          ratio: null,
          fgColor: fgCs.color,
          bgColor: bgCs.backgroundColor,
          reason: 'Translucent or unparsed color value',
        };
      }
      const ratio = contrastRatio(fg, bg);
      return {
        label: spec.label,
        status: 'measured',
        ratio,
        aaNormal: ratio >= 4.5,
        aaLarge: ratio >= 3.0,
        fgColor: fgCs.color,
        bgColor: bgCs.backgroundColor,
      };
    });
  }, pairs);
}

function getGroupAnchorSelectors(fixtureId, plan) {
  const table = EXPECTED_TARGETS[fixtureId];
  return (plan.operations || [])
    .filter((op) => op.op === 'group' && Array.isArray(op.targets) && op.targets.length > 0)
    .map((op) => table[op.targets[0]]?.selector)
    .filter(Boolean);
}

async function captureTextPreservationSnapshot(page, trackedSelectors, groupAnchorSelectors) {
  return page.evaluate(({ sels, anchorSels }) => {
    const excludedAncestors = new Set();
    for (const sel of anchorSels) {
      let cur = document.querySelector(sel)?.parentElement || null;
      while (cur) {
        excludedAncestors.add(cur);
        if (cur === document.body) break;
        cur = cur.parentElement;
      }
    }
    window.__p43bExcludedParentEls = excludedAncestors;

    const nodes = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!node.parentElement) return NodeFilter.FILTER_REJECT;
          if (node.parentElement.closest('script')) return NodeFilter.FILTER_REJECT;
          return node.nodeValue.trim() !== '' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
      }
    );
    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current);
    }
    window.__p43bTextNodes = nodes;

    const nonRegroupedTextBySelector = {};
    const excludedParentSelectors = [];
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (el && excludedAncestors.has(el)) {
        excludedParentSelectors.push(sel);
        continue;
      }
      nonRegroupedTextBySelector[sel] = el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    }

    const bodyClone = document.body.cloneNode(true);
    bodyClone.querySelectorAll('script').forEach((s) => s.remove());
    const bodyTextStrippedNoScript = bodyClone.textContent.replace(/\s+/g, '');

    return {
      textNodeValues: nodes.map((n) => n.nodeValue),
      textNodeCount: nodes.length,
      excludedParentSelectors,
      nonRegroupedElementCount: Object.keys(nonRegroupedTextBySelector).length,
      nonRegroupedTextBySelector,
      bodyTextStrippedNoScript,
    };
  }, { sels: trackedSelectors, anchorSels: groupAnchorSelectors });
}

async function verifyTextPreservationAfterApply(page, trackedSelectors) {
  return page.evaluate((sels) => {
    const excludedAncestors = window.__p43bExcludedParentEls || new Set();
    const beforeNodes = Array.isArray(window.__p43bTextNodes) ? window.__p43bTextNodes : [];

    const afterNodes = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!node.parentElement) return NodeFilter.FILTER_REJECT;
          if (node.parentElement.closest('script')) return NodeFilter.FILTER_REJECT;
          return node.nodeValue.trim() !== '' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
      }
    );
    let current;
    while ((current = walker.nextNode())) {
      afterNodes.push(current);
    }

    const textNodeIdentityPreserved =
      afterNodes.length === beforeNodes.length &&
      afterNodes.every((n, i) => n === beforeNodes[i]);

    const nonRegroupedTextBySelector = {};
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (el && excludedAncestors.has(el)) continue;
      nonRegroupedTextBySelector[sel] = el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    }

    const bodyClone = document.body.cloneNode(true);
    bodyClone.querySelectorAll('script').forEach((s) => s.remove());
    const bodyTextStrippedNoScript = bodyClone.textContent.replace(/\s+/g, '');

    return {
      textNodeValues: afterNodes.map((n) => n.nodeValue),
      textNodeCount: afterNodes.length,
      textNodeIdentityPreserved,
      nonRegroupedTextBySelector,
      bodyTextStrippedNoScript,
    };
  }, trackedSelectors);
}

test('P4.3b Replay [editorial]: saved smoke plan apply, layout/visual/preservation verification, and clean undo', async ({ page }) => {
  const fixture = getFixtureById('editorial');
  const saved = await loadSavedSmokeCase('editorial');

  // Verify fixture matches saved smoke fixtureHash and explicitly mark reconstructed input.
  expect(saved.artifactMeta.reconstructedFromLogs).toBe(true);
  expect(saved.artifactMeta.exactOriginalMatch).toBe(false);
  expect(computeFixtureHash(fixture)).toEqual(saved.fixtureEntry.fixtureHash);
  expect(saved.preparedResult.executable).toBe(true);
  expect(saved.reviewBp.source).toBe('legacy-missing-snapshot');
  expect(saved.reviewBp.requiresReinspection).toBe(true);

  await setupPage(page, fixture);

  const trackedSelectors = Object.values(EXPECTED_TARGETS.editorial).map((t) => t.selector);
  const before = await snapshotDomBaseline(page, trackedSelectors);

  // Fresh INSPECT_PAGE + strict pre-apply semantic target verification (before click mutates #bm-count from 0 -> 1)
  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(ins.success).toBe(true);
  const targetCheck = await verifySemanticTargetsBeforeApply(page, 'editorial', ins.data, saved.plan);

  // Pre-apply interaction (text-only update; preserves registry element identity, epoch, and host for Apply)
  await page.click('#bookmark-btn');
  await expect(page.locator('#bm-count')).toHaveText('1');
  const textBeforeApply = await captureTextPreservationSnapshot(
    page,
    trackedSelectors,
    getGroupAnchorSelectors('editorial', saved.plan)
  );

  // Real V3 APPLY_MIXED_PLAN execution
  const applyRes = await page.evaluate(({ plan, expectedEpoch, expectedHost }) => (
    window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: { plan, expectedEpoch, expectedHost },
    })
  ), { plan: saved.plan, expectedEpoch: ins.data.meta.epoch, expectedHost: ins.data.meta.host });

  const opCounts = countOpStatuses(applyRes.report?.results);
  expect(applyRes.success).toBe(true);
  expect(applyRes.status).toBe('applied');
  expect(opCounts.failed).toBe(0);
  expect(opCounts.skipped).toBe(0);
  expect(applyRes.undoDepth).toBe(1);

  const inlineAndGlobals = await verifyInlinePlannedStylesAndGlobals(page, 'editorial', saved.plan);
  expect(inlineAndGlobals.missingProps).toEqual([]);
  expect(inlineAndGlobals.overriddenBorderCount).toBe(3);
  expect(inlineAndGlobals.borderSideMismatches).toEqual([]);
  expect(inlineAndGlobals.missingGlobalVars).toEqual([]);
  expect(inlineAndGlobals.actualColorScheme).toBe('light');
  expect(inlineAndGlobals.bodyWebkitFontSmoothing).toBe('antialiased');
  expect(inlineAndGlobals.bodyUnprefixedWebkitFontSmoothing).toBe('');
  expect(opCounts.noop).toBe(0);

  for (const w of inlineAndGlobals.wrappers) {
    expect(w.tagMatches).toBe(true);
    expect(w.exactChildrenOrder).toBe(true);
  }

  // Editorial-specific layout, sticky header/rail, SVG illustration, and bookmark spacing measurements
  const layout = await page.evaluate(async () => {
    const main = document.getElementById('main');
    const header = document.getElementById('site-header');
    const story = document.getElementById('story');
    const aside = document.getElementById('related');
    const img = document.getElementById('hero-img');
    const bm = document.getElementById('bookmark-btn');
    const headerRect = header.getBoundingClientRect();
    const storyRect = story.getBoundingClientRect();
    const asideRect = aside.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    const bmRect = bm.getBoundingClientRect();
    const headerCs = getComputedStyle(header);
    const asideCs = getComputedStyle(aside);
    const imgCs = getComputedStyle(img);

    // Measure sticky positioning after scrolling slightly down (if scrollable)
    window.scrollTo(0, 200);
    await new Promise((r) => requestAnimationFrame(r));
    const headerAfterScroll = header.getBoundingClientRect();
    const asideAfterScroll = aside.getBoundingClientRect();
    const stickyOverlapAfterScroll = headerAfterScroll.bottom > asideAfterScroll.top;
    window.scrollTo(0, 0);

    return {
      mainDisplay: getComputedStyle(main).display,
      mainGridTemplateColumns: getComputedStyle(main).gridTemplateColumns,
      twoColumn: storyRect.right < asideRect.left && Math.abs(storyRect.top - asideRect.top) < 2,
      headerPosition: headerCs.position,
      headerTop: headerCs.top,
      headerMaxWidth: headerCs.maxWidth,
      headerBackdropFilter: headerCs.backdropFilter,
      headerWidth: headerRect.width,
      asidePosition: asideCs.position,
      asideTop: asideCs.top,
      headerAfterScrollTop: headerAfterScroll.top,
      asideAfterScrollTop: asideAfterScroll.top,
      stickyOverlapAfterScroll,
      imgNatural: { width: img.naturalWidth, height: img.naturalHeight },
      imgRendered: { width: Math.round(imgRect.width * 10) / 10, height: Math.round(imgRect.height * 10) / 10 },
      imgObjectFit: imgCs.objectFit,
      imgMaxHeight: imgCs.maxHeight,
      imgCroppedVertically: (img.naturalWidth > 0 && img.naturalHeight > 0)
        ? Math.abs((imgRect.width / imgRect.height) - (img.naturalWidth / img.naturalHeight)) > 0.02
        : null,
      bookmarkDisplay: getComputedStyle(bm).display,
      bookmarkGap: getComputedStyle(bm).gap,
      bookmarkWidth: Math.round(bmRect.width * 10) / 10,
    };
  });
  expect(layout.mainDisplay).toBe('grid');
  expect(layout.twoColumn).toBe(true);
  expect(layout.headerPosition).toBe('sticky');
  expect(layout.asidePosition).toBe('sticky');

  const overflow = await measureOverflowAndZeroSize(page);
  expect(overflow.horizontalOverflow).toBe(false);

  const contrast = await measureContrastPairs(page, [
    { label: 'article body text', fg: '#p1', bg: '#story' },
    { label: 'headline on article', fg: '#headline', bg: '#story' },
    { label: 'byline on article', fg: '#meta', bg: '#story' },
    { label: 'subhead on article', fg: '#subhead', bg: '#story' },
    { label: 'related heading on rail', fg: '#related > h3', bg: '#related' },
    { label: 'related link on card', fg: '#rel-1', bg: '#rel-1' },
    { label: 'bookmark button', fg: '#bookmark-btn', bg: '#bookmark-btn' },
    { label: 'bookmark count pill', fg: '#bm-count', bg: '#bm-count' },
  ]);

  // Preservation checks (non-whitespace Text node identity/values, non-regrouped elements, stripped body text, links, images, element identity)
  const textAfterApply = await verifyTextPreservationAfterApply(page, trackedSelectors);
  const preservation = await page.evaluate((sels) => ({
    links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
    images: Array.from(document.querySelectorAll('img')).map((img) => ({ id: img.id || '', src: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '' })),
    identityPreserved: sels.every((sel, i) => document.querySelector(sel) === window.__p43bRefs[i]),
  }), trackedSelectors);
  expect(textAfterApply.textNodeCount).toBe(textBeforeApply.textNodeCount);
  expect(textAfterApply.textNodeIdentityPreserved).toBe(true);
  expect(textAfterApply.textNodeValues).toEqual(textBeforeApply.textNodeValues);
  expect(textAfterApply.nonRegroupedTextBySelector).toEqual(textBeforeApply.nonRegroupedTextBySelector);
  expect(textAfterApply.bodyTextStrippedNoScript).toBe(textBeforeApply.bodyTextStrippedNoScript);
  expect(preservation.links).toEqual(before.links);
  expect(preservation.images).toEqual(before.images);
  expect(preservation.images[0].src).toBe(SVG_PLACEHOLDER);
  expect(preservation.identityPreserved).toBe(true);
  preservation.textChecks = {
    textNodeCount: textAfterApply.textNodeCount,
    textNodeIdentityPreserved: textAfterApply.textNodeIdentityPreserved,
    nonRegroupedElementCount: textBeforeApply.nonRegroupedElementCount,
    excludedParentSelectors: textBeforeApply.excludedParentSelectors,
  };

  // Post-apply interaction check
  await page.click('#bookmark-btn');
  await expect(page.locator('#bm-count')).toHaveText('2');

  // Full UNDO_LAST verification
  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.undoDepth).toBe(0);
  expect(undoRes.report.conflictCount).toBe(0);
  expect(undoRes.report.failedCount).toBe(0);
  expect(undoRes.report.hasResidualUndoRecord).toBe(false);

  const undone = await page.evaluate(({ sels, globalVarNames }) => {
    const root = document.documentElement;
    return {
      mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
      storyChildren: Array.from(document.getElementById('story').children).map((el) => el.id),
      relatedChildren: Array.from(document.getElementById('related').children).map((el) => el.id || el.localName),
      identityPreserved: sels.every((sel, i) => document.querySelector(sel) === window.__p43bRefs[i]),
      attrsBySelector: Object.fromEntries(sels.map((sel) => {
        const el = document.querySelector(sel);
        return [sel, {
          hasStyle: el.hasAttribute('style'),
          styleValue: el.getAttribute('style'),
          hasClass: el.hasAttribute('class'),
          classValue: el.getAttribute('class'),
        }];
      })),
      rootHasStyle: root.hasAttribute('style'),
      rootStyleValue: root.getAttribute('style'),
      rootColorScheme: root.style.colorScheme,
      remainingGlobalVars: globalVarNames.filter((k) => root.style.getPropertyValue(k) !== ''),
      links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
      images: Array.from(document.querySelectorAll('img')).map((img) => ({ id: img.id || '', src: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '' })),
      emptyStyleAttrs: Array.from(document.querySelectorAll('*')).filter((el) => el.hasAttribute('style') && el.getAttribute('style').trim() === '').map((el) => el.id || el.localName),
    };
  }, { sels: trackedSelectors, globalVarNames: Object.keys(saved.plan.global?.cssVariables || {}) });

  expect(undone.mainChildren).toEqual(before.mainChildren);
  expect(undone.storyChildren).toEqual(before.storyChildren);
  expect(undone.relatedChildren).toEqual(before.relatedChildren);
  expect(undone.identityPreserved).toBe(true);
  expect(undone.attrsBySelector).toEqual(before.attrsBySelector);
  expect(undone.rootHasStyle).toBe(before.rootHasStyle);
  expect(undone.rootStyleValue).toBe(before.rootStyleValue);
  expect(undone.rootColorScheme).toBe(before.rootColorScheme);
  expect(undone.remainingGlobalVars).toEqual([]);
  expect(undone.emptyStyleAttrs).toEqual([]);
  expect(undone.links).toEqual(before.links);
  expect(undone.images).toEqual(before.images);

  // Post-undo interaction check
  await page.click('#bookmark-btn');
  await expect(page.locator('#bm-count')).toHaveText('3');

  console.log('P4.3b[editorial]:', JSON.stringify({
    replayInputCaveat: {
      reconstructedFromLogs: saved.artifactMeta.reconstructedFromLogs,
      exactOriginalMatch: saved.artifactMeta.exactOriginalMatch,
      omittedOriginalBytes: saved.artifactMeta.omittedOriginalBytes?.editorial ?? null,
      missingFields: saved.artifactMeta.missingFields,
      blueprintSource: saved.reviewBp.source,
      legacyBlueprintHash: saved.reviewBp.legacyBlueprintHash,
      cryptographicEquivalence: false,
    },
    targetCheck,
    apply: { success: applyRes.success, status: applyRes.status, created: applyRes.createdCount, moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount, opCounts },
    inlineAndGlobals: { checkedPropCount: inlineAndGlobals.checkedPropCount, missingProps: inlineAndGlobals.missingProps, overriddenBorderCount: inlineAndGlobals.overriddenBorderCount, borderSideResults: inlineAndGlobals.borderSideResults, missingGlobalVars: inlineAndGlobals.missingGlobalVars, colorScheme: inlineAndGlobals.actualColorScheme, webkitFontSmoothing: inlineAndGlobals.bodyWebkitFontSmoothing, wrappers: inlineAndGlobals.wrappers },
    layout,
    overflow,
    contrast,
    preservation,
    undo: { success: undoRes.success, status: undoRes.status, restoredCount: undoRes.report.restoredCount, conflictCount: undoRes.report.conflictCount, failedCount: undoRes.report.failedCount, hasResidualUndoRecord: undoRes.report.hasResidualUndoRecord, undoDepth: undoRes.undoDepth, emptyStyleAttrs: undone.emptyStyleAttrs },
  }, null, 2));
});

test('P4.3b Replay [landing]: saved smoke plan apply, background var() shorthands, contrast/layout checks, and clean undo', async ({ page }) => {
  const fixture = getFixtureById('landing');
  const saved = await loadSavedSmokeCase('landing');

  // Verify fixture matches saved smoke fixtureHash and explicitly mark reconstructed input.
  expect(saved.artifactMeta.reconstructedFromLogs).toBe(true);
  expect(saved.artifactMeta.exactOriginalMatch).toBe(false);
  expect(computeFixtureHash(fixture)).toEqual(saved.fixtureEntry.fixtureHash);
  expect(saved.preparedResult.executable).toBe(true);
  expect(saved.reviewBp.source).toBe('legacy-missing-snapshot');
  expect(saved.reviewBp.requiresReinspection).toBe(true);

  await setupPage(page, fixture);

  const trackedSelectors = Object.values(EXPECTED_TARGETS.landing).map((t) => t.selector);
  const before = await snapshotDomBaseline(page, trackedSelectors);

  // Fresh INSPECT_PAGE + strict pre-apply semantic target verification (before click mutates #cta-count from 0 -> 1)
  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  expect(ins.success).toBe(true);
  const targetCheck = await verifySemanticTargetsBeforeApply(page, 'landing', ins.data, saved.plan);

  // Pre-apply interaction (text-only update; preserves registry element identity, epoch, and host for Apply)
  await page.click('#hero-cta');
  await expect(page.locator('#cta-count')).toHaveText('1');
  const textBeforeApply = await captureTextPreservationSnapshot(
    page,
    trackedSelectors,
    getGroupAnchorSelectors('landing', saved.plan)
  );

  // Real V3 APPLY_MIXED_PLAN execution
  const applyRes = await page.evaluate(({ plan, expectedEpoch, expectedHost }) => (
    window.__sendContentMessage({
      type: 'APPLY_MIXED_PLAN',
      payload: { plan, expectedEpoch, expectedHost },
    })
  ), { plan: saved.plan, expectedEpoch: ins.data.meta.epoch, expectedHost: ins.data.meta.host });

  const opCounts = countOpStatuses(applyRes.report?.results);
  expect(applyRes.success).toBe(true);
  expect(applyRes.status).toBe('applied');
  expect(opCounts.failed).toBe(0);
  expect(opCounts.skipped).toBe(0);
  expect(applyRes.undoDepth).toBe(1);

  const inlineAndGlobals = await verifyInlinePlannedStylesAndGlobals(page, 'landing', saved.plan);
  expect(inlineAndGlobals.missingProps).toEqual([]);
  expect(inlineAndGlobals.overriddenBorderCount).toBe(3);
  expect(inlineAndGlobals.borderSideMismatches).toEqual([]);
  expect(inlineAndGlobals.missingGlobalVars).toEqual([]);
  expect(inlineAndGlobals.actualColorScheme).toBe('dark');
  expect(inlineAndGlobals.bodyWebkitFontSmoothing).toBe('antialiased');
  expect(inlineAndGlobals.bodyUnprefixedWebkitFontSmoothing).toBe('');
  expect(opCounts.noop).toBe(0);

  for (const w of inlineAndGlobals.wrappers) {
    expect(w.tagMatches).toBe(true);
    expect(w.exactChildrenOrder).toBe(true);
  }

  // Landing-specific background shorthand gradients, 3-col feature grid, gutters, proof/CTA band, and CTA spacing
  const layout = await page.evaluate(() => {
    const main = document.getElementById('main');
    const header = document.getElementById('lp-header');
    const hero = document.getElementById('hero');
    const f1 = document.getElementById('feat-1');
    const f2 = document.getElementById('feat-2');
    const f3 = document.getElementById('feat-3');
    const quote = document.getElementById('quote');
    const bottomCta = document.getElementById('bottom-cta');
    const heroLink = document.getElementById('hero-link');
    const heroCta = document.getElementById('hero-cta');

    const c1 = f1.parentElement;
    const c2 = quote.parentElement;
    const c3 = heroLink.parentElement;
    const mainRect = main.getBoundingClientRect();
    const heroRect = hero.getBoundingClientRect();
    const c1Rect = c1.getBoundingClientRect();
    const c2Rect = c2.getBoundingClientRect();
    const f1Rect = f1.getBoundingClientRect();
    const f2Rect = f2.getBoundingClientRect();
    const f3Rect = f3.getBoundingClientRect();
    const quoteRect = quote.getBoundingClientRect();
    const bottomRect = bottomCta.getBoundingClientRect();

    return {
      headerPosition: getComputedStyle(header).position,
      headerBackdropFilter: getComputedStyle(header).backdropFilter,
      heroFullWidth: Math.abs(heroRect.width - mainRect.width) < 2,
      heroBackgroundInline: hero.style.getPropertyValue('background'),
      heroBackgroundImageComputed: getComputedStyle(hero).backgroundImage,
      c1Width: Math.round(c1Rect.width * 10) / 10,
      c1SideGutterLeft: Math.round((c1Rect.left - mainRect.left) * 10) / 10,
      c1SideGutterRight: Math.round((mainRect.right - c1Rect.right) * 10) / 10,
      featuresGrid3Col: f1Rect.right < f2Rect.left && f2Rect.right < f3Rect.left && Math.abs(f1Rect.top - f3Rect.top) < 2,
      c2BackgroundInline: c2.style.getPropertyValue('background'),
      c2BackgroundImageComputed: getComputedStyle(c2).backgroundImage,
      c2Width: Math.round(c2Rect.width * 10) / 10,
      c2SideGutterLeft: Math.round((c2Rect.left - mainRect.left) * 10) / 10,
      c2SideGutterRight: Math.round((mainRect.right - c2Rect.right) * 10) / 10,
      proofBand2Col: quoteRect.right < bottomRect.left,
      ctaClusterDisplay: getComputedStyle(c3).display,
      ctaLinkLeft: heroLink.getBoundingClientRect().left,
      ctaButtonLeft: heroCta.getBoundingClientRect().left,
      heroCtaDisplay: getComputedStyle(heroCta).display,
      heroCtaGap: getComputedStyle(heroCta).gap,
      nestedSectionInC2: c2.localName === 'section' && bottomCta.localName === 'section',
    };
  });
  expect(layout.heroFullWidth).toBe(true);
  expect(layout.heroBackgroundInline).toContain('var(--bg-hero)');
  expect(layout.heroBackgroundImageComputed).toContain('gradient');
  expect(layout.c2BackgroundInline).toContain('var(--bg-band)');
  expect(layout.c2BackgroundImageComputed).toContain('gradient');
  expect(layout.featuresGrid3Col).toBe(true);
  expect(layout.proofBand2Col).toBe(true);

  const overflow = await measureOverflowAndZeroSize(page);
  expect(overflow.horizontalOverflow).toBe(false);

  const contrast = await measureContrastPairs(page, [
    { label: 'hero title on hero gradient', fg: '#hero-title', bg: '#hero' },
    { label: 'hero subtitle on hero gradient', fg: '#hero-sub', bg: '#hero' },
    { label: 'feature title on card', fg: '#feat-1 > h3', bg: '#feat-1' },
    { label: 'feature muted text on card', fg: '#feat-1 > p', bg: '#feat-1' },
    { label: 'primary hero CTA button', fg: '#hero-cta', bg: '#hero-cta' },
    { label: 'bottom CTA heading on elevated card', fg: '#bottom-cta > h2', bg: '#bottom-cta' },
    { label: 'bottom Start Free button', fg: '#bottom-btn', bg: '#bottom-btn' },
  ]);

  // Preservation checks (non-whitespace Text node identity/values, non-regrouped elements, stripped body text, links, element identity)
  const textAfterApply = await verifyTextPreservationAfterApply(page, trackedSelectors);
  const preservation = await page.evaluate((sels) => ({
    links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
    identityPreserved: sels.every((sel, i) => document.querySelector(sel) === window.__p43bRefs[i]),
  }), trackedSelectors);
  expect(textAfterApply.textNodeCount).toBe(textBeforeApply.textNodeCount);
  expect(textAfterApply.textNodeIdentityPreserved).toBe(true);
  expect(textAfterApply.textNodeValues).toEqual(textBeforeApply.textNodeValues);
  expect(textAfterApply.nonRegroupedTextBySelector).toEqual(textBeforeApply.nonRegroupedTextBySelector);
  expect(textAfterApply.bodyTextStrippedNoScript).toBe(textBeforeApply.bodyTextStrippedNoScript);
  expect(preservation.links).toEqual(before.links);
  expect(preservation.identityPreserved).toBe(true);
  preservation.textChecks = {
    textNodeCount: textAfterApply.textNodeCount,
    textNodeIdentityPreserved: textAfterApply.textNodeIdentityPreserved,
    nonRegroupedElementCount: textBeforeApply.nonRegroupedElementCount,
    excludedParentSelectors: textBeforeApply.excludedParentSelectors,
  };

  // Post-apply interaction check
  await page.click('#bottom-btn');
  await expect(page.locator('#cta-count')).toHaveText('2');

  // Full UNDO_LAST verification (including `background` shorthand cleanup on #hero)
  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.undoDepth).toBe(0);
  expect(undoRes.report.conflictCount).toBe(0);
  expect(undoRes.report.failedCount).toBe(0);
  expect(undoRes.report.hasResidualUndoRecord).toBe(false);

  const undone = await page.evaluate(({ sels, globalVarNames }) => {
    const root = document.documentElement;
    const hero = document.getElementById('hero');
    const heroBgProps = [];
    for (let i = 0; i < hero.style.length; i++) {
      const name = hero.style[i];
      if (name.startsWith('background')) heroBgProps.push(name);
    }
    return {
      mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
      heroChildren: Array.from(hero.children).map((el) => el.id),
      heroBgValue: hero.style.getPropertyValue('background'),
      heroBgPropsRemaining: heroBgProps,
      identityPreserved: sels.every((sel, i) => document.querySelector(sel) === window.__p43bRefs[i]),
      attrsBySelector: Object.fromEntries(sels.map((sel) => {
        const el = document.querySelector(sel);
        return [sel, {
          hasStyle: el.hasAttribute('style'),
          styleValue: el.getAttribute('style'),
          hasClass: el.hasAttribute('class'),
          classValue: el.getAttribute('class'),
        }];
      })),
      rootHasStyle: root.hasAttribute('style'),
      rootStyleValue: root.getAttribute('style'),
      rootColorScheme: root.style.colorScheme,
      remainingGlobalVars: globalVarNames.filter((k) => root.style.getPropertyValue(k) !== ''),
      links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
      emptyStyleAttrs: Array.from(document.querySelectorAll('*')).filter((el) => el.hasAttribute('style') && el.getAttribute('style').trim() === '').map((el) => el.id || el.localName),
    };
  }, { sels: trackedSelectors, globalVarNames: Object.keys(saved.plan.global?.cssVariables || {}) });

  expect(undone.mainChildren).toEqual(before.mainChildren);
  expect(undone.heroChildren).toEqual(before.heroChildren);
  expect(undone.heroBgValue).toBe('');
  expect(undone.heroBgPropsRemaining).toEqual([]);
  expect(undone.identityPreserved).toBe(true);
  expect(undone.attrsBySelector).toEqual(before.attrsBySelector);
  expect(undone.rootHasStyle).toBe(before.rootHasStyle);
  expect(undone.rootStyleValue).toBe(before.rootStyleValue);
  expect(undone.rootColorScheme).toBe(before.rootColorScheme);
  expect(undone.remainingGlobalVars).toEqual([]);
  expect(undone.emptyStyleAttrs).toEqual([]);
  expect(undone.links).toEqual(before.links);

  // Post-undo interaction check
  await page.click('#hero-cta');
  await expect(page.locator('#cta-count')).toHaveText('3');

  console.log('P4.3b[landing]:', JSON.stringify({
    replayInputCaveat: {
      reconstructedFromLogs: saved.artifactMeta.reconstructedFromLogs,
      exactOriginalMatch: saved.artifactMeta.exactOriginalMatch,
      omittedOriginalBytes: saved.artifactMeta.omittedOriginalBytes?.landing ?? null,
      missingFields: saved.artifactMeta.missingFields,
      blueprintSource: saved.reviewBp.source,
      legacyBlueprintHash: saved.reviewBp.legacyBlueprintHash,
      cryptographicEquivalence: false,
    },
    targetCheck,
    apply: { success: applyRes.success, status: applyRes.status, created: applyRes.createdCount, moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount, opCounts },
    inlineAndGlobals: { checkedPropCount: inlineAndGlobals.checkedPropCount, missingProps: inlineAndGlobals.missingProps, overriddenBorderCount: inlineAndGlobals.overriddenBorderCount, borderSideResults: inlineAndGlobals.borderSideResults, missingGlobalVars: inlineAndGlobals.missingGlobalVars, colorScheme: inlineAndGlobals.actualColorScheme, webkitFontSmoothing: inlineAndGlobals.bodyWebkitFontSmoothing, wrappers: inlineAndGlobals.wrappers },
    layout,
    overflow,
    contrast,
    preservation,
    undo: { success: undoRes.success, status: undoRes.status, restoredCount: undoRes.report.restoredCount, conflictCount: undoRes.report.conflictCount, failedCount: undoRes.report.failedCount, hasResidualUndoRecord: undoRes.report.hasResidualUndoRecord, undoDepth: undoRes.undoDepth, heroBgPropsRemaining: undone.heroBgPropsRemaining, emptyStyleAttrs: undone.emptyStyleAttrs },
  }, null, 2));
});
