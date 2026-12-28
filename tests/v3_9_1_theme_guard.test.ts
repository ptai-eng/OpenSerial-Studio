import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Ratcheting Theme Guard for v3.9.1 Light/Dark semantic token migration.
 * Scans all src/**\/*.tsx files for hardcoded Tailwind palette utilities and arbitrary hex classes.
 * Ratcheted down across Phase 3a..3e and locked to MAX_ALLOWED = 0 at the end of Phase 3e.
 */
const MAX_ALLOWED = 0;

/**
 * Hardware optical surfaces (LCD glass, 7-seg viewport, framebuffer canvas) MUST use
 * explicit per-line `// theme-exempt: hardware` annotations rather than whole-file bypasses
 * so outer card shells and controls can never silently stay dark in Light Mode.
 */

const HARDCODED_COLOR_RE =
  /\b(?:bg|text|border|ring|divide|from|to|via|fill|stroke|outline|placeholder|caret|accent|shadow)-(?:zinc|neutral|gray|slate|white|black|cyan|sky|teal|blue|emerald|green|amber|yellow|orange|red|rose|purple|violet|indigo|pink|lime|fuchsia|stone)(?:-\d+)?(?:\/\d+)?\b|-\[#[0-9a-fA-F]{3,8}\]/g;

function walkTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

interface Violation {
  file: string;
  line: number;
  matches: string[];
}

function collectViolations(): Violation[] {
  const srcRoot = path.resolve('src');
  const files = walkTsxFiles(srcRoot);
  const violations: Violation[] = [];

  for (const fullPath of files) {
    const rel = path.relative(process.cwd(), fullPath).replace(/\\/g, '/');
    const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.includes('theme-exempt: hardware')) continue;
      const matches = line.match(HARDCODED_COLOR_RE);
      if (matches && matches.length > 0) {
        violations.push({ file: rel, line: i + 1, matches });
      }
    }
  }

  return violations;
}

test('v3.9.1 theme guard: hardcoded palette classes stay within ratcheting budget', () => {
  const violations = collectViolations();
  const byFile = new Map<string, number>();
  for (const v of violations) {
    byFile.set(v.file, (byFile.get(v.file) ?? 0) + 1);
  }
  const summary = Array.from(byFile.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([file, count]) => `  ${file}: ${count}`)
    .join('\n');

  assert.ok(
    violations.length <= MAX_ALLOWED,
    `Found ${violations.length} hardcoded color lines (MAX_ALLOWED=${MAX_ALLOWED}).\n` +
      `Breakdown:\n${summary}\nFirst 10:\n` +
      violations
        .slice(0, 10)
        .map((v) => `  ${v.file}:${v.line} -> ${v.matches.join(', ')}`)
        .join('\n'),
  );

  // Verify Phase 3a migrated files stay strictly at 0
  const zeroFiles = [
    'src/App.tsx',
    'src/components/layout/Header.tsx',
    'src/components/layout/DashboardLayout.tsx',
    'src/components/shell/TabRail.tsx',
    'src/components/shell/StatusBar.tsx',
    'src/components/shell/EmptyState.tsx',
    'src/components/widgets/SettingsModal.tsx',
    'src/components/widgets/BaudSuggestionBanner.tsx',
    'src/components/widgets/SilentPortWatchdogBanner.tsx',
    'src/components/widgets/TextWidget.tsx',
    'src/components/widgets/TerminalLog.tsx',
    'src/components/widgets/CodeGeneratorModal.tsx',
    'src/components/widgets/CanvasWidget.tsx',
    'src/components/widgets/ChartWidget.tsx',
    'src/components/controls/ButtonControl.tsx',
    'src/components/controls/NumericControl.tsx',
    'src/components/controls/SliderControl.tsx',
    'src/components/controls/ToggleControl.tsx',
    'src/features/telemetry/TelemetryTab.tsx',
    'src/features/console/ConsoleTab.tsx',
    'src/features/console/LogList.tsx',
    'src/features/controls/ControlsTab.tsx',
    'src/features/controls/ControlCard.tsx',
    'src/features/inspector/Inspector.tsx',
    'src/features/wireless/WirelessTab.tsx',
    'src/features/wireless/RfBenchPanel.tsx',
    'src/features/wireless/WifiSpectrumCanvas.tsx',
    'src/features/wireless/RfBenchCanvas.tsx',
    'src/features/flasher/WebFlasherModal.tsx',
    'src/features/flasher/WebFlasherPanel.tsx',
    'src/features/flasher/MicroPythonDeployTab.tsx',
    'src/features/flasher/AvrHexFlashTab.tsx',
    'src/features/framebuffer/FramebufferTab.tsx',
    'src/features/shield/VirtualShieldTab.tsx',
    'src/features/shield/components/PushButtonPad.tsx',
    'src/features/shield/components/SensorInjectorPanel.tsx',
    'src/features/shield/components/VirtualBuzzer.tsx',
    'src/features/shield/components/ServoDial.tsx',
    'src/features/shield/components/CharacterLcd.tsx',
    'src/features/shield/components/SevenSegmentDisplay.tsx',
    'src/features/shield/components/LedBank.tsx',
    'src/components/command/CommandPalette.tsx',
    'src/components/command/ShortcutSheet.tsx',
    'src/components/feedback/Toaster.tsx',
    'src/components/shell/AppBanners.tsx',
    'src/components/ui/LazyChunkErrorBoundary.tsx',
    'src/features/flasher/EspPrebuiltFlashTab.tsx',
    'src/features/flasher/EspLocalBinFlashTab.tsx',
    'src/features/flasher/WifiNvsProvisionSection.tsx',
    'src/features/wireless/WifiBenchSetupCard.tsx',
    'src/features/wireless/WifiLanBenchSection.tsx',
    'src/features/wireless/BleGattBenchSection.tsx',
    'src/features/wireless/WirelessEmptyStates.tsx',
    'src/features/wireless/RfDeviceTables.tsx',
  ];

  for (const f of zeroFiles) {
    assert.ok(fs.existsSync(path.resolve(f)), `Expected theme-guarded file to exist: ${f}`);
    const count = byFile.get(f) ?? 0;
    assert.equal(count, 0, `${f} must have 0 hardcoded palette classes, found ${count}`);
  }
});
