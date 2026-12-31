const { test, expect } = require('playwright/test');
const path = require('node:path');
const esbuild = require('esbuild');

// Bundle directly in memory so content/*.bundle.js on disk are NEVER modified in P3.3d.
let cachedBundleCode = null;
function getPrimitivesBundleCode() {
  if (!cachedBundleCode) {
    const build = esbuild.buildSync({
      entryPoints: [path.resolve(__dirname, 'dom-mutation-primitives.js')],
      bundle: true,
      format: 'iife',
      globalName: 'TransformerMutationPrimitives',
      target: 'chrome120',
      write: false,
    });
    cachedBundleCode = build.outputFiles[0].text;
  }
  return cachedBundleCode;
}

const TEST_URL = 'https://cssom-primitives-test.example/';

async function setupPage(page, bodyHtml = '<div id="host"></div>') {
  await page.route(TEST_URL, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body>${bodyHtml}</body></html>`,
    });
  });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto(TEST_URL);
  await page.addScriptTag({ content: getPrimitivesBundleCode() });
}

test('real Chromium: all 26 SUPPORTED_SHORTHAND_PROPERTIES expand, journal, and restore accurately', async ({ page }) => {
  await setupPage(page);

  const report = await page.evaluate(() => {
    const P = globalThis.TransformerMutationPrimitives;
    const readDecls = (el) => {
      const out = {};
      for (let i = 0; i < el.style.length; i++) {
        const name = el.style.item(i);
        out[name] = {
          value: el.style.getPropertyValue(name),
          priority: el.style.getPropertyPriority(name),
        };
      }
      return out;
    };
    const declsEqual = (a, b) => {
      const ak = Object.keys(a).sort();
      const bk = Object.keys(b).sort();
      if (ak.length !== bk.length) return false;
      for (let i = 0; i < ak.length; i++) {
        if (ak[i] !== bk[i]) return false;
        if (a[ak[i]].value !== b[bk[i]].value) return false;
        if (a[ak[i]].priority !== b[bk[i]].priority) return false;
      }
      return true;
    };
    const diffKeys = (a, b) => {
      const all = new Set([...Object.keys(a), ...Object.keys(b)]);
      const diffs = [];
      for (const k of [...all].sort()) {
        const av = a[k] ?? null;
        const bv = b[k] ?? null;
        if (JSON.stringify(av) !== JSON.stringify(bv)) {
          diffs.push({ name: k, before: av, after: bv });
        }
      }
      return diffs;
    };

    const cases = [
      { prop: 'margin', value: '10px 20px', pre: { 'margin-top': '4px' } },
      { prop: 'padding', value: '8px 12px 16px', pre: { 'padding-left': '2px' } },
      { prop: 'border', value: '2px dashed rgb(255, 0, 0)', pre: { 'border-top-color': 'rgb(0, 0, 255)' } },
      { prop: 'borderWidth', value: '1px 2px 3px 4px', pre: { 'border-bottom-width': '9px' } },
      { prop: 'borderStyle', value: 'solid dashed', pre: { 'border-right-style': 'dotted' } },
      { prop: 'borderColor', value: 'rgb(255, 0, 0) rgb(0, 128, 0)', pre: { 'border-left-color': 'rgb(128, 0, 128)' } },
      { prop: 'borderTop', value: '3px double rgb(255, 165, 0)', pre: { 'border-top-color': 'rgb(0, 0, 128)' } },
      { prop: 'borderRight', value: '4px groove rgb(0, 128, 128)', pre: { 'border-right-width': '1px' } },
      { prop: 'borderBottom', value: '5px ridge rgb(165, 42, 42)', pre: { 'border-bottom-style': 'dashed' } },
      { prop: 'borderLeft', value: '6px inset rgb(128, 128, 128)', pre: { 'border-left-color': 'rgb(0, 0, 0)' } },
      { prop: 'borderRadius', value: '4px 8px 12px 16px', pre: { 'border-top-left-radius': '2px' } },
      { prop: 'outline', value: '2px solid rgb(255, 0, 255)', pre: { 'outline-color': 'rgb(0, 255, 255)' } },
      { prop: 'overflow', value: 'hidden auto', pre: { 'overflow-x': 'scroll' } },
      { prop: 'gap', value: '12px 24px', pre: { 'row-gap': '4px' } },
      { prop: 'flex', value: '1 0 200px', pre: { 'flex-grow': '2' } },
      { prop: 'flexFlow', value: 'row wrap', pre: { 'flex-direction': 'column' } },
      { prop: 'placeItems', value: 'center start', pre: { 'align-items': 'stretch' } },
      { prop: 'placeContent', value: 'space-between center', pre: { 'justify-content': 'flex-start' } },
      { prop: 'placeSelf', value: 'end center', pre: { 'align-self': 'auto' } },
      { prop: 'gridColumn', value: '1 / span 2', pre: { 'grid-column-start': '2' } },
      { prop: 'gridRow', value: '2 / 4', pre: { 'grid-row-end': '3' } },
      { prop: 'gridArea', value: '1 / 2 / 3 / 4', pre: { 'grid-row-start': '5' } },
      { prop: 'listStyle', value: 'square inside none', pre: { 'list-style-type': 'disc' } },
      { prop: 'background', value: 'linear-gradient(red, blue) center / cover no-repeat fixed padding-box content-box rgb(10, 20, 30)', pre: { 'background-color': 'rgb(255, 255, 0)' } },
      { prop: 'scrollPadding', value: '10px 20px', pre: { 'scroll-padding-top': '5px' } },
      { prop: 'scrollMargin', value: '15px 25px', pre: { 'scroll-margin-left': '7px' } },
    ];

    const host = document.getElementById('host');
    const results = [];

    for (const c of cases) {
      // Run 1: pre-existing longhand + unrelated declaration
      const el = document.createElement('div');
      host.appendChild(el);
      el.style.setProperty('color', 'rgb(0, 128, 0)');
      for (const [k, v] of Object.entries(c.pre)) {
        el.style.setProperty(k, v);
      }
      const before = readDecls(el);
      const beforeAttr = el.hasAttribute('style');

      const applyRes = P.applyStyleSetPrimitive(el, 'e1', 'site', { [c.prop]: c.value });
      const afterApply = readDecls(el);
      const entry = applyRes.journalEntries[0] ?? null;
      const validEntry = entry ? P.validateVisualJournalEntry(entry).valid : false;

      // Capture exact real DOM diff between before and afterApply
      const actualDiff = diffKeys(before, afterApply);

      const restoreRes = entry ? P.restoreVisualJournalEntry(entry) : null;
      const afterRestore = readDecls(el);
      const afterRestoreAttr = el.hasAttribute('style');
      const exactRestore = declsEqual(before, afterRestore) && beforeAttr === afterRestoreAttr;
      const restoreDiffs = diffKeys(before, afterRestore);

      // Run 2: originally NO style attribute at all
      const cleanEl = document.createElement('div');
      host.appendChild(cleanEl);
      const cleanBeforeAttr = cleanEl.hasAttribute('style');
      const cleanApply = P.applyStyleSetPrimitive(cleanEl, 'e2', 'site', { [c.prop]: c.value });
      const cleanEntry = cleanApply.journalEntries[0] ?? null;
      const cleanRestore = cleanEntry ? P.restoreVisualJournalEntry(cleanEntry) : null;
      const cleanExact =
        cleanRestore?.status === 'restored' &&
        cleanEl.style.length === 0 &&
        cleanEl.hasAttribute('style') === cleanBeforeAttr;

      results.push({
        prop: c.prop,
        applyOk: applyRes.ok,
        journalKind: entry?.kind ?? null,
        validEntry,
        journalPropCount: entry?.kind === 'visualStyleBundle' ? entry.props.length : (entry ? 1 : 0),
        actualDiffCount: actualDiff.length,
        actualDiffNames: actualDiff.map((d) => d.name),
        restoreStatus: restoreRes?.status ?? null,
        exactRestore,
        restoreDiffs,
        cleanExact,
      });

      el.remove();
      cleanEl.remove();
    }

    return {
      supportedList: [...P.SUPPORTED_SHORTHAND_PROPERTIES],
      results,
    };
  });

  // Print structured table for P3.3d report
  console.log('\n=== CHROMIUM SHORTHAND MATRIX ===');
  for (const r of report.results) {
    console.log(
      `${r.prop}: kind=${r.journalKind} valid=${r.validEntry} jCount=${r.journalPropCount}/${r.actualDiffCount} restore=${r.restoreStatus} exact=${r.exactRestore} cleanExact=${r.cleanExact}` +
      (r.restoreDiffs.length ? ` DIFFS=${JSON.stringify(r.restoreDiffs)}` : '')
    );
  }

  expect(report.results.length).toBe(report.supportedList.length);
  for (const r of report.results) {
    expect(r.applyOk, `${r.prop} applyOk`).toBe(true);
    expect(r.validEntry, `${r.prop} validEntry`).toBe(true);
    expect(r.journalPropCount, `${r.prop} captured all diff props`).toBe(r.actualDiffCount);
    expect(r.restoreStatus, `${r.prop} restoreStatus`).toBe('restored');
    expect(r.exactRestore, `${r.prop} exactRestore (${JSON.stringify(r.restoreDiffs)})`).toBe(true);
    expect(r.cleanExact, `${r.prop} cleanExact`).toBe(true);
  }
});

test('real Chromium: CSSOM edge cases (border-image, background-position-x/y, border-radius elliptical, !important, empty style attr)', async ({ page }) => {
  await setupPage(page);

  const out = await page.evaluate(() => {
    const P = globalThis.TransformerMutationPrimitives;
    const host = document.getElementById('host');
    const readDecls = (el) => {
      const m = {};
      for (let i = 0; i < el.style.length; i++) {
        const k = el.style.item(i);
        m[k] = { value: el.style.getPropertyValue(k), priority: el.style.getPropertyPriority(k) };
      }
      return m;
    };
    const equal = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

    // 1. border-image-* side effects from `border` shorthand
    const biEl = document.createElement('div');
    host.appendChild(biEl);
    biEl.style.setProperty('border-image-source', 'url("https://example.invalid/b.png")');
    biEl.style.setProperty('border-image-slice', '10');
    biEl.style.setProperty('border-image-repeat', 'round');
    biEl.style.setProperty('border-top-color', 'rgb(0, 0, 255)');
    const biBefore = readDecls(biEl);
    const biApply = P.applyStyleSetPrimitive(biEl, 'e1', 'site', { border: '1px solid rgb(255, 0, 0)' });
    const biAfterApply = readDecls(biEl);
    const biEntry = biApply.journalEntries[0];
    const biRestore = P.restoreVisualJournalEntry(biEntry);
    const biAfterRestore = readDecls(biEl);

    // 2. background-position-x / background-position-y with `background` and `backgroundPosition`
    const bgEl = document.createElement('div');
    host.appendChild(bgEl);
    bgEl.style.setProperty('background-position-x', '10px');
    bgEl.style.setProperty('background-position-y', '20px');
    bgEl.style.setProperty('background-color', 'rgb(200, 200, 200)');
    const bgBefore = readDecls(bgEl);
    const bgApply1 = P.applyStyleSetPrimitive(bgEl, 'e2', 'site', { background: 'rgb(10, 20, 30)' });
    const bgAfterApply1 = readDecls(bgEl);
    const bgRestore1 = P.restoreVisualJournalEntry(bgApply1.journalEntries[0]);
    const bgAfterRestore1 = readDecls(bgEl);

    const bgApply2 = P.applyStyleSetPrimitive(bgEl, 'e2', 'site', { backgroundPosition: 'right bottom' });
    const bgAfterApply2 = readDecls(bgEl);
    const bgRestore2 = P.restoreVisualJournalEntry(bgApply2.journalEntries[0]);
    const bgAfterRestore2 = readDecls(bgEl);

    // 3. border-radius elliptical slash syntax
    const brEl = document.createElement('div');
    host.appendChild(brEl);
    brEl.style.setProperty('border-top-left-radius', '3px 6px');
    const brBefore = readDecls(brEl);
    const brApply = P.applyStyleSetPrimitive(brEl, 'e3', 'site', { borderRadius: '10px 20px / 5px 15px' });
    const brEntry = brApply.journalEntries[0];
    const brRestore = P.restoreVisualJournalEntry(brEntry);
    const brAfterRestore = readDecls(brEl);

    // 4. Original !important priority preserved and restored accurately
    const impEl = document.createElement('div');
    host.appendChild(impEl);
    impEl.style.setProperty('margin-top', '15px', 'important');
    impEl.style.setProperty('border-top-color', 'rgb(0, 0, 255)', 'important');
    const impBefore = readDecls(impEl);
    const impReject = P.applyStyleSetPrimitive(impEl, 'e4', 'site', { margin: '0 !important' });
    const impApply = P.applyStyleSetPrimitive(impEl, 'e4', 'site', { margin: '0px', border: '1px solid rgb(255, 0, 0)' });
    const impMid = readDecls(impEl);
    const impRestoreResults = [...impApply.journalEntries].reverse().map((e) => P.restoreVisualJournalEntry(e).status);
    const impAfterRestore = readDecls(impEl);

    // 5. Present-but-empty style="" attribute stays present after restore
    const emptyEl = document.createElement('div');
    emptyEl.setAttribute('style', '');
    host.appendChild(emptyEl);
    const emptyApply = P.applyStyleSetPrimitive(emptyEl, 'e5', 'site', { padding: '8px' });
    const emptyRestore = P.restoreVisualJournalEntry(emptyApply.journalEntries[0]);

    return {
      borderImage: {
        hasSourceAfterApply: Boolean(biAfterApply['border-image-source']),
        journalHasBorderImage: biEntry.props.some((p) => p.name.startsWith('border-image')),
        restoreStatus: biRestore.status,
        exactRestore: equal(biBefore, biAfterRestore),
        before: biBefore,
        afterRestore: biAfterRestore,
      },
      backgroundPos: {
        bgJournalKind: bgApply1.journalEntries[0].kind,
        bgPosXAfterApply: bgAfterApply1['background-position-x'] ?? null,
        bgRestore1Status: bgRestore1.status,
        bgExactRestore1: equal(bgBefore, bgAfterRestore1),
        bgPosJournalKind: bgApply2.journalEntries[0].kind,
        bgPosPropNames: bgApply2.journalEntries[0].props?.map((p) => p.name) ?? [bgApply2.journalEntries[0].property],
        bgRestore2Status: bgRestore2.status,
        bgExactRestore2: equal(bgBefore, bgAfterRestore2),
      },
      borderRadius: {
        journalKind: brEntry.kind,
        propCount: brEntry.props?.length ?? 1,
        restoreStatus: brRestore.status,
        exactRestore: equal(brBefore, brAfterRestore),
      },
      important: {
        rejectCode: impReject.error?.code ?? null,
        midMarginTopPri: impMid['margin-top']?.priority ?? null,
        restoreStatuses: impRestoreResults,
        exactRestore: equal(impBefore, impAfterRestore),
      },
      emptyStyleAttr: {
        hadStyleBefore: true,
        hadStyleAfter: emptyEl.hasAttribute('style'),
        restoreStatus: emptyRestore.status,
      },
    };
  });

  console.log('\n=== CHROMIUM EDGE CASES ===\n' + JSON.stringify(out, null, 2));

  expect(out.borderImage.restoreStatus).toBe('restored');
  expect(out.borderImage.exactRestore).toBe(true);
  expect(out.backgroundPos.bgRestore1Status).toBe('restored');
  expect(out.backgroundPos.bgExactRestore1).toBe(true);
  expect(out.backgroundPos.bgRestore2Status).toBe('restored');
  expect(out.backgroundPos.bgExactRestore2).toBe(true);
  expect(out.borderRadius.restoreStatus).toBe('restored');
  expect(out.borderRadius.exactRestore).toBe(true);
  expect(out.important.rejectCode).toBe('INVALID_STYLE_PRIORITY');
  expect(out.important.exactRestore).toBe(true);
  expect(out.emptyStyleAttr.restoreStatus).toBe('restored');
  expect(out.emptyStyleAttr.hadStyleAfter).toBe(true);
});

test('real Chromium: pending-substitution var() shorthands and chained transitions', async ({ page }) => {
  await setupPage(page);

  const out = await page.evaluate(() => {
    const P = globalThis.TransformerMutationPrimitives;
    const host = document.getElementById('host');
    const readDecls = (el) => {
      const m = {};
      for (let i = 0; i < el.style.length; i++) {
        const k = el.style.item(i);
        m[k] = { value: el.style.getPropertyValue(k), priority: el.style.getPropertyPriority(k) };
      }
      return m;
    };
    const equal = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

    // Case 1: pre-existing concrete longhand -> pending unresolved var() shorthand -> restore
    const el1 = document.createElement('div');
    host.appendChild(el1);
    el1.style.setProperty('border-top-color', 'rgb(0, 0, 255)');
    const before1 = readDecls(el1);
    const apply1 = P.applyStyleSetPrimitive(el1, 'e1', 'site', { border: 'var(--missing-border)' });
    const entry1 = apply1.journalEntries[0];
    const mid1 = readDecls(el1);
    const mid1BorderVal = el1.style.getPropertyValue('border');
    const restore1 = P.restoreVisualJournalEntry(entry1);
    const after1 = readDecls(el1);

    // Case 2: pending var() -> another pending var() -> reverse unwind
    const el2 = document.createElement('div');
    host.appendChild(el2);
    const a2 = P.applyStyleSetPrimitive(el2, 'e2', 'site', { margin: 'var(--m1)' });
    const b2 = P.applyStyleSetPrimitive(el2, 'e2', 'site', { margin: 'var(--m2)' });
    const mid2 = el2.style.getPropertyValue('margin');
    const u2b = P.restoreVisualJournalEntry(b2.journalEntries[0]);
    const between2 = el2.style.getPropertyValue('margin');
    const u2a = P.restoreVisualJournalEntry(a2.journalEntries[0]);
    const after2HasStyle = el2.hasAttribute('style');

    // Case 3: concrete margin -> pending var() margin -> reverse unwind
    const el3 = document.createElement('div');
    host.appendChild(el3);
    const a3 = P.applyStyleSetPrimitive(el3, 'e3', 'site', { margin: '10px' });
    const mid3a = readDecls(el3);
    const b3 = P.applyStyleSetPrimitive(el3, 'e3', 'site', { margin: 'var(--m3)' });
    const mid3b = { decls: readDecls(el3), marginProp: el3.style.getPropertyValue('margin') };
    const u3b = P.restoreVisualJournalEntry(b3.journalEntries[0]);
    const between3 = readDecls(el3);
    const u3a = P.restoreVisualJournalEntry(a3.journalEntries[0]);

    // Case 4: pending var() margin -> concrete margin -> reverse unwind
    const el4 = document.createElement('div');
    host.appendChild(el4);
    const a4 = P.applyStyleSetPrimitive(el4, 'e4', 'site', { margin: 'var(--m4)' });
    const mid4a = { decls: readDecls(el4), marginProp: el4.style.getPropertyValue('margin') };
    const b4 = P.applyStyleSetPrimitive(el4, 'e4', 'site', { margin: '12px' });
    const mid4b = readDecls(el4);
    const u4b = P.restoreVisualJournalEntry(b4.journalEntries[0]);
    const between4 = { decls: readDecls(el4), marginProp: el4.style.getPropertyValue('margin') };
    const u4a = P.restoreVisualJournalEntry(a4.journalEntries[0]);

    return {
      case1: {
        kind: entry1?.kind ?? null,
        valid: entry1 ? P.validateVisualJournalEntry(entry1).valid : false,
        pendingShorthand: entry1?.pendingShorthand ?? null,
        propCount: entry1?.props?.length ?? 0,
        mid1,
        mid1BorderVal,
        restoreStatus: restore1?.status ?? null,
        exact: equal(before1, after1),
        after1,
      },
      case2: {
        mid2,
        u2bStatus: u2b?.status ?? null,
        between2,
        u2aStatus: u2a?.status ?? null,
        after2HasStyle,
      },
      case3: {
        mid3a,
        mid3b,
        entry3bPending: b3.journalEntries[0]?.pendingShorthand ?? null,
        u3bStatus: u3b?.status ?? null,
        exactBetween3: equal(mid3a, between3),
        between3,
        u3aStatus: u3a?.status ?? null,
        after3HasStyle: el3.hasAttribute('style'),
      },
      case4: {
        mid4a,
        mid4b,
        entry4bKind: b4.journalEntries[0]?.kind ?? null,
        u4bStatus: u4b?.status ?? null,
        between4,
        u4aStatus: u4a?.status ?? null,
        after4HasStyle: el4.hasAttribute('style'),
      },
    };
  });

  console.log('\n=== CHROMIUM VAR() SHORTHANDS ===\n' + JSON.stringify(out, null, 2));

  expect(out.case1.valid).toBe(true);
  expect(out.case1.restoreStatus).toBe('restored');
  expect(out.case1.exact).toBe(true);
  expect(out.case2.u2bStatus).toBe('restored');
  expect(out.case2.between2).toBe('var(--m1)');
  expect(out.case2.u2aStatus).toBe('restored');
  expect(out.case2.after2HasStyle).toBe(false);
  expect(out.case3.u3bStatus).toBe('restored');
  expect(out.case3.exactBetween3).toBe(true);
  expect(out.case3.u3aStatus).toBe('restored');
  expect(out.case3.after3HasStyle).toBe(false);
  expect(out.case4.u4bStatus).toBe('restored');
  expect(out.case4.between4.marginProp).toBe('var(--m4)');
  expect(Object.values(out.case4.between4.decls).every((d) => d.value === '' && d.priority === '')).toBe(true);
  expect(out.case4.u4aStatus).toBe('restored');
  expect(out.case4.after4HasStyle).toBe(false);
});

test('real Chromium: atomic conflict handling (zero writes), retry after revert, and deferred/excluded shorthands', async ({ page }) => {
  await setupPage(page);

  const out = await page.evaluate(() => {
    const P = globalThis.TransformerMutationPrimitives;
    const host = document.getElementById('host');

    const withWriteSpy = (fn) => {
      const origSet = CSSStyleDeclaration.prototype.setProperty;
      const origRem = CSSStyleDeclaration.prototype.removeProperty;
      let writes = 0;
      CSSStyleDeclaration.prototype.setProperty = function (...args) { writes++; return origSet.apply(this, args); };
      CSSStyleDeclaration.prototype.removeProperty = function (...args) { writes++; return origRem.apply(this, args); };
      try {
        return { result: fn(), writes };
      } finally {
        CSSStyleDeclaration.prototype.setProperty = origSet;
        CSSStyleDeclaration.prototype.removeProperty = origRem;
      }
    };

    // 1. Concrete border bundle conflict -> zero writes, retry after revert succeeds
    const el1 = document.createElement('div');
    host.appendChild(el1);
    el1.style.setProperty('border-top-color', 'rgb(0, 0, 255)');
    const b1 = P.applyStyleSetPrimitive(el1, 'e1', 'site', { border: '1px solid rgb(255, 0, 0)' }).journalEntries[0];
    el1.style.setProperty('border-right-color', 'rgb(255, 255, 0)');
    el1.style.setProperty('opacity', '0.7'); // unrelated external addition
    const conflict1 = withWriteSpy(() => P.restoreVisualJournalEntry(b1));
    const midRightColor = el1.style.getPropertyValue('border-right-color');
    const midLeftWidth = el1.style.getPropertyValue('border-left-width');

    // Revert conflict and retry
    el1.style.setProperty('border-right-color', 'rgb(255, 0, 0)');
    const retry1 = P.restoreVisualJournalEntry(conflict1.result.residualEntry);
    const afterOpacity = el1.style.getPropertyValue('opacity');
    const afterTopColor = el1.style.getPropertyValue('border-top-color');

    // 2. Pending var() shorthand conflict (external edit on shorthand) -> zero writes
    const el2 = document.createElement('div');
    host.appendChild(el2);
    el2.style.setProperty('border-top-color', 'rgb(0, 0, 255)');
    const b2 = P.applyStyleSetPrimitive(el2, 'e2', 'site', { border: 'var(--tx-b)' }).journalEntries[0];
    el2.style.setProperty('border', 'var(--site-b)');
    const conflict2 = withWriteSpy(() => P.restoreVisualJournalEntry(b2));

    // 3. Deferred & excluded shorthands rejected with zero mutation
    const el3 = document.createElement('div');
    host.appendChild(el3);
    const deferred = {};
    for (const p of ['transition', 'animation']) {
      const r = withWriteSpy(() => P.applyStyleSetPrimitive(el3, 'e3', 'site', { [p]: 'all 0.2s' }));
      deferred[p] = { ok: r.result.ok, code: r.result.error?.code, writes: r.writes, entries: r.result.journalEntries.length };
    }
    const excluded = {};
    for (const p of ['font', 'inset', 'all']) {
      const r = withWriteSpy(() => P.applyStyleSetPrimitive(el3, 'e3', 'site', { [p]: p === 'all' ? 'unset' : '12px sans-serif' }));
      excluded[p] = { ok: r.result.ok, code: r.result.error?.code, writes: r.writes, entries: r.result.journalEntries.length };
    }

    return {
      conflict1: {
        status: conflict1.result.status,
        mutated: conflict1.result.mutated,
        writes: conflict1.writes,
        midRightColor,
        midLeftWidth,
        retryStatus: retry1.status,
        afterOpacity,
        afterTopColor,
      },
      conflict2: {
        status: conflict2.result.status,
        mutated: conflict2.result.mutated,
        writes: conflict2.writes,
        borderVal: el2.style.getPropertyValue('border'),
      },
      deferred,
      excluded,
      el3HasStyle: el3.hasAttribute('style'),
    };
  });

  console.log('\n=== CHROMIUM CONFLICTS & DEFERRED ===\n' + JSON.stringify(out, null, 2));

  expect(out.conflict1.status).toBe('conflict');
  expect(out.conflict1.mutated).toBe(false);
  expect(out.conflict1.writes).toBe(0);
  expect(out.conflict1.midRightColor).toBe('rgb(255, 255, 0)');
  expect(out.conflict1.midLeftWidth).toBe('1px');
  expect(out.conflict1.retryStatus).toBe('restored');
  expect(out.conflict1.afterOpacity).toBe('0.7');
  expect(out.conflict1.afterTopColor).toBe('rgb(0, 0, 255)');

  expect(out.conflict2.status).toBe('conflict');
  expect(out.conflict2.mutated).toBe(false);
  expect(out.conflict2.writes).toBe(0);
  expect(out.conflict2.borderVal).toBe('var(--site-b)');

  for (const p of ['transition', 'animation']) {
    expect(out.deferred[p].ok).toBe(false);
    expect(out.deferred[p].code).toBe('DEFERRED_STYLE_SHORTHAND');
    expect(out.deferred[p].writes).toBe(0);
    expect(out.deferred[p].entries).toBe(0);
  }
  for (const p of ['font', 'inset', 'all']) {
    expect(out.excluded[p].ok).toBe(false);
    expect(out.excluded[p].code).toBe('DISALLOWED_CSS_PROPERTY');
    expect(out.excluded[p].writes).toBe(0);
    expect(out.excluded[p].entries).toBe(0);
  }
  expect(out.el3HasStyle).toBe(false);
});

test('P4.3b Chromium CSSOM: pending var() parent border shorthand invalidated by borderTop/borderLeft', async ({ page }) => {
  await setupPage(page);

  const out = await page.evaluate(() => {
    const P = globalThis.TransformerMutationPrimitives;
    const host = document.createElement('div');
    host.style.setProperty('--border-subtle', 'rgb(221, 211, 194)');
    host.style.setProperty('--border-strong', 'rgb(43, 38, 32)');
    host.style.setProperty('--ink-accent', 'rgb(139, 58, 43)');
    host.style.setProperty('--site-override', 'rgb(255, 0, 0)');
    host.style.setProperty('--m', '12px');
    document.body.appendChild(host);

    const readBorderSides = (el) => {
      const cs = getComputedStyle(el);
      return {
        top: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`,
        right: `${cs.borderRightWidth} ${cs.borderRightStyle} ${cs.borderRightColor}`,
        bottom: `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`,
        left: `${cs.borderLeftWidth} ${cs.borderLeftStyle} ${cs.borderLeftColor}`,
      };
    };

    // 1. Same-op: border var() + borderTop var()
    const el1 = document.createElement('div');
    host.appendChild(el1);
    const a1 = P.applyStyleSetPrimitive(el1, 'e1', 'site', {
      border: '1px solid var(--border-subtle)',
      borderTop: '3px solid var(--border-strong)',
    });
    const applied1Sides = readBorderSides(el1);
    const applied1InlineBorder = el1.style.getPropertyValue('border');
    const applied1Entry2 = {
      pendingShorthand: a1.journalEntries[1]?.pendingShorthand ?? null,
      props: a1.journalEntries[1]?.props ?? [],
    };
    const u1b = P.restoreVisualJournalEntry(a1.journalEntries[1]);
    const between1Border = el1.style.getPropertyValue('border');
    const u1a = P.restoreVisualJournalEntry(a1.journalEntries[0]);

    // 2. Cross-op: border var() then borderLeft var()
    const el2 = document.createElement('div');
    host.appendChild(el2);
    const a2a = P.applyStyleSetPrimitive(el2, 'e2', 'site', { border: '1px solid var(--border-subtle)' });
    const a2b = P.applyStyleSetPrimitive(el2, 'e2', 'site', { borderLeft: '3px solid var(--ink-accent)' });
    const applied2Sides = readBorderSides(el2);
    const u2b = P.restoreVisualJournalEntry(a2b.journalEntries[0]);
    const between2Border = el2.style.getPropertyValue('border');
    const u2a = P.restoreVisualJournalEntry(a2a.journalEntries[0]);

    // 3. External conflict on parent shorthand (`border`)
    const el3 = document.createElement('div');
    host.appendChild(el3);
    const a3 = P.applyStyleSetPrimitive(el3, 'e3', 'site', {
      border: '1px solid var(--border-subtle)',
      borderTop: '3px solid var(--border-strong)',
    });
    el3.style.setProperty('border', '2px dashed var(--site-override)');
    const c3 = P.restoreVisualJournalEntry(a3.journalEntries[1]);

    // 4. External conflict on child shorthand (`border-left`)
    const el4 = document.createElement('div');
    host.appendChild(el4);
    const a4 = P.applyStyleSetPrimitive(el4, 'e4', 'site', {
      border: '1px solid var(--border-subtle)',
      borderLeft: '3px solid var(--ink-accent)',
    });
    el4.style.setProperty('border-left', '5px dotted var(--site-override)');
    const c4 = P.restoreVisualJournalEntry(a4.journalEntries[1]);

    // 5. Non-overlapping shorthand (`margin: var(--m)` + `color: rgb(1, 2, 3)`)
    const el5 = document.createElement('div');
    host.appendChild(el5);
    const a5 = P.applyStyleSetPrimitive(el5, 'e5', 'site', {
      margin: 'var(--m)',
      color: 'rgb(1, 2, 3)',
    });
    const u5b = P.restoreVisualJournalEntry(a5.journalEntries[1]);
    const u5a = P.restoreVisualJournalEntry(a5.journalEntries[0]);

    return {
      case1: {
        ok: a1.ok,
        entries: a1.journalEntries.length,
        applied1InlineBorder,
        applied1Sides,
        applied1Entry2,
        u1bStatus: u1b.status,
        between1Border,
        u1aStatus: u1a.status,
        after1HasStyle: el1.hasAttribute('style'),
        after1Style: el1.getAttribute('style'),
      },
      case2: {
        ok: a2a.ok && a2b.ok,
        applied2Sides,
        u2bStatus: u2b.status,
        between2Border,
        u2aStatus: u2a.status,
        after2HasStyle: el2.hasAttribute('style'),
      },
      case3: {
        status: c3.status,
        mutated: c3.mutated,
        code: c3.error?.code,
        borderVal: el3.style.getPropertyValue('border'),
      },
      case4: {
        status: c4.status,
        mutated: c4.mutated,
        code: c4.error?.code,
        borderLeftVal: el4.style.getPropertyValue('border-left'),
      },
      case5: {
        entry2Kind: a5.journalEntries[1]?.kind,
        entry2Prop: a5.journalEntries[1]?.property,
        u5bStatus: u5b.status,
        u5aStatus: u5a.status,
        after5HasStyle: el5.hasAttribute('style'),
      },
    };
  });

  console.log('\n=== CHROMIUM BORDER PARENT/CHILD VAR() ===\n' + JSON.stringify(out, null, 2));

  expect(out.case1.ok).toBe(true);
  expect(out.case1.entries).toBe(2);
  expect(out.case1.applied1InlineBorder).toBe('');
  expect(out.case1.applied1Sides).toEqual({
    top: '3px solid rgb(43, 38, 32)',
    right: '1px solid rgb(221, 211, 194)',
    bottom: '1px solid rgb(221, 211, 194)',
    left: '1px solid rgb(221, 211, 194)',
  });
  expect(out.case1.applied1Entry2.pendingShorthand).toEqual({
    name: 'border-top',
    applied: { existed: true, value: '3px solid var(--border-strong)', priority: '' },
  });
  expect(out.case1.applied1Entry2.props).toEqual([
    {
      name: 'border',
      original: { existed: true, value: '1px solid var(--border-subtle)', priority: '' },
      applied: { existed: false, value: '', priority: '' },
      uncertain: false,
    },
  ]);
  expect(out.case1.u1bStatus).toBe('restored');
  expect(out.case1.between1Border).toBe('1px solid var(--border-subtle)');
  expect(out.case1.u1aStatus).toBe('restored');
  expect(out.case1.after1HasStyle).toBe(false);

  expect(out.case2.ok).toBe(true);
  expect(out.case2.applied2Sides).toEqual({
    top: '1px solid rgb(221, 211, 194)',
    right: '1px solid rgb(221, 211, 194)',
    bottom: '1px solid rgb(221, 211, 194)',
    left: '3px solid rgb(139, 58, 43)',
  });
  expect(out.case2.u2bStatus).toBe('restored');
  expect(out.case2.between2Border).toBe('1px solid var(--border-subtle)');
  expect(out.case2.u2aStatus).toBe('restored');
  expect(out.case2.after2HasStyle).toBe(false);

  expect(out.case3.status).toBe('conflict');
  expect(out.case3.mutated).toBe(false);
  expect(out.case3.code).toBe('UNDO_STYLE_CONFLICT');
  expect(out.case3.borderVal).toBe('2px dashed var(--site-override)');

  expect(out.case4.status).toBe('conflict');
  expect(out.case4.mutated).toBe(false);
  expect(out.case4.code).toBe('UNDO_STYLE_CONFLICT');
  expect(out.case4.borderLeftVal).toBe('5px dotted var(--site-override)');

  expect(out.case5.entry2Kind).toBe('visualStyleProp');
  expect(out.case5.entry2Prop).toBe('color');
  expect(out.case5.u5bStatus).toBe('restored');
  expect(out.case5.u5aStatus).toBe('restored');
  expect(out.case5.after5HasStyle).toBe(false);
});

test('P4.3b Chromium CSSOM: multi-parent invalidation and symmetric reverse/sibling pending overwrites', async ({ page }) => {
  await setupPage(page);

  const out = await page.evaluate(() => {
    const P = globalThis.TransformerMutationPrimitives;
    const host = document.createElement('div');
    host.style.setProperty('--bw', '2px');
    host.style.setProperty('--bs', 'dashed');
    host.style.setProperty('--bc', 'rgb(10, 20, 30)');
    host.style.setProperty('--bt', 'rgb(200, 30, 40)');
    host.style.setProperty('--b', 'rgb(50, 60, 70)');
    host.style.setProperty('--site', 'rgb(255, 0, 0)');
    document.body.appendChild(host);

    // 1. Multi-parent: borderWidth + borderStyle + borderColor -> borderTop -> reverse undo
    const el1 = document.createElement('div');
    host.appendChild(el1);
    const m1 = P.applyStyleSetPrimitive(el1, 'e1', 'site', { borderWidth: 'var(--bw)' });
    const m2 = P.applyStyleSetPrimitive(el1, 'e1', 'site', { borderStyle: 'var(--bs)' });
    const m3 = P.applyStyleSetPrimitive(el1, 'e1', 'site', { borderColor: 'var(--bc)' });
    const m4 = P.applyStyleSetPrimitive(el1, 'e1', 'site', { borderTop: '3px solid var(--bt)' });
    const m4Entry = {
      pendingShorthand: m4.journalEntries[0]?.pendingShorthand ?? null,
      props: m4.journalEntries[0]?.props ?? [],
    };
    const u1_4 = P.restoreVisualJournalEntry(m4.journalEntries[0]);
    const mid1 = {
      bw: el1.style.getPropertyValue('border-width'),
      bs: el1.style.getPropertyValue('border-style'),
      bc: el1.style.getPropertyValue('border-color'),
    };
    const u1_3 = P.restoreVisualJournalEntry(m3.journalEntries[0]);
    const u1_2 = P.restoreVisualJournalEntry(m2.journalEntries[0]);
    const u1_1 = P.restoreVisualJournalEntry(m1.journalEntries[0]);

    // 2. Reverse pending child -> pending parent: borderTop -> border -> reverse undo
    const el2 = document.createElement('div');
    host.appendChild(el2);
    const r2a = P.applyStyleSetPrimitive(el2, 'e2', 'site', { borderTop: '3px solid var(--bt)' });
    const r2b = P.applyStyleSetPrimitive(el2, 'e2', 'site', { border: '1px solid var(--b)' });
    const r2bEntry = {
      pendingShorthand: r2b.journalEntries[0]?.pendingShorthand ?? null,
      props: r2b.journalEntries[0]?.props ?? [],
    };
    const u2b = P.restoreVisualJournalEntry(r2b.journalEntries[0]);
    const mid2 = { bt: el2.style.getPropertyValue('border-top'), b: el2.style.getPropertyValue('border') };
    const u2a = P.restoreVisualJournalEntry(r2a.journalEntries[0]);

    // 3. Reverse pending child -> concrete parent: borderTop -> border -> reverse undo
    const el3 = document.createElement('div');
    host.appendChild(el3);
    const r3a = P.applyStyleSetPrimitive(el3, 'e3', 'site', { borderTop: '3px solid var(--bt)' });
    const r3b = P.applyStyleSetPrimitive(el3, 'e3', 'site', { border: '1px solid rgb(10, 20, 30)' });
    const r3bBt = r3b.journalEntries[0]?.props?.find((p) => p.name === 'border-top') ?? null;
    const u3b = P.restoreVisualJournalEntry(r3b.journalEntries[0]);
    const mid3 = el3.style.getPropertyValue('border-top');
    const u3a = P.restoreVisualJournalEntry(r3a.journalEntries[0]);

    // 4. Sibling overlap: borderTop -> borderColor -> reverse undo
    const el4 = document.createElement('div');
    host.appendChild(el4);
    const r4a = P.applyStyleSetPrimitive(el4, 'e4', 'site', { borderTop: '3px solid var(--bt)' });
    const r4b = P.applyStyleSetPrimitive(el4, 'e4', 'site', { borderColor: 'var(--bc)' });
    const u4b = P.restoreVisualJournalEntry(r4b.journalEntries[0]);
    const mid4 = el4.style.getPropertyValue('border-top');
    const u4a = P.restoreVisualJournalEntry(r4a.journalEntries[0]);

    // 5. External conflict on parent after reverse overwrite refuses restore
    const el5 = document.createElement('div');
    host.appendChild(el5);
    P.applyStyleSetPrimitive(el5, 'e5', 'site', { borderTop: '3px solid var(--bt)' });
    const r5b = P.applyStyleSetPrimitive(el5, 'e5', 'site', { border: '1px solid var(--b)' });
    el5.style.setProperty('border', '2px dashed var(--site)');
    const c5 = P.restoreVisualJournalEntry(r5b.journalEntries[0]);

    return {
      case1: { m4Entry, undos: [u1_4.status, u1_3.status, u1_2.status, u1_1.status], mid1, hasStyle: el1.hasAttribute('style') },
      case2: { r2bEntry, undos: [u2b.status, u2a.status], mid2, hasStyle: el2.hasAttribute('style') },
      case3: { r3bBt, undos: [u3b.status, u3a.status], mid3, hasStyle: el3.hasAttribute('style') },
      case4: { undos: [u4b.status, u4a.status], mid4, hasStyle: el4.hasAttribute('style') },
      case5: { status: c5.status, mutated: c5.mutated, code: c5.error?.code, borderVal: el5.style.getPropertyValue('border') },
    };
  });

  expect(out.case1.m4Entry.pendingShorthand).toEqual({
    name: 'border-top',
    applied: { existed: true, value: '3px solid var(--bt)', priority: '' },
  });
  expect(out.case1.m4Entry.props).toEqual([
    { name: 'border-color', original: { existed: true, value: 'var(--bc)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
    { name: 'border-style', original: { existed: true, value: 'var(--bs)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
    { name: 'border-width', original: { existed: true, value: 'var(--bw)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
  ]);
  expect(out.case1.mid1).toEqual({ bw: 'var(--bw)', bs: 'var(--bs)', bc: 'var(--bc)' });
  expect(out.case1.undos).toEqual(['restored', 'restored', 'restored', 'restored']);
  expect(out.case1.hasStyle).toBe(false);

  expect(out.case2.r2bEntry.pendingShorthand).toEqual({
    name: 'border',
    applied: { existed: true, value: '1px solid var(--b)', priority: '' },
  });
  expect(out.case2.r2bEntry.props).toEqual([
    { name: 'border-top', original: { existed: true, value: '3px solid var(--bt)', priority: '' }, applied: { existed: false, value: '', priority: '' }, uncertain: false },
  ]);
  expect(out.case2.mid2).toEqual({ bt: '3px solid var(--bt)', b: '' });
  expect(out.case2.undos).toEqual(['restored', 'restored']);
  expect(out.case2.hasStyle).toBe(false);

  expect(out.case3.r3bBt).toEqual({
    name: 'border-top',
    original: { existed: true, value: '3px solid var(--bt)', priority: '' },
    applied: { existed: true, value: '1px solid rgb(10, 20, 30)', priority: '' },
    uncertain: false,
  });
  expect(out.case3.mid3).toBe('3px solid var(--bt)');
  expect(out.case3.undos).toEqual(['restored', 'restored']);
  expect(out.case3.hasStyle).toBe(false);

  expect(out.case4.mid4).toBe('3px solid var(--bt)');
  expect(out.case4.undos).toEqual(['restored', 'restored']);
  expect(out.case4.hasStyle).toBe(false);

  expect(out.case5.status).toBe('conflict');
  expect(out.case5.mutated).toBe(false);
  expect(out.case5.code).toBe('UNDO_STYLE_CONFLICT');
  expect(out.case5.borderVal).toBe('2px dashed var(--site)');
});
