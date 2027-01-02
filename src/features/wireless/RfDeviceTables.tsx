import React from 'react';
import { Bluetooth, Wifi } from 'lucide-react';
import type { BleDeviceRecord, WifiApRecord } from '../../lib/rfParser';
import { useRfStore } from '../../store/rfStore';
import { formatAge, rssiPercent } from './wirelessUtils';
import { cn } from '../../lib/utils';

type WifiSortKey = 'rssi' | 'ch' | 'ssid' | 'lastSeenMs';
type BleSortKey = 'rssi' | 'name' | 'packetCount' | 'lastSeenMs';

interface RfDeviceTablesProps {
  showWifi: boolean;
  showBle: boolean;
  filteredWifi: WifiApRecord[];
  filteredBle: BleDeviceRecord[];
  nowMs: number;
  onToggleWifiSort: (key: WifiSortKey) => void;
  onToggleBleSort: (key: BleSortKey) => void;
  onExportWifiCsv: () => void;
  onExportBleCsv: () => void;
}

function rssiColorClass(rssi: number): string {
  if (rssi >= -55) return 'bg-ok';
  if (rssi >= -72) return 'bg-accent';
  if (rssi >= -84) return 'bg-warn';
  return 'bg-err';
}

const MiniSparkline: React.FC<{ samples: readonly number[] }> = ({ samples }) => {
  if (samples.length < 2) {
    return <span className="inline-block w-12 h-3.5 text-[10px] text-fg-subtle font-mono">—</span>;
  }
  const w = 48;
  const h = 14;
  const pts = samples
    .map((v, idx) => {
      const x = (idx / (samples.length - 1)) * w;
      const norm = Math.max(0, Math.min(1, (v + 100) / 70));
      const y = h - norm * (h - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block align-middle shrink-0">
      <polyline
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="1.25"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={pts}
      />
    </svg>
  );
};

export const RfDeviceTables: React.FC<RfDeviceTablesProps> = ({
  showWifi,
  showBle,
  filteredWifi,
  filteredBle,
  nowMs,
  onToggleWifiSort,
  onToggleBleSort,
  onExportWifiCsv,
  onExportBleCsv,
}) => {
  const selectedBssid = useRfStore((s) => s.selectedBssid);
  const selectedBleMac = useRfStore((s) => s.selectedBleMac);
  const setSelectedBssid = useRfStore((s) => s.setSelectedBssid);
  const setSelectedBleMac = useRfStore((s) => s.setSelectedBleMac);

  return (
    <div
      className={cn(
        'grid gap-4',
        showWifi && showBle ? 'grid-cols-1 2xl:grid-cols-2' : 'grid-cols-1',
      )}
    >
      {/* Wi-Fi AP Table */}
      {showWifi && (
        <div className="rounded-xl border border-line bg-surface shadow-card overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wifi className="w-3.5 h-3.5 text-accent" />
              <h3 className="text-xs font-semibold text-fg">
                Wi-Fi Access Points ({filteredWifi.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={onExportWifiCsv}
              disabled={filteredWifi.length === 0}
              className="text-[11px] font-mono text-fg-muted hover:text-accent-fg disabled:opacity-40"
            >
              CSV ↓
            </button>
          </div>
          <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-2 text-[11px] text-fg-subtle uppercase tracking-wider border-b border-line">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleWifiSort('ssid')}>
                    SSID
                  </th>
                  <th className="px-3 py-2 whitespace-nowrap">BSSID</th>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleWifiSort('ch')}>
                    Ch / BW
                  </th>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleWifiSort('rssi')}>
                    RSSI
                  </th>
                  <th className="px-3 py-2 whitespace-nowrap">Auth</th>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleWifiSort('lastSeenMs')}>
                    Seen
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line font-mono">
                {filteredWifi.map((ap) => {
                  const selected = ap.bssid === selectedBssid;
                  const bwLabel =
                    ap.bw === 40 ? (ap.sec === 'above' ? 'HT40+' : 'HT40−') : 'HT20';
                  return (
                    <tr
                      key={ap.bssid}
                      onClick={() => setSelectedBssid(selected ? null : ap.bssid)}
                      className={cn(
                        'cursor-pointer transition-colors hover:bg-surface-hover',
                        selected && 'bg-accent-dim',
                        ap.stale && 'opacity-45',
                      )}
                    >
                      <td className="px-3 py-2 font-sans max-w-[160px] truncate">
                        {ap.ssid ? (
                          <span className="text-fg font-medium">{ap.ssid}</span>
                        ) : (
                          <span className="italic text-fg-subtle">‹hidden›</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-fg-muted">{ap.bssid}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="text-fg">Ch {ap.ch}</span>
                        <span
                          className={cn(
                            'ml-1.5 px-1.5 py-0.5 rounded text-[10px] border',
                            ap.bw === 40
                              ? 'bg-warn-dim text-warn-fg border-warn-border'
                              : 'bg-surface-2 text-fg-muted border-line',
                          )}
                        >
                          {bwLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="w-12 text-right text-fg">{ap.rssi} dBm</span>
                          <div className="w-10 h-1.5 rounded-full bg-surface-2 overflow-hidden shrink-0">
                            <div
                              className={cn('h-full rounded-full', rssiColorClass(ap.rssi))}
                              style={{ width: `${rssiPercent(ap.rssi)}%` }}
                            />
                          </div>
                          <MiniSparkline samples={ap.rssiHistory} />
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-fg-muted">{ap.auth}</td>
                      <td className="px-3 py-2 text-[11px] text-fg-subtle whitespace-nowrap">
                        {ap.stale ? 'stale' : formatAge(ap.lastSeenMs, nowMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BLE Advertisers Table */}
      {showBle && (
        <div className="rounded-xl border border-line bg-surface shadow-card overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bluetooth className="w-3.5 h-3.5 text-accent" />
              <h3 className="text-xs font-semibold text-fg">
                BLE Advertisers ({filteredBle.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={onExportBleCsv}
              disabled={filteredBle.length === 0}
              className="text-[11px] font-mono text-fg-muted hover:text-accent-fg disabled:opacity-40"
            >
              CSV ↓
            </button>
          </div>
          <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-2 text-[11px] text-fg-subtle uppercase tracking-wider border-b border-line">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleBleSort('name')}>
                    Name
                  </th>
                  <th className="px-3 py-2 whitespace-nowrap">MAC</th>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleBleSort('rssi')}>
                    RSSI
                  </th>
                  <th className="px-3 py-2 whitespace-nowrap">Tx Pwr</th>
                  <th className="px-3 py-2 whitespace-nowrap">Services</th>
                  <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => onToggleBleSort('packetCount')}>
                    Pkts / Seen
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line font-mono">
                {filteredBle.map((dev) => {
                  const selected = dev.mac === selectedBleMac;
                  return (
                    <tr
                      key={dev.mac}
                      onClick={() => setSelectedBleMac(selected ? null : dev.mac)}
                      className={cn(
                        'cursor-pointer transition-colors hover:bg-surface-hover',
                        selected && 'bg-accent-dim',
                        dev.stale && 'opacity-45',
                      )}
                    >
                      <td className="px-3 py-2 font-sans max-w-[140px] truncate">
                        {dev.name ? (
                          <span className="text-fg font-medium">{dev.name}</span>
                        ) : (
                          <span className="italic text-fg-subtle">‹unnamed›</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-fg-muted whitespace-nowrap">
                        <span>{dev.mac}</span>
                        {dev.addrType === 'random' && (
                          <span
                            className="ml-1.5 px-1 py-0.2 rounded text-[9px] bg-surface-2 text-fg-muted border border-line"
                            title="Random / possibly rotating private address (RPA)"
                          >
                            random
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="w-12 text-right text-fg">{dev.rssi} dBm</span>
                          <div className="w-8 h-1.5 rounded-full bg-surface-2 overflow-hidden shrink-0">
                            <div
                              className={cn('h-full rounded-full', rssiColorClass(dev.rssi))}
                              style={{ width: `${rssiPercent(dev.rssi)}%` }}
                            />
                          </div>
                          <MiniSparkline samples={dev.rssiHistory} />
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-fg-muted whitespace-nowrap">
                        {dev.txPwr === null ? '—' : `${dev.txPwr} dBm`}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1 max-w-[160px]">
                          {dev.svc.length === 0 ? (
                            <span className="text-fg-subtle">—</span>
                          ) : (
                            dev.svc.slice(0, 3).map((u) => (
                              <span
                                key={u}
                                title={u}
                                className="px-1.5 py-0.2 rounded bg-surface-2 border border-line text-[10px] text-accent-fg"
                              >
                                {u.length > 8 ? `${u.slice(0, 8)}…` : u}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-fg-subtle whitespace-nowrap">
                        {dev.packetCount} · {dev.stale ? 'stale' : formatAge(dev.lastSeenMs, nowMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
