<div align="center">
  <img src="./public/logo.svg" width="76" height="76" alt="OpenSerial Studio Logo"/>
  <br/>
  <h1>OpenSerial Studio</h1>
  <h3>Universal Web Serial Telemetry Dashboard, MCP Hardware Bridge & Laboratory DSP Metrology Engine</h3>
  <p>Seamlessly visualize, control, and analyze real-time telemetry and binary streams from any microcontroller directly in your browser.</p>

  <p>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19.2-61DAFB.svg?logo=react" alt="React 19"></a>
    <a href="https://vitejs.dev/"><img src="https://img.shields.io/badge/Vite-8.1-646CFF.svg?logo=vite" alt="Vite 8"></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/TailwindCSS-v4.3-38B2AC.svg?logo=tailwind-css" alt="Tailwind CSS v4"></a>
    <a href="https://github.com/ptai-eng/OpenSerial-Studio/releases"><img src="https://img.shields.io/badge/Release-v3.7.0-cyan.svg" alt="Release v3.7.0"></a>
    <a href="https://openserial-studio.pages.dev/"><img src="https://img.shields.io/badge/Live_App-pages.dev-0ea5e9.svg?logo=cloudflarepages" alt="Live App on Cloudflare Pages"></a>
    <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-Compatible-green.svg" alt="MCP Compatible"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps"><img src="https://img.shields.io/badge/PWA-Ready-5A0FC8.svg?logo=pwa" alt="PWA Ready"></a>
    <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  </p>

  <p><strong>Live Web App (HTTPS · Web Serial &amp; Web Bluetooth Ready):</strong> <a href="https://openserial-studio.pages.dev/">https://openserial-studio.pages.dev/</a></p>

  <img src="screenshot.png" width="100%" alt="OpenSerial Studio Dashboard Screenshot"/>
</div>

---

## 📖 Introduction

**[OpenSerial Studio](https://openserial-studio.pages.dev/)** is a platform-agnostic telemetry dashboard, binary framebuffer visualizer, RF metrology bench, and signal DSP workstation built for electronics & telecommunications engineers, embedded firmware developers, and robotics researchers. It features a **Hybrid Multi-Transport Architecture**:

1. **Zero-Install Web Serial & Web Bluetooth Mode:** Connects directly from modern Chromium browsers (Chrome, Edge, Opera) to hardware COM ports via the native **Web Serial API**, or over-the-air to ESP32-S3 BLE GATT peripherals via the **Web Bluetooth API** with no local drivers required.
2. **Local Bridge Daemon & MCP Server Mode (`v3.0+`):** Runs a lightweight local daemon multiplexing physical serial ports or closed-loop virtual simulators (`dsp_harmonics`, `pid_motor`, `iot_env`, `raymarcher_gpu`, `wireless_rf`, `virtual_shield`) to both the Web Dashboard (`ws://127.0.0.1:8765`) and AI Coding Assistants (Claude, Cursor, Antigravity) via the official **Model Context Protocol (MCP)**.
3. **2D/3D Canvas Framebuffer & Binary Stream Demuxing (`v3.1+`):** Ingests compact 8-byte binary pixel packets (`[0xAA, 0x55, ...]`) alongside standard JSON/CSV telemetry, rendering real-time camera feeds, thermal arrays, or custom hardware graphics with optional worker-node heatmap overlays.
4. **Industrial Precision 6-Tab Workstation (`v3.2–v3.6`):** Organizes the engineering console into 6 focused tabs (**Telemetry & DSP**, **Wireless & RF**, **Virtual Shield**, **Framebuffer**, **Console & Sniffer**, and **Control Panel**) paired with a collapsible contextual Inspector panel (`]`) and a global Status Bar.
5. **Unified Homelab Bridge, Adaptive Auto-FFT & UX Ergonomics (`v3.3+`):** Serves the compiled web app, `/api/health`, and WebSocket bridge (`/ws`) from a single port with CSWSH Origin/Token guards, automatic Linux `/dev/serial/by-id/*` resolution & `/dev/ttyS*` noise filtering, scalable `rem` typography (`15 / 17 / 18 px`), adaptive Auto FFT window sizing (`N`), and a non-intrusive Baud Suggestion banner.
6. **Wireless & RF Lab (`v3.4–v3.5`):** Tab **`2 · Wireless & RF`** (hotkey `2`) featuring a High-DPI 2.4 GHz Wi-Fi Channel Spectrum & RSSI Analyzer (Ch 1–13, asymmetric `HT40+` / `HT40−` spectral masks, `1/6/11` & `1/5/9/13` recommendations), BLE Advertiser Scanner, Split Coexistence view, and **`RF Bench`** — combining zero-USB **Web Bluetooth NUS GATT** benchmarking (`ATT MTU` up to `247 B`, Echo RTT / TX Burst / RX Stream, RFC 3550 jitter) with an opt-in **LAN Wi-Fi `iperf`-mini** TCP/UDP server (`bridge/rfBenchServer.ts`), 2.4 GHz Coex Stress, guarded RSSI-vs-Throughput Pearson correlation, and unified Arduino-ESP32 `2.x / 3.x / 4.0.0` hardware-verified firmware.
7. **Virtual Peripheral Shield & HIL Bench (`v3.6.0`):** Adds Tab **`3 · Virtual Shield`** (hotkey `3`) — a closed-loop Hardware-in-the-Loop (HIL) breadboard over standard UART NDJSON (`{"vs":...}` / `{"vs_in":...}`) with HD44780 16×2/20×4 Character LCD, 4-digit 7-Segment Display, 8-channel LED Bank, Servo Dial (`angle` / `pulse_us`), WebAudio Virtual Buzzer (muted by default), 4-key Push Button Pad (`Q/W/E/R`, Active-Low/Active-High pin-level mask, `0 ms` TX, `blur`/`visibilitychange` auto-release), multi-mode Sensor Injector (`phys` / `adc12` / `adc10` + digital `hum`/`dist`/`echo_us`, 10–20 Hz throttled TX & waveforms), 4 presets + `*.shield.json` import/export, closed-loop `sim://virtual_shield`, and 3-platform Virtual Shield HAL Shims (`STM32 HAL`, `Arduino/ESP32`, `MicroPython`).
8. **Zero-Install ESP Web Flasher & Runtime NVS Wi-Fi (`v3.7.0`):** Dedicated top-level **Flasher** modal in the header powered by `esptool-js` over Web Serial — supports 1-click SHA-256-verified flashing of prebuilt ESP32-S3 demo images (`RF Lab` & `Virtual Shield`, UART & Native USB CDC) as well as board-agnostic local `.bin` flashing across **ESP32, ESP32-S3, ESP32-C3, ESP32-S2, ESP32-C6, ESP32-H2 & ESP8266** (`Auto-detect` or strict target chip guard, `0x10000` / `0x1000` / `0x0` offset presets with `0xE9` image inspection, Windows `usbser.sys` CH343 ClassicReset timing, automatic Bridge/USB port handover, and zero-recompile USB-only NVS Wi-Fi provisioning with Console/HEX passphrase redaction).

```mermaid
flowchart TD
    subgraph Hardware ["Hardware Layer / Virtual MCU"]
        MCU["Physical Microcontroller\n(Arduino / STM32 / ESP32 / ESP8266 / RISC-V / Pico)"]
        SIM["Virtual MCU Simulator\n(DSP / PID / IoT / Framebuffer / Wireless RF / Virtual Shield)"]
    end

    subgraph BridgeDaemon ["OpenSerial Bridge Daemon (v3.7.0)"]
        DEMUX["Stateful Binary/Text Stream Demuxer\n(8-Byte Pixel Stripper + UTF-8 Line Parser)"]
        MUX["Single-Owner Serial Multiplexer\n(Rate Limiter / Flasher Release Lock / Linux Port Filter)"]
        MCP["MCP Server (JSON-RPC stdio)\n6 Autonomous Tools"]
        WSS["Unified HTTP + WebSocket Server\n(Static dist/ + /api/health + /ws Origin/Token Guard)"]
        RFBENCH["Opt-in LAN Wi-Fi iperf-mini (--rf-bench)\nTCP :8766 / UDP :8767 (OSB2 · RFC1918 Only)"]
    end

    subgraph ClientLayer ["Clients & AI Ecosystem"]
        WebUI["OpenSerial Studio Web App\n(PWA / React 19 / Recharts / Canvas / Web Bluetooth)"]
        AI["AI Coding Agent\n(Claude / Cursor / Antigravity)"]
    end

    MCU -->|"Direct USB CDC"| WebUI
    MCU <-->|"BLE 5.0 NUS GATT (Zero USB)"| WebUI
    MCU <-->|"2.4 GHz LAN Wi-Fi (OSB2)"| RFBENCH
    MCU -->|"Physical Serial"| DEMUX
    SIM -->|"In-Memory Stream"| DEMUX
    DEMUX --> MUX
    MUX <-->|"stdio JSON-RPC"| MCP <-->|"Tools"| AI
    MUX <-->|"Telemetry, Raw Hex & TX Echo"| WSS <-->|"WebSocket"| WebUI
```

---

## ✨ Core Engineering Capabilities

### 1. Multi-Protocol Zero-Config Telemetry Parser
- **JSON Telemetry:** Parses flat and nested JSON streams (`{"Temp": 25.4, "Vbat": 3.82, "IMU": {"roll": 1.2}}`) with automatic unit inference and explicit `{value, unit}` unwrapping.
- **Serial Plotter Format:** Parses key-value pairs (`Temp:25.4,Humid:60,Status:READY`) and whitespace/tab-delimited streams with zero configuration.
- **Raw CSV / TSV Streams:** Automatically routes multi-column numeric streams (`25.4, 60.2, 1023`) into channels `CH1`..`CHn`.
- **True Binary HEX Sniffer & Transmitter (`tx_raw_hex`):** Inspects and transmits raw `Uint8Array` byte packets (preserving bytes `>= 0x80` across both Web Serial and Bridge WebSocket without UTF-8 replacement character corruption) for debugging binary protocols and Modbus RTU.

### 2. Hardware Timebase & USB CDC Jitter Elimination
- **The Physical Problem:** Operating system USB CDC host controllers poll bulk transfer endpoints in non-deterministic intervals (1 ms to 16 ms frames). Relying on browser arrival clocks causes artificial timing jitter when streaming at rates above 100 Hz.
- **Hardware-Locked Timebase:** Automatically detects hardware timestamp fields (`t_us`, `time_us`, `t_ms`, `micros`, `millis`, `seq`, `n`) directly from microcontroller hardware timers.
- **Widget Suppression:** Automatically extracts and strips hardware timebase keys from the widget pipeline, preventing monotonically increasing timer counts from cluttering the dashboard.
- **32-Bit Microsecond Wrap-Around Handling:** Smoothly handles hardware timer roll-overs (such as `micros()` wrapping at $2^{32} \approx 4294.9\text{ s}$).

### 3. Laboratory DSP & Numerical Methods Engine
- **In-Place Radix-2 Cooley-Tukey FFT:** $O(N \log_2 N)$ complex bit-reversal and butterfly factorization over power-of-two window sizes $N \in \{64, 128, 256, 512, 1024\}$.
- **Leakage Suppression Windowing:**
  - **Hann Window:** $w[n] = 0.5 \left(1 - \cos\frac{2\pi n}{N-1}\right)$ (sidelobe attenuation $-31.5\text{ dB}$).
  - **Hamming Window:** $w[n] = 0.54 - 0.46 \cos\frac{2\pi n}{N-1}$ (sidelobe attenuation $-42.7\text{ dB}$).
  - **Rectangular:** Uniform Dirichlet kernel for transient capture.
- **Sub-Bin Spectral Peak Interpolation:**
  - **Gaussian Log-Parabolic Fit:** Asymptotically unbiased peak frequency and amplitude estimation on $\ln|X[k]|$.
  - **Lagrange Linear Parabolic Fit:** Classical 3-point polynomial interpolation on $|X[k]|$.
- **IEEE-1241 Spectral Distortion Metrology:**
  - **SNR (Signal-to-Noise Ratio):** $10 \log_{10}(P_{\text{fund}} / P_{\text{noise}})$
  - **THD (Total Harmonic Distortion):** $10 \log_{10}(P_{\text{harm}} / P_{\text{fund}})$ up to the 5th harmonic.
  - **SINAD & ENOB:** $\text{ENOB} = (\text{SINAD}_{\text{dB}} - 1.76) / 6.02$
- **IEEE-1057 3-Parameter Sine Fit:** Linear least-squares analytical solution of $y(t) = A_0 \cos(\omega_0 t) + B_0 \sin(\omega_0 t) + C_0$ via Cramer's rule on the normal equations matrix.
- **Welch Power Spectral Density (PSD):** 50% overlapping Hann periodogram averaging for stationary noise characterization.

### 4. Binary Canvas Framebuffer & Stateful Stream Demuxer
- **8-Byte Bit-Packed Pixel Protocol:** Supports resolutions up to $512 \times 512$ (`160x120`, `80x60`, `320x240` presets) in a compact 8-byte frame:
  - `Byte 0..1`: Magic Header `[0xAA, 0x55]`
  - `Byte 2`: `X & 0xFF` (Low 8 bits of $X$)
  - `Byte 3`: `Y & 0xFF` (Low 8 bits of $Y$)
  - `Byte 4..6`: `R`, `G`, `B` ($0..255$ color channels)
  - `Byte 7`: `(nodeId & 0x3F) | (((X >> 8) & 0x01) << 6) | (((Y >> 8) & 0x01) << 7)` — packs 6-bit source/node ID ($0..63$) together with the 9th bit of $X$ and $Y$.
- **Stateful USB Bulk Transfer Demuxer (`StatefulBinaryDemuxer`):** Reassembles 8-byte pixel packets split across 64-byte USB CDC transfer boundaries and strips binary pixels out before UTF-8 line decoding, ensuring coordinate or color bytes equal to `0x0A` (`10`) never trigger false newline breaks in the text parser.
- **1-Click PNG Snapshot:** Exports the live hardware framebuffer directly to a timestamped `.png` image.

### 5. 8-Target Auto Firmware Code Generator
Instantly generates memory-safe, production-ready embedded firmware templates (modularized under `src/lib/codegen/`):
- **Arduino C++ / ESP32 (ArduinoJson v7):** Zero dynamic heap allocations using a static `char rxBuffer[256]` line reader, hardware PWM timer pin routing (`D3, D5, D6, D9, D10, D11`), and inline `sendPixel512()` helper.
- **Zero-Library Arduino Serial Plotter:** Ultra-lightweight firmware without third-party dependencies.
- **STM32 HAL C (Idle Line DMA):** `HAL_UARTEx_ReceiveToIdle_DMA` circular reception with atomic IRQ protection (`__disable_irq()` / `__enable_irq()`), half-transfer interrupt suppression, and `-u _printf_float` linker guidance.
- **MicroPython (ESP32 & RP2040 Pico):** Non-blocking `select.poll` event loop with `duty_u16` PWM control and ADC1 pin routing (`GPIO 32..39`) to prevent driver panics when Wi-Fi is active.
- **ESP32-S3 Wireless & RF (Hardware Verified):** Unified zero-external-library sketch compatible with **Arduino-ESP32 `2.x`, `3.x`, and `4.0.0`** (`OS_BLE_V4`), combining `<WiFi.h>` + `<BLE.h>`/`<BLEDevice.h>`, `<Preferences.h>` runtime NVS Wi-Fi provisioning (`wifi_set` / `wifi_clear`, namespace `"os_wifi"`), FreeRTOS queues (`xQueueSend`/`xQueueReceive`), async `WiFi.scanNetworks(true, true)`, Nordic UART Service GATT benchmarking (`ATT MTU: 247 B`, `OSBM` negotiation, Echo RTT / TX Burst / RX Stream), and LAN `OSB2` TCP/UDP `iperf`-mini benchmarking with automatic scanner radio isolation and compile-time switches (`#define ENABLE_WIFI_BENCH`, `#define ENABLE_BLE_GATT`). Requires **Huge APP (3MB No OTA/1MB SPIFFS)** partition; tested end-to-end on real **ESP32-S3** hardware (`arduino-cli compile`, Web Flasher & Web Bluetooth GATT).
- **Virtual Shield HAL Shims (`v3.6.0` — STM32 HAL C, Arduino/ESP32, MicroPython):** Drop-in bidirectional `vs` / `vs_in` shims mirroring your active Shield preset and payload format (`phys` / `adc12` / `adc10`, Active-Low/High button polarity). The STM32 HAL C shim runs purely with `HAL_UARTEx_ReceiveToIdle_DMA`, `strstr`/`strtol`/`strtof`, and integer-tenths `snprintf` (zero `malloc`, zero `cJSON`, zero `-u _scanf_float`/`-u _printf_float`); the Arduino/ESP32 shim avoids dynamic `String` allocation; the MicroPython shim uses non-blocking `select.poll()` with bounded `1024`-byte line buffering.

### 6. Unified Bridge Daemon, Homelab Deployment & MCP Server Ecosystem
- **Single-Port HTTP + WebSocket Server (`v3.3.0`):** Pass `--static-dir ./dist` to serve the built SPA, `/api/health`, and WebSocket bridge (`/ws` and legacy `/`) from one port (`127.0.0.1:8765`), ready for reverse proxies like `tailscale serve --bg 8765` with CSWSH `Origin` validation (`--allow-origin`) and optional constant-time Bearer/query auth (`--token`).
- **Single-Owner Serial Multiplexer:** Solves the physical single-owner constraint of UART hardware. Web dashboards and AI assistants read and write simultaneously through the bridge, complete with a **Header Target Port Selector** and **1-Click Flash Unlock (`released_for_flash`)** button.
- **Linux Port Hygiene (`by-id` + `/dev/ttyS*` Filter):** Automatically upgrades Linux USB/ACM ports to stable `/dev/serial/by-id/*` symlinks and hides unpopulated legacy x86 8250 `/dev/ttyS*` placeholder nodes (while keeping SBC DeviceTree/SoC/PCI UARTs and offering `--show-all-ports` / `OPENSERIAL_SHOW_ALL_PORTS=1` as an escape hatch).
- **Closed-Loop Virtual MCU Simulator (Bridge / MCP):** Provides 6 real-time hardware simulation channels (`sim://dsp_harmonics`, `sim://pid_motor`, `sim://iot_env`, `sim://raymarcher_gpu`, `sim://wireless_rf`, `sim://virtual_shield`) accessible via Bridge mode and MCP tools.
- **Standard Model Context Protocol (MCP) Tools:**
  - `serial_list_ports`: Enumerates available COM ports and virtual simulation channels.
  - `serial_connect`: Connects to hardware or virtual simulator.
  - `serial_release_port`: Temporarily releases port lock for external CLI flashers (`arduino-cli`, `esptool`, `stm32cubeprog`) without "Port busy" errors.
  - `serial_read_telemetry`: Progressive token detail (`summary` vs `complete`), coverage tracking, and `_meta.provenance.untrusted_content = true` defense against indirect prompt injection.
  - `serial_send_command`: Injects command to hardware and broadcasts `[MCP TX]` badge on connected dashboards.
  - `serial_generate_firmware`: Generates target-specific embedded firmware.

### 7. Industrial Precision 6-Tab Workstation, Auto-FFT, Wireless RF & Virtual Shield (`v3.2–v3.6`)
- **Dedicated 6-Tab Workspace Architecture (hotkeys `1`–`6`):**
  - `1 · Telemetry & DSP`: Dedicated waveform and spectral metrology workstation with 1, 2, or 3 column grid layouts, real-time FFT, and signal statistics.
  - `2 · Wireless & RF` (`v3.4–v3.5`, hotkey `2`): High-DPI 2.4 GHz Wi-Fi Channel Spectrum Analyzer (`2400–2486 MHz`, Ch 1–13, raised-cosine `HT20` / `HT40+` / `HT40−` masks, `1/6/11` & `1/5/9/13` plan scoring), BLE Advertiser Scanner, Split Coexistence view, **RF Bench** (Web Bluetooth NUS GATT + LAN Wi-Fi `iperf`-mini), Freeze/Auto controls, and formula-safe CSV export. RF NDJSON envelopes (`{"rf":...}`) are isolated from Tab 1 Telemetry widgets.
  - `3 · Virtual Shield` (`v3.6.0`, hotkey `3`): Bidirectional HIL peripheral bench over flat NDJSON (`{"vs":...}` RX / `{"vs_in":...}` TX) featuring HD44780 16×2/20×4 Character LCD (array overwrite & cursor `op:"print"` modes), 4-digit 7-Segment Display, 8-channel LED Bank (`led_mask` / RGB `leds`), Servo Dial (`angle` / `pulse_us`), WebAudio Virtual Buzzer (muted by default), 4-key Push Button Pad (`Q/W/E/R`, Active-Low / Active-High pin-level mask, `0 ms` instant TX, auto-release on `blur`/`visibilitychange`), Sensor Injector Panel (`phys` / `adc12` / `adc10` + digital `hum`/`dist`/`echo_us`, 10–20 Hz throttled TX & Sine/Triangle/Step waveforms), 4 presets (`Lab Starter`, `LCD Menu`, `PWM Actuator`, `IoT Sensor`), and prototype-pollution-safe `*.shield.json` export/import.
  - `4 · Framebuffer Studio` (hotkey `4`): High-performance rAF canvas rendering loop pulling directly from typed pixel memory (`framebufferStore`), with `1x`, `2x`, `4x`, and `Fit` zoom presets, RGB vs 64-Core Heatmap view modes, PNG snapshots, and real-time cursor hover readout (`X, Y → #RRGGBB · CoreID`).
  - `5 · Console & Sniffer` (hotkey `5`): 10,000-line zero-allocation virtualized ring buffer (`@tanstack/react-virtual`), live regex and case-sensitive search with match navigation ("match 3 of 41"), stream filters (`All | RX | TX | MCP`), ASCII vs HEX byte view, timestamps toggle, autoscroll lock, and `.log` file export.
  - `6 · Control Panel` (hotkey `6`): Drag-and-drop grouped controls (`@dnd-kit/sortable`), supporting Button (momentary), Slider (range), **Toggle** (latched ON/OFF), and **Numeric** (exact typed input) controls, pinnable to any tab's contextual Inspector (`Telemetry`, `Wireless & RF`, `Virtual Shield`, `Framebuffer`, `Console`, or `All`).
- **Streamlined Connection Header (`USB | Bridge`):** Focused strictly on real hardware transports (Web Serial USB & Bridge WS), with hardware chip identification (`Espressif Native USB`, `WCH CH343/CH9102`, `CP210x`, `FTDI`, `ST-Link`, `RP2040`, `Arduino`) displayed in the Status Bar.
- **Scalable `rem` Typography (`v3.3.0`):** Full UI scales cleanly via **Settings → UI Text Size** (`Compact 15px` · **`Default 17px`** · `Large 18px`) with instant live preview and virtualized log re-measurement.
- **Adaptive Auto FFT Window Size `N` (`v3.3.0`):** Automatically selects $N \in \{64, 128, 256, 512, 1024\}$ from the measured telemetry sampling rate $F_s$ with $\pm 15\%$ hysteresis and a 3-second stability debounce, or locks to any manual $N$ in Settings.
- **Passive Baud Rate Suggestion Banner (`v3.3.0`):** Passively flags framing garbage after a 1.5s boot grace window and offers 1-click reconnect pills without ever auto-reopening the port (preventing unintended ESP32 DTR/RTS resets) — automatically bypassed on binary `0xAA 0x55` pixel streams and native USB CDC (`0x303A`) devices.
- **Contextual Inspector Panel (320px, hotkey `]`):** Enables closed-loop parameter tuning (e.g. camera orientation or PID gains) directly beside active waveforms or graphics without leaving the tab.
- **Global Status Bar:** Displays connected USB chip / Bridge port, baud rate, active protocol, lines/s, kB/s throughput (1-second sliding window), dropped frames, and truncated latest RX line (clickable to jump to Console).
- **Industrial Precision Design Tokens:** Matte zinc surfaces (`#09090b` / `#111113`), 1px borders, restrained cyan accent (`#22d3ee`), self-hosted Geist & Geist Mono fonts, and motion only where it communicates state changes.

#### Quickstart OpenSerial Bridge Daemon & Homelab Deployment:
```bash
# Start bridge with closed-loop Virtual Shield simulator (LCD, 7-Seg, LEDs, Servo, Buzzer, Buttons, Sensors)
npm run bridge -- --sim virtual_shield --no-mcp

# Start bridge with virtual Wireless & RF simulator (12 Wi-Fi APs + 8 BLE advertisers)
npm run bridge -- --sim wireless_rf --no-mcp

# Start bridge with virtual PID motor simulator
npm run bridge -- --sim pid_motor

# Start bridge with physical hardware COM port
npm run bridge -- --port COM3 --baud 115200

# Optional opt-in LAN Wi-Fi iperf-mini benchmark server (TCP 8766 / UDP 8767, RFC1918 LAN only)
npm run bridge -- --no-mcp --rf-bench --rf-bench-host 0.0.0.0 --allow-origin https://openserial-studio.pages.dev

# Unified single-port Homelab server (static dist/ + /api/health + /ws)
npm run build
npm run bridge -- --no-mcp --static-dir ./dist --ws-host 127.0.0.1 --ws-port 8765
# Optional env/flags: OPENSERIAL_BRIDGE_TOKEN=<secret> --allow-origin https://openserial-studio.pages.dev --show-all-ports

# Build prebuilt ESP32-S3 firmware targets into public/firmware/ (requires arduino-cli + esp32:esp32)
npm run firmware:build

# Deploy static frontend (including prebuilt firmware binaries) to Cloudflare Pages (https://openserial-studio.pages.dev/)
npm run build && npx wrangler pages deploy dist

# Configure in Claude Desktop or Cursor (claude_desktop_config.json):
{
  "mcpServers": {
    "openserial": {
      "command": "node",
      "args": ["/path/to/OpenSerial-Studio/bridge/cli.ts", "--sim", "dsp_harmonics"]
    }
  }
}
```

> **Note on LAN Wi-Fi Benchmark Firewalls (`--rf-bench`):** The Wi-Fi `iperf`-mini server is disabled by default and rejects non-RFC1918 clients. When binding `--rf-bench-host 0.0.0.0` for LAN testing with an ESP32-S3, allow inbound TCP `8766` and UDP `8767` on your **Private / LAN** profile (`node.exe` in Windows Defender Firewall, or local-subnet rules in `ufw` on Linux).

> **Note for Public HTTPS Deployments (Cloudflare Pages):** Use the hosted [OpenSerial Studio](https://openserial-studio.pages.dev/) deployment (`pages.dev`). Both **Web Serial** (`USB` mode) and **Web Bluetooth** (`BLE GATT` RF Bench) work natively over HTTPS in Chromium browsers. When connecting from `https://openserial-studio.pages.dev/` to a local Bridge (`ws://127.0.0.1:8765`), Chrome/Edge may prompt for **Local Network Access** permission — click **Allow**. To connect to a remote Tailscale Bridge, pass `--allow-origin https://openserial-studio.pages.dev` on the Bridge host and configure `wss://<your-host>.ts.net/ws` in Settings.

---

## 🔬 Mathematical Foundations of the DSP Engine

### 1. Radix-2 Cooley-Tukey Discrete Fourier Transform

For a finite discrete time sequence $x[n]$ of length $N = 2^m$:

$$
X[k] = \sum_{n=0}^{N-1} x[n] W_N^{kn}, \quad W_N = e^{-j \frac{2\pi}{N}}
$$

The Cooley-Tukey algorithm decomposes the $N$-point sum into two $(N/2)$-point transforms over even and odd indexed samples:

$$
X[k] = E[k] + W_N^k O[k], \quad X[k + N/2] = E[k] - W_N^k O[k]
$$

Coherent amplitude scaling for the single-sided spectrum ($k = 1 \dots \frac{N}{2}-1$):

$$
|X_{\text{scaled}}[k]| = \frac{2 \cdot |X[k]|}{N \cdot G_{\text{coh}}}, \quad G_{\text{coh}} = \frac{1}{N}\sum_{n=0}^{N-1} w[n]
$$

### 2. Sub-Bin Peak Frequency Interpolation

Because the discrete FFT evaluates frequencies only at integer bin multiples $\Delta f = f_s / N$, real-world peaks frequently fall between bins $k^*$ and $k^* \pm 1$.

```text
Magnitude |X(k)|
    ^
    |          beta (Peak Bin k*)
    |           /\
    |   alpha  /  \  gamma
    |    (k*-1)    \ (k*+1)
    +------------------------> Frequency Bin k
              <delta>
```

#### Gaussian Log-Parabolic Interpolation (`gaussian_log`):
For bell-shaped window kernels (Hann, Gaussian), the log-magnitude spectrum forms a parabola:

$$
\delta_{\text{log}} = \frac{1}{2}\frac{\ln(\alpha) - \ln(\gamma)}{\ln(\alpha) - 2\ln(\beta) + \ln(\gamma)}
$$

$$
f_{\text{peak}} = (k^* + \delta_{\text{log}}) \frac{f_s}{N}, \quad A_{\text{peak}} = \exp\left(\ln(\beta) - \frac{1}{4}(\ln(\alpha) - \ln(\gamma))\delta_{\text{log}}\right)
$$

#### Lagrange Linear Interpolation (`lagrange_linear`):
Classical quadratic interpolation directly on linear amplitude:

$$
\delta_{\text{lin}} = \frac{1}{2}\frac{\alpha - \gamma}{\alpha - 2\beta + \gamma}, \quad f_{\text{peak}} = (k^* + \delta_{\text{lin}}) \frac{f_s}{N}
$$

### 3. IEEE-1057 Linear Least-Squares Sine Fit

Given $N$ samples $y_n$ acquired at sampling interval $T = 1 / f_s$ with estimated angular frequency $\omega_0 = 2\pi f_0$, the three-parameter model equation is:

$$
y_n = A_0 \cos(\omega_0 t_n) + B_0 \sin(\omega_0 t_n) + C_0
$$

Defining $c_n = \cos(\omega_0 t_n)$ and $s_n = \sin(\omega_0 t_n)$, the normal equations $M \cdot \theta = V$ for parameter vector $\theta = [A_0, B_0, C_0]^T$ are solved analytically via Cramer's Rule:

$$
M = \begin{pmatrix} \sum c_n^2 & \sum c_n s_n & \sum c_n \\ \sum c_n s_n & \sum s_n^2 & \sum s_n \\ \sum c_n & \sum s_n & N \end{pmatrix}, \quad \theta = \begin{pmatrix} A_0 \\ B_0 \\ C_0 \end{pmatrix}, \quad V = \begin{pmatrix} \sum y_n c_n \\ \sum y_n s_n \\ \sum y_n \end{pmatrix}
$$

From the solved parameter vector $\theta = M^{-1} V$:

$$
\text{Amplitude} = \sqrt{A_0^2 + B_0^2}, \quad \text{Phase} = \text{atan2}(-B_0, A_0), \quad \text{Offset} = C_0
$$

$$
\text{RMSE} = \sqrt{\frac{1}{N}\sum_{n=0}^{N-1} \left(y_n - [A_0 \cos(\omega_0 t_n) + B_0 \sin(\omega_0 t_n) + C_0]\right)^2}
$$

---

## 🚀 Quick Start Guide

### System Requirements
- **Browser:** Chromium-based browser (Google Chrome, Microsoft Edge, Opera, Brave) with **Web Serial** and **Web Bluetooth** support — use the hosted web app directly at **[OpenSerial Studio](https://openserial-studio.pages.dev/)**, or run locally below.
- **Node.js** (`v20+` or `v24+`) — required only if running the local Bridge daemon, MCP server, virtual simulators, or building from source.
- **Firmware Toolchain (for ESP32-S3 Wireless & RF Lab):** Recommended **[`arduino-cli`](https://arduino.github.io/arduino-cli/)** (`winget install ArduinoSA.CLI` on Windows, `brew install arduino-cli` on macOS/Linux) with Espressif's `esp32:esp32` board package (`2.x / 3.x / 4.0.0`), or Arduino IDE configured with **Partition Scheme: Huge APP (3MB No OTA/1MB SPIFFS)**.

> **Zero-Install Web Flasher (`v3.7.0`):** Click **`⚡ Flasher`** in the top header to flash prebuilt ESP32-S3 RF Lab / Virtual Shield binaries (with SHA-256 verification and USB-only NVS Wi-Fi provisioning) or any custom local `.bin` image for **ESP32, ESP32-S3, ESP32-C3, ESP32-S2, ESP32-C6, ESP32-H2 & ESP8266** directly from Chrome/Edge — no `arduino-cli` or IDE installation required.

### Installation & Local Run

```bash
# 1. Clone repository
git clone https://github.com/ptai-eng/OpenSerial-Studio.git
cd OpenSerial-Studio

# 2. Install dependencies
npm install

# 3. Launch Vite development server
npm run dev

# 4. Execute full verification test suite
npm test
```

### Compiling & Flashing ESP32-S3 RF Lab Firmware (`arduino-cli`)

Open **Auto Firmware Code Generator (`</>`) → ESP32-S3 Wireless & RF** inside OpenSerial Studio, save the generated sketch as `esp32s3_rf_bench/esp32s3_rf_bench.ino` (optionally setting `WIFI_STA_SSID` / `WIFI_STA_PASS` locally if testing LAN `iperf`-mini), and flash via `arduino-cli`:

```bash
# Install Espressif ESP32 board support (once)
arduino-cli core update-index
arduino-cli core install esp32:esp32

# Compile with Huge APP partition scheme and upload to your board's COM / tty port
arduino-cli compile --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app esp32s3_rf_bench
arduino-cli upload -p <SERIAL_PORT> --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app esp32s3_rf_bench
```

---

## 🔌 Hardware Telemetry Code Examples

### 1. Arduino / ESP32 (Zero-Jitter Hardware Timebase + Optional Framebuffer)

```cpp
#include <Arduino.h>
#include <ArduinoJson.h>

// Optional helper for streaming 8-byte binary pixels to the Canvas widget (up to 512x512)
static inline void sendPixel512(uint16_t x, uint16_t y, uint8_t r, uint8_t g, uint8_t b, uint8_t nodeId = 0) {
  uint8_t pkt[8] = {
    0xAA, 0x55,
    (uint8_t)(x & 0xFF), (uint8_t)(y & 0xFF),
    r, g, b,
    (uint8_t)((nodeId & 0x3F) | (((x >> 8) & 0x01) << 6) | (((y >> 8) & 0x01) << 7))
  };
  Serial.write(pkt, 8);
}

void setup() {
  Serial.begin(115200);
}

void loop() {
  // Transmit JSON telemetry at 100 Hz (10 ms interval)
  static unsigned long lastSend = 0;
  if (micros() - lastSend >= 10000) {
    lastSend = micros();

    JsonDocument doc;
    doc["t_us"] = micros(); // Microsecond timebase eliminates USB CDC latency jitter
    doc["Voltage_V"] = analogRead(A0) * (5.0 / 1023.0);
    doc["Current_mA"] = analogRead(A1) * (500.0 / 1023.0);

    serializeJson(doc, Serial);
    Serial.println();
  }
}
```

### 2. MicroPython (ESP32 / Raspberry Pi Pico)

```python
import machine, time, json, sys

adc = machine.ADC(machine.Pin(34)) # Safe ESP32 ADC1 pin
last_tick = time.ticks_us()

while True:
    now = time.ticks_us()
    if time.ticks_diff(now, last_tick) >= 10000: # 100 Hz
        last_tick = now
        payload = {
            "t_us": now,
            "Signal_V": round(adc.read_u16() * 3.3 / 65535, 3)
        }
        sys.stdout.write(json.dumps(payload) + "\n")
```

---

## 🛡️ Verification & Test Suite

OpenSerial Studio enforces strict behavioral verification with zero test skipping:

```bash
$ npm test

▶ OpenSerial Studio v2.0 — Multi-Protocol Telemetry Parser (5/5 PASS)
▶ OpenSerial Studio v2.0 — 4-Platform Firmware Code Generator (4/4 PASS)
▶ OpenSerial Studio v2.1.1 — Hardware Bugfixes & Timing Metrology (10/10 PASS)
▶ OpenSerial Studio v2.1 — DSP & Numerical Methods (Radix-2 FFT) (4/4 PASS)
▶ OpenSerial Studio v2.3 — Hardware Timebase & USB CDC Jitter Elimination (4/4 PASS)
▶ OpenSerial Studio v2.3 — Deep DSP & Numerical Methods (4/4 PASS)
▶ OpenSerial Studio v3.0 — Virtual MCU Simulator (Closed-Loop Physics) (3/3 PASS)
▶ OpenSerial Studio v3.0 — Serial Multiplexer & WebSocket Broadcast (3/3 PASS)
▶ OpenSerial Studio v3.0 — MCP Server Tool Contract (rea-tool-design) (6/6 PASS)
▶ OpenSerial Studio v3.1 — Framebuffer Pixel Protocol & Ingestion (3/3 PASS)
▶ OpenSerial Studio v3.1 — Core Heatmap Palette (3/3 PASS)
▶ OpenSerial Studio v3.1 — 3D Raymarching Algorithm (2/2 PASS)
▶ OpenSerial Studio v3.1 — Closed-Loop Framebuffer Simulator (2/2 PASS)
▶ OpenSerial Studio v3.2 — Bridge Multiplexer Raymarcher Channel (5/5 PASS)
▶ OpenSerial Studio v3.2 — UI Logic & Metrology Buffers (6/6 PASS)
▶ OpenSerial Studio v3.3 — Serial Reader Error Classification (2/2 PASS)
▶ OpenSerial Studio v3.3 — USB VID/PID Identification & Baud Garbage Heuristic (4/4 PASS)
▶ OpenSerial Studio v3.3 — Auto FFT Window Size (N) with Hysteresis & Debounce (2/2 PASS)
▶ OpenSerial Studio v3.3 — Linux /dev/ttyS* Physical Port Filter (1/1 PASS)
▶ OpenSerial Studio v3.3 — Pure Bridge URL, Security & Linux by-id Helpers (5/5 PASS)
▶ OpenSerial Studio v3.3 — Unified Single-Port HTTP + WS Bridge Integration (2/2 PASS)
▶ OpenSerial Studio v3.3 — Security Hardening Regression Suite (18/18 PASS)
▶ OpenSerial Studio v3.4 — Wireless & RF Lab (Parser, Spectrum, Store, Simulator & Codegen) (21/21 PASS)
▶ OpenSerial Studio v3.5 — RF Bench Domain, Opt-in LAN iperf-mini & ESP32-S3 Codegen (14/14 PASS)
▶ OpenSerial Studio v3.6 — Virtual Peripheral Shield, 6-Tab Layout, sim://virtual_shield & 3-Platform HAL Shims (17/17 PASS)
▶ OpenSerial Studio v3.7 — ESP Web Flasher, Manifest SHA-256, NVS Wi-Fi Redaction & Multi-Chip Guards (25/25 PASS)
▶ OpenSerial Studio — Workspace Persistence & Profile Serialization (5/5 PASS)

✔ All 182 tests passing across 54 suites (0 warnings, 0 errors; 0 skipped)
```

---

## 📄 License

This project is licensed under the **MIT License**.
