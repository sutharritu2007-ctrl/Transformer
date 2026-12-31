const { test, expect } = require('playwright/test');
const path = require('node:path');
const { SVG_PLACEHOLDER, BASE_CSS, DEFAULT_VIEWPORT, getFixtureById } = require('./fixtures/capability-fixtures.cjs');

const inspectorBundlePath = path.resolve(__dirname, '../content/inspector.bundle.js');
const engineBundlePath = path.resolve(__dirname, '../content/engine.bundle.js');
const structuralBundlePath = path.resolve(__dirname, '../content/structural-engine.bundle.js');
const mixedBundlePath = path.resolve(__dirname, '../content/mixed-engine.bundle.js');
const contentScriptPath = path.resolve(__dirname, '../content/content.js');
const BASE_URL = 'https://capability-bench.example/';

async function setupPage(page, pathSuffix, htmlBody, styleCss = '') {
  const url = `${BASE_URL}${pathSuffix}`;
  await page.route(url, (route) => {
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
        ${BASE_CSS}
        ${styleCss}
      </style></head><body>${htmlBody}</body></html>`,
    });
  });

  await page.setViewportSize(DEFAULT_VIEWPORT);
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
              listener(message, { id: 'capability-bench' }, sendResponse);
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

function findId(blueprint, predicate) {
  return Object.keys(blueprint.nodes).find((id) => predicate(blueprint.nodes[id], id));
}

function findIdByText(blueprint, text) {
  return findId(blueprint, (n) => (n.tx || '').includes(text));
}

async function snapshotInvariants(page, selectors) {
  return page.evaluate((sels) => {
    window.__identityRefs = sels.map((sel) => document.querySelector(sel));
    return {
      text: document.body.innerText.replace(/\s+/g, ' ').trim(),
      links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({
        text: a.textContent.trim(),
        href: a.getAttribute('href'),
      })),
      controls: Array.from(document.querySelectorAll('button, input, select, textarea')).map((el) => ({
        tag: el.localName,
        id: el.id || '',
        type: el.getAttribute('type') || '',
        name: el.getAttribute('name') || '',
        disabled: Boolean(el.disabled),
      })),
      mainChildCount: document.querySelector('main')?.children.length ?? 0,
      rootColorScheme: document.documentElement.style.colorScheme,
    };
  }, selectors);
}

async function checkIdentityPreserved(page, selectors) {
  return page.evaluate((sels) => {
    return sels.every((sel, i) => document.querySelector(sel) === window.__identityRefs[i]);
  }, selectors);
}

test('Fixture 1 (Editorial/Article): magazine-column restructuring, typography, surface styling, interaction, and undo', async ({ page }) => {
  const fixture = getFixtureById('editorial');
  await setupPage(page, fixture.pathSuffix, fixture.htmlBody, fixture.styleCss);

  const tracked = ['#site-header', '#main', '#story', '#headline', '#meta', '#hero-fig', '#p1', '#p2', '#related', '#rel-1', '#rel-2', '#bookmark-btn'];
  const before = await snapshotInvariants(page, tracked);
  const beforeLayout = await page.evaluate(() => ({
    storyTop: document.getElementById('story').getBoundingClientRect().top,
    relatedTop: document.getElementById('related').getBoundingClientRect().top,
    relatedLeft: document.getElementById('related').getBoundingClientRect().left,
  }));
  expect(beforeLayout.relatedTop).toBeGreaterThan(beforeLayout.storyTop);

  // Interaction before transformation
  await page.click('#bookmark-btn');
  await expect(page.locator('#bm-count')).toHaveText('1');
  const beforeAfterClick = await page.evaluate(() => document.body.textContent.replace(/\s+/g, ' ').trim());

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const storyId = findId(bp, (n) => n.t === 'article');
  const relatedId = findId(bp, (n) => n.t === 'aside');
  const headlineId = findIdByText(bp, 'Understanding Urban Transit');
  const metaId = findIdByText(bp, 'By Priya Rao');
  const p1Id = findIdByText(bp, 'Modern cities depend');
  const p2Id = findIdByText(bp, 'Dedicated lanes');

  const plan = {
    version: '2.0',
    intent: 'Convert article page into a clean two-column editorial magazine layout',
    global: {
      colorScheme: 'light',
      cssVariables: {
        '--mag-bg': '#faf7f2',
        '--mag-surface': '#ffffff',
        '--mag-ink': '#1c1917',
        '--mag-muted': '#57534e',
        '--mag-border': '#e7e5e4',
      },
    },
    operations: [
      {
        operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region',
        targets: [storyId, relatedId], anchor: storyId, placement: 'before',
        attrs: { 'aria-label': 'Magazine layout grid' },
      },
      {
        operationId: 'op2', op: 'style', targetId: 'c1',
        set: {
          display: 'grid',
          gridTemplateColumns: '1fr 280px',
          gap: '32px',
          maxWidth: '1080px',
          margin: '24px auto',
          padding: '28px',
          backgroundColor: 'var(--mag-bg)',
        },
      },
      {
        operationId: 'op3', op: 'style', targetId: storyId,
        set: {
          backgroundColor: 'var(--mag-surface)',
          padding: '28px',
          borderRadius: '12px',
          border: '1px solid #e7e5e4',
          color: 'var(--mag-ink)',
        },
      },
      {
        operationId: 'op4', op: 'style', targetId: headlineId,
        set: { fontSize: '36px', lineHeight: '1.15', letterSpacing: '-0.02em', color: 'var(--mag-ink)' },
      },
      {
        operationId: 'op5', op: 'style', targetId: metaId,
        set: { fontSize: '13px', color: 'var(--mag-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' },
      },
      {
        operationId: 'op6', op: 'style', targetId: p1Id,
        set: { fontSize: '18px', lineHeight: '1.7', color: 'var(--mag-ink)' },
      },
      {
        operationId: 'op7', op: 'style', targetId: p2Id,
        set: { fontSize: '17px', lineHeight: '1.7', color: 'var(--mag-ink)' },
      },
      {
        operationId: 'op8', op: 'style', targetId: relatedId,
        set: {
          backgroundColor: 'var(--mag-surface)',
          padding: '20px',
          borderRadius: '10px',
          border: '1px solid #e7e5e4',
        },
      },
      { operationId: 'op9', op: 'addClass', targetId: 'c1', class: 'tx-magazine-shell' },
    ],
  };

  const applyRes = await page.evaluate((p) => window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload: { plan: p } }), plan);
  console.log('CAPABILITY[editorial]:', JSON.stringify({
    success: applyRes.success, status: applyRes.status, created: applyRes.createdCount,
    moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount,
    error: applyRes.error, code: applyRes.code,
  }));
  expect(applyRes.success).toBe(true);
  expect(applyRes.status).toBe('applied');

  // Verify genuine 2-column magazine layout geometry in Chromium
  const afterLayout = await page.evaluate(() => {
    const storyRect = document.getElementById('story').getBoundingClientRect();
    const relatedRect = document.getElementById('related').getBoundingClientRect();
    const wrapper = document.getElementById('main').children[0];
    return {
      wrapperTag: wrapper.localName,
      wrapperClass: wrapper.className,
      wrapperDisplay: getComputedStyle(wrapper).display,
      storyRight: storyRect.right,
      relatedLeft: relatedRect.left,
      topDelta: Math.abs(storyRect.top - relatedRect.top),
      headlineFontSize: getComputedStyle(document.getElementById('headline')).fontSize,
    };
  });
  expect(afterLayout.wrapperTag).toBe('section');
  expect(afterLayout.wrapperClass).toBe('tx-magazine-shell');
  expect(afterLayout.wrapperDisplay).toBe('grid');
  expect(afterLayout.relatedLeft).toBeGreaterThan(afterLayout.storyRight);
  expect(afterLayout.topDelta).toBeLessThan(2);
  expect(afterLayout.headlineFontSize).toBe('36px');

  // Preservation checks (textContent preserves raw underlying text regardless of CSS textTransform)
  const after = await page.evaluate(() => ({
    text: document.body.textContent.replace(/\s+/g, ' ').trim(),
    links: Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
    imgSrc: document.getElementById('hero-img').getAttribute('src'),
  }));
  expect(after.text).toBe(beforeAfterClick);
  expect(after.links).toEqual(before.links);
  expect(after.imgSrc).toBe(SVG_PLACEHOLDER);
  expect(await checkIdentityPreserved(page, tracked)).toBe(true);

  // Interaction after transformation
  await page.click('#bookmark-btn');
  await expect(page.locator('#bm-count')).toHaveText('2');

  // Full clean undo removes wrapper c1 (including empty class="" cleanup) and restores original DOM
  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.undoDepth).toBe(0);
  const undone = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    headlineStyle: document.getElementById('headline').style.fontSize,
    cssVar: document.documentElement.style.getPropertyValue('--mag-bg'),
  }));
  expect(undone).toEqual({ mainChildren: ['story', 'related'], headlineStyle: '', cssVar: '' });
  await page.click('#bookmark-btn');
  await expect(page.locator('#bm-count')).toHaveText('3');
});

test('Fixture 2 (E-commerce Listing): 3-column dark product grid, card hierarchy, cart interaction, and undo', async ({ page }) => {
  const fixture = getFixtureById('ecommerce');
  await setupPage(page, fixture.pathSuffix, fixture.htmlBody, fixture.styleCss);

  const tracked = ['#shop-header', '#search-input', '#filter-stock', '#sort-select', '#prod-1', '#prod-2', '#prod-3', '#add-1', '#add-2', '#add-3', '#pl-1', '#pl-2', '#pl-3'];
  const before = await snapshotInvariants(page, tracked);
  const beforeStacked = await page.evaluate(() => {
    const p1 = document.getElementById('prod-1').getBoundingClientRect();
    const p2 = document.getElementById('prod-2').getBoundingClientRect();
    const p3 = document.getElementById('prod-3').getBoundingClientRect();
    return p1.top < p2.top && p2.top < p3.top;
  });
  expect(beforeStacked).toBe(true);

  await page.click('#add-1');
  await page.check('#filter-stock');
  await expect(page.locator('#cart-count')).toHaveText('1');

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const p1Id = findId(bp, (n) => n.t === 'article' && JSON.stringify(n).includes('e') && bp.nodes[n.c?.[0]]?.tx?.includes('Trail Pack'));
  const p2Id = findId(bp, (n) => n.t === 'article' && bp.nodes[n.c?.[0]]?.tx?.includes('Insulated Flask'));
  const p3Id = findId(bp, (n) => n.t === 'article' && bp.nodes[n.c?.[0]]?.tx?.includes('Camp Lantern'));
  const shopHeaderId = findId(bp, (n) => n.t === 'header');
  const btn1Id = findId(bp, (n) => n.t === 'button' && (n.tx || n.n || '').includes('Add to cart'));

  const plan = {
    version: '2.0',
    intent: 'Transform vertical product list into a dark 3-column storefront grid',
    global: {
      colorScheme: 'dark',
      cssVariables: {
        '--shop-bg': '#0b1220',
        '--shop-card': '#172033',
        '--shop-ink': '#f1f5f9',
        '--shop-accent': '#38bdf8',
      },
    },
    operations: [
      { operationId: 'op1', op: 'style', targetId: shopHeaderId, set: { backgroundColor: 'var(--shop-bg)', color: 'var(--shop-ink)', padding: '16px 24px', borderBottom: '1px solid #1e293b' } },
      { operationId: 'op2', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [p1Id, p2Id, p3Id], anchor: p1Id, placement: 'before', attrs: { 'aria-label': 'Product grid' } },
      { operationId: 'op3', op: 'style', targetId: 'c1', set: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '20px', padding: '24px', backgroundColor: 'var(--shop-bg)' } },
      { operationId: 'op4', op: 'style', targetId: p1Id, set: { backgroundColor: 'var(--shop-card)', color: 'var(--shop-ink)', padding: '20px', borderRadius: '12px', border: '1px solid #334155' } },
      { operationId: 'op5', op: 'style', targetId: p2Id, set: { backgroundColor: 'var(--shop-card)', color: 'var(--shop-ink)', padding: '20px', borderRadius: '12px', border: '1px solid #334155' } },
      { operationId: 'op6', op: 'style', targetId: p3Id, set: { backgroundColor: 'var(--shop-card)', color: 'var(--shop-ink)', padding: '20px', borderRadius: '12px', border: '1px solid #334155' } },
      { operationId: 'op7', op: 'style', targetId: btn1Id, set: { backgroundColor: 'var(--shop-accent)', color: '#0b1220', padding: '8px 14px', borderRadius: '6px' } },
      { operationId: 'op8', op: 'addClass', targetId: 'c1', class: 'tx-product-grid' },
    ],
  };

  const applyRes = await page.evaluate((p) => window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload: { plan: p } }), plan);
  console.log('CAPABILITY[ecommerce]:', JSON.stringify({
    success: applyRes.success, status: applyRes.status, created: applyRes.createdCount,
    moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount,
    error: applyRes.error, code: applyRes.code,
  }));
  expect(applyRes.success).toBe(true);

  const gridCheck = await page.evaluate(() => {
    const r1 = document.getElementById('prod-1').getBoundingClientRect();
    const r2 = document.getElementById('prod-2').getBoundingClientRect();
    const r3 = document.getElementById('prod-3').getBoundingClientRect();
    return {
      alignedTop: Math.abs(r1.top - r2.top) < 2 && Math.abs(r2.top - r3.top) < 2,
      horizontalOrder: r1.right < r2.left && r2.right < r3.left,
    };
  });
  expect(gridCheck).toEqual({ alignedTop: true, horizontalOrder: true });

  expect(await checkIdentityPreserved(page, tracked)).toBe(true);
  const afterLinks = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })));
  expect(afterLinks).toEqual(before.links);

  // Interactive controls remain functional after transform
  await page.click('#add-2');
  await expect(page.locator('#cart-count')).toHaveText('2');
  await page.fill('#search-input', 'lantern');
  await expect(page.locator('#search-input')).toHaveValue('lantern');
  await expect(page.locator('#filter-stock')).toBeChecked();

  // Full clean undo removes wrapper c1 (including empty class="" cleanup) and restores original DOM
  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.undoDepth).toBe(0);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual(['filters', 'prod-1', 'prod-2', 'prod-3']);
  expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('');
});

test('Fixture 3 (Dashboard): KPI grid wrapper, flex action bar, table styling, interaction, and undo', async ({ page }) => {
  const fixture = getFixtureById('dashboard');
  await setupPage(page, fixture.pathSuffix, fixture.htmlBody, fixture.styleCss);

  const tracked = ['#top-nav', '#kpi-rev', '#kpi-usr', '#kpi-up', '#act-refresh', '#act-export', '#metrics-table', '#nav-ov', '#nav-rep'];
  const before = await snapshotInvariants(page, tracked);
  await page.click('#act-refresh');
  await expect(page.locator('#ref-count')).toHaveText('1');

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const kpi1 = findId(bp, (n) => n.t === 'div' && bp.nodes[n.c?.[0]]?.tx?.includes('Revenue'));
  const kpi2 = findId(bp, (n) => n.t === 'div' && bp.nodes[n.c?.[0]]?.tx?.includes('Active Users'));
  const kpi3 = findId(bp, (n) => n.t === 'div' && bp.nodes[n.c?.[0]]?.tx?.includes('Uptime'));
  const btnRefresh = findIdByText(bp, 'Refresh');
  const btnExport = findIdByText(bp, 'Export CSV');
  const tableId = findId(bp, (n) => n.t === 'table');

  const plan = {
    version: '2.0',
    intent: 'Reorganize dashboard KPIs into a 3-column grid and action buttons into a flex toolbar',
    global: {
      colorScheme: 'dark',
      cssVariables: {
        '--dash-bg': '#0f172a',
        '--dash-panel': '#1e293b',
        '--dash-ink': '#e2e8f0',
        '--dash-accent': '#22d3ee',
      },
    },
    operations: [
      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [kpi1, kpi2, kpi3], anchor: kpi1, placement: 'before', attrs: { 'aria-label': 'Key metrics' } },
      { operationId: 'op2', op: 'group', containerId: 'c2', tag: 'div', role: 'group', targets: [btnRefresh, btnExport], anchor: btnRefresh, placement: 'before', attrs: { 'aria-label': 'Dashboard actions' } },
      { operationId: 'op3', op: 'style', targetId: 'c1', set: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', padding: '20px', backgroundColor: 'var(--dash-bg)' } },
      { operationId: 'op4', op: 'style', targetId: 'c2', set: { display: 'flex', gap: '12px', justifyContent: 'flex-end', padding: '12px 20px', backgroundColor: 'var(--dash-bg)' } },
      { operationId: 'op5', op: 'style', targetId: kpi1, set: { backgroundColor: 'var(--dash-panel)', color: 'var(--dash-ink)', padding: '16px', borderRadius: '10px', border: '1px solid #334155' } },
      { operationId: 'op6', op: 'style', targetId: kpi2, set: { backgroundColor: 'var(--dash-panel)', color: 'var(--dash-ink)', padding: '16px', borderRadius: '10px', border: '1px solid #334155' } },
      { operationId: 'op7', op: 'style', targetId: kpi3, set: { backgroundColor: 'var(--dash-panel)', color: 'var(--dash-ink)', padding: '16px', borderRadius: '10px', border: '1px solid #334155' } },
      { operationId: 'op8', op: 'style', targetId: tableId, set: { width: '100%', backgroundColor: 'var(--dash-panel)', color: 'var(--dash-ink)', borderCollapse: 'collapse', border: '1px solid #334155' } },
      { operationId: 'op9', op: 'style', targetId: btnRefresh, set: { backgroundColor: 'var(--dash-accent)', color: '#0f172a', padding: '8px 14px', borderRadius: '6px' } },
    ],
  };

  const applyRes = await page.evaluate((p) => window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload: { plan: p } }), plan);
  console.log('CAPABILITY[dashboard]:', JSON.stringify({
    success: applyRes.success, status: applyRes.status, created: applyRes.createdCount,
    moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount,
    error: applyRes.error, code: applyRes.code,
  }));
  expect(applyRes.success).toBe(true);

  const layout = await page.evaluate(() => {
    const r1 = document.getElementById('kpi-rev').getBoundingClientRect();
    const r2 = document.getElementById('kpi-usr').getBoundingClientRect();
    const r3 = document.getElementById('kpi-up').getBoundingClientRect();
    const toolbar = document.getElementById('main').children[1];
    return {
      kpiHorizontal: r1.right < r2.left && r2.right < r3.left && Math.abs(r1.top - r3.top) < 2,
      toolbarDisplay: getComputedStyle(toolbar).display,
      toolbarJustify: toolbar.style.justifyContent,
    };
  });
  expect(layout).toEqual({ kpiHorizontal: true, toolbarDisplay: 'flex', toolbarJustify: 'flex-end' });

  expect(await checkIdentityPreserved(page, tracked)).toBe(true);
  expect(await page.evaluate(() => document.querySelectorAll('#metrics-table tbody tr').length)).toBe(2);
  await page.click('#act-refresh');
  await expect(page.locator('#ref-count')).toHaveText('2');

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual([
    'kpi-rev', 'kpi-usr', 'kpi-up', 'act-refresh', 'act-export', 'metrics-table',
  ]);
  expect(await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim())).toContain('84,200');
  expect(before.links.length).toBe(2);
});

test('Fixture 4 (Documentation/Wiki): sidebar + nested article grid, code block styling, copy control, and undo', async ({ page }) => {
  const fixture = getFixtureById('docs');
  await setupPage(page, fixture.pathSuffix, fixture.htmlBody, fixture.styleCss);

  const tracked = ['#docs-header', '#sidebar', '#doc-body', '#intro', '#api', '#code-sample', '#copy-btn', '#s-intro', '#s-api'];
  await snapshotInvariants(page, tracked);
  const beforeCode = await page.locator('#code-sample').textContent();
  await page.click('#copy-btn');
  await expect(page.locator('#copy-count')).toHaveText('1');

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const sidebarId = findId(bp, (n) => n.t === 'aside');
  const articleId = findId(bp, (n) => n.t === 'article');
  const preId = findId(bp, (n) => n.t === 'pre');
  const introId = findId(bp, (n) => n.t === 'section' && bp.nodes[n.c?.[0]]?.tx?.includes('Getting Started'));

  const plan = {
    version: '2.0',
    intent: 'Convert docs page to side-by-side sidebar and readable content column with styled code block',
    global: {
      colorScheme: 'light',
      cssVariables: {
        '--doc-surface': '#f8fafc',
        '--doc-code-bg': '#0f172a',
        '--doc-code-ink': '#e2e8f0',
      },
    },
    operations: [
      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [sidebarId, articleId], anchor: sidebarId, placement: 'before', attrs: { 'aria-label': 'Documentation layout' } },
      { operationId: 'op2', op: 'style', targetId: 'c1', set: { display: 'grid', gridTemplateColumns: '220px 1fr', gap: '32px', maxWidth: '1120px', margin: '0 auto', padding: '24px' } },
      { operationId: 'op3', op: 'style', targetId: sidebarId, set: { backgroundColor: 'var(--doc-surface)', padding: '16px', borderRadius: '10px', border: '1px solid #cbd5e1' } },
      { operationId: 'op4', op: 'style', targetId: introId, set: { padding: '12px 0', borderBottom: '1px solid #e2e8f0' } },
      { operationId: 'op5', op: 'style', targetId: preId, set: { backgroundColor: 'var(--doc-code-bg)', color: 'var(--doc-code-ink)', padding: '16px', borderRadius: '8px', overflowX: 'auto' } },
    ],
  };

  const applyRes = await page.evaluate((p) => window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload: { plan: p } }), plan);
  console.log('CAPABILITY[docs]:', JSON.stringify({
    success: applyRes.success, status: applyRes.status, created: applyRes.createdCount,
    moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount,
    error: applyRes.error, code: applyRes.code,
  }));
  expect(applyRes.success).toBe(true);

  const layout = await page.evaluate(() => {
    const sb = document.getElementById('sidebar').getBoundingClientRect();
    const doc = document.getElementById('doc-body').getBoundingClientRect();
    return { sideBySide: sb.right < doc.left && Math.abs(sb.top - doc.top) < 2 };
  });
  expect(layout.sideBySide).toBe(true);
  expect(await page.locator('#code-sample').textContent()).toBe(beforeCode);
  expect(await checkIdentityPreserved(page, tracked)).toBe(true);
  await page.click('#copy-btn');
  await expect(page.locator('#copy-count')).toHaveText('2');

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual(['sidebar', 'doc-body']);
  expect(await page.evaluate(() => document.getElementById('code-sample').style.backgroundColor)).toBe('');
});

test('Fixture 5 (Landing Page): hero polish, 3-column feature grid, testimonial/CTA band, and undo', async ({ page }) => {
  const fixture = getFixtureById('landing');
  await setupPage(page, fixture.pathSuffix, fixture.htmlBody, fixture.styleCss);

  const tracked = ['#hero', '#hero-title', '#feat-1', '#feat-2', '#feat-3', '#quote', '#bottom-cta', '#hero-cta', '#bottom-btn', '#hero-link'];
  await snapshotInvariants(page, tracked);
  await page.click('#hero-cta');
  await expect(page.locator('#cta-count')).toHaveText('1');

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const heroId = findId(bp, (n) => n.t === 'section' && bp.nodes[n.c?.[0]]?.tx?.includes('Ship Safer'));
  const feat1 = findId(bp, (n) => n.t === 'div' && bp.nodes[n.c?.[0]]?.tx === 'Fast');
  const feat2 = findId(bp, (n) => n.t === 'div' && bp.nodes[n.c?.[0]]?.tx === 'Safe');
  const feat3 = findId(bp, (n) => n.t === 'div' && bp.nodes[n.c?.[0]]?.tx === 'Reversible');
  const quoteId = findId(bp, (n) => n.t === 'blockquote');
  const bottomCtaId = findId(bp, (n) => n.t === 'section' && bp.nodes[n.c?.[0]]?.tx?.includes('Ready to try'));
  const heroCtaId = findIdByText(bp, 'Get Started');

  const plan = {
    version: '2.0',
    intent: 'Modern dark SaaS landing page with 3-column feature grid and side-by-side testimonial CTA band',
    global: {
      colorScheme: 'dark',
      cssVariables: {
        '--lp-bg': '#09090b',
        '--lp-surface': '#18181b',
        '--lp-ink': '#fafafa',
        '--lp-accent': '#6366f1',
      },
    },
    operations: [
      { operationId: 'op1', op: 'group', containerId: 'c1', tag: 'section', role: 'region', targets: [feat1, feat2, feat3], anchor: feat1, placement: 'before', attrs: { 'aria-label': 'Features' } },
      { operationId: 'op2', op: 'group', containerId: 'c2', tag: 'section', role: 'region', targets: [quoteId, bottomCtaId], anchor: quoteId, placement: 'before', attrs: { 'aria-label': 'Social proof and call to action' } },
      { operationId: 'op3', op: 'style', targetId: heroId, set: { backgroundColor: 'var(--lp-bg)', color: 'var(--lp-ink)', padding: '48px 24px', textAlign: 'center', borderBottom: '1px solid #27272a' } },
      { operationId: 'op4', op: 'style', targetId: heroCtaId, set: { backgroundColor: 'var(--lp-accent)', color: '#ffffff', padding: '12px 22px', borderRadius: '8px' } },
      { operationId: 'op5', op: 'style', targetId: 'c1', set: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '20px', padding: '32px 24px', backgroundColor: 'var(--lp-bg)' } },
      { operationId: 'op6', op: 'style', targetId: feat1, set: { backgroundColor: 'var(--lp-surface)', color: 'var(--lp-ink)', padding: '24px', borderRadius: '12px', border: '1px solid #27272a' } },
      { operationId: 'op7', op: 'style', targetId: feat2, set: { backgroundColor: 'var(--lp-surface)', color: 'var(--lp-ink)', padding: '24px', borderRadius: '12px', border: '1px solid #27272a' } },
      { operationId: 'op8', op: 'style', targetId: feat3, set: { backgroundColor: 'var(--lp-surface)', color: 'var(--lp-ink)', padding: '24px', borderRadius: '12px', border: '1px solid #27272a' } },
      { operationId: 'op9', op: 'style', targetId: 'c2', set: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '24px', padding: '28px 32px', backgroundColor: 'var(--lp-surface)', color: 'var(--lp-ink)' } },
    ],
  };

  const applyRes = await page.evaluate((p) => window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload: { plan: p } }), plan);
  console.log('CAPABILITY[landing]:', JSON.stringify({
    success: applyRes.success, status: applyRes.status, created: applyRes.createdCount,
    moved: applyRes.movedCount, visual: applyRes.visualCount, global: applyRes.globalCount,
    error: applyRes.error, code: applyRes.code,
  }));
  expect(applyRes.success).toBe(true);

  const check = await page.evaluate(() => {
    const f1 = document.getElementById('feat-1').getBoundingClientRect();
    const f2 = document.getElementById('feat-2').getBoundingClientRect();
    const f3 = document.getElementById('feat-3').getBoundingClientRect();
    const q = document.getElementById('quote').getBoundingClientRect();
    const b = document.getElementById('bottom-cta').getBoundingClientRect();
    return {
      featuresGrid: f1.right < f2.left && f2.right < f3.left && Math.abs(f1.top - f3.top) < 2,
      proofBandFlex: q.right < b.left,
    };
  });
  expect(check).toEqual({ featuresGrid: true, proofBandFlex: true });
  expect(await checkIdentityPreserved(page, tracked)).toBe(true);
  await page.click('#bottom-btn');
  await expect(page.locator('#cta-count')).toHaveText('2');

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(await page.evaluate(() => Array.from(document.getElementById('main').children).map((el) => el.id))).toEqual([
    'hero', 'feat-1', 'feat-2', 'feat-3', 'quote', 'bottom-cta',
  ]);
});

test('Capability Boundaries: records exact engine rejection reasons without weakening validation', async ({ page }) => {
  await setupPage(
    page,
    'boundaries',
    `
      <main id="main">
        <div id="flex-parent" style="display: flex;"><div id="fx1">F1</div><div id="fx2">F2</div></div>
        <div id="grid-parent" style="display: grid;"><div id="gr1">G1</div><div id="gr2">G2</div></div>
        <div id="block-parent"><div id="bl1">B1</div><div id="bl2">B2</div></div>
        <table id="tbl"><tbody id="tb"><tr id="tr1"><td>R1</td></tr><tr id="tr2"><td>R2</td></tr></tbody></table>
      </main>
    `
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const fx1 = findIdByText(bp, 'F1');
  const fx2 = findIdByText(bp, 'F2');
  const gr1 = findIdByText(bp, 'G1');
  const gr2 = findIdByText(bp, 'G2');
  const bl1 = findIdByText(bp, 'B1');
  const bl2 = findIdByText(bp, 'B2');
  const blockParent = findId(bp, (n) => n.t === 'div' && Array.isArray(n.c) && n.c.includes(bl1));
  const tr1 = findId(bp, (n) => n.t === 'tr' && bp.nodes[n.c?.[0]]?.tx === 'R1');
  const tr2 = findId(bp, (n) => n.t === 'tr' && bp.nodes[n.c?.[0]]?.tx === 'R2');

  const probes = [
    ['group-in-flex-parent', { version: '2.0', intent: 'flex', operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [fx1, fx2], anchor: fx1, placement: 'before' }] }],
    ['group-in-grid-parent', { version: '2.0', intent: 'grid', operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [gr1, gr2], anchor: gr1, placement: 'before' }] }],
    ['group-table-rows', { version: '2.0', intent: 'tr', operations: [{ operationId: 'op1', op: 'group', containerId: 'c1', tag: 'div', targets: [tr1, tr2], anchor: tr1, placement: 'before' }] }],
    ['nested-grouping-c1', { version: '2.0', intent: 'nest', operations: [
      { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'div', anchor: bl1, placement: 'before' },
      { operationId: 'op2', op: 'group', containerId: 'c2', tag: 'div', targets: ['c1'], anchor: 'c1', placement: 'before' },
    ] }],
    ['transition-shorthand', { version: '2.0', intent: 'trans', operations: [{ operationId: 'op1', op: 'style', targetId: bl1, set: { transition: 'all 0.2s' } }] }],
    ['important-value', { version: '2.0', intent: 'imp', operations: [{ operationId: 'op1', op: 'style', targetId: bl1, set: { color: 'red !important' } }] }],
    ['parent-grid-before-group', { version: '2.0', intent: 'seq', operations: [
      { operationId: 'op1', op: 'style', targetId: blockParent, set: { display: 'grid' } },
      { operationId: 'op2', op: 'group', containerId: 'c1', tag: 'section', targets: [bl1, bl2], anchor: bl1, placement: 'before', dependsOn: ['op1'] },
    ] }],
  ];

  const report = {};
  for (const [name, plan] of probes) {
    const res = await page.evaluate((p) => window.__sendContentMessage({ type: 'APPLY_MIXED_PLAN', payload: { plan: p } }), plan);
    expect(res.success).toBe(false);
    report[name] = {
      code: res.code || res.report?.diagnostics?.find((d) => d.level === 'error')?.code || res.report?.results?.find((r) => r.error)?.error?.code || null,
      status: res.status,
      phase: res.report?.phase || null,
      undoDepth: res.undoDepth,
    };
    expect(res.undoDepth).toBe(0);
  }
  console.log('CAPABILITY[boundaries]:', JSON.stringify(report, null, 2));
});

test('P4.1 Chromium class-attr lifecycle: fresh wrapper clean undo, external class preservation, and empty class="" preservation', async ({ page }) => {
  await setupPage(
    page,
    'class-attr-lifecycle',
    `<main id="main"><p id="p-empty" class="">Empty class</p><p id="p-none">No class</p><p id="p-ext">Ext class</p></main>`
  );

  const ins = await page.evaluate(() => window.__sendContentMessage({ type: 'INSPECT_PAGE' }));
  const bp = ins.data;
  const pEmptyId = findIdByText(bp, 'Empty class');
  const pNoneId = findIdByText(bp, 'No class');
  const pExtId = findIdByText(bp, 'Ext class');

  const applyRes = await page.evaluate(({ pEmptyId, pNoneId, pExtId }) => window.__sendContentMessage({
    type: 'APPLY_MIXED_PLAN',
    payload: {
      plan: {
        version: '2.0',
        intent: 'Verify class attribute presence and cleanup in Chromium',
        operations: [
          { operationId: 'op1', op: 'createContainer', containerId: 'c1', tag: 'section', anchor: pEmptyId, placement: 'before' },
          { operationId: 'op2', op: 'addClass', targetId: 'c1', class: 'tx-c1-a' },
          { operationId: 'op3', op: 'addClass', targetId: 'c1', class: 'tx-c1-b' },
          { operationId: 'op4', op: 'addClass', targetId: pEmptyId, class: 'tx-empty' },
          { operationId: 'op5', op: 'addClass', targetId: pNoneId, class: 'tx-none' },
          { operationId: 'op6', op: 'addClass', targetId: pExtId, class: 'tx-ext-base' },
        ],
      },
    },
  }), { pEmptyId, pNoneId, pExtId });
  expect(applyRes.success).toBe(true);
  expect(applyRes.undoDepth).toBe(1);

  // Add an external class to p-ext while keeping c1 untouched.
  await page.evaluate(() => {
    document.getElementById('p-ext').classList.add('site-added');
  });

  const undoRes = await page.evaluate(() => window.__sendContentMessage({ type: 'UNDO_LAST' }));
  expect(undoRes.success).toBe(true);
  expect(undoRes.status).toBe('restored');
  expect(undoRes.undoDepth).toBe(0);

  const after = await page.evaluate(() => ({
    mainChildren: Array.from(document.getElementById('main').children).map((el) => el.id),
    emptyHasAttr: document.getElementById('p-empty').hasAttribute('class'),
    emptyAttrVal: document.getElementById('p-empty').getAttribute('class'),
    noneHasAttr: document.getElementById('p-none').hasAttribute('class'),
    extHasAttr: document.getElementById('p-ext').hasAttribute('class'),
    extAttrVal: document.getElementById('p-ext').getAttribute('class'),
  }));
  expect(after).toEqual({
    mainChildren: ['p-empty', 'p-none', 'p-ext'],
    emptyHasAttr: true,
    emptyAttrVal: '',
    noneHasAttr: false,
    extHasAttr: true,
    extAttrVal: 'site-added',
  });
});
