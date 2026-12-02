<div align="center">
  <img src="./public/logo.svg" width="76" height="76" alt="OpenSerial Studio Logo"/>
  <br/>
  <h1>OpenSerial Studio</h1>
  <p>Browser hardware workstation for Web Serial telemetry, Web Bluetooth RF testing, DSP metrology, virtual peripherals, binary framebuffers, ESP flashing, and MCP.</p>

  <p>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19.2-61DAFB.svg?logo=react" alt="React 19"></a>
    <a href="https://vitejs.dev/"><img src="https://img.shields.io/badge/Vite-8.1-646CFF.svg?logo=vite" alt="Vite 8"></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/TailwindCSS-v4.3-38B2AC.svg?logo=tailwind-css" alt="Tailwind CSS v4"></a>
    <a href="https://openserial-studio.pages.dev/"><img src="https://img.shields.io/badge/Live_App-pages.dev-0ea5e9.svg?logo=cloudflarepages" alt="Live App on Cloudflare Pages"></a>
    <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-Compatible-green.svg" alt="MCP Compatible"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps"><img src="https://img.shields.io/badge/PWA-Ready-5A0FC8.svg?logo=pwa" alt="PWA Ready"></a>
    <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  </p>

  <p><strong>Live App:</strong> <a href="https://openserial-studio.pages.dev/">https://openserial-studio.pages.dev/</a> (HTTPS, Web Serial and Web Bluetooth enabled)</p>

  <img src="screenshot-rf-ble-gatt.png" width="100%" alt="OpenSerial Studio RF Bench running live ESP32-S3 Web Bluetooth GATT Echo RTT"/>
</div>

---

## Overview

[OpenSerial Studio](https://openserial-studio.pages.dev/) runs in Chromium browsers as an engineering console for microcontrollers and embedded boards. You can plot live sensor telemetry, measure spectral distortion, scan and benchmark 2.4 GHz Wi-Fi and BLE links, wire up a virtual peripheral breadboard over UART, inspect binary pixel streams, and flash ESP firmware from one tab.

Two connection modes cover both quick benchtop work and remote or AI-assisted labs:

1. **Direct Browser Mode:** Open any COM/tty port over the Web Serial API, flash ESP chips through `esptool-js`, or benchmark ESP32-S3 BLE GATT peripherals over Web Bluetooth with zero local software installed.
2. **Bridge Daemon and MCP Mode:** Run a local Node daemon that multiplexes a physical UART port (or one of six built-in virtual MCU simulators) between the web UI (`ws://127.0.0.1:8765`) and AI coding clients (Claude, Cursor, Antigravity) over the Model Context Protocol (MCP).

```mermaid
flowchart TD
    subgraph Hardware ["Hardware / Virtual MCU"]
        MCU["Physical Microcontroller\n(Arduino / STM32 / ESP32 / ESP8266 / RISC-V / Pico)"]
        SIM["Virtual MCU Simulator\n(DSP / PID / IoT / Framebuffer / Wireless RF / Virtual Shield)"]
    end

    subgraph BridgeDaemon ["OpenSerial Bridge Daemon"]
        DEMUX["Binary & Text Stream Demuxer\n(8-Byte Pixel Stripper + UTF-8 Line Parser)"]
        MUX["Single-Owner Serial Multiplexer\n(Rate Limiter / Flash Release Lock / Linux Port Filter)"]
        MCP["MCP Server (JSON-RPC stdio)\n6 Hardware Tools"]
        WSS["Unified HTTP + WebSocket Server\n(Static dist/ + /api/health + /ws Origin/Token Guard)"]
        RFBENCH["Opt-in LAN Wi-Fi iperf-mini (--rf-bench)\nTCP :8766 / UDP :8767 (OSB2, RFC 1918 LAN)"]
    end

    subgraph ClientLayer ["Clients & AI Tools"]
        WebUI["OpenSerial Studio Web App\n(PWA / React 19 / Canvas / Web Serial / Web Bluetooth / esptool-js)"]
        AI["AI Coding Agent\n(Claude / Cursor / Antigravity)"]
    end

    MCU <-->|"USB CDC & ESP Web Flasher"| WebUI
    MCU <-->|"BLE 5.0 NUS GATT"| WebUI
    MCU <-->|"2.4 GHz LAN Wi-Fi (OSB2)"| RFBENCH
    MCU -->|"Physical Serial"| DEMUX
    SIM -->|"In-Memory Stream"| DEMUX
    DEMUX --> MUX
    MUX <-->|"stdio JSON-RPC"| MCP <-->|"Tools"| AI
    MUX <-->|"Telemetry, Raw Hex & TX Echo"| WSS <-->|"WebSocket"| WebUI
```

---

## Workstation and Features

### Six-Tab Layout

Switch between six focused tabs with number keys `1` through `6`. Press `]` to toggle the 320 px contextual Inspector on the right side for tuning pinned controls next to live charts or canvases.

1. **`1 · Telemetry & DSP`**: Multi-column waveform grid (1, 2, or 3 columns), numeric gauges, live FFT plots, and signal metrology readouts.
2. **`2 · Wireless & RF`**: 2.4 GHz Wi-Fi channel spectrum and RSSI analyzer (`2400` to `2486 MHz`, Ch 1 to 13, `HT20`/`HT40+`/`HT40-` spectral masks, `1/6/11` and `1/5/9/13` channel plan scoring), BLE advertiser scanner, split coexistence view, formula-safe CSV export, and **RF Bench**. RF Bench combines zero-USB Web Bluetooth NUS GATT tests (`ATT MTU` up to `247 B`, Echo RTT, TX Burst, RX Stream, RFC 3550 jitter) with an opt-in LAN Wi-Fi `iperf`-mini server (`bridge/rfBenchServer.ts`), 2.4 GHz coexistence stress, and guarded RSSI-vs-Throughput Pearson correlation. RF NDJSON envelopes (`{"rf":...}`) stay isolated from Tab 1 telemetry widgets.
3. **`3 · Virtual Shield`**: Bidirectional hardware-in-the-loop (HIL) breadboard over flat UART NDJSON (`{"vs":...}` RX and `{"vs_in":...}` TX). Includes an HD44780 `16x2`/`20x4` character LCD (array overwrite and cursor `op:"print"` modes), 4-digit 7-segment display, 8-channel LED bank (`led_mask` or RGB `leds`), servo dial (`angle` / `pulse_us`), muted-by-default WebAudio buzzer, 4-key push button pad (`Q/W/E/R`, Active-Low or Active-High pin mask, zero-delay TX, auto-release on `blur`/`visibilitychange`), and a sensor injector (`phys`, `adc12`, `adc10`, plus digital `hum`, `dist`, and `echo_us` with Sine/Triangle/Step waveforms). Ships with four presets (`Lab Starter`, `LCD Menu`, `PWM Actuator`, `IoT Sensor`), `*.shield.json` import/export, and the closed-loop `sim://virtual_shield` simulator.
4. **`4 · Framebuffer`**: `requestAnimationFrame` canvas reading typed pixel memory (`framebufferStore`) off the React render path. Supports `80x60`, `160x120`, and `320x240` presets (protocol addresses up to `512x512`), `1x`/`2x`/`4x`/`Fit` zoom, RGB vs. 64-Core Heatmap views, cursor pixel readout (`X, Y -> #RRGGBB · CoreID`), and PNG export.
5. **`5 · Console & Sniffer`**: 10,000-line virtualized ring buffer (`@tanstack/react-virtual`), plain and regex search with match stepping, stream filters (`All | RX | TX | MCP`), ASCII and raw HEX byte views, timestamps toggle, autoscroll lock, and `.log` export.
6. **`6 · Control Panel`**: Drag-and-drop control groups (`@dnd-kit/sortable`) with Button (momentary), Slider (range), Toggle (latched), and Numeric controls. Pin any control to any tab's Inspector.

The header toggles between `USB` (Web Serial) and `Bridge` (WebSocket). The bottom Status Bar reports the detected USB bridge chip (`Espressif Native USB`, `WCH CH343/CH9102`, `CP210x`, `FTDI`, `ST-Link`, `RP2040`, `Arduino`), baud rate, active protocol, `lines/s`, `kB/s`, dropped frames, and the latest RX line.

- **Scalable UI Text:** Change interface scale in **Settings -> UI Text Size** (`Compact 15px`, `Default 17px`, `Large 18px`) with live log row re-measurement.
- **Baud Suggestion Banner:** Flags framing garbage after a 1.5 s boot grace window and offers one-click reconnect pills without auto-reopening the port, preventing unwanted ESP32 DTR/RTS resets. Bypasses binary `0xAA 0x55` pixel streams and native USB CDC (`0x303A`) devices.

### ESP Web Flasher and Runtime NVS Wi-Fi

Click **`Flasher`** in the top header to open the `esptool-js` Web Serial flasher modal.

- **Prebuilt Demos (ESP32-S3):** Flash SHA-256-verified RF Lab or Virtual Shield images (UART and Native USB CDC variants) from the browser with no IDE or CLI installed.
- **Local `.bin` (All ESP Chips):** Flash custom firmware images to ESP32, ESP32-S3, ESP32-C3, ESP32-S2, ESP32-C6, ESP32-H2, and ESP8266. Use `Auto-detect` or lock a target chip guard, inspect `0xE9` image headers, and pick `0x10000`, `0x1000`, or `0x0` offset presets. Handles Windows `usbser.sys` / CH343 `RTS -> DTR` reset timing and releases active Bridge or USB port locks before syncing.
- **USB NVS Wi-Fi Provisioning:** Write or clear Wi-Fi STA credentials (`wifi_set` / `wifi_clear`, NVS namespace `os_wifi`) over local USB Web Serial without recompiling firmware. Bridge WebSocket rejects these commands, and Console and HEX logs redact passphrases.

### Telemetry Parsing, Hardware Timebase, and Binary Demuxing

- **Multi-Protocol Parser:** Handles flat and nested JSON (`{"Temp": 25.4, "IMU": {"roll": 1.2}}`) with unit inference and `{value, unit}` unwrapping, key-value plotter output (`Temp:25.4,Humid:60,Status:READY`), whitespace/CSV/TSV numeric columns (`CH1`..`CHn`), and raw `Uint8Array` binary HEX TX/RX (`tx_raw_hex`) preserving bytes `>= 0x80` for binary protocols and Modbus RTU.
- **Hardware Timebase:** OS USB CDC host controllers poll bulk transfers in non-deterministic 1 ms to 16 ms frames, which injects timing jitter above 100 Hz if you rely on browser arrival timestamps. OpenSerial Studio reads microcontroller timestamp fields (`t_us`, `time_us`, `t_ms`, `micros`, `millis`, `seq`, `n`), hides those timer keys from dashboard widgets, and tracks 32-bit `micros()` rollovers at $2^{32} \approx 4294.9\text{ s}$.
- **8-Byte Pixel Protocol & Stateful Demuxer:** Encodes pixels up to $512 \times 512$ with a 6-bit node ID:
  - `Byte 0..1`: Magic header `[0xAA, 0x55]`
  - `Byte 2..3`: `X & 0xFF`, `Y & 0xFF`
  - `Byte 4..6`: `R`, `G`, `B` (`0..255`)
  - `Byte 7`: `(nodeId & 0x3F) | (((X >> 8) & 0x01) << 6) | (((Y >> 8) & 0x01) << 7)`
  - `StatefulBinaryDemuxer` reassembles packets split across 64-byte USB transfers and removes pixel frames before UTF-8 line splitting so `0x0A` coordinate or color bytes do not break text lines.

### DSP and Spectral Metrology

- **Radix-2 Cooley-Tukey FFT:** In-place $O(N \log_2 N)$ transform over $N \in \{64, 128, 256, 512, 1024\}$. Pick a fixed size in Settings or use **Auto FFT `N`**, which tracks measured sampling rate $F_s$ with $\pm 15\%$ hysteresis and a 3 s debounce.
- **Windowing:** Hann ($-31.5\text{ dB}$ sidelobes), Hamming ($-42.7\text{ dB}$), and Rectangular.
- **Sub-Bin Peak Interpolation:** Gaussian log-parabolic fit on $\ln|X[k]|$ and 3-point Lagrange quadratic fit on $|X[k]|$.
- **Distortion & Noise Metrics:** IEEE-1241 SNR, THD (up to the 5th harmonic), SINAD, and ENOB; IEEE-1057 3-parameter least-squares sine fit; and 50%-overlapping Hann Welch PSD.

### Auto Firmware Code Generator

Click **`</>`** in the top header to generate ready-to-compile firmware sketches (`src/lib/codegen/`) matched to your active workspace, sensors, and pins:

- **Arduino / ESP32 (JSON):** Uses ArduinoJson v7, a static `char rxBuffer[256]` line buffer (no dynamic heap allocations), hardware PWM timer pins (`D3, D5, D6, D9, D10, D11`), and `sendPixel512()`.
- **Arduino Zero-Lib (Plotter):** Key-value telemetry with zero external library dependencies.
- **STM32 HAL C (Idle Line DMA):** `HAL_UARTEx_ReceiveToIdle_DMA` circular buffer with atomic IRQ guards (`__disable_irq()` / `__enable_irq()`), half-transfer suppression, and `-u _printf_float` linker notes.
- **MicroPython (ESP32 & RP2040 Pico):** Non-blocking `select.poll` loop, `duty_u16` PWM control, and Wi-Fi-safe ESP32 ADC1 pins (`GPIO 32..39`).
- **ESP32-S3 Wireless & RF:** Zero-external-library sketch supporting Arduino-ESP32 `2.x`, `3.x`, and `4.0.0` (`OS_BLE_V4`). Combines async Wi-Fi scanning, BLE scanning, `<Preferences.h>` runtime NVS Wi-Fi (`wifi_set` / `wifi_clear`), Nordic UART Service GATT benchmarking (`ATT MTU 247 B`, `OSBM` negotiation), and LAN `OSB2` TCP/UDP `iperf`-mini with automatic radio isolation and `#define` feature flags. Requires the **Huge APP (3MB No OTA/1MB SPIFFS)** partition scheme.
- **Virtual Shield HAL Shims (STM32 HAL C, Arduino/ESP32, MicroPython):** Bidirectional `vs` / `vs_in` shims matching your active Shield preset, sensor format (`phys`, `adc12`, `adc10`), and button polarity. The STM32 shim uses `HAL_UARTEx_ReceiveToIdle_DMA`, `strstr`/`strtol`/`strtof`, and integer-tenths `snprintf` (zero `malloc`, zero `cJSON`, zero float `printf`/`scanf`). The Arduino shim avoids `String` allocations; the MicroPython shim uses bounded `1024`-byte `select.poll()` line reads.

### Bridge Daemon, Homelab Server, and MCP Tools

- **Single-Port HTTP + WS Server:** Pass `--static-dir ./dist` to serve the built web app, `/api/health`, and WebSocket bridge (`/ws` and legacy `/`) from one port (`127.0.0.1:8765`). Pairs with reverse proxies like `tailscale serve --bg 8765`, with `--allow-origin` CSWSH checks and constant-time Bearer/query token auth (`--token` / `OPENSERIAL_BRIDGE_TOKEN`).
- **Single-Owner Serial Multiplexer:** Lets the web dashboard and MCP clients share one physical UART port, with a Header port selector and one-click **Flash Unlock (`released_for_flash`)**.
- **Linux Port Filtering:** Resolves Linux USB/ACM ports to stable `/dev/serial/by-id/*` symlinks and hides unpopulated legacy x86 8250 `/dev/ttyS*` nodes while keeping SBC DeviceTree/SoC/PCI UARTs (override with `--show-all-ports` or `OPENSERIAL_SHOW_ALL_PORTS=1`).
- **Virtual Simulators:** Six closed-loop channels (`sim://dsp_harmonics`, `sim://pid_motor`, `sim://iot_env`, `sim://raymarcher_gpu`, `sim://wireless_rf`, `sim://virtual_shield`).
- **MCP Tools (stdio JSON-RPC):**
  - `serial_list_ports`: Lists physical serial ports and virtual simulation channels.
  - `serial_connect`: Connects to a hardware port or virtual simulator.
  - `serial_release_port`: Drops the port lock for external flashers (`arduino-cli`, `esptool`, `stm32cubeprog`).
  - `serial_read_telemetry`: Returns `summary` or `complete` telemetry payloads with coverage metadata and `_meta.provenance.untrusted_content = true` prompt-injection tagging.
  - `serial_send_command`: Sends a command to hardware and broadcasts an `[MCP TX]` badge to connected dashboards.
  - `serial_generate_firmware`: Generates firmware for any supported platform.

---

## DSP Mathematical Reference

### Radix-2 Cooley-Tukey DFT

For a discrete sequence $x[n]$ of length $N = 2^m$:

$$
X[k] = \sum_{n=0}^{N-1} x[n] W_N^{kn}, \quad W_N = e^{-j \frac{2\pi}{N}}
$$

Splitting even and odd samples into two $(N/2)$-point transforms:

$$
X[k] = E[k] + W_N^k O[k], \quad X[k + N/2] = E[k] - W_N^k O[k]
$$

Coherent amplitude scaling for the single-sided spectrum ($k = 1 \dots \frac{N}{2}-1$):

$$
|X_{\text{scaled}}[k]| = \frac{2 \cdot |X[k]|}{N \cdot G_{\text{coh}}}, \quad G_{\text{coh}} = \frac{1}{N}\sum_{n=0}^{N-1} w[n]
$$

### Sub-Bin Peak Frequency Interpolation

Discrete FFT bins sit at integer multiples $\Delta f = f_s / N$, so real signal peaks often land between bins $k^*$ and $k^* \pm 1$:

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

**Gaussian Log-Parabolic (`gaussian_log`)** for Hann and bell-shaped windows:

$$
\delta_{\text{log}} = \frac{1}{2}\frac{\ln(\alpha) - \ln(\gamma)}{\ln(\alpha) - 2\ln(\beta) + \ln(\gamma)}
$$

$$
f_{\text{peak}} = (k^* + \delta_{\text{log}}) \frac{f_s}{N}, \quad A_{\text{peak}} = \exp\left(\ln(\beta) - \frac{1}{4}(\ln(\alpha) - \ln(\gamma))\delta_{\text{log}}\right)
$$

**Lagrange Quadratic (`lagrange_linear`)** on linear amplitude:

$$
\delta_{\text{lin}} = \frac{1}{2}\frac{\alpha - \gamma}{\alpha - 2\beta + \gamma}, \quad f_{\text{peak}} = (k^* + \delta_{\text{lin}}) \frac{f_s}{N}
$$

### IEEE-1057 Three-Parameter Sine Fit

Given $N$ samples $y_n$ at interval $T = 1 / f_s$ and estimated angular frequency $\omega_0 = 2\pi f_0$:

$$
y_n = A_0 \cos(\omega_0 t_n) + B_0 \sin(\omega_0 t_n) + C_0
$$

With $c_n = \cos(\omega_0 t_n)$ and $s_n = \sin(\omega_0 t_n)$, Cramer's rule solves the normal equations $M \cdot \theta = V$ for $\theta = [A_0, B_0, C_0]^T$:

$$
M = \begin{pmatrix} \sum c_n^2 & \sum c_n s_n & \sum c_n \\ \sum c_n s_n & \sum s_n^2 & \sum s_n \\ \sum c_n & \sum s_n & N \end{pmatrix}, \quad \theta = \begin{pmatrix} A_0 \\ B_0 \\ C_0 \end{pmatrix}, \quad V = \begin{pmatrix} \sum y_n c_n \\ \sum y_n s_n \\ \sum y_n \end{pmatrix}
$$

$$
\text{Amplitude} = \sqrt{A_0^2 + B_0^2}, \quad \text{Phase} = \text{atan2}(-B_0, A_0), \quad \text{Offset} = C_0
$$

$$
\text{RMSE} = \sqrt{\frac{1}{N}\sum_{n=0}^{N-1} \left(y_n - [A_0 \cos(\omega_0 t_n) + B_0 \sin(\omega_0 t_n) + C_0]\right)^2}
$$

### IEEE-1241 Spectral Distortion

- $\text{SNR} = 10 \log_{10}(P_{\text{fund}} / P_{\text{noise}})$
- $\text{THD} = 10 \log_{10}(P_{\text{harm}} / P_{\text{fund}})$ (harmonics 2 through 5)
- $\text{ENOB} = (\text{SINAD}_{\text{dB}} - 1.76) / 6.02$

---

## Quick Start

### Requirements

- **Browser:** Chromium-based browser (Chrome, Edge, Opera, Brave) for Web Serial and Web Bluetooth. Open the hosted app at [openserial-studio.pages.dev](https://openserial-studio.pages.dev/) with zero local setup.
- **Node.js (`v20+`, `v24+` recommended):** Required for the local Bridge daemon, MCP server, virtual simulators, or building from source.
- **Firmware Toolchain (optional):** Use **`Flasher`** in the header to flash prebuilt ESP32-S3 binaries or local `.bin` images in the browser, and **`</>`** to generate starter firmware for all eight targets. Install [`arduino-cli`](https://arduino.github.io/arduino-cli/) (`winget install ArduinoSA.CLI` on Windows, `brew install arduino-cli` on macOS/Linux) with `esp32:esp32` (`2.x` / `3.x` / `4.0.0`) if you want to compile custom ESP32-S3 sketches from source.

### Local Development

```bash
git clone https://github.com/ptai-eng/OpenSerial-Studio.git
cd OpenSerial-Studio
npm install
npm run dev
```

### Bridge Daemon, Homelab, and MCP

```bash
# Closed-loop Virtual Shield simulator (LCD, 7-Seg, LEDs, Servo, Buzzer, Buttons, Sensors)
npm run bridge -- --sim virtual_shield --no-mcp

# Virtual Wireless & RF simulator (12 Wi-Fi APs + 8 BLE advertisers)
npm run bridge -- --sim wireless_rf --no-mcp

# Virtual PID motor simulator with stdio MCP enabled
npm run bridge -- --sim pid_motor

# Physical COM / tty port
npm run bridge -- --port COM3 --baud 115200

# Opt-in LAN Wi-Fi iperf-mini server (TCP 8766 / UDP 8767, RFC 1918 LAN)
npm run bridge -- --no-mcp --rf-bench --rf-bench-host 0.0.0.0 --allow-origin https://openserial-studio.pages.dev

# Single-port Homelab server (static dist/ + /api/health + /ws)
npm run build
npm run bridge -- --no-mcp --static-dir ./dist --ws-host 127.0.0.1 --ws-port 8765
# Optional flags/env: OPENSERIAL_BRIDGE_TOKEN=<secret> --allow-origin https://openserial-studio.pages.dev --show-all-ports

# Rebuild prebuilt ESP32-S3 firmware targets into public/firmware/ (requires arduino-cli + esp32:esp32)
npm run firmware:build

# Deploy static frontend (including prebuilt firmware binaries) to Cloudflare Pages
npm run build && npx wrangler pages deploy dist --branch main
```

MCP client configuration (Claude Desktop / Cursor `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "openserial": {
      "command": "node",
      "args": ["/path/to/OpenSerial-Studio/bridge/cli.ts", "--sim", "dsp_harmonics"]
    }
  }
}
```

### Compiling ESP32-S3 RF Lab Firmware from Source

Open **`</>` -> ESP32-S3 Wireless & RF** in the app, save the generated sketch as `esp32s3_rf_bench/esp32s3_rf_bench.ino`, and compile with the Huge APP partition scheme:

```bash
arduino-cli core update-index
arduino-cli core install esp32:esp32

arduino-cli compile --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app esp32s3_rf_bench
arduino-cli upload -p <SERIAL_PORT> --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app esp32s3_rf_bench
```

> **LAN Wi-Fi Benchmark Firewall (`--rf-bench`):** The `iperf`-mini server stays off by default and rejects non-RFC 1918 clients. Allow inbound TCP `8766` and UDP `8767` on your Private/LAN firewall profile if you bind `--rf-bench-host 0.0.0.0` for ESP32-S3 LAN testing (`node.exe` in Windows Defender Firewall, or subnet rules in `ufw` on Linux).

> **Hosted HTTPS and Remote Bridges:** Web Serial (`USB` mode) and Web Bluetooth (`BLE GATT` RF Bench) work over HTTPS at [openserial-studio.pages.dev](https://openserial-studio.pages.dev/). Click **Allow** if Chrome or Edge asks for Local Network Access on a local Bridge connection (`ws://127.0.0.1:8765`) from HTTPS. For a remote Tailscale Bridge, pass `--allow-origin https://openserial-studio.pages.dev` on the host and set `wss://<your-host>.ts.net/ws` in Settings.

---

## License

MIT License.
