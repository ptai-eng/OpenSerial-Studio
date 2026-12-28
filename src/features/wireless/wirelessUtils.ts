/**
 * Pure formatting and Blob download utilities shared across Wireless & RF views.
 * All CSV serialization must still pass through escapeRfCsvCell in src/lib/rf.ts
 * and src/lib/rfBench.ts before calling downloadCsvFile.
 */

export function downloadCsvFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} kB`;
  return `${bytes} B`;
}

export function formatAge(lastSeenMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - lastSeenMs) / 1000));
  if (sec < 1) return 'now';
  if (sec < 60) return `${sec}s ago`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export function rssiPercent(rssi: number): number {
  return Math.max(0, Math.min(100, Math.round(((rssi + 100) / 70) * 100)));
}
