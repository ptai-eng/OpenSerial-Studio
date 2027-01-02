<p align="center">
  <img src="assets/openserial_hero_banner.svg" alt="OpenSerial Studio: browser serial workbench, DSP, RF lab, and MCU flasher" width="100%"/>
</p>

<div align="center">
  <h1>OpenSerial Studio</h1>
  <p>Serial plotter, FFT analyzer, RF monitor, virtual breadboard, and browser flasher for embedded boards, with an optional MCP bridge.</p>

  <p>
    <a href="https://github.com/ptai-eng/OpenSerial-Studio/releases/tag/v3.10.3"><img src="https://img.shields.io/badge/Release-v3.10.3-22d3ee.svg" alt="Release v3.10.3"></a>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19.2-61DAFB.svg?logo=react" alt="React 19"></a>
    <a href="https://vitejs.dev/"><img src="https://img.shields.io/badge/Vite-8.1-646CFF.svg?logo=vite" alt="Vite 8"></a>
    <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/TailwindCSS-v4.3-38B2AC.svg?logo=tailwind-css" alt="Tailwind CSS v4"></a>
    <a href="https://openserial-studio.pages.dev/"><img src="https://img.shields.io/badge/Live_App-pages.dev-0ea5e9.svg?logo=cloudflarepages" alt="Live App on Cloudflare Pages"></a>
    <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-Compatible-green.svg?logo=mcp" alt="MCP Compatible"></a>
    <a href="https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps"><img src="https://img.shields.io/badge/PWA-Ready-5A0FC8.svg?logo=pwa" alt="PWA Ready"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  </p>

  <p><strong>Live App:</strong> <a href="https://openserial-studio.pages.dev/">https://openserial-studio.pages.dev/</a> (HTTPS, Web Serial and Web Bluetooth enabled)</p>
</div>

![OpenSerial Studio dark interface plotting live waveforms alongside a Hann-windowed FFT spectrum and IEEE-1241 metrics](screenshot.png)

## Overview

[OpenSerial Studio](https://openserial-studio.pages.dev/) is a Chromium web app for talking to microcontrollers during bench debugging. It plots live sensor streams, runs FFT and distortion checks, scans 2.4 GHz Wi-Fi and BLE channels, drives virtual UART peripherals, inspects raw pixel streams, and flashes ESP, MicroPython, and Arduino AVR boards over USB.

There are two ways to connect:

1. In browser-only mode, Web Serial opens local COM or tty ports directly from Chrome or Edge. You can flash supported boards and run BLE GATT benchmarks over Web Bluetooth with no local install.
2. In bridge mode, a local Node daemon (`ws://127.0.0.1:8765`) holds one physical serial port (or one of six built-in virtual MCU simulators) and shares it between the browser UI and MCP clients like Claude, Cursor, or Antigravity.

```mermaid
flowchart TD
    subgraph Hardware["Hardware / Virtual MCU"]
        MCU["Physical Microcontroller<br/>(ESP32 Family / ESP8266 / Arduino AVR / STM32 / RP2040)"]
        SIM["Virtual MCU Simulator<br/>(DSP / PID / IoT / Framebuffer / Wireless RF / Virtual Shield)"]
    end

    subgraph BridgeDaemon["OpenSerial Bridge Daemon"]
        DEMUX["Binary & Text Stream Demuxer<br/>(8-Byte Pixel Stripper + UTF-8 Line Parser)"]
        MUX["Single-Owner Serial Multiplexer<br/>(Rate Limiter / Flash Release Lock / Linux Port Filter)"]
        MCP["MCP Server (JSON-RPC stdio)<br/>6 Hardware Tools / 13 Codegen Targets"]
        WSS["Unified HTTP + WebSocket Server<br/>(Static dist/ + /api/health + /ws Origin/Token Guard)"]
        RFBENCH["Opt-in LAN Wi-Fi iperf-mini (--rf-bench)<br/>TCP :8766 / UDP :8767 (OSB2, RFC 1918 LAN)"]
    end

    subgraph ClientLayer["Clients & AI Tools"]
        WebUI["OpenSerial Studio Web App<br/>(PWA / React 19 / Canvas / Web Serial / Web Bluetooth / Auto-Sync)"]
        AI["AI Coding Agent<br/>(Claude / Cursor / Antigravity)"]
    end

    MCU <-->|"USB CDC, ESP/MicroPython/AVR Flasher & Auto-Sync"| WebUI
    MCU <-->|"BLE 5.0 NUS GATT"| WebUI
    MCU <-->|"2.4 GHz LAN Wi-Fi (OSB2)"| RFBENCH
    MCU -->|"Physical Serial"| DEMUX
    SIM -->|"In-Memory Stream"| DEMUX
    DEMUX --> MUX
    MUX <-->|"stdio JSON-RPC"| MCP
    MCP <-->|"Tools"| AI
    MUX <-->|"Telemetry, Raw Hex & TX Echo"| WSS
    WSS <-->|"WebSocket"| WebUI
```

## Workspace tabs

Press `1` through `6` to switch tabs, or `]` to toggle the 320 px right-hand Inspector for pinned controls.

Boards running an All-in-One Studio sketch or prebuilt binary announce themselves with an `os_studio` JSON frame (`proto`, `board`, `caps`, `mode`). Once detected, the tab rail exposes an Auto-Sync toggle (`Auto -> All -> Off`) along with a manual `Sync` button. Changing tabs sends debounced `tab_mode` updates to the board, and wireless tabs dim out on chips without Wi-Fi or BLE.

| Tab | What it does |
| :--- | :--- |
| `1 · Telemetry & DSP` | 1-, 2-, or 3-column waveform grid, numeric gauges, live Radix-2 FFT plots, and IEEE-1241 / IEEE-1057 metrology readouts. Chart and DSP updates pause automatically when this tab is hidden. |
| `2 · Wireless & RF` | 2.4 GHz Wi-Fi spectrum and RSSI monitor (Ch 1 to 13, `HT20`/`HT40+`/`HT40-` masks, `1/6/11` and `1/5/9/13` channel plans), BLE advertiser scanner, split coexistence view, formula-safe CSV export, and RF Bench (Web Bluetooth NUS GATT Echo RTT/TX/RX/jitter plus opt-in LAN Wi-Fi `iperf`-mini over `bridge/rfBenchServer.ts`). RF frames (`{"rf":...}`) stay isolated from Tab 1 telemetry, and RF spectral analytics load on demand with this tab. |
| `3 · Virtual Shield` | Bidirectional hardware-in-the-loop breadboard over flat UART NDJSON (`{"vs":...}` RX, `{"vs_in":...}` TX). Includes an HD44780 `16x2`/`20x4` LCD, 4- or 8-digit 7-segment display, LED and RGB PWM bank, servo dial, WebAudio buzzer (muted by default), `Q/W/E/R` push buttons, multi-waveform sensor injector, four presets, `*.shield.json` import/export, and `sim://virtual_shield`. |
| `4 · Framebuffer` | `requestAnimationFrame` pixel canvas rendered outside React. Supports `80x60`, `160x120`, and `320x240` presets (protocol addresses up to `512x512`), `1x`/`2x`/`4x`/`Fit` zoom, RGB and 64-Core Heatmap views, hover pixel readout (`X, Y -> #RRGGBB · CoreID`), and PNG export. |
| `5 · Console & Sniffer` | 10,000-line virtualized ring buffer (`@tanstack/react-virtual`) with plain and regex search, stream filters (`All`, `RX`, `TX`, `MCP`), ASCII and raw HEX views, timestamps, autoscroll lock, and `.log` export. |
| `6 · Control Panel` | Drag-and-drop control groups (`@dnd-kit/sortable`) with momentary Button, Slider, Toggle, and Numeric widgets that pin into the Inspector on any tab. |

### Navigation, themes, and port recovery

The top bar holds the `USB`/`Bridge` toggle, connection controls, `REC`/`CSV` logging, `Flasher`, `</>` Code Generator, and theme switcher (`Light`, `Dark`, or `System`). Theme preference loads before first paint through `public/theme-init.js` to avoid flashing the wrong palette, honors `@media (prefers-contrast: more)`, and adapts Virtual Shield displays (Character LCD, 7-segment, and LED bank) to each theme while keeping the raw RGB framebuffer canvas dark.

Press `Ctrl+K` (`Cmd+K` on macOS) to open the Command Palette for jumping between tabs, changing baud rates, opening any of the four Flasher tabs, or copying redacted diagnostics for bug reports. Press `?` for the shortcut sheet. Toast notifications report connect/disconnect events, recording state, CSV export row counts, clipboard actions, and flash outcomes. While a flash operation is running, `Escape` will not dismiss the flash modal.

The bottom status bar identifies the detected USB bridge chip (Espressif Native USB, CH343/CH9102, CP210x, FTDI, ST-Link, RP2040, or Arduino) next to baud rate, active protocol, `lines/s`, `kB/s`, dropped frames, the latest RX line, and a `?` button. Settings controls theme selection, UI text scale (`15px`, `17px`, `18px`), and DTR/RTS presets (`Auto`, `No Touch`, `ESP Auto-Reset`, `Native USB CDC`). Background diagnostics flag framing-noise baud mismatches and run a 3-second silent-port watchdog with a board reset button. Switching ports clears old state across all tabs automatically.

## Browser flashing and device deploy

Click `Flasher` in the header to open `Web Flasher & Device Deploy`. If the local Bridge holds the COM port, the dialog releases that lock before requesting Web Serial access and hands the port back when flashing completes.

<p><img src="screenshot-web-flasher.png" width="100%" alt="OpenSerial Studio four-tab Web Flasher and Device Deploy modal showing MicroPython Raw REPL atomic staging and CRC-32 inspection"/></p>

| Flasher tab | Targets | Behavior |
| :--- | :--- | :--- |
| `Prebuilt ESP` | ESP32, ESP32-S3, ESP32-C3, ESP32-C6, ESP32-S2, ESP32-H2, ESP8266 (16 targets) | Reads the ROM chip ID over `esptool-js`, verifies SHA-256 checksums, and flashes UART or Native USB CDC All-in-One Studio images (plus standalone S3 RF Lab and Virtual Shield builds). |
| `Local .bin (ESP)` | Any of the 7 ESP chip families | Flashes custom `.bin` images with auto-detect or a chip guard, checks `0xE9` headers, includes `0x10000`/`0x1000`/`0x0` offset presets, and handles Windows CH343 `RTS -> DTR` reset timing. |
| `MicroPython (.py)` | RP2040 Pico, Pico W, ESP32 MicroPython, generic MicroPython | Enters Raw REPL (`Ctrl+C`, `Ctrl+A`), writes hex chunks to `_os_tmp.py` (256 KiB cap), checks size and IEEE CRC-32 on the board, atomically renames to `main.py`/`boot.py`, exits (`Ctrl+B`), and soft-reboots (`Ctrl+D`). Ships with All-in-One, Virtual Shield, Telemetry Starter, and custom `.py` upload. |
| `Arduino AVR (.hex)` | Uno (115200), Nano New (115200), Nano Old (57600), Pro Mini (57600), Mega 2560 (115200) | Parses IHEX32 with line-numbered checksum checks, blocks images that overwrite the bootloader, pulses DTR/RTS reset, verifies the 3-byte MCU signature, and flashes plus verifies over STK500v1 or STK500v2 (using `0x80000000` extended flash addressing on ATmega2560). |

Wi-Fi ESP targets also support runtime NVS credential updates over USB (`wifi_set` and `wifi_clear` in the `os_wifi` namespace), so you can switch networks without recompiling. The Bridge WebSocket blocks those commands, and Console and HEX logs mask passphrases as `"pass":"***"`.

## Telemetry parsing, hardware timebase, and DSP

The line parser accepts flat and nested JSON (`{"Temp": 25.4, "IMU": {"roll": 1.2}}`) with unit inference and `{value, unit}` unwrapping, key-value plotter strings (`Temp:25.4,Humid:60,Status:READY`), and whitespace, CSV, or TSV numeric columns. For binary protocols like Modbus RTU, raw `Uint8Array` HEX frames (`tx_raw_hex`) pass bytes `>= 0x80` through untouched.

USB CDC host polling introduces 1 ms to 16 ms of timing jitter above 100 Hz. To keep sample timing accurate, OpenSerial Studio extracts microcontroller timestamps (`t_us`, `time_us`, `t_ms`, `micros`, `millis`, `seq`, `n`), hides timer keys from the plot grid, and tracks 32-bit `micros()` wrap-around at $2^{32} \approx 4294.9\text{ s}$.

Binary framebuffer traffic uses an 8-byte header-framed packet: `[0xAA, 0x55, X_low, Y_low, R, G, B, (nodeId & 0x3F) | (((X >> 8) & 1) << 6) | (((Y >> 8) & 1) << 7)]`. `StatefulBinaryDemuxer` strips these packets before UTF-8 line splitting so an `0x0A` pixel byte never splits a text line.

The DSP engine runs an in-place Radix-2 Cooley-Tukey FFT ($N \in \{64, 128, 256, 512, 1024\}$) with Hann, Hamming, and Rectangular windows. Optional Auto FFT tracks measured $F_s$ with $\pm 15\%$ hysteresis and a 3 s debounce. Spectral analysis includes Gaussian log-parabolic and 3-point Lagrange sub-bin peak interpolation, IEEE-1241 SNR/THD/SINAD/ENOB up to the 5th harmonic, IEEE-1057 3-parameter least-squares sine fitting, and 50%-overlapping Hann Welch PSD.

## Firmware code generator

Click `</>` in the header to generate firmware from 13 templates (`src/lib/codegen/`) pre-filled with your current workspace channels and pins. Each generated snippet links directly to the matching ESP, MicroPython, or AVR deploy tab.

- Five All-in-One Studio templates with `os_studio` and `tab_mode` Auto-Sync: ESP32-Family (ESP32, S3, C3, C6, S2, H2), ESP8266 (NodeMCU / D1 Mini), Arduino AVR (zero-heap fixed buffer), STM32 HAL (DMA idle-line UART, zero `malloc`), and MicroPython (`select.poll()` with `network.WLAN` probe).
- Eight single-purpose templates: Arduino/ESP32 JSON (`ArduinoJson` v7, static `rxBuffer[256]`), Arduino Zero-Lib Plotter, STM32 HAL + DMA Telemetry, MicroPython Telemetry, standalone ESP32-S3 Wireless & RF, and standalone Virtual Shield HAL shims for STM32 HAL C, Arduino/ESP32, and MicroPython.

## Verification tiers

Hardware coverage is split into three tiers so bench-tested boards stay separate from compiled or simulated targets:

| Tier | Scope | What is checked |
| :--- | :--- | :--- |
| 1. Physical silicon | ESP32-S3 (Wi-Fi, BLE 5.0, Native USB/UART), ESP8266EX (NodeMCU v2 / CP210x) | Live USB Web Serial streaming, zero-RF cold boot, on-die `Temp_C`, 2.4 GHz Wi-Fi and BLE scans, split coex cooldown, BLE GATT RF Bench (S3), Virtual Shield HIL, `80x60` Framebuffer, and `esptool-js` flashing. |
| 2. Vendor toolchains (`arduino-cli`) | 16 prebuilt ESP targets across 7 chip families | Full `esp32:esp32` and `esp8266:esp8266` compilation to `.bin` images with SHA-256 manifest verification (`scripts/build-firmware.mjs`). |
| 3. Host FIL and virtual-port harnesses (`npm test`) | 11 MCU firmware targets (`g++/gcc -Wall -Wextra -Werror` + Python VM), MicroPython Raw REPL, AVR STK500v1/v2, Bridge/MCP, UI theme and shortcuts | 337 unit and integration tests across 91 suites (27 files) covering generated firmware against stateful HAL/radio/DMA mocks, virtual Web Serial MicroPython atomic CRC-32 uploads, virtual STK500v1/v2 Intel HEX flashing, transport and multiplexer race guards, hidden-tab DSP pausing, BLE GATT and RF Bench stores, modular core facades, MCP tool contracts, WCAG AA contrast, zero hardcoded palette classes, command palette ranking, overlay stack locking, and redacted diagnostics. |

Bench reports on RP2040 Pico, Arduino Uno/Nano, Mega 2560, STM32, and ESP32 variants beyond S3 and ESP8266 are welcome from contributors.

## Bridge daemon and MCP server

Pass `--static-dir ./dist` to serve the built web app, `/api/health`, and WebSocket bridge (`/ws` and `/`) on one port (`127.0.0.1:8765`), which works cleanly behind reverse proxies like `tailscale serve --bg 8765`. The server enforces `--allow-origin` CSWSH checks and constant-time Bearer or query tokens (`--token` / `OPENSERIAL_BRIDGE_TOKEN`). On Linux, USB serial devices resolve to `/dev/serial/by-id/*` while empty legacy x86 `/dev/ttyS*` entries stay hidden (`--show-all-ports` turns them back on). Six virtual simulators are built in: `dsp_harmonics`, `pid_motor`, `iot_env`, `raymarcher_gpu`, `wireless_rf`, and `virtual_shield`.

The stdio JSON-RPC 2.0 MCP server (`bridge/mcpServer.ts`) handles `ping`, `-32601`/`-32600` errors, silent notifications, and sequential FIFO stdin framing (256 KiB per-line limit). It exposes six tools:

| MCP tool | Purpose |
| :--- | :--- |
| `serial_list_ports` | Lists physical serial ports and virtual simulation channels. |
| `serial_connect` | Connects to a hardware port or simulator and resets per-session domain state. |
| `serial_release_port` | Releases the COM lock (`released_for_flash`) for external flashers (`arduino-cli`, `esptool`, `stm32cubeprog`). |
| `serial_read_telemetry` | Returns `summary` or `complete` snapshots of channels, `studioDevice` (`os_studio`), `virtualShield` (`vs`), `rf` scans, and redacted `recentLogs`, with `coverage`, `residual_unknowns`, and `_meta.provenance.untrusted_content = true`. |
| `serial_send_command` | Sends ASCII text or raw HEX (`format: "hex"`), scrubs passphrases from echoed commands, sets `isError: true` on failure, and broadcasts `[MCP TX]` to dashboards. |
| `serial_generate_firmware` | Generates starter firmware for all 13 Code Generator platforms. |

## Project layout

Heavy views (Wireless & RF, Virtual Shield, Framebuffer, Console, Controls, Inspector, and the Web Flasher) load on demand through `React.lazy()`, and Vite's Rolldown bundler keeps RF spectral math, command builders, and CSV exporters off initial page load.

| Directory | Contents |
| :--- | :--- |
| `src/app/` | Workspace pipeline hooks (`useSerialPipeline.ts`, `useSerialDiagnostics.ts`, `useSilentRxWatchdog.ts`, `useBaudDiagnostics.ts`, `useStudioAutoSync.ts`, `useStudioCommands.ts`) and the pure, zero-React `studioCommandsBuilder.ts` registry. |
| `src/features/` | Lazy-loaded workstation tabs and overlays (`telemetry/`, `wireless/`, `shield/`, `framebuffer/`, `console/`, `controls/`, `inspector/`, `flasher/`). |
| `src/hooks/` | Dual-transport Web Serial and Bridge WebSocket client (`useWebSerial.ts`, `bridgeWsMessages.ts`, `usbAutoBaud.ts`, `usbFlashPortSession.ts`). |
| `src/lib/` | Stream parsers, Radix-2 FFT and metrology DSP, eager `rfParser.ts` vs. lazy `rfAnalytics.ts` (behind the `rf.ts` facade), modular ESP (`espFlasher.ts`, `espFlashReset.ts`, `espFlashManifestClient.ts`) and AVR (`avrStk500Flasher.ts`, `avrBoards.ts`, `stk500v1.ts`, `stk500v2.ts`) flashers, and 13 firmware codegen templates (`codegen/`). |
| `bridge/` | Local Node daemon (`cli.ts`, `httpServer.ts`, `serialMux.ts`, `muxTransport.ts`, `telemetryState.ts`, `mcpServer.ts`, `rfBenchServer.ts`) and 6 virtual MCU simulators (`virtualMcu.ts` + `sim/`). |
| `tests/` | 27 native Node 24 TypeScript test files (`337` tests across `91` suites). |

## Quick start

Open [openserial-studio.pages.dev](https://openserial-studio.pages.dev/) in Chrome, Edge, Brave, or Opera to use Web Serial and Web Bluetooth with no local install. You only need Node.js `v20+` (`v24+` recommended) for the Bridge daemon, MCP server, virtual simulators, or local builds.

### Local development

```bash
git clone https://github.com/ptai-eng/OpenSerial-Studio.git
cd OpenSerial-Studio
npm install
npm run dev

# Verification checks
npx tsc -b --noEmit
npm run lint
npm test
```

### Bridge daemon, simulators, and deployment

```bash
# Virtual simulators (no hardware needed)
npm run bridge -- --sim virtual_shield --no-mcp
npm run bridge -- --sim wireless_rf --no-mcp
npm run bridge -- --sim pid_motor

# Physical COM / tty port
npm run bridge -- --port COM3 --baud 115200

# Opt-in LAN Wi-Fi iperf-mini server (TCP 8766 / UDP 8767, RFC 1918 LAN)
npm run bridge -- --no-mcp --rf-bench --rf-bench-host 0.0.0.0 --allow-origin https://openserial-studio.pages.dev

# Single-port Homelab server (static dist/ + /api/health + /ws)
npm run build
npm run bridge -- --no-mcp --static-dir ./dist --ws-host 127.0.0.1 --ws-port 8765
# Optional flags/env: OPENSERIAL_BRIDGE_TOKEN=<secret> --allow-origin https://openserial-studio.pages.dev --show-all-ports

# Rebuild all 16 prebuilt firmware targets across 7 ESP chips into public/firmware/
npm run firmware:build -- --version 3.10.3

# Regenerate README Dark/Light Telemetry and Web Flasher screenshots (Playwright)
node scripts/capture-screenshots.mjs

# Deploy static frontend (including prebuilt firmware binaries) to Cloudflare Pages
npm run build && npx wrangler pages deploy dist --branch main
```

MCP client configuration for Claude Desktop or Cursor (`claude_desktop_config.json`):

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

### Compiling ESP or AVR firmware from source

Open `</>` in the app, save the `.ino` inside a folder with the same name, and compile with [`arduino-cli`](https://arduino.github.io/arduino-cli/) (`winget install ArduinoSA.CLI` on Windows, `brew install arduino-cli` on macOS/Linux):

```bash
arduino-cli core update-index
arduino-cli core install esp32:esp32
arduino-cli core install esp8266:esp8266
arduino-cli core install arduino:avr

# ESP32-S3 with Huge APP partition scheme
arduino-cli compile --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app openserial_esp32_all_in_one
arduino-cli upload -p <SERIAL_PORT> --fqbn esp32:esp32:esp32s3:PartitionScheme=huge_app openserial_esp32_all_in_one

# ESP8266 NodeMCU / D1 Mini
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2:eesz=4M2M,xtal=80 openserial_esp8266_all_in_one
arduino-cli upload -p <SERIAL_PORT> --fqbn esp8266:esp8266:nodemcuv2:eesz=4M2M,xtal=80 openserial_esp8266_all_in_one

# Arduino Uno (.hex output ready for the browser AVR STK500 flasher)
arduino-cli compile --fqbn arduino:avr:uno -e openserial_avr_all_in_one
```

> LAN Wi-Fi benchmark firewall (`--rf-bench`): the `iperf`-mini server is off by default and rejects non-RFC 1918 clients. If you bind `--rf-bench-host 0.0.0.0`, allow inbound TCP `8766` and UDP `8767` on your private LAN firewall (`node.exe` in Windows Defender Firewall, or subnet rules in `ufw` on Linux).

> Hosted HTTPS and remote bridges: Web Serial and Web Bluetooth run over HTTPS at [openserial-studio.pages.dev](https://openserial-studio.pages.dev/). Click **Allow** if Chrome or Edge prompts for Local Network Access when connecting to `ws://127.0.0.1:8765`. For a remote Tailscale bridge, pass `--allow-origin https://openserial-studio.pages.dev` on the host and set `wss://<your-host>.ts.net/ws` in Settings.

## DSP mathematical reference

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

### Sub-bin peak frequency interpolation

Discrete FFT bins sit at integer multiples $\Delta f = f_s / N$, so signal peaks often land between bins $k^*$ and $k^* \pm 1$:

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

Gaussian log-parabolic (`gaussian_log`) for Hann and bell-shaped windows:

$$
\delta_{\text{log}} = \frac{1}{2}\frac{\ln(\alpha) - \ln(\gamma)}{\ln(\alpha) - 2\ln(\beta) + \ln(\gamma)}
$$

$$
f_{\text{peak}} = (k^* + \delta_{\text{log}}) \frac{f_s}{N}, \quad A_{\text{peak}} = \exp\left(\ln(\beta) - \frac{1}{4}(\ln(\alpha) - \ln(\gamma))\delta_{\text{log}}\right)
$$

Lagrange quadratic (`lagrange_linear`) on linear amplitude:

$$
\delta_{\text{lin}} = \frac{1}{2}\frac{\alpha - \gamma}{\alpha - 2\beta + \gamma}, \quad f_{\text{peak}} = (k^* + \delta_{\text{lin}}) \frac{f_s}{N}
$$

### IEEE-1057 three-parameter sine fit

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

### IEEE-1241 spectral distortion

- $\text{SNR} = 10 \log_{10}(P_{\text{fund}} / P_{\text{noise}})$
- $\text{THD} = 10 \log_{10}(P_{\text{harm}} / P_{\text{fund}})$ (harmonics 2 through 5)
- $\text{ENOB} = (\text{SINAD}_{\text{dB}} - 1.76) / 6.02$

## License

Licensed under the [MIT License](LICENSE).
