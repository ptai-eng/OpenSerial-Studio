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
      <div className="rounded-xl border border-line bg-inset p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-fg">
            <Cpu className="w-3.5 h-3.5 text-accent" />
            Target Arduino AVR Board Profile
          </div>
          <span className="font-mono text-[11px] text-accent-fg">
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
                    ? 'border-accent bg-accent-dim ring-1 ring-accent-border'
                    : 'border-line bg-surface hover:border-line-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-fg truncate">
                    {profile.shortLabel}
                  </span>
                  <span
                    className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                      profile.protocol === 'stk500v2'
                        ? 'bg-ok-dim border-ok-border text-ok-fg'
                        : 'bg-surface-2 border-line text-fg-muted'
                    }`}
                  >
                    {profile.protocol.toUpperCase()}
                  </span>
                </div>
                <div className="mt-1 text-[10px] font-mono text-fg-muted">
                  {profile.mcuName} · {profile.pageSize}B page · {formatByteSize(profile.usableFlashSize)}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Board Spec Summary */}
        <div
          data-testid="avr-board-specs"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface border border-line px-3 py-2 text-[11px]"
        >
          <span className="text-fg-muted">{activeBoard.notes}</span>
          <span className="font-mono text-fg-muted shrink-0">
            Sig: <code className="text-accent-fg">{formatSignatureHex(activeBoard.signature)}</code>
          </span>
        </div>
      </div>

      {/* Intel HEX File Picker + Live Validation */}
      <div className="rounded-xl border border-line bg-inset p-4 space-y-3">
        <label className="w-full cursor-pointer rounded-xl border border-dashed border-line-strong hover:border-accent bg-surface px-4 py-3 text-xs flex items-center justify-between gap-3 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <Upload className="w-4 h-4 text-accent shrink-0" />
            <div className="min-w-0">
              <div className="font-medium text-fg truncate">
                {hexFileName || 'Choose compiled Intel HEX (.hex) firmware image...'}
              </div>
              <div className="text-[11px] text-fg-muted">
                Verifies IHEX32 record checksums, EOF record, and bootloader flash boundary before flashing
              </div>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-md bg-surface-2 border border-line text-fg text-[11px] shrink-0">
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
              <div className="rounded-lg border border-ok-border bg-ok-dim p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-ok-fg">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0" />
                    Valid Intel HEX ready for {inspection.board.name}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] rounded bg-ok-dim border border-ok-border px-1.5 py-0.5 text-ok-fg">
                    <ShieldCheck className="w-3 h-3 text-ok" />
                    Bootloader Protected
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                  <div className="rounded bg-surface border border-line px-2.5 py-1.5">
                    <div className="text-[10px] text-fg-subtle">Program Size</div>
                    <div className="text-fg">
                      {inspection.totalBytes.toLocaleString()} B
                    </div>
                  </div>
                  <div className="rounded bg-surface border border-line px-2.5 py-1.5">
                    <div className="text-[10px] text-fg-subtle">Flash Pages</div>
                    <div className="text-fg">
                      {inspection.pageCount} × {inspection.board.pageSize} B
                    </div>
                  </div>
                  <div className="rounded bg-surface border border-line px-2.5 py-1.5">
                    <div className="text-[10px] text-fg-subtle">Flash Used</div>
                    <div className="text-accent-fg">{inspection.usagePct}%</div>
                  </div>
                  <div className="rounded bg-surface border border-line px-2.5 py-1.5">
                    <div className="text-[10px] text-fg-subtle">Range</div>
                    <div className="text-fg">
                      0x{inspection.minAddress.toString(16)}–0x
                      {inspection.maxAddressExclusive.toString(16)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                data-testid="avr-hex-error"
                className="flex items-start gap-2 rounded-lg border border-err-border bg-err-dim p-3 text-err-fg"
              >
                <AlertTriangle className="w-4 h-4 text-err shrink-0 mt-0.5" />
                <span>{inspection.error}</span>
              </div>
            )}

            {inspection.warnings.map((warn) => (
              <div
                key={warn}
                className="flex items-start gap-2 text-warn-fg text-[11px]"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0 mt-0.5" />
                <span>{warn}</span>
              </div>
            ))}
          </div>
        )}

        {/* Quick Export Hint + Code Generator Handoff */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-fg-muted">
          <span>
            Export <code className="font-mono text-fg">.hex</code> in Arduino IDE via{' '}
            <strong className="text-fg">Sketch -&gt; Export Compiled Binary</strong> (or{' '}
            <code className="font-mono text-fg">arduino-cli compile -e</code>).
          </span>
          {onSwitchToCodeTab && (
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSwitchToCodeTab('avr_all')}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-accent-fg hover:bg-surface-hover shrink-0 transition-colors"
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
