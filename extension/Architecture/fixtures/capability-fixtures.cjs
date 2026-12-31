const crypto = require('node:crypto');

const BASE_CSS = `body { margin: 0; font-family: Georgia, serif; background: #ffffff; color: #111111; }
        * { box-sizing: border-box; }`;

const DEFAULT_VIEWPORT = Object.freeze({ width: 1280, height: 900 });

const SVG_PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="220"><rect width="600" height="220" fill="#cbd5e1"/><text x="24" y="120" font-size="28" fill="#334155">Editorial Photo</text></svg>'
);

const CAPABILITY_FIXTURES = Object.freeze([
  Object.freeze({
    id: 'editorial',
    label: 'Editorial/Article',
    pathSuffix: 'editorial',
    viewport: DEFAULT_VIEWPORT,
    baseCss: BASE_CSS,
    styleCss: '',
    htmlBody: `
      <header id="site-header"><a id="brand" href="/">The Dispatch</a><button id="bookmark-btn" type="button">Bookmark (<span id="bm-count">0</span>)</button></header>
      <main id="main">
        <article id="story">
          <h1 id="headline">Understanding Urban Transit</h1>
          <p id="meta">By Priya Rao · December 2026 · 6 min read</p>
          <figure id="hero-fig"><img id="hero-img" src="${SVG_PLACEHOLDER}" alt="Transit illustration" width="600" height="220"></figure>
          <p id="p1">Modern cities depend on predictable, high-frequency rail and bus networks that move millions efficiently.</p>
          <p id="p2">Dedicated lanes and clear wayfinding reduce commute times without expanding road capacity.</p>
          <h2 id="subhead">Design Lessons</h2>
          <p id="p3">Good stations pair legible typography with generous circulation space.</p>
        </article>
        <aside id="related">
          <h3>Related Stories</h3>
          <a id="rel-1" href="/stories/cycling">Cycling Corridors</a>
          <a id="rel-2" href="/stories/rail">Regional Rail</a>
        </aside>
      </main>
      <script>
        let bm = 0;
        document.getElementById('bookmark-btn').addEventListener('click', () => {
          bm += 1;
          document.getElementById('bm-count').textContent = String(bm);
        });
      </script>
    `,
    prompt: 'Transform this urban transit article into an immersive long-form editorial magazine experience. Reorganize the page into a cohesive two-column reading layout with the article as the primary editorial surface and the related stories elevated into a distinct supporting reading rail, establishing clear visual hierarchy across the headline, byline metadata, transit illustration figure, lead paragraphs, "Design Lessons" subhead, and body text. Apply a unified warm-paper editorial design system using global theme tokens (typography scale, measure, spacing, borders, and surface contrast) while keeping the header brand link, bookmark button and counter, hero illustration, all article text, and both related story links intact and interactive.',
  }),
  Object.freeze({
    id: 'ecommerce',
    label: 'E-commerce Listing',
    pathSuffix: 'ecommerce',
    viewport: DEFAULT_VIEWPORT,
    baseCss: BASE_CSS,
    styleCss: '',
    htmlBody: `
      <header id="shop-header">
        <a id="shop-logo" href="/">Northwind Gear</a>
        <form id="search-form" action="/search"><input id="search-input" type="search" name="q" placeholder="Search gear"><button id="search-btn" type="submit">Go</button></form>
        <div id="cart-badge">Cart: <span id="cart-count">0</span></div>
      </header>
      <main id="main">
        <aside id="filters">
          <label><input id="filter-stock" type="checkbox"> In stock only</label>
          <select id="sort-select" name="sort"><option value="pop">Popular</option><option value="price">Price</option></select>
        </aside>
        <article id="prod-1"><h2 id="pt-1">Trail Pack 30L</h2><p id="pp-1">$129</p><a id="pl-1" href="/p/pack">Details</a><button id="add-1" class="add-btn" type="button">Add to cart</button></article>
        <article id="prod-2"><h2 id="pt-2">Insulated Flask</h2><p id="pp-2">$38</p><a id="pl-2" href="/p/flask">Details</a><button id="add-2" class="add-btn" type="button">Add to cart</button></article>
        <article id="prod-3"><h2 id="pt-3">Camp Lantern</h2><p id="pp-3">$54</p><a id="pl-3" href="/p/lantern">Details</a><button id="add-3" class="add-btn" type="button">Add to cart</button></article>
      </main>
      <script>
        let cart = 0;
        document.querySelectorAll('.add-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            cart += 1;
            document.getElementById('cart-count').textContent = String(cart);
          });
        });
        document.getElementById('search-form').addEventListener('submit', (e) => e.preventDefault());
      </script>
    `,
    prompt: 'Redesign this outdoor gear listing into a deliberate product discovery storefront. Separate the filter/sort controls from the product catalog and organize the three products ("Trail Pack 30L", "Insulated Flask", and "Camp Lantern") into a balanced multi-column product grid with clear visual emphasis distinguishing the flagship Trail Pack card from the supporting items. Establish a cohesive shopping visual system across the top header, search form, cart badge, filter bar, product cards, prices, details links, and "Add to cart" actions using global design tokens, while preserving all form controls, prices, product details links, cart badge/counter, and interactive buttons.',
  }),
  Object.freeze({
    id: 'dashboard',
    label: 'Dashboard',
    pathSuffix: 'dashboard',
    viewport: DEFAULT_VIEWPORT,
    baseCss: BASE_CSS,
    styleCss: '',
    htmlBody: `
      <nav id="top-nav"><a id="nav-ov" href="/overview">Overview</a><a id="nav-rep" href="/reports">Reports</a></nav>
      <main id="main">
        <div id="kpi-rev"><h3>Revenue</h3><p>$84,200</p></div>
        <div id="kpi-usr"><h3>Active Users</h3><p>12,480</p></div>
        <div id="kpi-up"><h3>Uptime</h3><p>99.98%</p></div>
        <button id="act-refresh" type="button">Refresh (<span id="ref-count">0</span>)</button>
        <button id="act-export" type="button">Export CSV</button>
        <table id="metrics-table">
          <thead><tr><th>Service</th><th>Latency</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>API</td><td>42ms</td><td>Healthy</td></tr>
            <tr><td>Billing</td><td>68ms</td><td>Healthy</td></tr>
          </tbody>
        </table>
      </main>
      <script>
        let r = 0;
        document.getElementById('act-refresh').addEventListener('click', () => {
          r += 1;
          document.getElementById('ref-count').textContent = String(r);
        });
      </script>
    `,
    prompt: 'Reorganize this operations dashboard into a coherent analytical workspace with a clear visual relationship between metrics, controls, and service-level data. Group the three KPI blocks (Revenue, Active Users, Uptime) into a prominent horizontal metric band, consolidate the Refresh and Export CSV buttons into a dedicated aligned action toolbar, and frame the service latency table as a distinct, readable analytical panel beneath them. Apply a crisp dark analytical theme using global CSS variables across the top navigation, KPI surfaces, metric typography, toolbar controls, and table styling, while keeping every KPI value, table row, navigation link, and button (including the refresh counter) intact and functional.',
  }),
  Object.freeze({
    id: 'docs',
    label: 'Documentation/Wiki',
    pathSuffix: 'docs',
    viewport: DEFAULT_VIEWPORT,
    baseCss: BASE_CSS,
    styleCss: '',
    htmlBody: `
      <header id="docs-header"><a id="docs-home" href="/docs">Docs Home</a></header>
      <main id="main">
        <aside id="sidebar">
          <a id="s-intro" href="#intro">Introduction</a>
          <a id="s-api" href="#api">API Reference</a>
        </aside>
        <article id="doc-body">
          <section id="intro">
            <h1>Getting Started</h1>
            <p>Install the CLI and inspect your target page.</p>
          </section>
          <section id="api">
            <h2>API Reference</h2>
            <pre id="code-sample"><code>const res = applyMixedPlan(plan, blueprint, ctx);</code></pre>
            <button id="copy-btn" type="button">Copy (<span id="copy-count">0</span>)</button>
          </section>
        </article>
      </main>
      <script>
        let c = 0;
        document.getElementById('copy-btn').addEventListener('click', () => {
          c += 1;
          document.getElementById('copy-count').textContent = String(c);
        });
      </script>
    `,
    prompt: 'Transform this developer documentation page into an immersive, structured knowledge archive. Reorganize the navigation sidebar and main documentation article into a balanced side-by-side workspace with a dedicated rail for the "Introduction" and "API Reference" links and a generously padded, easy-to-scan reading column for the Getting Started and API Reference sections. Give the code sample high-contrast technical styling paired visually with the Copy button and counter, using a coherent global token palette, crisp typography, borders, and spacing across the header, sidebar, section hierarchy, and code block—while preserving all documentation text, the exact code snippet, anchor links, and copy interaction.',
  }),
  Object.freeze({
    id: 'landing',
    label: 'Landing Page',
    pathSuffix: 'landing',
    viewport: DEFAULT_VIEWPORT,
    baseCss: BASE_CSS,
    styleCss: '',
    htmlBody: `
      <header id="lp-header"><a id="lp-brand" href="/">Acme Cloud</a></header>
      <main id="main">
        <section id="hero">
          <h1 id="hero-title">Ship Safer UI Changes</h1>
          <p id="hero-sub">Declarative, reversible webpage transformations.</p>
          <a id="hero-link" href="#features">Explore features</a>
          <button id="hero-cta" class="cta-btn" type="button">Get Started (<span id="cta-count">0</span>)</button>
        </section>
        <div id="feat-1"><h3>Fast</h3><p>Deterministic DAG execution.</p></div>
        <div id="feat-2"><h3>Safe</h3><p>Live preservation verification.</p></div>
        <div id="feat-3"><h3>Reversible</h3><p>Conflict-safe residual undo.</p></div>
        <blockquote id="quote">“Saved our redesign review cycle.” — Maya Chen</blockquote>
        <section id="bottom-cta"><h2>Ready to try it?</h2><button id="bottom-btn" class="cta-btn" type="button">Start Free</button></section>
      </main>
      <script>
        let n = 0;
        document.querySelectorAll('.cta-btn').forEach((b) => {
          b.addEventListener('click', () => {
            n += 1;
            document.getElementById('cta-count').textContent = String(n);
          });
        });
      </script>
    `,
    prompt: 'Redesign this Acme Cloud landing page into a distinctive, modern product showcase with a clear narrative flow from hero to capabilities to social proof and conversion. Present the hero as a commanding full-width opening band with clear hierarchy between headline, subtitle, explore link, and primary CTA; group the three capability blocks (Fast, Safe, Reversible) into a balanced three-column feature grid; and unify the Maya Chen quote with the bottom "Ready to try it?" section into a cohesive social-proof and conversion band. Apply a bold, unified dark SaaS visual system via global CSS variables (background depth, surface cards, accent color, typography, and spacing) while preserving all copy, links, quote attribution, CTA buttons, and the CTA counter.',
  }),
]);

function getFixtureById(id) {
  return CAPABILITY_FIXTURES.find((f) => f.id === id) || null;
}

function computeFixtureHash(fixture) {
  const payload = JSON.stringify({
    id: fixture.id,
    pathSuffix: fixture.pathSuffix,
    viewport: fixture.viewport,
    baseCss: fixture.baseCss,
    styleCss: fixture.styleCss || '',
    htmlBody: fixture.htmlBody,
  });
  return {
    bodyBytes: Buffer.byteLength(fixture.htmlBody, 'utf8'),
    bodySha256: crypto.createHash('sha256').update(fixture.htmlBody, 'utf8').digest('hex'),
    fullSha256: crypto.createHash('sha256').update(payload, 'utf8').digest('hex'),
  };
}

module.exports = {
  BASE_CSS,
  DEFAULT_VIEWPORT,
  SVG_PLACEHOLDER,
  CAPABILITY_FIXTURES,
  getFixtureById,
  computeFixtureHash,
};
