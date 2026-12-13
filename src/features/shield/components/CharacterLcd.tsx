import React, { useEffect, useState } from 'react';
import { Check, Copy, Monitor } from 'lucide-react';
import { getLcdDimensions, type LcdSize, type LcdTheme } from '../../../lib/virtualShield';
import { cn } from '../../../lib/utils';

interface CharacterLcdProps {
  rows: readonly string[];
  size: LcdSize;
  theme: LcdTheme;
  backlight: boolean;
  cursorRow: number;
  cursorCol: number;
  cursorVisible: boolean;
  blink: boolean;
  onSizeChange: (size: LcdSize) => void;
  onThemeChange: (theme: LcdTheme) => void;
}

const THEME_STYLES: Record<
  LcdTheme,
  {
    screenOn: string;
    screenOff: string;
    textOn: string;
    textOff: string;
    cellOn: string;
    cellOff: string;
    cursorClass: string;
    label: string;
  }
> = {
  green: {
    screenOn: 'bg-lcd-green-on',
    screenOff: 'bg-lcd-green-off',
    textOn: 'text-lcd-green-fg',
    textOff: 'text-lcd-green-fg-off',
    cellOn: 'bg-lcd-green-cell',
    cellOff: 'bg-lcd-green-cell-off',
    cursorClass: 'border-b-2 border-lcd-green-fg bg-lcd-green-fg/15',
    label: 'Green',
  },
  blue: {
    screenOn: 'bg-lcd-blue-on',
    screenOff: 'bg-lcd-blue-off',
    textOn: 'text-lcd-blue-fg',
    textOff: 'text-lcd-blue-fg-off',
    cellOn: 'bg-lcd-blue-cell',
    cellOff: 'bg-lcd-blue-cell-off',
    cursorClass: 'border-b-2 border-lcd-blue-fg bg-lcd-blue-fg/20',
    label: 'Blue',
  },
  oled: {
    screenOn: 'bg-lcd-oled-on',
    screenOff: 'bg-lcd-oled-off',
    textOn: 'text-lcd-oled-fg',
    textOff: 'text-lcd-oled-fg-off',
    cellOn: 'bg-lcd-oled-cell',
    cellOff: 'bg-lcd-oled-cell-off',
    cursorClass: 'border-b-2 border-lcd-oled-fg bg-lcd-oled-fg/20',
    label: 'OLED',
  },
};

export const CharacterLcd: React.FC<CharacterLcdProps> = ({
  rows,
  size,
  theme,
  backlight,
  cursorRow,
  cursorCol,
  cursorVisible,
  blink,
  onSizeChange,
  onThemeChange,
}) => {
  const [copied, setCopied] = useState(false);
  const { cols, rows: rowCount } = getLcdDimensions(size);
  const palette = THEME_STYLES[theme];

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    const text = Array.from({ length: rowCount }, (_, r) => (rows[r] ?? '').trimEnd()).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard API unavailable in restricted context
    }
  };

  return (
    <section
      aria-label="Character LCD display"
      className="rounded-2xl border border-line bg-surface p-4 flex flex-col gap-3 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Monitor className="w-4 h-4 text-accent" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-fg">
            Character LCD ({size})
          </h3>
          <span
            className={cn(
              'px-1.5 py-0.5 rounded text-[10px] font-mono border',
              backlight
                ? 'border-accent-border bg-accent-dim text-accent-fg'
                : 'border-line bg-inset text-fg-subtle',
            )}
          >
            {backlight ? 'BL ON' : 'BL OFF'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="LCD geometry"
            className="inline-flex rounded-lg border border-line bg-inset p-0.5"
          >
            {(['16x2', '20x4'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onSizeChange(option)}
                className={cn(
                  'px-2 py-0.5 rounded-md text-[11px] font-mono border transition-colors',
                  size === option
                    ? 'bg-accent-dim text-accent-fg border-accent-border font-medium'
                    : 'text-fg-muted hover:text-fg border-transparent',
                )}
              >
                {option}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="LCD color theme"
            className="inline-flex rounded-lg border border-line bg-inset p-0.5"
          >
            {(['green', 'blue', 'oled'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onThemeChange(option)}
                className={cn(
                  'px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors',
                  theme === option
                    ? 'bg-accent-dim text-accent-fg border-accent-border'
                    : 'text-fg-muted hover:text-fg border-transparent',
                )}
              >
                {THEME_STYLES[option].label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-line bg-surface-2 text-[11px] text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors"
            title="Copy LCD text to clipboard"
            aria-label="Copy LCD text"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-ok" aria-hidden="true" />
                <span className="text-ok-fg">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Recessed module frame + adaptive LCD/OLED glass viewport */}
      <div className="rounded-xl border border-line bg-inset p-2">
        <div
          className={cn(
            'rounded-lg border border-line-strong/60 px-2.5 py-2.5 shadow-lcd-glass transition-colors duration-150 overflow-x-auto',
            backlight ? palette.screenOn : palette.screenOff,
          )}
        >
          <div className="inline-flex flex-col gap-1 min-w-full">
            {Array.from({ length: rowCount }, (_, rIdx) => {
              const line = (rows[rIdx] ?? '').padEnd(cols, ' ').slice(0, cols);
              return (
                <div
                  key={rIdx}
                  className="grid gap-[2px]"
                  style={{
                    gridTemplateColumns: `repeat(${cols}, minmax(0.95rem, 1fr))`,
                  }}
                >
                  {Array.from({ length: cols }, (__, cIdx) => {
                    const ch = line[cIdx] ?? ' ';
                    const isCursor =
                      (cursorVisible || blink) && cursorRow === rIdx && cursorCol === cIdx;
                    return (
                      <span
                        key={cIdx}
                        className={cn(
                          'inline-flex items-center justify-center h-6 rounded-[2px] font-mono font-semibold text-sm leading-none select-text',
                          backlight ? palette.textOn : palette.textOff,
                          backlight ? palette.cellOn : palette.cellOff,
                          isCursor && palette.cursorClass,
                          isCursor && blink && 'motion-safe:animate-pulse',
                        )}
                      >
                        {ch === ' ' ? '\u00A0' : ch}
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-fg-subtle">
        <span>
          Cursor ({cursorRow}, {cursorCol})
        </span>
        <span>
          {cursorVisible ? 'Cursor ON' : 'Cursor OFF'} · {blink ? 'Blink ON' : 'Blink OFF'}
        </span>
      </div>
    </section>
  );
};
