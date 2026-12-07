import React, { useState } from 'react';
import { Power } from 'lucide-react';
import { cn } from '../../lib/utils';

interface ButtonControlProps {
  id: string;
  label: string;
  onSend: (payload: string) => void;
}

export const ButtonControl: React.FC<ButtonControlProps> = ({ id, label, onSend }) => {
  const [isOn, setIsOn] = useState(false);

  const toggle = () => {
    const newState = !isOn;
    setIsOn(newState);
    // Send newline-terminated JSON payload (\n = 0x0A) to hardware
    onSend(JSON.stringify({ [id]: newState ? 1 : 0 }) + '\n');
  };

  return (
    <div className="bg-surface border border-line rounded-2xl p-4 flex items-center justify-between shadow-card">
      <div className="flex flex-col">
        <span className="text-fg-muted text-xs font-semibold uppercase tracking-wider">{label}</span>
        <span className="text-fg-subtle font-mono text-xs">
          {id}: <span className={isOn ? 'text-ok-fg font-semibold' : 'text-fg-subtle'}>{isOn ? 'HIGH (1)' : 'LOW (0)'}</span>
        </span>
      </div>

      <button
        type="button"
        onClick={toggle}
        aria-pressed={isOn}
        className={cn(
          'relative inline-flex h-10 w-20 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
          isOn
            ? 'bg-ok-dim border border-ok-border'
            : 'bg-surface-2 border border-line'
        )}
      >
        <span
          className={cn(
            'inline-flex h-8 w-8 transform items-center justify-center rounded-full transition-transform duration-300',
            isOn ? 'translate-x-11 bg-ok text-on-accent' : 'translate-x-1 bg-fg-subtle text-surface'
          )}
        >
          <Power className="h-4 w-4" />
        </span>
      </button>
    </div>
  );
};
