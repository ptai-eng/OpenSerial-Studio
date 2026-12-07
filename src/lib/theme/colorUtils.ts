export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1;
  const trimmed = raw.trim();
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return clamp(pct / 100, 0, 1);
  }
  return clamp(Number.parseFloat(trimmed), 0, 1);
}

function parseChannel(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Math.round(clamp((pct / 100) * 255, 0, 255));
  }
  return Math.round(clamp(Number.parseFloat(trimmed), 0, 255));
}

export function parseCssColor(input: string): RgbaColor {
  const trimmed = input.trim().toLowerCase();

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? Number.parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if ([r, g, b, a].some((n) => Number.isNaN(n))) {
        throw new Error(`Invalid hex color: "${input}"`);
      }
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].some((n) => Number.isNaN(n))) {
        throw new Error(`Invalid hex color: "${input}"`);
      }
      return { r, g, b, a };
    }
    throw new Error(`Invalid hex color length: "${input}"`);
  }

  const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(trimmed);
  if (rgbMatch) {
    const body = rgbMatch[1];
    if (body.includes(',')) {
      const parts = body.split(',').map((part) => part.trim());
      if (parts.length !== 3 && parts.length !== 4) {
        throw new Error(`Invalid rgb() color: "${input}"`);
      }
      return {
        r: parseChannel(parts[0]),
        g: parseChannel(parts[1]),
        b: parseChannel(parts[2]),
        a: parseAlpha(parts[3]),
      };
    }

    const slashParts = body.split('/');
    if (slashParts.length > 2) {
      throw new Error(`Invalid rgb() slash syntax: "${input}"`);
    }
    const channels = slashParts[0].trim().split(/\s+/).filter(Boolean);
    if (channels.length !== 3) {
      throw new Error(`Invalid rgb() space syntax: "${input}"`);
    }
    return {
      r: parseChannel(channels[0]),
      g: parseChannel(channels[1]),
      b: parseChannel(channels[2]),
      a: parseAlpha(slashParts[1]),
    };
  }

  throw new Error(`Unsupported CSS color format: "${input}"`);
}

export function withAlpha(color: string, alpha: number): string {
  const { r, g, b } = parseCssColor(color);
  const clamped = Number(clamp(alpha, 0, 1).toFixed(4));
  return `rgba(${r}, ${g}, ${b}, ${clamped})`;
}

export function compositeOver(
  fgInput: RgbaColor | string,
  bgInput: RgbaColor | string,
  alphaOverride?: number,
): RgbaColor {
  const fg = typeof fgInput === 'string' ? parseCssColor(fgInput) : fgInput;
  const bg = typeof bgInput === 'string' ? parseCssColor(bgInput) : bgInput;
  const a = clamp(alphaOverride ?? fg.a, 0, 1);
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

function linearizeChannel(channel255: number): number {
  const srgb = clamp(channel255 / 255, 0, 1);
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(colorInput: RgbaColor | string): number {
  const c = typeof colorInput === 'string' ? parseCssColor(colorInput) : colorInput;
  return (
    0.2126 * linearizeChannel(c.r) +
    0.7152 * linearizeChannel(c.g) +
    0.0722 * linearizeChannel(c.b)
  );
}

export function contrastRatio(
  fgInput: RgbaColor | string,
  bgInput: RgbaColor | string,
): number {
  const bg = typeof bgInput === 'string' ? parseCssColor(bgInput) : bgInput;
  const rawFg = typeof fgInput === 'string' ? parseCssColor(fgInput) : fgInput;
  const fg = rawFg.a < 1 ? compositeOver(rawFg, bg) : rawFg;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
