import React from 'react';
import { Hash } from 'lucide-react';
import { parseSeg7Cells } from '../../../lib/virtualShield';
import { cn } from '../../../lib/utils';

interface SevenSegmentDisplayProps {
  value: string;
  digits: 4 | 8;
  onDigitsChange: (digits: 4 | 8) => void;
}

/**
 * Segment bitmask: a=bit0, b=bit1, c=bit2, d=bit3, e=bit4, f=bit5, g=bit6.
 */
const SEG_A = 1 << 0;
const SEG_B = 1 << 1;
const SEG_C = 1 << 2;
const SEG_D = 1 << 3;
const SEG_E = 1 << 4;
const SEG_F = 1 << 5;
const SEG_G = 1 << 6;

const SEG7_GLYPHS: Record<string, number> = {
  '0': SEG_A | SEG_B | SEG_C | SEG_D | SEG_E | SEG_F,
  '1': SEG_B | SEG_C,
  '2': SEG_A | SEG_B | SEG_D | SEG_E | SEG_G,
  '3': SEG_A | SEG_B | SEG_C | SEG_D | SEG_G,
  '4': SEG_B | SEG_C | SEG_F | SEG_G,
  '5': SEG_A | SEG_C | SEG_D | SEG_F | SEG_G,
  '6': SEG_A | SEG_C | SEG_D | SEG_E | SEG_F | SEG_G,
  '7': SEG_A | SEG_B | SEG_C,
  '8': SEG_A | SEG_B | SEG_C | SEG_D | SEG_E | SEG_F | SEG_G,
  '9': SEG_A | SEG_B | SEG_C | SEG_D | SEG_F | SEG_G,
  A: SEG_A | SEG_B | SEG_C | SEG_E | SEG_F | SEG_G,
  b: SEG_C | SEG_D | SEG_E | SEG_F | SEG_G,
  B: SEG_C | SEG_D | SEG_E | SEG_F | SEG_G,
  C: SEG_A | SEG_D | SEG_E | SEG_F,
  c: SEG_D | SEG_E | SEG_G,
  d: SEG_B | SEG_C | SEG_D | SEG_E | SEG_G,
  D: SEG_B | SEG_C | SEG_D | SEG_E | SEG_G,
  E: SEG_A | SEG_D | SEG_E | SEG_F | SEG_G,
  e: SEG_A | SEG_D | SEG_E | SEG_F | SEG_G,
  F: SEG_A | SEG_E | SEG_F | SEG_G,
  f: SEG_A | SEG_E | SEG_F | SEG_G,
  G: SEG_A | SEG_C | SEG_D | SEG_E | SEG_F,
  g: SEG_A | SEG_B | SEG_C | SEG_D | SEG_F | SEG_G,
  H: SEG_B | SEG_C | SEG_E | SEG_F | SEG_G,
  h: SEG_C | SEG_E | SEG_F | SEG_G,
  I: SEG_E | SEG_F,
  i: SEG_E,
  J: SEG_B | SEG_C | SEG_D | SEG_E,
  j: SEG_B | SEG_C | SEG_D,
  L: SEG_D | SEG_E | SEG_F,
  l: SEG_E | SEG_F,
  n: SEG_C | SEG_E | SEG_G,
  N: SEG_A | SEG_B | SEG_C | SEG_E | SEG_F,
  O: SEG_A | SEG_B | SEG_C | SEG_D | SEG_E | SEG_F,
  o: SEG_C | SEG_D | SEG_E | SEG_G,
  P: SEG_A | SEG_B | SEG_E | SEG_F | SEG_G,
  p: SEG_A | SEG_B | SEG_E | SEG_F | SEG_G,
  q: SEG_A | SEG_B | SEG_C | SEG_F | SEG_G,
  Q: SEG_A | SEG_B | SEG_C | SEG_F | SEG_G,
  r: SEG_E | SEG_G,
  R: SEG_A | SEG_B | SEG_E | SEG_F,
  S: SEG_A | SEG_C | SEG_D | SEG_F | SEG_G,
  s: SEG_A | SEG_C | SEG_D | SEG_F | SEG_G,
  t: SEG_D | SEG_E | SEG_F | SEG_G,
  T: SEG_D | SEG_E | SEG_F | SEG_G,
  U: SEG_B | SEG_C | SEG_D | SEG_E | SEG_F,
  u: SEG_C | SEG_D | SEG_E,
  y: SEG_B | SEG_C | SEG_D | SEG_F | SEG_G,
  Y: SEG_B | SEG_C | SEG_D | SEG_F | SEG_G,
  '-': SEG_G,
  _: SEG_D,
  ' ': 0,
};

function getSegmentMask(ch: string): number {
  return SEG7_GLYPHS[ch] ?? SEG7_GLYPHS[ch.toUpperCase()] ?? 0;
}

const SEGMENT_POLYGONS: ReadonlyArray<{ bit: number; points: string }> = [
  { bit: SEG_A, points: '8,4 28,4 25,8 11,8' },
  { bit: SEG_B, points: '29,5 32,8 30,24 27,26 25,23 26,9' },
  { bit: SEG_C, points: '27,29 29,31 27,48 24,51 22,47 24,32' },
  { bit: SEG_D, points: '5,52 23,52 20,48 8,48' },
  { bit: SEG_E, points: '4,29 7,32 5,47 2,50 1,47 3,31' },
  { bit: SEG_F, points: '6,5 10,9 8,23 5,26 3,24 5,8' },
  { bit: SEG_G, points: '7,27 10,25 24,25 26,27 23,30 9,30' },
];

export const SevenSegmentDisplay: React.FC<SevenSegmentDisplayProps> = ({
  value,
  digits,
  onDigitsChange,
}) => {
  const cells = parseSeg7Cells(value, digits);

  return (
    <section
      aria-label={`7-segment display showing ${value || 'blank'}`}
      className="rounded-2xl border border-line bg-surface p-4 flex flex-col gap-3 shadow-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Hash className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-fg truncate">
            7-Segment ({digits}D)
          </h3>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="px-2 py-0.5 rounded bg-inset border border-line text-[11px] font-mono text-fg whitespace-nowrap">
            {value || '----'}
          </span>
          <div
            role="group"
            aria-label="7-segment digit count"
            className="inline-flex rounded-lg border border-line bg-inset p-0.5"
          >
            {([4, 8] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onDigitsChange(option)}
                className={cn(
                  'px-2 py-0.5 rounded-md text-[11px] font-mono border transition-colors',
                  digits === option
                    ? 'bg-accent-dim text-accent-fg border-accent-border font-medium'
                    : 'text-fg-muted hover:text-fg border-transparent',
                )}
              >
                {option}D
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Physical recessed optical 7-segment LED viewport */}
      <div
        className={
          'rounded-xl border border-line-strong bg-[#0a0c10] px-3 py-3 flex items-center justify-center gap-1.5 overflow-x-auto shadow-inner' // theme-exempt: hardware
        }
      >
        {cells.map((cell, idx) => {
          const mask = getSegmentMask(cell.char);
          return (
            <div key={idx} className="inline-flex items-center gap-1 shrink-0">
              <svg
                width={digits === 8 ? 30 : 38}
                height={digits === 8 ? 48 : 60}
                viewBox="0 0 38 56"
                aria-hidden="true"
                className="shrink-0"
              >
                {SEGMENT_POLYGONS.map((seg) => {
                  const isLit = (mask & seg.bit) !== 0;
                  return (
                    <polygon
                      key={seg.bit}
                      points={seg.points}
                      fill={isLit ? '#22d3ee' : 'rgba(255,255,255,0.12)'} // theme-exempt: hardware
                    />
                  );
                })}
                <circle
                  cx="33.5"
                  cy="50.5"
                  r="2.4"
                  fill={cell.dp ? '#22d3ee' : 'rgba(255,255,255,0.12)'} // theme-exempt: hardware
                />
              </svg>
              {cell.colon && (
                <svg width="8" height={digits === 8 ? 44 : 54} viewBox="0 0 8 56" aria-hidden="true">
                  <circle cx="4" cy="18" r="2.2" fill="#22d3ee" />
                  <circle cx="4" cy="38" r="2.2" fill="#22d3ee" />
                </svg>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
