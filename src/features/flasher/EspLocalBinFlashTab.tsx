import React from 'react';
import { AlertTriangle, CheckCircle2, Upload } from 'lucide-react';
import {
  ESP_CLASSIC_BOOTLOADER_OFFSET,
  SUPPORTED_ESP_CHIPS,
  type ExpectedChipGuard,
  type LocalBinaryInspection,
} from '../../lib/firmwareManifest';
import { formatByteSize } from './flashExecutor';

interface EspLocalBinFlashTabProps {
  localFileName: string;
  localFileBytes: Uint8Array | null;
  localOffsetHex: '0x10000' | '0x1000' | '0x0';
  localOffsetNum: number;
  localChipGuard: ExpectedChipGuard;
  localInspection: LocalBinaryInspection | null;
  isFlashing: boolean;
  onFileLoaded: (fileName: string, bytes: Uint8Array) => void;
  onOffsetHexChange: (next: '0x10000' | '0x1000' | '0x0') => void;
  onChipGuardChange: (next: ExpectedChipGuard) => void;
}

export const EspLocalBinFlashTab: React.FC<EspLocalBinFlashTabProps> = ({
  localFileName,
  localFileBytes,
  localOffsetHex,
  localOffsetNum,
  localChipGuard,
  localInspection,
  isFlashing,
  onFileLoaded,
  onOffsetHexChange,
  onChipGuardChange,
}) => {
  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    onFileLoaded(file.name, buf);
  };

  return (
    <div className="space-y-3 rounded-xl border border-line bg-inset p-4">
      <label className="w-full cursor-pointer rounded-xl border border-dashed border-line-strong hover:border-accent bg-surface px-4 py-3 text-xs flex items-center justify-between gap-3 transition-colors">
        <div className="flex items-center gap-2.5 min-w-0">
          <Upload className="w-4 h-4 text-accent shrink-0" />
          <div className="min-w-0">
            <div className="font-medium text-fg truncate">
              {localFileName || 'Choose compiled .bin binary (ESP32 / S2 / S3 / C3 / C6 / H2 / ESP8266)...'}
            </div>
            <div className="text-[11px] text-fg-muted">
              {localFileBytes
                ? `${formatByteSize(localFileBytes.byteLength)} (${localFileBytes.byteLength.toLocaleString()} bytes)`
                : 'Validates 0xE9 magic header before flashing'}
            </div>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-md bg-surface-2 border border-line text-fg text-[11px] shrink-0">
          Browse
        </span>
        <input
          type="file"
          accept=".bin,application/octet-stream"
          disabled={isFlashing}
          onChange={(e) => void handleLocalFileChange(e)}
          className="hidden"
        />
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor="wf-local-chip" className="block text-[11px] font-medium text-fg-muted">
            Target Chip Guard
          </label>
          <select
            id="wf-local-chip"
            disabled={isFlashing}
            value={localChipGuard}
            onChange={(e) => onChipGuardChange(e.target.value as ExpectedChipGuard)}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs font-mono text-fg focus:outline-none focus:border-accent"
          >
            <option value="ANY">Auto-detect (Any ESP)</option>
            {SUPPORTED_ESP_CHIPS.map((chip) => (
              <option key={chip} value={chip}>
                {chip} Only
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="wf-local-offset" className="block text-[11px] font-medium text-fg-muted">
            Flash Address
          </label>
          <select
            id="wf-local-offset"
            disabled={isFlashing}
            value={localOffsetHex}
            onChange={(e) => onOffsetHexChange(e.target.value as '0x10000' | '0x1000' | '0x0')}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs font-mono text-fg focus:outline-none focus:border-accent"
          >
            <option value="0x10000">0x10000 (ESP32 App Only · NVS Safe)</option>
            <option value="0x1000">0x1000 (ESP32 / S2 Bootloader)</option>
            <option value="0x0">0x0 (Merged / S3·C3 Bootloader / ESP8266)</option>
          </select>
        </div>
      </div>

      {localInspection && (
        <div className="space-y-1.5 text-xs">
          {localInspection.valid ? (
            <div className="flex items-center gap-2 text-ok-fg">
              <CheckCircle2 className="w-4 h-4 text-ok shrink-0" />
              <span>
                Valid ESP image header (<code className="font-mono">0xE9</code>) ready for{' '}
                {localOffsetHex} ({localChipGuard === 'ANY' ? 'Auto-detect' : localChipGuard}).
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-err-fg">
              <AlertTriangle className="w-4 h-4 text-err shrink-0" />
              <span>{localInspection.error}</span>
            </div>
          )}
          {localInspection.warnings.map((warn) => {
            const suggestedHex =
              localInspection.suggestedOffset === 0
                ? '0x0'
                : localInspection.suggestedOffset === ESP_CLASSIC_BOOTLOADER_OFFSET
                  ? '0x1000'
                  : '0x10000';
            return (
              <div
                key={warn}
                className="flex flex-wrap items-start justify-between gap-2 text-warn-fg text-[11px]"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0 mt-0.5" />
                  <span>{warn}</span>
                </div>
                {localInspection.suggestedOffset !== localOffsetNum && (
                  <button
                    type="button"
                    disabled={isFlashing}
                    onClick={() => onOffsetHexChange(suggestedHex)}
                    className="shrink-0 rounded border border-warn-border bg-warn-dim px-2 py-0.5 font-mono text-[10px] text-warn-fg hover:bg-warn/20"
                  >
                    Use {suggestedHex}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
