import React, { useEffect, useState } from 'react';
import { X, Code2, Copy, Check, Download, Zap } from 'lucide-react';
import {
  generateArduinoCode,
  generateArduinoPlotterCode,
  generateSTM32Code,
  generateMicroPythonCode,
  generateEsp32WirelessRfCode,
  generateVirtualShieldArduinoCode,
  generateVirtualShieldMicroPythonCode,
  generateVirtualShieldSTM32Code,
  generateEsp32AllInOneCode,
  generateEsp8266AllInOneCode,
  generateArduinoAvrAllInOneCode,
  generateStm32AllInOneCode,
  generateMicroPythonAllInOneCode,
  type ControlSpec,
  type CodegenPlatform,
} from '../../lib/codegen';
import { copyTextToClipboard } from '../../lib/clipboard';
import { useVirtualShieldStore } from '../../store/virtualShieldStore';
import type { FlashSourceTab } from '../../features/flasher/WebFlasherModal';

interface CodeGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  widgetKeys: string[];
  controls: ControlSpec[];
  initialPlatform?: CodegenPlatform;
  onOpenWebFlasher?: (tab?: FlashSourceTab) => void;
}

const PLATFORM_TABS: Array<{ id: CodegenPlatform; label: string; ext: string; subtitle: string; filenamePrefix?: string }> = [
  {
    id: 'esp32_all',
    label: 'All-in-One: ESP32-Family',
    ext: 'ino',
    subtitle: 'Unified ESP32 / S3 / C3 / C6 / S2 / H2 — Auto-Sync Tab (Telemetry + RF + Shield + Framebuffer)',
    filenamePrefix: 'openserial_esp32_all_in_one',
  },
  {
    id: 'esp8266_all',
    label: 'All-in-One: ESP8266',
    ext: 'ino',
    subtitle: 'NodeMCU / D1 Mini — Auto-Sync Tab (Telemetry + 2.4 GHz Wi-Fi Scan + Shield + Framebuffer)',
    filenamePrefix: 'openserial_esp8266_all_in_one',
  },
  {
    id: 'avr_all',
    label: 'All-in-One: Arduino AVR',
    ext: 'ino',
    subtitle: 'Uno / Nano / Mega — Zero-Heap Static Buffers (Telemetry + Shield + Framebuffer)',
    filenamePrefix: 'openserial_avr_all_in_one',
  },
  {
    id: 'stm32_all',
    label: 'All-in-One: STM32 HAL',
    ext: 'c',
    subtitle: 'HAL_UARTEx_ReceiveToIdle_DMA + Zero malloc (Telemetry + Shield + Framebuffer)',
    filenamePrefix: 'openserial_stm32_all_in_one',
  },
  {
    id: 'micropython_all',
    label: 'All-in-One: MicroPython',
    ext: 'py',
    subtitle: 'RP2040 Pico / Pico W / ESP32 — Non-blocking select.poll() + Auto WLAN capability detection',
    filenamePrefix: 'openserial_micropython_all_in_one',
  },
  {
    id: 'arduino',
    label: 'Arduino / ESP32 (JSON)',
    ext: 'ino',
    subtitle: 'ArduinoJson v7 + Static Buffer (Zero Heap Fragmentation)',
  },
  {
    id: 'plotter',
    label: 'Arduino Zero-Lib (Plotter)',
    ext: 'ino',
    subtitle: 'Lightweight Key:Value Stream — No external libraries needed',
  },
  {
    id: 'stm32',
    label: 'STM32 (HAL + DMA)',
    ext: 'c',
    subtitle: 'STM32CubeIDE HAL_UARTEx_ReceiveToIdle_DMA + snprintf',
  },
  {
    id: 'micropython',
    label: 'MicroPython (Pico / ESP32)',
    ext: 'py',
    subtitle: 'RP2040 / ESP32 non-blocking select.poll() + duty_u16 PWM',
  },
  {
    id: 'esp32_rf',
    label: 'ESP32-S3 Wireless & RF',
    ext: 'ino',
    subtitle: 'Unified Scanner + BLE NUS GATT + Wi-Fi iperf-mini (Huge APP partition)',
  },
  {
    id: 'shield_stm32',
    label: 'Shield: STM32 HAL (C)',
    ext: 'c',
    subtitle: 'Virtual Shield HAL Shim — Static buffers + strstr/strtol/strtof (Zero heap, Zero scanf float)',
    filenamePrefix: 'openserial_shield_hal',
  },
  {
    id: 'shield_arduino',
    label: 'Shield: Arduino / ESP32',
    ext: 'ino',
    subtitle: 'Virtual Shield HAL Shim — Zero heap Strings, handles vs_in buttons & sensors at 115200 bps',
    filenamePrefix: 'openserial_shield_hal',
  },
  {
    id: 'shield_micropython',
    label: 'Shield: MicroPython',
    ext: 'py',
    subtitle: 'Virtual Shield HAL Shim — Non-blocking select.poll() + json loop for Pico / ESP32',
    filenamePrefix: 'openserial_shield_hal',
  },
];

export const CodeGeneratorModal: React.FC<CodeGeneratorModalProps> = ({
  isOpen,
  onClose,
  widgetKeys,
  controls,
  initialPlatform,
  onOpenWebFlasher,
}) => {
  const [activeTab, setActiveTab] = useState<CodegenPlatform>(initialPlatform ?? 'esp32_all');
  const [copied, setCopied] = useState(false);
  const shieldLayout = useVirtualShieldStore((s) => s.layout);

  useEffect(() => {
    if (isOpen && initialPlatform) {
      setActiveTab(initialPlatform);
    }
  }, [isOpen, initialPlatform]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const code =
    activeTab === 'esp32_all'
      ? generateEsp32AllInOneCode()
      : activeTab === 'esp8266_all'
        ? generateEsp8266AllInOneCode()
        : activeTab === 'avr_all'
          ? generateArduinoAvrAllInOneCode()
          : activeTab === 'stm32_all'
            ? generateStm32AllInOneCode()
            : activeTab === 'micropython_all'
              ? generateMicroPythonAllInOneCode()
              : activeTab === 'arduino'
                ? generateArduinoCode(widgetKeys, controls)
                : activeTab === 'plotter'
                  ? generateArduinoPlotterCode(widgetKeys, controls)
                  : activeTab === 'stm32'
                    ? generateSTM32Code(widgetKeys, controls)
                    : activeTab === 'micropython'
                      ? generateMicroPythonCode(widgetKeys, controls)
                      : activeTab === 'esp32_rf'
                        ? generateEsp32WirelessRfCode()
                        : activeTab === 'shield_stm32'
                          ? generateVirtualShieldSTM32Code(shieldLayout)
                          : activeTab === 'shield_arduino'
                            ? generateVirtualShieldArduinoCode(shieldLayout)
                            : activeTab === 'shield_micropython'
                              ? generateVirtualShieldMicroPythonCode(shieldLayout)
                              : '';

  const currentPlatform = PLATFORM_TABS.find((t) => t.id === activeTab)!;

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentPlatform.filenamePrefix ?? 'openserial_firmware'}.${currentPlatform.ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-bg/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Auto Firmware Code Generator"
        className="bg-surface border border-line rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-pop overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-line bg-surface-2/60">
          <div className="flex items-center gap-2.5">
            <Code2 className="w-5 h-5 text-accent" />
            <div>
              <h2 className="text-lg font-bold text-fg">
                Auto Firmware Code Generator
              </h2>
              <p className="text-xs text-fg-muted">{currentPlatform.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="text-fg-subtle hover:text-fg transition-colors p-1 rounded-md hover:bg-surface-hover"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap border-b border-line bg-surface-2/30">
          {PLATFORM_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 inline-flex items-center gap-1.5 ${
                activeTab === tab.id
                  ? 'border-accent text-accent-fg bg-accent-dim'
                  : 'border-transparent text-fg-muted hover:text-fg hover:bg-surface-hover'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-auto p-6 relative group bg-inset">
          {(activeTab === 'esp32_all' || activeTab === 'esp8266_all' || activeTab === 'esp32_rf' || activeTab === 'shield_arduino') && onOpenWebFlasher && (
            <div
              data-testid="codegen-flasher-banner"
              className="mb-4 rounded-xl border border-accent-border bg-accent-dim px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="text-fg">
                Skip Arduino IDE? Flash compiled ESP32 / ESP8266 binaries &amp; configure NVS Wi-Fi directly in Chrome/Edge.
              </span>
              <button
                type="button"
                onClick={() => onOpenWebFlasher('prebuilt')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-solid text-on-accent hover:opacity-90 px-3 py-1.5 text-xs font-semibold transition-opacity"
              >
                <Zap className="w-3.5 h-3.5" />
                Open Web Flasher
              </button>
            </div>
          )}
          {(activeTab === 'micropython_all' || activeTab === 'micropython' || activeTab === 'shield_micropython') && onOpenWebFlasher && (
            <div
              data-testid="codegen-flasher-banner"
              className="mb-4 rounded-xl border border-accent-border bg-accent-dim px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="text-fg">
                Deploy directly to RP2040 Pico / ESP32 MicroPython via Raw REPL with atomic CRC-32 verification and soft reboot.
              </span>
              <button
                type="button"
                onClick={() => onOpenWebFlasher('micropython')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-solid text-on-accent hover:opacity-90 px-3 py-1.5 text-xs font-semibold transition-opacity"
              >
                <Zap className="w-3.5 h-3.5" />
                Deploy via Raw REPL
              </button>
            </div>
          )}
          {(activeTab === 'avr_all' || activeTab === 'arduino' || activeTab === 'plotter') && onOpenWebFlasher && (
            <div
              data-testid="codegen-flasher-banner"
              className="mb-4 rounded-xl border border-accent-border bg-accent-dim px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="text-fg">
                Already exported a compiled <code className="font-mono">.hex</code>? Flash directly to Arduino Uno, Nano, Pro Mini, or Mega 2560 via browser STK500.
              </span>
              <button
                type="button"
                onClick={() => onOpenWebFlasher('avr')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-solid text-on-accent hover:opacity-90 px-3 py-1.5 text-xs font-semibold transition-opacity"
              >
                <Zap className="w-3.5 h-3.5" />
                Flash .hex via STK500
              </button>
            </div>
          )}
          <div className="sticky top-0 float-right flex items-center gap-2 z-10">
            <button
              type="button"
              onClick={handleDownload}
              className="bg-surface/95 border border-line text-fg-muted hover:text-fg px-3 py-1.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-all hover:bg-surface-hover shadow-card"
              title={`Download .${currentPlatform.ext} file`}
            >
              <Download className="w-3.5 h-3.5 text-accent" />
              .{currentPlatform.ext}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="bg-surface/95 border border-line text-fg hover:bg-surface-hover px-3 py-1.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-all shadow-card"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied!' : 'Copy Code'}
            </button>
          </div>
          <pre className="text-xs sm:text-sm font-mono text-fg whitespace-pre-wrap leading-relaxed">
            <code>{code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};

