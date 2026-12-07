import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Terminal,
  Upload,
} from 'lucide-react';
import type { CodegenPlatform } from '../../lib/codegen';
import {
  MICROPYTHON_MAX_SCRIPT_BYTES,
  type MicroPythonPathValidation,
  type MicroPythonPresetId,
  type MicroPythonScriptValidation,
} from '../../lib/microPythonDeployer';

interface MicroPythonDeployTabProps {
  preset: MicroPythonPresetId;
  onPresetChange: (preset: MicroPythonPresetId) => void;
  customFileName: string;
  onCustomFileLoaded: (fileName: string, text: string) => void;
  targetFileName: string;
  onTargetFileNameChange: (name: string) => void;
  pathValidation: MicroPythonPathValidation;
  scriptValidation: MicroPythonScriptValidation;
  isFlashing: boolean;
  onSwitchToCodeTab?: (platform: CodegenPlatform) => void;
}

const PRESET_CARDS: ReadonlyArray<{
  id: MicroPythonPresetId;
  title: string;
  badge: string;
  badgeTone: 'cyan' | 'emerald' | 'zinc';
  description: string;
  codeTab?: CodegenPlatform;
}> = [
  {
    id: 'all_in_one',
    title: 'All-in-One Studio (Recommended)',
    badge: 'Auto-Sync · Pico / ESP32',
    badgeTone: 'emerald',
    description:
      'Unified runtime with Telemetry, Virtual Shield HAL, 80x60 Framebuffer, and auto WLAN scan on Pico W / ESP32.',
    codeTab: 'micropython_all',
  },
  {
    id: 'virtual_shield',
    title: 'Virtual Shield HAL',
    badge: 'LCD + Servo HAL',
    badgeTone: 'cyan',
    description:
      'Non-blocking select.poll() shim driving virtual 16x2 LCD, 7-Segment, RGB LED, Servo & Button widgets.',
    codeTab: 'shield_micropython',
  },
  {
    id: 'telemetry',
    title: 'Telemetry & Control Starter',
    badge: 'JSON + PWM',
    badgeTone: 'zinc',
    description:
      'Minimal JSON telemetry loop with LED toggle and duty_u16 PWM handler for quick sensor bring-up.',
    codeTab: 'micropython',
  },
  {
    id: 'custom',
    title: 'Local .py Script',
    badge: 'Custom Upload',
    badgeTone: 'zinc',
    description:
      'Upload any local MicroPython .py file directly to board flash via Raw REPL with atomic staging.',
  },
];

function formatByteSize(bytes: number): string {
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

export const MicroPythonDeployTab: React.FC<MicroPythonDeployTabProps> = ({
  preset,
  onPresetChange,
  customFileName,
  onCustomFileLoaded,
  targetFileName,
  onTargetFileNameChange,
  pathValidation,
  scriptValidation,
  isFlashing,
  onSwitchToCodeTab,
}) => {
  const activeCard = PRESET_CARDS.find((c) => c.id === preset) ?? PRESET_CARDS[0];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MICROPYTHON_MAX_SCRIPT_BYTES * 2) {
      onCustomFileLoaded(file.name, '');
      return;
    }
    const text = await file.text();
    onCustomFileLoaded(file.name, text);
  };

  return (
    <div className="space-y-4" data-testid="flasher-micropython-panel">
      {/* Preset / Source Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {PRESET_CARDS.map((card) => {
          const selected = preset === card.id;
          const badgeClass =
            card.badgeTone === 'emerald'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : card.badgeTone === 'cyan'
                ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-300'
                : 'bg-zinc-900 border-white/10 text-zinc-300';

          return (
            <button
              key={card.id}
              type="button"
              disabled={isFlashing}
              data-testid={`mpy-preset-${card.id}`}
              onClick={() => onPresetChange(card.id)}
              className={`text-left rounded-xl border p-3.5 transition-all ${
                selected
                  ? 'border-cyan-400/60 bg-cyan-500/10 shadow-[0_0_0_1px_rgba(34,211,238,0.16)]'
                  : 'border-white/10 bg-zinc-950/70 hover:border-white/20'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-100">{card.title}</span>
                <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeClass}`}>
                  {card.badge}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-zinc-400 leading-relaxed">{card.description}</p>
            </button>
          );
        })}
      </div>

      {/* Local .py File Picker when Custom Preset is selected */}
      {preset === 'custom' && (
        <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-3.5">
          <label className="w-full cursor-pointer rounded-xl border border-dashed border-white/20 hover:border-cyan-400/50 bg-zinc-900/50 px-4 py-3 text-xs flex items-center justify-between gap-3 transition-colors">
            <div className="flex items-center gap-2.5 min-w-0">
              <Upload className="w-4 h-4 text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium text-zinc-100 truncate">
                  {customFileName || 'Choose local MicroPython .py script...'}
                </div>
                <div className="text-[11px] text-zinc-400">
                  Normalized to LF endings · Max {formatByteSize(MICROPYTHON_MAX_SCRIPT_BYTES)}
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-zinc-800 border border-white/10 text-zinc-200 text-[11px] shrink-0">
              Browse
            </span>
            <input
              type="file"
              accept=".py,text/x-python,text/plain"
              disabled={isFlashing}
              data-testid="mpy-file-input"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>
        </div>
      )}

      {/* Target Filename + Script Summary */}
      <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-3.5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="wf-mpy-filename" className="text-[11px] font-medium text-zinc-300">
                Target Filename on Board Flash
              </label>
              <div className="flex items-center gap-1 text-[10px] font-mono">
                <button
                  type="button"
                  disabled={isFlashing}
                  onClick={() => onTargetFileNameChange('main.py')}
                  className={`px-1.5 py-0.5 rounded border transition-colors ${
                    targetFileName === 'main.py'
                      ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-300'
                      : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  main.py
                </button>
                <button
                  type="button"
                  disabled={isFlashing}
                  onClick={() => onTargetFileNameChange('boot.py')}
                  className={`px-1.5 py-0.5 rounded border transition-colors ${
                    targetFileName === 'boot.py'
                      ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-300'
                      : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  boot.py
                </button>
              </div>
            </div>
            <input
              id="wf-mpy-filename"
              data-testid="mpy-target-filename"
              type="text"
              maxLength={64}
              autoComplete="off"
              disabled={isFlashing}
              value={targetFileName}
              onChange={(e) => onTargetFileNameChange(e.target.value)}
              placeholder="main.py"
              className="w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-400"
            />
            {pathValidation.valid ? (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Atomic write: <code className="font-mono">_os_tmp.py</code> -&gt; CRC-32 verify -&gt;{' '}
                  <code className="font-mono">{pathValidation.fileName}</code>
                </span>
              </div>
            ) : (
              <div
                data-testid="mpy-path-error"
                className="flex items-start gap-1.5 text-[11px] text-rose-400"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{pathValidation.error}</span>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-zinc-900/60 p-3 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                Raw REPL Payload Inspection
              </span>
              {activeCard.codeTab && onSwitchToCodeTab && (
                <button
                  type="button"
                  disabled={isFlashing}
                  onClick={() => onSwitchToCodeTab(activeCard.codeTab!)}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-cyan-300 hover:text-cyan-200"
                >
                  <FileCode2 className="w-3 h-3" />
                  Inspect Source
                </button>
              )}
            </div>

            {scriptValidation.valid ? (
              <div
                data-testid="mpy-script-stats"
                className="grid grid-cols-3 gap-2 font-mono text-[11px]"
              >
                <div className="rounded bg-zinc-950/80 border border-white/5 px-2 py-1.5">
                  <div className="text-[10px] text-zinc-500">Size</div>
                  <div className="text-zinc-200">
                    {formatByteSize(scriptValidation.bytes.byteLength)}
                  </div>
                </div>
                <div className="rounded bg-zinc-950/80 border border-white/5 px-2 py-1.5">
                  <div className="text-[10px] text-zinc-500">Lines</div>
                  <div className="text-zinc-200">{scriptValidation.lineCount}</div>
                </div>
                <div className="rounded bg-zinc-950/80 border border-white/5 px-2 py-1.5">
                  <div className="text-[10px] text-zinc-500">CRC-32</div>
                  <div className="text-cyan-300">
                    0x{scriptValidation.crc32.toString(16).padStart(8, '0')}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{scriptValidation.error}</span>
              </div>
            )}

            <p className="text-[10px] text-zinc-400 leading-relaxed">
              Interrupts running script (<code className="font-mono">Ctrl+C</code>), enters Raw REPL
              (<code className="font-mono">Ctrl+A</code>), streams hex chunks safely, and preserves the
              existing file if verification fails.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
