import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { getSuggestedBaudCandidates } from '../../lib/autoSerial';

interface BaudSuggestionBannerProps {
  currentBaudRate: number;
  chipLabel?: string | null;
  onSelectBaud: (baud: number) => void;
  onDismiss: () => void;
}

export const BaudSuggestionBanner: React.FC<BaudSuggestionBannerProps> = ({
  currentBaudRate,
  chipLabel,
  onSelectBaud,
  onDismiss,
}) => {
  const suggestions = getSuggestedBaudCandidates(currentBaudRate).slice(0, 4);

  return (
    <div className="bg-amber-950/45 border-b border-amber-500/30 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100 z-20 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className="font-medium">
          Incoming stream looks garbled at <span className="font-mono text-amber-300">{currentBaudRate} bps</span>
          {chipLabel ? <span className="text-amber-200/75"> ({chipLabel})</span> : null}. Try another baud rate:
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {suggestions.map((baud) => (
          <button
            key={baud}
            type="button"
            onClick={() => onSelectBaud(baud)}
            className="px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 font-mono font-medium transition-colors"
            title={`Reconnect port at ${baud} bps (may reset MCU)`}
          >
            {baud}
          </button>
        ))}

        <button
          type="button"
          onClick={onDismiss}
          className="px-2 py-0.5 rounded text-amber-200/75 hover:text-amber-100 hover:bg-amber-500/10 transition-colors"
        >
          Ignore
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss baud suggestion"
          className="text-amber-300/70 hover:text-amber-100 p-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
