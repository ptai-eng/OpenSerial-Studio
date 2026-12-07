import React, { useRef, useEffect } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { TerminalLogEntry } from '../../components/widgets/TerminalLog';
import { useStudioStore } from '../../store/useStudioStore';
import { highlightMatches, formatLogTimestamp } from './logFilter';
import { formatConsoleAsciiText, toHexString } from '../../lib/parser';
import { cn } from '../../lib/utils';

interface LogListProps {
  items: TerminalLogEntry[];
  searchQuery: string;
  isRegex: boolean;
  isCaseSensitive: boolean;
  isHexView: boolean;
  showTimestamps: boolean;
  autoScroll: boolean;
  activeMatchVirtualIndex?: number;
}

export const LogList: React.FC<LogListProps> = ({
  items,
  searchQuery,
  isRegex,
  isCaseSensitive,
  isHexView,
  showTimestamps,
  autoScroll,
  activeMatchVirtualIndex,
}) => {
  const parentRef = useRef<HTMLDivElement | null>(null);
  const uiFontScale = useStudioStore((s) => s.uiFontScale);

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 26,
    overscan: 15,
  });

  // Re-measure dynamic row heights when UI text scale changes
  useEffect(() => {
    rowVirtualizer.measure();
  }, [uiFontScale, rowVirtualizer]);

  // Auto-scroll to bottom when new logs are added
  useEffect(() => {
    if (autoScroll && items.length > 0) {
      rowVirtualizer.scrollToIndex(items.length - 1, { align: 'end' });
    }
  }, [items.length, autoScroll, rowVirtualizer]);

  // Scroll to focused search match
  useEffect(() => {
    if (
      activeMatchVirtualIndex !== undefined &&
      activeMatchVirtualIndex >= 0 &&
      activeMatchVirtualIndex < items.length
    ) {
      rowVirtualizer.scrollToIndex(activeMatchVirtualIndex, { align: 'center' });
    }
  }, [activeMatchVirtualIndex, items.length, rowVirtualizer]);

  if (items.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center bg-inset text-fg-subtle font-mono text-xs select-none">
        No log entries to display
      </div>
    );
  }

  const virtualRows = rowVirtualizer.getVirtualItems();

  return (
    <div
      ref={parentRef}
      className="flex-1 h-full overflow-y-auto overflow-x-auto bg-inset font-mono text-xs leading-5 select-text"
    >
      <div
        className="w-full relative"
        style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
      >
        {virtualRows.map((virtualRow) => {
          const item = items[virtualRow.index];
          const isFocused = virtualRow.index === activeMatchVirtualIndex;

          const displayContent =
            isHexView && item.rawBytes
              ? toHexString(item.rawBytes)
              : formatConsoleAsciiText(item.text);

          const segments = searchQuery
            ? highlightMatches(displayContent, searchQuery, isRegex, isCaseSensitive)
            : [{ text: displayContent, isMatch: false }];

          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={rowVirtualizer.measureElement}
              className={cn(
                'absolute top-0 left-0 w-full flex items-baseline hover:bg-surface-hover/70 px-2 py-0.5 border-b border-line/40 transition-colors',
                isFocused && 'bg-accent-dim border-accent-border'
              )}
              style={{
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {/* Line Gutter */}
              <span className="w-12 shrink-0 text-right pr-3 text-[0.6875rem] text-fg-subtle select-none tabular-nums">
                {virtualRow.index + 1}
              </span>

              {/* Timestamp */}
              {showTimestamps && (
                <span className="shrink-0 text-[0.6875rem] text-fg-subtle pr-3 select-none tabular-nums">
                  {formatLogTimestamp(Date.now())}
                </span>
              )}

              {/* Tag / Origin Prefix */}
              <span className="shrink-0 pr-2 select-none">
                {item.isMcpTx ? (
                  <span className="px-1.5 py-0.2 rounded text-[0.625rem] font-semibold bg-chart-7/15 text-chart-7 border border-chart-7/35">
                    MCP TX
                  </span>
                ) : item.isTx ? (
                  <span className="text-accent-fg font-semibold text-[0.6875rem]">TX &gt;</span>
                ) : (
                  <span className="text-fg-subtle font-medium text-[0.6875rem]">RX &lt;</span>
                )}
              </span>

              {/* Message text with match highlights */}
              <span
                className={cn(
                  'flex-1 whitespace-pre-wrap break-all',
                  item.isTx ? 'text-accent-fg' : 'text-fg'
                )}
              >
                {segments.map((seg, idx) =>
                  seg.isMatch ? (
                    <mark
                      key={idx}
                      className={cn(
                        'bg-accent-dim text-accent-fg rounded px-0.5 font-bold',
                        isFocused && 'bg-accent-solid text-on-accent'
                      )}
                    >
                      {seg.text}
                    </mark>
                  ) : (
                    <React.Fragment key={idx}>{seg.text}</React.Fragment>
                  )
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
