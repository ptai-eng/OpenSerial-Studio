import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cpu, Loader2, PlugZap, Square, Terminal, Upload, Zap } from 'lucide-react';
import type { FlasherModalSession, FlashSourceTab } from './WebFlasherModal';
import type { CodegenPlatform } from '../../lib/codegen';
import { normalizeMicroPythonScript, validateMicroPythonTargetPath, type MicroPythonPresetId } from '../../lib/microPythonDeployer';
import { inspectAvrHexForBoard, type AvrBoardId } from '../../lib/avrStk500Flasher';
import { MicroPythonDeployTab } from './MicroPythonDeployTab';
import { AvrHexFlashTab } from './AvrHexFlashTab';
import { EspPrebuiltFlashTab } from './EspPrebuiltFlashTab';
import { EspLocalBinFlashTab } from './EspLocalBinFlashTab';
import { WifiNvsProvisionSection } from './WifiNvsProvisionSection';
import { INITIAL_PROGRESS, executeFlashJob, resolveMicroPythonScript, resolvePrebuiltSelection } from './flashExecutor';
import { ESP32_S3_APP_OFFSET, ESP32_S3_BOOTLOADER_OFFSET, ESP_CLASSIC_BOOTLOADER_OFFSET, inspectLocalFirmwareBinary, suggestEsp32S3UsbVariant, type ExpectedChipGuard, type FirmwareFamily, type FirmwareManifest, type FirmwareUsbVariant, type SupportedEspChip } from '../../lib/firmwareManifest';
import { fetchFirmwareManifest, type FlashProgress } from '../../lib/espFlasher';
import { pushToast } from '../../store/toastStore';

interface WebFlasherPanelProps {
  flasherSession?: FlasherModalSession;
  initialSourceTab?: FlashSourceTab;
  isFlashing: boolean;
  onFlashingChange: (flashing: boolean) => void;
  onSwitchToCodeTab?: (platform: CodegenPlatform) => void;
}

const MAX_FLASH_LOGS = 200;

const SOURCE_TABS: ReadonlyArray<{
  id: FlashSourceTab;
  label: string;
  testId: string;
  Icon?: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'prebuilt', label: 'Prebuilt ESP', testId: 'flash-tab-prebuilt' },
  { id: 'local', label: 'Local .bin (ESP)', testId: 'flash-tab-local', Icon: Upload },
  { id: 'micropython', label: 'MicroPython (.py)', testId: 'flash-tab-micropython', Icon: Terminal },
  { id: 'avr', label: 'Arduino AVR (.hex)', testId: 'flash-tab-avr', Icon: Cpu },
];

export const WebFlasherPanel: React.FC<WebFlasherPanelProps> = ({
  flasherSession,
  initialSourceTab,
  isFlashing,
  onFlashingChange,
  onSwitchToCodeTab,
}) => {
  const webSerialSupported =
    typeof navigator !== 'undefined' && 'serial' in navigator;

  // Manifest load state
  const [manifestLoading, setManifestLoading] = useState(true);
  const [manifest, setManifest] = useState<FirmwareManifest | null>(null);
  const [manifestReason, setManifestReason] = useState<string>('');

  // Flash configuration state
  const [sourceTab, setSourceTab] = useState<FlashSourceTab>(initialSourceTab ?? 'prebuilt');
  useEffect(() => {
    if (initialSourceTab) {
      setSourceTab(initialSourceTab);
    }
  }, [initialSourceTab]);
  const [family, setFamily] = useState<FirmwareFamily>('all_in_one');
  const [selectedChip, setSelectedChip] = useState<'AUTO' | SupportedEspChip>('AUTO');
  const suggestedVariant = useMemo(
    () => suggestEsp32S3UsbVariant(flasherSession?.usbPortInfo ?? null).variant,
    [flasherSession?.usbPortInfo],
  );
  const [usbVariant, setUsbVariant] = useState<FirmwareUsbVariant>(suggestedVariant);
  const [variantTouched, setVariantTouched] = useState(false);

  useEffect(() => {
    if (!variantTouched) {
      setUsbVariant(suggestedVariant);
    }
  }, [suggestedVariant, variantTouched]);

  // Local .bin picker state
  const [localFileName, setLocalFileName] = useState('');
  const [localFileBytes, setLocalFileBytes] = useState<Uint8Array | null>(null);
  const [localOffsetHex, setLocalOffsetHex] = useState<'0x10000' | '0x1000' | '0x0'>('0x10000');
  const [localChipGuard, setLocalChipGuard] = useState<ExpectedChipGuard>('ANY');

  // MicroPython Raw REPL deploy state
  const [mpyPreset, setMpyPreset] = useState<MicroPythonPresetId>('all_in_one');
  const [mpyCustomFileName, setMpyCustomFileName] = useState('');
  const [mpyCustomText, setMpyCustomText] = useState('');
  const [mpyTargetFileName, setMpyTargetFileName] = useState('main.py');
  const [mpyBaud, setMpyBaud] = useState<number>(115200);
  const [mpyVerifyCrc, setMpyVerifyCrc] = useState(true);
  const [mpySoftReboot, setMpySoftReboot] = useState(true);

  // Arduino AVR STK500 (.hex) state
  const [avrBoardId, setAvrBoardId] = useState<AvrBoardId>('uno');
  const [avrHexFileName, setAvrHexFileName] = useState('');
  const [avrHexText, setAvrHexText] = useState('');
  const [avrVerifyAfterWrite, setAvrVerifyAfterWrite] = useState(true);

  // Flash execution options & state
  const [uploadBaud, setUploadBaud] = useState<number>(921600);
  const [eraseAll, setEraseAll] = useState(false);
  const [reopenAfter, setReopenAfter] = useState(true);
  const [progress, setProgress] = useState<FlashProgress>(INITIAL_PROGRESS);
  const [logs, setLogs] = useState<string[]>([]);
  const [needsUserReconnect, setNeedsUserReconnect] = useState(false);
  const [detectedChipBadge, setDetectedChipBadge] = useState<string>('');

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const manifestAbortRef = useRef<AbortController | null>(null);
  const flashAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);
  const [abortRequested, setAbortRequested] = useState(false);

  const appendLog = useCallback((line: string) => {
    setLogs((prev) => {
      const next = [...prev, line];
      return next.length > MAX_FLASH_LOGS ? next.slice(next.length - MAX_FLASH_LOGS) : next;
    });
  }, []);

  const loadManifest = useCallback(async () => {
    manifestAbortRef.current?.abort();
    const controller = new AbortController();
    manifestAbortRef.current = controller;
    setManifestLoading(true);
    const result = await fetchFirmwareManifest(controller.signal);
    if (controller.signal.aborted || !mountedRef.current) return;
    if (result.status === 'ready') {
      setManifest(result.manifest);
      setManifestReason('');
      setFamily((prev) =>
        result.manifest.targets.some((t) => t.family === prev)
          ? prev
          : (result.manifest.targets[0]?.family ?? prev),
      );
    } else {
      setManifest(null);
      setManifestReason(result.reason);
    }
    setManifestLoading(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadManifest();
    return () => {
      mountedRef.current = false;
      manifestAbortRef.current?.abort();
    };
  }, [loadManifest]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [logs.length]);

  const { activeTarget, canFlashPrebuilt } = useMemo(
    () => resolvePrebuiltSelection(manifest, family, selectedChip, usbVariant),
    [manifest, family, selectedChip, usbVariant],
  );

  const localOffsetNum =
    localOffsetHex === '0x0'
      ? ESP32_S3_BOOTLOADER_OFFSET
      : localOffsetHex === '0x1000'
        ? ESP_CLASSIC_BOOTLOADER_OFFSET
        : ESP32_S3_APP_OFFSET;
  const localInspection = useMemo(() => {
    if (!localFileBytes) return null;
    return inspectLocalFirmwareBinary(localFileBytes, localFileName, localOffsetNum, localChipGuard);
  }, [localFileName, localFileBytes, localOffsetNum, localChipGuard]);

  const mpyScriptText = useMemo(
    () => resolveMicroPythonScript(mpyPreset, mpyCustomText),
    [mpyPreset, mpyCustomText],
  );

  const mpyPathValidation = useMemo(
    () => validateMicroPythonTargetPath(mpyTargetFileName),
    [mpyTargetFileName],
  );
  const mpyScriptValidation = useMemo(
    () => normalizeMicroPythonScript(mpyScriptText),
    [mpyScriptText],
  );

  const avrInspection = useMemo(
    () => (avrHexText ? inspectAvrHexForBoard(avrHexText, avrBoardId) : null),
    [avrHexText, avrBoardId],
  );

  const isBleOnlyH2Target =
    selectedChip === 'ESP32-H2' || detectedChipBadge.toUpperCase().includes('ESP32-H2');

  const handleFlash = async () => {
    if (!flasherSession || !webSerialSupported || isFlashing) return;
    if (sourceTab === 'prebuilt' && !canFlashPrebuilt) return;
    if (sourceTab === 'local' && (!localFileBytes || !localInspection?.valid)) return;
    if (sourceTab === 'micropython' && (!mpyPathValidation.valid || !mpyScriptValidation.valid)) return;
    if (sourceTab === 'avr' && (!avrHexText || !avrInspection?.valid)) return;

    setLogs([]);
    setNeedsUserReconnect(false);
    setDetectedChipBadge('');
    setAbortRequested(false);
    onFlashingChange(true);

    const controller = new AbortController();
    flashAbortRef.current = controller;

    try {
      const common = {
        reopenAfter,
        acquirePortForFlash: flasherSession.acquirePortForFlash,
        releasePortFromFlash: flasherSession.releasePortFromFlash,
        onProgress: setProgress,
        onLog: appendLog,
        signal: controller.signal,
      };
      const outcome = await executeFlashJob(
        sourceTab === 'micropython'
          ? { ...common, sourceTab, mpyScriptText, mpyTargetFileName, mpyBaud, mpySoftReboot, mpyVerifyCrc }
          : sourceTab === 'avr'
            ? { ...common, sourceTab, avrHexText, avrHexFileName: avrHexFileName || undefined, avrBoardId, avrVerifyAfterWrite }
            : sourceTab === 'prebuilt'
              ? { ...common, sourceTab, manifest, family, selectedChip, usbVariant, variantTouched, activeTarget, uploadBaud, eraseAll }
              : { ...common, sourceTab, localFileName, localFileBytes: localFileBytes!, localOffsetNum, localChipGuard, uploadBaud, eraseAll },
      );

      if (outcome.ok) {
        if (outcome.detectedChipBadge) {
          setDetectedChipBadge(outcome.detectedChipBadge);
        }
        setNeedsUserReconnect(outcome.needsUserReconnect);
      }
      if (outcome.toast) {
        pushToast(outcome.toast);
      }
    } finally {
      if (flashAbortRef.current === controller) {
        flashAbortRef.current = null;
      }
      setAbortRequested(false);
      onFlashingChange(false);
    }
  };

  const handleAbortPreWrite = () => {
    if (!isFlashing || abortRequested) return;
    if (progress.phase !== 'fetching' && progress.phase !== 'connecting') return;
    setAbortRequested(true);
    appendLog('[warn] Abort requested before writing flash...');
    flashAbortRef.current?.abort();
  };

  const handleManualReconnect = useCallback(async () => {
    if (!flasherSession) return;
    const ok = await flasherSession.reconnectUsb(115200);
    if (ok) {
      setNeedsUserReconnect(false);
      appendLog('[ready] Reconnected Web Serial port at 115200 bps.');
    } else {
      const msg =
        'Could not reopen port. Select the newly enumerated ESP USB CDC port in browser prompt.';
      appendLog(`[warn] ${msg}`);
      pushToast({
        variant: 'error',
        title: 'USB reconnect failed',
        description: msg,
        key: 'flash-outcome',
      });
    }
  }, [appendLog, flasherSession]);

  const selectFamily = useCallback(
    (nextFamily: FirmwareFamily) => {
      setFamily(nextFamily);
      if (
        selectedChip !== 'AUTO' &&
        manifest &&
        !manifest.targets.some((t) => t.family === nextFamily && t.chip === selectedChip)
      ) {
        setSelectedChip('AUTO');
      }
    },
    [manifest, selectedChip],
  );

  const isBridgeMode = flasherSession?.sourceMode === 'bridge';

  const canFlash =
    webSerialSupported &&
    Boolean(flasherSession) &&
    !isFlashing &&
    (sourceTab === 'prebuilt'
      ? canFlashPrebuilt
      : sourceTab === 'local'
        ? Boolean(localFileBytes && localInspection?.valid)
        : sourceTab === 'micropython'
          ? Boolean(mpyPathValidation.valid && mpyScriptValidation.valid)
          : Boolean(avrHexText && avrInspection?.valid));

  const isEspSourceTab = sourceTab === 'prebuilt' || sourceTab === 'local';

  const canAbortPreWrite =
    isFlashing && (progress.phase === 'fetching' || progress.phase === 'connecting');

  return (
    <div className="space-y-5 text-fg">
      {/* Top Compatibility Banner (non-Chromium / insecure context fallback) */}
      {!webSerialSupported && (
        <div
          role="alert"
          className="rounded-xl border border-warn-border bg-warn-dim px-4 py-3 text-xs text-warn-fg flex items-start gap-3"
        >
          <AlertTriangle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-fg">
              Web Serial API is unavailable in this browser/context
            </p>
            <p className="text-fg-muted">
              1-Click browser flashing requires desktop Chrome, Edge, or Opera over{' '}
              <code className="font-mono text-fg">https://</code> or{' '}
              <code className="font-mono text-fg">http://localhost</code>. You can still download
              prebuilt <code className="font-mono">.bin</code> files below or copy firmware source from the code tabs.
            </p>
          </div>
        </div>
      )}

      {/* Bridge active port notice */}
      {isBridgeMode && flasherSession?.bridgeActivePort && (
        <div className="rounded-xl border border-accent-border bg-accent-dim px-4 py-2.5 text-xs text-accent-fg flex items-center justify-between gap-3">
          <span>
            Homelab Bridge currently holds{' '}
            <code className="font-mono font-semibold text-fg">
              {flasherSession.bridgeActivePort}
            </code>
            . Flashing releases the Bridge COM lock automatically before requesting the USB port.
          </span>
          <button
            type="button"
            disabled={isFlashing}
            onClick={() => flasherSession.releaseBridgePort()}
            className="shrink-0 px-2.5 py-1 rounded-lg border border-accent-border bg-surface text-accent-fg hover:bg-surface-hover text-[11px] font-medium disabled:opacity-50 transition-colors"
          >
            Release Bridge Lock
          </button>
        </div>
      )}

      {/* Section 1: Firmware Source Selection */}
      <div className="rounded-2xl border border-line bg-surface shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-accent" />
            <h3 className="text-sm font-semibold text-fg">
              1. Select Firmware Image
            </h3>
          </div>

          <div
            role="tablist"
            aria-label="Firmware deploy source"
            className="inline-flex flex-wrap rounded-lg border border-line bg-surface-2 p-0.5 text-xs gap-0.5"
          >
            {SOURCE_TABS.map(({ id, label, testId, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={sourceTab === id}
                data-testid={testId}
                disabled={isFlashing}
                onClick={() => setSourceTab(id)}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors inline-flex items-center gap-1.5 ${
                  sourceTab === id
                    ? 'bg-accent-dim text-accent-fg border border-accent-border'
                    : 'text-fg-muted hover:text-fg border border-transparent'
                }`}
              >
                {Icon && <Icon className="w-3 h-3" />}
                {label}
              </button>
            ))}
          </div>
        </div>

        {sourceTab === 'prebuilt' ? (
          <EspPrebuiltFlashTab
            manifestLoading={manifestLoading}
            manifest={manifest}
            manifestReason={manifestReason}
            family={family}
            onSelectFamily={selectFamily}
            selectedChip={selectedChip}
            onSelectChip={setSelectedChip}
            usbVariant={usbVariant}
            onSelectUsbVariant={(variant) => {
              setVariantTouched(true);
              setUsbVariant(variant);
            }}
            usbPortInfo={flasherSession?.usbPortInfo ?? null}
            isFlashing={isFlashing}
            onReloadManifest={() => void loadManifest()}
            onSwitchToLocal={() => setSourceTab('local')}
            onSwitchToCodeTab={onSwitchToCodeTab}
          />
        ) : sourceTab === 'local' ? (
          <EspLocalBinFlashTab
            localFileName={localFileName}
            localFileBytes={localFileBytes}
            localOffsetHex={localOffsetHex}
            localOffsetNum={localOffsetNum}
            localChipGuard={localChipGuard}
            localInspection={localInspection}
            isFlashing={isFlashing}
            onFileLoaded={(fileName, bytes) => {
              setLocalFileName(fileName);
              setLocalFileBytes(bytes);
              setProgress(INITIAL_PROGRESS);
              setNeedsUserReconnect(false);
            }}
            onOffsetHexChange={setLocalOffsetHex}
            onChipGuardChange={setLocalChipGuard}
          />
        ) : sourceTab === 'micropython' ? (
          <MicroPythonDeployTab
            preset={mpyPreset}
            onPresetChange={(next) => {
              setMpyPreset(next);
              setProgress(INITIAL_PROGRESS);
              setNeedsUserReconnect(false);
            }}
            customFileName={mpyCustomFileName}
            onCustomFileLoaded={(fileName, text) => {
              setMpyCustomFileName(fileName);
              setMpyCustomText(text);
              setProgress(INITIAL_PROGRESS);
              setNeedsUserReconnect(false);
            }}
            targetFileName={mpyTargetFileName}
            onTargetFileNameChange={setMpyTargetFileName}
            pathValidation={mpyPathValidation}
            scriptValidation={mpyScriptValidation}
            isFlashing={isFlashing}
            onSwitchToCodeTab={onSwitchToCodeTab}
          />
        ) : (
          <AvrHexFlashTab
            boardId={avrBoardId}
            onBoardIdChange={(next) => {
              setAvrBoardId(next);
              setProgress(INITIAL_PROGRESS);
              setNeedsUserReconnect(false);
            }}
            hexFileName={avrHexFileName}
            onHexFileLoaded={(fileName, text) => {
              setAvrHexFileName(fileName);
              setAvrHexText(text);
              setProgress(INITIAL_PROGRESS);
              setNeedsUserReconnect(false);
            }}
            inspection={avrInspection}
            isFlashing={isFlashing}
            onSwitchToCodeTab={onSwitchToCodeTab}
          />
        )}

        {/* Flash Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-line">
          <div className="flex flex-wrap items-center gap-4 text-xs text-fg-muted">
            {isEspSourceTab && (
              <>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={eraseAll} onChange={(e) => setEraseAll(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Erase Flash (Clean Install)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={reopenAfter} onChange={(e) => setReopenAfter(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Auto-reconnect USB after reset</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-fg-muted">Baud:</span>
                  <select aria-label="Flash upload baud rate" disabled={isFlashing} value={uploadBaud} onChange={(e) => setUploadBaud(Number(e.target.value))} className="rounded-md border border-line bg-inset px-2 py-1 text-xs font-mono text-fg focus:outline-none focus:border-accent">
                    <option value={921600}>921600</option>
                    <option value={460800}>460800</option>
                    <option value={115200}>115200</option>
                  </select>
                </div>
              </>
            )}

            {sourceTab === 'micropython' && (
              <>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={mpyVerifyCrc} onChange={(e) => setMpyVerifyCrc(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Verify CRC-32 on MCU</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={mpySoftReboot} onChange={(e) => setMpySoftReboot(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Soft reboot (Ctrl+D)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={reopenAfter} onChange={(e) => setReopenAfter(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Auto-reconnect USB</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-fg-muted">Baud:</span>
                  <select aria-label="MicroPython REPL baud rate" disabled={isFlashing} value={mpyBaud} onChange={(e) => setMpyBaud(Number(e.target.value))} className="rounded-md border border-line bg-inset px-2 py-1 text-xs font-mono text-fg focus:outline-none focus:border-accent">
                    <option value={115200}>115200</option>
                    <option value={9600}>9600</option>
                  </select>
                </div>
              </>
            )}

            {sourceTab === 'avr' && (
              <>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={avrVerifyAfterWrite} onChange={(e) => setAvrVerifyAfterWrite(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Verify flash after write</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" disabled={isFlashing} checked={reopenAfter} onChange={(e) => setReopenAfter(e.target.checked)} className="rounded border-line-strong bg-inset accent-accent focus:ring-accent" />
                  <span>Auto-reconnect USB at 115200 bps</span>
                </label>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {canAbortPreWrite && (
              <button
                type="button"
                disabled={abortRequested}
                onClick={handleAbortPreWrite}
                className="inline-flex items-center gap-1.5 rounded-xl border border-err-border bg-err-dim hover:bg-err/20 disabled:opacity-50 text-err-fg font-semibold text-xs px-3 py-2.5 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                {abortRequested ? 'Aborting...' : 'Abort'}
              </button>
            )}
            <button
              type="button"
              data-testid="flash-primary-cta"
              disabled={!canFlash}
              onClick={() => void handleFlash()}
              className="inline-flex items-center gap-2 rounded-xl bg-accent-solid hover:bg-accent disabled:bg-surface-2 disabled:text-fg-subtle text-on-accent font-semibold text-xs px-4 py-2.5 transition-colors"
            >
              {isFlashing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {sourceTab === 'micropython'
                    ? 'Deploying Script...'
                    : sourceTab === 'avr'
                      ? 'Flashing AVR...'
                      : 'Flashing Firmware...'}
                </>
              ) : sourceTab === 'micropython' ? (
                <>
                  <Terminal className="w-4 h-4" />
                  Deploy MicroPython Script
                </>
              ) : sourceTab === 'avr' ? (
                <>
                  <Cpu className="w-4 h-4" />
                  Flash AVR Firmware
                </>
              ) : (
                <>
                  <Cpu className="w-4 h-4" />
                  Flash Firmware
                </>
              )}
            </button>
          </div>
        </div>

        {/* Progress Bar + Reconnect Gesture CTA */}
        {(progress.phase !== 'idle' || needsUserReconnect || detectedChipBadge) && (
          <div className="rounded-xl border border-line bg-inset p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`font-medium truncate ${
                    progress.phase === 'error'
                      ? 'text-err-fg'
                      : progress.phase === 'done'
                        ? 'text-ok-fg'
                        : 'text-accent-fg'
                  }`}
                >
                  {progress.message}
                </span>
                {detectedChipBadge && (
                  <span className="shrink-0 rounded bg-ok-dim border border-ok-border px-1.5 py-0.5 font-mono text-[10px] text-ok-fg">
                    {detectedChipBadge}
                  </span>
                )}
              </div>
              <span className="font-mono text-fg shrink-0">{progress.overallPct}%</span>
            </div>

            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress.overallPct}
              className="w-full h-2 rounded-full bg-surface-2 overflow-hidden"
            >
              <div
                className={`h-full transition-all duration-150 ${
                  progress.phase === 'error'
                    ? 'bg-err'
                    : progress.phase === 'done'
                      ? 'bg-ok'
                      : 'bg-accent'
                }`}
                style={{ width: `${progress.overallPct}%` }}
              />
            </div>

            {needsUserReconnect && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-accent-fg">
                  Native USB CDC re-enumerated cleanly after reset. Re-select the COM port to connect.
                </span>
                <button
                  type="button"
                  onClick={() => void handleManualReconnect()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ok-dim border border-ok-border text-ok-fg hover:bg-ok/20 px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  {isEspSourceTab ? 'Reconnect & Provision Wi-Fi' : 'Reconnect USB Port'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Flash Console Log (bounded, non-secret) */}
        {logs.length > 0 && (
          <div className="rounded-xl border border-line bg-inset p-3 max-h-36 overflow-y-auto font-mono text-[11px] text-fg-muted space-y-0.5">
            {logs.map((line, idx) => (
              <div
                key={`${idx}-${line.slice(0, 16)}`}
                className={
                  line.startsWith('[error]')
                    ? 'text-err-fg'
                    : line.startsWith('[warn]')
                      ? 'text-warn-fg'
                      : line.startsWith('[ready]') ||
                          line.startsWith('[sha256]') ||
                          line.startsWith('[verify]')
                        ? 'text-ok-fg'
                        : 'text-fg-muted'
                }
              >
                {line}
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        )}
      </div>

      {/* Section 2: Zero-Recompile Runtime NVS Wi-Fi Provisioning (ESP targets only; passes isBleOnlyH2Target for "ESP32-H2 Notice:") */}
      {isEspSourceTab && (
        <WifiNvsProvisionSection
          flasherSession={flasherSession}
          isFlashing={isFlashing}
          isBleOnlyH2Target={isBleOnlyH2Target}
          onAppendLog={appendLog}
          onManualReconnect={() => void handleManualReconnect()}
        />
      )}
    </div>
  );
};

export default WebFlasherPanel;
