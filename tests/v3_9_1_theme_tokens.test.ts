import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  LEGACY_STORAGE_KEYS,
  THEME_META_COLOR,
  UI_PREFS_STORAGE_KEY,
  detectInitialThemePref,
  mergeUiPrefs,
  parseThemePref,
  resolveTheme,
  type StorageLike,
} from '../src/lib/theme/themePrefs.ts';
import {
  compositeOver,
  contrastRatio,
  parseCssColor,
  withAlpha,
} from '../src/lib/theme/colorUtils.ts';
import {
  DARK_CANVAS_PALETTE,
  LIGHT_CANVAS_PALETTE,
  hashSeriesColor,
  readCanvasPalette,
  resetCanvasPaletteCache,
} from '../src/lib/theme/canvasPalette.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');

function extractCssBlockVars(css: string, headerPattern: RegExp): Record<string, string> {
  const match = headerPattern.exec(css);
  assert.ok(match, `Expected CSS block matching ${headerPattern}`);
  const startBrace = css.indexOf('{', match.index);
  assert.ok(startBrace >= 0);

  let depth = 0;
  let endBrace = -1;
  for (let i = startBrace; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) {
        endBrace = i;
        break;
      }
    }
  }
  assert.ok(endBrace > startBrace, `Unterminated CSS block for ${headerPattern}`);

  const body = css.slice(startBrace + 1, endBrace);
  const vars: Record<string, string> = {};
  const declRe = /(--(?:color|shadow)-[a-z0-9-]+)\s*:\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = declRe.exec(body)) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

function makeMemoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

function runThemeInitInVm(
  storageMap: Record<string, string>,
  systemDark: boolean,
): { theme: string | undefined; themePref: string | undefined; metaColor: string } {
  const scriptSrc = fs.readFileSync(path.join(repoRoot, 'public', 'theme-init.js'), 'utf8');
  const storage = makeMemoryStorage(storageMap);
  const dataset: Record<string, string> = {};
  let metaContent = '#08090b';
  const metaNode = {
    setAttribute(name: string, value: string) {
      if (name === 'content') metaContent = value;
    },
  };
  const sandbox = {
    localStorage: storage,
    window: {
      matchMedia(query: string) {
        return { matches: query === '(prefers-color-scheme: dark)' ? systemDark : false };
      },
    },
    document: {
      documentElement: { dataset },
      querySelector(selector: string) {
        return selector === 'meta[name="theme-color"]' ? metaNode : null;
      },
    },
  };
  vm.runInNewContext(scriptSrc, sandbox);
  return {
    theme: dataset.theme,
    themePref: dataset.themePref,
    metaColor: metaContent,
  };
}

describe('v3.9.1 theme tokens & WCAG 2.1 contrast', () => {
  const tokensCss = fs.readFileSync(path.join(repoRoot, 'src', 'styles', 'tokens.css'), 'utf8');
  const darkVars = extractCssBlockVars(tokensCss, /@theme\s*\{/);
  const lightVars = extractCssBlockVars(tokensCss, /:root\[data-theme='light'\]\s*\{/);

  it('maintains complete dark/light token parity for all non-derived color and shadow tokens', () => {
    const darkBaseKeys = Object.keys(darkVars)
      .filter((k) => {
        const val = darkVars[k];
        // Derived via color-mix() or temporary var() aliases compute automatically on :root
        return !val.startsWith('color-mix(') && !val.startsWith('var(');
      })
      .sort();
    const lightKeys = Object.keys(lightVars).sort();

    assert.deepEqual(lightKeys, darkBaseKeys, 'Light theme must define every non-derived dark token');

    // Canvas and chart tokens must stay pure hex/rgb (no color-mix) for Canvas 2D compatibility
    for (const [label, vars] of [
      ['dark', darkVars],
      ['light', lightVars],
    ] as const) {
      for (const [k, v] of Object.entries(vars)) {
        if (k.startsWith('--color-canvas-') || k.startsWith('--color-chart-')) {
          assert.equal(v.includes('color-mix'), false, `${label} ${k} must not use color-mix()`);
          assert.doesNotThrow(() => parseCssColor(v), `${label} ${k} (${v}) must be parseable by colorUtils`);
        }
      }
    }
  });

  it('satisfies WCAG 2.1 AA/AAA contrast ratios across all dark and light semantic pairs', () => {
    const checkTheme = (mode: 'dark' | 'light', vars: Record<string, string>) => {
      const checks: Array<{ name: string; fg: string; bg: string; min: number; tint?: { color: string; alpha: number } }> = [
        { name: 'fg / bg', fg: vars['--color-fg'], bg: vars['--color-bg'], min: 7.0 },
        { name: 'fg / surface', fg: vars['--color-fg'], bg: vars['--color-surface'], min: 7.0 },
        { name: 'fg / surface-2', fg: vars['--color-fg'], bg: vars['--color-surface-2'], min: 7.0 },
        { name: 'fg-muted / bg', fg: vars['--color-fg-muted'], bg: vars['--color-bg'], min: 4.5 },
        { name: 'fg-muted / surface', fg: vars['--color-fg-muted'], bg: vars['--color-surface'], min: 4.5 },
        { name: 'fg-muted / surface-2', fg: vars['--color-fg-muted'], bg: vars['--color-surface-2'], min: 4.5 },
        { name: 'fg-subtle / bg', fg: vars['--color-fg-subtle'], bg: vars['--color-bg'], min: 4.5 },
        { name: 'fg-subtle / surface', fg: vars['--color-fg-subtle'], bg: vars['--color-surface'], min: 4.5 },
        { name: 'fg-subtle / surface-2', fg: vars['--color-fg-subtle'], bg: vars['--color-surface-2'], min: 4.5 },
        {
          name: 'accent-fg / accent-dim@surface-2',
          fg: vars['--color-accent-fg'],
          bg: vars['--color-surface-2'],
          tint: { color: vars['--color-accent'], alpha: 0.12 },
          min: 4.5,
        },
        { name: 'on-accent / accent-solid', fg: vars['--color-on-accent'], bg: vars['--color-accent-solid'], min: 4.5 },
        { name: 'accent (UI/border) / surface', fg: vars['--color-accent'], bg: vars['--color-surface'], min: 3.0 },
        {
          name: 'ok-fg / ok-dim@surface-2',
          fg: vars['--color-ok-fg'],
          bg: vars['--color-surface-2'],
          tint: { color: vars['--color-ok'], alpha: 0.12 },
          min: 4.5,
        },
        {
          name: 'warn-fg / warn-dim@surface-2',
          fg: vars['--color-warn-fg'],
          bg: vars['--color-surface-2'],
          tint: { color: vars['--color-warn'], alpha: 0.12 },
          min: 4.5,
        },
        {
          name: 'err-fg / err-dim@surface-2',
          fg: vars['--color-err-fg'],
          bg: vars['--color-surface-2'],
          tint: { color: vars['--color-err'], alpha: 0.12 },
          min: 4.5,
        },
        { name: 'chart-3 (RSSI axis) / canvas-bg', fg: vars['--color-chart-3'], bg: vars['--color-canvas-bg'], min: 4.5 },
        { name: 'canvas-label / canvas-bg', fg: vars['--color-canvas-label'], bg: vars['--color-canvas-bg'], min: 4.5 },
        { name: 'seg7 lit (accent-fg) / inset', fg: vars['--color-accent-fg'], bg: vars['--color-inset'], min: 4.5 },
        { name: 'lcd-green-fg / lcd-green-on', fg: vars['--color-lcd-green-fg'], bg: vars['--color-lcd-green-on'], min: 4.5 },
        { name: 'lcd-blue-fg / lcd-blue-on', fg: vars['--color-lcd-blue-fg'], bg: vars['--color-lcd-blue-on'], min: 4.5 },
        { name: 'lcd-oled-fg / lcd-oled-on', fg: vars['--color-lcd-oled-fg'], bg: vars['--color-lcd-oled-on'], min: 4.5 },
      ];

      for (const c of checks) {
        const effectiveBg = c.tint ? compositeOver(c.tint.color, c.bg, c.tint.alpha) : c.bg;
        const ratio = contrastRatio(c.fg, effectiveBg);
        assert.ok(
          ratio >= c.min,
          `[${mode}] ${c.name} contrast ${ratio.toFixed(2)}:1 is below ${c.min}:1`,
        );
      }
    };

    checkTheme('dark', darkVars);
    checkTheme('light', lightVars);
  });

  it('includes prefers-contrast: more and prefers-reduced-motion: reduce rules', () => {
    assert.ok(tokensCss.includes('@media (prefers-contrast: more)'), 'Missing prefers-contrast: more override');
    assert.ok(tokensCss.includes('@media (prefers-reduced-motion: reduce)'), 'Missing prefers-reduced-motion rule');
  });
});

describe('v3.9.1 themePrefs & theme-init.js parity', () => {
  const matrix: Array<{ name: string; storage: Record<string, string>; expectedPref: 'system' | 'dark' | 'light' }> = [
    { name: 'brand new user (empty storage)', storage: {}, expectedPref: 'system' },
    { name: 'legacy workspace_v2 only', storage: { openserial_studio_workspace_v2: '{}' }, expectedPref: 'dark' },
    { name: 'legacy bridge_v1 only', storage: { openserial_studio_bridge_v1: '{}' }, expectedPref: 'dark' },
    { name: 'legacy shield_v1 only', storage: { openserial_studio_shield_v1: '{}' }, expectedPref: 'dark' },
    { name: 'legacy usb_baud_v1 only', storage: { openserial_studio_usb_baud_v1: '{}' }, expectedPref: 'dark' },
    { name: 'legacy ui_v1 without themePref', storage: { [UI_PREFS_STORAGE_KEY]: '{"uiFontScale":"large"}' }, expectedPref: 'dark' },
    { name: 'ui_v1 with corrupt themePref value', storage: { [UI_PREFS_STORAGE_KEY]: '{"themePref":"neon"}' }, expectedPref: 'dark' },
    { name: 'ui_v1 with malformed JSON', storage: { [UI_PREFS_STORAGE_KEY]: '{not-json' }, expectedPref: 'system' },
    { name: 'explicit light pref', storage: { [UI_PREFS_STORAGE_KEY]: '{"themePref":"light"}' }, expectedPref: 'light' },
    { name: 'explicit dark pref', storage: { [UI_PREFS_STORAGE_KEY]: '{"themePref":"dark"}' }, expectedPref: 'dark' },
    { name: 'explicit system pref (overrides legacy keys)', storage: { [UI_PREFS_STORAGE_KEY]: '{"themePref":"system"}', openserial_studio_workspace_v2: '{}' }, expectedPref: 'system' },
  ];

  it('matches themePrefs.ts and public/theme-init.js across the entire legacy/OS matrix', () => {
    assert.equal(LEGACY_STORAGE_KEYS.length, 5);
    assert.equal(parseThemePref('light'), 'light');
    assert.equal(parseThemePref('invalid'), null);

    for (const tc of matrix) {
      const detected = detectInitialThemePref(makeMemoryStorage(tc.storage));
      assert.equal(detected, tc.expectedPref, `themePrefs.ts failed for: ${tc.name}`);

      for (const systemDark of [true, false]) {
        const expectedResolved = resolveTheme(tc.expectedPref, systemDark);
        const vmResult = runThemeInitInVm(tc.storage, systemDark);
        assert.equal(vmResult.themePref, tc.expectedPref, `theme-init.js themePref mismatch (${tc.name}, osDark=${systemDark})`);
        assert.equal(vmResult.theme, expectedResolved, `theme-init.js resolved mismatch (${tc.name}, osDark=${systemDark})`);
        assert.equal(vmResult.metaColor, THEME_META_COLOR[expectedResolved], `theme-init.js meta color mismatch (${tc.name})`);
      }
    }
  });

  it('mergeUiPrefs preserves themePref when updating uiFontScale and vice versa', () => {
    const afterTheme = mergeUiPrefs(null, { themePref: 'light' });
    const afterFont = mergeUiPrefs(afterTheme, { uiFontScale: 'large' });
    assert.deepEqual(JSON.parse(afterFont), { themePref: 'light', uiFontScale: 'large' });

    const afterThemeUpdate = mergeUiPrefs(afterFont, { themePref: 'system' });
    assert.deepEqual(JSON.parse(afterThemeUpdate), { themePref: 'system', uiFontScale: 'large' });

    const fromCorrupt = mergeUiPrefs('{bad', { uiFontScale: 'compact' });
    assert.deepEqual(JSON.parse(fromCorrupt), { uiFontScale: 'compact' });
  });
});

describe('v3.9.1 colorUtils', () => {
  it('parses hex, legacy rgb/rgba, and CSS Color 4 space/slash rgb formats', () => {
    assert.deepEqual(parseCssColor('#0f8'), { r: 0, g: 255, b: 136, a: 1 });
    assert.deepEqual(parseCssColor('#22d3ee'), { r: 34, g: 211, b: 238, a: 1 });
    assert.deepEqual(parseCssColor('rgb(16, 24, 40)'), { r: 16, g: 24, b: 40, a: 1 });
    assert.deepEqual(parseCssColor('rgba(16, 24, 40, 0.5)'), { r: 16, g: 24, b: 40, a: 0.5 });
    assert.deepEqual(parseCssColor('rgb(255 255 255 / 0.14)'), { r: 255, g: 255, b: 255, a: 0.14 });
    assert.deepEqual(parseCssColor('rgb(255 255 255 / 12%)'), { r: 255, g: 255, b: 255, a: 0.12 });
  });

  it('computes withAlpha safely across boundary alpha values', () => {
    assert.equal(withAlpha('#22d3ee', 0), 'rgba(34, 211, 238, 0)');
    assert.equal(withAlpha('#22d3ee', 1), 'rgba(34, 211, 238, 1)');
    assert.equal(withAlpha('#0f8', 0.25), 'rgba(0, 255, 136, 0.25)');
    assert.equal(withAlpha('rgb(255 255 255 / 0.08)', 0.5), 'rgba(255, 255, 255, 0.5)');
    assert.equal(withAlpha('#ffffff', -2), 'rgba(255, 255, 255, 0)');
    assert.equal(withAlpha('#ffffff', 5), 'rgba(255, 255, 255, 1)');
  });
});

describe('v3.9.1 CSP, headers, index.html, and PWA config', () => {
  it('enforces CSP script-src self without unsafe-inline and sets no-cache on /theme-init.js', () => {
    const headers = fs.readFileSync(path.join(repoRoot, 'public', '_headers'), 'utf8');
    const cspLine = headers.split(/\r?\n/).find((line) => line.includes('Content-Security-Policy:'));
    assert.ok(cspLine, 'Missing Content-Security-Policy header');
    assert.ok(cspLine.includes("script-src 'self'"), 'CSP must keep script-src self');
    assert.equal(cspLine.includes("script-src 'self' 'unsafe-inline'"), false, 'CSP must NOT allow unsafe-inline scripts');
    assert.match(headers, /\/theme-init\.js\r?\n\s+Cache-Control:\s*no-cache/);
  });

  it('loads classic /theme-init.js with a single theme-color meta tag and no inline script body', () => {
    const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
    const metaMatches = html.match(/<meta\s+name="theme-color"[^>]*>/g) ?? [];
    assert.equal(metaMatches.length, 1, 'index.html must contain exactly one theme-color meta tag');
    assert.equal(metaMatches[0].includes('media='), false, 'theme-color meta must not use media attribute');
    assert.ok(html.includes('<script src="/theme-init.js"></script>'), 'index.html must load /theme-init.js');
    assert.ok(
      html.indexOf('name="theme-color"') < html.indexOf('/theme-init.js'),
      'meta[name="theme-color"] must appear before /theme-init.js',
    );
    assert.equal(html.includes('registerSW'), false);
    assert.equal(html.includes('virtual:pwa-register'), false);
  });

  it('precaches theme-init.js via Workbox JS glob without duplicating it in includeAssets and keeps manifest theme colors', () => {
    const viteCfg = fs.readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
    const includeMatch = viteCfg.match(/includeAssets\s*:\s*\[([^\]]*)\]/);
    assert.ok(includeMatch, 'vite.config.ts must declare includeAssets');
    assert.equal(
      includeMatch[1].includes('theme-init.js'),
      false,
      'vite.config.ts includeAssets must NOT duplicate theme-init.js (precached by Workbox JS glob)',
    );
    const globIgnoresMatch = viteCfg.match(/globIgnores\s*:\s*\[([^\]]*)\]/);
    if (globIgnoresMatch) {
      assert.equal(
        globIgnoresMatch[1].includes('theme-init.js'),
        false,
        'vite.config.ts globIgnores must NOT exclude theme-init.js',
      );
    }
    const globPatternsMatch = viteCfg.match(/globPatterns\s*:\s*\[([^\]]*)\]/);
    if (globPatternsMatch) {
      assert.match(
        globPatternsMatch[1],
        /\bjs\b/,
        'Custom workbox.globPatterns must include js so theme-init.js stays precached',
      );
    }
    assert.ok(viteCfg.includes("theme_color: '#08090b'"), 'PWA manifest theme_color must be #08090b');
    assert.ok(viteCfg.includes("background_color: '#08090b'"), 'PWA manifest background_color must be #08090b');
  });
});

describe('v3.9.1 canvasPalette & dynamic chart/canvas themes', () => {
  const tokensCss = fs.readFileSync(path.join(repoRoot, 'src', 'styles', 'tokens.css'), 'utf8');
  const darkVars = extractCssBlockVars(tokensCss, /@theme\s*\{/);
  const lightVars = extractCssBlockVars(tokensCss, /:root\[data-theme='light'\]\s*\{/);

  it('keeps DARK_CANVAS_PALETTE and LIGHT_CANVAS_PALETTE synchronized with tokens.css', () => {
    for (const [palette, vars, label] of [
      [DARK_CANVAS_PALETTE, darkVars, 'dark'],
      [LIGHT_CANVAS_PALETTE, lightVars, 'light'],
    ] as const) {
      assert.equal(palette.bg, vars['--color-canvas-bg'], `${label}.bg mismatch`);
      assert.equal(palette.plot, vars['--color-canvas-plot'], `${label}.plot mismatch`);
      assert.equal(palette.grid, vars['--color-canvas-grid'], `${label}.grid mismatch`);
      assert.equal(palette.axis, vars['--color-canvas-axis'], `${label}.axis mismatch`);
      assert.equal(palette.label, vars['--color-canvas-label'], `${label}.label mismatch`);
      assert.equal(palette.accent, vars['--color-accent'], `${label}.accent mismatch`);
      assert.equal(palette.accentFg, vars['--color-accent-fg'], `${label}.accentFg mismatch`);
      assert.equal(palette.warnFg, vars['--color-warn-fg'], `${label}.warnFg mismatch`);
      for (let i = 0; i < 8; i++) {
        assert.equal(palette.series[i], vars[`--color-chart-${i + 1}`], `${label}.series[${i}] mismatch`);
      }
    }
  });

  it('deterministically hashes keys into the 8-color series palette and returns dark fallback outside DOM', () => {
    resetCanvasPaletteCache();
    const fallback = readCanvasPalette(0);
    assert.deepEqual(fallback, DARK_CANVAS_PALETTE);

    const a = hashSeriesColor(DARK_CANVAS_PALETTE, 'AA:BB:CC:DD:EE:01');
    const b = hashSeriesColor(DARK_CANVAS_PALETTE, 'AA:BB:CC:DD:EE:01');
    assert.equal(a, b);
    assert.ok(DARK_CANVAS_PALETTE.series.includes(a));
    assert.ok(LIGHT_CANVAS_PALETTE.series.includes(hashSeriesColor(LIGHT_CANVAS_PALETTE, 'AA:BB:CC:DD:EE:01')));
  });

  it('contains zero hardcoded hex or rgba colors in ChartWidget, WifiSpectrumCanvas, RfBenchCanvas, ServoDial, CharacterLcd, and SevenSegmentDisplay', () => {
    const targets = [
      'src/components/widgets/ChartWidget.tsx',
      'src/features/wireless/WifiSpectrumCanvas.tsx',
      'src/features/wireless/RfBenchCanvas.tsx',
      'src/features/shield/components/ServoDial.tsx',
      'src/features/shield/components/CharacterLcd.tsx',
      'src/features/shield/components/SevenSegmentDisplay.tsx',
    ];
    const hexOrRgbaRe = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d+/g;
    for (const rel of targets) {
      const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const matches = src.match(hexOrRgbaRe) ?? [];
      assert.deepEqual(matches, [], `${rel} should not hardcode hex/rgba colors: ${matches.join(', ')}`);
    }
  });
});
