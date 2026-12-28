import React, { useEffect, useMemo, useState } from 'react';
import { Bluetooth, Wifi } from 'lucide-react';
import type { CodegenPlatform } from '../../lib/codegen';
import { getWirelessUiCapabilities } from '../../lib/studioSync';
import { useRfBenchStore } from '../../store/rfBenchStore';
import { useStudioStore } from '../../store/useStudioStore';
import { useWebBluetooth } from '../../hooks/useWebBluetooth';
import { WifiLanBenchSection } from './WifiLanBenchSection';
import { BleGattBenchSection } from './BleGattBenchSection';
import { cn } from '../../lib/utils';

interface RfBenchPanelProps {
  isConnected: boolean;
  sourceMode?: 'usb' | 'bridge';
  radioBrownoutTripped?: boolean;
  onSend: (data: string) => void;
  onWriteRedactedUsb?: (
    wireLine: string,
    redactedDisplay: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenCodeGen: (platform?: CodegenPlatform) => void;
}

type BenchSubTab = 'wifi' | 'ble';

export const RfBenchPanel: React.FC<RfBenchPanelProps> = ({
  isConnected,
  sourceMode = 'usb',
  radioBrownoutTripped = false,
  onSend,
  onWriteRedactedUsb,
  onOpenCodeGen,
}) => {
  const bleConnectionState = useRfBenchStore((s) => s.ble.connectionState);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const uiCaps = useMemo(() => getWirelessUiCapabilities(studioDevice), [studioDevice]);

  const webBt = useWebBluetooth();

  const [subTab, setSubTab] = useState<BenchSubTab>('wifi');

  useEffect(() => {
    if (!uiCaps.hasWifi && uiCaps.hasBle && subTab === 'wifi') {
      setSubTab('ble');
    } else if (uiCaps.hasWifi && !uiCaps.hasBle && subTab === 'ble') {
      setSubTab('wifi');
    }
  }, [uiCaps.hasWifi, uiCaps.hasBle, subTab]);

  return (
    <div className="space-y-4">
      {/* Sub-mode switcher: Wi-Fi LAN iperf-mini vs BLE GATT Web Bluetooth */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center rounded-xl bg-surface-2 border border-line p-1">
          <button
            type="button"
            disabled={!uiCaps.hasWifi}
            onClick={() => setSubTab('wifi')}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
              subTab === 'wifi'
                ? 'bg-surface text-accent-fg border border-line shadow-card'
                : 'text-fg-muted hover:text-fg border border-transparent',
            )}
          >
            <Wifi className="w-3.5 h-3.5" />
            Wi-Fi iperf-mini (LAN)
          </button>
          <button
            type="button"
            disabled={!uiCaps.hasBle}
            onClick={() => setSubTab('ble')}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
              subTab === 'ble'
                ? 'bg-surface text-accent-fg border border-line shadow-card'
                : 'text-fg-muted hover:text-fg border border-transparent',
            )}
          >
            <Bluetooth className="w-3.5 h-3.5" />
            BLE GATT (Web Bluetooth)
            {bleConnectionState === 'connected' && (
              <span className="w-1.5 h-1.5 rounded-full bg-ok" />
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => onOpenCodeGen(uiCaps.recommendedFirmwarePlatform)}
          className="text-xs text-accent-fg hover:underline underline-offset-4"
        >
          Get {uiCaps.firmwareButtonLabel}
        </button>
      </div>

      {/* Keep both bench sections mounted so switching wifi <-> ble preserves live GATT & Wi-Fi ACK watchdog */}
      <div className={subTab === 'wifi' ? undefined : 'hidden'}>
        <WifiLanBenchSection
          isConnected={isConnected}
          sourceMode={sourceMode}
          onSend={onSend}
          onWriteRedactedUsb={onWriteRedactedUsb}
        />
      </div>

      <div className={subTab === 'ble' ? undefined : 'hidden'}>
        <BleGattBenchSection
          isActiveSubTab={subTab === 'ble'}
          isConnected={isConnected}
          radioBrownoutTripped={radioBrownoutTripped}
          onSend={onSend}
          webBt={webBt}
        />
      </div>
    </div>
  );
};
