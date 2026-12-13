import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_RECENT_COMMANDS,
  filterAndRankCommands,
  parseStoredRecentIds,
  partitionEmptyQueryCommands,
  pushRecentCommandId,
  scoreCommandMatch,
  scoreTokenAgainstField,
  type CommandDefinition,
} from '../src/lib/commandFuzzy.ts';
import {
  DEFAULT_TOAST_DURATION_MS,
  ERROR_TOAST_DURATION_MS,
  MAX_VISIBLE_TOASTS,
  enqueueToastItem,
  resolveToastDuration,
  type ToastItem,
} from '../src/lib/toastQueue.ts';
import {
  SHORTCUT_GROUPS,
  findDuplicateShortcuts,
  formatShortcutLabel,
} from '../src/lib/shortcuts.ts';
import {
  canOpenCommandPalette,
  canToggleShortcutSheet,
  hasOpenOverlay,
  resolveTopEscapeTarget,
  type OverlayStateSnapshot,
} from '../src/lib/overlayStack.ts';
import {
  buildSafeDiagnosticsSnapshot,
  formatDiagnosticsText,
  type SafeDiagnosticsInput,
} from '../src/lib/diagnostics.ts';

function makeCmd(
  id: string,
  label: string,
  group: CommandDefinition['group'],
  extras?: Partial<CommandDefinition>,
): CommandDefinition {
  return {
    id,
    label,
    group,
    run: () => {},
    ...extras,
  };
}

test('commandFuzzy: strict ranking order exact > prefix > word-boundary > substring > subsequence > miss', () => {
  const exact = scoreTokenAgainstField('light', 'Light');
  const prefix = scoreTokenAgainstField('light', 'Light Mode');
  const wordBoundary = scoreTokenAgainstField('light', 'Theme: Light');
  const substring = scoreTokenAgainstField('light', 'Highlight');
  const subsequence = scoreTokenAgainstField('light', 'Local Image Graph Tool');
  const miss = scoreTokenAgainstField('light', 'Connect Bridge');

  assert.ok(exact > prefix, `expected exact (${exact}) > prefix (${prefix})`);
  assert.ok(prefix > wordBoundary, `expected prefix (${prefix}) > wordBoundary (${wordBoundary})`);
  assert.ok(
    wordBoundary > substring,
    `expected wordBoundary (${wordBoundary}) > substring (${substring})`,
  );
  assert.ok(
    substring > subsequence,
    `expected substring (${substring}) > subsequence (${subsequence})`,
  );
  assert.ok(subsequence > 0, `expected subsequence (${subsequence}) > 0`);
  assert.equal(miss, 0);
});

test('commandFuzzy: multi-token queries rank P2 flasher and baud commands accurately', () => {
  const cmds: CommandDefinition[] = [
    makeCmd('act.flash.prebuilt', 'Web Flasher: Prebuilt ESP Firmware', 'Actions', {
      keywords: ['flash', 'esp32', 'prebuilt'],
    }),
    makeCmd('act.flash.avr', 'Web Flasher: Arduino AVR (.hex)', 'Actions', {
      keywords: ['flash', 'avr', 'uno', 'hex'],
    }),
    makeCmd('conn.baud.115200', 'Set Baud Rate: 115,200 bps', 'Connection', {
      keywords: ['baud', '115200'],
    }),
    makeCmd('conn.baud.9600', 'Set Baud Rate: 9,600 bps', 'Connection', {
      keywords: ['baud', '9600'],
    }),
  ];

  const avrResults = filterAndRankCommands(cmds, 'flash avr');
  assert.equal(avrResults[0]?.id, 'act.flash.avr');

  const baudResults = filterAndRankCommands(cmds, 'baud 115200');
  assert.equal(baudResults[0]?.id, 'conn.baud.115200');
  assert.ok(scoreCommandMatch('115200', cmds[2]) > 0);
});

test('commandFuzzy: when() gating hides unavailable commands and survives throwing predicates', () => {
  let hasLogs = false;
  const cmds: CommandDefinition[] = [
    makeCmd('act.export', 'Export Telemetry CSV', 'Actions', { when: () => hasLogs }),
    makeCmd('act.broken', 'Broken Guard', 'Actions', {
      when: () => {
        throw new Error('boom');
      },
    }),
    makeCmd('nav.console', 'Switch to Console', 'Navigation'),
  ];

  assert.deepEqual(
    filterAndRankCommands(cmds, '').map((c) => c.id),
    ['nav.console'],
  );

  hasLogs = true;
  assert.deepEqual(
    filterAndRankCommands(cmds, '').map((c) => c.id),
    ['nav.console', 'act.export'],
  );
});

test('commandFuzzy: recent history caps at 5, deduplicates, and never duplicates in empty-query sections', () => {
  let recent: string[] = [];
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'b']) {
    recent = pushRecentCommandId(recent, id);
  }
  assert.equal(recent.length, MAX_RECENT_COMMANDS);
  assert.deepEqual(recent, ['b', 'f', 'e', 'd', 'c']);

  assert.deepEqual(parseStoredRecentIds('not-json'), []);
  assert.deepEqual(parseStoredRecentIds(JSON.stringify(['x', 'x', 42, 'y'])), ['x', 'y']);

  const cmds: CommandDefinition[] = [
    makeCmd('nav.1', 'Tab 1', 'Navigation'),
    makeCmd('theme.light', 'Theme: Light', 'Appearance'),
    makeCmd('act.diag', 'Copy Diagnostics', 'Actions'),
  ];
  const sections = partitionEmptyQueryCommands(cmds, ['theme.light', 'missing.id']);
  assert.equal(sections[0].title, 'Recent');
  assert.deepEqual(
    sections[0].items.map((c) => c.id),
    ['theme.light'],
  );
  const allIds = sections.flatMap((s) => s.items.map((c) => c.id));
  assert.equal(new Set(allIds).size, allIds.length, 'no duplicate command IDs across sections');
});

test('toastQueue: enforces max 3 visible, dedupes by key, and applies default durations', () => {
  assert.equal(resolveToastDuration('info'), DEFAULT_TOAST_DURATION_MS);
  assert.equal(resolveToastDuration('ok'), DEFAULT_TOAST_DURATION_MS);
  assert.equal(resolveToastDuration('warn'), DEFAULT_TOAST_DURATION_MS);
  assert.equal(resolveToastDuration('error'), ERROR_TOAST_DURATION_MS);
  assert.equal(resolveToastDuration('error', 1500), 1500);

  let stack: ToastItem[] = [];
  let res = enqueueToastItem(stack, { title: 'One', key: 'k1' }, 't1', 100);
  stack = res.next;
  res = enqueueToastItem(stack, { title: 'Two', key: 'k2' }, 't2', 200);
  stack = res.next;
  res = enqueueToastItem(stack, { title: 'Three', key: 'k3' }, 't3', 300);
  stack = res.next;

  // 4th distinct toast evicts oldest (t1)
  res = enqueueToastItem(stack, { title: 'Four', variant: 'error' }, 't4', 400);
  stack = res.next;
  assert.equal(stack.length, MAX_VISIBLE_TOASTS);
  assert.deepEqual(res.evictedIds, ['t1']);
  assert.deepEqual(
    stack.map((t) => t.id),
    ['t2', 't3', 't4'],
  );

  // Dedupe by key replaces t2 and bumps new toast to newest slot
  res = enqueueToastItem(stack, { title: 'Two Updated', key: 'k2', variant: 'ok' }, 't5', 500);
  stack = res.next;
  assert.equal(stack.length, 3);
  assert.deepEqual(res.evictedIds, ['t2']);
  assert.deepEqual(
    stack.map((t) => t.id),
    ['t3', 't4', 't5'],
  );
});

test('shortcuts: registry has zero duplicate IDs or bindings and formats platform modifiers', () => {
  assert.ok(SHORTCUT_GROUPS.length >= 3);
  assert.deepEqual(findDuplicateShortcuts(), []);
  assert.equal(formatShortcutLabel('Mod+K', true), '⌘+K');
  assert.equal(formatShortcutLabel('Mod+K', false), 'Ctrl+K');
  assert.equal(formatShortcutLabel('Mod+L', true), '⌘+L');
  assert.equal(formatShortcutLabel('Mod+L', false), 'Ctrl+L');
});

test('overlayStack: strict top-down Escape precedence and flashing lock', () => {
  const closed: OverlayStateSnapshot = {
    commandPalette: false,
    shortcutSheet: false,
    settings: false,
    codeGen: false,
    flasher: false,
    isFlashing: false,
  };
  assert.equal(hasOpenOverlay(closed), false);
  assert.equal(resolveTopEscapeTarget(closed), null);
  assert.equal(canToggleShortcutSheet(closed), true);

  // Stacked overlays close top-most first: commandPalette > shortcutSheet > settings > codeGen > flasher
  assert.equal(
    resolveTopEscapeTarget({ ...closed, commandPalette: true, settings: true, flasher: true }),
    'commandPalette',
  );
  assert.equal(
    resolveTopEscapeTarget({ ...closed, shortcutSheet: true, settings: true }),
    'shortcutSheet',
  );
  assert.equal(
    resolveTopEscapeTarget({ ...closed, settings: true, codeGen: true }),
    'settings',
  );
  assert.equal(
    resolveTopEscapeTarget({ ...closed, codeGen: true, flasher: true }),
    'codeGen',
  );
  assert.equal(resolveTopEscapeTarget({ ...closed, flasher: true }), 'flasher');

  // Flashing lock blocks Escape on flasher, Ctrl+K palette, and '?' shortcut sheet
  const flashingState: OverlayStateSnapshot = { ...closed, flasher: true, isFlashing: true };
  assert.equal(hasOpenOverlay(flashingState), true);
  assert.equal(resolveTopEscapeTarget(flashingState), null);
  assert.equal(canOpenCommandPalette(flashingState), false);
  assert.equal(canToggleShortcutSheet(flashingState), false);
});

test('P4 diagnostics: strictly allowlists safe fields and redacts leaked secrets/tokens/URLs', () => {
  const secretToken = 'oss_super_secret_bridge_token_999';
  const secretWifiPass = 'MyHomeWifiPassword123!';
  const secretSsid = 'CorpSecretWiFi-5G';
  const secretWsUrl = `wss://homelab.tailnet.ts.net:8765/ws?token=${secretToken}`;
  const secretSerialLog = 'RX: AT+CWJAP="CorpSecretWiFi-5G","MyHomeWifiPassword123!"';

  const untrustedPayload = {
    appVersion: '3.9.1',
    transport: 'bridge' as const,
    status: 'connected',
    baudRate: 115200,
    detectedChip: `ESP32-S3 token=${secretToken}`,
    protocol: 'json',
    themePref: 'system',
    resolvedTheme: 'light',
    uiFontScale: 'default',
    userAgent: `Chrome/136 Bearer ${secretToken} ${secretWsUrl}`,
    platform: 'Win32',
    webSerialSupported: true,
    // Extra sensitive fields that must never pass through the allowlist
    bridgeToken: secretToken,
    bridgeWsUrl: secretWsUrl,
    savedSsid: secretSsid,
    wifiPassword: secretWifiPass,
    lastRxLine: secretSerialLog,
  } as unknown as SafeDiagnosticsInput;

  const snap = buildSafeDiagnosticsSnapshot(untrustedPayload);
  const formatted = formatDiagnosticsText(untrustedPayload);
  const serialized = JSON.stringify(snap) + '\n' + formatted;

  assert.equal(snap.appVersion, '3.9.1');
  assert.equal(snap.transport, 'bridge');
  assert.equal(snap.baudRate, 115200);
  assert.equal(snap.theme, 'system (light)');
  assert.equal(snap.webSerialSupported, true);

  // Zero secret/credential leakage
  assert.ok(!serialized.includes(secretToken), 'bridge token must never appear in diagnostics');
  assert.ok(!serialized.includes(secretWifiPass), 'Wi-Fi password must never appear in diagnostics');
  assert.ok(!serialized.includes(secretSsid), 'Wi-Fi SSID must never appear in diagnostics');
  assert.ok(!serialized.includes('homelab.tailnet.ts.net'), 'WS URL must never appear in diagnostics');
  assert.ok(!serialized.includes('AT+CWJAP'), 'serial logs must never appear in diagnostics');
  assert.ok(snap.detectedChip.includes('[REDACTED]'));
  assert.ok(snap.browser.includes('[REDACTED]'));
});

test('v3.9.2 regression: CommandPalette and Escape handler blur input immediately on close', () => {
  const hotkeysSrc = fs.readFileSync(path.resolve('src/hooks/useHotkeys.ts'), 'utf8');
  const paletteSrc = fs.readFileSync(path.resolve('src/components/command/CommandPalette.tsx'), 'utf8');
  assert.match(
    hotkeysSrc,
    /target === 'commandPalette'[\s\S]{0,160}document\.activeElement\.blur\(\)/,
    'useHotkeys must blur active element synchronously when closing commandPalette via Escape',
  );
  assert.match(
    paletteSrc,
    /inputRef\.current\.blur\(\)/,
    'CommandPalette must blur its input immediately when isOpen becomes false',
  );
});
