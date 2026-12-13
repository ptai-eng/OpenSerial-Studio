export interface CanvasPalette {
  bg: string;
  plot: string;
  grid: string;
  axis: string;
  label: string;
  surface: string;
  surface2: string;
  line: string;
  lineStrong: string;
  fg: string;
  fgMuted: string;
  fgSubtle: string;
  accent: string;
  accentFg: string;
  ok: string;
  okFg: string;
  warn: string;
  warnFg: string;
  err: string;
  errFg: string;
  series: readonly [string, string, string, string, string, string, string, string];
}

export const DARK_CANVAS_PALETTE: CanvasPalette = {
  bg: '#08090b',
  plot: '#0d0f13',
  grid: 'rgb(255 255 255 / 0.06)',
  axis: 'rgb(255 255 255 / 0.14)',
  label: '#828b97',
  surface: '#0f1114',
  surface2: '#15181c',
  line: 'rgb(255 255 255 / 0.08)',
  lineStrong: 'rgb(255 255 255 / 0.14)',
  fg: '#eef1f5',
  fgMuted: '#a3abb7',
  fgSubtle: '#828b97',
  accent: '#22d3ee',
  accentFg: '#22d3ee',
  ok: '#34d399',
  okFg: '#34d399',
  warn: '#fbbf24',
  warnFg: '#fbbf24',
  err: '#f87171',
  errFg: '#fca5a5',
  series: [
    '#22d3ee',
    '#34d399',
    '#fbbf24',
    '#38bdf8',
    '#fb7185',
    '#2dd4bf',
    '#a78bfa',
    '#60a5fa',
  ],
};

export const LIGHT_CANVAS_PALETTE: CanvasPalette = {
  bg: '#ffffff',
  plot: '#fafbfc',
  grid: '#dce2eb',
  axis: '#cbd2dc',
  label: '#5c6675',
  surface: '#ffffff',
  surface2: '#f1f3f6',
  line: '#e4e7ec',
  lineStrong: '#d0d5dd',
  fg: '#0d1117',
  fgMuted: '#4b5563',
  fgSubtle: '#5c6675',
  accent: '#0891b2',
  accentFg: '#0c637a',
  ok: '#059669',
  okFg: '#065f46',
  warn: '#d97706',
  warnFg: '#92400e',
  err: '#dc2626',
  errFg: '#991b1b',
  series: [
    '#0891b2',
    '#059669',
    '#b45309',
    '#0284c7',
    '#e11d48',
    '#0d9488',
    '#7c3aed',
    '#2563eb',
  ],
};

let cachedKey: string | null = null;
let cachedPalette: CanvasPalette | null = null;

function readVar(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const val = styles.getPropertyValue(name).trim();
  return val.length > 0 ? val : fallback;
}

export function resetCanvasPaletteCache(): void {
  cachedKey = null;
  cachedPalette = null;
}

export function readCanvasPalette(themeVersion = 0): CanvasPalette {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return DARK_CANVAS_PALETTE;
  }

  const root = document.documentElement;
  const themeAttr = root.dataset.theme === 'light' ? 'light' : 'dark';
  const cacheKey = `${themeAttr}:${themeVersion}`;
  if (cachedKey === cacheKey && cachedPalette) {
    return cachedPalette;
  }

  const fb = themeAttr === 'light' ? LIGHT_CANVAS_PALETTE : DARK_CANVAS_PALETTE;
  const cs = getComputedStyle(root);

  const palette: CanvasPalette = {
    bg: readVar(cs, '--color-canvas-bg', fb.bg),
    plot: readVar(cs, '--color-canvas-plot', fb.plot),
    grid: readVar(cs, '--color-canvas-grid', fb.grid),
    axis: readVar(cs, '--color-canvas-axis', fb.axis),
    label: readVar(cs, '--color-canvas-label', fb.label),
    surface: readVar(cs, '--color-surface', fb.surface),
    surface2: readVar(cs, '--color-surface-2', fb.surface2),
    line: readVar(cs, '--color-line', fb.line),
    lineStrong: readVar(cs, '--color-line-strong', fb.lineStrong),
    fg: readVar(cs, '--color-fg', fb.fg),
    fgMuted: readVar(cs, '--color-fg-muted', fb.fgMuted),
    fgSubtle: readVar(cs, '--color-fg-subtle', fb.fgSubtle),
    accent: readVar(cs, '--color-accent', fb.accent),
    accentFg: readVar(cs, '--color-accent-fg', fb.accentFg),
    ok: readVar(cs, '--color-ok', fb.ok),
    okFg: readVar(cs, '--color-ok-fg', fb.okFg),
    warn: readVar(cs, '--color-warn', fb.warn),
    warnFg: readVar(cs, '--color-warn-fg', fb.warnFg),
    err: readVar(cs, '--color-err', fb.err),
    errFg: readVar(cs, '--color-err-fg', fb.errFg),
    series: [
      readVar(cs, '--color-chart-1', fb.series[0]),
      readVar(cs, '--color-chart-2', fb.series[1]),
      readVar(cs, '--color-chart-3', fb.series[2]),
      readVar(cs, '--color-chart-4', fb.series[3]),
      readVar(cs, '--color-chart-5', fb.series[4]),
      readVar(cs, '--color-chart-6', fb.series[5]),
      readVar(cs, '--color-chart-7', fb.series[6]),
      readVar(cs, '--color-chart-8', fb.series[7]),
    ],
  };

  cachedKey = cacheKey;
  cachedPalette = palette;
  return palette;
}

export function hashSeriesColor(palette: CanvasPalette, key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) >>> 0;
  }
  return palette.series[h % palette.series.length];
}
