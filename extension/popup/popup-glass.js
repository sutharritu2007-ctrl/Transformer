// extension/popup/popup-glass.js
//
// Isolated liquid-glass ambient refraction & cursor-lighting controller.
// Builds a real blurred environmental color field directly from the active
// tab's DOM-sampled colors (zero screenshots, zero fixed theme gradients)
// and drives smooth cursor-responsive refraction and Fresnel rim lighting.

(function () {
  'use strict';

  // Neutral, airy clear-smoked glass fallback when webpage colors are unavailable
  // (e.g., restricted browser URLs or uninjected tabs).
  const DEFAULT_AMBIENT_THEME = Object.freeze({
    primaryRgb: Object.freeze([36, 40, 48]),
    secondaryRgb: Object.freeze([52, 56, 66]),
    accentRgb: Object.freeze([226, 232, 240]),
    samples: Object.freeze([]),
    luminance: 0.16,
    saturation: 0.08,
    temperature: 'neutral',
    isDark: true,
    source: 'fallback',
  });

  const REST_CURSOR_X = 0.5;
  const REST_CURSOR_Y = 0.14;
  const LERP_FACTOR = 0.12;
  const SETTLE_EPSILON = 0.001;

  function clamp(num, min, max) {
    if (!Number.isFinite(num)) return min;
    return num < min ? min : num > max ? max : num;
  }

  function sanitizeRgb(input, fallback) {
    if (!Array.isArray(input) || input.length !== 3) {
      return [fallback[0], fallback[1], fallback[2]];
    }
    const r = Number(input[0]);
    const g = Number(input[1]);
    const b = Number(input[2]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      return [fallback[0], fallback[1], fallback[2]];
    }
    return [
      Math.round(clamp(r, 0, 255)),
      Math.round(clamp(g, 0, 255)),
      Math.round(clamp(b, 0, 255)),
    ];
  }

  function sanitizeSamples(rawSamples) {
    if (!Array.isArray(rawSamples)) return [];
    const out = [];
    for (let i = 0; i < rawSamples.length && out.length < 9; i++) {
      const s = rawSamples[i];
      if (!s || typeof s !== 'object') continue;
      const x = Number(s.x);
      const y = Number(s.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (!Array.isArray(s.rgb) || s.rgb.length !== 3) continue;
      const r = Number(s.rgb[0]);
      const g = Number(s.rgb[1]);
      const b = Number(s.rgb[2]);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      out.push({
        x: clamp(x, 0, 1),
        y: clamp(y, 0, 1),
        rgb: [
          Math.round(clamp(r, 0, 255)),
          Math.round(clamp(g, 0, 255)),
          Math.round(clamp(b, 0, 255)),
        ],
      });
    }
    return out;
  }

  function relLum(rgb) {
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    const l = (max + min) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
      else if (max === gn) h = ((bn - rn) / d + 2) / 6;
      else h = ((rn - gn) / d + 4) / 6;
    }
    return { h, s, l };
  }

  function rgbTriplet(rgb) {
    return `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`;
  }

  function normalizeAmbientTheme(raw) {
    if (!raw || typeof raw !== 'object') {
      return DEFAULT_AMBIENT_THEME;
    }
    const primaryRgb = sanitizeRgb(raw.primaryRgb, DEFAULT_AMBIENT_THEME.primaryRgb);
    const secondaryRgb = sanitizeRgb(raw.secondaryRgb, primaryRgb);
    const accentRgb = sanitizeRgb(raw.accentRgb, secondaryRgb);
    const samples = sanitizeSamples(raw.samples);
    const luminance = Number.isFinite(raw.luminance)
      ? clamp(raw.luminance, 0, 1)
      : relLum(primaryRgb);
    const saturation = Number.isFinite(raw.saturation)
      ? clamp(raw.saturation, 0, 1)
      : rgbToHsl(primaryRgb[0], primaryRgb[1], primaryRgb[2]).s;
    const temperature =
      raw.temperature === 'warm' || raw.temperature === 'cool' || raw.temperature === 'neutral'
        ? raw.temperature
        : 'neutral';
    const isDark = typeof raw.isDark === 'boolean' ? raw.isDark : luminance < 0.45;
    const source = typeof raw.source === 'string' && raw.source.length > 0 ? raw.source : 'dom';

    return {
      primaryRgb,
      secondaryRgb,
      accentRgb,
      samples,
      luminance,
      saturation,
      temperature,
      isDark,
      source,
    };
  }

  /**
   * Compose a live spatial background image directly from the active webpage's
   * sampled RGB field — no fixed gradients or predefined palettes.
   */
  function buildSpatialBackdrop(theme) {
    const layers = [];

    if (theme.samples.length >= 3) {
      for (const s of theme.samples) {
        const px = Math.round(s.x * 100);
        const py = Math.round(s.y * 100);
        layers.push(
          `radial-gradient(62% 58% at ${px}% ${py}%, rgba(${rgbTriplet(s.rgb)}, 0.88) 0%, rgba(${rgbTriplet(s.rgb)}, 0) 78%)`
        );
      }
    } else {
      layers.push(
        `radial-gradient(85% 75% at 18% 12%, rgba(${rgbTriplet(theme.primaryRgb)}, 0.82) 0%, transparent 72%)`,
        `radial-gradient(78% 70% at 84% 26%, rgba(${rgbTriplet(theme.accentRgb)}, 0.46) 0%, transparent 70%)`,
        `radial-gradient(92% 78% at 50% 94%, rgba(${rgbTriplet(theme.secondaryRgb)}, 0.72) 0%, transparent 76%)`
      );
    }

    // Subtle accent caustic bloom from the page's actual accent color.
    if (theme.source !== 'fallback') {
      layers.push(
        `radial-gradient(56% 50% at 76% 18%, rgba(${rgbTriplet(theme.accentRgb)}, 0.34) 0%, transparent 72%)`
      );
    }

    return layers.join(', ');
  }

  /**
   * Derive adaptive notification-style liquid glass material tokens.
   * Respects actual webpage polarity: airy crystalline glass over light pages,
   * silky clear-smoked translucent glass over dark pages.
   */
  function deriveGlassTokens(theme) {
    const isLight = !theme.isDark;
    const baseRgb = theme.primaryRgb;

    return {
      '--ambient-primary-rgb': rgbTriplet(theme.primaryRgb),
      '--ambient-secondary-rgb': rgbTriplet(theme.secondaryRgb),
      '--ambient-accent-rgb': rgbTriplet(theme.accentRgb),
      '--env-base-rgb': rgbTriplet(baseRgb),
      '--env-spatial-bg': buildSpatialBackdrop(theme),

      // Highly translucent liquid glass surface fill (never an opaque dark slab)
      '--glass-fill-top': isLight ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.11)',
      '--glass-fill-mid': isLight ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.045)',
      '--glass-fill-bottom': isLight ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.07)',
      '--glass-surface-alpha': isLight ? '0.22' : '0.10',
      '--glass-blur': isLight ? '28px' : '30px',
      '--glass-saturate': isLight ? '190%' : '175%',

      // Crisp optical rim highlights (Fresnel light catch around rounded edges)
      '--glass-rim-bright': isLight ? 'rgba(255, 255, 255, 0.82)' : 'rgba(255, 255, 255, 0.44)',
      '--glass-rim-soft': isLight ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.11)',
      '--glass-inner-glow': isLight ? 'rgba(255, 255, 255, 0.56)' : 'rgba(255, 255, 255, 0.18)',
      '--glass-drop-shadow': isLight
        ? '0 18px 42px rgba(15, 23, 42, 0.16), 0 4px 14px rgba(15, 23, 42, 0.10)'
        : '0 20px 46px rgba(0, 0, 0, 0.38), 0 4px 14px rgba(0, 0, 0, 0.22)',
      '--glass-specular-peak': isLight ? '0.46' : '0.28',
      '--glass-noise-opacity': isLight ? '0.022' : '0.032',

      // Adaptive foreground typography for crisp AA+ legibility in both modes
      '--text-primary': isLight ? 'rgba(12, 16, 26, 0.94)' : 'rgba(255, 255, 255, 0.95)',
      '--text-secondary': isLight ? 'rgba(24, 32, 48, 0.78)' : 'rgba(232, 238, 248, 0.78)',
      '--text-muted': isLight ? 'rgba(42, 52, 72, 0.68)' : 'rgba(206, 214, 228, 0.66)',
      '--status-success': isLight ? '#047857' : '#6ee7b7',
      '--status-warning': isLight ? '#b45309' : '#fcd34d',
      '--status-error': isLight ? '#b91c1c' : '#fca5a5',

      // Translucent glass controls
      '--control-bg': isLight ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.08)',
      '--control-bg-hover': isLight ? 'rgba(255, 255, 255, 0.54)' : 'rgba(255, 255, 255, 0.15)',
      '--control-bg-primary': isLight
        ? `rgba(${rgbTriplet(theme.accentRgb)}, 0.20)`
        : `rgba(${rgbTriplet(theme.accentRgb)}, 0.22)`,
      '--control-bg-primary-hover': isLight
        ? `rgba(${rgbTriplet(theme.accentRgb)}, 0.32)`
        : `rgba(${rgbTriplet(theme.accentRgb)}, 0.34)`,
      '--control-border': isLight ? 'rgba(255, 255, 255, 0.68)' : 'rgba(255, 255, 255, 0.22)',
      '--control-border-outer': isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.12)',
      '--input-bg': isLight ? 'rgba(255, 255, 255, 0.30)' : 'rgba(255, 255, 255, 0.06)',
      '--input-bg-focus': isLight ? 'rgba(255, 255, 255, 0.52)' : 'rgba(255, 255, 255, 0.11)',
      '--input-placeholder': isLight ? 'rgba(30, 41, 59, 0.52)' : 'rgba(220, 228, 242, 0.50)',
      '--code-bg': isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(0, 0, 0, 0.28)',
      '--code-text': isLight ? '#0f172a' : '#eaf0fb',
      '--preview-block-bg': isLight ? 'rgba(255, 255, 255, 0.30)' : 'rgba(255, 255, 255, 0.06)',
      '--option-bg': isLight ? '#f4f6fa' : '#181c24',
      '--option-text': isLight ? '#0f172a' : '#f4f7ff',
    };
  }

  function applyAmbientTheme(rawTheme, rootEl = document.documentElement) {
    const theme = normalizeAmbientTheme(rawTheme);
    const tokens = deriveGlassTokens(theme);
    for (const [prop, val] of Object.entries(tokens)) {
      rootEl.style.setProperty(prop, val);
    }
    rootEl.dataset.ambientMode = theme.isDark ? 'dark' : 'light';
    rootEl.dataset.ambientTemp = theme.temperature;
    rootEl.dataset.ambientSource = theme.source;
    return theme;
  }

  function createCursorLightController(options = {}) {
    const rootEl = options.rootEl || document.documentElement;
    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const isReducedMotion = () => Boolean(reducedMotionQuery && reducedMotionQuery.matches);

    let vw = Math.max(window.innerWidth || 368, 1);
    let vh = Math.max(window.innerHeight || 520, 1);
    let surfaceCache = [];

    let targetX = REST_CURSOR_X;
    let targetY = REST_CURSOR_Y;
    let targetActive = 0;

    let currentX = REST_CURSOR_X;
    let currentY = REST_CURSOR_Y;
    let currentActive = 0;

    let rafId = null;
    let destroyed = false;

    function refreshBounds() {
      vw = Math.max(window.innerWidth || 368, 1);
      vh = Math.max(window.innerHeight || 520, 1);
      const nodes = document.querySelectorAll('.glass-surface');
      surfaceCache = [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (el.classList.contains('hidden')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          surfaceCache.push({ el, rect });
        }
      }
    }

    function writeProperties() {
      const pxX = currentX * vw;
      const pxY = currentY * vh;
      const dx = currentX - 0.5;
      const dy = currentY - 0.5;
      const angleDeg = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 90) * 10) / 10;

      rootEl.style.setProperty('--cursor-x', `${(currentX * 100).toFixed(2)}%`);
      rootEl.style.setProperty('--cursor-y', `${(currentY * 100).toFixed(2)}%`);
      rootEl.style.setProperty('--cursor-active', currentActive.toFixed(3));
      rootEl.style.setProperty('--light-angle', `${angleDeg}deg`);
      rootEl.style.setProperty('--rim-angle', `${angleDeg}deg`);
      // Subtle optical refraction shift of the blurred page field behind the glass.
      rootEl.style.setProperty('--shift-x', `${(-dx * 18).toFixed(2)}px`);
      rootEl.style.setProperty('--shift-y', `${(-dy * 14).toFixed(2)}px`);

      for (let i = 0; i < surfaceCache.length; i++) {
        const { el, rect } = surfaceCache[i];
        const lx = pxX - rect.left;
        const ly = pxY - rect.top;
        const cx = Math.max(rect.left, Math.min(pxX, rect.right));
        const cy = Math.max(rect.top, Math.min(pxY, rect.bottom));
        const dist = Math.hypot(pxX - cx, pxY - cy);
        const proximity = clamp(1 - dist / 200, 0, 1) * currentActive;
        const localAngle = Math.round(((Math.atan2(ly - rect.height / 2, lx - rect.width / 2) * 180) / Math.PI + 90) * 10) / 10;
        el.style.setProperty('--panel-x', `${lx.toFixed(1)}px`);
        el.style.setProperty('--panel-y', `${ly.toFixed(1)}px`);
        el.style.setProperty('--panel-glow', proximity.toFixed(3));
        el.style.setProperty('--panel-angle', `${localAngle}deg`);
      }
    }

    function tick() {
      rafId = null;
      if (destroyed) return;

      const dx = targetX - currentX;
      const dy = targetY - currentY;
      const da = targetActive - currentActive;

      if (
        Math.abs(dx) < SETTLE_EPSILON &&
        Math.abs(dy) < SETTLE_EPSILON &&
        Math.abs(da) < SETTLE_EPSILON
      ) {
        currentX = targetX;
        currentY = targetY;
        currentActive = targetActive;
        writeProperties();
        return;
      }

      currentX += dx * LERP_FACTOR;
      currentY += dy * LERP_FACTOR;
      currentActive += da * LERP_FACTOR;
      writeProperties();
      rafId = window.requestAnimationFrame(tick);
    }

    function scheduleTick() {
      if (destroyed || isReducedMotion()) return;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    }

    function onPointerMove(e) {
      if (destroyed || isReducedMotion()) return;
      if (surfaceCache.length === 0) refreshBounds();
      targetX = clamp(e.clientX / vw, 0, 1);
      targetY = clamp(e.clientY / vh, 0, 1);
      targetActive = 1;
      scheduleTick();
    }

    function resetToRest(immediate = false) {
      targetX = REST_CURSOR_X;
      targetY = REST_CURSOR_Y;
      targetActive = 0;
      if (immediate || isReducedMotion()) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        currentX = REST_CURSOR_X;
        currentY = REST_CURSOR_Y;
        currentActive = 0;
        writeProperties();
        return;
      }
      scheduleTick();
    }

    function onPointerLeave() {
      resetToRest(false);
    }

    function onPointerEnter() {
      refreshBounds();
    }

    function onVisibilityChange() {
      if (document.hidden) resetToRest(true);
    }

    function onPageHide() {
      resetToRest(true);
    }

    function onResize() {
      refreshBounds();
      writeProperties();
    }

    refreshBounds();
    writeProperties();

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerenter', onPointerEnter, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('resize', onResize, { passive: true });

    return {
      refreshBounds,
      resetToRest,
      getState() {
        return {
          targetX,
          targetY,
          targetActive,
          currentX,
          currentY,
          currentActive,
          reducedMotion: isReducedMotion(),
        };
      },
      destroy() {
        destroyed = true;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerenter', onPointerEnter);
        document.removeEventListener('pointerleave', onPointerLeave);
        document.removeEventListener('mouseleave', onPointerLeave);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('resize', onResize);
      },
    };
  }

  globalThis.TransformerPopupGlass = Object.freeze({
    DEFAULT_AMBIENT_THEME,
    normalizeAmbientTheme,
    deriveGlassTokens,
    applyAmbientTheme,
    createCursorLightController,
  });
})();
