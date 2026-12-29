import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Activity, RotateCcw, LayoutGrid, Columns2, Square, Zap, Loader2 } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { TextWidget } from '../../components/widgets/TextWidget';
import { EmptyState } from '../../components/shell/EmptyState';
import { LazyChunkErrorBoundary } from '../../components/ui/LazyChunkErrorBoundary';
import { cn } from '../../lib/utils';

const loadChartWidget = () => import('../../components/widgets/ChartWidget');
const LazyChartWidget = lazy(() => loadChartWidget().then((m) => ({ default: m.ChartWidget })));

interface TelemetryTabProps {
  isActive: boolean;
  onClearDashboard: () => void;
  onOpenCodeGen: () => void;
  canAutoScanBaud?: boolean;
  isScanningBaud?: boolean;
  onAutoScanBaud?: () => void;
}

export const TelemetryTab: React.FC<TelemetryTabProps> = ({
  isActive,
  onClearDashboard,
  onOpenCodeGen,
  canAutoScanBaud = false,
  isScanningBaud = false,
  onAutoScanBaud,
}) => {
  const widgets = useStudioStore((s) => s.widgets);
  const widgetPrefs = useStudioStore((s) => s.widgetPrefs);
  const setWidgetPref = useStudioStore((s) => s.setWidgetPref);
  const bufferSize = useStudioStore((s) => s.bufferSize);
  const bufferMode = useStudioStore((s) => s.bufferMode);
  const baudRate = useStudioStore((s) => s.baudRate);
  const activeProtocol = useStudioStore((s) => s.activeProtocol);
  const status = useStudioStore((s) => s.status);

  const [columns, setColumns] = useState<1 | 2 | 3>(2);

  useEffect(() => {
    if (status === 'connecting' || status === 'connected') {
      void loadChartWidget();
    }
  }, [status]);

  const widgetList = Array.from(widgets.values());

  return (
    <div className="flex flex-col h-full overflow-y-auto p-4 space-y-4">
      {/* Telemetry Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-line">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-fg-muted">
            Telemetry Channels
          </span>
          {activeProtocol && (
            <span className="px-2 py-0.5 rounded text-[0.6875rem] font-mono font-semibold uppercase bg-accent-dim text-accent-fg border border-accent-border">
              {activeProtocol}
            </span>
          )}
          <span
            className="px-2 py-0.5 rounded text-[0.6875rem] font-mono text-fg-muted bg-surface-2 border border-line"
            title={
              bufferMode === 'auto'
                ? 'Auto FFT Window Size (adjusts automatically from measured sample rate Fs)'
                : 'Manual FFT Window Size'
            }
          >
            {bufferMode === 'auto' ? `Auto · N = ${bufferSize}` : `N = ${bufferSize}`}
          </span>
          <span className="px-2 py-0.5 rounded text-[0.6875rem] font-mono text-fg-subtle bg-surface-2 border border-line">
            {baudRate} bps
          </span>
          {canAutoScanBaud && onAutoScanBaud && (
            <button
              type="button"
              disabled={isScanningBaud}
              onClick={onAutoScanBaud}
              title="Automatically probe standard baud rates on the connected USB port"
              className="flex items-center gap-1 px-2 py-0.5 rounded text-[0.6875rem] font-mono font-medium bg-accent-dim hover:bg-accent/20 disabled:opacity-60 text-accent-fg border border-accent-border transition-colors"
            >
              {isScanningBaud ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Zap className="w-3 h-3" />
              )}
              <span>{isScanningBaud ? 'Scanning...' : 'Auto-Scan'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Column Layout Selector */}
          <div className="flex items-center bg-surface border border-line rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setColumns(1)}
              className={cn(
                'p-1 rounded text-xs transition-colors',
                columns === 1 ? 'bg-surface-hover text-fg' : 'text-fg-subtle hover:text-fg'
              )}
              title="Single Column View"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setColumns(2)}
              className={cn(
                'p-1 rounded text-xs transition-colors',
                columns === 2 ? 'bg-surface-hover text-fg' : 'text-fg-subtle hover:text-fg'
              )}
              title="Two Columns View"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setColumns(3)}
              className={cn(
                'p-1 rounded text-xs transition-colors',
                columns === 3 ? 'bg-surface-hover text-fg' : 'text-fg-subtle hover:text-fg'
              )}
              title="Three Columns View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>

          {widgetList.length > 0 && (
            <button
              type="button"
              onClick={onClearDashboard}
              title="Clear captured waveforms"
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono text-fg-muted hover:text-fg bg-surface hover:bg-surface-hover border border-line rounded-lg transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {widgetList.length === 0 ? (
        <EmptyState
          icon={Activity}
          badge="Telemetry Stream"
          title="No Telemetry Frames Received"
          description="Connect your MCU via USB (Web Serial) or Bridge and transmit JSON, Arduino Serial Plotter, or raw CSV packets."
          code={`// 1. JSON Telemetry\n{"Signal_V": 3.14, "Vibration_g": 0.85}\n\n// 2. Arduino Serial Plotter\nTemp:24.5,Humid:60.2,Vbat:3.8\n\n// 3. Raw CSV Stream\n12.4,55.1,1024`}
          actions={[{ label: 'Open Firmware Code Generator', onClick: onOpenCodeGen, variant: 'primary' }]}
          hint={{ kbd: 'Ctrl K', text: 'to open Command Palette' }}
        />
      ) : (
        <div
          className={cn(
            'grid gap-4',
            columns === 1 && 'grid-cols-1',
            columns === 2 && 'grid-cols-1 lg:grid-cols-2',
            columns === 3 && 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          )}
        >
          {widgetList.map((widget) => {
            if (widget.type === 'chart') {
              const savedPref = Object.prototype.hasOwnProperty.call(widgetPrefs, widget.id)
                ? widgetPrefs[widget.id]
                : undefined;
              const fallbackType =
                widget.displayType && widget.displayType !== 'text'
                  ? widget.displayType
                  : undefined;
              const currentDisplayType = savedPref || fallbackType || 'line';
              return (
                <LazyChunkErrorBoundary key={widget.id} label="Chart Widget">
                  <Suspense
                    fallback={
                      <div
                        className={cn(
                          'rounded-xl border border-line bg-surface shadow-card animate-pulse',
                          currentDisplayType === 'fft' ? 'min-h-[330px]' : 'h-76',
                        )}
                      />
                    }
                  >
                    <LazyChartWidget
                      isActive={isActive}
                      label={widget.label}
                      value={widget.value as number}
                      unit={widget.unit}
                      history={widget.history}
                      displayType={currentDisplayType}
                      onChangeType={(type) => setWidgetPref(widget.id, type)}
                    />
                  </Suspense>
                </LazyChunkErrorBoundary>
              );
            }
            return <TextWidget key={widget.id} label={widget.label} value={widget.value} />;
          })}
        </div>
      )}
    </div>
  );
};
