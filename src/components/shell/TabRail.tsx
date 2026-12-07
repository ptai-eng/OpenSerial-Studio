import React from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  Radio,
  CircuitBoard,
  Camera,
  Terminal,
  SlidersHorizontal,
  PanelRightClose,
  PanelRight,
  RefreshCw,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { WORKSPACE_TAB_LABELS, WORKSPACE_TAB_ORDER, type WorkspaceTab } from '../../lib/workspace';
import { isTabSupportedByCaps, type StudioModeOverride } from '../../lib/studioSync';
import { cn } from '../../lib/utils';
import { Kbd } from '../ui/Kbd';

interface TabItem {
  id: WorkspaceTab;
  index: number;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TAB_ICONS: Record<WorkspaceTab, React.ComponentType<{ className?: string }>> = {
  telemetry: Activity,
  wireless: Radio,
  shield: CircuitBoard,
  framebuffer: Camera,
  console: Terminal,
  controls: SlidersHorizontal,
};

const TABS: TabItem[] = WORKSPACE_TAB_ORDER.map((id, idx) => ({
  id,
  index: idx + 1,
  label: WORKSPACE_TAB_LABELS[id],
  icon: TAB_ICONS[id],
}));

const NEXT_OVERRIDE: Record<StudioModeOverride, StudioModeOverride> = {
  auto: 'all',
  all: 'off',
  off: 'auto',
};

const OVERRIDE_LABEL: Record<StudioModeOverride, string> = {
  auto: 'Auto',
  all: 'All',
  off: 'Off',
};

interface TabRailProps {
  onProbeStudio?: () => void;
}

export const TabRail: React.FC<TabRailProps> = ({ onProbeStudio }) => {
  const activeTab = useStudioStore((s) => s.activeTab);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const unreadLogsCount = useStudioStore((s) => s.unreadLogsCount);
  const hasNewPixels = useStudioStore((s) => s.hasNewPixels);
  const hasNewRf = useStudioStore((s) => s.hasNewRf);
  const hasNewShield = useStudioStore((s) => s.hasNewShield);
  const inspectorOpen = useStudioStore((s) => s.inspectorOpen);
  const toggleInspector = useStudioStore((s) => s.toggleInspector);
  const status = useStudioStore((s) => s.status);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const studioModeOverride = useStudioStore((s) => s.studioModeOverride);
  const setStudioModeOverride = useStudioStore((s) => s.setStudioModeOverride);

  return (
    <div className="h-11 border-b border-line bg-bg px-4 flex items-center justify-between select-none overflow-x-auto scrollbar-none shrink-0">
      <div role="tablist" aria-label="Workspace Tabs" className="flex items-center gap-1 h-full min-w-max">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;
          const supportInfo = studioDevice ? isTabSupportedByCaps(tab.id, studioDevice.caps) : null;
          const isUnsupported = Boolean(supportInfo && !supportInfo.supported);

          return (
            <button
              key={tab.id}
              data-tab={tab.id}
              role="tab"
              aria-selected={isActive}
              type="button"
              title={
                isUnsupported && supportInfo?.reason
                  ? `${tab.index} · ${tab.label} — ${supportInfo.reason}`
                  : `${tab.index} · ${tab.label}`
              }
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'relative h-full flex items-center gap-2 px-2.5 lg:px-3 text-xs font-medium transition-colors cursor-pointer rounded-t-md',
                isActive
                  ? 'text-fg font-semibold'
                  : isUnsupported
                    ? 'text-fg-subtle hover:text-fg-muted hover:bg-surface-hover/50'
                    : 'text-fg-muted hover:text-fg hover:bg-surface-hover/60',
              )}
            >
              <span className="relative z-10 flex items-center gap-1.5 lg:gap-2 min-w-0">
                <span className="font-mono text-[0.6875rem] text-fg-subtle">{tab.index}</span>
                <Icon
                  className={cn('w-3.5 h-3.5 shrink-0', isActive ? 'text-accent' : 'text-fg-subtle')}
                />
                <span className="max-w-[7.25rem] lg:max-w-none truncate">{tab.label}</span>

                {/* Badges */}
                {tab.id === 'console' && unreadLogsCount > 0 && !isActive && (
                  <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[0.625rem] leading-none font-mono font-bold bg-accent-dim text-accent-fg border border-accent-border">
                    {unreadLogsCount > 999 ? '999+' : unreadLogsCount}
                  </span>
                )}

                {tab.id === 'framebuffer' && hasNewPixels && !isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
                )}

                {tab.id === 'wireless' && hasNewRf && !isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
                )}

                {tab.id === 'shield' && hasNewShield && !isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
                )}
              </span>

              {isActive && (
                <motion.div
                  layoutId="activeTabIndicator"
                  className="absolute bottom-0 inset-x-1.5 h-0.5 rounded-full bg-accent"
                  transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 pl-4 shrink-0">
        {status === 'connected' && studioDevice && (
          <button
            type="button"
            data-testid="studio-autosync-pill"
            onClick={() => setStudioModeOverride(NEXT_OVERRIDE[studioModeOverride])}
            title={`All-in-One Auto-Sync (${studioDevice.board}, MCU mode: ${studioDevice.mode}). Click to cycle Auto -> All -> Off.`}
            className={cn(
              'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono border transition-colors whitespace-nowrap cursor-pointer',
              studioModeOverride === 'auto'
                ? 'bg-accent-dim text-accent-fg border-accent-border hover:bg-accent/20'
                : studioModeOverride === 'all'
                  ? 'bg-warn-dim text-warn-fg border-warn-border hover:bg-warn/20'
                  : 'bg-surface text-fg-muted border-line hover:text-fg hover:bg-surface-hover',
            )}
          >
            <span
              className={cn(
                'w-1.5 h-1.5 rounded-full shrink-0',
                studioModeOverride === 'auto'
                  ? 'bg-accent'
                  : studioModeOverride === 'all'
                    ? 'bg-warn'
                    : 'bg-fg-subtle',
              )}
            />
            <span className="max-w-[8rem] truncate">{studioDevice.board}</span>
            <span className="text-fg-subtle">·</span>
            <span>{OVERRIDE_LABEL[studioModeOverride]}</span>
          </button>
        )}

        {status === 'connected' && !studioDevice && onProbeStudio && (
          <button
            type="button"
            data-testid="studio-probe-btn"
            onClick={onProbeStudio}
            title="Send one studio_hello probe to check if connected firmware supports All-in-One Auto-Sync"
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-fg-muted hover:text-fg bg-surface hover:bg-surface-hover border border-line transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3 h-3 text-accent" aria-hidden="true" />
            <span className="hidden md:inline">Sync</span>
          </button>
        )}

        {activeTab !== 'controls' && (
          <button
            type="button"
            onClick={toggleInspector}
            className={cn(
              'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors border cursor-pointer',
              inspectorOpen
                ? 'bg-surface-2 text-fg border-line-strong'
                : 'bg-transparent text-fg-muted hover:text-fg border-transparent hover:border-line hover:bg-surface-hover',
            )}
            title="Toggle Contextual Inspector (Hotkey: ])"
          >
            {inspectorOpen ? (
              <PanelRightClose className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            ) : (
              <PanelRight className="w-3.5 h-3.5 text-fg-subtle" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Inspector</span>
            <Kbd keys="]" className="hidden sm:inline-flex" />
          </button>
        )}
      </div>
    </div>
  );
};
