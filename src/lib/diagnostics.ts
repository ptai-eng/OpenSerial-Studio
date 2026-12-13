/**
 * Safe Diagnostics Snapshot (P4).
 *
 * Strictly allowlists non-sensitive runtime environment fields for bug reports.
 * Never accepts or serializes Bridge tokens, WebSocket URLs/credentials,
 * Wi-Fi SSID/passwords, serial logs, or raw payload bytes.
 */

export interface SafeDiagnosticsInput {
  appVersion: string;
  transport: 'usb' | 'bridge';
  status: string;
  baudRate: number;
  detectedChip?: string | null;
  protocol?: string | null;
  themePref: string;
  resolvedTheme: string;
  uiFontScale: string;
  userAgent?: string | null;
  platform?: string | null;
  webSerialSupported: boolean;
}

export interface SafeDiagnosticsSnapshot {
  appVersion: string;
  transport: 'usb' | 'bridge';
  status: string;
  baudRate: number;
  detectedChip: string;
  protocol: string;
  theme: string;
  uiFontScale: string;
  platform: string;
  browser: string;
  webSerialSupported: boolean;
}

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /(?:token|auth|secret|password|pass|pwd|apikey|api_key|ssid)\s*[:=]\s*[^\s,;]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\b(?:wss?|https?):\/\/[^\s]+/gi,
];

function sanitizeScalarString(value: unknown, fallback: string, maxLen = 160): string {
  if (typeof value !== 'string') return fallback;
  let cleaned = value.replace(/[\r\n\t]+/g, ' ').trim();
  for (const pattern of SENSITIVE_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED]');
  }
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

export function buildSafeDiagnosticsSnapshot(
  input: SafeDiagnosticsInput,
): SafeDiagnosticsSnapshot {
  const safeTransport = input.transport === 'bridge' ? 'bridge' : 'usb';
  const safeBaud =
    typeof input.baudRate === 'number' && Number.isFinite(input.baudRate) && input.baudRate > 0
      ? Math.round(input.baudRate)
      : 115200;

  const themePref = sanitizeScalarString(input.themePref, 'system', 24);
  const resolvedTheme = sanitizeScalarString(input.resolvedTheme, 'dark', 24);

  return {
    appVersion: sanitizeScalarString(input.appVersion, 'unknown', 32),
    transport: safeTransport,
    status: sanitizeScalarString(input.status, 'disconnected', 32),
    baudRate: safeBaud,
    detectedChip: sanitizeScalarString(input.detectedChip, 'none', 80),
    protocol: sanitizeScalarString(input.protocol, 'raw', 32),
    theme: `${themePref} (${resolvedTheme})`,
    uiFontScale: sanitizeScalarString(input.uiFontScale, 'default', 24),
    platform: sanitizeScalarString(input.platform, 'unknown', 64),
    browser: sanitizeScalarString(input.userAgent, 'unknown', 180),
    webSerialSupported: Boolean(input.webSerialSupported),
  };
}

export function formatDiagnosticsText(input: SafeDiagnosticsInput): string {
  const snap = buildSafeDiagnosticsSnapshot(input);
  return [
    'OpenSerial Studio Diagnostics',
    `Version: ${snap.appVersion}`,
    `Transport: ${snap.transport} (${snap.status})`,
    `Baud Rate: ${snap.baudRate} bps`,
    `Detected Chip: ${snap.detectedChip}`,
    `Protocol: ${snap.protocol}`,
    `Theme: ${snap.theme}`,
    `Font Scale: ${snap.uiFontScale}`,
    `Web Serial API: ${snap.webSerialSupported ? 'supported' : 'unavailable'}`,
    `Platform: ${snap.platform}`,
    `Browser: ${snap.browser}`,
  ].join('\n');
}
