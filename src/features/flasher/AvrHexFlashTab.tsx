import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileCode2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { CodegenPlatform } from '../../lib/codegen';
import {
  AVR_BOARD_PROFILES,
  getAvrBoardProfile,
  type AvrBoardId,
  type AvrHexInspection,
} from '../../lib/avrStk500Flasher';

interface AvrHexFlashTabProps {
  boardId: AvrBoardId;
  onBoardIdChange: (boardId: AvrBoardId) => void;
  hexFileName: string;
  onHexFileLoaded: (fileName: string, text: string) => void;
  inspection: AvrHexInspection | null;
  isFlashing: boolean;
  onSwitchToCodeTab?: (platform: CodegenPlatform) => void;
}

const MAX_HEX_TEXT_BYTES = 2 * 1024 * 1024;

function formatByteSize(bytes: number): string {
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function formatSignatureHex(sig: readonly [number, number, number]): string {
  return sig.map((b) => `0x${b.toString(16).padStart(2, '0').toUpperCase()}`).join(' ');
}

export const AvrHexFlashTab: React.FC<AvrHexFlashTabProps> = ({
  boardId,
  onBoardIdChange,
  hexFileName,
  onHexFileLoaded,
  inspection,
  isFlashing,
  onSwitchToCodeTab,
}) => {
  const activeBoard = getAvrBoardProfile(boardId);

  const handleHexFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_HEX_TEXT_BYTES) {
      onHexFileLoaded(file.name, '');
      return;
    }
    const text = await file.text();
    onHexFileLoaded(file.name, text);
  };

  return (
    <div className="space-y-4" data-testid="flasher-avr-panel">
      {/* Board Profile Selector */}
      <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            Target Arduino AVR Board Profile
          </div>
          <span className="font-mono text-[11px] text-cyan-300">
            {activeBoard.protocol.toUpperCase()} · {activeBoard.baudRate} bps
          </span>
        </div>

        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
          role="radiogroup"
          aria-label="Target Arduino AVR board profile"
        >
          {AVR_BOARD_PROFILES.map((profile) => {
            const selected = profile.id === boardId;
            return (
              <button
                key={profile.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={isFlashing}
                data-testid={`avr-board-${profile.id}`}
                onClick={() => onBoardIdChange(profile.id)}
                className={`text-left rounded-xl border px-3 py-2.5 transition-all ${
                  selected
                    ? 'border-cyan-400/60 bg-cyan-500/10 shadow-[0_0_0_1px_rgba(34,211,238,0.16)]'
                    : 'border-white/10 bg-zinc-900/60 hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-zinc-100 truncate">
                    {profile.shortLabel}
                  </span>
                  <span
                    className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                      profile.protocol === 'stk500v2'
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-zinc-950 border-white/10 text-zinc-300'
                    }`}
                  >
                    {profile.protocol.toUpperCase()}
                  </span>
                </div>
                <div className="mt-1 text-[10px] font-mono text-zinc-400">
                  {profile.mcuName} · {profile.pageSize}B page · {formatByteSize(profile.usableFlashSize)}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Board Spec Summary */}
        <div
          data-testid="avr-board-specs"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-900/70 border border-white/5 px-3 py-2 text-[11px]"
        >
          <span className="text-zinc-300">{activeBoard.notes}</span>
          <span className="font-mono text-zinc-400 shrink-0">
            Sig: <code className="text-cyan-300">{formatSignatureHex(activeBoard.signature)}</code>
          </span>
        </div>
      </div>

      {/* Intel HEX File Picker + Live Validation */}
      <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-4 space-y-3">
        <label className="w-full cursor-pointer rounded-xl border border-dashed border-white/20 hover:border-cyan-400/50 bg-zinc-900/50 px-4 py-3 text-xs flex items-center justify-between gap-3 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <Upload className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium text-zinc-100 truncate">
                {hexFileName || 'Choose compiled Intel HEX (.hex) firmware image...'}
              </div>
              <div className="text-[11px] text-zinc-400">
                Verifies IHEX32 record checksums, EOF record, and bootloader flash boundary before flashing
              </div>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-md bg-zinc-800 border border-white/10 text-zinc-200 text-[11px] shrink-0">
            Browse
          </span>
          <input
            type="file"
            accept=".hex,.ihex,text/plain"
            disabled={isFlashing}
            data-testid="avr-hex-input"
            onChange={(e) => void handleHexFileChange(e)}
            className="hidden"
          />
        </label>

        {inspection && (
          <div className="space-y-2 text-xs" data-testid="avr-hex-inspection">
            {inspection.valid ? (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Valid Intel HEX ready for {inspection.board.name}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-emerald-200">
                    <ShieldCheck className="w-3 h-3" />
                    Bootloader Protected
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                  <div className="rounded bg-zinc-950/80 border border-white/5 px-2.5 py-1.5">
                    <div className="text-[10px] text-zinc-500">Program Size</div>
                    <div className="text-zinc-200">
                      {inspection.totalBytes.toLocaleString()} B
                    </div>
                  </div>
                  <div className="rounded bg-zinc-950/80 border border-white/5 px-2.5 py-1.5">
                    <div className="text-[10px] text-zinc-500">Flash Pages</div>
                    <div className="text-zinc-200">
                      {inspection.pageCount} × {inspection.board.pageSize} B
                    </div>
                  </div>
                  <div className="rounded bg-zinc-950/80 border border-white/5 px-2.5 py-1.5">
                    <div className="text-[10px] text-zinc-500">Flash Used</div>
                    <div className="text-cyan-300">{inspection.usagePct}%</div>
                  </div>
                  <div className="rounded bg-zinc-950/80 border border-white/5 px-2.5 py-1.5">
                    <div className="text-[10px] text-zinc-500">Range</div>
                    <div className="text-zinc-200">
                      0x{inspection.minAddress.toString(16)}–0x
                      {inspection.maxAddressExclusive.toString(16)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                data-testid="avr-hex-error"
                className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{inspection.error}</span>
              </div>
            )}

            {inspection.warnings.map((warn) => (
              <div
                key={warn}
                className="flex items-start gap-2 text-amber-300 text-[11px]"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{warn}</span>
              </div>
            ))}
          </div>
        )}

        {/* Quick Export Hint + Code Generator Handoff */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-zinc-900/50 px-3 py-2 text-[11px] text-zinc-400">
          <span>
            Export <code className="font-mono text-zinc-200">.hex</code> in Arduino IDE via{' '}
            <strong className="text-zinc-200">Sketch -&gt; Export Compiled Binary</strong> (or{' '}
            <code className="font-mono text-zinc-200">arduino-cli compile -e</code>).
          </span>
          {onSwitchToCodeTab && (
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSwitchToCodeTab('avr_all')}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-zinc-800 shrink-0"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Open AVR All-in-One Sketch
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
